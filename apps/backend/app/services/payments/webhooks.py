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

from app.config.settings import settings
from app.db.models import CreditLot, Profile, ProviderEvent, Subscription
from app.db.session import get_system_session
from app.observability.sentry import capture_exception
from app.services import analytics
from app.services.email import (
    credits_purchased_email,
    lookup_user_contact,
    send_email,
    subscription_activated_email,
    subscription_cancelled_email,
)
from app.services.billing.credits import PACKS_BY_ID, PURCHASE_KIND, add_lot, take_back_lot
from app.services.billing.registry import CREDITS_KEY, Catalog, catalog_cache
from app.services.billing.subscriptions import apply_event, lock_user
from app.services.payments.base import CreditPurchase, IgnoredEvent, PaymentProvider, ResolvedEvent, WebhookDelivery

logger = logging.getLogger(__name__)

_PLAN_CHANGING_VALUES = {"created", "upgraded", "downgraded", "renewed"}


def _object_id(delivery: WebhookDelivery) -> str | None:
    if delivery.object_id:
        return str(delivery.object_id)[:128]
    data = delivery.payload.get("data")
    if isinstance(data, dict) and data.get("id") is not None:
        return str(data["id"])[:128]
    obj = delivery.payload.get("obj")
    if isinstance(obj, dict) and obj.get("id") is not None:
        return str(obj["id"])[:128]
    return None


async def claim_delivery(session: AsyncSession, provider: str, delivery: WebhookDelivery) -> bool:
    """Record the delivery. False when it was already handled (a duplicate retry)."""
    object_id = _object_id(delivery)
    inserted = await session.execute(
        insert(ProviderEvent)
        .values(
            provider=provider,
            id=delivery.id,
            event_type=delivery.type[:64],
            provider_object_id=object_id,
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
    object_id = _object_id(delivery)
    await session.execute(
        insert(ProviderEvent)
        .values(
            provider=provider,
            id=delivery.id,
            event_type=delivery.type[:64],
            provider_object_id=object_id,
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
    same_provider = not (sub.provider and event.provider and sub.provider != event.provider)
    other_membership = bool(
        sub.provider_subscription_id
        and event.provider_subscription_id
        and (not same_provider or sub.provider_subscription_id != event.provider_subscription_id)
    )
    if event.type.value in _PLAN_CHANGING_VALUES:
        if event.period_start and sub.current_period_start > event.period_start:
            # For another membership this is the one an early renewal replaced, reporting late:
            # its period began before the replacement's, so it must not take the account back.
            if other_membership:
                return "Event is about a membership that an early renewal replaced."
            return "Event is older than the stored billing period."
        # A late or replayed activation of a subscription that has since ended (refunded,
        # expired) carries the same period; coming back for real starts a new one.
        if (sub.status == "expired" and not other_membership and event.period_start
                and event.period_start <= sub.current_period_start):
            return "Event is about a period that has already ended."
        return None
    if other_membership:
        return "Event is about a membership that is no longer the current one."
    return None


def superseded_subscription(
    sub: Subscription | None, provider: str, resolved: ResolvedEvent, now: datetime
) -> tuple[str, str] | None:
    """The stored recurring membership this event replaces, if it is still live and must be cancelled.

    A plan-changing event about a different purchase/membership (even from another provider)
    means the user bought again while a recurring subscription was still running.
    """
    event = resolved.event
    if sub is None or event.type.value not in _PLAN_CHANGING_VALUES:
        return None
    old_provider = sub.provider
    old_id = sub.provider_subscription_id
    if not old_provider or not old_id or not event.provider_subscription_id:
        return None
    if (old_provider, old_id) == (provider, event.provider_subscription_id):
        return None
    if sub.status in ("expired", "cancelled") or sub.cancel_at_period_end or now >= sub.current_period_end:
        return None
    return old_provider, old_id


def superseded_membership(sub: Subscription | None, provider: str, resolved: ResolvedEvent, now: datetime) -> str | None:
    """Same-provider compatibility wrapper returning only the superseded subscription id."""
    superseded = superseded_subscription(sub, provider, resolved, now)
    if superseded and superseded[0] == provider:
        return superseded[1]
    return None


async def apply_delivery(
    session: AsyncSession,
    provider: PaymentProvider,
    delivery: WebhookDelivery,
    catalog: Catalog,
    now: datetime,
    *,
    analytics_out: dict[str, object] | None = None,
) -> tuple[str, uuid.UUID | None, str | None]:
    """(status, user, note) after applying the delivery. Status is applied or ignored."""
    from app.services.payments.registry import get_provider

    to_purchase = getattr(provider, "to_credit_purchase", None)
    purchase = to_purchase(delivery) if to_purchase else None
    if purchase is not None:
        return await apply_credit_purchase(session, provider.name, purchase, analytics_out)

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

    superseded = superseded_subscription(sub, provider.name, resolved, now)
    await apply_event(session, catalog, user_id, resolved.event, now)
    if superseded:
        old_provider, old_id = superseded
        canceller = provider if old_provider == provider.name else get_provider(old_provider)
        # Early renewal or upgrade: the new purchase now carries the account, so end the old
        # recurring subscription before it bills again. Inside the transaction on purpose: if the
        # provider cannot be reached this raises, the change rolls back and the webhook retries,
        # so a user is never left paying for two subscriptions. Already-gone is fine.
        await canceller.cancel_subscription(old_id)
        logger.info(
            "payments.superseded_membership_cancelled",
            extra={"user_id": str(user_id), "provider": old_provider, "membership": old_id},
        )
    sub = await session.get(Subscription, user_id)
    if sub is not None:
        if resolved.provider_customer_id:
            sub.provider_customer_id = resolved.provider_customer_id
        if resolved.event.type.value in _PLAN_CHANGING_VALUES:
            sub.provider_manage_url = resolved.manage_url
        elif resolved.manage_url:
            sub.provider_manage_url = resolved.manage_url
    if analytics_out is not None:
        plan_id = resolved.event.plan_id or (sub.plan_id if sub is not None else None)
        plan_obj = catalog.plans.get(plan_id) if isinstance(plan_id, str) and hasattr(catalog, "plans") else None
        analytics_out["event_type"] = resolved.event.type.value
        analytics_out["plan_id"] = plan_id
        analytics_out["plan_name"] = plan_obj.name if plan_obj is not None else (str(plan_id).title() if plan_id else "Noetix")
        analytics_out["period_end"] = sub.current_period_end if sub is not None else resolved.event.period_end
        analytics_out["monthly_credits"] = plan_obj.limit(CREDITS_KEY) if plan_obj is not None else None
    return "applied", user_id, None


async def apply_credit_purchase(
    session: AsyncSession,
    provider_name: str,
    purchase: CreditPurchase,
    analytics_out: dict[str, object] | None = None,
) -> tuple[str, uuid.UUID | None, str | None]:
    """Add a pack's credits, or take back what is left of a refunded one. Keyed on the payment,
    so a delivery that arrives twice (or a payment.succeeded retried) adds nothing the second time."""
    source = f"{provider_name}:{purchase.payment_id}"
    if purchase.refunded:
        lot_user = await session.scalar(select(CreditLot.user_id).where(CreditLot.source == source))
        if lot_user is None:
            return "ignored", None, "The refunded payment bought no credits."
        await _act_as(session, lot_user)
        removed = await take_back_lot(session, source)
        return "applied", lot_user, f"Took back {removed} credits."
    pack = PACKS_BY_ID.get(purchase.pack_id or "")
    if pack is None:
        return "ignored", None, f"Unknown credit pack '{purchase.pack_id}'."
    if purchase.user_id is None:
        return "ignored", None, "The payment does not say which Noetix user bought it."
    await _act_as(session, purchase.user_id)
    if await session.get(Profile, purchase.user_id) is None:
        return "ignored", None, "No Noetix user matches this payment."
    added = await add_lot(session, purchase.user_id, kind=PURCHASE_KIND, credits=pack.credits, source=source)
    if analytics_out is not None:
        analytics_out["event_type"] = "credits_purchased"
        analytics_out["plan_id"] = pack.id
        analytics_out["credits"] = pack.credits
        analytics_out["price_usd"] = pack.price_usd
    return ("applied" if added else "ignored"), purchase.user_id, None if added else "Credits already added."


async def _notify_subscription_email(
    user_id: uuid.UUID,
    provider_name: str,
    delivery_id: str,
    meta: dict[str, object],
) -> None:
    """Send a best-effort transactional email after a subscription webhook commits."""
    if not (settings.resend_api_key or "").strip():
        return
    event_type = meta.get("event_type")
    if event_type not in {"created", "upgraded", "renewed", "cancelled", "expired", "credits_purchased"}:
        return
    try:
        email, display_name = await lookup_user_contact(user_id)
        if not email:
            return
        plan_name = str(meta.get("plan_name") or "Noetix")
        period_end = meta.get("period_end") if isinstance(meta.get("period_end"), datetime) else None
        monthly = meta.get("monthly_credits")
        if event_type == "credits_purchased":
            credits = meta.get("credits")
            if not isinstance(credits, int):
                return
            price = meta.get("price_usd")
            msg = credits_purchased_email(display_name, credits, price if isinstance(price, (int, float)) else None)
        elif event_type in {"created", "upgraded", "renewed"}:
            msg = subscription_activated_email(
                display_name, plan_name, provider_name, period_end, monthly if isinstance(monthly, int) else None
            )
        else:
            # An expired subscription has no access left, even if its paid period had days to run.
            msg = subscription_cancelled_email(display_name, plan_name, None if event_type == "expired" else period_end)
        await send_email(
            to=email,
            subject=msg.subject,
            html=msg.html,
            text=msg.text,
            idempotency_key=f"webhook:{provider_name}:{delivery_id}",
        )
    except Exception:
        logger.warning("payments.email_notification_failed", extra={"delivery_id": delivery_id}, exc_info=True)


async def process_webhook(provider: PaymentProvider, delivery: WebhookDelivery, now: datetime) -> str:
    """Returns applied, ignored or duplicate. Raises on failure so the caller can answer 500.

    Claiming, applying and marking the delivery happen in one transaction. A concurrent retry
    of the same delivery blocks on its row until this one commits, then sees it finished and
    answers duplicate; if this one fails, the rollback frees the claim and the failure is
    recorded so the provider's next retry runs it again.
    """
    analytics_meta: dict[str, object] = {}
    try:
        async with get_system_session() as session:
            if not await claim_delivery(session, provider.name, delivery):
                return "duplicate"
            catalog = await catalog_cache.get(session)
            status, user_id, note = await apply_delivery(
                session, provider, delivery, catalog, now, analytics_out=analytics_meta
            )
            await _finish(session, provider.name, delivery.id, status, user_id, note)
    except Exception as error:
        logger.exception("Payment webhook %s failed", delivery.id)
        capture_exception(error, tags={"provider": provider.name, "delivery_id": delivery.id})
        async with get_system_session() as session:
            await _record_failure(session, provider.name, delivery, f"{type(error).__name__}: {error}")
        raise
    if status == "applied" and user_id is not None and analytics_meta.get("event_type") == "credits_purchased":
        analytics.capture(user_id, "credits_purchased", {"provider": provider.name, "pack_id": analytics_meta.get("plan_id")})
        await _notify_subscription_email(user_id, provider.name, delivery.id, analytics_meta)
    elif status == "applied" and user_id is not None:
        analytics.capture(
            user_id,
            "subscription_changed",
            {
                "provider": provider.name,
                "event_type": analytics_meta.get("event_type"),
                "plan_id": analytics_meta.get("plan_id"),
            },
        )
        await _notify_subscription_email(user_id, provider.name, delivery.id, analytics_meta)
    return status
