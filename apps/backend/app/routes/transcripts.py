import re
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import select, text

from app.auth.rate_limit import claim_guest_video
from app.auth.security import AuthenticatedUser, get_optional_user
from app.db.models import ContentItem
from app.db.session import get_system_session, get_user_session
from app.schemas.errors import error_payload
from app.services.billing.quotas import quotas_for
from app.services.content_store import save_transcript, transcript_for_content, upsert_youtube_content
from app.services.transcripts import TranscriptProviderError, load_youtube_transcript, normalize_language_code
from app.utils.sse import sse_event

router = APIRouter(prefix="/transcripts", tags=["transcripts"])

SSE_HEADERS = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}


def _lang_matches(stored: str | None, requested: str | None) -> bool:
    if requested is None:
        return True
    if not stored:
        return False
    return normalize_language_code(stored) == normalize_language_code(requested)


def _stream_events(title: str, language: str | None, segments: list[dict[str, object]], content_id: UUID | None):
    """The transcript is already complete when this runs, so it goes out as one chunk.

    The SSE shape (stage → chunk → result) is kept so existing clients keep working; splitting
    a finished transcript into thousands of three-segment events only added overhead.
    """
    async def events():
        yield sse_event({"type": "stage", "stage": "fetching_transcript", "message": "Loading transcript…"})
        yield sse_event({"type": "chunk", "segments": segments})
        result: dict[str, object] = {"title": title, "language": language, "segment_count": len(segments)}
        if content_id:
            result["content_id"] = str(content_id)
        yield sse_event({"type": "result", "data": result})

    return events()


def _failed_events(error: TranscriptProviderError):
    async def events():
        yield sse_event({"type": "stage", "stage": "fetching_transcript", "message": "Loading transcript…"})
        yield sse_event({"type": "error", **error_payload(error.code, error.message, error.retryable)["error"]})

    return events()


async def _check_user_transcript(
    user: AuthenticatedUser,
    video_id: str,
    lang: str | None,
) -> tuple[dict[str, object], UUID] | None:
    """Return a user's stored transcript when it matches `lang`, else verify quota before fetching.

    Switching languages on an already-saved video does not check or spend another transcript unit.
    """
    async with get_user_session(user.id) as db:
        content = await db.scalar(select(ContentItem).where(
            ContentItem.user_id == user.id,
            ContentItem.source_type == "youtube",
            ContentItem.source_id == video_id,
        ))
        if content is not None:
            transcript, stored_segments = await transcript_for_content(db, content.id, user.id)
            if transcript is not None and stored_segments:
                if _lang_matches(transcript.language, lang):
                    return {
                        "title": content.title,
                        "language": transcript.language,
                        "segments": [
                            {"text": row.text, "start_seconds": row.start_seconds, "duration_seconds": row.duration_seconds}
                            for row in stored_segments
                        ],
                    }, content.id
                return None
        # Refuse before any provider call when the plan has no transcripts left. Re-reading a
        # transcript the user already loaded (above) is free, so revisiting never costs twice.
        await (await quotas_for(db, user.id)).check("transcripts")
        return None


async def _save_for_user(
    user: AuthenticatedUser,
    video_id: str,
    title: str,
    language: str | None,
    segments: list[dict[str, object]],
    *,
    requested_lang: str | None = None,
) -> UUID:
    """Charge one transcript and save it to the user's library, atomically and at most once.

    The per-(user, video) advisory lock serialises two tabs opening the same new video: the
    second waits, finds the transcript the first saved, and is not charged again. It runs as
    the system acting for the user: owner policies scope the library writes, and only the
    system may write the quota ledger.
    """
    async with get_system_session(user.id) as db:
        await db.execute(text("select pg_advisory_xact_lock(hashtextextended(:key, 0))"), {"key": f"transcript:{user.id}:{video_id}"})
        existing = await db.scalar(select(ContentItem).where(
            ContentItem.user_id == user.id, ContentItem.source_type == "youtube", ContentItem.source_id == video_id,
        ))
        has_stored = False
        if existing is not None:
            transcript, stored = await transcript_for_content(db, existing.id, user.id)
            if transcript is not None and stored:
                has_stored = True
                if _lang_matches(transcript.language, requested_lang):
                    return existing.id
        if not has_stored:
            await (await quotas_for(db, user.id)).consume("transcripts")
        content_id = await upsert_youtube_content(db, user.id, video_id, title=title)
        await save_transcript(db, user_id=user.id, content_id=content_id, language=language, provider="freetranscript", segments=segments)
        return content_id


@router.get("/youtube/{video_id}/stream")
async def get_youtube_transcript_stream(
    video_id: str,
    request: Request,
    lang: str | None = None,
    user: AuthenticatedUser | None = Depends(get_optional_user),
):
    if not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id):
        raise HTTPException(status_code=422, detail="Invalid YouTube video ID.")
    if lang is not None and not re.fullmatch(r"[A-Za-z]{2,3}([_-][A-Za-z0-9]{2,8})*", lang):
        raise HTTPException(status_code=422, detail="Invalid language code.")

    if user:
        stored = await _check_user_transcript(user, video_id, lang)
        if stored is not None:
            data, content_id = stored
            return StreamingResponse(
                _stream_events(str(data["title"]), data["language"], list(data["segments"]), content_id),
                media_type="text/event-stream", headers=SSE_HEADERS,
            )
    else:
        # A guest's one try: the first video this IP opens, and only that one, even when another
        # video's transcript is already cached.
        await claim_guest_video(request, video_id)

    try:
        data = await load_youtube_transcript(video_id, lang)
    except TranscriptProviderError as error:
        return StreamingResponse(_failed_events(error), media_type="text/event-stream", headers=SSE_HEADERS)

    title = str(data.get("title") or "YouTube video")[:500]
    language = str(data.get("language"))[:35] if data.get("language") else lang
    segments = list(data["segments"])
    content_id = await _save_for_user(user, video_id, title, language, segments, requested_lang=lang) if user else None
    return StreamingResponse(_stream_events(title, language, segments, content_id), media_type="text/event-stream", headers=SSE_HEADERS)
