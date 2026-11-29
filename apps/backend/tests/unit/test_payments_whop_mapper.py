from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest

from app.db.models import Subscription
from app.services.billing.subscriptions import EventType
from app.services.payments.base import IgnoredEvent, ResolvedEvent, WebhookDelivery
from app.services.payments.webhooks import stale_reason
from app.services.payments.whop.mapper import parse_time, to_event

VARIANTS = {"plan_pro": "pro", "plan_max": "max"}
USER = uuid4()
START = "2026-12-01T00:00:00Z"
END = "2026-12-31T00:00:00Z"


def delivery(kind="membership.activated", **data):
    membership = {
        "id": "mem_1", "status": "active", "user_id": "user_9", "variant_id": "plan_pro",
        "current_period_start": START, "current_period_end": END, "cancel_at_period_end": False,
        "metadata": {"noetix_user_id": str(USER)}, "manage_url": "https://whop.com/manage/mem_1",
        **data,
    }
    return WebhookDelivery(id="msg_1", type=kind, payload={"type": kind, "data": membership})


def test_an_activated_membership_becomes_a_new_subscription_on_the_mapped_plan():
    resolved = to_event(delivery(), VARIANTS)
    event = resolved.event
    assert (event.type, event.plan_id, event.provider, event.provider_subscription_id) == (EventType.CREATED, "pro", "whop", "mem_1")
    assert event.period_start == datetime(2026, 12, 1, tzinfo=timezone.utc)
    assert event.period_end == datetime(2026, 12, 31, tzinfo=timezone.utc)
    assert (resolved.user_id, resolved.provider_customer_id) == (USER, "user_9")
    assert resolved.manage_url == "https://whop.com/manage/mem_1"


def test_a_later_update_of_an_active_membership_is_a_renewal_and_follows_a_changed_variant():
    event = to_event(delivery("membership.updated", variant_id="plan_max"), VARIANTS).event
    # The removed Max plan renews as Pro, which costs the same.
    assert (event.type, event.plan_id) == (EventType.RENEWED, "pro")


def test_cancelling_keeps_access_until_the_period_ends():
    assert to_event(delivery("membership.updated", cancel_at_period_end=True), VARIANTS).event.type is EventType.CANCELLED
    assert to_event(delivery("membership.updated", status="canceled"), VARIANTS).event.type is EventType.CANCELLED


def test_the_cancel_flag_event_cancels_and_resumes_the_subscription():
    kind = "membership.cancel_at_period_end_changed"
    assert to_event(delivery(kind, cancel_at_period_end=True), VARIANTS).event.type is EventType.CANCELLED
    resumed = to_event(delivery(kind, cancel_at_period_end=False), VARIANTS).event
    assert (resumed.type, resumed.plan_id) == (EventType.RENEWED, "pro")


@pytest.mark.parametrize("status", ["canceled", "expired", "past_due", "active"])
def test_a_deactivated_membership_expires_the_subscription_whatever_its_status(status):
    # Whop's own sample sends "canceled" with a zero-length period and an unknown variant.
    event = to_event(delivery("membership.deactivated", status=status, variant_id="plan_unknown", current_period_end=START), VARIANTS).event
    assert (event.type, event.provider_subscription_id) == (EventType.EXPIRED, "mem_1")


@pytest.mark.parametrize("status", ["expired", "completed"])
def test_a_finished_membership_expires_the_subscription(status):
    assert to_event(delivery("membership.updated", status=status), VARIANTS).event.type is EventType.EXPIRED


def test_a_past_due_membership_marks_the_payment_failed_without_needing_a_period():
    event = to_event(delivery("membership.updated", status="past_due", current_period_end=None), VARIANTS).event
    assert (event.type, event.provider_subscription_id) == (EventType.PAYMENT_FAILED, "mem_1")


def test_a_failed_payment_is_tied_to_its_membership():
    failed = WebhookDelivery("msg_2", "payment.failed", {"type": "payment.failed", "data": {"id": "pay_1", "membership_id": "mem_1"}})
    assert to_event(failed, VARIANTS).event.provider_subscription_id == "mem_1"
    nested = WebhookDelivery("msg_3", "payment.failed", {"type": "payment.failed", "data": {"id": "pay_1", "membership": {"id": "mem_2"}}})
    assert to_event(nested, VARIANTS).event.provider_subscription_id == "mem_2"


@pytest.mark.parametrize(
    "case",
    [
        delivery(variant_id="plan_unknown"),  # a Whop product we never mapped: never guess a plan
        delivery(current_period_end=None),
        delivery(current_period_end=START),  # zero-length period
        delivery(status="unresolved"),
        delivery(id=None),
        WebhookDelivery("m", "payment.succeeded", {"type": "payment.succeeded", "data": {"id": "pay_1"}}),
        WebhookDelivery("m", "plan.created", {"type": "plan.created", "data": {}}),
        WebhookDelivery("m", "membership.updated", {"type": "membership.updated"}),
        WebhookDelivery("m", "payment.failed", {"type": "payment.failed", "data": {"id": "pay_1"}}),
    ],
)
def test_events_that_carry_no_actionable_plan_change_are_ignored_not_guessed(case):
    with pytest.raises(IgnoredEvent):
        to_event(case, VARIANTS)


def test_a_bad_metadata_user_id_is_treated_as_unknown_so_the_stored_membership_can_resolve_it():
    assert to_event(delivery(metadata={"noetix_user_id": "not-a-uuid"}), VARIANTS).user_id is None
    assert to_event(delivery(metadata=None), VARIANTS).user_id is None


def test_times_accept_iso_strings_with_or_without_zone_and_unix_seconds():
    assert parse_time("2026-12-01T00:00:00Z") == parse_time("2026-12-01T00:00:00+00:00") == parse_time("2026-12-01T00:00:00")
    assert parse_time(1_796_083_200) == datetime(2026, 12, 1, tzinfo=timezone.utc)
    assert parse_time(None) is None and parse_time("garbage") is None


def stored(membership="mem_1", start=datetime(2026, 12, 1, tzinfo=timezone.utc)):
    return Subscription(
        user_id=USER, plan_id="pro", status="active", current_period_start=start,
        current_period_end=start + timedelta(days=30), provider="whop", provider_subscription_id=membership,
    )


def resolved(kind, membership="mem_1", start=None):
    from app.services.billing.subscriptions import SubscriptionEvent

    end = start + timedelta(days=30) if start else None
    return ResolvedEvent(SubscriptionEvent(kind, plan_id="pro", period_start=start, period_end=end, provider="whop", provider_subscription_id=membership), USER)


def test_an_event_older_than_the_stored_period_is_skipped_because_delivery_order_is_not_guaranteed():
    older = datetime(2026, 11, 1, tzinfo=timezone.utc)
    assert stale_reason(stored(), resolved(EventType.RENEWED, start=older)) is not None


def test_the_same_or_a_newer_period_is_applied_so_replays_and_renewals_work():
    same = datetime(2026, 12, 1, tzinfo=timezone.utc)
    assert stale_reason(stored(), resolved(EventType.RENEWED, start=same)) is None
    assert stale_reason(stored(), resolved(EventType.RENEWED, start=same + timedelta(days=30))) is None
    assert stale_reason(None, resolved(EventType.CREATED, start=same)) is None


def test_a_new_membership_replaces_an_older_one_but_the_old_ones_expiry_cannot_end_the_new_one():
    older = datetime(2026, 11, 1, tzinfo=timezone.utc)
    newer = datetime(2026, 12, 15, tzinfo=timezone.utc)
    # An early renewal or upgrade: a different membership whose period starts later takes over.
    assert stale_reason(stored("mem_old"), resolved(EventType.CREATED, "mem_new", start=newer)) is None
    # The membership it replaced, reporting late, cannot take the account back.
    assert stale_reason(stored("mem_new"), resolved(EventType.CREATED, "mem_old", start=older)) is not None
    assert stale_reason(stored("mem_new"), resolved(EventType.RENEWED, "mem_old", start=older)) is not None
    assert stale_reason(stored("mem_new"), resolved(EventType.EXPIRED, "mem_old")) is not None
    assert stale_reason(stored("mem_new"), resolved(EventType.EXPIRED, "mem_new")) is None
