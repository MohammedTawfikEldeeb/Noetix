from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest

from app.services.billing.subscriptions import EventType
from app.services.payments.base import IgnoredEvent, WebhookDelivery
from app.services.payments.paymob.mapper import parse_time, to_event

USER = uuid4()


def _delivery(**obj_overrides):
    extra = {
        "noetix_user_id": str(USER),
        "noetix_plan_id": "pro",
        "expected_amount_cents": 89900,
    }
    if "extra" in obj_overrides:
        extra = obj_overrides.pop("extra")
    obj = {
        "id": 445566,
        "pending": False,
        "amount_cents": 89900,
        "success": True,
        "error_occured": False,
        "is_refunded": False,
        "is_voided": False,
        "currency": "EGP",
        "created_at": "2026-12-01T00:00:00Z",
        "owner": 302852,
        "payment_key_claims": {"extra": extra} if extra is not None else {},
    }
    obj.update(obj_overrides)
    return WebhookDelivery(id="txn:445566:paid", type="transaction.paid", payload={"type": "TRANSACTION", "obj": obj}, object_id="445566")


def test_paid_egp_transaction_creates_30_day_non_renewing_pass():
    resolved = to_event(_delivery(), pass_days=30)
    event = resolved.event
    assert event.type is EventType.CREATED
    assert event.plan_id == "pro"
    assert event.provider == "paymob"
    assert event.provider_subscription_id == "txn_445566"
    assert event.cancel_at_period_end is True
    assert event.period_start == datetime(2026, 12, 1, tzinfo=timezone.utc)
    assert event.period_end == event.period_start + timedelta(days=30)
    assert resolved.user_id == USER
    assert resolved.provider_customer_id == "302852"
    assert resolved.manage_url is None


@pytest.mark.parametrize("field", ["is_refunded", "is_voided"])
def test_refund_or_void_expires_the_pass(field):
    resolved = to_event(_delivery(**{field: True}))
    assert resolved.event.type is EventType.EXPIRED
    assert resolved.event.provider == "paymob"
    assert resolved.event.provider_subscription_id == "txn_445566"


@pytest.mark.parametrize(
    "overrides",
    [
        {"pending": True, "success": False},
        {"success": False},
        {"error_occured": True},
        {"currency": "USD"},
        {"amount_cents": 0},
        {"amount_cents": 100},  # differs from expected_amount_cents
        {"created_at": None},
        {"extra": {"noetix_user_id": str(USER), "noetix_plan_id": ""}},
        {"id": None},
    ],
)
def test_non_actionable_or_mismatched_transactions_are_ignored(overrides):
    with pytest.raises(IgnoredEvent):
        to_event(_delivery(**overrides))


def test_bad_user_id_falls_back_to_none_for_db_resolution():
    resolved = to_event(_delivery(extra={"noetix_user_id": "not-a-uuid", "noetix_plan_id": "pro"}))
    assert resolved.user_id is None


def test_parse_time_handles_naive_iso_strings_and_unix_timestamps():
    assert parse_time("2026-12-01T12:00:00.000000") == datetime(2026, 12, 1, 12, 0, tzinfo=timezone.utc)
    assert parse_time(1_796_083_200) == datetime(2026, 12, 1, tzinfo=timezone.utc)
