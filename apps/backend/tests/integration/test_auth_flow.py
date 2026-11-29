"""Signing in, as the API sees it: Supabase tokens checked against the real profile and
revoked-session tables, and preferences stored per user under RLS."""

from datetime import UTC, datetime, timedelta

import jwt
import pytest
from sqlalchemy import text

from app.auth.security import session_hash
from tests.integration.conftest import JWT_SECRET


def test_a_valid_token_for_a_provisioned_user_is_accepted(make_user):
    user = make_user()
    response = user.get("/auth/me")
    assert response.status_code == 200, response.text
    assert response.json()["id"] == str(user.id)


@pytest.mark.parametrize("overrides", [
    {"exp": 1},  # expired
    {"role": "anon"},  # the publishable key's role, not a user
    {"is_anonymous": True},
    {"aud": "someone-else"},
    {"iss": "https://evil.example/auth/v1"},
])
def test_tokens_that_are_not_a_signed_in_user_are_refused(make_user, overrides):
    user = make_user()
    response = user.client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {user.token(**overrides)}"})
    assert response.status_code == 401


def test_a_token_signed_with_another_key_is_refused(make_user):
    user = make_user()
    claims = jwt.decode(user.token(), JWT_SECRET, algorithms=["HS256"], audience="authenticated")
    forged = jwt.encode(claims, "not-the-project-secret-0123456789-0123456789", algorithm="HS256")
    assert user.client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {forged}"}).status_code == 401


def test_missing_token_is_refused(client):
    assert client.get("/api/v1/auth/me").status_code == 401


def test_a_deleted_account_cannot_keep_using_its_token(make_user, admin_engine):
    user = make_user()
    with admin_engine.begin() as connection:
        connection.execute(text("DELETE FROM auth.users WHERE id = :id"), {"id": user.id})
    assert user.get("/auth/me").status_code == 401


def test_a_revoked_session_is_refused_while_other_sessions_keep_working(make_user, admin_engine):
    user = make_user()
    assert user.get("/auth/me").status_code == 200
    with admin_engine.begin() as connection:
        connection.execute(
            text("INSERT INTO revoked_auth_sessions (session_id_hash, user_id, expires_at) VALUES (:hash, :user_id, :expires)"),
            {"hash": session_hash(str(user.session_id)), "user_id": user.id, "expires": datetime.now(UTC) + timedelta(hours=1)},
        )
    assert user.get("/auth/me").status_code == 401
    other_device = type(user)(user.id, __import__("uuid").uuid4(), user.client)
    assert other_device.get("/auth/me").status_code == 200


def test_preferences_are_saved_per_user(make_user):
    alice, bob = make_user(), make_user()
    before = alice.get("/auth/preferences")
    assert before.status_code == 200, before.text
    saved = alice.put("/auth/preferences", json={"language": "ar"})
    assert saved.status_code == 200, saved.text
    assert alice.get("/auth/preferences").json()["language"] == "ar"
    assert bob.get("/auth/preferences").json().get("language") != "ar"
