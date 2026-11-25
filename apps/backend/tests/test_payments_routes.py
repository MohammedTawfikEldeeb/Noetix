import base64
import json
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app.auth.security import AuthenticatedUser, get_current_user
from app.db.models import Subscription
from app.main import app
from tests.billing_factories import catalog as make_catalog, plan
from app.services.payments.base import PaymentError
from app.services.payments.whop.provider import WhopProvider
from app.services.payments.whop.webhook import sign

USER = AuthenticatedUser(id=uuid4(), claims={}, access_token="t")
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


class FakeDb:
    def __init__(self, plan_id="free", status="active", cancel_at_period_end=False):
        self.sub = None
        if plan_id != "free":
            now = datetime.now(timezone.utc)
            self.sub = Subscription(
                user_id=USER.id, plan_id=plan_id, status=status, cancel_at_period_end=cancel_at_period_end,
                current_period_start=now - timedelta(days=1), current_period_end=now + timedelta(days=29),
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
    monkeypatch.undo()
    assert TestClient(app).post("/api/v1/billing/webhooks/paymob", content=raw, headers=headers).status_code == 503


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
