"""What a user sees from the chat endpoint when their plan says no, or when something breaks.

The extension turns `plan_limit_reached` (HTTP 402 or an SSE `error` event with that code)
into the upgrade dialog, so the code and the allowance fields must survive both paths.
"""

import json
from contextlib import asynccontextmanager
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.auth.security import AuthenticatedUser, get_current_user
from app.db.models import ContentItem, Transcript, TranscriptSegment
from app.main import app
from app.routes import chat as chat_routes
from app.services.billing.errors import ModelNotInPlanError, QuotaExceededError


class FakeSession:
    def __init__(self, user_id, content_id):
        self.user_id = user_id
        self.content_id = content_id
        self.added = []

    async def scalar(self, statement):
        sql = str(statement)
        if "FROM content_items" in sql:
            return ContentItem(
                id=self.content_id, user_id=self.user_id, source_type="youtube", source_id="dQw4w9WgXcQ",
                source_url="https://www.youtube.com/watch?v=dQw4w9WgXcQ", title="Video",
            )
        return None

    async def get(self, _model, _key):
        return None

    async def scalars(self, _statement):
        return SimpleNamespace(all=lambda: [])

    def add(self, row):
        self.added.append(row)

    async def flush(self):
        return None

    async def execute(self, _statement):
        return None


class FakeLLM:
    model_id = "test-model"
    context_window = 32_000

    def __init__(self, *, charge_error=None, stream_error=None, parts=("Hello",)):
        self.charge_error = charge_error
        self.stream_error = stream_error
        self.parts = parts
        self.released = 0

    @asynccontextmanager
    async def multi_pass(self):
        yield

    def usage_snapshot(self):
        return {"usage": {"chat": {"used": 1, "limit": 20}}}

    async def release(self):
        self.released += 1

    async def charge_for_input(self, _tokens, *, basic_units=1):
        if self.charge_error is not None:
            raise self.charge_error

    async def complete(self, _messages, **_kwargs):
        return ""

    async def stream_chat(self, _messages, **_kwargs):
        for part in self.parts:
            yield part
        if self.stream_error is not None:
            raise self.stream_error


@pytest.fixture
def chat(monkeypatch):
    user_id, content_id = uuid4(), uuid4()
    sessions: list[FakeSession] = []

    @asynccontextmanager
    async def fake_user_session(_user_id):
        session = FakeSession(user_id, content_id)
        sessions.append(session)
        yield session

    async def fake_transcript(_session, _content_id, _user_id):
        transcript = Transcript(id=uuid4(), content_id=content_id, user_id=user_id, language="en", provider="test")
        return transcript, [TranscriptSegment(transcript_id=transcript.id, segment_index=0, user_id=user_id, text="Intro", start_seconds=0.0)]

    monkeypatch.setattr(chat_routes, "get_user_session", fake_user_session)
    monkeypatch.setattr(chat_routes, "transcript_for_content", fake_transcript)
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(id=user_id, claims={"sub": str(user_id)}, access_token="t")

    def send(authorize):
        monkeypatch.setattr(chat_routes, "authorize_ai_call", authorize)
        return TestClient(app, raise_server_exceptions=False).post(f"/api/v1/chat/{content_id}/messages", json={"body": "What is this about?"})

    send.sessions = sessions
    yield send
    app.dependency_overrides.pop(get_current_user, None)


def _events(response) -> list[dict]:
    return [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]


def test_used_up_chat_allowance_is_a_402_with_everything_the_upgrade_dialog_needs(chat):
    async def refuse(*_args, **_kwargs):
        raise QuotaExceededError(
            "chat_messages", "chat messages", 20, "month", 20, "pro", "Pro",
            plan_id="free", plan_name="Free", resets_at="2026-12-01T00:00:00+00:00",
        )

    response = chat(refuse)

    assert response.status_code == 402
    error = response.json()["error"]
    assert error["code"] == "plan_limit_reached"
    assert error["message"] == "You have used your 20 chat messages a month. Upgrade to Pro for more."
    assert {k: error[k] for k in ("limit", "used", "period", "limit_label", "required_plan", "required_plan_name", "plan_id", "plan_name", "resets_at")} == {
        "limit": 20, "used": 20, "period": "month", "limit_label": "chat messages", "required_plan": "pro",
        "required_plan_name": "Pro", "plan_id": "free", "plan_name": "Free", "resets_at": "2026-12-01T00:00:00+00:00",
    }


def test_model_outside_the_plan_is_a_403_naming_the_plan_that_has_it(chat):
    async def refuse(*_args, **_kwargs):
        raise ModelNotInPlanError("Deep Model", "max")

    response = chat(refuse)

    assert response.status_code == 403
    assert (response.json()["error"]["code"], response.json()["error"]["required_plan"]) == ("model_not_in_plan", "max")


def test_premium_credit_shortfall_mid_stream_arrives_as_a_billing_error_event_and_saves_nothing(chat):
    llm = FakeLLM(charge_error=QuotaExceededError("premium_credits", "premium credits", 100, "month", 95, "max", "Max", amount=12))

    async def authorize(*_args, **_kwargs):
        return llm

    response = chat(authorize)

    assert response.status_code == 200
    events = _events(response)
    assert [event["type"] for event in events] == ["error"]
    assert events[0]["code"] == "plan_limit_reached"
    assert events[0]["message"] == "This needs 12 premium credits and you have 5 left. Upgrade to Max for more."
    assert (events[0]["limit"], events[0]["used"], events[0]["amount"]) == (100, 95, 12)
    assert llm.released == 1  # the reserved unit goes back
    assert all(not session.added for session in chat.sessions)  # no half conversation is stored


def test_a_successful_reply_streams_deltas_then_done_with_usage(chat):
    llm = FakeLLM(parts=("## Title\n", "- **one**\n", "- two"))

    async def authorize(*_args, **_kwargs):
        return llm

    events = _events(chat(authorize))

    assert [event["type"] for event in events] == ["delta", "delta", "delta", "done"]
    assert "".join(event["text"] for event in events if event["type"] == "delta") == "## Title\n- **one**\n- two"
    assert events[-1]["usage"] == {"chat": {"used": 1, "limit": 20}}
    assert events[-1]["conversation_id"]


def test_an_unexpected_failure_mid_stream_ends_with_a_readable_error_event(chat):
    llm = FakeLLM(parts=("Partial",), stream_error=RuntimeError("database went away"))

    async def authorize(*_args, **_kwargs):
        return llm

    response = chat(authorize)

    events = _events(response)
    assert events[0] == {"type": "delta", "text": "Partial"}
    assert events[-1]["type"] == "error"
    assert events[-1]["code"] == "STREAM_FAILED"
    assert "database" not in events[-1]["message"]  # internals never reach the user
    assert llm.released == 1
