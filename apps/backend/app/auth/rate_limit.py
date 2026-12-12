from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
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


async def _limit(bucket: str, maximum: int, window: timedelta, detail: str) -> None:
    now = datetime.now(UTC)
    async with get_system_session() as session:
        exceeded = await _consume(session, bucket, maximum, window, now)
    if exceeded:
        raise HTTPException(status_code=429, detail=detail)


# Suggested questions spend no plan quota at the basic tier, so they get their own ceiling.
USER_QUESTIONS_LIMIT = 60
USER_QUESTIONS_WINDOW = timedelta(hours=1)

# Each connect creates a Supabase session; normal use needs one per browser. Attempts the
# extension then fails to complete are counted too, so leave room to retry while fixing it.
EXTENSION_CONNECT_LIMIT = 30
EXTENSION_CONNECT_WINDOW = timedelta(hours=1)


# A sentence of a whiteboard lesson is fetched once and kept by the page; the rest is room for a
# failed download or a second tab.
BOARD_VOICE_LIMIT = 4
BOARD_VOICE_WINDOW = timedelta(days=7)


async def limit_board_voice(key: str) -> None:
    """Caps how often one sentence of a paid whiteboard lesson is turned into speech."""
    await _limit(f"board-voice:{key}", BOARD_VOICE_LIMIT, BOARD_VOICE_WINDOW,
                 "This part of the lesson was already played too many times.")


async def limit_user_questions(user_id) -> None:
    """Caps unmetered suggested-question calls per signed-in user."""
    await _limit(f"user-questions:{user_id}", USER_QUESTIONS_LIMIT, USER_QUESTIONS_WINDOW,
                 "Too many question suggestions. Try again later.")


async def limit_extension_connects(user_id) -> None:
    """Caps how often an account can create a new extension session."""
    await _limit(f"extension-connect:{user_id}", EXTENSION_CONNECT_LIMIT, EXTENSION_CONNECT_WINDOW,
                 "Too many extension sign-in attempts. Try again later.")
