from fastapi import APIRouter
from fastapi.responses import StreamingResponse

from app.schemas.errors import error_payload
from app.schemas.summaries import CreateSummaryRequest
from app.services.llm.base import LLMProviderError
from app.services.summaries import stream_video_summary
from app.utils.sse import sse_event

router = APIRouter(prefix="/summaries", tags=["summaries"])


@router.post("/stream")
async def create_summary_stream(request: CreateSummaryRequest):
    async def events():
        yield sse_event({"type": "stage", "message": "Preparing your video summary…"})
        try:
            async for delta in stream_video_summary(request):
                yield sse_event({"type": "delta", "text": delta})
            yield sse_event({"type": "done"})
        except (LLMProviderError, ValueError) as error:
            yield sse_event({"type": "error", **error_payload("SUMMARY_FAILED", str(error), True)["error"]})

    return StreamingResponse(events(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
