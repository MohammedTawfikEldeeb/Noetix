import re
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import select, text

from app.auth.rate_limit import claim_guest_video
from app.auth.security import AuthenticatedUser, get_optional_user
from app.db.models import ContentItem, UserPreference
from app.db.session import get_system_session, get_user_session
from app.schemas.errors import error_payload
from app.services.billing.errors import BillingError
from app.services.billing.quotas import quotas_for
from app.services.content_store import save_transcript, transcript_for_content, upsert_youtube_content
from app.services.transcripts import (
    TranscriptProviderError,
    caption_language_for_preference,
    load_youtube_transcript,
    normalize_language_code,
)
from app.utils.sse import guarded_stream, sse_event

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
) -> tuple[tuple[dict[str, object], UUID] | None, str | None]:
    """Return `(stored, preferred_lang)` for a signed-in user.

    If a stored transcript matches `lang`, returns it immediately. Otherwise checks quota for new
    videos and resolves the user's preferred caption language from `UserPreference.language` when
    `lang` was not explicitly requested. Switching languages on an already-saved video does not
    check or spend another transcript unit.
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
                    return ({
                        "title": content.title,
                        "language": transcript.language,
                        "segments": [
                            {"text": row.text, "start_seconds": row.start_seconds, "duration_seconds": row.duration_seconds}
                            for row in stored_segments
                        ],
                    }, content.id), None
                return None, None
        # Refuse before any provider call when the plan has no transcripts left. Re-reading a
        # transcript the user already loaded (above) is free, so revisiting never costs twice.
        await (await quotas_for(db, user.id)).check("transcripts")
        preferred_lang: str | None = None
        if lang is None:
            preference = await db.get(UserPreference, user.id)
            preferred_lang = caption_language_for_preference(preference.language if preference else None)
        return None, preferred_lang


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

    preferred_lang: str | None = None
    if user:
        stored, preferred_lang = await _check_user_transcript(user, video_id, lang)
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

    effective_lang = lang or preferred_lang

    async def fetch_and_stream_events():
        yield sse_event({"type": "stage", "stage": "fetching_transcript", "message": "Loading transcript…"})
        resolved_lang = effective_lang
        try:
            data = await load_youtube_transcript(video_id, resolved_lang)
        except TranscriptProviderError as error:
            if lang is None and preferred_lang is not None and error.code == "TRANSCRIPT_UNAVAILABLE":
                # User preference language wasn't available on this video; fall back to default captions.
                try:
                    data = await load_youtube_transcript(video_id, None)
                    resolved_lang = None
                except TranscriptProviderError as fallback_error:
                    yield sse_event({"type": "error", **error_payload(fallback_error.code, fallback_error.message, fallback_error.retryable)["error"]})
                    return
            else:
                yield sse_event({"type": "error", **error_payload(error.code, error.message, error.retryable)["error"]})
                return

        title = str(data.get("title") or "YouTube video")[:500]
        language = str(data.get("language"))[:35] if data.get("language") else resolved_lang
        segments = list(data["segments"])
        try:
            content_id = await _save_for_user(user, video_id, title, language, segments, requested_lang=lang) if user else None
        except BillingError as error:
            yield sse_event({"type": "error", **error.payload()["error"]})
            return
        yield sse_event({"type": "chunk", "segments": segments})
        result: dict[str, object] = {"title": title, "language": language, "segment_count": len(segments)}
        if content_id:
            result["content_id"] = str(content_id)
        yield sse_event({"type": "result", "data": result})

    return StreamingResponse(guarded_stream(fetch_and_stream_events()), media_type="text/event-stream", headers=SSE_HEADERS)
