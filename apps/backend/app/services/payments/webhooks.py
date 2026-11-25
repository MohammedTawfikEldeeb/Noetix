"""Apply one payment-provider webhook delivery to a user's subscription, exactly once.

Two transactions on purpose: the first records the delivery (so a retry is recognised), the
second applies it together with its final status. If applying fails, the failure is recorded in
a third, because the second rolled back; the caller then answers 500 so the provider retries,
and a retry of a `failed` or half-recorded delivery is processed again.
"""

import logging
import uuid
from datetime import datetime

from sqlalchemy import select, text, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Profile, ProviderEvent, Subscription
from app.db.session import get_system_session
from app.services.billing.registry import Catalog, catalog_cache
from app.services.billing.subscriptions import apply_event, lock_user
from app.services.payments.base import IgnoredEvent, PaymentProvider, ResolvedEvent, WebhookDelivery

logger = logging.getLogger(__name__)

_PLAN_CHANGING_VALUES = {"created", "upgraded", "downgraded", "renewed"}


async def claim_delivery(session: AsyncSession, provider: str, delivery: WebhookDelivery) -> bool:
    """Record the delivery. False when it was already handled (a duplicate retry)."""
    data = delivery.payload.get("data")
    object_id = data.get("id") if isinstance(data, dict) else None
    inserted = await session.execute(
        insert(ProviderEvent)
        .values(
            provider=provider,
            id=delivery.id,
            event_type=delivery.type[:64],
            provider_object_id=str(object_id)[:128] if object_id else None,
            payload=delivery.payload,
            status="received",
        )
        .on_conflict_do_nothing(index_elements=["provider", "id"])
        .returning(ProviderEvent.id)
    )
    if inserted.first() is not None:
        return True
    existing = await session.get(ProviderEvent, (provider, delivery.id), with_for_update=True)
    return existing is not None and existing.status in {"received", "failed"}


async def _record_failure(session: AsyncSession, provider: str, delivery: WebhookDelivery, note: str) -> None:
    """The claim rolled back with the failed attempt, so write the row afresh (or mark the existing one)."""
    data = delivery.payload.get("data")
    object_id = data.get("id") if isinstance(data, dict) else None
    await session.execute(
        insert(ProviderEvent)
        .values(
            provider=provider,
            id=delivery.id,
            event_type=delivery.type[:64],
            provider_object_id=str(object_id)[:128] if object_id else None,
            payload=delivery.payload,
            status="failed",
            error=note[:500],
        )
        .on_conflict_do_update(
            index_elements=["provider", "id"],
            set_={"status": "failed", "error": note[:500]},
            where=ProviderEvent.status.in_(("received", "failed")),
        )
    )


async def _finish(
    session: AsyncSession, provider: str, delivery_id: str, status: str, user_id: uuid.UUID | None, note: str | None
) -> None:
    await session.execute(
        update(ProviderEvent)
        .where(ProviderEvent.provider == provider, ProviderEvent.id == delivery_id)
        .values(status=status, user_id=user_id, error=note[:500] if note else None)
    )


async def _act_as(session: AsyncSession, user_id: uuid.UUID) -> None:
    """profiles is owner-only under row-level security, so a system session cannot see one until it acts for that user."""
    await session.execute(text("select set_config('request.jwt.claim.sub', :sub, true)"), {"sub": str(user_id)})


async def resolve_user(session: AsyncSession, provider: str, resolved: ResolvedEvent) -> uuid.UUID | None:
    """Who the event is about: our metadata, else the membership we already stored, else the customer."""
    if resolved.user_id is not None:
        await _act_as(session, resolved.user_id)
        if await session.get(Profile, resolved.user_id) is not None:
            return resolved.user_id
    event = resolved.event
    if event.provider_subscription_id:
        found = await session.scalar(
            select(Subscription.user_id).where(
                Subscription.provider == provider, Subscription.provider_subscription_id == event.provider_subscription_id
            )
        )
        if found is not None:
            return found
    if resolved.provider_customer_id:
        return await session.scalar(
            select(Subscription.user_id).where(
                Subscription.provider == provider, Subscription.provider_customer_id == resolved.provider_customer_id
            )
        )
    return None


def stale_reason(sub: Subscription | None, resolved: ResolvedEvent) -> str | None:
    """Why this event must not be applied, if so. Delivery order is not guaranteed."""
    if sub is None:
        return None
    event = resolved.event
    other_membership = bool(
        sub.provider_subscription_id and event.provider_subscription_id and sub.provider_subscription_id != event.provider_subscription_id
    )
    if event.type.value in _PLAN_CHANGING_VALUES:
        if event.period_start and sub.current_period_start > event.period_start:
            # For another membership this is the one an early renewal replaced, reporting late:
            # its period began before the replacement's, so it must not take the account back.
            if other_membership:
                return "Event is about a membership that an early renewal replaced."
            return "Event is older than the stored billing period."
        return None
    if other_membership:
        return "Event is about a membership that is no longer the current one."
    return None


def superseded_membership(sub: Subscription | None, provider: str, resolved: ResolvedEvent, now: datetime) -> str | None:
    """The stored membership this event replaces, if it is still live and must be cancelled.

    A plan-changing event about a different membership of the same provider means the user
    bought again (early renewal or upgrade) while the old one was still running.
    """
    event = resolved.event
    if sub is None or event.type.value not in _PLAN_CHANGING_VALUES:
        return None
    old = sub.provider_subscription_id
    if not old or not event.provider_subscription_id or old == event.provider_subscription_id or sub.provider != provider:
        return None
    if sub.status == "expired" or now >= sub.current_period_end:
        return None
    return old


async def apply_delivery(
    session: AsyncSession, provider: PaymentProvider, delivery: WebhookDelivery, catalog: Catalog, now: datetime
) -> tuple[str, uuid.UUID | None, str | None]:
    """(status, user, note) after applying the delivery. Status is applied or ignored."""
    try:
        resolved = provider.to_event(delivery, catalog)
    except IgnoredEvent as reason:
        return "ignored", None, str(reason)
    user_id = await resolve_user(session, provider.name, resolved)
    if user_id is None:
        return "ignored", None, "No Noetix user matches this event."
    await _act_as(session, user_id)
    # Take the user's billing lock before reading the stored period: otherwise two
    # out-of-order deliveries could both pass the staleness check and the older one win.
    await lock_user(session, user_id)
    sub = await session.get(Subscription, user_id, with_for_update=True)
    reason = stale_reason(sub, resolved)
    if reason:
        return "ignored", user_id, reason

    superseded = superseded_membership(sub, provider.name, resolved, now)
    await apply_event(session, catalog, user_id, resolved.event, now)
    if superseded:
        # Early renewal or upgrade: the new membership now carries the account, so end the old
        # one before it bills again. Inside the transaction on purpose: if the provider cannot
        # be reached this raises, the change rolls back and the provider retries the delivery,
        # so a user is never left paying for two memberships. Already-gone is fine.
        await provider.cancel_subscription(superseded)
        logger.info("payments.superseded_membership_cancelled", extra={"user_id": str(user_id), "membership": superseded})
    sub = await session.get(Subscription, user_id)
    if sub is not None:
        if resolved.provider_customer_id:
            sub.provider_customer_id = resolved.provider_customer_id
        if resolved.manage_url:
            sub.provider_manage_url = resolved.manage_url
    return "applied", user_id, None


async def process_webhook(provider: PaymentProvider, delivery: WebhookDelivery, now: datetime) -> str:
    """Returns applied, ignored or duplicate. Raises on failure so the caller can answer 500.

    Claiming, applying and marking the delivery happen in one transaction. A concurrent retry
    of the same delivery blocks on its row until this one commits, then sees it finished and
    answers duplicate; if this one fails, the rollback frees the claim and the failure is
    recorded so the provider's next retry runs it again.
    """
    try:
        async with get_system_session() as session:
            if not await claim_delivery(session, provider.name, delivery):
                return "duplicate"
            catalog = await catalog_cache.get(session)
            status, user_id, note = await apply_delivery(session, provider, delivery, catalog, now)
            await _finish(session, provider.name, delivery.id, status, user_id, note)
    except Exception as error:
        logger.exception("Payment webhook %s failed", delivery.id)
        async with get_system_session() as session:
            await _record_failure(session, provider.name, delivery, f"{type(error).__name__}: {error}")
        raise
    return status
