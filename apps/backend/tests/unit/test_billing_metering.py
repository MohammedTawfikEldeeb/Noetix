from contextlib import asynccontextmanager
from datetime import datetime, timezone
from uuid import uuid4

import pytest

from app.db.models import UsageEvent
from app.services.billing import metering
from app.services.billing.errors import QuotaExceededError
from app.services.billing.quotas import QuotaState
from app.services.billing.registry import Quota
from app.services.llm.base import ChatStream, LLMClient, LLMProviderError, TokenUsage
from tests.billing_factories import catalog as make_catalog, model, plan, pricing

PRICING = pricing(output=8, inp=2)
MODEL = model("m", tier="advanced", price=PRICING)
USER = uuid4()
NOW = datetime(2026, 3, 10, tzinfo=timezone.utc)

CATALOG = make_catalog(
    models={
        "basic": model("basic"),
        "adv": model("adv", tier="advanced", price=pricing(592, 118)),
        "deep": model("deep", tier="deep", price=pricing(2367, 473)),
    },
    plans={
        "free": plan("free", 0, "basic", basic_summaries=(3, "day"), premium_credits=(1, "week"),
                     chat_messages=20),
        "pro": plan("pro", 1, "basic", basic_summaries=800, premium_credits=300, chat_messages=None),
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
        self.amounts: list[int] = []
        self.refunded_amounts: list[int] = []
        self.fair_use: list[int] = []
        self.refuse_on: str | None = None
        self.limits = limits or {}

    def quota(self, key):
        return self.limits.get(key) or self.catalog.plan(self.plan_id).quota(key)

    async def consume(self, key, amount=1):
        if self.refuse_on == key:
            raise QuotaExceededError(key, key, 3, "month", 3, None)
        self.consumed.append(key)
        self.amounts.append(amount)

    async def consume_fair_use(self, limit):
        self.fair_use.append(limit)

    async def refund(self, key, amount=1):
        self.refunded.append(key)
        self.refunded_amounts.append(amount)

    async def refund_fair_use(self, amount=1):
        self.refunded.append("ai_actions")

    async def state(self, key):
        return QuotaState(self.quota(key), len(self.consumed) - len(self.refunded), None)


class FakeProvider:
    def __init__(self, chunks, usage=None, fail_after=None):
        self.chunks, self.fail_after, self.seen = chunks, fail_after, None
        self.seen_kwargs: dict[str, object] = {}
        self._usage = usage

    def stream_chat(
        self, messages, *, model=None, max_tokens=None, temperature=None, response_format=None, cache_prompt=False
    ):
        self.seen = (model, max_tokens)
        self.seen_kwargs = {"temperature": temperature, "response_format": response_format}
        self.cache_prompt = cache_prompt

        async def _gen(stream):
            for index, chunk in enumerate(self.chunks):
                if self.fail_after is not None and index == self.fail_after:
                    raise LLMProviderError("boom")
                yield chunk
            stream.usage = self._usage

        return ChatStream(_gen)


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


def llm(provider, user_id=USER, quota_key="premium_credits"):
    return metering.MeteredLLM(
        MODEL, "pro", "chat", user_id, 1000, quota_key=quota_key, provider_factory=lambda: provider
    )


MESSAGES = [{"role": "user", "content": "x" * 3000}]


def test_the_quota_an_action_spends_depends_on_the_route_and_the_model_tier():
    assert metering.quota_key_for("video_summary", "basic") == "basic_summaries"
    assert metering.quota_key_for("webpage_summary", "basic") == "basic_summaries"
    assert metering.quota_key_for("chat", "basic") == "chat_messages"
    assert metering.quota_key_for("note_draft", "basic") == "note_drafts"
    # Above basic the model decides, not the route: one pool of credits for both tiers.
    assert metering.quota_key_for("chat", "advanced") == "premium_credits"
    assert metering.quota_key_for("video_summary", "advanced") == "premium_credits"
    assert metering.quota_key_for("note_draft", "deep") == "premium_credits"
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
    snapshot = stream_llm.usage_snapshot()["usage"]["premium_credits"]
    assert snapshot["limit"] == 300 and snapshot["period"] == "month"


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
    assert db.quotas.refunded == ["premium_credits"]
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
    assert quotas.consumed[-1] == "premium_credits"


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


@pytest.mark.asyncio
async def test_multi_pass_does_not_refund_when_earlier_pass_produced_output(db):
    calls = iter([
        FakeProvider(["part one notes"], usage=TokenUsage(100, 30)),
        FakeProvider(["never"], fail_after=0),
    ])
    metered = metering.MeteredLLM(
        MODEL, "pro", "video_summary", USER, 1000, quota_key="premium_credits", provider_factory=lambda: next(calls)
    )
    assert isinstance(metered, LLMClient)
    with pytest.raises(LLMProviderError):
        async with metered.multi_pass():
            assert await metered.complete(MESSAGES) == "part one notes"
            await metered.complete(MESSAGES)
    assert db.quotas.refunded == []
    events = [row for row in db.added if isinstance(row, UsageEvent)]
    assert [e.status for e in events] == ["completed", "failed"]


@pytest.mark.asyncio
async def test_multi_pass_refunds_exactly_once_when_all_passes_fail_empty(db):
    calls = iter([
        FakeProvider(["never"], fail_after=0),
        FakeProvider(["never"], fail_after=0),
    ])
    metered = metering.MeteredLLM(
        MODEL, "pro", "video_summary", USER, 1000, quota_key="premium_credits", provider_factory=lambda: next(calls)
    )
    async with metered.multi_pass():
        for _ in range(2):
            with pytest.raises(LLMProviderError):
                await metered.complete(MESSAGES)
    assert db.quotas.refunded == ["premium_credits"]


@pytest.mark.asyncio
async def test_metered_llm_forwards_generation_options_and_caps_max_tokens(db):
    provider = FakeProvider(["ok"], usage=TokenUsage(10, 2))
    metered = llm(provider)
    assert await metered.complete(MESSAGES, temperature=0.1, max_tokens=200, response_format={"type": "json_object"}) == "ok"
    assert provider.seen == ("m", 200)
    assert provider.seen_kwargs == {"temperature": 0.1, "response_format": {"type": "json_object"}}
    # Caller cannot exceed the model's max_output_tokens ceiling (1000).
    assert await metered.complete(MESSAGES, max_tokens=5000) == "ok"
    assert provider.seen == ("m", 1000)


@pytest.mark.asyncio
async def test_prompt_caching_follows_the_catalog_capability_not_the_model_name(db):
    provider = FakeProvider(["ok"], usage=TokenUsage(10, 2))
    plain = metering.MeteredLLM(model("claude-lookalike"), "pro", "chat", USER, 1000, provider_factory=lambda: provider)
    await plain.complete(MESSAGES)
    assert provider.cache_prompt is False

    flagged = model("any-name", capabilities=("explicit_cache",))
    cached = metering.MeteredLLM(flagged, "pro", "chat", USER, 1000, provider_factory=lambda: provider)
    await cached.complete(MESSAGES)
    assert provider.cache_prompt is True


@pytest.mark.asyncio
async def test_release_refunds_an_unused_unit_exactly_once(db):
    metered = llm(FakeProvider(["ok"]))
    await metered.release()
    await metered.release()
    assert db.quotas.refunded == ["premium_credits"]


@pytest.mark.asyncio
async def test_release_keeps_the_unit_once_text_was_produced(db):
    metered = llm(FakeProvider(["ok"], usage=TokenUsage(10, 2)))
    assert await metered.complete(MESSAGES) == "ok"
    await metered.release()
    assert db.quotas.refunded == []


@pytest.mark.asyncio
async def test_a_failed_json_attempt_then_a_successful_retry_is_one_charged_action(db):
    from app.services.summaries import suggest_video_questions

    class JsonModeUnsupported(FakeProvider):
        def stream_chat(self, messages, *, response_format=None, **kwargs):
            if response_format:
                async def _rejected(_stream):
                    raise LLMProviderError("unsupported", status_code=400)
                    yield  # pragma: no cover

                return ChatStream(_rejected)
            return super().stream_chat(messages, response_format=response_format, **kwargs)

    provider = JsonModeUnsupported(['{"questions":[{"question":"What is gravity?","context":"gravity pulls"}]}'],
                                   usage=TokenUsage(10, 5))
    questions = await suggest_video_questions("Physics", [{"text": "In space gravity pulls objects."}], llm=llm(provider))
    assert questions[0]["question"] == "What is gravity?"
    assert db.quotas.refunded == []


@pytest.mark.asyncio
async def test_refunds_go_back_to_the_window_the_unit_was_charged_in(monkeypatch, db):
    seen_now = []
    quotas = db.quotas

    async def recording_quotas_for(_session, _user_id, now=None):
        seen_now.append(now)
        return quotas

    monkeypatch.setattr(metering, "quotas_for", recording_quotas_for)
    charged = datetime(2026, 3, 10, 23, 59, 59, tzinfo=timezone.utc)
    metered = metering.MeteredLLM(
        MODEL, "pro", "chat", USER, 1000, quota_key="premium_credits", charged_at=charged,
        provider_factory=lambda: FakeProvider(["ok"]),
    )
    await metered.release()
    assert seen_now == [charged]


@pytest.mark.asyncio
async def test_whitespace_only_stream_refunds_quota_even_when_provider_reports_tokens(db):
    provider = FakeProvider(["   ", "\n\t"], usage=TokenUsage(input_tokens=100, output_tokens=3))
    metered = llm(provider)
    chunks = [c async for c in metered.stream_chat(MESSAGES)]
    assert "".join(chunks).strip() == ""
    assert db.quotas.refunded == ["premium_credits"]
    event = next(row for row in db.added if isinstance(row, UsageEvent))
    assert event.output_tokens == 3


def weighted_llm(unit_cost=20, quota_key="premium_credits"):
    return metering.MeteredLLM(
        MODEL, "pro", "chat", USER, 1000, quota_key=quota_key, unit_cost=unit_cost,
        provider_factory=lambda: FakeProvider([]),
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(("tokens", "uses"), [(500, 1), (30_000, 1), (30_001, 2), (150_000, 5)])
async def test_a_premium_model_pays_its_weight_once_per_block_of_input(db, tokens, uses):
    call = weighted_llm()
    await call.charge_for_input(tokens, basic_units=9)  # basic units never apply to credits
    # The first use was already taken when the request was authorised.
    assert sum(db.quotas.amounts) == (uses - 1) * 20


@pytest.mark.asyncio
async def test_topping_up_twice_never_charges_the_same_input_twice(db):
    call = weighted_llm()
    await call.charge_for_input(70_000)
    await call.charge_for_input(70_000)
    assert db.quotas.amounts == [40]


@pytest.mark.asyncio
async def test_a_basic_model_is_charged_by_units_not_by_input_size(db):
    call = weighted_llm(unit_cost=1, quota_key="basic_summaries")
    await call.charge_for_input(500_000)
    assert db.quotas.amounts == []
    await call.charge_for_input(500_000, basic_units=3)
    assert db.quotas.amounts == [2]


@pytest.mark.asyncio
async def test_every_credit_comes_back_when_a_premium_request_produces_nothing(db):
    call = weighted_llm()
    await call.charge_for_input(70_000)
    await call.release()
    await call.release()
    assert db.quotas.refunded_amounts == [60]


@pytest.mark.asyncio
@pytest.mark.parametrize(("requested", "amount"), [("adv", 1), ("deep", 1), (None, 1)])
async def test_authorising_takes_the_credits_the_chosen_model_costs(db, monkeypatch, requested, amount):
    async def cached(_session):
        return CATALOG

    monkeypatch.setattr(metering.catalog_cache, "get", cached)
    call = await metering.authorize_ai_call(USER, "chat", requested_model=requested)
    expected = {"adv": 5, "deep": 20, None: amount}[requested]
    assert db.quotas.amounts == [expected] and call.unit_cost == expected
    assert db.quotas.consumed == ["premium_credits" if requested else "chat_messages"]
