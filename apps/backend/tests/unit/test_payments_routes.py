from decimal import Decimal
import asyncio
import base64
import json
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app.auth.security import AuthenticatedUser, get_current_user
from app.config.settings import settings
from app.db.models import Subscription
from app.main import app
from tests.billing_factories import catalog as make_catalog, plan
from app.services.billing.subscriptions import EventType, SubscriptionEvent
from app.services.payments.base import PaymentError, ResolvedEvent
from app.services.payments.paymob.provider import PaymobProvider
from app.services.payments.paymob.webhook import compute_hmac
from app.services.payments.webhooks import stale_reason, superseded_subscription
from app.services.payments.whop.provider import WhopProvider
from app.services.payments.whop.webhook import sign

USER = AuthenticatedUser(
    id=uuid4(),
    claims={"email": "buyer@example.com", "user_metadata": {"full_name": "Sara Ali"}},
    access_token="t",
)
SECRET_RAW = b"a-32-byte-long-signing-key-12345"
SECRET = "ws_" + base64.b64encode(SECRET_RAW).decode()
VARIANTS = {"starter": "plan_starter", "pro": "plan_pro"}


CATALOG = make_catalog(
    plans={
        "free": plan("free", 0, price_usd=0),
        "starter": plan("starter", 1, price_usd=5),
        "pro": plan("pro", 2, price_usd=15),
        "nomap": plan("nomap", 3, price_usd=9),
    },
)


@pytest.fixture(autouse=True)
def _https_website(monkeypatch):
    # As in production. Without it these tests would depend on the developer's .env file, and
    # an http website has no redirect_url (Whop refuses one).
    monkeypatch.setattr(settings, "web_app_base_url", "https://noetixhub.com")


class FakeDb:
    def __init__(self, plan_id="free", status="active", cancel_at_period_end=False, provider=None):
        self.sub = None
        if plan_id != "free":
            now = datetime.now(timezone.utc)
            self.sub = Subscription(
                user_id=USER.id, plan_id=plan_id, status=status, cancel_at_period_end=cancel_at_period_end,
                current_period_start=now - timedelta(days=1), current_period_end=now + timedelta(days=29),
                provider=provider,
            )

    async def get(self, model_class, key, **_):
        return self.sub if model_class is Subscription else None


class Whop:
    """A WhopProvider wired to a fake Whop API that records what it was asked."""

    def __init__(self, reply=None, status=200, **config):
        self.requests: list[httpx.Request] = []
        self.reply = reply if reply is not None else {"id": "ch_1", "purchase_url": "https://whop.com/checkout/ch_1/"}
        self.status = status
        defaults = dict(api_key="key", account_id="biz_1", webhook_secret=SECRET, plan_variants=VARIANTS, api_base="https://api.test/v1")
        self.provider = WhopProvider(**{**defaults, **config}, transport=httpx.MockTransport(self.handle))

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        return httpx.Response(self.status, json=self.reply)


@pytest.fixture
def client(monkeypatch):
    @asynccontextmanager
    async def session(_user_id):
        yield FakeDb(**state)

    async def catalog(_session):
        return CATALOG

    state = {"plan_id": "free"}
    monkeypatch.setattr("app.routes.payments.get_user_session", session)
    monkeypatch.setattr("app.routes.payments.catalog_cache.get", catalog)
    app.dependency_overrides[get_current_user] = lambda: USER
    test_client = TestClient(app)
    test_client.state = state
    yield test_client
    app.dependency_overrides.clear()


def use(monkeypatch, whop):
    monkeypatch.setattr("app.routes.payments.get_provider", lambda *_: whop.provider)
    return whop


def test_checkout_asks_whop_for_a_server_side_configuration_that_names_the_buyer(client, monkeypatch):
    whop = use(monkeypatch, Whop())
    response = client.post("/api/v1/billing/checkout", json={"plan_id": "pro"})
    assert response.status_code == 200
    assert response.json() == {"provider": "whop", "checkout_url": "https://whop.com/checkout/ch_1/", "plan_id": "pro"}
    request = whop.requests[0]
    assert request.url.path == "/v1/checkout_configurations" and request.headers["authorization"] == "Bearer key"
    sent = json.loads(request.content)
    assert sent["variant_id"] == "plan_pro" and sent["account_id"] == "biz_1"
    assert sent["metadata"] == {"noetix_user_id": str(USER.id), "noetix_plan_id": "pro"}
    assert sent["redirect_url"].endswith("/account/billing?checkout=success&plan=pro")


def whop_answering(*replies):
    """A provider whose Whop gives these replies in turn."""
    queue = list(replies)
    requests: list[httpx.Request] = []

    def handle(request):
        requests.append(request)
        return queue.pop(0)

    provider = WhopProvider(api_key="key", api_base="https://api.test/v1", transport=httpx.MockTransport(handle))
    return provider, requests


def test_cancelling_renewal_asks_whop_to_keep_the_paid_period():
    provider, requests = whop_answering(httpx.Response(200, json={"status": "active", "cancel_at_period_end": True}))
    asyncio.run(provider.cancel_at_period_end("mem_1"))
    assert (requests[0].method, requests[0].url.path) == ("POST", "/v1/memberships/mem_1/cancel")
    assert json.loads(requests[0].content) == {"cancel_at_period_end": True}


def test_cancelling_renewal_is_not_reported_done_unless_whop_confirms_it():
    provider, _ = whop_answering(httpx.Response(200, json={"status": "active", "cancel_at_period_end": False}))
    with pytest.raises(PaymentError):
        asyncio.run(provider.cancel_at_period_end("mem_1"))


@pytest.mark.parametrize("state, accepted", [
    ({"status": "active", "cancel_at_period_end": True}, True),
    ({"status": "canceled"}, True),
    ({"status": "active", "cancel_at_period_end": False}, False),
])
def test_a_refused_cancel_counts_only_when_the_membership_will_not_renew(state, accepted):
    provider, _ = whop_answering(httpx.Response(409, json={}), httpx.Response(200, json=state))
    if accepted:
        asyncio.run(provider.cancel_at_period_end("mem_1"))
    else:
        with pytest.raises(PaymentError):
            asyncio.run(provider.cancel_at_period_end("mem_1"))


def test_checkout_needs_a_signed_in_user(monkeypatch):
    use(monkeypatch, Whop())
    app.dependency_overrides.clear()
    assert TestClient(app).post("/api/v1/billing/checkout", json={"plan_id": "pro"}).status_code in (401, 403)


@pytest.mark.parametrize(
    "plan_id, status, code",
    [("diamond", 404, "unknown_plan"), ("free", 400, "plan_not_purchasable"), ("nomap", 400, "plan_not_purchasable")],
)
def test_checkout_refuses_plans_that_do_not_exist_cost_nothing_or_are_not_on_sale(client, monkeypatch, plan_id, status, code):
    whop = use(monkeypatch, Whop())
    response = client.post("/api/v1/billing/checkout", json={"plan_id": plan_id})
    assert (response.status_code, response.json()["error"]["code"]) == (status, code)
    assert whop.requests == []


@pytest.mark.parametrize("current, wanted", [("pro", "pro"), ("starter", "starter"), ("starter", "pro")])
def test_a_subscriber_can_renew_early_or_upgrade_through_a_new_checkout(client, monkeypatch, current, wanted):
    # The old membership is cancelled by the webhook of the new one, so this never bills twice.
    whop = use(monkeypatch, Whop())
    client.state["plan_id"] = current
    response = client.post("/api/v1/billing/checkout", json={"plan_id": wanted})
    assert response.status_code == 200 and response.json()["plan_id"] == wanted
    assert json.loads(whop.requests[0].content)["variant_id"] == VARIANTS[wanted]


def test_a_purchase_from_a_paid_period_tells_the_billing_page_which_period_it_replaces(client, monkeypatch):
    """Renewing the same plan leaves the plan id unchanged, so the page waits for the period to move."""
    from urllib.parse import parse_qs, urlsplit

    whop = use(monkeypatch, Whop())
    client.state["plan_id"] = "pro"
    assert client.post("/api/v1/billing/checkout", json={"plan_id": "pro"}).status_code == 200
    query = parse_qs(urlsplit(json.loads(whop.requests[0].content)["redirect_url"]).query)
    assert query["checkout"] == ["success"] and query["plan"] == ["pro"]
    since = datetime.fromisoformat(query["since"][0])
    assert timedelta(hours=23) < datetime.now(timezone.utc) - since < timedelta(hours=25)  # FakeDb: started a day ago


def test_a_first_purchase_has_no_period_to_wait_past(client, monkeypatch):
    whop = use(monkeypatch, Whop())
    assert client.post("/api/v1/billing/checkout", json={"plan_id": "pro"}).status_code == 200
    assert "since=" not in json.loads(whop.requests[0].content)["redirect_url"]


def test_buying_from_the_trial_is_a_first_purchase_not_a_renewal(client, monkeypatch):
    whop = use(monkeypatch, Whop())
    client.state.update(plan_id="trial", cancel_at_period_end=True, provider="trial")
    assert client.post("/api/v1/billing/checkout", json={"plan_id": "pro"}).status_code == 200
    assert "since=" not in json.loads(whop.requests[0].content)["redirect_url"]


def test_a_renewing_subscriber_moves_to_a_cheaper_plan_through_their_subscription_not_a_checkout(client, monkeypatch):
    whop = use(monkeypatch, Whop())
    client.state["plan_id"] = "pro"
    response = client.post("/api/v1/billing/checkout", json={"plan_id": "starter"})
    assert (response.status_code, response.json()["error"]["code"]) == (409, "downgrade_via_subscription")
    assert whop.requests == []


@pytest.mark.parametrize("state", [{"status": "cancelled"}, {"cancel_at_period_end": True}])
def test_a_user_whose_plan_is_ending_can_buy_again(client, monkeypatch, state):
    whop = use(monkeypatch, Whop())
    client.state.update(plan_id="starter", **state)
    assert client.post("/api/v1/billing/checkout", json={"plan_id": "pro"}).status_code == 200
    assert len(whop.requests) == 1


def test_checkout_says_payments_are_unavailable_when_whop_is_not_configured(client, monkeypatch):
    use(monkeypatch, Whop(api_key=""))
    response = client.post("/api/v1/billing/checkout", json={"plan_id": "pro"})
    assert (response.status_code, response.json()["error"]["code"]) == (503, "payments_not_configured")
    use(monkeypatch, Whop(account_id=""))
    assert client.post("/api/v1/billing/checkout", json={"plan_id": "pro"}).status_code == 503


@pytest.mark.parametrize("status, reply", [(500, {}), (401, {"error": "nope"}), (200, {"id": "ch_1"}), (200, {"purchase_url": "http://insecure"})])
def test_checkout_reports_a_bad_gateway_when_whop_fails_or_sends_no_usable_link(client, monkeypatch, status, reply):
    use(monkeypatch, Whop(reply=reply, status=status))
    response = client.post("/api/v1/billing/checkout", json={"plan_id": "pro"})
    assert response.status_code == 502 and response.json()["error"]["retryable"] is True


def signed(body: dict, message_id="msg_1", timestamp=None, key=SECRET_RAW):
    raw = json.dumps(body).encode()
    stamp = str(timestamp or int(datetime.now(timezone.utc).timestamp()))
    headers = {"webhook-id": message_id, "webhook-timestamp": stamp, "webhook-signature": "v1," + sign(key, message_id, stamp, raw)}
    return raw, headers


EVENT = {"type": "membership.activated", "data": {"id": "mem_1"}}


def test_a_validly_signed_webhook_is_processed_once_and_acknowledged(client, monkeypatch):
    use(monkeypatch, Whop())
    seen = []

    async def process(provider, delivery, now):
        seen.append((provider.name, delivery.id, delivery.type))
        return "applied"

    monkeypatch.setattr("app.routes.payments.process_webhook", process)
    raw, headers = signed(EVENT)
    response = client.post("/api/v1/billing/webhooks/whop", content=raw, headers=headers)
    assert (response.status_code, response.json()) == (200, {"status": "applied"})
    assert seen == [("whop", "msg_1", "membership.activated")]


def test_a_webhook_with_a_wrong_signature_is_rejected_before_anything_is_processed(client, monkeypatch):
    use(monkeypatch, Whop())

    async def process(*_):
        raise AssertionError("must not run")

    monkeypatch.setattr("app.routes.payments.process_webhook", process)
    raw, headers = signed(EVENT, key=b"not-the-signing-key-at-all-00000")
    assert client.post("/api/v1/billing/webhooks/whop", content=raw, headers=headers).status_code == 401
    assert client.post("/api/v1/billing/webhooks/whop", content=raw).status_code == 401


def test_a_failure_while_applying_answers_500_so_whop_retries(client, monkeypatch):
    use(monkeypatch, Whop())

    async def process(*_):
        raise RuntimeError("database down")

    monkeypatch.setattr("app.routes.payments.process_webhook", process)
    raw, headers = signed(EVENT)
    response = client.post("/api/v1/billing/webhooks/whop", content=raw, headers=headers)
    assert response.status_code == 500 and response.json()["error"]["retryable"] is True


def test_a_duplicate_delivery_is_acknowledged_so_whop_stops_retrying(client, monkeypatch):
    use(monkeypatch, Whop())

    async def process(*_):
        return "duplicate"

    monkeypatch.setattr("app.routes.payments.process_webhook", process)
    raw, headers = signed(EVENT)
    assert client.post("/api/v1/billing/webhooks/whop", content=raw, headers=headers).json() == {"status": "duplicate"}


def test_the_webhook_route_answers_503_when_the_secret_is_missing_and_404_style_for_unknown_providers(client, monkeypatch):
    # "" rather than None: None falls back to settings, which a developer's .env may fill in.
    use(monkeypatch, Whop(webhook_secret=""))
    raw, headers = signed(EVENT)
    assert client.post("/api/v1/billing/webhooks/whop", content=raw, headers=headers).status_code == 503
    use(monkeypatch, Paymob(hmac_secret=""))
    assert client.post("/api/v1/billing/webhooks/paymob", content=raw).status_code == 503
    monkeypatch.undo()
    assert TestClient(app).post("/api/v1/billing/webhooks/nonesuch", content=raw, headers=headers).status_code == 503


def test_the_provider_registry_refuses_names_it_does_not_know():
    from app.services.payments.registry import get_provider

    with pytest.raises(PaymentError):
        get_provider("nonesuch")


@pytest.mark.asyncio
@pytest.mark.parametrize("status", [200, 404])
async def test_cancelling_a_membership_ends_it_now_and_treats_an_unknown_one_as_done(status):
    seen = []

    def handle(request):
        seen.append((request.method, request.url.path, request.content))
        return httpx.Response(status, json={"id": "mem_1"})

    provider = WhopProvider(api_key="k", transport=httpx.MockTransport(handle))
    await provider.cancel_subscription("mem_1")
    assert seen == [("POST", "/api/v1/memberships/mem_1/cancel", b"{}")]


@pytest.mark.asyncio
async def test_a_rejected_cancellation_is_an_error():
    from app.services.payments.base import PaymentError

    provider = WhopProvider(api_key="k", transport=httpx.MockTransport(lambda _r: httpx.Response(409, json={})))
    with pytest.raises(PaymentError):
        await provider.cancel_subscription("mem_1")


class Paymob:
    """A PaymobProvider wired to a fake Paymob Intention API."""

    def __init__(self, reply=None, status=201, **config):
        self.requests: list[httpx.Request] = []
        self.reply = reply if reply is not None else {"client_secret": "egy_csk_test_123"}
        self.status = status
        defaults = dict(
            secret_key="egy_sk_test_secret",
            public_key="egy_pk_test_public",
            hmac_secret="paymob-hmac-secret",
            integration_ids=[4851234, 4851235],
            api_base="https://accept.paymob.com",
            api_public_base_url="https://api.noetix.app",
        )
        self.provider = PaymobProvider(**{**defaults, **config}, transport=httpx.MockTransport(self.handle))

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        return httpx.Response(self.status, json=self.reply)


def test_egp_checkout_creates_paymob_intention_and_returns_unified_checkout_url(client, monkeypatch):
    paymob = use(monkeypatch, Paymob())

    async def fake_rate():
        return Decimal("50.0")

    monkeypatch.setattr("app.routes.payments.egp_per_usd", fake_rate)
    response = client.post("/api/v1/billing/checkout", json={"plan_id": "pro", "currency": "EGP"})
    assert response.status_code == 200
    body = response.json()
    assert body["provider"] == "paymob" and body["plan_id"] == "pro"
    assert body["checkout_url"] == "https://accept.paymob.com/unifiedcheckout/?publicKey=egy_pk_test_public&clientSecret=egy_csk_test_123"

    request = paymob.requests[0]
    assert request.url.path == "/v1/intention/"
    assert request.headers["authorization"] == "Token egy_sk_test_secret"
    sent = json.loads(request.content)
    # $15 * 50.0 = 750 -> rounded up to pound ending in 9 = 759 EGP -> 75900 piasters
    assert sent["amount"] == 75900 and sent["currency"] == "EGP"
    assert sent["payment_methods"] == [4851234, 4851235]
    assert sent["extras"] == {"noetix_user_id": str(USER.id), "noetix_plan_id": "pro", "expected_amount_cents": 75900}
    assert sent["billing_data"]["email"] == "buyer@example.com"
    assert sent["billing_data"]["first_name"] == "Sara" and sent["billing_data"]["last_name"] == "Ali"
    assert sent["notification_url"] == "https://api.noetix.app/api/v1/billing/webhooks/paymob"
    assert sent["redirection_url"].endswith("/account/billing?checkout=success&plan=pro")


def test_egp_checkout_returns_503_when_fx_rate_is_unavailable(client, monkeypatch):
    paymob = use(monkeypatch, Paymob())

    async def no_rate():
        return None

    monkeypatch.setattr("app.routes.payments.egp_per_usd", no_rate)
    response = client.post("/api/v1/billing/checkout", json={"plan_id": "pro", "currency": "EGP"})
    assert (response.status_code, response.json()["error"]["code"]) == (503, "fx_rate_unavailable")
    assert paymob.requests == []


def test_egp_checkout_returns_503_when_paymob_is_not_configured(client, monkeypatch):
    use(monkeypatch, Paymob(secret_key="", public_key="", integration_ids=[]))

    async def fake_rate():
        return Decimal("50.0")

    monkeypatch.setattr("app.routes.payments.egp_per_usd", fake_rate)
    response = client.post("/api/v1/billing/checkout", json={"plan_id": "pro", "currency": "EGP"})
    assert (response.status_code, response.json()["error"]["code"]) == (503, "payments_not_configured")


def test_paymob_pass_holder_can_switch_to_cheaper_plan_without_downgrade_conflict(client, monkeypatch):
    paymob = use(monkeypatch, Paymob())
    client.state.update(plan_id="pro", cancel_at_period_end=True)

    async def fake_rate():
        return Decimal("50.0")

    monkeypatch.setattr("app.routes.payments.egp_per_usd", fake_rate)
    response = client.post("/api/v1/billing/checkout", json={"plan_id": "starter", "currency": "EGP"})
    assert response.status_code == 200
    assert len(paymob.requests) == 1


def test_paymob_webhook_route_verifies_hmac_and_rejects_bad_signatures(client, monkeypatch):
    use(monkeypatch, Paymob())
    seen = []

    async def process(provider, delivery, now):
        seen.append((provider.name, delivery.id, delivery.type, delivery.object_id))
        return "applied"

    monkeypatch.setattr("app.routes.payments.process_webhook", process)
    payload = {
        "type": "TRANSACTION",
        "obj": {
            "id": 778899,
            "pending": False,
            "amount_cents": 75900,
            "success": True,
            "is_auth": False,
            "is_capture": False,
            "is_standalone_payment": True,
            "is_voided": False,
            "is_refunded": False,
            "is_3d_secure": True,
            "integration_id": 4851234,
            "has_parent_transaction": False,
            "created_at": "2026-12-01T10:00:00Z",
            "currency": "EGP",
            "error_occured": False,
            "owner": 1001,
            "order": {"id": 9900},
            "source_data": {"pan": "1234", "sub_type": "MasterCard", "type": "card"},
        },
    }
    hmac_sig = compute_hmac(payload["obj"], "paymob-hmac-secret")
    raw = json.dumps(payload).encode()

    ok = client.post(f"/api/v1/billing/webhooks/paymob?hmac={hmac_sig}", content=raw)
    assert (ok.status_code, ok.json()) == (200, {"status": "applied"})
    assert seen == [("paymob", "txn:778899:paid", "transaction.paid", "778899")]

    bad = client.post("/api/v1/billing/webhooks/paymob?hmac=deadbeef", content=raw)
    assert bad.status_code == 401


def test_cross_provider_superseding_cancels_whop_when_buying_paymob_and_protects_staleness():
    now = datetime(2026, 12, 10, tzinfo=timezone.utc)
    whop_sub = Subscription(
        user_id=USER.id,
        plan_id="starter",
        status="active",
        cancel_at_period_end=False,
        provider="whop",
        provider_subscription_id="mem_whop_1",
        current_period_start=now - timedelta(days=5),
        current_period_end=now + timedelta(days=25),
    )
    paymob_event = ResolvedEvent(
        SubscriptionEvent(
            EventType.CREATED,
            plan_id="pro",
            period_start=now,
            period_end=now + timedelta(days=30),
            provider="paymob",
            provider_subscription_id="txn_999",
            cancel_at_period_end=True,
        ),
        USER.id,
    )
    assert superseded_subscription(whop_sub, "paymob", paymob_event, now) == ("whop", "mem_whop_1")

    # Non-renewing Paymob pass does not need cancellation when replaced later.
    paymob_sub = Subscription(
        user_id=USER.id,
        plan_id="pro",
        status="active",
        cancel_at_period_end=True,
        provider="paymob",
        provider_subscription_id="txn_999",
        current_period_start=now,
        current_period_end=now + timedelta(days=30),
    )
    whop_event = ResolvedEvent(
        SubscriptionEvent(
            EventType.CREATED,
            plan_id="ultimate",
            period_start=now + timedelta(days=2),
            period_end=now + timedelta(days=32),
            provider="whop",
            provider_subscription_id="mem_whop_2",
        ),
        USER.id,
    )
    assert superseded_subscription(paymob_sub, "whop", whop_event, now + timedelta(days=2)) is None

    # A late expiry from old Whop membership cannot expire a newer Paymob pass.
    late_whop_expiry = ResolvedEvent(
        SubscriptionEvent(EventType.EXPIRED, provider="whop", provider_subscription_id="mem_whop_1"),
        USER.id,
    )
    assert stale_reason(paymob_sub, late_whop_expiry) is not None


def test_billing_me_exposes_auto_renew_false_for_paymob_pass_and_true_for_whop(monkeypatch):
    @asynccontextmanager
    async def session_ctx(_user_id):
        yield db

    class BillingFakeDb:
        def __init__(self, sub):
            self.sub = sub

        async def get(self, model_class, key, **_):
            return self.sub if model_class is Subscription else None

    async def fake_catalog(_session):
        return CATALOG

    async def fake_rate():
        return Decimal("50.0")

    now = datetime.now(timezone.utc)
    monkeypatch.setattr("app.routes.billing.get_user_session", session_ctx)
    monkeypatch.setattr("app.routes.billing.catalog_cache.get", fake_catalog)
    monkeypatch.setattr("app.routes.billing.egp_per_usd", fake_rate)
    app.dependency_overrides[get_current_user] = lambda: USER
    try:
        db = BillingFakeDb(
            Subscription(
                user_id=USER.id,
                plan_id="pro",
                status="active",
                cancel_at_period_end=True,
                provider="paymob",
                provider_subscription_id="txn_1",
                current_period_start=now - timedelta(days=1),
                current_period_end=now + timedelta(days=29),
            )
        )
        res_paymob = TestClient(app).get("/api/v1/billing/me")
        assert res_paymob.status_code == 200 and res_paymob.json()["auto_renew"] is False

        db = BillingFakeDb(
            Subscription(
                user_id=USER.id,
                plan_id="pro",
                status="active",
                cancel_at_period_end=False,
                provider="whop",
                provider_subscription_id="mem_1",
                current_period_start=now - timedelta(days=1),
                current_period_end=now + timedelta(days=29),
            )
        )
        res_whop = TestClient(app).get("/api/v1/billing/me")
        assert res_whop.status_code == 200 and res_whop.json()["auto_renew"] is True
    finally:
        app.dependency_overrides.clear()


def test_egp_checkout_routes_to_whop_without_fx_when_egp_provider_is_whop(client, monkeypatch):
    from app.config.settings import settings

    whop = use(monkeypatch, Whop())
    monkeypatch.setattr(settings, "payments_provider_egp", "whop")

    async def boom():
        raise AssertionError("FX rate should not be required when Whop handles EGP checkout")

    monkeypatch.setattr("app.routes.payments.egp_per_usd", boom)
    response = client.post("/api/v1/billing/checkout", json={"plan_id": "pro", "currency": "EGP"})
    assert response.status_code == 200 and response.json()["provider"] == "whop"
    assert len(whop.requests) == 1


def test_plans_endpoint_reports_egp_mode_from_settings(monkeypatch):
    from app.config.settings import settings

    @asynccontextmanager
    async def sys_session():
        yield object()

    async def fake_catalog(_session):
        return CATALOG

    async def fake_rate():
        return Decimal("50.0")

    monkeypatch.setattr("app.routes.billing.get_system_session", sys_session)
    monkeypatch.setattr("app.routes.billing.catalog_cache.get", fake_catalog)
    monkeypatch.setattr("app.routes.billing.egp_per_usd", fake_rate)

    monkeypatch.setattr(settings, "payments_provider_egp", "paymob")
    assert TestClient(app).get("/api/v1/plans").json()["egp_mode"] == "local_pass"

    monkeypatch.setattr(settings, "payments_provider_egp", "whop")
    assert TestClient(app).get("/api/v1/plans").json()["egp_mode"] == "card_subscription"
