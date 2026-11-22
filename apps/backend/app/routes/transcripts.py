import re
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy import select

from app.auth.security import AuthenticatedUser, get_optional_user
from app.db.models import ContentItem
from app.db.session import get_user_session
from app.schemas.errors import error_payload
from app.services.billing.quotas import quotas_for
from app.services.content_store import save_transcript, transcript_for_content, upsert_youtube_content
from app.services.transcripts import TranscriptProviderError, get_youtube_transcript
from app.utils.sse import sse_event

router = APIRouter(prefix="/transcripts", tags=["transcripts"])


def _stream_events(title: str, language: str | None, segments: list[dict[str, object]], content_id: UUID):
    async def events():
        yield sse_event({"type": "stage", "stage": "fetching_transcript", "message": "Loading transcript…"})
        for offset in range(0, len(segments), 3):
            yield sse_event({"type": "chunk", "segments": segments[offset:offset + 3]})
        yield sse_event({
            "type": "result",
            "data": {"title": title, "language": language, "segment_count": len(segments), "content_id": str(content_id)},
        })

    return events()


def _guest_stream_events(title: str, language: str | None, segments: list[dict[str, object]]):
    async def events():
        yield sse_event({"type": "stage", "stage": "fetching_transcript", "message": "Loading transcript…"})
        for offset in range(0, len(segments), 3):
            yield sse_event({"type": "chunk", "segments": segments[offset:offset + 3]})
        yield sse_event({
            "type": "result",
            "data": {"title": title, "language": language, "segment_count": len(segments)},
        })

    return events()


def _failed_events(error: TranscriptProviderError):
    async def events():
        yield sse_event({"type": "stage", "stage": "fetching_transcript", "message": "Loading transcript…"})
        yield sse_event({"type": "error", **error_payload(error.code, error.message, error.retryable)["error"]})

    return events()


@router.get("/youtube/{video_id}/stream")
async def get_youtube_transcript_stream(
    video_id: str,
    lang: str | None = None,
    user: AuthenticatedUser | None = Depends(get_optional_user),
):
    if not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id):
        raise HTTPException(status_code=422, detail="Invalid YouTube video ID.")

    data: dict[str, object] | None = None
    content_id: UUID | None = None
    if user:
        async with get_user_session(user.id) as db:
            content = await db.scalar(select(ContentItem).where(
                ContentItem.user_id == user.id,
                ContentItem.source_type == "youtube",
                ContentItem.source_id == video_id,
            ))
            if content is not None:
                transcript, stored_segments = await transcript_for_content(db, content.id, user.id)
                if transcript is not None and stored_segments:
                    data = {
                        "title": content.title,
                        "language": transcript.language,
                        "segments": [
                            {"text": row.text, "start_seconds": row.start_seconds, "duration_seconds": row.duration_seconds}
                            for row in stored_segments
                        ],
                    }
                    content_id = content.id
    if data is None:
        # Only a transcript we have to go and fetch counts against the plan; re-reading one the
        # user already loaded is free, so revisiting a video never costs them twice.
        if user:
            async with get_user_session(user.id) as db:
                await (await quotas_for(db, user.id)).consume("transcripts")
        try:
            data = await get_youtube_transcript(video_id, lang)
        except TranscriptProviderError as error:
            if user:
                async with get_user_session(user.id) as db:
                    await (await quotas_for(db, user.id)).refund("transcripts")
            return StreamingResponse(_failed_events(error), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})
        title = str(data.get("title") or "YouTube video")[:500]
        segments = list(data["segments"])
        language = str(data.get("language"))[:35] if data.get("language") else lang
        if user:
            async with get_user_session(user.id) as db:
                content_id = await upsert_youtube_content(db, user.id, video_id, title=title)
                await save_transcript(
                    db,
                    user_id=user.id,
                    content_id=content_id,
                    language=language,
                    provider="freetranscript",
                    segments=segments,
                )

    assert data is not None
    title = str(data.get("title") or "YouTube video")
    language = str(data.get("language")) if data.get("language") else lang
    segments = list(data["segments"])
    return StreamingResponse(
        _stream_events(title, language, segments, content_id) if content_id else _guest_stream_events(title, language, segments),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
