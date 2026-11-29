from contextlib import asynccontextmanager
import json
import logging
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.main import app
from app.observability.logging import JsonLogFormatter, request_id_var
from app.routes import health as health_routes


def test_health_liveness_returns_ok_and_request_id():
    client = TestClient(app)
    res = client.get("/api/v1/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}
    assert res.headers.get("X-Request-ID")

    res_echo = client.get("/api/v1/health", headers={"X-Request-ID": "req-abc-123"})
    assert res_echo.headers["X-Request-ID"] == "req-abc-123"


def test_health_ready_returns_200_when_db_and_catalog_succeed(monkeypatch):
    class FakeSession:
        async def execute(self, _stmt):
            return SimpleNamespace()

    @asynccontextmanager
    async def fake_system_session():
        yield FakeSession()

    async def fake_catalog(_session):
        return SimpleNamespace()

    monkeypatch.setattr(health_routes, "get_system_session", fake_system_session)
    monkeypatch.setattr(health_routes.catalog_cache, "get", fake_catalog)

    res = TestClient(app).get("/api/v1/health/ready")
    assert res.status_code == 200
    assert res.json() == {"status": "ok", "db": "ok"}


def test_health_ready_returns_503_without_leaking_error_details(monkeypatch):
    @asynccontextmanager
    async def broken_session():
        raise RuntimeError("postgresql://secret:password@db.internal:5432/postgres refused")
        yield  # pragma: no cover

    monkeypatch.setattr(health_routes, "get_system_session", broken_session)

    res = TestClient(app).get("/api/v1/health/ready")
    assert res.status_code == 503
    assert res.json() == {"status": "degraded", "db": "error"}
    assert "secret" not in res.text


def test_json_log_formatter_includes_request_id_and_extra_fields():
    formatter = JsonLogFormatter()
    token = request_id_var.set("req-42")
    try:
        record = logging.LogRecord(
            name="noetix.test",
            level=logging.INFO,
            pathname=__file__,
            lineno=1,
            msg="auth.login",
            args=(),
            exc_info=None,
        )
        record.user_id = "user-123"
        record.auth_method = "google"
        parsed = json.loads(formatter.format(record))
    finally:
        request_id_var.reset(token)

    assert parsed["level"] == "INFO"
    assert parsed["logger"] == "noetix.test"
    assert parsed["message"] == "auth.login"
    assert parsed["request_id"] == "req-42"
    assert parsed["user_id"] == "user-123"
    assert parsed["auth_method"] == "google"
    assert "timestamp" in parsed
