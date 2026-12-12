"""Tests for Cloudflare R2 presigned URLs, cloud storage quotas, and PDF sync routes."""

from __future__ import annotations

import hashlib
import uuid
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest
from fastapi.testclient import TestClient

from app.auth.security import AuthenticatedUser, get_authenticated_db, get_current_user
from app.config.settings import settings
from app.main import app
from app.routes import content as content_routes
from app.services.billing.quotas import Quotas
from app.services import r2_storage
from app.services.r2_storage import pdf_storage_key, presign_get_pdf, presign_put_pdf
from tests.billing_factories import catalog as make_catalog, model, plan, pricing

USER_ID = uuid.UUID("00000000-0000-0000-0000-000000000042")
USER = AuthenticatedUser(id=USER_ID, claims={"sub": str(USER_ID)}, access_token="t")
SHA = "a" * 64

CATALOG = make_catalog(
    models={"cheap": model("cheap", order=1, price=pricing(10, 2))},
    plans={
        "free": plan("free", 0, "cheap", price_usd=0, pdf_cloud_storage_mb=(0, "total")),
        "starter": plan("starter", 1, "cheap", price_usd=5, pdf_cloud_storage_mb=(500, "total")),
        "pro": plan("pro", 2, "cheap", price_usd=15, pdf_cloud_storage_mb=(5000, "total")),
    },
)


class _StubSession:
    def __init__(self, *, content=None, used_bytes: int = 0):
        self.content = content
        self.used_bytes = used_bytes
        self.deleted = []
        self.flushed = False

    async def scalar(self, statement):
        text_sql = str(statement)
        if "sum(" in text_sql.lower():
            return self.used_bytes
        return self.content

    async def scalars(self, _statement):
        return []

    async def delete(self, item):
        self.deleted.append(item)

    async def flush(self):
        self.flushed = True


def _quotas(session, plan_id: str) -> Quotas:
    now = datetime(2026, 4, 15, tzinfo=timezone.utc)
    return Quotas(
        session=session,
        user_id=USER_ID,
        catalog=CATALOG,
        plan_id=plan_id,
        now=now,
        billing_start=datetime(2026, 4, 1, tzinfo=timezone.utc),
        billing_end=datetime(2026, 5, 1, tzinfo=timezone.utc),
    )


def _enable_r2(monkeypatch):
    monkeypatch.setattr(settings, "r2_account_id", "acct123")
    monkeypatch.setattr(settings, "r2_access_key_id", "AKIA_TEST")
    monkeypatch.setattr(settings, "r2_secret_access_key", "SECRET_TEST")
    monkeypatch.setattr(settings, "r2_bucket_name", "noetix-pdfs-test")
    monkeypatch.setattr(settings, "r2_endpoint_url", None)


def test_presign_put_and_get_produce_valid_sigv4_r2_urls(monkeypatch):
    _enable_r2(monkeypatch)
    key = pdf_storage_key(USER_ID, SHA)
    assert key == f"pdfs/{USER_ID}/{SHA}.pdf"

    put_url, put_ttl = presign_put_pdf(key, ttl_seconds=300)
    assert put_ttl == 300
    assert put_url.startswith(f"https://acct123.r2.cloudflarestorage.com/noetix-pdfs-test/{key}?")
    assert "X-Amz-Algorithm=AWS4-HMAC-SHA256" in put_url
    assert "X-Amz-Expires=300" in put_url
    assert "X-Amz-SignedHeaders=host" in put_url
    assert "X-Amz-Signature=" in put_url

    get_url, get_ttl = presign_get_pdf(key, ttl_seconds=600)
    assert get_ttl == 600
    assert get_url.startswith(f"https://acct123.r2.cloudflarestorage.com/noetix-pdfs-test/{key}?")
    assert "X-Amz-Signature=" in get_url


def test_upload_url_returns_503_when_r2_unconfigured(monkeypatch):
    monkeypatch.setattr(settings, "r2_account_id", None)
    monkeypatch.setattr(settings, "r2_access_key_id", None)
    monkeypatch.setattr(settings, "r2_secret_access_key", None)
    monkeypatch.setattr(settings, "r2_bucket_name", None)
    monkeypatch.setattr(settings, "r2_endpoint_url", None)

    db = _StubSession()
    app.dependency_overrides[get_current_user] = lambda: USER
    app.dependency_overrides[get_authenticated_db] = lambda: db
    try:
        res = TestClient(app).post(f"/api/v1/content/pdf/{SHA}/upload-url", json={"file_size_bytes": 1024})
        assert res.status_code == 503
    finally:
        app.dependency_overrides.clear()


def test_free_plan_refused_for_cloud_pdf_storage_with_starter_upgrade(monkeypatch):
    _enable_r2(monkeypatch)
    content = SimpleNamespace(id=uuid.uuid4(), source_type="pdf", source_id=SHA, user_id=USER_ID)
    body = SimpleNamespace(storage_key=None, file_size_bytes=None)
    db = _StubSession(content=content, used_bytes=0)

    monkeypatch.setattr(content_routes, "pdf_for_content", AsyncMock(return_value=body))
    monkeypatch.setattr(content_routes, "quotas_for", AsyncMock(return_value=_quotas(db, "free")))

    app.dependency_overrides[get_current_user] = lambda: USER
    app.dependency_overrides[get_authenticated_db] = lambda: db
    try:
        res = TestClient(app).post(f"/api/v1/content/pdf/{SHA}/upload-url", json={"file_size_bytes": 2 * 1024 * 1024})
        assert res.status_code == 402
        err = res.json()["error"]
        assert err["code"] == "plan_limit_reached"
        assert err["limit_key"] == "pdf_cloud_storage_mb"
        assert err["required_plan"] == "starter"
        assert err["required_plan_name"] == "Starter"
    finally:
        app.dependency_overrides.clear()


def test_starter_upload_confirm_download_and_delete_cleanup_flow(monkeypatch):
    _enable_r2(monkeypatch)
    content = SimpleNamespace(id=uuid.uuid4(), source_type="pdf", source_id=SHA, user_id=USER_ID)
    body = SimpleNamespace(storage_key=None, file_size_bytes=None)
    db = _StubSession(content=content, used_bytes=10 * 1024 * 1024)

    delete_mock = AsyncMock(return_value=True)
    monkeypatch.setattr(content_routes, "pdf_for_content", AsyncMock(return_value=body))
    monkeypatch.setattr(content_routes, "quotas_for", AsyncMock(return_value=_quotas(db, "starter")))
    monkeypatch.setattr(content_routes, "head_r2_object", AsyncMock(return_value=3 * 1024 * 1024))
    monkeypatch.setattr(content_routes, "delete_r2_object", delete_mock)

    app.dependency_overrides[get_current_user] = lambda: USER
    app.dependency_overrides[get_authenticated_db] = lambda: db
    try:
        client = TestClient(app)

        # 1. Request presigned upload URL
        up = client.post(f"/api/v1/content/pdf/{SHA}/upload-url", json={"file_size_bytes": 3 * 1024 * 1024})
        assert up.status_code == 200
        assert up.json()["method"] == "PUT"
        assert up.json()["storage_key"] == f"pdfs/{USER_ID}/{SHA}.pdf"

        # 2. Confirm upload -> persists storage_key & actual size from R2 HEAD
        confirm = client.post(f"/api/v1/content/pdf/{SHA}/confirm-upload")
        assert confirm.status_code == 200
        assert confirm.json() == {"has_cloud_file": True, "file_size_bytes": 3 * 1024 * 1024}
        assert body.storage_key == f"pdfs/{USER_ID}/{SHA}.pdf"
        assert body.file_size_bytes == 3 * 1024 * 1024

        # 3. Request presigned download URL
        dl = client.get(f"/api/v1/content/pdf/{SHA}/download-url")
        assert dl.status_code == 200
        assert "X-Amz-Signature=" in dl.json()["download_url"]
        assert dl.json()["file_size_bytes"] == 3 * 1024 * 1024

        # 4. Deleting the library item also cleans up the R2 object
        deleted = client.delete(f"/api/v1/content/{content.id}")
        assert deleted.status_code == 204
        delete_mock.assert_awaited_once_with(f"pdfs/{USER_ID}/{SHA}.pdf")
    finally:
        app.dependency_overrides.clear()


def test_starter_storage_cap_refuses_file_over_500mb_limit(monkeypatch):
    _enable_r2(monkeypatch)
    content = SimpleNamespace(id=uuid.uuid4(), source_type="pdf", source_id=SHA, user_id=USER_ID)
    body = SimpleNamespace(storage_key=None, file_size_bytes=None)
    # 495 MB already used on Starter (500 MB cap)
    db = _StubSession(content=content, used_bytes=495 * 1024 * 1024)

    monkeypatch.setattr(content_routes, "pdf_for_content", AsyncMock(return_value=body))
    monkeypatch.setattr(content_routes, "quotas_for", AsyncMock(return_value=_quotas(db, "starter")))

    app.dependency_overrides[get_current_user] = lambda: USER
    app.dependency_overrides[get_authenticated_db] = lambda: db
    try:
        res = TestClient(app).post(f"/api/v1/content/pdf/{SHA}/upload-url", json={"file_size_bytes": 10 * 1024 * 1024})
        assert res.status_code == 402
        err = res.json()["error"]
        assert err["code"] == "plan_limit_reached"
        assert err["limit_key"] == "pdf_cloud_storage_mb"
        assert err["required_plan"] == "pro"
    finally:
        app.dependency_overrides.clear()


def test_signed_list_request_matches_the_published_aws_example(monkeypatch):
    """docs.aws.amazon.com, "Signature Calculations: Transferring Payload in a Single Chunk", GET Bucket (List Objects)."""
    monkeypatch.setattr(settings, "r2_endpoint_url", "https://examplebucket.s3.amazonaws.com")
    monkeypatch.setattr(settings, "r2_access_key_id", "AKIAIOSFODNN7EXAMPLE")
    monkeypatch.setattr(settings, "r2_secret_access_key", "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY")
    monkeypatch.setattr(settings, "r2_bucket_name", "examplebucket")
    monkeypatch.setattr(r2_storage, "_R2_REGION", "us-east-1")
    monkeypatch.setattr(r2_storage, "_canonical_uri", lambda *_args: "/")
    url, headers = r2_storage._signed_headers(
        "GET", "", now=datetime(2013, 5, 24, tzinfo=timezone.utc), query={"prefix": "J", "max-keys": "2"}
    )
    assert url == "https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J"
    assert headers["Authorization"].endswith("Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7")


@pytest.mark.asyncio
async def test_small_files_are_stored_read_and_deleted_by_prefix(monkeypatch):
    for name in ("r2_account_id", "r2_access_key_id", "r2_secret_access_key", "r2_bucket_name"):
        monkeypatch.setattr(settings, name, "test")
    files: dict[str, tuple[bytes, str]] = {}

    def handle(request: httpx.Request) -> httpx.Response:
        key = request.url.path.removeprefix("/test/")
        assert request.headers["x-amz-content-sha256"] == hashlib.sha256(request.content).hexdigest()
        if request.method == "PUT":
            files[key] = (request.content, request.headers["content-type"])
            return httpx.Response(200)
        if not key:
            found = [k for k in sorted(files) if k.startswith(request.url.params["prefix"])][:2]  # pages of two
            return httpx.Response(200, text="".join(f"<Contents><Key>{k}</Key></Contents>" for k in found))
        if key not in files:
            return httpx.Response(404)
        data, media_type = files[key]
        return httpx.Response(200, content=data, headers={"content-type": media_type})

    async def delete(key):
        files.pop(key)
        return True

    client = httpx.AsyncClient(transport=httpx.MockTransport(handle))
    monkeypatch.setattr(r2_storage, "shared_client", lambda *_args, **_kwargs: client)
    monkeypatch.setattr(r2_storage, "delete_object", delete)
    for name in ("a/1", "a/2", "a/3", "b/1"):
        await r2_storage.put_object(name, name.encode(), "audio/mpeg")
    assert await r2_storage.get_object("a/1") == (b"a/1", "audio/mpeg")
    assert await r2_storage.get_object("a/9") is None
    assert await r2_storage.delete_prefix("a/") is True
    assert list(files) == ["b/1"]
