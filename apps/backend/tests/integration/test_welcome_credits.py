"""Every new account gets welcome credits, once per address (real database). The old 7-day trial
is gone: a new account is on Free from its first request."""

import time
import uuid

import pytest
from sqlalchemy import text

from app.routes import auth as auth_routes
from tests.integration.conftest import scalar

pytestmark = pytest.mark.trial  # the gift is on in this file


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


def _credits(user, email: str) -> dict:
    return _get(user, email, "/billing/entitlements")["credits"]


def test_a_new_account_is_on_free_with_its_welcome_credits_on_top(make_user):
    email = f"{uuid.uuid4().hex}@example.com"
    user = make_user()
    entitlements = _get(user, email, "/billing/entitlements")
    assert entitlements["plan"]["id"] == "free"
    credits = entitlements["credits"]
    assert credits["plan"]["limit"] == 20
    assert credits["welcome"]["remaining"] == 100 and credits["welcome"]["expires_at"]
    assert credits["balance"] == 120 and credits["extra"] == 100
    assert _get(user, email, "/billing/me")["trial"] is None
    history = _get(user, email, "/billing/credits/history")["items"]
    assert [(item["kind"], item["amount"]) for item in history] == [("welcome", 100)]


def test_the_gift_is_given_once_however_often_the_account_signs_in(make_user):
    email = f"{uuid.uuid4().hex}@example.com"
    user = make_user()
    for _ in range(3):
        assert _credits(user, email)["welcome"]["remaining"] == 100
    assert len(_get(user, email, "/billing/credits/history")["items"]) == 1


def test_welcome_credits_expire(make_user, admin_engine):
    email = f"{uuid.uuid4().hex}@example.com"
    user = make_user()
    _credits(user, email)
    with admin_engine.begin() as connection:
        connection.execute(text("UPDATE credit_lots SET expires_at = now() - interval '1 minute' WHERE user_id = :u"), {"u": user.id})
    credits = _credits(user, email)
    assert credits["welcome"] is None and credits["balance"] == 20


def test_an_account_that_already_has_a_plan_keeps_it(make_user):
    user = make_user(plan="ultimate")
    assert _get(user, f"{uuid.uuid4().hex}@example.com", "/billing/entitlements")["plan"]["id"] == "ultimate"


def test_deleting_the_account_does_not_buy_a_second_gift(make_user, admin_engine, account_deletion):
    email = f"{uuid.uuid4().hex}@example.com"
    first = make_user()
    assert _credits(first, email)["welcome"]["remaining"] == 100
    response = first.client.request("DELETE", "/api/v1/auth/account", headers=_headers(first, email), json={"confirmation": "DELETE"})
    assert response.status_code == 204, response.text

    again = make_user()
    assert _credits(again, email.upper())["welcome"] is None
    assert scalar(admin_engine, "SELECT count(*) FROM credit_lots WHERE user_id = :id", id=again.id) == 0
    assert _credits(make_user(), f"{uuid.uuid4().hex}@example.com")["welcome"]["remaining"] == 100
