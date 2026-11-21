from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.services.billing.ledger import Bucket, allocate_refund, allocate_spend, spend_order
from app.services.billing.subscriptions import current_period, effective_plan_id, month_period

NOW = datetime(2026, 11, 20, 12, 0, tzinfo=timezone.utc)


def test_spend_takes_from_buckets_in_order_and_can_span_several():
    a, b, c = uuid4(), uuid4(), uuid4()
    plan = allocate_spend([Bucket(a, 30), Bucket(b, 50), Bucket(c, 100)], 70)
    assert plan == [(a, 30), (b, 40)]


def test_spend_exactly_the_balance_empties_every_bucket():
    a, b = uuid4(), uuid4()
    assert allocate_spend([Bucket(a, 10), Bucket(b, 5)], 15) == [(a, 10), (b, 5)]


def test_spend_beyond_the_balance_is_refused_not_partially_applied():
    with pytest.raises(ValueError):
        allocate_spend([Bucket(uuid4(), 10)], 11)


def test_refund_returns_to_latest_spent_bucket_first_and_never_exceeds_what_was_taken():
    a, b = uuid4(), uuid4()
    spent = [(a, 30), (b, 40)]
    assert allocate_refund(spent, 50) == [(b, 40), (a, 10)]
    assert allocate_refund(spent, 5) == [(b, 5)]
    assert allocate_refund(spent, 500) == [(b, 40), (a, 30)]


def test_soonest_expiry_is_spent_first_and_never_expiring_last():
    created = NOW
    promo = spend_order(NOW + timedelta(days=3), created)
    monthly = spend_order(NOW + timedelta(days=10), created)
    purchased = spend_order(None, created)
    assert sorted([purchased, monthly, promo]) == [promo, monthly, purchased]


def test_free_period_is_the_calendar_month_in_utc():
    period = month_period(NOW)
    assert period.start == datetime(2026, 11, 1, tzinfo=timezone.utc)
    assert period.end == datetime(2026, 12, 1, tzinfo=timezone.utc)
    december = month_period(datetime(2026, 12, 31, 23, 59, tzinfo=timezone.utc))
    assert december.end == datetime(2027, 1, 1, tzinfo=timezone.utc)


def sub(status="active", plan="pro", end_in_days=10):
    return SimpleNamespace(
        plan_id=plan,
        status=status,
        current_period_start=NOW - timedelta(days=20),
        current_period_end=NOW + timedelta(days=end_in_days),
    )


def test_no_subscription_means_free():
    assert effective_plan_id(None, NOW) == "free"


def test_active_cancelled_and_past_due_keep_access_until_the_period_ends():
    for status in ("active", "cancelled", "past_due"):
        assert effective_plan_id(sub(status), NOW) == "pro"


def test_expired_or_lapsed_subscriptions_fall_back_to_free():
    assert effective_plan_id(sub("expired"), NOW) == "free"
    assert effective_plan_id(sub("active", end_in_days=-1), NOW) == "free"


def test_paid_users_use_their_billing_period_and_lapsed_users_use_the_calendar_month():
    paid = sub()
    assert current_period(paid, NOW).end == paid.current_period_end
    assert current_period(sub("expired"), NOW) == month_period(NOW)
