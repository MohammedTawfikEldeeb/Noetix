import json
import os
import re
from typing import Literal

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, HttpUrl
import httpx

from app.services.content import ContentError, extract_webpage

app = FastAPI(title="Noetix API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"chrome-extension://.*",
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)


class ProcessRequest(BaseModel):
    source_type: Literal["youtube", "webpage"]
    url: HttpUrl
    language: str | None = None
    title: str | None = None
    author: str | None = None
    transcript: list[dict[str, float | str]] | None = None


@app.get("/api/v1/transcripts/youtube/{video_id}/stream")
async def get_youtube_transcript_stream(video_id: str, lang: str | None = None):
    if not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id):
        from fastapi.responses import JSONResponse
        return JSONResponse(status_code=422, content={"error": {"code": "INVALID_VIDEO_ID", "message": "Invalid YouTube video ID.", "retryable": False, "request_id": None}})

    async def events():
        yield f"data: {json.dumps({'type': 'stage', 'stage': 'fetching_transcript', 'message': 'Loading transcript…'})}\n\n"
        try:
            api_key = os.getenv("FREETRANSCRIPT_API_KEY")
            headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
            params = {"video_url": video_id}
            if lang:
                params["lang"] = lang
            async with httpx.AsyncClient(timeout=httpx.Timeout(45.0, connect=10.0), follow_redirects=False) as client:
                response = await client.get("https://api.freetranscriptapi.com/v1/transcript", params=params, headers=headers)
            if response.status_code >= 400:
                status = response.status_code
                message = "Transcript unavailable for this video." if status == 404 else "Transcript service limit reached. Try again later." if status == 429 else "Transcript service request failed."
                yield f"data: {json.dumps({'type': 'error', 'code': 'TRANSCRIPT_UNAVAILABLE' if status == 404 else 'TRANSCRIPT_PROVIDER_ERROR', 'message': message, 'retryable': status == 429 or status >= 500})}\n\n"
                return
            data = response.json()
            raw_segments = [{"text": str(item.get("text", "")).strip(), "start_seconds": float(item.get("start", 0)), "duration_seconds": item.get("duration")} for item in data.get("transcript", []) if item.get("text")]
            if not raw_segments:
                yield f"data: {json.dumps({'type': 'error', 'code': 'TRANSCRIPT_UNAVAILABLE', 'message': 'No transcript is available for this video.', 'retryable': False})}\n\n"
                return
            # Group tiny caption fragments into readable transcript paragraphs.
            segments = []
            current = None
            for item in raw_segments:
                if current is None:
                    current = {**item}
                    continue
                current_end = current["start_seconds"] + (current.get("duration_seconds") or 0)
                combined = f"{current['text'].rstrip()} {item['text'].lstrip()}"
                if len(combined) <= 420 and item["start_seconds"] - current["start_seconds"] <= 42:
                    current["text"] = combined
                    current["duration_seconds"] = max(current.get("duration_seconds") or 0, item["start_seconds"] + (item.get("duration_seconds") or 0) - current["start_seconds"])
                else:
                    segments.append(current)
                    current = {**item}
            if current is not None:
                segments.append(current)
            # Yield paragraphs progressively so the panel starts rendering before the final event.
            for offset in range(0, len(segments), 3):
                batch = segments[offset:offset + 3]
                yield f"data: {json.dumps({'type': 'chunk', 'segments': batch})}\n\n"
            yield f"data: {json.dumps({'type': 'result', 'data': {'title': data.get('title'), 'language': data.get('language'), 'segment_count': len(segments)}})}\n\n"
        except (httpx.HTTPError, ValueError):
            yield f"data: {json.dumps({'type': 'error', 'code': 'TRANSCRIPT_PROVIDER_ERROR', 'message': 'Could not reach the transcript service.', 'retryable': True})}\n\n"

    return StreamingResponse(events(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


def api_error(error: ContentError) -> dict[str, object]:
    return {"error": {"code": error.code, "message": error.message, "retryable": error.retryable, "request_id": None}}


async def process_payload(request: ProcessRequest, emit=None) -> dict[str, object]:
    url = str(request.url)
    if emit:
        await emit("detecting_source", "Checking the source URL")
    if request.source_type == "webpage":
        if emit:
            await emit("extracting_content", "Fetching and extracting the webpage")
        extracted = await extract_webpage(url)
        return {"source": {"source_type": "webpage", "url": url, "title": extracted["title"] or request.title, "author": extracted["author"], "duration_seconds": None}, "content": extracted["content"], "transcript_status": "not_applicable", "transcript": [], "warnings": []}

    parsed_match = re.search(r"(?:v=|youtu\.be/|shorts/|embed/)([A-Za-z0-9_-]{11})", url)
    if not parsed_match:
        raise ContentError("INVALID_YOUTUBE_URL", "Provide a YouTube video URL.")
    transcript = request.transcript or []
    content = "\n".join(str(segment.get("text", "")).strip() for segment in transcript if segment.get("text"))
    if emit:
        await emit("retrieving_captions", "Using captions available from the open YouTube player")
    return {"source": {"source_type": "youtube", "url": url, "title": request.title, "author": request.author, "duration_seconds": None}, "content": content, "transcript_status": "available" if transcript else "unavailable", "transcript": transcript, "warnings": [] if transcript else ["Captions were not available from the open player. Open YouTube's transcript panel and try again."]}


@app.get("/api/v1/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/api/v1/content/process")
async def process_content(request: ProcessRequest):
    try:
        return await process_payload(request)
    except ContentError as error:
        from fastapi.responses import JSONResponse
        return JSONResponse(status_code=error.status_code, content=api_error(error))


@app.post("/api/v1/content/process/stream")
async def process_content_stream(request: ProcessRequest, http_request: Request):
    async def events():
        async def emit(stage: str, message: str):
            yield_data = {"type": "stage", "stage": stage, "message": message}
            return f"data: {json.dumps(yield_data)}\n\n"

        queue: list[str] = []
        async def stage(stage_name: str, message: str):
            queue.append(await emit(stage_name, message))

        try:
            # The extractors invoke these stage callbacks before each bounded unit of work.
            task = __import__("asyncio").create_task(process_payload(request, stage))
            while not task.done():
                while queue:
                    yield queue.pop(0)
                if await http_request.is_disconnected():
                    task.cancel()
                    return
                await __import__("asyncio").sleep(0.05)
            while queue:
                yield queue.pop(0)
            result = await task
            yield f"data: {json.dumps({'type': 'result', 'data': result})}\n\n"
        except ContentError as error:
            yield f"data: {json.dumps({'type': 'error', **api_error(error)['error']})}\n\n"
        except Exception:
            yield f"data: {json.dumps({'type': 'error', 'code': 'INTERNAL_ERROR', 'message': 'Processing failed unexpectedly.', 'retryable': False})}\n\n"

    return StreamingResponse(events(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
