"""Credits on the real database: one balance for every AI action, plan credits spent before
extra credits, packs bought through Whop and taken back on a refund."""

import asyncio
import json
import time
import uuid
from urllib.parse import quote
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import text

from app.config.settings import settings
from app.db.session import get_system_session
from app.services.billing import credits, metering
from app.services.billing.errors import NotEnoughCreditsError
from app.services.billing.quotas import quotas_for
from app.services.payments.whop.provider import WhopProvider
from app.services.payments.whop.webhook import sign
from tests.integration.conftest import scalar

SECRET = "ws_credits_test_secret"
PACK_VARIANTS = {"credits_300": "plan_pack300", "credits_1000": "plan_pack1000", "credits_2500": "plan_pack2500"}


class Whop:
    def __init__(self):
        self.checkouts: list[dict] = []

    async def request(self, provider, method, path, **kwargs):
        if path == "/checkout_configurations":
            self.checkouts.append(kwargs["json"])
            return {"purchase_url": "https://sandbox.whop.com/checkout/ch_pack"}
        raise AssertionError(f"unexpected Whop call {method} {path}")


@pytest.fixture(autouse=True)
def whop(monkeypatch, admin_engine):
    fake = Whop()
    monkeypatch.setattr(settings, "whop_webhook_secret", SECRET)
    monkeypatch.setattr(settings, "whop_api_key", "test-key")
    monkeypatch.setattr(settings, "whop_account_id", "biz_test")
    monkeypatch.setattr(settings, "whop_plan_variants", {"starter": "plan_starter", "pro": "plan_pro", "ultimate": "plan_ultimate"})
    monkeypatch.setattr(settings, "whop_credit_packs", PACK_VARIANTS)
    monkeypatch.setattr(settings, "payments_provider", "whop")
    monkeypatch.setattr(settings, "payments_provider_usd", "whop")
    monkeypatch.setattr(settings, "resend_api_key", None)
    monkeypatch.setattr(settings, "web_app_base_url", "https://noetixhub.com")

    async def request(self, method, path, **kwargs):
        return await fake.request(self, method, path, **kwargs)

    monkeypatch.setattr(WhopProvider, "_request", request)
    yield fake
    with admin_engine.begin() as connection:
        connection.execute(text("DELETE FROM provider_events"))


def deliver(client, event_type, data, expect="applied"):
    body = json.dumps({"type": event_type, "data": data}).encode()
    event_id, stamp = f"msg_{uuid.uuid4().hex}", str(int(time.time()))
    headers = {"webhook-id": event_id, "webhook-timestamp": stamp, "webhook-signature": "v1," + sign(SECRET.encode(), event_id, stamp, body)}
    response = client.post("/api/v1/billing/webhooks/whop", content=body, headers=headers)
    assert response.status_code == 200, response.text
    assert response.json()["status"] == expect, response.json()
    return response


def payment(user, pack="credits_300", pid=None, **extra):
    return {
        "id": pid or f"pay_{uuid.uuid4().hex[:14]}", "status": "paid", "substatus": "succeeded",
        "plan": {"id": PACK_VARIANTS.get(pack, pack)}, "membership": {"id": f"mem_{uuid.uuid4().hex[:10]}"},
        "metadata": {"noetix_user_id": str(user.id), "noetix_pack_id": pack}, **extra,
    }


def balance(user) -> dict:
    return user.get("/billing/entitlements").json()["credits"]


def add_lot(admin_engine, user_id, amount, *, kind="purchase", expires=None):
    with admin_engine.begin() as connection:
        connection.execute(text(
            "INSERT INTO credit_lots (id, user_id, kind, credits, remaining, expires_at, source) "
            "VALUES (gen_random_uuid(), :u, :k, :n, :n, :e, :s)"
        ), {"u": user_id, "k": kind, "n": amount, "e": expires, "s": f"test:{uuid.uuid4().hex}"})


async def spend(user_id, amount, route="chat"):
    async with get_system_session(user_id) as session:
        return await credits.spend(await quotas_for(session, user_id), amount, route=route, model_id=None)


async def refund(user_id, spent):
    async with get_system_session(user_id) as session:
        await credits.refund(await quotas_for(session, user_id), spent)


# ---- the balance ----

@pytest.mark.asyncio
async def test_plan_credits_go_first_then_the_lot_that_expires_soonest(make_user, admin_engine):
    user = make_user()  # Free: 20 a month
    soon = datetime.now(timezone.utc) + timedelta(days=3)
    add_lot(admin_engine, user.id, 50)
    add_lot(admin_engine, user.id, 10, kind="welcome", expires=soon)
    assert balance(user)["balance"] == 80

    spent = await spend(user.id, 25)
    assert spent.plan == 20 and sorted(spent.lots.values()) == [5]
    body = balance(user)
    assert body["plan"]["remaining"] == 0 and body["welcome"]["remaining"] == 5 and body["balance"] == 55

    spent2 = await spend(user.id, 10)
    assert sum(spent2.lots.values()) == 10 and len(spent2.lots) == 2  # 5 welcome then 5 bought
    assert balance(user)["balance"] == 45 and balance(user)["welcome"] is None


@pytest.mark.asyncio
async def test_a_refund_puts_every_credit_back_where_it_came_from(make_user, admin_engine):
    user = make_user()
    add_lot(admin_engine, user.id, 30)
    spent = await spend(user.id, 35)
    assert balance(user)["balance"] == 15
    await refund(user.id, spent)
    body = balance(user)
    assert body["balance"] == 50 and body["plan"]["used"] == 0 and body["extra"] == 30
    # A refunded action leaves no line in the history.
    assert user.get("/billing/credits/history").json()["items"] == []


@pytest.mark.asyncio
async def test_not_enough_credits_takes_nothing_and_says_what_is_missing(make_user, admin_engine):
    user = make_user()
    add_lot(admin_engine, user.id, 5)
    await spend(user.id, 20)
    with pytest.raises(NotEnoughCreditsError) as refused:
        await spend(user.id, 6)
    body = refused.value.payload()["error"]
    assert (body["code"], body["amount"], body["balance"], body["required_plan"]) == ("not_enough_credits", 6, 5, "starter")
    assert refused.value.status_code == 402
    assert balance(user)["balance"] == 5


@pytest.mark.asyncio
async def test_an_expired_lot_cannot_be_spent(make_user, admin_engine):
    user = make_user()
    add_lot(admin_engine, user.id, 100, kind="welcome", expires=datetime.now(timezone.utc) - timedelta(minutes=1))
    assert balance(user)["balance"] == 20
    with pytest.raises(NotEnoughCreditsError):
        await spend(user.id, 21)


@pytest.mark.asyncio
async def test_simultaneous_actions_cannot_spend_the_same_credit_twice(make_user, admin_engine):
    user = make_user()
    add_lot(admin_engine, user.id, 10)  # 30 in all
    results = await asyncio.gather(*[spend(user.id, 3) for _ in range(15)], return_exceptions=True)
    assert sum(not isinstance(r, Exception) for r in results) == 10, results
    assert all(isinstance(r, NotEnoughCreditsError) for r in results if isinstance(r, Exception))
    assert balance(user)["balance"] == 0
    assert scalar(admin_engine, "select min(remaining) from credit_lots where user_id=:u", u=user.id) == 0


def test_each_plan_has_its_monthly_credits(make_user):
    for plan, monthly in {"free": 20, "starter": 500, "pro": 1500, "ultimate": 3000}.items():
        user = make_user(plan=None if plan == "free" else plan)
        body = balance(user)
        assert body["plan"]["limit"] == monthly and body["balance"] == monthly and body["plan"]["resets_at"]
        assert body["actions"] == {"summary": 1, "chat": 1, "note_draft": 1, "quiz": 2, "flashcards": 2, "slides": 3, "whiteboard": 50, "ocr_page": 1}
        assert [p["id"] for p in body["packs"]] == ["credits_300", "credits_1000", "credits_2500"]


# ---- an AI action ----

@pytest.mark.asyncio
async def test_an_ai_action_costs_its_price_times_the_model_and_comes_back_if_nothing_is_made(make_user, admin_engine):
    user = make_user(plan="pro")
    llm = await metering.authorize_ai_call(user.id, "quiz", requested_model="claude-sonnet-5.5")
    assert llm.credits_charged == 2 * 40
    assert balance(user)["balance"] == 1500 - 80
    history = user.get("/billing/credits/history").json()["items"]
    assert (history[0]["kind"], history[0]["amount"], history[0]["route"]) == ("spend", -80, "quiz")
    assert history[0]["model"] == "Claude Sonnet 5.5"
    await llm.charge_for_input(70_000)  # a long source: three blocks of input
    assert balance(user)["balance"] == 1500 - 240
    assert user.get("/billing/credits/history").json()["items"][0]["amount"] == -240
    await llm.release()
    assert balance(user)["balance"] == 1500


@pytest.mark.asyncio
async def test_a_dear_model_is_refused_when_the_balance_cannot_cover_it(make_user):
    user = make_user(plan="ultimate")
    llm = await metering.authorize_ai_call(user.id, "slide_deck", requested_model="claude-opus-5.5")
    assert llm.credits_charged == 225
    with pytest.raises(NotEnoughCreditsError):
        for _ in range(20):
            await metering.authorize_ai_call(user.id, "slide_deck", requested_model="claude-opus-5.5")
    assert balance(user)["balance"] < 225


# ---- buying a pack ----

def test_checkout_for_a_pack_sends_whop_the_pack_and_the_user(make_user, whop):
    user = make_user()
    response = user.post("/billing/credits/checkout", json={"pack_id": "credits_1000"})
    assert response.status_code == 200, response.text
    assert response.json() == {"provider": "whop", "checkout_url": "https://sandbox.whop.com/checkout/ch_pack", "pack_id": "credits_1000"}
    sent = whop.checkouts[-1]
    assert sent["variant_id"] == "plan_pack1000"
    assert sent["metadata"]["noetix_user_id"] == str(user.id) and sent["metadata"]["noetix_pack_id"] == "credits_1000"
    assert "checkout=credits" in sent["redirect_url"]
    assert user.post("/billing/credits/checkout", json={"pack_id": "credits_9"}).status_code == 404


def test_a_paid_pack_adds_its_credits_once_and_they_never_expire(make_user, client):
    user = make_user()
    data = payment(user, "credits_1000")
    deliver(client, "payment.succeeded", data)
    body = balance(user)
    assert body["extra"] == 1000 and body["balance"] == 1020 and body["welcome"] is None
    deliver(client, "payment.succeeded", data, expect="ignored")  # Whop retried it
    assert balance(user)["extra"] == 1000
    item = user.get("/billing/credits/history").json()["items"][0]
    assert (item["kind"], item["amount"]) == ("purchase", 1000)


def test_buying_a_pack_never_changes_the_plan(make_user, client):
    user = make_user(plan="pro")
    deliver(client, "payment.succeeded", payment(user, "credits_300"))
    # Whop opens a membership for a one-time purchase too: it must not touch the subscription.
    deliver(client, "membership.activated", {
        "id": f"mem_{uuid.uuid4().hex[:10]}", "status": "active", "variant_id": "plan_pack300",
        "metadata": {"noetix_user_id": str(user.id)}, "cancel_at_period_end": False,
    }, expect="ignored")
    deliver(client, "membership.deactivated", {
        "id": f"mem_{uuid.uuid4().hex[:10]}", "status": "expired", "variant_id": "plan_pack300",
        "metadata": {"noetix_user_id": str(user.id)},
    }, expect="ignored")
    assert user.get("/billing/me").json()["plan"]["id"] == "pro"
    assert balance(user)["balance"] == 1800


@pytest.mark.asyncio
async def test_a_refunded_pack_takes_back_what_is_left_of_it(make_user, client):
    user = make_user()
    data = payment(user, "credits_300")
    deliver(client, "payment.succeeded", data)
    await spend(user.id, 120)  # 20 from the plan, 100 from the pack
    deliver(client, "refund.created", {"id": "rfnd_1", "status": "pending", "payment": {"id": data["id"]}})
    assert balance(user)["balance"] == 0
    deliver(client, "refund.updated", {"id": "rfnd_1", "status": "succeeded", "payment": {"id": data["id"]}})
    assert balance(user)["balance"] == 0
    kinds = [i["kind"] for i in user.get("/billing/credits/history").json()["items"]]
    assert kinds[0] == "refund" and kinds.count("refund") == 1


def test_payments_that_are_not_ours_are_ignored(make_user, client):
    user = make_user()
    deliver(client, "payment.succeeded", payment(user, "plan_somebody_else"), expect="ignored")
    no_user = payment(user, "credits_300")
    no_user["metadata"] = {}
    deliver(client, "payment.succeeded", no_user, expect="ignored")
    stranger = payment(user, "credits_300")
    stranger["metadata"] = {"noetix_user_id": str(uuid.uuid4())}
    deliver(client, "payment.succeeded", stranger, expect="ignored")
    deliver(client, "refund.created", {"id": "rfnd_x", "status": "succeeded", "payment": {"id": "pay_never"}}, expect="ignored")
    assert balance(user)["balance"] == 20


def test_the_history_pages_backwards(make_user, admin_engine):
    user = make_user()
    with admin_engine.begin() as connection:
        for n in range(5):
            connection.execute(text(
                "INSERT INTO credit_events (id, user_id, kind, amount, route, created_at) "
                "VALUES (gen_random_uuid(), :u, 'spend', -1, 'chat', now() - make_interval(mins => :n))"
            ), {"u": user.id, "n": n})
    first = user.get("/billing/credits/history?limit=3").json()
    assert len(first["items"]) == 3 and first["has_more"] is True
    rest = user.get(f"/billing/credits/history?limit=3&before={quote(first['items'][-1]['created_at'])}").json()
    assert len(rest["items"]) == 2 and rest["has_more"] is False


def test_nobody_can_read_or_write_another_users_credits(make_user, admin_engine):
    owner, other = make_user(), make_user()
    add_lot(admin_engine, owner.id, 40)
    assert balance(other)["extra"] == 0
    assert other.get("/billing/credits/history").json()["items"] == []
