"""Deleting an account removes its cloud PDFs first, and keeps the account if it cannot."""

from contextlib import asynccontextmanager
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.routes import auth as auth_routes
from app.services.r2_storage import pdf_storage_key

USER_ID = uuid4()
SYNCED, NEVER_CONFIRMED = "a" * 64, "b" * 64


def _storage(monkeypatch, rows, *, configured=True, failing=()):
    deleted: list[str] = []

    @asynccontextmanager
    async def user_session(_user_id):
        async def execute(_statement):
            return SimpleNamespace(all=lambda: rows)

        yield SimpleNamespace(execute=execute)

    async def delete(key):
        deleted.append(key)
        return key not in failing

    monkeypatch.setattr(auth_routes, "get_user_session", user_session)
    async def delete_prefix(_prefix):
        return True

    monkeypatch.setattr(auth_routes, "delete_r2_object", delete)
    monkeypatch.setattr(auth_routes, "delete_r2_prefix", delete_prefix)
    monkeypatch.setattr(auth_routes, "is_r2_configured", lambda: configured)
    return deleted


@pytest.mark.asyncio
async def test_every_pdf_is_deleted_including_uploads_that_were_never_confirmed(monkeypatch):
    deleted = _storage(monkeypatch, [(SYNCED, pdf_storage_key(USER_ID, SYNCED)), (NEVER_CONFIRMED, None)])
    await auth_routes._delete_cloud_files(USER_ID)
    assert sorted(deleted) == [pdf_storage_key(USER_ID, SYNCED), pdf_storage_key(USER_ID, NEVER_CONFIRMED)]


@pytest.mark.asyncio
async def test_a_file_that_cannot_be_deleted_stops_the_account_deletion(monkeypatch):
    key = pdf_storage_key(USER_ID, SYNCED)
    _storage(monkeypatch, [(SYNCED, key)], failing={key})
    with pytest.raises(HTTPException) as refused:
        await auth_routes._delete_cloud_files(USER_ID)
    assert refused.value.status_code == 502
    assert "account was not deleted" in refused.value.detail


@pytest.mark.asyncio
async def test_without_cloud_storage_only_a_recorded_upload_blocks_deletion(monkeypatch):
    deleted = _storage(monkeypatch, [(NEVER_CONFIRMED, None)], configured=False)
    await auth_routes._delete_cloud_files(USER_ID)
    _storage(monkeypatch, [(SYNCED, pdf_storage_key(USER_ID, SYNCED))], configured=False)
    with pytest.raises(HTTPException):
        await auth_routes._delete_cloud_files(USER_ID)
    assert deleted == []


@pytest.mark.parametrize(("claims", "allowed"), [
    ({"amr": [{"method": "oauth", "timestamp": 1_000}]}, True),
    ({"amr": [{"method": "oauth", "timestamp": 600}]}, False),  # signed in too long ago
    ({"amr": [{"method": "otp", "timestamp": 1_000}]}, False),  # an extension session, however new
    ({"amr": [{"method": "otp", "timestamp": 1_000}, {"method": "oauth", "timestamp": 100}]}, False),
    ({"auth_time": 1_000}, False),  # Supabase tokens do not carry this claim
    ({"amr": ["oauth"]}, False),
    ({}, False),
])
def test_only_a_recent_google_sign_in_confirms_deletion(claims, allowed):
    assert auth_routes.signed_in_recently(claims, now=1_000) is allowed
