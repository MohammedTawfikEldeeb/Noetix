"""Live USD -> EGP rate for the EGP prices shown on the pricing page.

Plans are charged in USD, so the EGP figure is display-only and has to follow the market
rate instead of a number frozen in the catalog. The rate is fetched from a public feed at
most every few hours, kept in memory, and written to `billing_settings.egp_per_usd` so a
restart or a feed outage falls back to the last good rate rather than to nothing. Once any
rate is known, refreshing happens in the background, so a slow feed never delays a page.
"""

from __future__ import annotations

import asyncio
import logging
import math
import time
from decimal import Decimal, InvalidOperation

import httpx
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert

from app.db.models import BillingSetting
from app.db.session import get_system_session
from app.utils.http import shared_client

logger = logging.getLogger("noetix.billing.fx")

RATE_KEY = "egp_per_usd"
FEED_URL = "https://open.er-api.com/v6/latest/USD"
REFRESH_SECONDS = 6 * 60 * 60
RETRY_SECONDS = 15 * 60
# A reading outside this band is a broken feed, not a devaluation; keep the last good rate.
SANE_RANGE = (Decimal("10"), Decimal("1000"))
# The feed can take several seconds to connect on a slow link; only the very first fetch,
# with no rate stored yet, makes a request wait for it.
FEED_TIMEOUT = httpx.Timeout(10, connect=8)


class _RateCache:
    def __init__(self) -> None:
        self.rate: Decimal | None = None
        self.next_refresh = 0.0
        self.lock = asyncio.Lock()
        self.refreshing: asyncio.Task[None] | None = None

    def reset(self) -> None:
        self.rate = None
        self.refreshing = None
        self.next_refresh = 0.0


_cache = _RateCache()


async def _fetch_live_rate() -> Decimal | None:
    try:
        client = shared_client("fx", timeout=FEED_TIMEOUT)
        response = await client.get(FEED_URL)
        response.raise_for_status()
        body = response.json()
        rate = Decimal(str(body["rates"]["EGP"])) if body.get("result") == "success" else None
    except (httpx.HTTPError, ValueError, KeyError, TypeError, InvalidOperation) as error:
        # Expected now and then, and handled by the stored rate: one line, no traceback.
        logger.warning("fx.fetch_failed: %s %s", type(error).__name__, error)
        return None
    if rate is None or not SANE_RANGE[0] <= rate <= SANE_RANGE[1]:
        logger.warning("fx.rate_rejected", extra={"rate": str(rate)})
        return None
    return rate.quantize(Decimal("0.0001"))


async def _read_stored_rate() -> Decimal | None:
    try:
        async with get_system_session() as session:
            return await session.scalar(select(BillingSetting.value).where(BillingSetting.key == RATE_KEY))
    except Exception:
        logger.warning("fx.read_failed", exc_info=True)
        return None


async def _store_rate(rate: Decimal) -> None:
    try:
        async with get_system_session() as session:
            stmt = insert(BillingSetting).values(key=RATE_KEY, value=rate)
            await session.execute(stmt.on_conflict_do_update(index_elements=["key"], set_={"value": stmt.excluded.value, "updated_at": func.now()}))
    except Exception:
        logger.warning("fx.store_failed", exc_info=True)


async def _refresh() -> None:
    live = await _fetch_live_rate()
    if live is None:
        _cache.next_refresh = time.monotonic() + RETRY_SECONDS
        return
    _cache.rate, _cache.next_refresh = live, time.monotonic() + REFRESH_SECONDS
    await _store_rate(live)


async def egp_per_usd() -> Decimal | None:
    """The current rate, or None when no rate has ever been known (EGP prices are then omitted)."""
    if time.monotonic() < _cache.next_refresh:
        return _cache.rate
    async with _cache.lock:
        if time.monotonic() < _cache.next_refresh:
            return _cache.rate
        if _cache.rate is None:
            _cache.rate = await _read_stored_rate()
        if _cache.rate is None:
            await _refresh()
        elif _cache.refreshing is None or _cache.refreshing.done():
            # Serve the known rate now; the next request sees the new one.
            _cache.next_refresh = time.monotonic() + RETRY_SECONDS
            _cache.refreshing = asyncio.create_task(_refresh(), name="fx-refresh")
        return _cache.rate


def egp_price(price_usd: Decimal | None, rate: Decimal | None) -> float | None:
    """A USD price shown in EGP, rounded up to the next pound ending in 9 (295.9 -> 299)."""
    if price_usd is None or rate is None:
        return None
    if price_usd == 0:
        return 0.0
    pounds = math.ceil(price_usd * rate)
    return float(pounds + (9 - pounds % 10) % 10)
