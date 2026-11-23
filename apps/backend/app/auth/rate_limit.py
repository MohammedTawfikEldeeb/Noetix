from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi import HTTPException, Request
from sqlalchemy import case, or_
from sqlalchemy.dialects.postgresql import insert

from app.auth.security import session_hash
from app.config.settings import settings
from app.db.models import AuthRateLimit
from app.db.session import get_system_session


async def _consume(session, bucket: str, maximum: int, window: timedelta, now: datetime) -> bool:
    """Count one hit against a fixed window. Returns True when the limit is exceeded."""
    expired = AuthRateLimit.window_started_at <= now - window
    statement = insert(AuthRateLimit).values(
        bucket_hash=session_hash(bucket),
        window_started_at=now,
        request_count=1,
        expires_at=now + window,
    ).on_conflict_do_update(
        index_elements=[AuthRateLimit.bucket_hash],
        set_={
            "window_started_at": case((expired, now), else_=AuthRateLimit.window_started_at),
            "request_count": case((expired, 1), else_=AuthRateLimit.request_count + 1),
            "expires_at": case((expired, now + window), else_=AuthRateLimit.expires_at),
        },
        where=or_(expired, AuthRateLimit.request_count < maximum),
    ).returning(AuthRateLimit.request_count)
    count = await session.scalar(statement)
    return count is None or count > maximum


def client_ip(request: Request) -> str:
    """The caller's IP for per-IP limits.

    Behind `trusted_proxy_hops` proxies, the real client is the address the outermost trusted
    proxy appended to X-Forwarded-For — counted from the right, because anything to its left was
    written by the client and can be forged. With no proxies configured the socket address is
    the only trustworthy value.
    """
    hops = settings.trusted_proxy_hops
    if hops:
        forwarded = [part.strip() for part in request.headers.get("x-forwarded-for", "").split(",") if part.strip()]
        if len(forwarded) >= hops:
            return forwarded[-hops]
    return request.client.host if request.client else "unknown"


async def _limit(bucket: str, maximum: int, window: timedelta, detail: str) -> None:
    now = datetime.now(UTC)
    async with get_system_session() as session:
        exceeded = await _consume(session, bucket, maximum, window, now)
    if exceeded:
        raise HTTPException(status_code=429, detail=detail)


async def limit_otp_requests(request: Request, normalized_phone: str, *, verification: bool = False) -> None:
    now = datetime.now(UTC)
    operation = "verify" if verification else "send"
    phone_limit, ip_limit = (6, 40) if verification else (3, 20)
    windows = (
        (f"{operation}:phone:{normalized_phone}", phone_limit, timedelta(minutes=15)),
        (f"{operation}:ip:{client_ip(request)}", ip_limit, timedelta(minutes=15)),
    )
    exceeded = False
    async with get_system_session() as session:
        await session.execute(AuthRateLimit.__table__.delete().where(AuthRateLimit.expires_at < now))
        for bucket, maximum, window in windows:
            exceeded = await _consume(session, bucket, maximum, window, now) or exceeded
    if exceeded:
        raise HTTPException(status_code=429, detail="Too many OTP requests. Wait before trying again.")


GUEST_AI_LIMIT = 30
GUEST_AI_WINDOW = timedelta(hours=1)

# A guest gets one free video, so a handful of fresh transcript fetches an hour is generous;
# each one is a paid call to the transcript provider. Re-reading a cached one is not counted.
GUEST_TRANSCRIPT_FETCH_LIMIT = 10
GUEST_TRANSCRIPT_FETCH_WINDOW = timedelta(hours=1)

# Suggested questions spend no plan quota at the basic tier, so they get their own ceiling.
USER_QUESTIONS_LIMIT = 60
USER_QUESTIONS_WINDOW = timedelta(hours=1)


async def limit_guest_ai(request: Request) -> None:
    """Signed-out AI calls have no plan allowance, so they are capped per client IP instead."""
    await _limit(f"guest-ai:ip:{client_ip(request)}", GUEST_AI_LIMIT, GUEST_AI_WINDOW,
                 "Sign in to keep using AI features, or try again later.")


async def limit_guest_transcript_fetch(request: Request) -> None:
    """Caps signed-out transcript fetches that have to go to the paid provider, per client IP."""
    await _limit(f"guest-transcript:ip:{client_ip(request)}", GUEST_TRANSCRIPT_FETCH_LIMIT, GUEST_TRANSCRIPT_FETCH_WINDOW,
                 "Sign in to load more videos, or try again later.")


async def limit_user_questions(user_id) -> None:
    """Caps unmetered suggested-question calls per signed-in user."""
    await _limit(f"user-questions:{user_id}", USER_QUESTIONS_LIMIT, USER_QUESTIONS_WINDOW,
                 "Too many question suggestions. Try again later.")
