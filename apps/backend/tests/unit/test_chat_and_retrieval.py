from contextlib import asynccontextmanager
from types import SimpleNamespace
from uuid import uuid4

from fastapi.testclient import TestClient

from app.auth.security import AuthenticatedUser, get_current_user
from app.db.models import ContentItem, Transcript, TranscriptSegment
from app.main import app
from app.routes import chat as chat_routes
from app.services.retrieval import PassageSelection


def test_trim_history_respects_token_budget_and_chronological_order():
    # `previous_messages` comes from a DESC seq query (newest first).
    newest_first = [
        SimpleNamespace(role="assistant", body="a" * 400),  # ~104 tokens
        SimpleNamespace(role="user", body="u" * 400),       # ~104 tokens
        SimpleNamespace(role="assistant", body="old" * 200),
    ]
    trimmed = chat_routes.trim_history(newest_first, token_budget=220)
    assert trimmed == [
        {"role": "user", "content": "u" * 400},
        {"role": "assistant", "content": "a" * 400},
    ]


def test_build_chat_messages_keeps_system_static_on_long_sources_and_includes_summary():
    short_msgs = chat_routes._build_chat_messages(
        page_prompt=chat_routes.CHAT_SYSTEM_PROMPT,
        output_language="ar",
        source_kind="transcript",
        title="Demo",
        source_label="Transcript",
        selection=PassageSelection("full transcript", truncated=False, matched=True),
        history_messages=[],
        user_body="Question?",
        saved_summary="Saved overview",
    )
    assert "full transcript" in short_msgs[0]["content"]
    assert short_msgs[-1] == {"role": "user", "content": "Question?"}

    long_msgs = chat_routes._build_chat_messages(
        page_prompt=chat_routes.CHAT_SYSTEM_PROMPT,
        output_language="ar",
        source_kind="transcript",
        title="Demo",
        source_label="Transcript",
        selection=PassageSelection("selected excerpt", truncated=True, matched=True),
        history_messages=[{"role": "user", "content": "prev"}],
        user_body="Follow up?",
        saved_summary="Saved overview",
    )
    assert "selected excerpt" not in long_msgs[0]["content"]
    assert "Saved overview" in long_msgs[0]["content"]
    assert "selected excerpt" in long_msgs[-1]["content"]
    assert "Follow up?" in long_msgs[-1]["content"]


def test_chat_route_expands_cross_lingual_query_on_long_video(monkeypatch):
    user_id = uuid4()
    user = AuthenticatedUser(id=user_id, claims={"sub": str(user_id)}, access_token="t")
    content_id = uuid4()

    # Build a long English transcript (> 5,000 tokens for an 8k context window model)
    # where the pricing section sits far in the middle.
    segments = [
        TranscriptSegment(
            transcript_id=uuid4(),
            segment_index=i,
            user_id=user.id,
            text=(
                "Enterprise pricing tier costs ninety dollars per seat annually with volume discounts."
                if i == 120
                else f"General software engineering lecture commentary segment number {i} " * 4
            ),
            start_seconds=float(i * 30),
        )
        for i in range(180)
    ]

    class FakeSession:
        async def scalar(self, statement):
            sql = str(statement)
            if "FROM content_items" in sql:
                return ContentItem(
                    id=content_id,
                    user_id=user.id,
                    source_type="youtube",
                    source_id="dQw4w9WgXcQ",
                    source_url="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                    title="SaaS Business Breakdown",
                )
            if "FROM summaries" in sql:
                return "Overview: covers architecture and SaaS pricing tiers."
            return None

        async def get(self, _model, _key):
            return SimpleNamespace(language="ar")

        async def scalars(self, _statement):
            return SimpleNamespace(all=lambda: [])

        def add(self, _row):
            return None

        async def flush(self):
            return None

        async def execute(self, _statement):
            return None

    @asynccontextmanager
    async def fake_user_session(_user_id):
        yield FakeSession()

    async def fake_transcript_for_content(_session, _content_id, _user_id):
        return Transcript(id=uuid4(), content_id=content_id, user_id=user.id, language="en", provider="test"), segments

    seen_stream_messages: list[list[dict[str, str]]] = []
    multi_pass_entries = 0

    class CrossLingualFakeLLM:
        model_id = "test-model"
        context_window = 8_000  # 0.6 * 8000 = 4800 -> clamped to MIN_SOURCE_TOKENS = 5000 tokens (~20k chars)

        @asynccontextmanager
        async def multi_pass(self):
            nonlocal multi_pass_entries
            multi_pass_entries += 1
            yield

        def usage_snapshot(self):
            return {}

        async def release(self):
            return None

        async def charge_for_input(self, input_tokens, *, basic_units=1):
            return None

        async def complete(self, messages, **_kwargs):
            return "pricing tier annual discounts"

        async def stream_chat(self, messages, **_kwargs):
            seen_stream_messages.append(messages)
            yield "السعر هو 90 دولار سنوياً"

    async def fake_authorize(*_args, **_kwargs):
        return CrossLingualFakeLLM()

    monkeypatch.setattr(chat_routes, "get_user_session", fake_user_session)
    monkeypatch.setattr(chat_routes, "transcript_for_content", fake_transcript_for_content)
    monkeypatch.setattr(chat_routes, "authorize_ai_call", fake_authorize)
    app.dependency_overrides[get_current_user] = lambda: user
    try:
        response = TestClient(app).post(
            f"/api/v1/chat/{content_id}/messages",
            json={"body": "ما هو سعر الباقة السنوية؟"},
        )
    finally:
        app.dependency_overrides.pop(get_current_user, None)

    assert response.status_code == 200
    assert "السعر هو 90 دولار سنوياً" in response.text
    assert multi_pass_entries == 1
    assert len(seen_stream_messages) == 1
    sent = seen_stream_messages[0]
    assert "Overview: covers architecture and SaaS pricing tiers." in sent[0]["content"]
    assert "ninety dollars per seat" in sent[-1]["content"]
    assert "ninety dollars per seat" not in sent[0]["content"]
