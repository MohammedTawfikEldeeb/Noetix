from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import case, delete, or_, update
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


async def _give_back(bucket: str) -> None:
    """Takes one hit off a window again: what it was counted for did not happen."""
    this = AuthRateLimit.bucket_hash == session_hash(bucket)
    async with get_system_session() as session:
        # The count is never 0: the last hit goes with its row.
        gone = await session.execute(delete(AuthRateLimit).where(this, AuthRateLimit.request_count <= 1))
        if not gone.rowcount:
            await session.execute(update(AuthRateLimit).where(this).values(request_count=AuthRateLimit.request_count - 1))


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


async def give_back_board_voice(key: str) -> None:
    """The voice could not be made: an outage must not use up the sentence's tries."""
    await _give_back(f"board-voice:{key}")


# Longer than drawing a lesson takes. It only runs out when the server stopped in the middle.
BOARD_DRAWING_WINDOW = timedelta(minutes=5)


async def start_drawing(user_id, request: str) -> bool:
    """Marks this very lesson as being drawn, on every server process. False when it already is."""
    async with get_system_session() as session:
        return not await _consume(session, f"board-drawing:{user_id}:{request}", 1, BOARD_DRAWING_WINDOW, datetime.now(UTC))


async def stop_drawing(user_id, request: str) -> None:
    await _give_back(f"board-drawing:{user_id}:{request}")


async def limit_user_questions(user_id) -> None:
    """Caps unmetered suggested-question calls per signed-in user."""
    await _limit(f"user-questions:{user_id}", USER_QUESTIONS_LIMIT, USER_QUESTIONS_WINDOW,
                 "Too many question suggestions. Try again later.")


async def limit_extension_connects(user_id) -> None:
    """Caps how often an account can create a new extension session."""
    await _limit(f"extension-connect:{user_id}", EXTENSION_CONNECT_LIMIT, EXTENSION_CONNECT_WINDOW,
                 "Too many extension sign-in attempts. Try again later.")
