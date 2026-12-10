"""Translate Whop events into Noetix subscription events.

`apply_event` treats created/upgraded/downgraded/renewed identically (set plan, mark active,
store the period), so an active membership maps to CREATED on activation and RENEWED on any
later update; the plan comes from the membership's variant, which is what makes upgrades and
downgrades correct. Whop also delivers membership.activated as a membership.updated, and
delivery order is not guaranteed; the caller guards against stale periods.

membership.cancel_at_period_end_changed carries the membership too, so its flag says whether
the subscription is ending or was resumed. membership.deactivated means access is over now,
whatever status the object reports: it says "canceled" there, which anywhere else still has
access until the period ends.
"""

import uuid
from datetime import datetime, timezone
from typing import Any

from app.services.billing.subscriptions import EventType, SubscriptionEvent
from app.services.payments.base import CreditPurchase, IgnoredEvent, ResolvedEvent, WebhookDelivery

PROVIDER = "whop"
MEMBERSHIP_EVENTS = {"membership.activated", "membership.updated", "membership.cancel_at_period_end_changed"}
_LIVE = {"active", "trialing"}
_ENDED = {"expired", "completed"}


def parse_time(value: Any) -> datetime | None:
    if value is None or value == "":
        return None
    if isinstance(value, (int, float)):
        return datetime.fromtimestamp(value, tz=timezone.utc)
    if isinstance(value, str):
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
    return None


def _user_id(metadata: Any) -> uuid.UUID | None:
    raw = metadata.get("noetix_user_id") if isinstance(metadata, dict) else None
    try:
        return uuid.UUID(str(raw)) if raw else None
    except ValueError:
        return None


def _membership_id(data: dict[str, Any]) -> str | None:
    nested = data.get("membership")
    return data.get("membership_id") or (nested.get("id") if isinstance(nested, dict) else None) or None


def _variant_id(data: dict[str, Any]) -> str | None:
    """The Whop plan a payment or membership is for, whichever shape the object uses."""
    for key in ("variant", "plan"):
        nested = data.get(key)
        if isinstance(nested, dict) and nested.get("id"):
            return str(nested["id"])
    raw = data.get("variant_id") or data.get("plan_id")
    return str(raw) if raw else None


def to_credit_purchase(delivery: WebhookDelivery, pack_by_variant: dict[str, str]) -> CreditPurchase | None:
    """A credit pack bought or refunded, or None when the delivery is about anything else."""
    data = delivery.payload.get("data")
    if not isinstance(data, dict):
        return None
    if delivery.type == "payment.succeeded":
        pack_id = pack_by_variant.get(_variant_id(data) or "")
        if pack_id is None or not data.get("id"):
            return None
        return CreditPurchase(payment_id=str(data["id"]), pack_id=pack_id, user_id=_user_id(data.get("metadata")))
    if delivery.type in {"refund.created", "refund.updated", "payment.refunded"}:
        payment = data.get("payment")
        payment_id = (payment.get("id") if isinstance(payment, dict) else None) or data.get("payment_id")
        if delivery.type == "payment.refunded":
            payment_id = data.get("id")
        status = str(data.get("status") or "")
        # A refund that failed or was cancelled leaves the credits where they are.
        if not payment_id or status in {"failed", "canceled", "cancelled"}:
            return None
        return CreditPurchase(payment_id=str(payment_id), pack_id=None, user_id=None, refunded=True)
    return None


def is_pack_membership(data: dict[str, Any], pack_by_variant: dict[str, str]) -> bool:
    """Whop opens a membership for a one-time pack too; it says nothing about the plan."""
    return (_variant_id(data) or "") in pack_by_variant


def to_event(delivery: WebhookDelivery, plan_by_variant: dict[str, str]) -> ResolvedEvent:
    data = delivery.payload.get("data")
    if not isinstance(data, dict):
        raise IgnoredEvent("Event has no data object.")
    metadata = data.get("metadata")

    if delivery.type == "payment.failed":
        membership_id = _membership_id(data)
        if not membership_id:
            raise IgnoredEvent("Failed payment is not tied to a membership.")
        return ResolvedEvent(
            event=SubscriptionEvent(EventType.PAYMENT_FAILED, provider=PROVIDER, provider_subscription_id=membership_id),
            user_id=_user_id(metadata),
        )

    if delivery.type == "membership.deactivated":
        return membership_to_event({**data, "status": "expired"}, False, plan_by_variant)

    if delivery.type not in MEMBERSHIP_EVENTS:
        raise IgnoredEvent(f"{delivery.type} carries no plan change.")
    return membership_to_event(data, delivery.type == "membership.activated", plan_by_variant)


# Plans that were removed while memberships bought on them can still renew. Keep their variant in
# WHOP_PLAN_VARIANTS: without it the renewal is ignored and the member's period is never extended.
RETIRED_PLAN_SUCCESSORS = {"max": "pro"}


def membership_to_event(data: dict[str, Any], activated: bool, plan_by_variant: dict[str, str]) -> ResolvedEvent:
    """Map a Whop membership object (from a webhook or GET /memberships/{id}) to an event."""
    membership_id = data.get("id")
    if not membership_id:
        raise IgnoredEvent("Membership has no id.")
    customer_id = data.get("user_id")
    resolved = dict(
        user_id=_user_id(data.get("metadata")),
        provider_customer_id=str(customer_id) if customer_id else None,
        manage_url=data.get("manage_url") or None,
    )
    base = dict(provider=PROVIDER, provider_subscription_id=str(membership_id))
    status = data.get("status")

    if status in _ENDED:
        return ResolvedEvent(event=SubscriptionEvent(EventType.EXPIRED, **base), **resolved)
    if status == "past_due":
        return ResolvedEvent(event=SubscriptionEvent(EventType.PAYMENT_FAILED, **base), **resolved)
    # "canceled" keeps access until the stored period ends, the same as cancel_at_period_end.
    if status == "canceled" or (status in _LIVE and data.get("cancel_at_period_end")):
        return ResolvedEvent(event=SubscriptionEvent(EventType.CANCELLED, **base), **resolved)
    if status not in _LIVE:
        raise IgnoredEvent(f"Membership status '{status}' is not actionable.")

    plan_id = plan_by_variant.get(str(data.get("variant_id") or data.get("plan_id") or ""))
    plan_id = RETIRED_PLAN_SUCCESSORS.get(plan_id, plan_id)
    if plan_id is None:
        raise IgnoredEvent("Membership variant is not mapped to a Noetix plan.")
    start, end = parse_time(data.get("current_period_start")), parse_time(data.get("current_period_end"))
    if not (start and end and end > start):
        raise IgnoredEvent("Membership has no billing period.")
    kind = EventType.CREATED if activated else EventType.RENEWED
    return ResolvedEvent(
        event=SubscriptionEvent(kind, plan_id=plan_id, period_start=start, period_end=end, **base), **resolved
    )
