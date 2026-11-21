"""Ledger, lifecycle and RLS guarantees that only a real PostgreSQL can prove.

Needs a migrated database, like test_postgres_rls.py: set TEST_DATABASE_URL (noetix_runtime)
and TEST_ADMIN_DATABASE_URL.
"""

import asyncio
import json
import os
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
import pytest_asyncio
from sqlalchemy import select, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import create_async_engine

from app.config.settings import settings
from app.db.models import CreditGrant, CreditLedgerEntry, Subscription
from app.db.session import get_session_factory, get_system_session, get_user_session
from app.services.billing.errors import InsufficientCreditsError
from app.services.billing.ledger import CreditLedger
from app.services.billing.registry import load_catalog
from app.services.billing.seed import apply_catalog, load_catalog as load_seed
from app.services.billing.subscriptions import EventType, SubscriptionEvent, apply_event, refresh_credits, month_period

NOW = datetime.now(timezone.utc)
CREDIT = 1_000_000


@pytest_asyncio.fixture
async def billing_user(monkeypatch):
    runtime_url = os.getenv("TEST_DATABASE_URL")
    admin_url = os.getenv("TEST_ADMIN_DATABASE_URL")
    if not runtime_url or not admin_url:
        pytest.skip("Set TEST_DATABASE_URL and TEST_ADMIN_DATABASE_URL to run PostgreSQL billing tests.")
    monkeypatch.setattr(settings, "database_url", runtime_url)
    get_session_factory.cache_clear()
    admin_url = make_url(admin_url).set(database=make_url(runtime_url).database).render_as_string(hide_password=False)
    admin_engine = create_async_engine(admin_url.replace("postgresql+psycopg://", "postgresql+asyncpg://", 1))
    user_id = uuid4()
    async with admin_engine.begin() as connection:
        await connection.execute(text("INSERT INTO auth.users (id, raw_user_meta_data) VALUES (:id, '{}'::jsonb)"), {"id": user_id})
    async with get_system_session() as session:
        await apply_catalog(session, load_seed())
    try:
        yield user_id
    finally:
        async with admin_engine.begin() as connection:
            await connection.execute(text("DELETE FROM auth.users WHERE id = :id"), {"id": user_id})
        await admin_engine.dispose()
        get_session_factory.cache_clear()


async def _grant(user_id, amount):
    async with get_system_session() as session:
        await CreditLedger(session).grant(user_id, "bonus", amount)


async def _reserve(user_id, amount):
    async with get_system_session() as session:
        return await CreditLedger(session).reserve(user_id, uuid4(), amount, NOW)


async def _balance(user_id):
    async with get_system_session() as session:
        return await CreditLedger(session).balance(user_id, NOW)


@pytest.mark.asyncio
async def test_concurrent_requests_cannot_spend_the_same_credits(billing_user):
    await _grant(billing_user, 100 * CREDIT)
    results = await asyncio.gather(*[_reserve(billing_user, 40 * CREDIT) for _ in range(6)], return_exceptions=True)
    succeeded = [r for r in results if not isinstance(r, Exception)]
    refused = [r for r in results if isinstance(r, InsufficientCreditsError)]
    assert len(succeeded) == 2
    assert len(refused) == 4
    assert await _balance(billing_user) == 20 * CREDIT


@pytest.mark.asyncio
async def test_settle_refunds_the_unused_hold_and_is_idempotent(billing_user):
    await _grant(billing_user, 100 * CREDIT)
    request_id = uuid4()
    async with get_system_session() as session:
        await CreditLedger(session).reserve(billing_user, request_id, 40 * CREDIT, NOW)
    async with get_system_session() as session:
        charged = await CreditLedger(session).settle(billing_user, request_id, 12 * CREDIT, NOW)
    assert charged == 12 * CREDIT
    assert await _balance(billing_user) == 88 * CREDIT
    async with get_system_session() as session:
        await CreditLedger(session).settle(billing_user, request_id, 12 * CREDIT, NOW)
    assert await _balance(billing_user) == 88 * CREDIT


@pytest.mark.asyncio
async def test_failed_request_releases_the_whole_hold(billing_user):
    await _grant(billing_user, 50 * CREDIT)
    request_id = uuid4()
    async with get_system_session() as session:
        await CreditLedger(session).reserve(billing_user, request_id, 30 * CREDIT, NOW)
    assert await _balance(billing_user) == 20 * CREDIT
    async with get_system_session() as session:
        await CreditLedger(session).release(billing_user, request_id, NOW)
    assert await _balance(billing_user) == 50 * CREDIT


@pytest.mark.asyncio
async def test_overrun_is_billed_but_never_pushes_the_balance_negative(billing_user):
    await _grant(billing_user, 10 * CREDIT)
    request_id = uuid4()
    async with get_system_session() as session:
        await CreditLedger(session).reserve(billing_user, request_id, 6 * CREDIT, NOW)
    async with get_system_session() as session:
        charged = await CreditLedger(session).settle(billing_user, request_id, 50 * CREDIT, NOW)
    assert charged == 10 * CREDIT
    assert await _balance(billing_user) == 0


@pytest.mark.asyncio
async def test_reserve_retry_with_the_same_request_id_does_not_double_charge(billing_user):
    await _grant(billing_user, 100 * CREDIT)
    request_id = uuid4()
    for _ in range(2):
        async with get_system_session() as session:
            await CreditLedger(session).reserve(billing_user, request_id, 30 * CREDIT, NOW)
    assert await _balance(billing_user) == 70 * CREDIT


@pytest.mark.asyncio
async def test_monthly_allowance_is_granted_once_per_period_even_when_refreshed_concurrently(billing_user):
    async def refresh():
        async with get_system_session() as session:
            catalog = await load_catalog(session)
            await refresh_credits(CreditLedger(session), billing_user, catalog.plan("free"), month_period(NOW), NOW)

    await asyncio.gather(*[refresh() for _ in range(5)])
    async with get_system_session() as session:
        grants = (await session.scalars(select(CreditGrant).where(CreditGrant.user_id == billing_user, CreditGrant.source == "monthly"))).all()
    assert len(grants) == 1


@pytest.mark.asyncio
async def test_upgrade_in_the_same_period_tops_up_the_allowance(billing_user):
    period = month_period(NOW)
    async with get_system_session() as session:
        catalog = await load_catalog(session)
        ledger = CreditLedger(session)
        await refresh_credits(ledger, billing_user, catalog.plan("free"), period, NOW)
        plan = await apply_event(
            ledger, catalog, billing_user,
            SubscriptionEvent(EventType.UPGRADED, "pro", period.start, period.end, provider="test"), NOW,
        )
        assert plan == "pro"
        assert await ledger.balance(billing_user, NOW) == catalog.plan("pro").monthly_credits


@pytest.mark.asyncio
async def test_cancelled_subscription_keeps_access_then_expired_reverts_to_free(billing_user):
    start, end = NOW - timedelta(days=5), NOW + timedelta(days=25)
    async with get_system_session() as session:
        catalog = await load_catalog(session)
        ledger = CreditLedger(session)
        await apply_event(ledger, catalog, billing_user, SubscriptionEvent(EventType.CREATED, "pro", start, end), NOW)
        assert await apply_event(ledger, catalog, billing_user, SubscriptionEvent(EventType.CANCELLED), NOW) == "pro"
        assert await apply_event(ledger, catalog, billing_user, SubscriptionEvent(EventType.EXPIRED), NOW) == "free"
        sub = await session.get(Subscription, billing_user)
        assert sub.status == "expired"


@pytest.mark.asyncio
async def test_expired_credits_are_zeroed_with_an_audit_entry(billing_user):
    async with get_system_session() as session:
        ledger = CreditLedger(session)
        await ledger.grant(billing_user, "promo", 5 * CREDIT, expires_at=NOW - timedelta(hours=1))
        assert await ledger.expire_due(billing_user, NOW) == 5 * CREDIT
        kinds = (await session.scalars(select(CreditLedgerEntry.kind).where(CreditLedgerEntry.user_id == billing_user))).all()
    assert sorted(kinds) == ["expire", "grant"]


@pytest.mark.asyncio
async def test_users_can_read_but_never_write_their_own_credits(billing_user):
    await _grant(billing_user, 10 * CREDIT)
    async with get_user_session(billing_user) as session:
        assert await session.scalar(select(CreditGrant.remaining).where(CreditGrant.user_id == billing_user)) == 10 * CREDIT
    async with get_user_session(billing_user) as session:
        result = await session.execute(text("UPDATE credit_grants SET remaining = amount * 1000 WHERE user_id = :u"), {"u": billing_user})
        assert result.rowcount == 0
    with pytest.raises(DBAPIError):
        async with get_user_session(billing_user) as session:
            await session.execute(
                text("INSERT INTO credit_grants (id, user_id, source, amount, remaining) VALUES (gen_random_uuid(), :u, 'bonus', 99, 99)"),
                {"u": billing_user},
            )
    with pytest.raises(DBAPIError):
        async with get_user_session(billing_user) as session:
            await session.execute(text("INSERT INTO usage_events (id, user_id, event_type, credits_charged) VALUES (gen_random_uuid(), :u, 'ai_request', 0)"), {"u": billing_user})


@pytest.mark.asyncio
async def test_the_ledger_is_append_only_even_for_the_system_role(billing_user):
    await _grant(billing_user, 1 * CREDIT)
    with pytest.raises(DBAPIError):
        async with get_system_session() as session:
            await session.execute(text("UPDATE credit_ledger SET delta = 0 WHERE user_id = :u"), {"u": billing_user})
    with pytest.raises(DBAPIError):
        async with get_system_session() as session:
            await session.execute(text("DELETE FROM credit_ledger WHERE user_id = :u"), {"u": billing_user})


@pytest.mark.asyncio
async def test_the_database_refuses_to_activate_an_unpriced_model(billing_user):
    with pytest.raises(DBAPIError):
        async with get_system_session() as session:
            await session.execute(text("UPDATE ai_models SET is_active = true, input_cost_per_million = 0 WHERE id = 'gpt-oss-20b'"))


# ---- payment-provider webhooks (app/services/payments) ----------------------------------------


def _membership_delivery(user_id, message_id, kind="membership.activated", **data):
    from app.services.payments.base import WebhookDelivery

    membership = {
        "id": "mem_" + message_id, "status": "active", "user_id": "user_buyer", "variant_id": "plan_pro",
        "current_period_start": (NOW - timedelta(days=1)).isoformat(), "current_period_end": (NOW + timedelta(days=29)).isoformat(),
        "cancel_at_period_end": False, "metadata": {"noetix_user_id": str(user_id)}, "manage_url": "https://whop.com/manage/x",
        **data,
    }
    return WebhookDelivery(id=message_id, type=kind, payload={"type": kind, "data": membership})


async def _provider_event(message_id):
    from app.db.models import ProviderEvent

    async with get_system_session() as session:
        return await session.get(ProviderEvent, ("whop", message_id))


@pytest.mark.asyncio
async def test_a_paid_membership_webhook_upgrades_the_user_grants_credits_and_a_replay_changes_nothing(billing_user):
    from app.services.payments.webhooks import process_webhook
    from app.services.payments.whop.provider import WhopProvider

    provider = WhopProvider(plan_variants={"pro": "plan_pro"})
    message_id = f"msg_{uuid4().hex}"
    delivery = _membership_delivery(billing_user, message_id)

    assert await process_webhook(provider, delivery, NOW) == "applied"
    async with get_system_session() as session:
        sub = await session.get(Subscription, billing_user)
        assert (sub.plan_id, sub.status, sub.provider, sub.provider_customer_id) == ("pro", "active", "whop", "user_buyer")
        assert sub.provider_subscription_id == "mem_" + message_id and sub.provider_manage_url
        grants = (await session.scalars(select(CreditGrant).where(CreditGrant.user_id == billing_user, CreditGrant.source == "monthly"))).all()
    assert len(grants) == 1 and grants[0].amount > 0
    assert (await _provider_event(message_id)).status == "applied"

    balance = await _balance(billing_user)
    assert await process_webhook(provider, delivery, NOW) == "duplicate"
    assert await _balance(billing_user) == balance


@pytest.mark.asyncio
async def test_a_webhook_for_a_buyer_we_cannot_identify_is_recorded_and_ignored_not_retried(billing_user):
    from app.services.payments.webhooks import process_webhook
    from app.services.payments.whop.provider import WhopProvider

    provider = WhopProvider(plan_variants={"pro": "plan_pro"})
    message_id = f"msg_{uuid4().hex}"
    delivery = _membership_delivery(billing_user, message_id, metadata={}, user_id="user_nobody_knows")
    assert await process_webhook(provider, delivery, NOW) == "ignored"
    event = await _provider_event(message_id)
    assert event.status == "ignored" and event.user_id is None and event.payload["data"]["id"] == "mem_" + message_id


@pytest.mark.asyncio
async def test_later_events_find_the_user_through_the_stored_membership_even_without_metadata(billing_user):
    from app.services.payments.webhooks import process_webhook
    from app.services.payments.whop.provider import WhopProvider

    provider = WhopProvider(plan_variants={"pro": "plan_pro"})
    first = f"msg_{uuid4().hex}"
    await process_webhook(provider, _membership_delivery(billing_user, first), NOW)
    cancel = _membership_delivery(billing_user, f"msg_{uuid4().hex}", "membership.updated", id="mem_" + first, metadata={}, cancel_at_period_end=True)
    assert await process_webhook(provider, cancel, NOW) == "applied"
    async with get_system_session() as session:
        sub = await session.get(Subscription, billing_user)
    assert (sub.status, sub.cancel_at_period_end, sub.plan_id) == ("cancelled", True, "pro")


@pytest.mark.asyncio
async def test_a_failure_is_recorded_and_the_retry_of_the_same_delivery_is_processed(billing_user, monkeypatch):
    from app.services.payments import webhooks
    from app.services.payments.webhooks import process_webhook
    from app.services.payments.whop.provider import WhopProvider

    provider = WhopProvider(plan_variants={"pro": "plan_pro"})
    message_id = f"msg_{uuid4().hex}"
    delivery = _membership_delivery(billing_user, message_id)
    real = webhooks.apply_event

    async def boom(*_args, **_kwargs):
        raise RuntimeError("database hiccup")

    monkeypatch.setattr(webhooks, "apply_event", boom)
    with pytest.raises(RuntimeError):
        await process_webhook(provider, delivery, NOW)
    failed = await _provider_event(message_id)
    assert failed.status == "failed" and "database hiccup" in failed.error

    monkeypatch.setattr(webhooks, "apply_event", real)
    assert await process_webhook(provider, delivery, NOW) == "applied"
    assert (await _provider_event(message_id)).status == "applied"


@pytest.mark.asyncio
async def test_users_cannot_read_the_webhook_log(billing_user):
    from app.db.models import ProviderEvent

    async with get_user_session(billing_user) as session:
        assert (await session.scalars(select(ProviderEvent))).all() == []
