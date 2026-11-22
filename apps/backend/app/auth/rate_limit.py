from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi import HTTPException, Request
from sqlalchemy import case, or_
from sqlalchemy.dialects.postgresql import insert

from app.auth.security import session_hash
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


async def limit_otp_requests(request: Request, normalized_phone: str, *, verification: bool = False) -> None:
    now = datetime.now(UTC)
    operation = "verify" if verification else "send"
    phone_limit, ip_limit = (6, 40) if verification else (3, 20)
    windows = (
        (f"{operation}:phone:{normalized_phone}", phone_limit, timedelta(minutes=15)),
        (f"{operation}:ip:{request.client.host if request.client else 'unknown'}", ip_limit, timedelta(minutes=15)),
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


async def limit_guest_ai(request: Request) -> None:
    """Signed-out AI calls have no plan allowance, so they are capped per client IP instead."""
    now = datetime.now(UTC)
    host = request.client.host if request.client else "unknown"
    async with get_system_session() as session:
        exceeded = await _consume(session, f"guest-ai:ip:{host}", GUEST_AI_LIMIT, GUEST_AI_WINDOW, now)
    if exceeded:
        raise HTTPException(status_code=429, detail="Sign in to keep using AI features, or try again later.")
