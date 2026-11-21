from contextlib import asynccontextmanager
from decimal import Decimal
from uuid import uuid4

import pytest

from app.db.models import UsageEvent
from app.services.billing import metering
from app.services.billing.errors import InsufficientCreditsError
from app.services.billing.pricing import CreditRates, ModelPricing, credits_for_usage
from app.services.billing.registry import ModelSpec
from app.services.llm.base import LLMProviderError, TokenUsage

PRICING = ModelPricing(input_per_million=Decimal(2), output_per_million=Decimal(8), credit_multiplier=Decimal(1))
RATES = CreditRates(egp_per_credit=Decimal("0.01"), safety_factor=Decimal(1))
MODEL = ModelSpec("m", "M", "qwen", "provider/m", None, None, None, PRICING, (), True, True, 0)
USER = uuid4()


class FakeSession:
    def __init__(self):
        self.added = []

    def add(self, row):
        self.added.append(row)


class FakeLedger:
    reserves: list = []
    settles: list = []
    reserve_error: Exception | None = None
    balance_value: int = 7_500_000

    def __init__(self, session):
        self.session = session

    async def reserve(self, user_id, request_id, amount, now):
        if FakeLedger.reserve_error:
            raise FakeLedger.reserve_error
        FakeLedger.reserves.append((user_id, amount))

    async def settle(self, user_id, request_id, charge, now):
        FakeLedger.settles.append(charge)
        return charge

    async def balance(self, user_id, now):
        return FakeLedger.balance_value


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

    @asynccontextmanager
    async def fake_system_session(acting_for=None):
        yield session

    FakeLedger.reserves, FakeLedger.settles, FakeLedger.reserve_error = [], [], None
    monkeypatch.setattr(metering, "get_system_session", fake_system_session)
    monkeypatch.setattr(metering, "CreditLedger", FakeLedger)
    return session


def llm(provider, user_id=USER):
    return metering.MeteredLLM(MODEL, "pro", "chat", user_id, RATES, 1000, provider_factory=lambda: provider)


MESSAGES = [{"role": "user", "content": "x" * 3000}]


@pytest.mark.asyncio
async def test_completed_request_is_charged_the_provider_reported_usage(db):
    usage = TokenUsage(input_tokens=1000, output_tokens=200)
    provider = FakeProvider(["Hel", "lo"], usage=usage)
    assert [c async for c in llm(provider).stream_chat(MESSAGES)] == ["Hel", "lo"]
    assert provider.seen == ("provider/m", 1000)
    assert len(FakeLedger.reserves) == 1 and FakeLedger.reserves[0][1] > 0
    assert FakeLedger.settles == [credits_for_usage(PRICING, usage, RATES)]
    event = next(row for row in db.added if isinstance(row, UsageEvent))
    assert (event.status, event.input_tokens, event.output_tokens, event.is_premium) == ("completed", 1000, 200, True)
    assert event.credits_charged == FakeLedger.settles[0]


@pytest.mark.asyncio
async def test_the_remaining_balance_comes_back_with_the_response(db):
    stream_llm = llm(FakeProvider(["ok"], usage=TokenUsage(100, 10)))
    assert stream_llm.credits_snapshot() == {}  # nothing has settled yet
    [c async for c in stream_llm.stream_chat(MESSAGES)]
    assert stream_llm.credits_snapshot() == {"credits": {"balance": 7.5}}


@pytest.mark.asyncio
async def test_guests_and_the_legacy_provider_report_no_balance(db):
    guest = llm(FakeProvider(["hi"]), user_id=None)
    [c async for c in guest.stream_chat(MESSAGES)]
    assert guest.credits_snapshot() == {}
    assert metering.UnmeteredLLM().credits_snapshot() == {}


@pytest.mark.asyncio
async def test_hold_is_at_least_the_real_cost(db):
    provider = FakeProvider(["ok"], usage=TokenUsage(input_tokens=1000, output_tokens=1000))
    [c async for c in llm(provider).stream_chat(MESSAGES)]
    assert FakeLedger.reserves[0][1] >= FakeLedger.settles[0]


@pytest.mark.asyncio
async def test_provider_failure_before_any_output_refunds_everything(db):
    provider = FakeProvider(["never"], fail_after=0)
    with pytest.raises(LLMProviderError):
        [c async for c in llm(provider).stream_chat(MESSAGES)]
    assert FakeLedger.settles == [0]
    event = next(row for row in db.added if isinstance(row, UsageEvent))
    assert (event.status, event.credits_charged) == ("failed", 0)


@pytest.mark.asyncio
async def test_provider_failure_mid_stream_charges_for_what_was_produced(db):
    provider = FakeProvider(["partial answer", "lost"], fail_after=1)
    with pytest.raises(LLMProviderError):
        [c async for c in llm(provider).stream_chat(MESSAGES)]
    assert FakeLedger.settles[0] > 0
    assert next(row for row in db.added if isinstance(row, UsageEvent)).status == "failed"


@pytest.mark.asyncio
async def test_client_disconnect_still_settles_the_hold(db):
    provider = FakeProvider(["first chunk of text", "second"])
    stream = llm(provider).stream_chat(MESSAGES)
    assert await stream.__anext__() == "first chunk of text"
    await stream.aclose()
    assert len(FakeLedger.settles) == 1 and FakeLedger.settles[0] > 0
    assert next(row for row in db.added if isinstance(row, UsageEvent)).status == "interrupted"


@pytest.mark.asyncio
async def test_insufficient_credits_blocks_the_provider_call(db):
    FakeLedger.reserve_error = InsufficientCreditsError()
    provider = FakeProvider(["nope"])
    with pytest.raises(InsufficientCreditsError):
        [c async for c in llm(provider).stream_chat(MESSAGES)]
    assert provider.seen is None
    assert FakeLedger.settles == []


@pytest.mark.asyncio
async def test_guest_calls_use_the_model_but_touch_no_ledger(db):
    provider = FakeProvider(["hi"], usage=TokenUsage(10, 1))
    assert [c async for c in llm(provider, user_id=None).stream_chat(MESSAGES)] == ["hi"]
    assert provider.seen == ("provider/m", 1000)
    assert FakeLedger.reserves == [] and FakeLedger.settles == [] and db.added == []


@pytest.mark.asyncio
async def test_a_billing_bookkeeping_failure_never_breaks_the_answer(db, monkeypatch):
    async def broken_settle(self, *args):
        raise RuntimeError("db down")

    monkeypatch.setattr(FakeLedger, "settle", broken_settle)
    provider = FakeProvider(["answer"], usage=TokenUsage(10, 5))
    assert [c async for c in llm(provider).stream_chat(MESSAGES)] == ["answer"]


@pytest.mark.asyncio
async def test_unpriced_catalog_falls_back_to_the_legacy_provider(monkeypatch):
    from app.services.billing.registry import Catalog

    @asynccontextmanager
    async def fake_system_session(acting_for=None):
        yield FakeSession()

    async def get(_session):
        return Catalog(
            models={"m": ModelSpec("m", "M", "q", "m", None, None, None, PRICING, (), False, False, 0)},
            plans={}, plan_models={}, rates=RATES,
        )

    monkeypatch.setattr(metering, "get_system_session", fake_system_session)
    monkeypatch.setattr(metering.catalog_cache, "get", get)
    assert isinstance(await metering.authorize_ai_call(USER, "chat"), metering.UnmeteredLLM)
    assert isinstance(await metering.authorize_ai_call(None, "chat"), metering.UnmeteredLLM)
    assert metering.UnmeteredLLM().model_id is None
