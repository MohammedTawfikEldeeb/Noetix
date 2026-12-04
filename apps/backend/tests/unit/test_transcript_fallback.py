"""The second transcript source: when it is called, what it returns and which error survives."""

import asyncio
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import httpx
import pytest

from app.config.settings import settings
from app.services import transcripts as service

VIDEO = "dQw4w9WgXcQ"
PRIMARY_HOST = "api.freetranscriptapi.com"
SUPADATA_HOST = "api.supadata.ai"

PRIMARY_OK = httpx.Response(200, json={"title": "Primary title", "language": "en", "transcript": [{"text": "from primary", "start": 1.5, "duration": 2}]})
SUPADATA_OK = httpx.Response(200, json={"lang": "en", "availableLangs": ["en"], "content": [
    {"text": "from\nsupadata", "offset": 1500, "duration": 2000, "lang": "en"},
    {"text": "much later", "offset": 90_000, "duration": 1000, "lang": "en"},
]})
SUPADATA_NO_CAPTIONS = httpx.Response(206, json={"error": "transcript-unavailable"})


def install(monkeypatch, *, primary, supadata=(), key="supadata-key"):
    """Routes outbound requests to fake services and returns the requests made."""
    requests: list[httpx.Request] = []
    supadata_replies = list(supadata)

    async def handle(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.url.host == PRIMARY_HOST:
            if callable(primary):
                return await primary()
            return primary
        if request.url.host == SUPADATA_HOST:
            return supadata_replies.pop(0)
        return httpx.Response(200, json={"title": "Title from YouTube"})

    client = httpx.AsyncClient(transport=httpx.MockTransport(handle))
    monkeypatch.setattr(service, "shared_client", lambda *_args, **_kwargs: client)
    monkeypatch.setattr(settings, "supadata_api_key", key)
    monkeypatch.setattr(service, "SUPADATA_POLL_SECONDS", 0)
    return requests


def hosts(requests):
    return [request.url.host for request in requests]


@pytest.mark.asyncio
async def test_a_working_primary_never_calls_the_fallback(monkeypatch):
    requests = install(monkeypatch, primary=PRIMARY_OK)

    data = await service.get_youtube_transcript(VIDEO)

    assert data["provider"] == "freetranscript"
    assert data["title"] == "Primary title"
    assert hosts(requests) == [PRIMARY_HOST]


@pytest.mark.asyncio
@pytest.mark.parametrize("failure", [
    httpx.Response(524, text="timeout"),
    httpx.Response(402, json={}),
    httpx.Response(404, json={}),
    httpx.Response(200, text="not json"),
    httpx.Response(200, json=["unexpected"]),
    httpx.Response(200, json={"transcript": []}),
])
async def test_every_primary_failure_is_served_by_the_fallback(monkeypatch, failure):
    requests = install(monkeypatch, primary=failure, supadata=[SUPADATA_OK])

    data = await service.get_youtube_transcript(VIDEO, "ar_EG")

    assert data["provider"] == "supadata"
    assert data["title"] == "Title from YouTube"
    # Milliseconds become seconds, and line breaks inside a caption are folded.
    assert data["segments"] == [
        {"text": "from supadata", "start_seconds": 1.5, "duration_seconds": 2.0},
        {"text": "much later", "start_seconds": 90.0, "duration_seconds": 1.0},
    ]
    asked = requests[1]
    assert asked.headers["x-api-key"] == "supadata-key"
    # Never an AI-generated transcript, which is billed per minute of video.
    assert asked.url.params["mode"] == "native"
    assert asked.url.params["lang"] == "ar"


@pytest.mark.asyncio
async def test_a_slow_primary_is_abandoned_for_the_fallback(monkeypatch):
    async def never():
        await asyncio.sleep(30)
        return PRIMARY_OK

    install(monkeypatch, primary=never, supadata=[SUPADATA_OK])
    monkeypatch.setattr(service, "PRIMARY_DEADLINE_WITH_FALLBACK", 0.05)

    data = await service.get_youtube_transcript(VIDEO)

    assert data["provider"] == "supadata"


@pytest.mark.asyncio
async def test_a_long_video_job_is_polled_until_it_completes(monkeypatch):
    requests = install(monkeypatch, primary=httpx.Response(524), supadata=[
        httpx.Response(202, json={"jobId": "job-1"}),
        httpx.Response(200, json={"status": "active"}),
        httpx.Response(200, json={"status": "completed", "lang": "en", "content": [{"text": "done", "offset": 0, "duration": 500}]}),
    ])

    data = await service.get_youtube_transcript(VIDEO)

    assert data["segments"][0]["text"] == "done"
    assert [r.url.path for r in requests if r.url.host == SUPADATA_HOST] == ["/v1/transcript", "/v1/transcript/job-1", "/v1/transcript/job-1"]


@pytest.mark.asyncio
async def test_a_job_that_never_finishes_ends_with_the_primary_error(monkeypatch):
    install(monkeypatch, primary=httpx.Response(524), supadata=[
        httpx.Response(202, json={"jobId": "job-1"}), *[httpx.Response(200, json={"status": "active"})] * 10_000,
    ])
    monkeypatch.setattr(service, "SUPADATA_POLL_SECONDS", 0.01)
    monkeypatch.setattr(service, "FALLBACK_DEADLINE", 0.05)

    with pytest.raises(service.TranscriptProviderError) as caught:
        await service.get_youtube_transcript(VIDEO)

    assert caught.value.code == "TRANSCRIPT_PROVIDER_ERROR"
    assert caught.value.retryable


@pytest.mark.asyncio
@pytest.mark.parametrize("fallback_reply", [
    SUPADATA_NO_CAPTIONS,
    httpx.Response(200, json={"content": [], "lang": "en"}),
])
async def test_the_fallback_finding_no_captions_is_a_definite_answer(monkeypatch, fallback_reply):
    install(monkeypatch, primary=httpx.Response(524), supadata=[fallback_reply])

    with pytest.raises(service.TranscriptProviderError) as caught:
        await service.get_youtube_transcript(VIDEO)

    assert caught.value.code == "TRANSCRIPT_UNAVAILABLE"
    assert not caught.value.retryable


@pytest.mark.asyncio
@pytest.mark.parametrize("fallback_reply", [
    httpx.Response(429, json={"error": "limit-exceeded"}),
    httpx.Response(404, json={"error": "not-found"}),
    httpx.Response(500, json={}),
    httpx.Response(200, json={"unexpected": True}),
])
async def test_a_broken_fallback_leaves_the_primary_error(monkeypatch, fallback_reply):
    # A "no captions" answer from the primary must survive, because the route retries the
    # default caption language when the preferred one is unavailable.
    install(monkeypatch, primary=httpx.Response(404), supadata=[fallback_reply])

    with pytest.raises(service.TranscriptProviderError) as caught:
        await service.get_youtube_transcript(VIDEO)

    assert caught.value.code == "TRANSCRIPT_UNAVAILABLE"


@pytest.mark.asyncio
async def test_without_a_key_nothing_changes(monkeypatch):
    requests = install(monkeypatch, primary=httpx.Response(524), key=None)

    with pytest.raises(service.TranscriptProviderError) as caught:
        await service.get_youtube_transcript(VIDEO)

    assert caught.value.code == "TRANSCRIPT_PROVIDER_ERROR"
    assert hosts(requests) == [PRIMARY_HOST]


def memory_cache(monkeypatch):
    """Stands in for the cache table, keeping the real read functions."""
    rows = {}

    class Session:
        async def get(self, _model, key):
            return rows.get(key)

        async def scalars(self, _statement):
            return SimpleNamespace(all=lambda: list(rows.values()))

    @asynccontextmanager
    async def system_session(_user_id=None):
        yield Session()

    async def store(video_id, language, data):
        key = service.normalize_language_code(language)
        rows[(video_id, key)] = SimpleNamespace(language_key=key, segments=data["segments"], fetched_at=datetime.now(UTC))

    monkeypatch.setattr(service, "get_system_session", system_session)
    monkeypatch.setattr(service, "_store_cached_transcript", store)
    return rows


async def ask_for_missing_video():
    with pytest.raises(service.TranscriptProviderError) as caught:
        await service.load_youtube_transcript(VIDEO)
    return caught.value.code


@pytest.mark.asyncio
async def test_a_video_without_captions_is_not_asked_for_again(monkeypatch):
    rows = memory_cache(monkeypatch)
    requests = install(monkeypatch, primary=httpx.Response(404), supadata=[SUPADATA_NO_CAPTIONS] * 2)

    assert await ask_for_missing_video() == "TRANSCRIPT_UNAVAILABLE"
    assert await ask_for_missing_video() == "TRANSCRIPT_UNAVAILABLE"
    assert hosts(requests) == [PRIMARY_HOST, SUPADATA_HOST]

    # Once the answer expires the providers are asked again.
    rows[(VIDEO, "")].fetched_at -= service.UNAVAILABLE_MAX_AGE + timedelta(seconds=1)
    await ask_for_missing_video()
    assert len(requests) == 4


@pytest.mark.asyncio
@pytest.mark.parametrize("primary,fallback", [
    (httpx.Response(500), httpx.Response(500, json={})),
    (httpx.Response(404), httpx.Response(429, json={})),
])
async def test_an_unconfirmed_failure_is_not_remembered(monkeypatch, primary, fallback):
    rows = memory_cache(monkeypatch)
    install(monkeypatch, primary=primary, supadata=[fallback])

    await ask_for_missing_video()

    assert rows == {}
