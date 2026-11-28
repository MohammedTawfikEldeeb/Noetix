from contextlib import asynccontextmanager
from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.auth.security import AuthenticatedUser, get_current_user
from app.config.settings import settings
from app.main import app
from app.routes import exports as export_routes
from app.services import analytics
from app.services.payments import webhooks
from app.services.payments.base import WebhookDelivery


@pytest.fixture(autouse=True)
def _reset_analytics_state():
    yield
    analytics._client = None
    app.dependency_overrides.pop(get_current_user, None)


def test_capture_is_noop_when_unconfigured(monkeypatch):
    monkeypatch.setattr(settings, "posthog_api_key", None)
    analytics.init_analytics()
    assert analytics._client is None
    # Must not raise when unconfigured.
    analytics.capture(uuid4(), "summary_created", {"source_type": "youtube"})
    analytics.shutdown_analytics()


def test_init_capture_and_shutdown_forward_to_posthog_client(monkeypatch):
    calls: list[tuple[str, object]] = []

    class FakePosthog:
        def __init__(self, *, project_api_key: str, host: str) -> None:
            calls.append(("init", (project_api_key, host)))

        def capture(self, *, distinct_id: str, event: str, properties: dict[str, object]) -> None:
            calls.append(("capture", (distinct_id, event, properties)))

        def shutdown(self) -> None:
            calls.append(("shutdown", None))

    monkeypatch.setattr(analytics, "Posthog", FakePosthog)
    monkeypatch.setattr(settings, "posthog_api_key", "phc_test_key")
    monkeypatch.setattr(settings, "posthog_host", "https://eu.i.posthog.com")

    analytics.init_analytics()
    user_id = uuid4()
    analytics.capture(user_id, "summary_created", {"source_type": "pdf", "is_guest": False})
    analytics.shutdown_analytics()

    assert calls == [
        ("init", ("phc_test_key", "https://eu.i.posthog.com")),
        ("capture", (str(user_id), "summary_created", {"source_type": "pdf", "is_guest": False})),
        ("shutdown", None),
    ]
    assert analytics._client is None


def test_analytics_swallows_client_exceptions(monkeypatch):
    class BrokenPosthog:
        def __init__(self, **_kwargs) -> None:
            pass

        def capture(self, **_kwargs) -> None:
            raise RuntimeError("network down")

        def shutdown(self) -> None:
            raise RuntimeError("flush failed")

    monkeypatch.setattr(analytics, "Posthog", BrokenPosthog)
    monkeypatch.setattr(settings, "posthog_api_key", "phc_test_key")
    analytics.init_analytics()

    analytics.capture(uuid4(), "user_logged_in", {"auth_method": "google"})
    analytics.shutdown_analytics()
    assert analytics._client is None


def test_auth_session_and_obsidian_export_emit_analytics_events(monkeypatch):
    captured: list[tuple[object, str, dict[str, object] | None]] = []
    monkeypatch.setattr(analytics, "capture", lambda uid, event, props=None: captured.append((uid, event, props)))

    user_id = uuid4()
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
        id=user_id,
        claims={"sub": str(user_id), "app_metadata": {"provider": "google"}},
        access_token="tok",
    )

    class FakeQuotas:
        async def consume(self, _key: str) -> None:
            return None

    class FakeSession:
        def add(self, _row) -> None:
            return None

        async def scalar(self, _stmt):
            return None

    @asynccontextmanager
    async def fake_system_session(_uid):
        yield FakeSession()

    async def fake_quotas_for(_session, _uid):
        return FakeQuotas()

    monkeypatch.setattr(export_routes, "get_system_session", fake_system_session)
    monkeypatch.setattr(export_routes, "quotas_for", fake_quotas_for)

    client = TestClient(app)
    assert client.post("/api/v1/auth/session").status_code == 200
    assert client.post("/api/v1/exports/obsidian", json={"scope": "notes"}).status_code == 204

    assert captured == [
        (user_id, "user_logged_in", {"auth_method": "google"}),
        (user_id, "export_completed", {"destination": "obsidian", "scope": "notes"}),
    ]


@pytest.mark.asyncio
async def test_process_webhook_emits_subscription_changed_only_when_applied(monkeypatch):
    captured: list[tuple[object, str, dict[str, object] | None]] = []
    monkeypatch.setattr(analytics, "capture", lambda uid, event, props=None: captured.append((uid, event, props)))

    user_id = uuid4()
    delivery = WebhookDelivery(id="evt_1", type="membership.activated", payload={})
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
        return "applied", user_id, None

    monkeypatch.setattr(webhooks, "get_system_session", fake_system_session)
    monkeypatch.setattr(webhooks, "claim_delivery", fake_claim)
    monkeypatch.setattr(webhooks.catalog_cache, "get", fake_catalog)
    monkeypatch.setattr(webhooks, "_finish", fake_finish)
    monkeypatch.setattr(webhooks, "apply_delivery", fake_apply)

    status = await webhooks.process_webhook(provider, delivery, datetime.now(timezone.utc))
    assert status == "applied"
    assert captured == [
        (user_id, "subscription_changed", {"provider": "whop", "event_type": "created", "plan_id": "pro"})
    ]

    captured.clear()

    async def fake_ignored(*_args, **_kwargs):
        return "ignored", user_id, "stale"

    monkeypatch.setattr(webhooks, "apply_delivery", fake_ignored)
    assert await webhooks.process_webhook(provider, delivery, datetime.now(timezone.utc)) == "ignored"
    assert captured == []
