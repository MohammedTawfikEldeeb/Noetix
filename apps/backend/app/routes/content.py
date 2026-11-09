import asyncio
import json
import re

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, StreamingResponse

from app.schemas.content import ProcessContentRequest
from app.schemas.errors import error_payload
from app.services.content import ContentError, extract_webpage
from app.utils.sse import sse_event

router = APIRouter(prefix="/content", tags=["content"])


async def process_payload(request: ProcessContentRequest, emit=None) -> dict[str, object]:
    url = str(request.url)
    if emit:
        await emit("detecting_source", "Checking the source URL")
    if request.source_type == "webpage":
        if emit:
            await emit("extracting_content", "Fetching and extracting the webpage")
        extracted = await extract_webpage(url)
        return {"source": {"source_type": "webpage", "url": url, "title": extracted["title"] or request.title, "author": extracted["author"], "duration_seconds": None}, "content": extracted["content"], "transcript_status": "not_applicable", "transcript": [], "warnings": []}
    match = re.search(r"(?:v=|youtu\.be/|shorts/|embed/)([A-Za-z0-9_-]{11})", url)
    if not match:
        raise ContentError("INVALID_YOUTUBE_URL", "Provide a YouTube video URL.")
    transcript = request.transcript or []
    content = "\n".join(str(segment.get("text", "")).strip() for segment in transcript if segment.get("text"))
    if emit:
        await emit("retrieving_captions", "Using available transcript text")
    return {"source": {"source_type": "youtube", "url": url, "title": request.title, "author": request.author, "duration_seconds": None}, "content": content, "transcript_status": "available" if transcript else "unavailable", "transcript": transcript, "warnings": [] if transcript else ["Transcript text was not supplied."]}


@router.post("/process")
async def process_content(request: ProcessContentRequest):
    try:
        return await process_payload(request)
    except ContentError as error:
        return JSONResponse(status_code=error.status_code, content=error_payload(error.code, error.message, error.retryable))


@router.post("/process/stream")
async def process_content_stream(request: ProcessContentRequest, http_request: Request):
    async def events():
        queue: list[str] = []

        async def stage(stage_name: str, message: str):
            queue.append(sse_event({"type": "stage", "stage": stage_name, "message": message}))

        try:
            task = asyncio.create_task(process_payload(request, stage))
            while not task.done():
                while queue:
                    yield queue.pop(0)
                if await http_request.is_disconnected():
                    task.cancel()
                    return
                await asyncio.sleep(0.05)
            while queue:
                yield queue.pop(0)
            yield sse_event({"type": "result", "data": await task})
        except ContentError as error:
            yield sse_event({"type": "error", **error_payload(error.code, error.message, error.retryable)["error"]})
        except Exception:
            yield sse_event({"type": "error", **error_payload("INTERNAL_ERROR", "Processing failed unexpectedly.")["error"]})

    return StreamingResponse(events(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
