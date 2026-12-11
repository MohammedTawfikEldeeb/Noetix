from contextlib import asynccontextmanager
from datetime import datetime, timezone
import json
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest

from app.config.settings import settings
from app.services.email import (
    lookup_user_contact,
    send_email,
    subscription_activated_email,
    credits_purchased_email,
    subscription_cancelled_email,
    welcome_email,
)
from app.services.payments import webhooks
from app.services.payments.base import WebhookDelivery


@pytest.mark.asyncio
async def test_send_email_is_noop_when_unconfigured(monkeypatch):
    monkeypatch.setattr(settings, "resend_api_key", None)
    ok = await send_email(to="user@example.com", subject="Hi", html="<p>Hi</p>", text="Hi")
    assert ok is False


@pytest.mark.asyncio
async def test_send_email_posts_payload_and_idempotency_key(monkeypatch):
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"id": "email_123"})

    monkeypatch.setattr(settings, "resend_api_key", "re_test_secret")
    monkeypatch.setattr(settings, "email_from_address", "Noetix <hello@noetix.app>")
    monkeypatch.setattr(settings, "email_reply_to", "support@noetix.app")

    ok = await send_email(
        to="buyer@example.com",
        subject="Plan active",
        html="<p>Active</p>",
        text="Active",
        idempotency_key="webhook:paymob:evt_9",
        transport=httpx.MockTransport(handler),
    )
    assert ok is True
    assert len(seen) == 1
    req = seen[0]
    assert str(req.url) == "https://api.resend.com/emails"
    assert req.headers["authorization"] == "Bearer re_test_secret"
    assert req.headers["idempotency-key"] == "webhook:paymob:evt_9"
    body = json.loads(req.content)
    assert body == {
        "from": "Noetix <hello@noetix.app>",
        "to": ["buyer@example.com"],
        "subject": "Plan active",
        "html": "<p>Active</p>",
        "text": "Active",
        "reply_to": "support@noetix.app",
    }


@pytest.mark.asyncio
async def test_send_email_returns_false_on_error_without_raising(monkeypatch):
    monkeypatch.setattr(settings, "resend_api_key", "re_test_secret")

    def fail_500(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, json={"message": "server error"})

    assert await send_email(
        to="buyer@example.com",
        subject="Test",
        html="<p>x</p>",
        text="x",
        transport=httpx.MockTransport(fail_500),
    ) is False

    def fail_network(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("offline", request=request)

    assert await send_email(
        to="buyer@example.com",
        subject="Test",
        html="<p>x</p>",
        text="x",
        transport=httpx.MockTransport(fail_network),
    ) is False


@pytest.mark.asyncio
async def test_lookup_user_contact_reads_supabase_admin_response(monkeypatch):
    monkeypatch.setattr(settings, "supabase_url", "https://proj.supabase.co")
    monkeypatch.setattr(settings, "supabase_secret_key", "sb_secret_test")

    uid = uuid4()

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == f"/auth/v1/admin/users/{uid}"
        assert request.headers["apikey"] == "sb_secret_test"
        return httpx.Response(
            200,
            json={"email": "sara@example.com", "user_metadata": {"full_name": "Sara Ali"}},
        )

    email, name = await lookup_user_contact(uid, transport=httpx.MockTransport(handler))
    assert (email, name) == ("sara@example.com", "Sara Ali")


def test_templates_escape_html_and_include_expected_content():
    msg = welcome_email("<script>alert(1)</script>")
    assert "&lt;script&gt;alert(1)&lt;/script&gt;" in msg.html
    assert "<script>" not in msg.html
    assert "Welcome to Noetix" in msg.subject
    assert "100 free credits" in msg.subject
    assert "Quizzes" in msg.html and "Slides" in msg.html

    gifted = welcome_email("Omar", 250, 14)
    assert "250" in gifted.subject and "14 days" in gifted.text
    assert "free credits" not in welcome_email("Omar", 0, 30).subject

    activated = subscription_activated_email("Omar", "Pro", "whop", datetime(2026, 12, 29, tzinfo=timezone.utc), 1500)
    assert "Pro" in activated.subject
    assert "Whop" in activated.text
    assert "1,500" in activated.html
    assert "December 29, 2026" in activated.html

    bought = credits_purchased_email("Omar", 1000, 9)
    assert "1,000 credits" in bought.subject
    assert "$9" in bought.text and "never expire" in bought.text

    cancelled = subscription_cancelled_email("Omar", "Pro", datetime(2026, 12, 29, tzinfo=timezone.utc))
    assert "cancelled" in cancelled.text.lower()
    assert "December 29, 2026" in cancelled.text


@pytest.mark.asyncio
async def test_process_webhook_sends_email_and_tolerates_email_failures(monkeypatch):
    monkeypatch.setattr(settings, "resend_api_key", "re_live_test")

    user_id = uuid4()
    delivery = WebhookDelivery(id="evt_77", type="membership.activated", payload={})
    provider = SimpleNamespace(name="whop")

    @asynccontextmanager
    async def fake_system_session():
        yield SimpleNamespace()

    async def fake_claim(*_args):
        return True

    async def fake_catalog(_session):
        return SimpleNamespace()

    async def fake_finish(*_args):
        return None

    async def fake_apply(_session, _provider, _delivery, _catalog, _now, *, analytics_out=None):
        if analytics_out is not None:
            analytics_out["event_type"] = "created"
            analytics_out["plan_id"] = "pro"
            analytics_out["plan_name"] = "Pro"
            analytics_out["period_end"] = datetime(2026, 12, 29, tzinfo=timezone.utc)
        return "applied", user_id, None

    async def fake_lookup(_uid):
        return "buyer@example.com", "Sara"

    sent: list[dict[str, object]] = []

    async def fake_send_email(**kwargs):
        sent.append(kwargs)
        return True

    monkeypatch.setattr(webhooks, "get_system_session", fake_system_session)
    monkeypatch.setattr(webhooks, "claim_delivery", fake_claim)
    monkeypatch.setattr(webhooks.catalog_cache, "get", fake_catalog)
    monkeypatch.setattr(webhooks, "_finish", fake_finish)
    monkeypatch.setattr(webhooks, "apply_delivery", fake_apply)
    monkeypatch.setattr(webhooks, "lookup_user_contact", fake_lookup)
    monkeypatch.setattr(webhooks, "send_email", fake_send_email)

    status = await webhooks.process_webhook(provider, delivery, datetime.now(timezone.utc))
    assert status == "applied"
    assert len(sent) == 1
    assert sent[0]["to"] == "buyer@example.com"
    assert sent[0]["idempotency_key"] == "webhook:whop:evt_77"
    assert "Pro" in str(sent[0]["subject"])

    # Email failures must never fail the webhook.
    async def broken_send(**_kwargs):
        raise RuntimeError("resend exploded")

    monkeypatch.setattr(webhooks, "send_email", broken_send)
    assert await webhooks.process_webhook(provider, delivery, datetime.now(timezone.utc)) == "applied"


@pytest.mark.asyncio
async def test_maybe_send_welcome_email_sends_once_and_skips_when_already_sent(monkeypatch):
    from app.auth.security import AuthenticatedUser
    from app.routes import auth as auth_routes

    monkeypatch.setattr(settings, "resend_api_key", "re_live_test")
    uid = uuid4()
    user = AuthenticatedUser(
        id=uid,
        claims={"sub": str(uid), "email": "new@example.com", "user_metadata": {"full_name": "Nadia"}},
        access_token="tok",
    )

    claimed_rows: list[tuple[str | None] | None] = [("Nadia",), None]

    class FakeResult:
        def __init__(self, row):
            self._row = row

        def first(self):
            return self._row

    class FakeSession:
        async def execute(self, _stmt):
            return FakeResult(claimed_rows.pop(0))

    @asynccontextmanager
    async def fake_user_session(_uid):
        yield FakeSession()

    sent: list[dict[str, object]] = []

    async def fake_send(**kwargs):
        sent.append(kwargs)
        return True

    monkeypatch.setattr(auth_routes, "get_user_session", fake_user_session)
    monkeypatch.setattr(auth_routes, "send_email", fake_send)

    # First login claims the NULL welcome_email_sent_at column and sends the welcome email.
    await auth_routes._maybe_send_welcome_email(user)
    assert len(sent) == 1
    assert sent[0]["to"] == "new@example.com"
    assert sent[0]["idempotency_key"] == f"welcome:{uid}"
    assert "Welcome to Noetix" in str(sent[0]["subject"])

    # Second login sees no row returned from UPDATE ... WHERE welcome_email_sent_at IS NULL and skips.
    await auth_routes._maybe_send_welcome_email(user)
    assert len(sent) == 1
