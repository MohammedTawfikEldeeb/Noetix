"""Translate Paymob Egypt transaction callbacks into Noetix subscription events."""

import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from app.services.billing.subscriptions import EventType, SubscriptionEvent
from app.services.payments.base import IgnoredEvent, ResolvedEvent, WebhookDelivery

PROVIDER = "paymob"
DEFAULT_PASS_DAYS = 30


def parse_time(value: Any) -> datetime | None:
    if value is None or value == "":
        return None
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return datetime.fromtimestamp(value, tz=timezone.utc)
    if isinstance(value, str):
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
    return None


def _user_id(extra: Any) -> uuid.UUID | None:
    raw = extra.get("noetix_user_id") if isinstance(extra, dict) else None
    try:
        return uuid.UUID(str(raw)) if raw else None
    except ValueError:
        return None


def _extract_extra(obj: dict[str, Any]) -> dict[str, Any]:
    claims = obj.get("payment_key_claims")
    if isinstance(claims, dict) and isinstance(claims.get("extra"), dict):
        return claims["extra"]
    order = obj.get("order")
    if isinstance(order, dict) and isinstance(order.get("data"), dict):
        return order["data"]
    return {}


def _int_or_none(value: Any) -> int | None:
    if isinstance(value, int) and not isinstance(value, bool):
        return value
    if isinstance(value, str) and value.strip().isdigit():
        return int(value.strip())
    return None


def to_event(delivery: WebhookDelivery, pass_days: int = DEFAULT_PASS_DAYS) -> ResolvedEvent:
    obj = delivery.payload.get("obj")
    if not isinstance(obj, dict):
        raise IgnoredEvent("Event has no transaction object.")

    tx_id = obj.get("id")
    if tx_id is None or str(tx_id).strip() == "":
        raise IgnoredEvent("Paymob transaction has no id.")
    sub_id = f"txn_{str(tx_id).strip()}"

    extra = _extract_extra(obj)
    user_id = _user_id(extra)
    owner = obj.get("owner")
    customer_id = str(owner) if owner is not None and str(owner) != "" else None

    if obj.get("is_refunded") is True or obj.get("is_voided") is True:
        return ResolvedEvent(
            event=SubscriptionEvent(EventType.EXPIRED, provider=PROVIDER, provider_subscription_id=sub_id),
            user_id=user_id,
            provider_customer_id=customer_id,
            manage_url=None,
        )

    if obj.get("pending") is True:
        raise IgnoredEvent("Paymob transaction is still pending.")

    if obj.get("success") is not True or obj.get("error_occured") is True:
        raise IgnoredEvent("Paymob transaction did not succeed.")

    if str(obj.get("currency") or "").upper() != "EGP":
        raise IgnoredEvent("Paymob transaction currency is not EGP.")

    amount_cents = _int_or_none(obj.get("amount_cents"))
    if amount_cents is None or amount_cents <= 0:
        raise IgnoredEvent("Paymob transaction has an invalid amount.")

    expected_cents = _int_or_none(extra.get("expected_amount_cents"))
    if expected_cents is not None and amount_cents != expected_cents:
        raise IgnoredEvent("Paid amount does not match expected checkout amount.")

    raw_plan = extra.get("noetix_plan_id")
    if not isinstance(raw_plan, str) or not raw_plan.strip():
        raise IgnoredEvent("Paymob transaction has no Noetix plan.")
    plan_id = raw_plan.strip()

    period_start = parse_time(obj.get("created_at"))
    if period_start is None:
        raise IgnoredEvent("Paymob transaction has no created_at timestamp.")
    period_end = period_start + timedelta(days=pass_days)

    return ResolvedEvent(
        event=SubscriptionEvent(
            EventType.CREATED,
            plan_id=plan_id,
            period_start=period_start,
            period_end=period_end,
            provider=PROVIDER,
            provider_subscription_id=sub_id,
            cancel_at_period_end=True,
        ),
        user_id=user_id,
        provider_customer_id=customer_id,
        manage_url=None,
    )
