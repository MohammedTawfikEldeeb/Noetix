"""A signed-out visitor, over HTTP against the real database and the real per-IP limiter.

The product rule: a guest gets ONE summary (video, webpage or selected text, all share it), then
the API answers `sign_in_required`, which the extension turns into its sign-in prompt. Only the
transcript provider and the model's network call are faked.
"""

import asyncio
import json

import httpx
import pytest
from sqlalchemy import text

from app.routes import guest as guest_routes
from app.routes import summaries as summary_routes
from app.routes import transcripts as transcript_routes
from app.services.billing import metering
from app.services.llm.base import ChatStream, LLMProviderError

# tests/conftest.py stubs the guest checks out for database-free tests; here the real ones run.
pytestmark = pytest.mark.guest_trial

VIDEO = "dQw4w9WgXcQ"
OTHER_VIDEO = "abcdefghijk"
SEGMENTS = [{"text": f"The speaker explains pricing point number {n}.", "start_seconds": float(n * 10)} for n in range(12)]
PAGE = {"title": "A page", "url": "https://example.com/a", "text": "Pricing explained in plain words. " * 60}
ANSWER = "## Summary\n\n- One point"


class FakeProvider:
    calls = 0

    system_prompt = ""

    def stream_chat(self, messages, **_kwargs):
        type(self).system_prompt = messages[0]["content"]

        async def produce(_stream):
            type(self).calls += 1
            yield ANSWER

        return ChatStream(produce)


class BrokenProvider:
    def stream_chat(self, messages, **_kwargs):
        async def produce(_stream):
            raise LLMProviderError("provider down", provider="test", status_code=503)
            yield ""  # pragma: no cover - makes this an async generator

        return ChatStream(produce)


@pytest.fixture(autouse=True)
def guest_world(monkeypatch, admin_engine):
    def forget_guests():
        # Guest allowances are pinned to the IP for 30 days: start and end every test clean.
        # Only ever the local test database (the integration conftest guarantees the URL).
        with admin_engine.begin() as connection:
            connection.execute(text("DELETE FROM auth_rate_limits"))

    async def fake_load(video_id, _lang=None):
        return {"title": "Pricing video", "language": "en", "segments": SEGMENTS}

    async def fake_cached(video_id):
        return {"title": "Pricing video", "language": "en", "segments": SEGMENTS}

    def use(provider):
        async def authorize(*args, **kwargs):
            llm = await metering.authorize_ai_call(*args, **kwargs)  # the real guest limiter
            llm.provider_factory = provider
            return llm

        monkeypatch.setattr(guest_routes, "authorize_ai_call", authorize)
        monkeypatch.setattr(summary_routes, "authorize_ai_call", authorize)

    monkeypatch.setattr(transcript_routes, "load_youtube_transcript", fake_load)
    monkeypatch.setattr(summary_routes, "cached_transcript_for_summary", fake_cached)
    monkeypatch.setattr(guest_routes, "cached_transcript_for_summary", fake_cached)
    FakeProvider.calls = 0
    use(FakeProvider)
    forget_guests()
    yield use
    forget_guests()


def _events(response) -> list[dict]:
    return [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]


def _transcript(client, video=VIDEO):
    return client.get(f"/api/v1/transcripts/youtube/{video}/stream")


def _video_summary(client, video=VIDEO, **overrides):
    return client.post("/api/v1/summaries/stream", json={"source_url": f"https://www.youtube.com/watch?v={video}", **overrides})


def _page_summary(client, **overrides):
    return client.post("/api/v1/guest/webpage/summary/stream", json={**PAGE, **overrides})


def _assert_summary(response):
    assert response.status_code == 200, response.text
    events = _events(response)
    assert events[-1]["type"] == "done", events
    assert "".join(e["text"] for e in events if e["type"] == "delta") == ANSWER


def _assert_sign_in(response):
    assert response.status_code == 429, response.text
    assert response.json()["error"]["code"] == "sign_in_required"
    assert "Sign in" in response.json()["error"]["message"]


def _video_first(client):
    assert _transcript(client).status_code == 200
    _assert_summary(_video_summary(client))


FIRST = {"video": _video_first, "webpage": lambda client: _assert_summary(_page_summary(client)),
         "selection": lambda client: _assert_summary(_page_summary(client, selection_text="Pricing explained in plain words. " * 20))}


@pytest.mark.parametrize("first", list(FIRST))
@pytest.mark.parametrize("second", ["same video", "quick video", "webpage", "selection"])
def test_a_guest_gets_one_summary_whatever_comes_first_or_second(client, first, second):
    # The video a guest may open at all is their trial video, so claim it up front.
    assert _transcript(client).status_code == 200
    if first == "video":
        _assert_summary(_video_summary(client))
    else:
        FIRST[first](client)

    attempt = {
        "same video": lambda: _video_summary(client),
        "quick video": lambda: _video_summary(client, summary_type="quick"),
        "webpage": lambda: _page_summary(client),
        "selection": lambda: _page_summary(client, selection_text="Another passage entirely. " * 20),
    }[second]

    _assert_sign_in(attempt())
    assert FakeProvider.calls == 1  # the model ran exactly once for this guest


def test_a_guest_video_summary_is_asked_for_in_the_transcripts_language(client):
    _video_first(client)
    assert "Respond entirely in English." in FakeProvider.system_prompt


def test_a_guest_cannot_regenerate_and_the_attempt_costs_nothing(client):
    assert _transcript(client).status_code == 200
    _assert_sign_in(_video_summary(client, force_regenerate=True))
    _assert_summary(_video_summary(client))


def test_a_guest_cannot_open_or_summarise_a_second_video(client):
    _video_first(client)
    _assert_sign_in(_transcript(client, OTHER_VIDEO))
    _assert_sign_in(_video_summary(client, OTHER_VIDEO))
    assert _transcript(client).status_code == 200  # reopening the trial video stays free


def test_a_guest_cannot_summarise_a_video_they_never_opened(client):
    _assert_sign_in(_video_summary(client))
    assert FakeProvider.calls == 0


def test_a_failed_summary_does_not_cost_the_free_one(client, guest_world):
    guest_world(BrokenProvider)
    for _ in range(3):
        events = _events(_page_summary(client))
        # One readable error and nothing after it.
        assert [(e["type"], e.get("code")) for e in events] == [("error", "SUMMARY_FAILED")], events
    guest_world(FakeProvider)
    _assert_summary(_page_summary(client))
    _assert_sign_in(_page_summary(client))


def test_a_failed_chat_or_note_gives_that_use_back_too(client, guest_world, admin_engine):
    chat = {"body": "What is this page about?", "title": "A page", "page_text": PAGE["text"]}
    guest_world(BrokenProvider)
    for _ in range(4):
        events = _events(client.post("/api/v1/guest/chat/stream", json=chat))
        assert [e.get("code") for e in events] == ["CHAT_FAILED"], events
    guest_world(FakeProvider)
    # Both free chat messages are still there, and only two.
    _assert_summary(client.post("/api/v1/guest/chat/stream", json=chat))
    guest_world(BrokenProvider)
    assert _events(client.post("/api/v1/guest/chat/stream", json=chat))[-1]["code"] == "CHAT_FAILED"
    guest_world(FakeProvider)
    _assert_summary(client.post("/api/v1/guest/chat/stream", json=chat))
    _assert_sign_in(client.post("/api/v1/guest/chat/stream", json=chat))


def test_a_rejected_request_does_not_cost_the_free_summary(client):
    assert _page_summary(client, text="   ").status_code == 422
    _assert_summary(_page_summary(client))


def test_a_made_up_bearer_token_does_not_open_a_second_try(client):
    _assert_summary(_page_summary(client))
    assert _transcript(client).status_code == 200
    response = client.post("/api/v1/summaries/stream", headers={"Authorization": "Bearer not-a-real-token"},
                           json={"source_url": f"https://www.youtube.com/watch?v={VIDEO}"})
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_parallel_requests_cannot_take_two_free_summaries():
    """Eight simultaneous clicks from one IP: exactly one wins."""
    from app.main import app

    transport = httpx.ASGITransport(app=app, client=("203.0.113.9", 5000))
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as parallel:
        responses = await asyncio.gather(*[parallel.post("/api/v1/guest/webpage/summary/stream", json=PAGE) for _ in range(8)])

    assert sorted(r.status_code for r in responses) == [200] + [429] * 7
    assert FakeProvider.calls == 1


def test_signing_in_lifts_the_guest_limit(client, make_user):
    _assert_summary(_page_summary(client))
    _assert_sign_in(_page_summary(client))
    user = make_user()
    saved = user.post("/content/webpage", json={"url": PAGE["url"], "title": PAGE["title"], "extracted_text": PAGE["text"]})
    assert saved.status_code == 200, saved.text
    assert user.get("/billing/entitlements").status_code == 200
