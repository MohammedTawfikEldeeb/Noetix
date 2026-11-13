import base64
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import jwt
import pytest
from fastapi import HTTPException

from app.auth import security
from app.auth.security import get_current_user, verify_supabase_token
from app.routes.auth import normalize_phone
from app.services.integrations.token_crypto import decrypt_token, encrypt_token


@pytest.fixture
def rsa_signer(monkeypatch):
    from cryptography.hazmat.primitives.asymmetric import rsa

    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    monkeypatch.setattr(security.settings, "supabase_url", "https://noetix-test.supabase.co")
    monkeypatch.setattr(security.settings, "supabase_jwt_issuer", "https://noetix-test.supabase.co/auth/v1")
    monkeypatch.setattr(security.settings, "supabase_jwt_audience", "authenticated")

    async def signing_key(_token: str):
        return private_key.public_key(), ["RS256"]

    monkeypatch.setattr(security, "_signing_key", signing_key)
    return private_key


def make_token(private_key, *, audience="authenticated", expires_in=300):
    now = datetime.now(UTC)
    return jwt.encode({
        "iss": "https://noetix-test.supabase.co/auth/v1",
        "aud": audience,
        "sub": str(uuid4()),
        "session_id": str(uuid4()),
        "role": "authenticated",
        "iat": now,
        "auth_time": int(now.timestamp()),
        "exp": now + timedelta(seconds=expires_in),
    }, private_key, algorithm="RS256")


@pytest.mark.asyncio
async def test_verifies_valid_supabase_jwt(rsa_signer):
    token = make_token(rsa_signer)
    claims = await verify_supabase_token(token)
    assert claims["role"] == "authenticated"
    assert claims["aud"] == "authenticated"


@pytest.mark.asyncio
@pytest.mark.parametrize("case", ["expired", "wrong_audience", "tampered"])
async def test_rejects_invalid_supabase_jwt(rsa_signer, case):
    token = make_token(rsa_signer, expires_in=-20 if case == "expired" else 300,
                       audience="anon" if case == "wrong_audience" else "authenticated")
    if case == "tampered":
        token = token[:-2] + ("aa" if token[-2:] != "aa" else "bb")
    with pytest.raises(HTTPException) as error:
        await verify_supabase_token(token)
    assert error.value.status_code == 401


@pytest.mark.asyncio
async def test_rejects_a_revoked_supabase_session(rsa_signer, monkeypatch):
    token = make_token(rsa_signer)
    claims = jwt.decode(token, options={"verify_signature": False})
    user_id = UUID(claims["sub"])

    class FakeSession:
        async def scalar(self, _query):
            return user_id

        async def get(self, _model, _key):
            return object()

    @asynccontextmanager
    async def fake_session(_user_id):
        yield FakeSession()

    monkeypatch.setattr(security, "get_user_session", fake_session)
    monkeypatch.setattr(security.settings, "auth_session_hash_secret", "test-only-auth-session-hash-secret-32-bytes")
    with pytest.raises(HTTPException) as error:
        await get_current_user(authorization=f"Bearer {token}")
    assert error.value.status_code == 401


def test_normalizes_international_phone_to_e164():
    assert normalize_phone("+1 (415) 555-2671") == "+14155552671"


@pytest.mark.parametrize("phone", ["123", "not a number", "+999123456789"])
def test_rejects_invalid_phone_numbers(phone):
    with pytest.raises(HTTPException) as error:
        normalize_phone(phone)
    assert error.value.status_code == 422


def test_notion_token_encryption_round_trip_and_tamper_rejection(monkeypatch):
    monkeypatch.setattr(
        security.settings,
        "notion_token_encryption_key",
        base64.urlsafe_b64encode(b"n" * 32).decode("ascii").rstrip("="),
    )
    encrypted = encrypt_token("secret-notion-access-token")
    assert encrypted.startswith("v1:")
    assert decrypt_token(encrypted) == "secret-notion-access-token"
    tampered = "v1:" + ("A" if encrypted[3] != "A" else "B") + encrypted[4:]
    with pytest.raises(HTTPException):
        decrypt_token(tampered)
