"""Chat against the real database with only the model's network call faked.

Plan resolution, the weekly chat allowance, usage records, conversation storage and RLS are all
the production code paths; the fake provider stands in for the LLM HTTP API.
"""

import json

import pytest

from app.routes import chat as chat_routes
from app.services.llm.base import ChatStream
from tests.integration.conftest import scalar, use_credits

ANSWER = "## Pricing\n\n| Plan | Price |\n|---|---|\n| Pro | $9 |\n\n1. Start free\n\n2. Upgrade later"


class FakeProvider:
    def stream_chat(self, messages, **_kwargs):
        async def produce(_stream):
            for part in (ANSWER[:20], ANSWER[20:]):
                yield part

        return ChatStream(produce)

    async def complete(self, messages, **_kwargs):
        return "pricing plan cost"


@pytest.fixture(autouse=True)
def fake_model(monkeypatch):
    real_authorize = chat_routes.authorize_ai_call

    async def authorize(*args, **kwargs):
        llm = await real_authorize(*args, **kwargs)  # real plan check and quota spend
        llm.provider_factory = FakeProvider
        return llm

    monkeypatch.setattr(chat_routes, "authorize_ai_call", authorize)


def _page(user) -> str:
    response = user.post("/content/webpage", json={
        "url": "https://example.com/pricing", "title": "Pricing",
        "extracted_text": "Pricing tiers.\n\nThe Pro plan costs nine dollars a month.",
    })
    assert response.status_code == 200, response.text
    return response.json()["id"]


def _events(response) -> list[dict]:
    return [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]


def _ask(user, content_id, body="How much is Pro?", conversation_id=None):
    return user.post(f"/chat/{content_id}/messages", json={"body": body, "conversation_id": conversation_id})


def test_a_reply_streams_and_the_conversation_is_stored_in_order(make_user):
    user = make_user()
    content_id = _page(user)

    events = _events(_ask(user, content_id))
    assert [event["type"] for event in events][-1] == "done", events
    assert "".join(event["text"] for event in events if event["type"] == "delta") == ANSWER
    conversation_id = events[-1]["conversation_id"]

    follow_up = _events(_ask(user, content_id, "And annual?", conversation_id))
    assert follow_up[-1]["conversation_id"] == conversation_id

    history = user.get(f"/chat/conversations/{conversation_id}").json()["messages"]
    assert [(row["role"], row["body"]) for row in history] == [
        ("user", "How much is Pro?"), ("assistant", ANSWER), ("user", "And annual?"), ("assistant", ANSWER),
    ]
    listed = user.get(f"/chat/conversations?content_id={content_id}").json()["items"]
    assert [item["id"] for item in listed] == [conversation_id]


def test_another_user_cannot_read_or_continue_my_conversation(make_user):
    owner, stranger = make_user(), make_user()
    content_id = _page(owner)
    conversation_id = _events(_ask(owner, content_id))[-1]["conversation_id"]

    assert stranger.get(f"/chat/conversations/{conversation_id}").status_code == 404
    assert stranger.get(f"/chat/conversations?content_id={content_id}").json()["items"] == []
    assert _ask(stranger, content_id, conversation_id=conversation_id).status_code == 404


def test_free_chat_spends_a_credit_a_message_then_offers_an_upgrade(make_user, admin_engine):
    user = make_user()
    content_id = _page(user)
    use_credits(admin_engine, user.id, 15)
    for _ in range(5):
        assert _events(_ask(user, content_id))[-1]["type"] == "done"

    refused = _ask(user, content_id)

    assert refused.status_code == 402, refused.text
    error = refused.json()["error"]
    assert (error["code"], error["amount"], error["balance"], error["plan_id"]) == ("not_enough_credits", 1, 0, "free")
    assert error["resets_at"] and error["required_plan"] == "starter"
    # Five answered questions, each recorded once: nothing is stored for the refused sixth.
    assert scalar(admin_engine, "select count(*) from messages where user_id = :id and role = 'user'", id=user.id) == 5
    assert scalar(admin_engine, "select count(*) from usage_events where user_id = :id", id=user.id) >= 5


def test_the_done_event_reports_remaining_allowance_for_the_usage_meter(make_user):
    user = make_user()
    done = _events(_ask(user, _page(user)))[-1]
    assert done["type"] == "done"
    assert json.dumps(done).count("5") >= 1  # the chat limit travels with the reply


def test_a_failing_model_gives_the_message_back(make_user, admin_engine, monkeypatch):
    from app.services.billing import metering
    from app.services.llm.base import LLMProviderError

    user = make_user()
    content_id = _page(user)
    use_credits(admin_engine, user.id, 15)

    class BrokenProvider(FakeProvider):
        def stream_chat(self, messages, **_kwargs):
            async def produce(_stream):
                raise LLMProviderError("provider down", provider="test", status_code=503)
                yield ""  # pragma: no cover - makes this an async generator

            return ChatStream(produce)

    def use(provider):
        async def authorize(*args, **kwargs):
            llm = await metering.authorize_ai_call(*args, **kwargs)
            llm.provider_factory = provider
            return llm

        monkeypatch.setattr(chat_routes, "authorize_ai_call", authorize)

    use(BrokenProvider)
    for _ in range(6):
        events = _events(_ask(user, content_id))
        assert (events[-1]["type"], events[-1]["code"]) == ("error", "CHAT_FAILED"), events
    assert scalar(admin_engine, "select count(*) from messages where user_id = :id", id=user.id) == 0

    # Six failures, yet all five credits are still there: every one was refunded.
    use(FakeProvider)
    for _ in range(5):
        assert _events(_ask(user, content_id))[-1]["type"] == "done"
    assert _ask(user, content_id).status_code == 402
