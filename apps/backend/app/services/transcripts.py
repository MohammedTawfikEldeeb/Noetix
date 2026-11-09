from __future__ import annotations

import httpx

from app.config.settings import settings


class TranscriptProviderError(Exception):
    def __init__(self, code: str, message: str, retryable: bool = False):
        self.code = code
        self.message = message
        self.retryable = retryable


async def get_youtube_transcript(video_id: str, language: str | None = None) -> dict[str, object]:
    headers = {"Authorization": f"Bearer {settings.freetranscript_api_key}"} if settings.freetranscript_api_key else {}
    params = {"video_url": video_id}
    if language:
        params["lang"] = language
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(45.0, connect=10.0), follow_redirects=False) as client:
            response = await client.get("https://api.freetranscriptapi.com/v1/transcript", params=params, headers=headers)
    except httpx.HTTPError as exc:
        raise TranscriptProviderError("TRANSCRIPT_PROVIDER_ERROR", "Could not reach the transcript service.", True) from exc
    if response.status_code >= 400:
        status = response.status_code
        message = "Transcript unavailable for this video." if status == 404 else "Transcript service limit reached. Try again later." if status in {402, 429} else "Transcript service request failed."
        raise TranscriptProviderError("TRANSCRIPT_UNAVAILABLE" if status == 404 else "TRANSCRIPT_PROVIDER_ERROR", message, status == 429 or status >= 500)
    try:
        data = response.json()
    except ValueError as exc:
        raise TranscriptProviderError("INVALID_PROVIDER_RESPONSE", "The transcript service returned invalid data.", True) from exc
    raw_segments = [{"text": str(item.get("text", "")).strip(), "start_seconds": float(item.get("start", 0)), "duration_seconds": item.get("duration")} for item in data.get("transcript", []) if item.get("text")]
    if not raw_segments:
        raise TranscriptProviderError("TRANSCRIPT_UNAVAILABLE", "No transcript is available for this video.")
    segments: list[dict[str, object]] = []
    current: dict[str, object] | None = None
    for item in raw_segments:
        if current is None:
            current = {**item}
            continue
        combined = f"{str(current['text']).rstrip()} {item['text'].lstrip()}"
        if len(combined) <= 420 and item["start_seconds"] - float(current["start_seconds"]) <= 42:
            start = float(current["start_seconds"])
            current["text"] = combined
            current["duration_seconds"] = max(float(current.get("duration_seconds") or 0), item["start_seconds"] + float(item.get("duration_seconds") or 0) - start)
        else:
            segments.append(current)
            current = {**item}
    if current:
        segments.append(current)
    return {"title": data.get("title"), "language": data.get("language"), "segments": segments}
