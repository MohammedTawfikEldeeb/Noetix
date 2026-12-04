from __future__ import annotations

import asyncio
import hashlib
import logging
from datetime import UTC, datetime, timedelta
from urllib.parse import quote

import httpx
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from app.config.settings import settings
from app.db.models import YoutubeTranscriptCache
from app.db.session import get_system_session
from app.utils.http import shared_client

logger = logging.getLogger(__name__)

PROVIDER_TIMEOUT = httpx.Timeout(45.0, connect=10.0)
SUPADATA_URL = "https://api.supadata.ai/v1"
SUPADATA_POLL_SECONDS = 1.0
# Whole-call limits in seconds. With a fallback behind it, the primary gets less time.
PRIMARY_DEADLINE = 45.0
PRIMARY_DEADLINE_WITH_FALLBACK = 20.0
FALLBACK_DEADLINE = 60.0
# Captions on a published video almost never change; refresh occasionally in case they do.
CACHE_MAX_AGE = timedelta(days=30)
# A "no captions" answer is remembered so the paid providers are not asked again. It expires
# because YouTube can add captions after a video is published.
UNAVAILABLE_MAX_AGE = timedelta(days=7)


class TranscriptProviderError(Exception):
    def __init__(self, code: str, message: str, retryable: bool = False):
        self.code = code
        self.message = message
        self.retryable = retryable
        # False when the fallback broke before it could confirm a "no captions" answer.
        self.confirmed = True


def normalize_language_code(language: str | None) -> str:
    """Normalize a caption language tag for cache keys and comparisons."""
    return language.strip().replace("_", "-").lower()[:35] if language else ""


def caption_language_for_preference(preference_language: str | None) -> str | None:
    """Map a user's output language preference to a YouTube caption language code, or None for default."""
    normalized = normalize_language_code(preference_language)
    if not normalized or normalized == "auto":
        return None
    if normalized.startswith("ar-"):
        return "ar"
    return normalized


async def get_youtube_transcript(video_id: str, language: str | None = None) -> dict[str, object]:
    """A transcript from FreeTranscriptAPI, else from Supadata when a key for it is configured.

    Every primary failure goes to the fallback, "no captions" included: the two services do
    not fail on the same videos. If the fallback also fails, its answer is reported only when
    it is a definite "no captions"; otherwise the primary's error is the more useful one.
    """
    fallback_enabled = bool(settings.supadata_api_key)
    try:
        deadline = PRIMARY_DEADLINE_WITH_FALLBACK if fallback_enabled else PRIMARY_DEADLINE
        try:
            async with asyncio.timeout(deadline):
                return await _from_freetranscript(video_id, language)
        except TimeoutError as exc:
            raise TranscriptProviderError("TRANSCRIPT_PROVIDER_ERROR", "The transcript service took too long.", True) from exc
    except TranscriptProviderError as primary_error:
        if not fallback_enabled:
            raise
        logger.warning("transcripts.primary_failed video=%s code=%s", video_id, primary_error.code, exc_info=True)
        try:
            try:
                async with asyncio.timeout(FALLBACK_DEADLINE):
                    return await _from_supadata(video_id, language)
            except TimeoutError as exc:
                raise TranscriptProviderError("TRANSCRIPT_PROVIDER_ERROR", "The transcript service took too long.", True) from exc
        except TranscriptProviderError as fallback_error:
            logger.warning("transcripts.fallback_failed video=%s code=%s", video_id, fallback_error.code, exc_info=True)
            if fallback_error.code == "TRANSCRIPT_UNAVAILABLE":
                raise fallback_error
            primary_error.confirmed = False
            raise primary_error


def _status_error(status: int) -> TranscriptProviderError:
    if status == 404:
        return TranscriptProviderError("TRANSCRIPT_UNAVAILABLE", "Transcript unavailable for this video.")
    message = "Transcript service limit reached. Try again later." if status in {402, 429} else "Transcript service request failed."
    return TranscriptProviderError("TRANSCRIPT_PROVIDER_ERROR", message, status == 429 or status >= 500)


def _invalid_response() -> TranscriptProviderError:
    return TranscriptProviderError("INVALID_PROVIDER_RESPONSE", "The transcript service returned invalid data.", True)


def _transcript_result(provider: str, title: object, language: object, raw_segments: list[dict[str, object]]) -> dict[str, object]:
    """Joins short caption lines into readable segments."""
    if not raw_segments:
        raise TranscriptProviderError("TRANSCRIPT_UNAVAILABLE", "No transcript is available for this video.")
    segments: list[dict[str, object]] = []
    current: dict[str, object] | None = None
    for item in raw_segments:
        if current is None:
            current = {**item}
            continue
        combined = f"{str(current['text']).rstrip()} {str(item['text']).lstrip()}"
        if len(combined) <= 420 and item["start_seconds"] - float(current["start_seconds"]) <= 42:
            start = float(current["start_seconds"])
            current["text"] = combined
            current["duration_seconds"] = max(float(current.get("duration_seconds") or 0), item["start_seconds"] + float(item.get("duration_seconds") or 0) - start)
        else:
            segments.append(current)
            current = {**item}
    if current:
        segments.append(current)
    return {"title": title, "language": language, "segments": segments, "provider": provider}


async def _from_freetranscript(video_id: str, language: str | None) -> dict[str, object]:
    headers = {"Authorization": f"Bearer {settings.freetranscript_api_key}"} if settings.freetranscript_api_key else {}
    params = {"video_url": video_id}
    cleaned_language = language.strip() if language else None
    if cleaned_language:
        params["lang"] = cleaned_language
    try:
        client = shared_client("transcripts", timeout=PROVIDER_TIMEOUT)
        response = await client.get("https://api.freetranscriptapi.com/v1/transcript", params=params, headers=headers)
    except httpx.HTTPError as exc:
        raise TranscriptProviderError("TRANSCRIPT_PROVIDER_ERROR", "Could not reach the transcript service.", True) from exc
    if response.status_code >= 400:
        raise _status_error(response.status_code)
    try:
        data = response.json()
        raw_segments = [{"text": str(item.get("text", "")).strip(), "start_seconds": float(item.get("start", 0)), "duration_seconds": item.get("duration")} for item in data.get("transcript", []) if item.get("text")]
    except (ValueError, TypeError, AttributeError) as exc:
        raise _invalid_response() from exc
    return _transcript_result("freetranscript", data.get("title"), data.get("language"), raw_segments)


async def _supadata_get(path: str, params: dict[str, str] | None = None) -> tuple[int, dict]:
    try:
        client = shared_client("supadata", timeout=PROVIDER_TIMEOUT)
        response = await client.get(f"{SUPADATA_URL}{path}", params=params, headers={"x-api-key": str(settings.supadata_api_key)})
    except httpx.HTTPError as exc:
        raise TranscriptProviderError("TRANSCRIPT_PROVIDER_ERROR", "Could not reach the transcript service.", True) from exc
    status = response.status_code
    if status >= 400:
        if status in {401, 402, 429}:
            # A wrong key or spent credits leaves no fallback until someone acts: report it.
            logger.error("transcripts.fallback_account_problem status=%s body=%s", status, response.text[:300])
        # Supadata's 404 means an unknown address or job, not a video without captions.
        raise TranscriptProviderError("TRANSCRIPT_PROVIDER_ERROR", "Transcript service request failed.", status == 429 or status >= 500)
    if status == 206:
        raise TranscriptProviderError("TRANSCRIPT_UNAVAILABLE", "No transcript is available for this video.")
    try:
        data = response.json()
    except ValueError as exc:
        raise _invalid_response() from exc
    if not isinstance(data, dict):
        raise _invalid_response()
    return status, data


async def _from_supadata(video_id: str, language: str | None) -> dict[str, object]:
    # `native` only reads captions the video already has (1 credit). The other modes generate
    # a transcript with AI, billed per minute of video.
    params = {"url": f"https://www.youtube.com/watch?v={video_id}", "mode": "native"}
    cleaned_language = normalize_language_code(language)
    if cleaned_language:
        params["lang"] = cleaned_language.split("-")[0]
    status, data = await _supadata_get("/transcript", params)
    if status == 202:
        job_id = str(data.get("jobId") or "")
        if not job_id:
            raise _invalid_response()
        while True:  # bounded by FALLBACK_DEADLINE
            await asyncio.sleep(SUPADATA_POLL_SECONDS)
            _, data = await _supadata_get(f"/transcript/{quote(job_id, safe='')}")
            if data.get("status") == "completed":
                break
            if data.get("status") == "failed":
                if "transcript-unavailable" in str(data.get("error")):
                    raise TranscriptProviderError("TRANSCRIPT_UNAVAILABLE", "No transcript is available for this video.")
                raise TranscriptProviderError("TRANSCRIPT_PROVIDER_ERROR", "Transcript service request failed.", True)
    try:
        # Times arrive in milliseconds.
        raw_segments = [
            {
                "text": " ".join(str(item["text"]).split()),
                "start_seconds": float(item.get("offset", 0)) / 1000,
                "duration_seconds": float(item["duration"]) / 1000 if item.get("duration") is not None else None,
            }
            for item in data["content"]
            if str(item.get("text") or "").strip()
        ]
    except (KeyError, ValueError, TypeError, AttributeError) as exc:
        raise _invalid_response() from exc
    result = _transcript_result("supadata", None, data.get("lang"), raw_segments)
    result["title"] = await _youtube_title(video_id)
    return result


async def _youtube_title(video_id: str) -> str | None:
    """Supadata's transcript has no title; YouTube's public oEmbed does. Best effort."""
    try:
        client = shared_client("youtube-oembed", timeout=httpx.Timeout(5.0))
        response = await client.get("https://www.youtube.com/oembed", params={"url": f"https://www.youtube.com/watch?v={video_id}", "format": "json"})
        response.raise_for_status()
        return str(response.json()["title"])
    except (httpx.HTTPError, ValueError, KeyError, TypeError):
        return None


def transcript_source_hash(segments: list[dict[str, object]] | list[object]) -> str:
    """A stable fingerprint of a transcript's text and timing, for keying cached summaries."""
    digest = hashlib.sha256()
    for segment in segments:
        text = segment["text"] if isinstance(segment, dict) else getattr(segment, "text")
        start = segment["start_seconds"] if isinstance(segment, dict) else getattr(segment, "start_seconds")
        digest.update(f"{float(start):.2f}|{len(text)}|{text};".encode("utf-8"))
    return digest.hexdigest()


async def read_cached_transcript(video_id: str, language: str | None = None, *, allow_stale: bool = False) -> dict[str, object] | None:
    """The shared copy of a transcript, or None. Never raises: the cache is an optimisation."""
    lang_key = normalize_language_code(language)
    keys = [lang_key] if not lang_key else [lang_key, ""]
    try:
        async with get_system_session() as session:
            rows = list((await session.scalars(
                select(YoutubeTranscriptCache).where(
                    YoutubeTranscriptCache.video_id == video_id,
                    YoutubeTranscriptCache.language_key.in_(keys),
                )
            )).all())
    except Exception:
        logger.warning("transcripts.cache_read_failed", exc_info=True)
        return None
    now = datetime.now(UTC)
    # A row without segments records "no captions" (see _known_unavailable).
    eligible = [candidate for candidate in rows if candidate.segments and (allow_stale or now - candidate.fetched_at <= CACHE_MAX_AGE)]
    row = next((candidate for candidate in eligible if candidate.language_key == lang_key), None)
    if row is None and lang_key:
        # Reuse a default ('') entry when its detected caption language matches what was requested.
        row = next(
            (
                candidate
                for candidate in eligible
                if candidate.language_key == "" and normalize_language_code(candidate.language) == lang_key
            ),
            None,
        )
    if row is None:
        return None
    return {"title": row.title, "language": row.language, "segments": list(row.segments), "source_hash": row.source_hash}


async def _store_cached_transcript(video_id: str, language: str | None, data: dict[str, object]) -> None:
    values = {
        "video_id": video_id,
        "language_key": normalize_language_code(language),
        "title": str(data.get("title") or "")[:500] or None,
        "language": str(data["language"])[:35] if data.get("language") else None,
        "segments": data["segments"], "source_hash": data["source_hash"], "fetched_at": datetime.now(UTC),
    }
    try:
        async with get_system_session() as session:
            await session.execute(insert(YoutubeTranscriptCache).values(**values).on_conflict_do_update(
                index_elements=[YoutubeTranscriptCache.video_id, YoutubeTranscriptCache.language_key],
                set_={key: values[key] for key in ("title", "language", "segments", "source_hash", "fetched_at")},
            ))
    except Exception:
        logger.warning("transcripts.cache_write_failed", exc_info=True)


async def _known_unavailable(video_id: str, language: str | None) -> bool:
    """Whether the providers recently said this video has no captions in this language."""
    try:
        async with get_system_session() as session:
            row = await session.get(YoutubeTranscriptCache, (video_id, normalize_language_code(language)))
    except Exception:
        logger.warning("transcripts.cache_read_failed", exc_info=True)
        return False
    return row is not None and not row.segments and datetime.now(UTC) - row.fetched_at <= UNAVAILABLE_MAX_AGE


_in_flight: dict[tuple[str, str], asyncio.Task[dict[str, object]]] = {}


async def load_youtube_transcript(video_id: str, language: str | None = None) -> dict[str, object]:
    """A transcript from the shared cache, else from the provider (then cached for everyone).

    Concurrent requests for the same video in this process share one provider call.
    """
    cached = await read_cached_transcript(video_id, language)
    if cached:
        return cached
    if await _known_unavailable(video_id, language):
        raise TranscriptProviderError("TRANSCRIPT_UNAVAILABLE", "No transcript is available for this video.")
    key = (video_id, normalize_language_code(language))
    task = _in_flight.get(key)
    if task is None:
        async def fetch() -> dict[str, object]:
            try:
                data = await get_youtube_transcript(video_id, language)
            except TranscriptProviderError as error:
                stale = await read_cached_transcript(video_id, language, allow_stale=True)
                if stale:
                    return stale
                if error.code == "TRANSCRIPT_UNAVAILABLE" and error.confirmed:
                    await _store_cached_transcript(video_id, language, {"segments": [], "source_hash": ""})
                raise
            data = {**data, "source_hash": transcript_source_hash(list(data["segments"]))}
            await _store_cached_transcript(video_id, language, data)
            return data

        task = asyncio.ensure_future(fetch())
        _in_flight[key] = task
        task.add_done_callback(lambda _: _in_flight.pop(key, None))
    return await asyncio.shield(task)
