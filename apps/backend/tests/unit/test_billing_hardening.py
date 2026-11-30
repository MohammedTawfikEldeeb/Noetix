"""Row-quota locking, early renewal, stream refunds, upkeep jobs."""

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.auth import rate_limit
from app.auth.security import AuthenticatedUser, get_current_user
from app.db.models import Subscription
from app.main import app
from app.routes import content as content_routes
from app.services import maintenance
from app.services.billing import quotas as quota_module
from app.services.billing.errors import BillingError, QuotaExceededError
from app.services.billing.metering import ReleaseIfUnstarted
from app.services.billing.registry import CatalogCache
from app.services.billing.subscriptions import EventType, SubscriptionEvent
from app.services.payments.base import ResolvedEvent
from app.services.payments.webhooks import superseded_membership
from tests.billing_factories import catalog

NOW = datetime(2026, 11, 25, 12, tzinfo=timezone.utc)
USER = AuthenticatedUser(id=uuid4(), claims={}, access_token="t")


@pytest.fixture(autouse=True)
def _clear_overrides():
    yield
    app.dependency_overrides.clear()


# --- Row-counted quotas ---------------------------------------------------------------------

@pytest.mark.asyncio
async def test_row_quotas_take_a_per_user_lock_before_counting(monkeypatch):
    order: list[str] = []

    class Session:
        async def execute(self, statement, params=None):
            order.append("lock" if "pg_advisory_xact_lock" in str(statement) else "other")
            assert params["key"] == f"rows:{USER.id}:notes"

    class FakeQuotas:
        async def used(self, key):
            order.append("count")
            return 3

        async def check_rows(self, key, used):
            order.append(f"check:{used}")

    async def quotas_for(_session, _user_id):
        return FakeQuotas()

    monkeypatch.setattr(quota_module, "quotas_for", quotas_for)
    await quota_module.enforce_rows(Session(), USER.id, "notes")
    assert order == ["lock", "count", "check:3"]


# --- Early renewal --------------------------------------------------------------------------

def _stored(membership="mem_old", status="active", ends_in=timedelta(days=20)):
    return Subscription(
        user_id=USER.id, plan_id="starter", status=status, provider="whop", provider_subscription_id=membership,
        current_period_start=NOW - timedelta(days=10), current_period_end=NOW + ends_in,
    )


def _event(kind=EventType.CREATED, membership="mem_new"):
    return ResolvedEvent(
        SubscriptionEvent(kind, plan_id="pro", period_start=NOW, period_end=NOW + timedelta(days=30),
                          provider="whop", provider_subscription_id=membership),
        USER.id,
    )


def test_a_new_membership_bought_while_the_old_one_runs_supersedes_it():
    assert superseded_membership(_stored(), "whop", _event(), NOW) == "mem_old"
    assert superseded_membership(_stored(), "whop", _event(EventType.RENEWED), NOW) == "mem_old"


@pytest.mark.parametrize(
    "sub, event",
    [
        (None, _event()),
        (_stored("mem_new"), _event()),  # the same membership renewing
        (_stored(status="expired"), _event()),  # nothing left to cancel
        (_stored(ends_in=timedelta(days=-1)), _event()),
        (_stored(), _event(EventType.CANCELLED)),  # not a purchase
    ],
)
def test_nothing_is_cancelled_when_no_live_membership_is_being_replaced(sub, event):
    assert superseded_membership(sub, "whop", event, NOW) is None


# --- Streams abandoned before they start ----------------------------------------------------

class CountingLLM:
    def __init__(self):
        self.released = 0

    async def release(self):
        self.released += 1


@pytest.mark.asyncio
async def test_a_stream_that_never_starts_gives_its_unit_back():
    llm = CountingLLM()
    guard = ReleaseIfUnstarted(llm)

    async def events():
        yield "never"

    guard.wrap(events())
    await guard()
    assert llm.released == 1


@pytest.mark.asyncio
async def test_a_stream_that_started_leaves_the_release_to_its_own_finally():
    llm = CountingLLM()
    guard = ReleaseIfUnstarted(llm)

    async def events():
        yield "a"

    assert [item async for item in guard.wrap(events())] == ["a"]
    await guard()
    assert llm.released == 0


# --- Catalog cache and upkeep jobs ----------------------------------------------------------

@pytest.mark.asyncio
async def test_concurrent_requests_at_ttl_expiry_reload_the_catalog_once(monkeypatch):
    loads = []

    async def slow_load(_session):
        loads.append(1)
        await asyncio.sleep(0.01)
        return catalog()

    monkeypatch.setattr("app.services.billing.registry.load_catalog", slow_load)
    cache = CatalogCache(ttl=60, clock=lambda: 0.0)
    await asyncio.gather(*(cache.get(None) for _ in range(20)))
    assert len(loads) == 1


@pytest.mark.asyncio
async def test_an_upkeep_job_runs_only_on_the_worker_that_claims_its_lease(monkeypatch):
    claims = iter([True, False])
    ran: list[str] = []

    async def claim(name, window, now=None):
        assert name == "purge" and window == timedelta(minutes=54)
        return next(claims)

    async def job():
        ran.append("ran")
        return 7

    monkeypatch.setattr(maintenance, "claim_run", claim)
    window = maintenance.lease_window(60 * 60)
    assert await maintenance.run_exclusive("purge", job, window) == 7
    assert await maintenance.run_exclusive("purge", job, window) is None
    assert ran == ["ran"]


@pytest.mark.asyncio
async def test_the_lease_is_committed_before_the_job_so_no_transaction_spans_it(monkeypatch):
    """The claim's session must be closed by the time the job runs: reconciliation calls the
    payment provider per subscription and must not hold a transaction open across that."""
    events: list[str] = []
    calls: list[tuple] = []

    @asynccontextmanager
    async def system_session():
        events.append("open")
        yield SimpleNamespace()
        events.append("commit")

    async def consume(_session, bucket, maximum, window, now):
        calls.append((bucket, maximum, window))
        return False  # not exceeded: this worker gets the lease

    async def job():
        events.append("job")
        return 1

    monkeypatch.setattr(maintenance, "get_system_session", system_session)
    monkeypatch.setattr(maintenance, "consume_window", consume)
    assert await maintenance.run_exclusive("reconcile", job, timedelta(hours=1)) == 1
    assert events == ["open", "commit", "job"]
    assert calls == [("maintenance:reconcile", 1, timedelta(hours=1))]
