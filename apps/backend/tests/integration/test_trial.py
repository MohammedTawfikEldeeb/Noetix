"""Every new account starts on a 7-day Pro trial, once per address (real database)."""

import time
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import text

from app.db.session import get_system_session
from app.routes import auth as auth_routes
from app.services.billing.registry import catalog_cache
from app.services.billing.subscriptions import EventType, SubscriptionEvent, apply_event
from tests.integration.conftest import scalar

pytestmark = pytest.mark.trial


@pytest.fixture
def account_deletion(monkeypatch, admin_engine):
    """The real deletion route; only Supabase's admin API and R2 are stood in."""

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


def _get(user, email: str, path: str) -> dict:
    response = user.client.get(f"/api/v1{path}", headers=_headers(user, email))
    assert response.status_code == 200, response.text
    return response.json()


def _plan(user, email: str) -> str:
    return _get(user, email, "/billing/entitlements")["plan"]["id"]


def test_a_new_account_gets_pro_models_for_seven_days_with_a_small_premium_allowance(make_user):
    email = f"{uuid.uuid4().hex}@example.com"
    user = make_user()
    entitlements = _get(user, email, "/billing/entitlements")
    assert entitlements["plan"] == {"id": "trial", "name": "Pro trial"}
    quotas = {row["key"]: row for row in entitlements["quotas"]}
    assert quotas["premium_credits"]["limit"] == 20
    assert quotas["highlights"]["unlimited"] and quotas["notes"]["unlimited"]

    overview = _get(user, email, "/billing/me")
    assert overview["trial"]["days_left"] == 7
    assert overview["subscription"] is None
    assert overview["auto_renew"] is False and overview["can_cancel"] is False

    models = {model["id"]: model for model in _get(user, email, "/models")["models"]}
    assert models["claude-sonnet-5.5"]["locked"] is False
    # Ultimate's deep models stay locked, and the upgrade prompt names a plan that is sold.
    assert models["claude-opus-5.5"]["locked"] is True
    assert models["claude-opus-5.5"]["required_plan"]["id"] == "ultimate"


def test_running_out_of_trial_credits_points_to_pro(make_user, admin_engine):
    email = f"{uuid.uuid4().hex}@example.com"
    user = make_user()
    assert _plan(user, email) == "trial"
    start = scalar(admin_engine, "SELECT current_period_start FROM subscriptions WHERE user_id = :id", id=user.id)
    with admin_engine.begin() as connection:
        connection.execute(text(
            "INSERT INTO feature_usage (user_id, key, period_start, used) VALUES (:user, 'premium_credits', :start, 20)"
        ), {"user": user.id, "start": start})
    quotas = {row["key"]: row for row in _get(user, email, "/billing/entitlements")["quotas"]}
    assert quotas["premium_credits"]["remaining"] == 0
    assert quotas["premium_credits"]["required_plan"]["id"] == "pro"


def test_when_the_trial_ends_the_account_is_on_free(make_user, admin_engine):
    email = f"{uuid.uuid4().hex}@example.com"
    user = make_user()
    assert _plan(user, email) == "trial"
    with admin_engine.begin() as connection:
        connection.execute(text(
            "UPDATE subscriptions SET current_period_start = now() - interval '8 days', "
            "current_period_end = now() - interval '1 day' WHERE user_id = :id"
        ), {"id": user.id})
    assert _plan(user, email) == "free"
    assert _get(user, email, "/billing/me")["trial"] is None
    models = {model["id"]: model for model in _get(user, email, "/models")["models"]}
    assert models["claude-sonnet-5.5"]["locked"] is True


def test_an_account_that_already_has_a_plan_keeps_it(make_user):
    user = make_user(plan="ultimate")
    assert _plan(user, f"{uuid.uuid4().hex}@example.com") == "ultimate"


def test_deleting_the_account_does_not_buy_a_second_trial(make_user, admin_engine, account_deletion):
    email = f"{uuid.uuid4().hex}@example.com"
    first = make_user()
    assert _plan(first, email) == "trial"
    response = first.client.request("DELETE", "/api/v1/auth/account", headers=_headers(first, email), json={"confirmation": "DELETE"})
    assert response.status_code == 204, response.text

    assert _plan(make_user(), email.upper()) == "free"
    # The marker is not a counter: nothing is copied into the new account's usage.
    again = make_user()
    _plan(again, email)
    assert scalar(admin_engine, "SELECT count(*) FROM feature_usage WHERE user_id = :id AND key = 'trial_used'", id=again.id) == 0
    assert _plan(make_user(), f"{uuid.uuid4().hex}@example.com") == "trial"


@pytest.mark.asyncio
async def test_buying_a_plan_replaces_the_trial(make_user):
    email = f"{uuid.uuid4().hex}@example.com"
    user = make_user()
    assert _plan(user, email) == "trial"
    now = datetime.now(UTC)
    async with get_system_session(user.id) as session:
        catalog = await catalog_cache.get(session)
        plan = await apply_event(session, catalog, user.id, SubscriptionEvent(
            type=EventType.CREATED, plan_id="pro", period_start=now, period_end=now + timedelta(days=30),
            provider="whop", provider_subscription_id=f"mem_{uuid.uuid4().hex[:12]}",
        ), now)
    assert plan == "pro"
    overview = _get(user, email, "/billing/me")
    assert overview["plan"]["id"] == "pro" and overview["trial"] is None
    assert overview["subscription"]["provider"] == "whop"
