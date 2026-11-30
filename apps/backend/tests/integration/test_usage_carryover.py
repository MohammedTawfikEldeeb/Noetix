"""Deleting an account and signing up again must not reset the free plan (real database)."""

import time
import uuid

import pytest
from sqlalchemy import text

from app.routes import auth as auth_routes
from app.services.maintenance import purge_expired_rate_limits
from tests.integration.conftest import scalar


@pytest.fixture
def account_deletion(monkeypatch, admin_engine):
    """The real route against the real database; only Supabase's admin API and R2 are stood in."""

    async def admin_request(method: str, path: str, *_args, **_kwargs):
        assert method == "DELETE"
        with admin_engine.begin() as connection:
            connection.execute(text("DELETE FROM auth.users WHERE id = :id"), {"id": uuid.UUID(path.rsplit("/", 1)[1])})
        return {}

    monkeypatch.setattr(auth_routes, "_supabase_admin_request", admin_request)
    monkeypatch.setattr(auth_routes, "is_r2_configured", lambda: False)
    with admin_engine.begin() as connection:
        connection.execute(text("DELETE FROM deleted_account_usage"))


def _headers(user, email: str) -> dict[str, str]:
    signed_in = [{"method": "oauth", "timestamp": int(time.time())}]
    return {"Authorization": f"Bearer {user.token(email=email, amr=signed_in)}"}


def _used(user, email: str, key: str) -> int:
    response = user.client.get("/api/v1/billing/entitlements", headers=_headers(user, email))
    assert response.status_code == 200, response.text
    return next(quota["used"] for quota in response.json()["quotas"] if quota["key"] == key)


def _spend(admin_engine, user, key: str, amount: int, window: str) -> None:
    """Writes a counter into the free plan's current window, as the API would."""
    start = {
        "week": "date_trunc('month', now() at time zone 'utc') + (floor(extract(day from (now() at time zone 'utc') - date_trunc('month', now() at time zone 'utc')) / 7) * interval '7 days')",
        "month": "date_trunc('month', now() at time zone 'utc')",
    }[window]
    with admin_engine.begin() as connection:
        connection.execute(text(
            f"INSERT INTO feature_usage (user_id, key, period_start, used) VALUES (:user, :key, ({start}) at time zone 'utc', :used)"
        ), {"user": user.id, "key": key, "used": amount})


def _delete(user, email: str) -> None:
    response = user.client.request("DELETE", "/api/v1/auth/account", headers=_headers(user, email), json={"confirmation": "DELETE"})
    assert response.status_code == 204, response.text


def test_signing_up_again_with_the_same_email_keeps_what_was_spent(make_user, admin_engine, account_deletion):
    email = f"{uuid.uuid4().hex}@example.com"
    first = make_user()
    assert _used(first, email, "basic_summaries") == 0
    _spend(admin_engine, first, "basic_summaries", 5, "week")
    _spend(admin_engine, first, "transcripts", 7, "month")
    assert _used(first, email, "basic_summaries") == 5

    _delete(first, email)
    assert scalar(admin_engine, "SELECT count(*) FROM feature_usage WHERE user_id = :id", id=first.id) == 0
    # Nothing that identifies the person is stored.
    assert scalar(admin_engine, "SELECT count(*) FROM deleted_account_usage WHERE email_hash LIKE '%@%'") == 0

    again = make_user()
    assert _used(again, email.upper(), "basic_summaries") == 5
    assert _used(again, email, "transcripts") == 7

    # Deleting a second time without spending anything more does not lower or double it.
    _delete(again, email)
    third = make_user()
    assert _used(third, email, "basic_summaries") == 5


def test_another_email_starts_fresh(make_user, admin_engine, account_deletion):
    first = make_user()
    _spend(admin_engine, first, "basic_summaries", 5, "week")
    _delete(first, "spent@example.com")
    assert _used(make_user(), "someone-new@example.com", "basic_summaries") == 0


@pytest.mark.asyncio
async def test_kept_usage_expires_with_its_window(make_user, admin_engine, account_deletion):
    email = f"{uuid.uuid4().hex}@example.com"
    first = make_user()
    _spend(admin_engine, first, "basic_summaries", 4, "week")
    _delete(first, email)
    with admin_engine.begin() as connection:
        connection.execute(text("UPDATE deleted_account_usage SET expires_at = now() - interval '1 minute'"))

    assert _used(make_user(), email, "basic_summaries") == 0
    await purge_expired_rate_limits()
    assert scalar(admin_engine, "SELECT count(*) FROM deleted_account_usage") == 0


def test_an_existing_account_is_never_topped_up_with_old_usage(make_user, admin_engine, account_deletion):
    email = f"{uuid.uuid4().hex}@example.com"
    established = make_user()
    assert _used(established, email, "basic_summaries") == 0  # its first request has happened
    leaving = make_user()
    _spend(admin_engine, leaving, "basic_summaries", 3, "week")
    _delete(leaving, email)
    assert _used(established, email, "basic_summaries") == 0
