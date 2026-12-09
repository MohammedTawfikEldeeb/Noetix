"""Period maths and quota state, the parts that need no database."""

from datetime import datetime, timedelta, timezone

from app.services.billing.quotas import (
    EPOCH,
    QUOTA_KEYS,
    QuotaState,
    period_end_for,
    period_start_for,
)
from app.services.billing.registry import Quota

BILLING_START = datetime(2026, 3, 14, 9, 30, tzinfo=timezone.utc)
BILLING_END = datetime(2026, 4, 14, 9, 30, tzinfo=timezone.utc)


def test_a_monthly_quota_follows_the_billing_period_not_the_calendar():
    now = BILLING_START + timedelta(days=20)
    assert period_start_for("month", now, BILLING_START) == BILLING_START
    assert period_end_for("month", BILLING_START, BILLING_END) == BILLING_END


def test_a_daily_quota_resets_at_midnight_utc():
    now = datetime(2026, 3, 20, 23, 59, tzinfo=timezone.utc)
    start = period_start_for("day", now, BILLING_START)
    assert start == datetime(2026, 3, 20, tzinfo=timezone.utc)
    assert period_end_for("day", start, BILLING_END) == datetime(2026, 3, 21, tzinfo=timezone.utc)


def test_a_weekly_quota_moves_in_whole_7_day_blocks_from_the_billing_anchor():
    assert period_start_for("week", BILLING_START, BILLING_START) == BILLING_START
    assert period_start_for("week", BILLING_START + timedelta(days=6), BILLING_START) == BILLING_START
    assert period_start_for("week", BILLING_START + timedelta(days=7), BILLING_START) == BILLING_START + timedelta(days=7)
    assert period_start_for("week", BILLING_START + timedelta(days=20), BILLING_START) == BILLING_START + timedelta(days=14)


def test_a_week_never_runs_past_the_end_of_the_billing_period():
    """A renewal starts every window afresh, so the last block of a period is short, not long."""
    last = period_start_for("week", BILLING_END - timedelta(hours=1), BILLING_START)
    assert period_end_for("week", last, BILLING_END) == BILLING_END


def test_a_lifetime_quota_has_one_window_that_never_ends():
    assert period_start_for("total", BILLING_START, BILLING_START) == EPOCH
    assert period_end_for("total", EPOCH, BILLING_END) is None


def test_remaining_counts_down_and_never_goes_negative():
    assert QuotaState(Quota("k", 10, "month"), 3, None).remaining == 7
    assert QuotaState(Quota("k", 10, "month"), 99, None).remaining == 0
    assert QuotaState(Quota("k", None, "month"), 99, None).remaining is None


def test_the_payload_tells_a_client_everything_it_needs_to_draw_a_meter():
    resets = datetime(2026, 4, 1, tzinfo=timezone.utc)
    payload = QuotaState(Quota("chat_messages", 20, "month"), 5, resets).payload()
    assert payload == {
        "limit": 20,
        "period": "month",
        "used": 5,
        "remaining": 15,
        "unlimited": False,
        "included": True,
        "resets_at": resets.isoformat(),
    }
    assert QuotaState(Quota("premium_credits", 0, "month"), 0, None).payload()["included"] is False


def test_the_quota_keys_cover_every_metered_surface_once():
    assert len(QUOTA_KEYS) == len(set(QUOTA_KEYS))
    assert set(QUOTA_KEYS) == {
        "basic_summaries", "premium_credits", "chat_messages",
        "note_drafts", "slide_decks", "ocr_pages", "transcripts", "highlights", "notes", "exports",
        "pdf_cloud_storage_mb",
    }


def test_running_out_on_the_trial_says_so_instead_of_naming_a_monthly_reset():
    from app.services.billing.errors import QuotaExceededError

    error = QuotaExceededError(
        key="premium_credits", label="premium credits", limit=50, period="month", used=50,
        required_plan="pro", required_plan_name="Pro", plan_id="trial", plan_name="Pro trial",
    )
    assert error.args[0] == "You have used the 50 premium credits in your Pro trial. Upgrade to Pro for more."
