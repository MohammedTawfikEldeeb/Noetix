from contextlib import asynccontextmanager
from datetime import UTC, datetime
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from app.auth.security import AuthenticatedUser, get_current_user
from app.config.settings import settings
from app.main import app
from app.routes import auth as auth_routes
from app.routes import transcripts as transcript_routes


def test_guest_processing_is_public_but_account_data_requires_bearer_token(monkeypatch):
    async def guest_transcript(_video_id, _language=None):
        return {"title": "Guest video", "language": "en", "segments": [{"text": "Guest segment", "start_seconds": 0, "duration_seconds": 1}]}

    monkeypatch.setattr(transcript_routes, "get_youtube_transcript", guest_transcript)
    client = TestClient(app)
    assert client.get("/api/v1/content/library").status_code == 401
    guest_transcript_response = client.get("/api/v1/transcripts/youtube/dQw4w9WgXcQ/stream")
    assert guest_transcript_response.status_code == 200
    assert "Guest segment" in guest_transcript_response.text
    assert "content_id" not in guest_transcript_response.text
    assert client.post("/api/v1/content/process", json={"source_type": "youtube", "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"}).status_code == 200
    assert client.post("/api/v1/content/import", json={
        "source_url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        "title": "Guest video",
        "transcript": [{"text": "Guest segment", "start_seconds": 0}],
    }).status_code == 401


def test_guest_summary_stream_does_not_require_login(monkeypatch):
    authorized: list[tuple[object, str]] = []

    async def authorize(user_id, route, _request=None, requested_model=None):
        authorized.append((user_id, route))
        from app.services.billing.metering import UnmeteredLLM

        return UnmeteredLLM()

    async def stream_summary(_request, _output_language=None, llm=None):
        yield "Guest summary"

    monkeypatch.setattr("app.routes.summaries.authorize_ai_call", authorize)
    monkeypatch.setattr("app.routes.summaries.stream_video_summary", stream_summary)
    response = TestClient(app).post("/api/v1/summaries/stream", json={
        "video_title": "Guest video",
        "source_url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        "transcript": [{"text": "Guest segment", "start_seconds": 0}],
    })
    assert response.status_code == 200
    assert "Guest summary" in response.text
    assert authorized == [(None, "video_summary")]


def test_billing_refusals_become_structured_http_errors(monkeypatch):
    from app.services.billing.errors import QuotaExceededError

    async def refuse(*_args, **_kwargs):
        raise QuotaExceededError("basic_summaries", "summaries", 3, "day", 3, "pro", "Pro")

    monkeypatch.setattr("app.routes.summaries.authorize_ai_call", refuse)
    response = TestClient(app).post("/api/v1/summaries/stream", json={
        "video_title": "Guest video",
        "source_url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        "transcript": [{"text": "Guest segment", "start_seconds": 0}],
    })
    assert response.status_code == 402
    body = response.json()["error"]
    assert body["code"] == "plan_limit_reached"
    assert (body["limit_key"], body["limit"], body["period"]) == ("basic_summaries", 3, "day")
    assert body["required_plan"] == "pro"


def test_phone_otp_routes_normalize_and_delegate_to_supabase(monkeypatch):
    called: list[tuple[str, dict[str, object]]] = []

    async def no_limit(*_args, **_kwargs):
        return None

    async def auth_request(path, payload, **_kwargs):
        called.append((path, payload))
        return {"access_token": "test-access", "refresh_token": "test-refresh"}

    monkeypatch.setattr(auth_routes, "limit_otp_requests", no_limit)
    monkeypatch.setattr(auth_routes, "_auth_request", auth_request)
    client = TestClient(app)

    sent = client.post("/api/v1/auth/phone/otp", json={"phone": "+1 (415) 555-2671"})
    assert sent.status_code == 202
    assert called[-1][0] == "otp"
    assert called[-1][1]["phone"] == "+14155552671"

    verified = client.post("/api/v1/auth/phone/verify", json={"phone": "+1 415 555 2671", "token": "123456"})
    assert verified.status_code == 200
    assert called[-1][0] == "verify"
    assert called[-1][1]["type"] == "sms"
    assert verified.json()["access_token"] == "test-access"


def test_phone_otp_provider_failure_is_reported_without_leaking_provider_payload(monkeypatch):
    async def no_limit(*_args, **_kwargs):
        return None

    class FakeResponse:
        is_error = True
        status_code = 400
        content = b'{"message":"provider error with sensitive details"}'

    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def request(self, *_args, **_kwargs):
            return FakeResponse()

    monkeypatch.setattr(auth_routes, "limit_otp_requests", no_limit)
    monkeypatch.setattr(auth_routes.httpx, "AsyncClient", lambda **_kwargs: FakeClient())
    monkeypatch.setattr(settings, "supabase_url", "https://noetix-test.supabase.co")
    monkeypatch.setattr(settings, "supabase_publishable_key", "sb_publishable_test_only")
    response = TestClient(app).post("/api/v1/auth/phone/verify", json={"phone": "+1 415 555 2671", "token": "000000"})
    assert response.status_code == 400
    assert "provider error" not in response.text


def test_phone_identity_can_be_linked_to_existing_session(monkeypatch):
    user_id = uuid4()
    user = AuthenticatedUser(id=user_id, claims={"sub": str(user_id)}, access_token="user-session-token")
    app.dependency_overrides[get_current_user] = lambda: user
    called: list[tuple[str, dict[str, object], dict[str, object]]] = []

    async def no_limit(*_args, **_kwargs):
        return None

    async def auth_request(path, payload, **kwargs):
        called.append((path, payload, kwargs))
        return {"access_token": "updated-session", "refresh_token": "updated-refresh"}

    monkeypatch.setattr(auth_routes, "limit_otp_requests", no_limit)
    monkeypatch.setattr(auth_routes, "_auth_request", auth_request)
    try:
        client = TestClient(app)
        sent = client.post("/api/v1/auth/phone/link", json={"phone": "+1 415 555 2671"})
        verified = client.post("/api/v1/auth/phone/link/verify", json={"phone": "+1 415 555 2671", "token": "123456"})
    finally:
        app.dependency_overrides.pop(get_current_user, None)
    assert sent.status_code == 202
    assert verified.status_code == 200
    assert called[0] == ("user", {"phone": "+14155552671"}, {"method": "PUT", "access_token": "user-session-token"})
    assert called[1][1]["type"] == "phone_change"


@pytest.mark.asyncio
async def test_supabase_secret_key_uses_apikey_header_only(monkeypatch):
    monkeypatch.setattr(settings, "supabase_url", "https://noetix-test.supabase.co")
    monkeypatch.setattr(settings, "supabase_secret_key", "sb_secret_test_only")
    sent: dict[str, object] = {}

    class FakeResponse:
        is_error = False
        content = b"{}"

        def json(self):
            return {"ok": True}

    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def request(self, method, url, headers):
            sent.update({"method": method, "url": url, "headers": headers})
            return FakeResponse()

    monkeypatch.setattr(auth_routes.httpx, "AsyncClient", lambda **_kwargs: FakeClient())
    result = await auth_routes._supabase_admin_request("GET", "admin/users/test")
    assert result == {"ok": True}
    assert sent["headers"] == {"apikey": "sb_secret_test_only"}


def test_account_deletion_removes_supabase_user(monkeypatch):
    user_id = uuid4()
    session_id = uuid4()
    now = int(datetime.now(UTC).timestamp())
    user = AuthenticatedUser(
        id=user_id,
        claims={"sub": str(user_id), "session_id": str(session_id), "auth_time": now, "exp": now + 300},
        access_token="supabase-token",
    )
    app.dependency_overrides[get_current_user] = lambda: user
    calls: list[tuple[str, str]] = []

    async def admin_request(method: str, path: str):
        calls.append((method, path))
        return {}

    monkeypatch.setattr(auth_routes, "_supabase_admin_request", admin_request)
    try:
        response = TestClient(app).request(
            "DELETE", "/api/v1/auth/account", json={"confirmation": "DELETE"},
        )
    finally:
        app.dependency_overrides.pop(get_current_user, None)
    assert response.status_code == 204
    assert calls == [("DELETE", f"admin/users/{user_id}")]


@pytest.mark.asyncio
async def test_logout_commits_local_revocation_before_supabase_call(monkeypatch):
    user_id = uuid4()
    now = int(datetime.now(UTC).timestamp())
    user = AuthenticatedUser(
        id=user_id,
        claims={"sub": str(user_id), "session_id": str(uuid4()), "auth_time": now, "exp": now + 300},
        access_token="supabase-token",
    )
    state = {"committed": False, "provider_called_after_commit": False}

    class FakeSession:
        async def merge(self, _row):
            return None

    @asynccontextmanager
    async def user_session(_user_id):
        yield FakeSession()
        state["committed"] = True

    class FakeResponse:
        is_error = False

    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def post(self, *_args, **_kwargs):
            state["provider_called_after_commit"] = state["committed"]
            return FakeResponse()

    monkeypatch.setattr(auth_routes, "get_user_session", user_session)
    monkeypatch.setattr(auth_routes.httpx, "AsyncClient", lambda **_kwargs: FakeClient())
    monkeypatch.setattr(settings, "supabase_url", "https://noetix-test.supabase.co")
    monkeypatch.setattr(settings, "supabase_publishable_key", "sb_publishable_test_only")
    monkeypatch.setattr(settings, "auth_session_hash_secret", "test-only-auth-session-hash-secret-32-bytes")

    result = await auth_routes.logout(user=user)

    assert result == {"status": "signed_out"}
    assert state["committed"] is True
    assert state["provider_called_after_commit"] is True
