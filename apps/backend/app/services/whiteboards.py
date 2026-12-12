"""Keeping whiteboard lessons: the rows, and the recordings of the voice next to them in R2.

Only plans that are paid for keep their lessons. A lesson is written while it is being drawn, so one
that is cut short keeps what there was. Its voice is stored the first time it is spoken, which is
what makes watching it again free for everyone.
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy.exc import SQLAlchemyError

from app.db.models import ContentItem, Whiteboard
from app.db.session import get_user_session
from app.services import r2_storage
from app.services.billing.registry import PlanSpec, catalog_cache

logger = logging.getLogger("noetix.whiteboard")

# A lesson is written again after this many new steps.
SAVE_EVERY = 4
# A lesson that is not complete and was not written for this long has stopped.
DRAWING_WINDOW = timedelta(minutes=2)


def keeps_lessons(plan: PlanSpec) -> bool:
    return bool(plan.price_usd_monthly)


async def plan_keeps_lessons(user_id: UUID, plan_id: str | None) -> bool:
    if plan_id is None:
        return False
    async with get_user_session(user_id) as session:
        return keeps_lessons((await catalog_cache.get(session)).plan(plan_id))


# ─────────────────────────── the voice in R2 ───────────────────────────


def voice_prefix(user_id: UUID, board_id: UUID | None = None) -> str:
    """Where the recordings of one lesson are, or those of all of a user's lessons."""
    return f"whiteboards/{user_id}/" + (f"{board_id}/" if board_id else "")


async def load_voice(storage_key: str) -> tuple[bytes, str] | None:
    try:
        return await r2_storage.get_object(storage_key)
    except Exception as error:  # the voice is then simply made again
        logger.warning("whiteboard.voice_load_failed", extra={"error": str(error)})
        return None


async def store_voice(storage_key: str, audio: bytes, media_type: str) -> None:
    try:
        await r2_storage.put_object(storage_key, audio, media_type)
    except Exception as error:
        logger.warning("whiteboard.voice_store_failed", extra={"error": str(error)})


async def delete_voices(user_id: UUID, board_ids: list[UUID]) -> None:
    """After the lessons themselves are gone; what is left behind is only logged."""
    for board_id in board_ids:
        if not await r2_storage.delete_prefix(voice_prefix(user_id, board_id)):
            logger.warning("whiteboard.voice_delete_failed", extra={"board_id": str(board_id)})


# ─────────────────────────── the lessons ───────────────────────────


class LessonSaver:
    """Writes one lesson as it is drawn. Trouble with saving never stops the lesson itself."""

    def __init__(self, user_id: UUID, content_id: UUID, *, keep: bool):
        self.user_id = user_id
        self.content_id = content_id
        self.id: UUID | None = uuid4() if keep else None
        self._saved = 0

    async def save(self, steps: list[dict], meta: dict[str, Any], *, model: str | None, complete: bool = False) -> None:
        due = complete or len(steps) == 1 or abs(len(steps) - self._saved) >= SAVE_EVERY
        if self.id is None or not steps or not due:
            return
        values = {
            "title": meta["title"][:300], "subtitle": meta["subtitle"][:300], "language": meta["language"],
            "dir": meta["dir"], "style": meta["style"], "voice": meta["voice"], "steps": list(steps), "model": model, "complete": complete,
        }
        try:
            async with get_user_session(self.user_id) as session:
                board = await session.get(Whiteboard, self.id)
                if board is None:
                    if self._saved:  # deleted while it was being drawn
                        self.id = None
                        return
                    session.add(Whiteboard(id=self.id, user_id=self.user_id, content_id=self.content_id, **values))
                else:
                    for name, value in values.items():
                        setattr(board, name, value)
                    board.updated_at = datetime.now(UTC)
            self._saved = len(steps)
        except SQLAlchemyError:
            logger.exception("whiteboard.save_failed")

    async def discard(self) -> None:
        """The lesson did not work out, and was refunded."""
        if self.id is None or not self._saved:
            return
        try:
            async with get_user_session(self.user_id) as session:
                board = await session.get(Whiteboard, self.id)
                if board is not None:
                    await session.delete(board)
            await delete_voices(self.user_id, [self.id])
        except SQLAlchemyError:
            logger.exception("whiteboard.discard_failed")


def lesson_summary(board: Any, content: ContentItem) -> dict[str, object]:
    """A list entry; `board` is a row with these columns, the steps counted rather than loaded."""
    return {
        "id": str(board.id),
        "content_id": str(board.content_id),
        "title": board.title,
        "language": board.language,
        "dir": board.dir,
        "style": board.style,
        "voice": board.voice,
        "complete": board.complete,
        "drawing": not board.complete and board.updated_at > datetime.now(UTC) - DRAWING_WINDOW,
        "source_type": content.source_type,
        "source_id": content.source_id,
        "source_title": content.title,
        "created_at": board.created_at.isoformat(),
    }


def lesson_payload(board: Whiteboard, content: ContentItem) -> dict[str, object]:
    return lesson_summary(board, content) | {
        "subtitle": board.subtitle, "steps": board.steps, "step_count": len(board.steps),
    }
