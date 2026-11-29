from contextlib import asynccontextmanager
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.auth.security import AuthenticatedUser, get_authenticated_db, get_current_user, get_optional_user
from app.db.models import Subscription, UserPreference
from app.main import app
from app.services.billing.metering import UnmeteredLLM
from tests.billing_factories import catalog as make_catalog, model, plan

USER = AuthenticatedUser(id=uuid4(), claims={}, access_token="t")

CATALOG = make_catalog(
    models={
        "small": model("small", order=1, description="desc", context_window=128_000),
        "big": model("big", tier="advanced", order=2, description="desc", context_window=128_000),
        "off": model("off", active=False),
    },
    plans={"free": plan("free", 0, "small"), "pro": plan("pro", 1, "big")},
    plan_models={"free": {"small"}, "pro": {"small", "big"}},
)


class FakeDb:
    def __init__(self, plan_id="free"):
        self.rows = {}
        if plan_id != "free":
            from datetime import datetime, timedelta, timezone

            now = datetime.now(timezone.utc)
            self.rows[(Subscription, USER.id)] = Subscription(
                user_id=USER.id, plan_id=plan_id, status="active",
                current_period_start=now - timedelta(days=1), current_period_end=now + timedelta(days=29),
            )

    async def get(self, model_class, key, **_):
        return self.rows.get((model_class, key))

    def add(self, row):
        self.rows[(type(row), row.user_id)] = row

    async def flush(self):
        pass


@pytest.fixture
def client():
    yield TestClient(app)
    app.dependency_overrides.clear()


def as_user(plan_id="free"):
    db = FakeDb(plan_id)
    app.dependency_overrides[get_current_user] = lambda: USER
    app.dependency_overrides[get_authenticated_db] = lambda: db
    return db


def test_the_model_header_is_normalised_so_blank_and_auto_mean_the_plan_default():
    from app.services.billing.metering import requested_model_header

    assert requested_model_header(None) is None
    assert requested_model_header("") is None
    assert requested_model_header("  ") is None
    assert requested_model_header("auto") is None
    assert requested_model_header(" claude-sonnet-5.5 ") == "claude-sonnet-5.5"


async def cached_guest_transcript(_video_id):
    return {"title": "t", "language": "en", "segments": [{"text": "x", "start_seconds": 0}]}


def test_the_chosen_model_travels_with_the_request_to_the_authoriser(monkeypatch):
    seen = {}

    async def authorize(user_id, route, request=None, requested_model=None):
        seen.update(route=route, model=requested_model)
        return UnmeteredLLM()

    async def no_stream(*_args, **_kwargs):
        yield "ok"

    monkeypatch.setattr("app.routes.summaries.authorize_ai_call", authorize)
    monkeypatch.setattr("app.routes.summaries.stream_video_summary", no_stream)
    monkeypatch.setattr("app.routes.summaries.cached_transcript_for_summary", cached_guest_transcript)
    body = {"video_title": "t", "source_url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"}
    TestClient(app).post("/api/v1/summaries/stream", json=body, headers={"X-Noetix-Model": "qwen3.7-flash"})
    assert seen == {"route": "video_summary", "model": "qwen3.7-flash"}
    TestClient(app).post("/api/v1/summaries/stream", json=body)
    assert seen["model"] is None
    TestClient(app).post("/api/v1/summaries/stream", json=body, headers={"X-Noetix-Model": "auto"})
    assert seen["model"] is None


def test_preferences_no_longer_carry_a_model(client):
    as_user()
    assert "ai_model" not in client.get("/api/v1/auth/preferences").json()
    # A stale client that still sends one is simply ignored, never stored.
    response = client.put("/api/v1/auth/preferences", json={"ai_model": "big", "language": "en"})
    assert response.status_code == 200
    assert "ai_model" not in response.json()


def test_cors_allows_the_model_header():
    response = TestClient(app).options(
        "/api/v1/summaries/stream",
        headers={"Origin": "chrome-extension://abc", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "x-noetix-model"},
    )
    assert "x-noetix-model" in response.headers.get("access-control-allow-headers", "").lower()


def test_models_endpoint_marks_locked_models_for_a_guest(monkeypatch):
    class Session:
        pass

    @asynccontextmanager
    async def system_session(acting_for=None):
        yield Session()

    async def cached(_session):
        return CATALOG

    monkeypatch.setattr("app.routes.billing.get_system_session", system_session)
    monkeypatch.setattr("app.routes.billing.catalog_cache.get", cached)
    app.dependency_overrides[get_optional_user] = lambda: None
    try:
        body = TestClient(app).get("/api/v1/models").json()
    finally:
        app.dependency_overrides.clear()
    assert body["plan"]["id"] == "free"
    assert body["default"] == "small"
    by_id = {m["id"]: m for m in body["models"]}
    assert set(by_id) == {"small", "big"}  # disabled models are never listed
    assert by_id["small"]["locked"] is False and by_id["small"]["is_default"] is True
    assert by_id["big"]["locked"] is True
    assert by_id["big"]["required_plan"] == {"id": "pro", "name": "Pro"}
    assert by_id["big"]["is_premium"] is True
    assert (by_id["small"]["tier"], by_id["big"]["tier"]) == ("basic", "advanced")
    # The picker needs to know which allowance a model draws on, and basic models draw on the
    # quota for what you are doing rather than one of their own.
    assert by_id["big"]["quota_key"] == "premium_credits" and by_id["small"]["quota_key"] is None
    assert by_id["big"]["credits"] >= 1 and by_id["small"]["credits"] == 0
