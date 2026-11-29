"""What a signed-out user may use: the per-IP allowances and the routes that spend them."""

import pytest
from fastapi.testclient import TestClient

from app.auth import rate_limit
from app.main import app
from app.services.billing.errors import BillingError
from app.services.billing.metering import UnmeteredLLM
from test_billing_hardening import _guest, _trial


@pytest.mark.guest_trial
@pytest.mark.asyncio
@pytest.mark.parametrize(("route", "uses"), [("webpage_summary", 1), ("note_draft", 1), ("chat", 2)])
async def test_each_guest_allowance_ends_in_a_sign_in_refusal(monkeypatch, route, uses):
    _trial(monkeypatch)
    for _ in range(uses):
        await rate_limit.limit_guest_ai(_guest(), route)
    with pytest.raises(BillingError) as refused:
        await rate_limit.limit_guest_ai(_guest(), route)
    assert (refused.value.code, refused.value.status_code) == ("sign_in_required", 429)


@pytest.mark.guest_trial
@pytest.mark.asyncio
async def test_video_and_webpage_share_the_one_summary(monkeypatch):
    _trial(monkeypatch)
    await rate_limit.limit_guest_ai(_guest(), "video_summary")
    with pytest.raises(BillingError):
        await rate_limit.limit_guest_ai(_guest(), "webpage_summary")
    await rate_limit.limit_guest_ai(_guest(), "chat")  # other allowances are untouched


def _allow(monkeypatch, routes: list[str]):
    async def authorize(user_id, route, _request=None, requested_model=None):
        assert user_id is None
        routes.append(route)
        return UnmeteredLLM()

    monkeypatch.setattr("app.routes.guest.authorize_ai_call", authorize)


def test_a_guest_webpage_summary_streams_without_signing_in(monkeypatch):
    routes: list[str] = []
    seen: list[str] = []
    _allow(monkeypatch, routes)

    async def summary(_title, _url, text, *_args, **_kwargs):
        seen.append(text)
        yield "Short version"

    monkeypatch.setattr("app.routes.guest.stream_webpage_summary_style", summary)
    monkeypatch.setattr("app.routes.guest.webpage_source_problem", lambda *_: None)
    response = TestClient(app).post("/api/v1/guest/webpage/summary/stream", json={"text": "word " * 20_000})
    assert response.status_code == 200
    assert "Short version" in response.text and '"done"' in response.text
    assert routes == ["webpage_summary"]
    assert len(seen[0]) == 40_000  # what a guest can put in front of the model is capped


@pytest.mark.parametrize("body", [{"body": "hi"}, {"body": "hi", "page_text": "text", "video_id": "dQw4w9WgXcQ"}])
def test_a_guest_chat_needs_exactly_one_source_and_spends_nothing_otherwise(monkeypatch, body):
    routes: list[str] = []
    _allow(monkeypatch, routes)
    assert TestClient(app).post("/api/v1/guest/chat/stream", json=body).status_code == 422
    assert routes == []


def test_a_guest_video_note_needs_a_server_fetched_transcript(monkeypatch):
    routes: list[str] = []
    _allow(monkeypatch, routes)

    async def theirs(_request, _video_id):
        return None

    async def nothing(_video_id):
        return None

    monkeypatch.setattr("app.routes.guest.require_guest_video", theirs)
    monkeypatch.setattr("app.routes.guest.cached_transcript_for_summary", nothing)
    response = TestClient(app).post("/api/v1/guest/video/note-draft", json={"video_id": "dQw4w9WgXcQ", "start_seconds": 5})
    assert response.status_code == 409
    assert routes == []
