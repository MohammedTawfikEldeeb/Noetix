import asyncio
from decimal import Decimal

import httpx
import pytest

from app.services.billing import fx


@pytest.fixture(autouse=True)
def fresh_cache():
    fx._cache.reset()
    yield
    fx._cache.reset()


def feed(handler):
    return lambda name, *, timeout: httpx.AsyncClient(transport=httpx.MockTransport(handler))


def stub_storage(monkeypatch, stored: Decimal | None = None) -> list[Decimal]:
    writes: list[Decimal] = []

    async def read():
        return stored

    async def store(rate):
        writes.append(rate)

    monkeypatch.setattr(fx, "_read_stored_rate", read)
    monkeypatch.setattr(fx, "_store_rate", store)
    return writes


@pytest.mark.parametrize(
    ("usd", "rate", "expected"),
    [
        (Decimal("5"), Decimal("59.18"), 299.0),
        (Decimal("15"), Decimal("59.18"), 889.0),
        (Decimal("26"), Decimal("59.18"), 1539.0),
        (Decimal("5"), Decimal("60"), 309.0),
        (Decimal("0"), Decimal("59.18"), 0.0),
        (Decimal("5"), None, None),
        (None, Decimal("59.18"), None),
    ],
)
def test_egp_price_rounds_up_to_a_pound_ending_in_nine(usd, rate, expected):
    assert fx.egp_price(usd, rate) == expected


@pytest.mark.asyncio
async def test_a_live_rate_is_used_cached_and_persisted(monkeypatch):
    calls = []

    def handler(request):
        calls.append(request.url)
        return httpx.Response(200, json={"result": "success", "rates": {"EGP": 61.2345678}})

    monkeypatch.setattr(fx, "shared_client", feed(handler))
    writes = stub_storage(monkeypatch)

    assert await fx.egp_per_usd() == Decimal("61.2346")
    assert await fx.egp_per_usd() == Decimal("61.2346")
    assert len(calls) == 1
    assert writes == [Decimal("61.2346")]


@pytest.mark.asyncio
async def test_a_feed_outage_falls_back_to_the_last_stored_rate(monkeypatch):
    monkeypatch.setattr(fx, "shared_client", feed(lambda request: httpx.Response(503)))
    writes = stub_storage(monkeypatch, stored=Decimal("59.18"))

    assert await fx.egp_per_usd() == Decimal("59.18")
    await fx._cache.refreshing
    assert await fx.egp_per_usd() == Decimal("59.18")
    assert writes == []


@pytest.mark.asyncio
async def test_an_absurd_reading_is_rejected(monkeypatch):
    monkeypatch.setattr(fx, "shared_client", feed(lambda request: httpx.Response(200, json={"result": "success", "rates": {"EGP": 0.5}})))
    stub_storage(monkeypatch, stored=None)

    assert await fx.egp_per_usd() is None


@pytest.mark.asyncio
async def test_a_failed_refresh_keeps_the_rate_already_in_memory(monkeypatch):
    responses = iter([
        httpx.Response(200, json={"result": "success", "rates": {"EGP": 60}}),
        httpx.Response(500),
    ])
    monkeypatch.setattr(fx, "shared_client", feed(lambda request: next(responses)))
    stub_storage(monkeypatch, stored=None)

    assert await fx.egp_per_usd() == Decimal("60")
    fx._cache.next_refresh = 0.0
    assert await fx.egp_per_usd() == Decimal("60")
    await fx._cache.refreshing
    assert await fx.egp_per_usd() == Decimal("60")


@pytest.mark.asyncio
async def test_a_slow_feed_never_delays_a_page_once_a_rate_is_stored(monkeypatch):
    release = asyncio.Event()

    async def slow_fetch():
        await release.wait()
        return Decimal("62.0000")

    monkeypatch.setattr(fx, "_fetch_live_rate", slow_fetch)
    writes = stub_storage(monkeypatch, stored=Decimal("59.18"))

    # Answers at once with the stored rate while the feed is still hanging.
    assert await asyncio.wait_for(fx.egp_per_usd(), 1) == Decimal("59.18")
    release.set()
    await fx._cache.refreshing
    assert await fx.egp_per_usd() == Decimal("62.0000")
    assert writes == [Decimal("62.0000")]


@pytest.mark.asyncio
async def test_with_no_rate_at_all_a_dead_feed_is_not_retried_on_every_request(monkeypatch):
    calls = []

    def handler(request):
        calls.append(1)
        return httpx.Response(503)

    monkeypatch.setattr(fx, "shared_client", feed(handler))
    stub_storage(monkeypatch, stored=None)

    assert await fx.egp_per_usd() is None
    assert await fx.egp_per_usd() is None
    assert len(calls) == 1

