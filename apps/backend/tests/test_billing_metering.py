from contextlib import asynccontextmanager
from datetime import datetime, timezone
from uuid import uuid4

import pytest

from app.db.models import UsageEvent
from app.services.billing import metering
from app.services.billing.errors import QuotaExceededError
from app.services.billing.quotas import QuotaState
from app.services.billing.registry import Quota
from app.services.llm.base import LLMProviderError, TokenUsage
from tests.billing_factories import catalog as make_catalog, model, plan, pricing

PRICING = pricing(output=8, inp=2)
MODEL = model("m", tier="advanced", price=PRICING)
USER = uuid4()
NOW = datetime(2026, 3, 10, tzinfo=timezone.utc)

CATALOG = make_catalog(
    models={"basic": model("basic"), "adv": model("adv", tier="advanced"), "deep": model("deep", tier="deep")},
    plans={
        "free": plan("free", 0, "basic", basic_summaries=(3, "day"), advanced_actions=(1, "week"),
                     deep_actions=0, chat_messages=20),
        "pro": plan("pro", 1, "basic", basic_summaries=800, advanced_actions=60, deep_actions=10,
                    chat_messages=None),
    },
    plan_models={"free": {"basic", "adv"}, "pro": {"basic", "adv", "deep"}},
)


class FakeSession:
    def __init__(self):
        self.added = []

    def add(self, row):
        self.added.append(row)


class FakeQuotas:
    """Records what a request spent, so a test can assert on the quota, not on a ledger."""

    def __init__(self, plan_id="pro", catalog=CATALOG, limits=None):
        self.plan_id, self.catalog = plan_id, catalog
        self.consumed: list[str] = []
        self.refunded: list[str] = []
        self.fair_use: list[int] = []
        self.refuse_on: str | None = None
        self.limits = limits or {}

    def quota(self, key):
        return self.limits.get(key) or self.catalog.plan(self.plan_id).quota(key)

    async def consume(self, key, amount=1):
        if self.refuse_on == key:
            raise QuotaExceededError(key, key, 3, "month", 3, None)
        self.consumed.append(key)

    async def consume_fair_use(self, limit):
        self.fair_use.append(limit)

    async def refund(self, key, amount=1):
        self.refunded.append(key)

    async def refund_fair_use(self, amount=1):
        self.refunded.append("ai_actions")

    async def state(self, key):
        return QuotaState(self.quota(key), len(self.consumed) - len(self.refunded), None)


class FakeProvider:
    def __init__(self, chunks, usage=None, fail_after=None):
        self.chunks, self.last_usage, self.fail_after, self.seen = chunks, None, fail_after, None
        self._usage = usage

    async def stream_chat(self, messages, *, model=None, max_tokens=None):
        self.seen = (model, max_tokens)
        for index, chunk in enumerate(self.chunks):
            if self.fail_after is not None and index == self.fail_after:
                raise LLMProviderError("boom")
            yield chunk
        self.last_usage = self._usage


@pytest.fixture
def db(monkeypatch):
    session = FakeSession()
    quotas = FakeQuotas()

    @asynccontextmanager
    async def fake_system_session(acting_for=None):
        yield session

    async def fake_quotas_for(_session, _user_id, now=None):
        return quotas

    monkeypatch.setattr(metering, "get_system_session", fake_system_session)
    monkeypatch.setattr(metering, "quotas_for", fake_quotas_for)
    session.quotas = quotas
    return session


def llm(provider, user_id=USER, quota_key="advanced_actions"):
    return metering.MeteredLLM(
        MODEL, "pro", "chat", user_id, 1000, quota_key=quota_key, provider_factory=lambda: provider
    )


MESSAGES = [{"role": "user", "content": "x" * 3000}]


def test_the_quota_an_action_spends_depends_on_the_route_and_the_model_tier():
    assert metering.quota_key_for("video_summary", "basic") == "basic_summaries"
    assert metering.quota_key_for("webpage_summary", "basic") == "basic_summaries"
    assert metering.quota_key_for("chat", "basic") == "chat_messages"
    assert metering.quota_key_for("note_draft", "basic") == "note_drafts"
    # Above basic the model decides, not the route: one pooled allowance per tier.
    assert metering.quota_key_for("chat", "advanced") == "advanced_actions"
    assert metering.quota_key_for("video_summary", "advanced") == "advanced_actions"
    assert metering.quota_key_for("note_draft", "deep") == "deep_actions"
    # Suggested questions ride along with a summary and are not metered on their own.
    assert metering.quota_key_for("questions", "basic") is None


@pytest.mark.asyncio
async def test_a_completed_request_records_what_it_cost_us_to_serve(db):
    usage = TokenUsage(input_tokens=1000, output_tokens=200)
    provider = FakeProvider(["Hel", "lo"], usage=usage)
    assert [c async for c in llm(provider).stream_chat(MESSAGES)] == ["Hel", "lo"]
    assert provider.seen == ("m", 1000)
    event = next(row for row in db.added if isinstance(row, UsageEvent))
    assert (event.status, event.input_tokens, event.output_tokens, event.tier) == ("completed", 1000, 200, "advanced")
    assert event.provider_cost_egp > 0
    assert db.quotas.refunded == []


@pytest.mark.asyncio
async def test_what_is_left_of_the_quota_comes_back_with_the_response(db):
    stream_llm = llm(FakeProvider(["ok"], usage=TokenUsage(100, 10)))
    assert stream_llm.usage_snapshot() == {}  # nothing has run yet
    [c async for c in stream_llm.stream_chat(MESSAGES)]
    snapshot = stream_llm.usage_snapshot()["usage"]["advanced_actions"]
    assert snapshot["limit"] == 60 and snapshot["period"] == "month"


@pytest.mark.asyncio
async def test_guests_and_the_legacy_provider_report_no_usage(db):
    guest = llm(FakeProvider(["hi"]), user_id=None)
    [c async for c in guest.stream_chat(MESSAGES)]
    assert guest.usage_snapshot() == {}
    assert metering.UnmeteredLLM().usage_snapshot() == {}


@pytest.mark.asyncio
async def test_a_request_that_produces_nothing_gives_its_unit_back(db):
    provider = FakeProvider(["never"], fail_after=0)
    with pytest.raises(LLMProviderError):
        [c async for c in llm(provider).stream_chat(MESSAGES)]
    assert db.quotas.refunded == ["advanced_actions"]
    assert next(row for row in db.added if isinstance(row, UsageEvent)).status == "failed"


@pytest.mark.asyncio
async def test_a_request_that_produced_text_keeps_its_unit_even_if_it_then_failed(db):
    provider = FakeProvider(["partial answer", "lost"], fail_after=1)
    with pytest.raises(LLMProviderError):
        [c async for c in llm(provider).stream_chat(MESSAGES)]
    assert db.quotas.refunded == []
    assert next(row for row in db.added if isinstance(row, UsageEvent)).status == "failed"


@pytest.mark.asyncio
async def test_a_client_disconnect_still_records_the_request(db):
    provider = FakeProvider(["first chunk of text", "second"])
    stream = llm(provider).stream_chat(MESSAGES)
    assert await stream.__anext__() == "first chunk of text"
    await stream.aclose()
    assert next(row for row in db.added if isinstance(row, UsageEvent)).status == "interrupted"
    assert db.quotas.refunded == []


@pytest.mark.asyncio
async def test_guest_calls_use_the_model_but_spend_no_quota(db):
    provider = FakeProvider(["hi"], usage=TokenUsage(10, 1))
    assert [c async for c in llm(provider, user_id=None).stream_chat(MESSAGES)] == ["hi"]
    assert provider.seen == ("m", 1000)
    assert db.added == [] and db.quotas.consumed == []


@pytest.mark.asyncio
async def test_a_bookkeeping_failure_never_breaks_the_answer(db, monkeypatch):
    async def broken(_session, _user_id, now=None):
        raise RuntimeError("db down")

    monkeypatch.setattr(metering, "quotas_for", broken)
    provider = FakeProvider(["answer"], usage=TokenUsage(10, 5))
    assert [c async for c in llm(provider).stream_chat(MESSAGES)] == ["answer"]


@pytest.mark.asyncio
async def test_authorize_spends_one_unit_of_the_right_quota(monkeypatch):
    quotas = FakeQuotas("free", CATALOG)

    @asynccontextmanager
    async def fake_system_session(acting_for=None):
        yield FakeSession()

    async def fake_quotas_for(_session, _user_id, now=None):
        return quotas

    async def get(_session):
        return CATALOG

    monkeypatch.setattr(metering, "get_system_session", fake_system_session)
    monkeypatch.setattr(metering, "quotas_for", fake_quotas_for)
    monkeypatch.setattr(metering.catalog_cache, "get", get)

    await metering.authorize_ai_call(USER, "video_summary")
    assert quotas.consumed == ["basic_summaries"]
    await metering.authorize_ai_call(USER, "video_summary", requested_model="adv")
    assert quotas.consumed[-1] == "advanced_actions"


@pytest.mark.asyncio
async def test_a_used_up_quota_refuses_before_the_provider_is_called(monkeypatch):
    quotas = FakeQuotas("free", CATALOG)
    quotas.refuse_on = "basic_summaries"

    @asynccontextmanager
    async def fake_system_session(acting_for=None):
        yield FakeSession()

    async def get(_session):
        return CATALOG

    monkeypatch.setattr(metering, "get_system_session", fake_system_session)
    monkeypatch.setattr(metering, "quotas_for", lambda *a, **k: _resolve(quotas))
    monkeypatch.setattr(metering.catalog_cache, "get", get)
    with pytest.raises(QuotaExceededError):
        await metering.authorize_ai_call(USER, "video_summary")


async def _resolve(value):
    return value


@pytest.mark.asyncio
async def test_a_basic_tier_action_also_spends_the_shared_daily_ceiling(monkeypatch):
    quotas = FakeQuotas("pro", CATALOG)

    @asynccontextmanager
    async def fake_system_session(acting_for=None):
        yield FakeSession()

    async def get(_session):
        return CATALOG

    monkeypatch.setattr(metering, "get_system_session", fake_system_session)
    monkeypatch.setattr(metering, "quotas_for", lambda *a, **k: _resolve(quotas))
    monkeypatch.setattr(metering.catalog_cache, "get", get)
    # Pro's chat messages are unlimited by number, but a basic-tier action still spends the
    # shared daily ceiling on top of its own monthly cap.
    await metering.authorize_ai_call(USER, "chat")
    assert quotas.consumed == ["chat_messages"] and quotas.fair_use == [CATALOG.fair_use_daily_actions]


@pytest.mark.asyncio
async def test_unpriced_catalog_falls_back_to_the_legacy_provider(monkeypatch):
    @asynccontextmanager
    async def fake_system_session(acting_for=None):
        yield FakeSession()

    async def get(_session):
        return make_catalog(models={"m": model("m", active=False)})

    monkeypatch.setattr(metering, "get_system_session", fake_system_session)
    monkeypatch.setattr(metering.catalog_cache, "get", get)
    assert isinstance(await metering.authorize_ai_call(USER, "chat"), metering.UnmeteredLLM)
    assert isinstance(await metering.authorize_ai_call(None, "chat"), metering.UnmeteredLLM)
    assert metering.UnmeteredLLM().model_id is None


def test_a_model_above_the_basic_tier_still_reads_as_premium_for_the_picker():
    assert model("x", tier="advanced").is_premium and model("y", tier="deep").is_premium
    assert not model("z").is_premium
    assert Quota("k", None, "month").unlimited and not Quota("k", 0, "month").included
