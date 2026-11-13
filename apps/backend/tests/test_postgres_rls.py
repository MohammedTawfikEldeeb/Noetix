import json
import os
from uuid import uuid4

import pytest
import pytest_asyncio
from fastapi import HTTPException, Request
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.engine import make_url

from app.auth.rate_limit import limit_otp_requests
from app.config.settings import settings
from app.db.models import ContentItem, Note, Profile
from app.db.session import get_session_factory


@pytest_asyncio.fixture
async def postgres_users(monkeypatch):
    runtime_url = os.getenv("TEST_DATABASE_URL")
    admin_url = os.getenv("TEST_ADMIN_DATABASE_URL")
    if not runtime_url or not admin_url:
        pytest.skip("Set TEST_DATABASE_URL and TEST_ADMIN_DATABASE_URL to run PostgreSQL RLS tests.")
    monkeypatch.setattr(settings, "database_url", runtime_url)
    monkeypatch.setattr(settings, "auth_session_hash_secret", "test-only-auth-session-hash-secret-32-bytes")
    get_session_factory.cache_clear()
    admin_url = make_url(admin_url).set(database=make_url(runtime_url).database).render_as_string(hide_password=False)
    admin_url = admin_url.replace("postgresql+psycopg://", "postgresql+asyncpg://", 1)
    admin_engine = create_async_engine(admin_url)
    runtime_engine = create_async_engine(runtime_url)
    user_one, user_two = uuid4(), uuid4()
    async with admin_engine.begin() as connection:
        for user_id in (user_one, user_two):
            await connection.execute(text("INSERT INTO auth.users (id, raw_user_meta_data) VALUES (:id, '{}'::jsonb)"), {"id": user_id})
        profiles = set((await connection.scalars(text("SELECT id FROM public.profiles WHERE id IN (:one, :two)"), {"one": user_one, "two": user_two})).all())
        assert profiles == {user_one, user_two}, "The auth.users trigger did not provision both test profiles."
    try:
        yield user_one, user_two, async_sessionmaker(runtime_engine, expire_on_commit=False), runtime_url
    finally:
        async with admin_engine.begin() as connection:
            await connection.execute(text("DELETE FROM auth.users WHERE id IN (:one, :two)"), {"one": user_one, "two": user_two})
        await runtime_engine.dispose()
        await admin_engine.dispose()
        get_session_factory.cache_clear()


async def _set_user_claims(session, user_id):
    claims = json.dumps({"sub": str(user_id), "role": "authenticated"})
    await session.execute(text("select set_config('request.jwt.claim.sub', :sub, true)"), {"sub": str(user_id)})
    await session.execute(text("select set_config('request.jwt.claims', :claims, true)"), {"claims": claims})


@pytest.mark.asyncio
async def test_user_rls_hides_another_users_content_and_composite_fk_blocks_idor(postgres_users):
    user_one, user_two, session_factory, _ = postgres_users
    async with session_factory() as session:
        async with session.begin():
            await _set_user_claims(session, user_one)
            current_uid = await session.scalar(text("select auth.uid()"))
            visible_profiles = list((await session.scalars(select(Profile.id))).all())
            assert current_uid == user_one
            context = await session.execute(text("select current_user, current_setting('request.jwt.claim.sub'), current_setting('request.jwt.claims'), row_security_active('public.profiles')"))
            db_user, claim_sub, claims, rls_enabled = context.one()
            assert db_user == "noetix_runtime"
            assert claim_sub == str(user_one)
            assert json.loads(claims)["role"] == "authenticated"
            assert rls_enabled is True
            assert user_one in visible_profiles
            content = ContentItem(
                user_id=user_one,
                source_type="youtube",
                source_id="dQw4w9WgXcQ",
                source_url="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                title="Private video",
                processing_status="ready",
            )
            session.add(content)
            await session.flush()
            content_id = content.id
    async with session_factory() as session:
        await session.begin()
        await _set_user_claims(session, user_two)
        assert await session.scalar(select(ContentItem.id).where(ContentItem.id == content_id)) is None
        session.add(Note(user_id=user_two, content_id=content_id, body="attempted cross-account note"))
        with pytest.raises(IntegrityError):
            await session.flush()
        await session.rollback()


@pytest.mark.asyncio
async def test_otp_rate_limit_is_persisted_and_uses_system_policy(postgres_users, monkeypatch):
    _, _, _, runtime_url = postgres_users
    monkeypatch.setattr(settings, "database_url", runtime_url)
    monkeypatch.setattr(settings, "auth_session_hash_secret", "test-only-auth-session-hash-secret-32-bytes")
    request = Request({"type": "http", "client": ("198.51.100.44", 50123), "headers": []})
    phone = f"+1999{uuid4().int % 10_000_000:07d}"
    for _ in range(3):
        await limit_otp_requests(request, phone)
    with pytest.raises(HTTPException) as error:
        await limit_otp_requests(request, phone)
    assert error.value.status_code == 429


@pytest.mark.asyncio
async def test_database_rejects_non_youtube_and_malformed_video_ids(postgres_users):
    user_id, _, session_factory, _ = postgres_users
    invalid_items = [
        {"source_type": "webpage", "source_id": "dQw4w9WgXcQ"},
        {"source_type": "youtube", "source_id": "short"},
    ]
    for item in invalid_items:
        async with session_factory() as session:
            await session.begin()
            await _set_user_claims(session, user_id)
            session.add(ContentItem(
                user_id=user_id,
                source_type=item["source_type"],
                source_id=item["source_id"],
                source_url="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                title="Invalid video",
            ))
            with pytest.raises(IntegrityError):
                await session.flush()
            await session.rollback()
