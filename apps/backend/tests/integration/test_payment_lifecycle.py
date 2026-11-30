"""Paying, renewing, upgrading, cancelling and failing, end to end on the real database.

Webhooks are signed and posted to the real endpoint. The Whop membership object copies the field
names of a real Whop sandbox membership (checked 2026-11-29: variant_id, user_id,
current_period_start/end, cancel_at_period_end, metadata.noetix_user_id). Only calls from our
API to the providers are faked.
"""

import asyncio
import json
import time
import uuid
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from sqlalchemy import text

from app.config.settings import settings
from app.services.payments.base import PaymentError
from app.services.payments.paymob.webhook import compute_hmac
from app.services.payments.whop.provider import WhopProvider
from app.services.payments.whop.webhook import sign
from tests.integration.conftest import scalar

SECRET = "ws_integration_test_secret"
PAYMOB_SECRET = "paymob-integration-hmac-secret"
VARIANTS = {"starter": "plan_starter", "pro": "plan_pro", "ultimate": "plan_ultimate", "max": "plan_max_retired"}
NOW = datetime.now(timezone.utc).replace(microsecond=0)


class Whop:
    """What our API asks Whop to do."""

    def __init__(self):
        self.cancelled: list[str] = []
        self.checkouts: list[dict] = []
        self.cancel_fails = False
        self.cancel_requests: list[dict] = []

    async def request(self, provider, method, path, *, missing_ok=False, **kwargs):
        if path.endswith("/cancel"):
            if self.cancel_fails:
                raise PaymentError("payment_provider_unreachable", "down", 502)
            self.cancelled.append(path.split("/")[2])
            self.cancel_requests.append(kwargs["json"])
            return {"status": "active", "cancel_at_period_end": True} if kwargs["json"].get("cancel_at_period_end") else {}
        if method == "GET" and path.startswith("/memberships/") and self.cancel_fails:
            return {"status": "active", "cancel_at_period_end": False}  # still set to renew
        if path == "/checkout_configurations":
            self.checkouts.append(kwargs["json"])
            return {"purchase_url": "https://sandbox.whop.com/checkout/ch_test"}
        raise AssertionError(f"unexpected Whop call {method} {path}")


@pytest.fixture(autouse=True)
def whop(monkeypatch, admin_engine):
    fake = Whop()
    monkeypatch.setattr(settings, "whop_webhook_secret", SECRET)
    monkeypatch.setattr(settings, "whop_api_key", "test-key")
    monkeypatch.setattr(settings, "whop_account_id", "biz_test")
    monkeypatch.setattr(settings, "whop_plan_variants", VARIANTS)
    monkeypatch.setattr(settings, "paymob_hmac_secret", PAYMOB_SECRET)
    monkeypatch.setattr(settings, "payments_provider", "whop")
    monkeypatch.setattr(settings, "payments_provider_usd", "whop")
    monkeypatch.setattr(settings, "payments_provider_egp", "whop")
    monkeypatch.setattr(settings, "resend_api_key", None)
    monkeypatch.setattr(settings, "web_app_base_url", "https://noetixhub.com")

    async def request(self, method, path, **kwargs):
        return await fake.request(self, method, path, **kwargs)

    monkeypatch.setattr(WhopProvider, "_request", request)
    yield fake
    with admin_engine.begin() as connection:
        connection.execute(text("DELETE FROM provider_events"))


def membership(user, plan="pro", mid=None, status="active", start=None, days=30, cancel=False, metadata=True, **extra):
    start = start or NOW - timedelta(minutes=5)
    return {
        "id": mid or f"mem_{user.id.hex[:12]}", "status": status, "user_id": f"user_{user.id.hex[:10]}",
        "variant_id": VARIANTS.get(plan, plan), "product_id": "prod_test",
        "cancel_at_period_end": cancel, "manage_url": None,
        "current_period_start": start.isoformat().replace("+00:00", "Z"),
        "current_period_end": (start + timedelta(days=days)).isoformat().replace("+00:00", "Z"),
        "metadata": {"noetix_user_id": str(user.id), "noetix_plan_id": plan} if metadata else {},
        **extra,
    }


def signed(event_type, data, *, event_id=None, secret=SECRET, sent_at=None):
    body = json.dumps({"type": event_type, "data": data}).encode()
    event_id = event_id or f"msg_{uuid.uuid4().hex}"
    stamp = str(int(sent_at or time.time()))
    return body, {"webhook-id": event_id, "webhook-timestamp": stamp,
                  "webhook-signature": "v1," + sign(secret.encode(), event_id, stamp, body)}


def deliver(client, event_type, data, expect="applied", **options):
    body, headers = signed(event_type, data, **options)
    response = client.post("/api/v1/billing/webhooks/whop", content=body, headers=headers)
    assert response.status_code == 200, response.text
    assert response.json()["status"] == expect, (response.json(), event_type)
    return response


def plan_of(user) -> str:
    return user.get("/billing/me").json()["plan"]["id"]


def row(admin_engine, user):
    with admin_engine.connect() as connection:
        found = connection.execute(text("select plan_id, status, cancel_at_period_end, provider, provider_subscription_id, current_period_start, current_period_end from subscriptions where user_id=:u"), {"u": user.id}).mappings().first()
    return dict(found) if found else None


def quota(user, key):
    return next(r for r in user.get("/billing/entitlements").json()["quotas"] if r["key"] == key)


# ---- checkout ----

@pytest.mark.parametrize("plan", ["starter", "pro", "ultimate"])
def test_checkout_sends_whop_the_right_plan_and_a_server_set_user_id(make_user, whop, plan):
    user = make_user()
    response = user.post("/billing/checkout", json={"plan_id": plan, "currency": "USD", "metadata": {"noetix_user_id": "attacker"}})
    assert response.status_code == 200, response.text
    sent = whop.checkouts[-1]
    assert sent["variant_id"] == VARIANTS[plan]
    assert sent["metadata"] == {"noetix_user_id": str(user.id), "noetix_plan_id": plan}
    assert "/account/billing?checkout=success&plan=" + plan in sent["redirect_url"]
    assert sent["redirect_url"].startswith("https://")
    assert plan_of(user) == "free"  # opening a checkout grants nothing


@pytest.mark.parametrize(("plan", "status", "code"), [("free", 400, "plan_not_purchasable"), ("nope", 404, "unknown_plan"), ("max", 404, "unknown_plan")])
def test_checkout_refuses_what_cannot_be_bought(make_user, whop, plan, status, code):
    response = make_user().post("/billing/checkout", json={"plan_id": plan})
    assert (response.status_code, response.json()["error"]["code"]) == (status, code), response.text
    assert whop.checkouts == []


def test_a_local_http_website_is_not_sent_to_whop_as_a_redirect(make_user, whop, monkeypatch):
    """The real sandbox answers 400 "must be a valid URL, starting with https://"."""
    monkeypatch.setattr(settings, "web_app_base_url", "http://localhost:5173")
    assert make_user().post("/billing/checkout", json={"plan_id": "pro"}).status_code == 200
    assert "redirect_url" not in whop.checkouts[-1]


def test_checkout_needs_a_signed_in_user(client):
    assert client.post("/api/v1/billing/checkout", json={"plan_id": "pro"}).status_code == 401


def test_checkout_upgrade_renew_and_downgrade_rules(make_user, client, whop):
    user = make_user()
    deliver(client, "membership.activated", membership(user, "pro"))
    assert user.post("/billing/checkout", json={"plan_id": "ultimate"}).status_code == 200
    renew = user.post("/billing/checkout", json={"plan_id": "pro"})
    assert renew.status_code == 200 and "since=" in whop.checkouts[-1]["redirect_url"]
    refused = user.post("/billing/checkout", json={"plan_id": "starter"})
    assert (refused.status_code, refused.json()["error"]["code"]) == (409, "downgrade_via_subscription")
    deliver(client, "membership.updated", membership(user, "pro", cancel=True))
    assert user.post("/billing/checkout", json={"plan_id": "starter"}).status_code == 200  # an ending plan may be replaced


# ---- signatures ----

@pytest.mark.parametrize("attack", ["wrong secret", "tampered body", "old timestamp", "future timestamp", "no headers"])
def test_forged_webhooks_are_refused_and_change_nothing(make_user, client, admin_engine, attack):
    user = make_user()
    options = {"wrong secret": {"secret": "ws_someone_else"}, "old timestamp": {"sent_at": time.time() - 3600},
               "future timestamp": {"sent_at": time.time() + 3600}}.get(attack, {})
    body, headers = signed("membership.activated", membership(user, "ultimate"), **options)
    if attack == "tampered body":
        body = body.replace(b"plan_ultimate", b"plan_pro")
    if attack == "no headers":
        headers = {}
    response = client.post("/api/v1/billing/webhooks/whop", content=body, headers=headers)
    assert response.status_code == 401, response.text
    assert plan_of(user) == "free" and row(admin_engine, user) is None
    assert scalar(admin_engine, "select count(*) from provider_events") == 0


# ---- activation, retries, renewal ----

@pytest.mark.parametrize("plan", ["starter", "pro", "ultimate"])
def test_a_paid_membership_unlocks_the_plan(make_user, client, plan):
    user = make_user()
    for _ in range(5):
        user.post("/exports/obsidian")
    deliver(client, "membership.activated", membership(user, plan))
    me = user.get("/billing/me").json()
    assert me["plan"]["id"] == plan and me["subscription"]["provider"] == "whop"
    assert quota(user, "chat_messages")["limit"] == {"starter": 200, "pro": 500, "ultimate": 4000}[plan]
    assert quota(user, "exports")["used"] == 0  # a new billing period starts the counters again


def test_the_same_delivery_twice_is_applied_once(make_user, client, admin_engine):
    user = make_user()
    data = membership(user)
    deliver(client, "membership.activated", data, event_id="msg_same")
    before = row(admin_engine, user)
    deliver(client, "membership.activated", data, event_id="msg_same", expect="duplicate")
    assert row(admin_engine, user) == before
    assert scalar(admin_engine, "select count(*) from provider_events where id='msg_same'") == 1


@pytest.mark.asyncio
async def test_simultaneous_retries_of_one_delivery_apply_once(make_user, admin_engine):
    from app.main import app

    user = make_user()
    body, headers = signed("membership.activated", membership(user), event_id="msg_parallel")
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://testserver") as parallel:
        replies = await asyncio.gather(*[parallel.post("/api/v1/billing/webhooks/whop", content=body, headers=headers) for _ in range(6)])
    statuses = sorted(r.json().get("status", r.status_code) for r in replies)
    assert statuses == ["applied"] + ["duplicate"] * 5, statuses
    assert scalar(admin_engine, "select count(*) from subscriptions where user_id=:u", u=user.id) == 1


def test_renewal_moves_the_period_and_refills_every_allowance(make_user, client, admin_engine):
    user = make_user()
    first = NOW - timedelta(days=29)
    deliver(client, "membership.activated", membership(user, start=first))
    for _ in range(7):
        user.post("/exports/obsidian")
    user.post("/exports/obsidian")
    deliver(client, "membership.updated", membership(user, start=NOW - timedelta(seconds=30)))
    assert row(admin_engine, user)["current_period_start"] > first + timedelta(days=28)
    for key in ("chat_messages", "basic_summaries", "premium_credits", "exports"):
        assert quota(user, key)["used"] == 0, key


def test_an_older_renewal_arriving_late_is_ignored(make_user, client, admin_engine):
    user = make_user()
    deliver(client, "membership.activated", membership(user, "ultimate"))
    before = row(admin_engine, user)
    deliver(client, "membership.updated", membership(user, "pro", start=NOW - timedelta(days=31)), expect="ignored")
    assert row(admin_engine, user) == before


# ---- cancel, expire, fail ----

def test_cancelling_keeps_access_until_the_period_ends(make_user, client, admin_engine):
    user = make_user()
    deliver(client, "membership.activated", membership(user))
    deliver(client, "membership.updated", membership(user, cancel=True))
    assert plan_of(user) == "pro"
    assert row(admin_engine, user)["cancel_at_period_end"] is True
    with admin_engine.begin() as connection:  # the period passes with no further webhook
        connection.execute(text("update subscriptions set current_period_start = now() - interval '31 days', current_period_end = now() - interval '1 second' where user_id=:u"), {"u": user.id})
    assert plan_of(user) == "free"
    assert quota(user, "chat_messages")["limit"] == 5


@pytest.mark.parametrize("status", ["expired", "completed"])
def test_an_ended_membership_removes_access_at_once(make_user, client, status):
    user = make_user()
    deliver(client, "membership.activated", membership(user))
    deliver(client, "membership.updated", membership(user, status=status))
    assert plan_of(user) == "free"


def test_a_failed_renewal_payment_keeps_access_only_until_the_paid_period_ends(make_user, client, admin_engine):
    user = make_user()
    deliver(client, "membership.activated", membership(user))
    deliver(client, "payment.failed", {"id": "pay_1", "membership_id": f"mem_{user.id.hex[:12]}"})
    assert (row(admin_engine, user)["status"], plan_of(user)) == ("past_due", "pro")
    with admin_engine.begin() as connection:
        connection.execute(text("update subscriptions set current_period_start = now() - interval '31 days', current_period_end = now() - interval '1 second' where user_id=:u"), {"u": user.id})
    assert plan_of(user) == "free"


@pytest.mark.parametrize("late_event", ["payment.failed", "past_due update", "cancelled update", "old activation"])
def test_a_late_event_cannot_bring_back_an_ended_membership(make_user, client, admin_engine, late_event):
    """Delivery order is not guaranteed: once a membership expired (a refund ends it mid-period),
    an older failure or cancellation arriving afterwards must not restore the paid plan."""
    user = make_user()
    deliver(client, "membership.activated", membership(user))
    deliver(client, "membership.updated", membership(user, status="expired"))
    assert plan_of(user) == "free"
    if late_event == "payment.failed":
        body, headers = signed("payment.failed", {"id": "pay_late", "membership_id": f"mem_{user.id.hex[:12]}"})
    elif late_event == "old activation":
        body, headers = signed("membership.activated", membership(user))
    else:
        data = membership(user, status="past_due") if late_event == "past_due update" else membership(user, cancel=True)
        body, headers = signed("membership.updated", data)
    assert client.post("/api/v1/billing/webhooks/whop", content=body, headers=headers).status_code == 200
    assert plan_of(user) == "free", row(admin_engine, user)
    assert row(admin_engine, user)["status"] == "expired"


def test_the_same_membership_recovering_with_a_new_period_restores_access(make_user, client):
    """Whop can bring a membership back once a retried payment succeeds: that starts a new period."""
    user = make_user()
    deliver(client, "membership.activated", membership(user, start=NOW - timedelta(days=31)))
    deliver(client, "membership.updated", membership(user, status="expired", start=NOW - timedelta(days=31)))
    deliver(client, "membership.updated", membership(user, start=NOW - timedelta(minutes=1)))
    assert plan_of(user) == "pro"


def test_paying_again_after_expiry_restores_access(make_user, client):
    user = make_user()
    deliver(client, "membership.activated", membership(user, mid="mem_old", start=NOW - timedelta(days=2)))
    deliver(client, "membership.updated", membership(user, mid="mem_old", status="expired", start=NOW - timedelta(days=2)))
    deliver(client, "membership.activated", membership(user, "starter", mid="mem_new"))
    assert plan_of(user) == "starter"


# ---- cancelling from the billing page ----

def test_a_subscriber_cancels_from_the_site_and_keeps_the_paid_period(make_user, client, admin_engine, whop):
    user = make_user()
    deliver(client, "membership.activated", membership(user))
    assert user.get("/billing/me").json()["can_cancel"] is True

    response = user.post("/billing/cancel", json={})

    assert response.status_code == 200, response.text
    mid = f"mem_{user.id.hex[:12]}"
    # Never the immediate form of Whop's cancel.
    assert (whop.cancelled, whop.cancel_requests) == ([mid], [{"cancel_at_period_end": True}])
    after = user.get("/billing/me").json()
    assert (after["plan"]["id"], after["status"], after["can_cancel"], after["auto_renew"]) == ("pro", "cancelled", False, False)
    # Asking again is not an error and does not call Whop again; its webhook then agrees.
    assert user.post("/billing/cancel", json={}).status_code == 200
    assert whop.cancelled == [mid]
    deliver(client, "membership.cancel_at_period_end_changed", membership(user, cancel=True))
    assert row(admin_engine, user)["status"] == "cancelled"


def test_a_cancellation_whop_does_not_accept_changes_nothing(make_user, client, admin_engine, whop):
    user = make_user()
    deliver(client, "membership.activated", membership(user))
    whop.cancel_fails = True

    assert user.post("/billing/cancel", json={}).status_code == 502
    stored = row(admin_engine, user)
    assert (stored["status"], stored["cancel_at_period_end"]) == ("active", False)


def test_there_is_nothing_to_cancel_on_the_free_plan_and_nobody_elses_to_cancel(make_user, client, whop):
    buyer, bystander = make_user(), make_user()
    deliver(client, "membership.activated", membership(buyer))

    response = bystander.post("/billing/cancel", json={})

    assert (response.status_code, response.json()["error"]["code"]) == (409, "nothing_to_cancel")
    assert whop.cancelled == [] and buyer.get("/billing/me").json()["can_cancel"] is True


# ---- upgrades and replaced memberships ----

def test_an_upgrade_cancels_the_old_membership_so_nobody_pays_twice(make_user, client, admin_engine, whop):
    user = make_user()
    deliver(client, "membership.activated", membership(user, "starter", mid="mem_old", start=NOW - timedelta(days=3)))
    user.post("/exports/obsidian")
    deliver(client, "membership.activated", membership(user, "ultimate", mid="mem_new"))
    assert whop.cancelled == ["mem_old"]
    assert (plan_of(user), row(admin_engine, user)["provider_subscription_id"]) == ("ultimate", "mem_new")
    # Whop now reports the old membership as ended: the new one must be untouched.
    deliver(client, "membership.updated", membership(user, "starter", mid="mem_old", status="expired", start=NOW - timedelta(days=3)), expect="ignored")
    deliver(client, "membership.updated", membership(user, "starter", mid="mem_old", start=NOW - timedelta(days=3)), expect="ignored")
    deliver(client, "payment.failed", {"id": "pay_x", "membership_id": "mem_old", "metadata": {"noetix_user_id": str(user.id)}}, expect="ignored")
    assert plan_of(user) == "ultimate"


def test_if_the_old_membership_cannot_be_cancelled_the_webhook_fails_and_a_retry_succeeds(make_user, client, admin_engine, whop):
    user = make_user()
    deliver(client, "membership.activated", membership(user, "starter", mid="mem_old", start=NOW - timedelta(days=3)))
    whop.cancel_fails = True
    body, headers = signed("membership.activated", membership(user, "pro", mid="mem_new"), event_id="msg_retry")
    first = client.post("/api/v1/billing/webhooks/whop", content=body, headers=headers)
    assert first.status_code == 500  # Whop will retry
    assert plan_of(user) == "starter"
    assert scalar(admin_engine, "select status from provider_events where id='msg_retry'") == "failed"
    whop.cancel_fails = False
    deliver(client, "membership.activated", membership(user, "pro", mid="mem_new"), event_id="msg_retry")
    assert (plan_of(user), whop.cancelled) == ("pro", ["mem_old"])


def test_a_retired_max_membership_renews_as_pro(make_user, client):
    user = make_user()
    deliver(client, "membership.updated", membership(user, "max"))
    assert plan_of(user) == "pro"


# ---- events that must never grant anything ----

@pytest.mark.parametrize("case", ["no user id", "unknown user", "unknown variant", "pending status", "no period", "unrelated event", "refund event"])
def test_unmatched_or_unusable_events_are_ignored_with_a_200(make_user, client, admin_engine, case):
    user = make_user()
    event_type, data = "membership.activated", membership(user)
    if case == "no user id":
        data = membership(user, metadata=False)
    elif case == "unknown user":
        data["metadata"]["noetix_user_id"] = str(uuid.uuid4())
    elif case == "unknown variant":
        data["variant_id"] = "plan_something_else"
    elif case == "pending status":
        data["status"] = "drafted"
    elif case == "no period":
        data["current_period_end"] = None
    elif case == "unrelated event":
        event_type = "payment.succeeded"
    elif case == "refund event":
        event_type = "refund.created"
    deliver(client, event_type, data, expect="ignored")
    assert plan_of(user) == "free" and row(admin_engine, user) is None
    assert scalar(admin_engine, "select count(*) from provider_events where status='ignored' and error is not null") == 1


def test_one_users_payment_never_touches_another_account(make_user, client):
    buyer, bystander = make_user(), make_user()
    deliver(client, "membership.activated", membership(buyer, "ultimate"))
    assert (plan_of(buyer), plan_of(bystander)) == ("ultimate", "free")


# ---- Paymob (Egypt) ----

def paymob(user, tx=1001, plan="pro", success=True, refunded=False, amount=88900, expected=88900, pending=False, currency="EGP"):
    obj = {"id": tx, "amount_cents": amount, "created_at": NOW.isoformat(), "currency": currency, "error_occured": False,
           "has_parent_transaction": False, "integration_id": 1, "is_3d_secure": True, "is_auth": False, "is_capture": False,
           "is_refunded": refunded, "is_standalone_payment": True, "is_voided": False, "order": {"id": 9}, "owner": 55,
           "pending": pending, "source_data": {"pan": "2346", "sub_type": "MasterCard", "type": "card"}, "success": success,
           "payment_key_claims": {"extra": {"noetix_user_id": str(user.id), "noetix_plan_id": plan, "expected_amount_cents": expected}}}
    return obj


def paymob_post(client, obj, secret=PAYMOB_SECRET):
    return client.post(f"/api/v1/billing/webhooks/paymob?hmac={compute_hmac(obj, secret)}", json={"type": "TRANSACTION", "obj": obj})


def test_paymob_payment_gives_a_thirty_day_pass_and_a_refund_removes_it(make_user, client, admin_engine):
    user = make_user()
    paid = paymob_post(client, paymob(user))
    assert paid.json() == {"status": "applied"}, paid.text
    found = row(admin_engine, user)
    assert (plan_of(user), found["cancel_at_period_end"], (found["current_period_end"] - found["current_period_start"]).days) == ("pro", True, 30)
    assert paymob_post(client, paymob(user)).json() == {"status": "duplicate"}
    assert paymob_post(client, paymob(user, refunded=True)).json() == {"status": "applied"}
    assert plan_of(user) == "free"


@pytest.mark.parametrize("change", [{"success": False}, {"pending": True}, {"amount": 100}, {"currency": "USD"}])
def test_paymob_payments_that_did_not_really_pay_grant_nothing(make_user, client, change):
    user = make_user()
    assert paymob_post(client, paymob(user, **change)).json() == {"status": "ignored"}
    assert plan_of(user) == "free"


def test_paymob_forged_signature_is_refused(make_user, client):
    user = make_user()
    assert paymob_post(client, paymob(user), secret="guess").status_code == 401
    assert plan_of(user) == "free"
