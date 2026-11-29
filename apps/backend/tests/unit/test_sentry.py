from contextlib import asynccontextmanager
from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.config.settings import settings
from app.observability import sentry as sentry_obs
from app.services.billing.errors import BillingError
from app.services.payments import webhooks
from app.services.payments.base import WebhookDelivery


def test_init_sentry_is_noop_when_dsn_unset(monkeypatch):
    called = False

    def fake_init(**_kwargs):
        nonlocal called
        called = True

    monkeypatch.setattr(sentry_obs.sentry_sdk, "init", fake_init)
    monkeypatch.setattr(settings, "sentry_dsn", None)
    sentry_obs.init_sentry()
    assert called is False


def test_init_sentry_is_noop_in_development_even_with_dsn(monkeypatch):
    called = False

    def fake_init(**_kwargs):
        nonlocal called
        called = True

    monkeypatch.setattr(sentry_obs.sentry_sdk, "init", fake_init)
    monkeypatch.setattr(settings, "environment", "development")
    monkeypatch.setattr(settings, "sentry_dsn", "https://public@example.ingest.sentry.io/1")
    sentry_obs.init_sentry()
    assert called is False


def test_init_sentry_passes_expected_options(monkeypatch):
    captured_kwargs: dict[str, object] = {}

    def fake_init(**kwargs):
        captured_kwargs.update(kwargs)

    monkeypatch.setattr(sentry_obs.sentry_sdk, "init", fake_init)
    monkeypatch.setattr(settings, "environment", "production")
    monkeypatch.setattr(settings, "sentry_dsn", "https://public@example.ingest.sentry.io/1")
    monkeypatch.setattr(settings, "sentry_traces_sample_rate", 0.25)
    monkeypatch.setattr(settings, "sentry_release", "noetix@1.2.3")

    sentry_obs.init_sentry()
    assert captured_kwargs["dsn"] == "https://public@example.ingest.sentry.io/1"
    assert captured_kwargs["environment"] == "production"
    assert captured_kwargs["release"] == "noetix@1.2.3"
    assert captured_kwargs["send_default_pii"] is False
    assert captured_kwargs["traces_sample_rate"] == 0.25
    assert captured_kwargs["before_send"] is sentry_obs._before_send


def test_before_send_drops_billing_and_4xx_and_scrubs_headers():
    billing_exc = BillingError(402, "plan_limit_reached", "Out of quota")
    assert sentry_obs._before_send({"event_id": "1"}, {"exc_info": (BillingError, billing_exc, None)}) is None

    not_found = HTTPException(status_code=404, detail="Missing")
    assert sentry_obs._before_send({"event_id": "2"}, {"exc_info": (HTTPException, not_found, None)}) is None

    starlette_400 = StarletteHTTPException(status_code=400, detail="Bad request")
    assert sentry_obs._before_send({"event_id": "3"}, {"exc_info": (StarletteHTTPException, starlette_400, None)}) is None

    event = {
        "event_id": "4",
        "request": {
            "headers": {
                "Authorization": "Bearer secret-jwt",
                "cookie": "session=abc",
                "X-Webhook-Signature": "sig-123",
                "X-Request-Id": "req-1",
            }
        },
    }
    server_err = HTTPException(status_code=500, detail="Boom")
    filtered = sentry_obs._before_send(event, {"exc_info": (HTTPException, server_err, None)})
    assert filtered is not None
    assert filtered["request"]["headers"] == {
        "Authorization": "[Filtered]",
        "cookie": "[Filtered]",
        "X-Webhook-Signature": "[Filtered]",
        "X-Request-Id": "req-1",
    }

    runtime_err = RuntimeError("Unexpected")
    assert sentry_obs._before_send({"event_id": "5"}, {"exc_info": (RuntimeError, runtime_err, None)}) is not None


def test_set_sentry_user_binds_and_clears_uuid(monkeypatch):
    seen: list[object] = []
    monkeypatch.setattr(sentry_obs.sentry_sdk, "set_user", lambda payload: seen.append(payload))

    uid = uuid4()
    sentry_obs.set_sentry_user(uid)
    sentry_obs.set_sentry_user(None)
    assert seen == [{"id": str(uid)}, None]


@pytest.mark.asyncio
async def test_process_webhook_captures_exception_with_provider_tags(monkeypatch):
    captured: list[tuple[BaseException, dict[str, str] | None]] = []
    monkeypatch.setattr(
        webhooks,
        "capture_exception",
        lambda error, *, tags=None: captured.append((error, tags)),
    )

    delivery = WebhookDelivery(id="deliv_42", type="membership.activated", payload={})
    provider = SimpleNamespace(name="paymob")

    @asynccontextmanager
    async def fake_system_session():
        yield SimpleNamespace()

    async def fake_claim(*_args):
        return True

    async def fake_catalog(_session):
        raise RuntimeError("DB failure")

    async def fake_record_failure(*_args):
        return None

    monkeypatch.setattr(webhooks, "get_system_session", fake_system_session)
    monkeypatch.setattr(webhooks, "claim_delivery", fake_claim)
    monkeypatch.setattr(webhooks.catalog_cache, "get", fake_catalog)
    monkeypatch.setattr(webhooks, "_record_failure", fake_record_failure)

    with pytest.raises(RuntimeError, match="DB failure"):
        await webhooks.process_webhook(provider, delivery, datetime.now(timezone.utc))

    assert len(captured) == 1
    err, tags = captured[0]
    assert isinstance(err, RuntimeError)
    assert tags == {"provider": "paymob", "delivery_id": "deliv_42"}
