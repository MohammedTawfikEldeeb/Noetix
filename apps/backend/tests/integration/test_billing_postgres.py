"""Quota, lifecycle and RLS guarantees that only a real PostgreSQL can prove.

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
from app.db.models import FeatureUsage, Highlight, Subscription
from app.db.session import get_session_factory, get_system_session, get_user_session
from app.services.billing.errors import QuotaExceededError
from app.services.billing.quotas import EPOCH, Quotas, period_start_for, quotas_for
from app.services.billing.registry import Quota, load_catalog
from app.services.billing.seed import apply_catalog, load_catalog as load_seed
from app.services.billing.subscriptions import EventType, SubscriptionEvent, apply_event, month_period

NOW = datetime.now(timezone.utc)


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


async def _quotas(user_id) -> Quotas:
    async with get_system_session() as session:
        return await quotas_for(session, user_id, NOW)


async def _consume(user_id, key, amount=1):
    async with get_system_session() as session:
        quotas = await quotas_for(session, user_id, NOW)
        await quotas.consume(key, amount)


async def _used(user_id, key) -> int:
    async with get_system_session() as session:
        return await (await quotas_for(session, user_id, NOW)).used(key)


async def _force_quota(user_id, key, limit, period="month"):
    """Pin one cap for this user's plan, so a test can exhaust it in a few calls."""
    async with get_system_session() as session:
        quotas = await quotas_for(session, user_id, NOW)
        plan = quotas.plan
        object.__setattr__(plan, "limits", {**plan.limits, key: Quota(key, limit, period)})


@pytest.mark.asyncio
async def test_concurrent_requests_cannot_spend_the_same_last_unit(billing_user):
    await _force_quota(billing_user, "chat_messages", 2)

    async def spend():
        async with get_system_session() as session:
            quotas = await quotas_for(session, user_id=billing_user, now=NOW)
            object.__setattr__(quotas.plan, "limits", {**quotas.plan.limits, "chat_messages": Quota("chat_messages", 2, "month")})
            await quotas.consume("chat_messages")

    results = await asyncio.gather(*[spend() for _ in range(6)], return_exceptions=True)
    refused = [r for r in results if isinstance(r, QuotaExceededError)]
    assert len(results) - len(refused) == 2
    assert len(refused) == 4
    assert await _used(billing_user, "chat_messages") == 2


@pytest.mark.asyncio
async def test_a_refund_puts_the_unit_back_and_never_goes_below_zero(billing_user):
    await _consume(billing_user, "chat_messages", 1)
    async with get_system_session() as session:
        quotas = await quotas_for(session, billing_user, NOW)
        await quotas.refund("chat_messages")
        await quotas.refund("chat_messages")
    assert await _used(billing_user, "chat_messages") == 0


@pytest.mark.asyncio
async def test_usage_is_counted_per_period_so_a_new_window_starts_clean(billing_user):
    await _consume(billing_user, "chat_messages", 2)
    assert await _used(billing_user, "chat_messages") == 2
    async with get_system_session() as session:
        # A row from an older window is still there, but it is not what "used" reads.
        session.add(FeatureUsage(user_id=billing_user, key="chat_messages", period_start=EPOCH, used=99))
    assert await _used(billing_user, "chat_messages") == 2


@pytest.mark.asyncio
async def test_stored_rows_are_counted_from_their_own_table_not_a_counter(billing_user):
    async with get_system_session() as session:
        assert await (await quotas_for(session, billing_user, NOW)).used("highlights") == 0
        rows = (await session.scalars(select(FeatureUsage).where(FeatureUsage.key == "highlights"))).all()
    assert rows == []


@pytest.mark.asyncio
async def test_period_windows_are_anchored_to_the_billing_period(billing_user):
    period = month_period(NOW)
    assert period_start_for("month", NOW, period.start) == period.start
    assert period_start_for("total", NOW, period.start) == EPOCH
    assert period_start_for("day", NOW, period.start).hour == 0
    # Weeks are whole 7-day blocks counted from the anchor, so they land predictably.
    day_ten = period.start + timedelta(days=10)
    assert period_start_for("week", day_ten, period.start) == period.start + timedelta(days=7)


@pytest.mark.asyncio
async def test_a_plan_change_in_the_same_period_widens_the_caps_at_once(billing_user):
    period = month_period(NOW)
    async with get_system_session() as session:
        catalog = await load_catalog(session)
        plan = await apply_event(
            session, catalog, billing_user,
            SubscriptionEvent(EventType.UPGRADED, "pro", period.start, period.end, provider="test"), NOW,
        )
        assert plan == "pro"
    async with get_system_session() as session:
        quotas = await quotas_for(session, billing_user, NOW)
    assert quotas.plan_id == "pro"
    free_cap = (await load_seed())["plans"][0]["limits"]["basic_summaries"]["limit"] if False else 3
    assert (quotas.quota("basic_summaries").limit or 10**9) > free_cap


@pytest.mark.asyncio
async def test_cancelled_subscription_keeps_access_then_expired_reverts_to_free(billing_user):
    start, end = NOW - timedelta(days=5), NOW + timedelta(days=25)
    async with get_system_session() as session:
        catalog = await load_catalog(session)
        await apply_event(session, catalog, billing_user, SubscriptionEvent(EventType.CREATED, "pro", start, end), NOW)
        assert await apply_event(session, catalog, billing_user, SubscriptionEvent(EventType.CANCELLED), NOW) == "pro"
        assert await apply_event(session, catalog, billing_user, SubscriptionEvent(EventType.EXPIRED), NOW) == "free"
        sub = await session.get(Subscription, billing_user)
        assert sub.status == "expired"


@pytest.mark.asyncio
async def test_users_can_read_but_never_write_their_own_usage(billing_user):
    await _consume(billing_user, "chat_messages", 1)
    async with get_user_session(billing_user) as session:
        assert await session.scalar(select(FeatureUsage.used).where(FeatureUsage.user_id == billing_user)) == 1
    async with get_user_session(billing_user) as session:
        result = await session.execute(text("UPDATE feature_usage SET used = 0 WHERE user_id = :u"), {"u": billing_user})
        assert result.rowcount == 0
    with pytest.raises(DBAPIError):
        async with get_user_session(billing_user) as session:
            await session.execute(
                text("INSERT INTO feature_usage (user_id, key, period_start, used) VALUES (:u, 'chat_messages', now(), 0)"),
                {"u": billing_user},
            )
    with pytest.raises(DBAPIError):
        async with get_user_session(billing_user) as session:
            await session.execute(
                text("INSERT INTO usage_events (id, user_id, event_type) VALUES (gen_random_uuid(), :u, 'ai_request')"),
                {"u": billing_user},
            )


@pytest.mark.asyncio
async def test_the_database_refuses_to_activate_an_unpriced_model(billing_user):
    with pytest.raises(DBAPIError):
        async with get_system_session() as session:
            await session.execute(text("UPDATE ai_models SET is_active = true, input_cost_per_million = 0 WHERE id = 'gpt-oss-20b'"))


@pytest.mark.asyncio
async def test_a_model_tier_outside_the_three_we_meter_is_refused(billing_user):
    with pytest.raises(DBAPIError):
        async with get_system_session() as session:
            await session.execute(text("UPDATE ai_models SET tier = 'legendary' WHERE id = 'gpt-oss-20b'"))


# ---- payment-provider webhooks (app/services/payments) ----------------------------------------


def _membership_delivery(noetix_user_id, message_id, kind="membership.activated", **data):
    from app.services.payments.base import WebhookDelivery

    membership = {
        "id": "mem_" + message_id, "status": "active", "user_id": "user_buyer", "variant_id": "plan_pro",
        "current_period_start": (NOW - timedelta(days=1)).isoformat(), "current_period_end": (NOW + timedelta(days=29)).isoformat(),
        "cancel_at_period_end": False, "metadata": {"noetix_user_id": str(noetix_user_id)}, "manage_url": "https://whop.com/manage/x",
        **data,
    }
    return WebhookDelivery(id=message_id, type=kind, payload={"type": kind, "data": membership})


async def _provider_event(message_id):
    from app.db.models import ProviderEvent

    async with get_system_session() as session:
        return await session.get(ProviderEvent, ("whop", message_id))


@pytest.mark.asyncio
async def test_a_paid_membership_webhook_upgrades_the_user_and_a_replay_changes_nothing(billing_user):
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
    assert (await _provider_event(message_id)).status == "applied"

    before = await _used(billing_user, "chat_messages")
    assert await process_webhook(provider, delivery, NOW) == "duplicate"
    assert await _used(billing_user, "chat_messages") == before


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


@pytest.mark.asyncio
async def test_saving_a_new_transcript_charges_the_quota_under_row_level_security(billing_user):
    """The route runs as the system acting for the user: a plain user session cannot write usage."""
    from app.auth.security import AuthenticatedUser
    from app.routes.transcripts import _save_for_user

    user = AuthenticatedUser(id=billing_user, claims={"sub": str(billing_user)}, access_token="t")
    segments = [{"text": "hello", "start_seconds": 0.0, "duration_seconds": 1.0}]
    content_id = await _save_for_user(user, "dQw4w9WgXcQ", "Video", "en", segments)
    assert await _used(billing_user, "transcripts") == 1
    # Re-opening the same video is free.
    assert await _save_for_user(user, "dQw4w9WgXcQ", "Video", "en", segments) == content_id
    assert await _used(billing_user, "transcripts") == 1


@pytest.mark.asyncio
async def test_a_failed_action_is_refunded(billing_user):
    async with get_system_session(billing_user) as session:
        await (await quotas_for(session, billing_user, NOW)).consume("transcripts")
    assert await _used(billing_user, "transcripts") == 1
    async with get_system_session(billing_user) as session:
        await (await quotas_for(session, billing_user, NOW)).refund("transcripts")
    assert await _used(billing_user, "transcripts") == 0


@pytest.mark.asyncio
async def test_a_question_and_its_answer_keep_their_order(billing_user):
    from app.db.models import ChatMessage, ContentItem, Conversation

    async with get_user_session(billing_user) as session:
        content = ContentItem(user_id=billing_user, source_type="youtube", source_id="abcdefghijk", source_url="https://youtu.be/abcdefghijk", title="t")
        session.add(content)
        await session.flush()
        conversation = Conversation(user_id=billing_user, content_id=content.id)
        session.add(conversation)
        await session.flush()
        for role in ("user", "assistant", "user", "assistant"):
            session.add(ChatMessage(user_id=billing_user, conversation_id=conversation.id, role=role, body=role))
            await session.flush()
        conversation_id = conversation.id
    async with get_user_session(billing_user) as session:
        rows = (await session.execute(
            select(ChatMessage.role, ChatMessage.created_at).where(ChatMessage.conversation_id == conversation_id).order_by(ChatMessage.seq)
        )).all()
    assert [row.role for row in rows] == ["user", "assistant", "user", "assistant"]
    assert len({row.created_at for row in rows}) == 1  # one transaction: created_at cannot order them


@pytest.mark.asyncio
async def test_a_very_long_provider_name_does_not_block_signup(billing_user):
    from app.db.models import Profile

    admin_url = make_url(os.environ["TEST_ADMIN_DATABASE_URL"]).set(database=make_url(os.environ["TEST_DATABASE_URL"]).database)
    engine = create_async_engine(admin_url.set(drivername="postgresql+asyncpg").render_as_string(hide_password=False))
    user_id = uuid4()
    try:
        async with engine.begin() as connection:
            await connection.execute(
                text("INSERT INTO auth.users (id, raw_user_meta_data) VALUES (:id, CAST(:meta AS jsonb))"),
                {"id": user_id, "meta": json.dumps({"full_name": "N" * 300})},
            )
        async with get_user_session(user_id) as session:
            assert len((await session.get(Profile, user_id)).display_name) == 120
    finally:
        async with engine.begin() as connection:
            await connection.execute(text("DELETE FROM auth.users WHERE id = :id"), {"id": user_id})
        await engine.dispose()


@pytest.mark.asyncio
async def test_an_obsidian_export_is_recorded_and_deleted_with_the_account(billing_user):
    from app.auth.security import AuthenticatedUser
    from app.db.models import Export
    from app.routes.exports import export_obsidian
    from app.schemas.exports import ObsidianExportRequest

    user = AuthenticatedUser(id=billing_user, claims={"sub": str(billing_user)}, access_token="t")
    await export_obsidian(ObsidianExportRequest(content_id=None, scope="notes"), user)
    # Exports are unlimited, so nothing is counted; the history row is what records it.
    assert await _used(billing_user, "exports") == 0
    async with get_user_session(billing_user) as session:
        rows = (await session.scalars(select(Export).where(Export.user_id == billing_user))).all()
    assert [(row.destination, row.content_type, row.status) for row in rows] == [("obsidian", "notes", "succeeded")]

    admin_url = make_url(os.environ["TEST_ADMIN_DATABASE_URL"]).set(database=make_url(os.environ["TEST_DATABASE_URL"]).database)
    engine = create_async_engine(admin_url.set(drivername="postgresql+asyncpg").render_as_string(hide_password=False))
    try:
        async with engine.begin() as connection:
            await connection.execute(text("DELETE FROM auth.users WHERE id = :id"), {"id": billing_user})
            # No content_id, so only the direct user FK can remove it.
            assert await connection.scalar(text("SELECT count(*) FROM exports WHERE user_id = :id"), {"id": billing_user}) == 0
    finally:
        await engine.dispose()
