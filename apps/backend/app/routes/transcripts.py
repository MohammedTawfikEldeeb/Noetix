import re

from fastapi import APIRouter
from fastapi.responses import StreamingResponse

from app.schemas.errors import error_payload
from app.services.transcripts import TranscriptProviderError, get_youtube_transcript
from app.utils.sse import sse_event

router = APIRouter(prefix="/transcripts", tags=["transcripts"])


@router.get("/youtube/{video_id}/stream")
async def get_youtube_transcript_stream(video_id: str, lang: str | None = None):
    if not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id):
        from fastapi.responses import JSONResponse
        return JSONResponse(status_code=422, content=error_payload("INVALID_VIDEO_ID", "Invalid YouTube video ID."))

    async def events():
        yield sse_event({"type": "stage", "stage": "fetching_transcript", "message": "Loading transcript…"})
        try:
            data = await get_youtube_transcript(video_id, lang)
            segments = data["segments"]
            for offset in range(0, len(segments), 3):
                yield sse_event({"type": "chunk", "segments": segments[offset:offset + 3]})
            yield sse_event({"type": "result", "data": {"title": data["title"], "language": data["language"], "segment_count": len(segments)}})
        except TranscriptProviderError as error:
            yield sse_event({"type": "error", **error_payload(error.code, error.message, error.retryable)["error"]})

    return StreamingResponse(events(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
