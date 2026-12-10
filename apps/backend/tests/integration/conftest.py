"""Integration tests: the real app against a real, migrated Supabase PostgreSQL.

They need two URLs (``scripts/test_integration.py`` sets both against the local container from
``docker-compose.test.yml``):

- ``TEST_ADMIN_DATABASE_URL``: the ``postgres`` role, for setup and teardown only.
- ``TEST_DATABASE_URL``: the restricted ``noetix_runtime`` role the API uses in production, so
  every request below is subject to the same RLS policies as in production.

Without them every test in this folder is skipped, so ``pytest tests/unit`` needs no database.
"""

from __future__ import annotations

import os
import time
import uuid
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from pathlib import Path

import jwt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.pool import NullPool

from app.config.settings import settings
from app.db import session as db_session

RUNTIME_URL = os.getenv("TEST_DATABASE_URL")
ADMIN_URL = os.getenv("TEST_ADMIN_DATABASE_URL")
JWT_SECRET = "integration-test-jwt-secret-that-is-long-enough-0123456789"
SUPABASE_URL = "https://integration-test.supabase.co"
HERE = Path(__file__).parent


def pytest_collection_modifyitems(config, items):
    skip = pytest.mark.skip(reason="Set TEST_DATABASE_URL and TEST_ADMIN_DATABASE_URL (see scripts/test_integration.py).")
    for item in items:
        if HERE in Path(str(item.fspath)).parents:
            item.add_marker(pytest.mark.integration)
            if not (RUNTIME_URL and ADMIN_URL):
                item.add_marker(skip)


@pytest.fixture(scope="session")
def admin_engine() -> Iterator[Engine]:
    """Synchronous `postgres` connection to the runtime database, for setup only."""
    url = make_url(ADMIN_URL).set(drivername="postgresql+psycopg", database=make_url(RUNTIME_URL).database)
    engine = create_engine(url, poolclass=NullPool)
    yield engine
    engine.dispose()


@pytest.fixture(scope="session", autouse=True)
def seeded_catalog(admin_engine):
    """The billing catalog exactly as production seeds it."""
    if not (RUNTIME_URL and ADMIN_URL):
        return
    import asyncio

    from app.services.billing.seed import apply_catalog, load_catalog
    from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

    async def seed() -> None:
        url = make_url(ADMIN_URL).set(drivername="postgresql+asyncpg", database=make_url(RUNTIME_URL).database)
        engine = create_async_engine(url, poolclass=NullPool)
        async with AsyncSession(engine) as session, session.begin():
            await apply_catalog(session, load_catalog())
        await engine.dispose()

    asyncio.run(seed())


@pytest.fixture(autouse=True)
def runtime_database(monkeypatch):
    """Point the app at the runtime role, with real (HS256) token verification.

    NullPool: TestClient and pytest-asyncio each run their own event loop, and asyncpg
    connections cannot move between loops.
    """
    if not (RUNTIME_URL and ADMIN_URL):
        yield
        return
    monkeypatch.setattr(settings, "database_url", RUNTIME_URL)
    monkeypatch.setattr(settings, "supabase_url", SUPABASE_URL)
    monkeypatch.setattr(settings, "supabase_jwt_issuer", None)
    monkeypatch.setattr(settings, "supabase_jwt_secret", JWT_SECRET)
    monkeypatch.setattr(settings, "auth_session_hash_secret", "integration-test-session-hash-secret-0123456789")
    original = db_session._engine_options

    def null_pool_options(url: str) -> dict[str, object]:
        options = original(url)
        for key in ("pool_size", "max_overflow", "pool_timeout", "pool_recycle"):
            options.pop(key, None)
        return {**options, "poolclass": NullPool}

    monkeypatch.setattr(db_session, "_engine_options", null_pool_options)
    from app.services.billing.registry import catalog_cache

    # Some tests pin a plan's limits on the cached catalog; never let that reach the next test.
    import asyncio

    catalog_cache.invalidate()
    monkeypatch.setattr(catalog_cache, "_lock", asyncio.Lock())
    db_session.get_session_factory.cache_clear()
    yield
    catalog_cache.invalidate()
    db_session.get_session_factory.cache_clear()


@pytest.fixture(autouse=True)
def no_trial_unless_marked(request, monkeypatch):
    """New accounts get welcome credits; most tests here mean a plain Free account with only its
    monthly credits, so the gift is off unless a test is marked `trial`."""
    if request.node.get_closest_marker("trial") is None:
        from app.services.billing import trial

        async def no_gift(*_args, **_kwargs) -> bool:
            return False

        monkeypatch.setattr(trial, "start_trial", no_gift)
        monkeypatch.setattr(trial, "grant_signup_gift", no_gift)


@dataclass
class TestUser:
    id: uuid.UUID
    session_id: uuid.UUID
    client: TestClient

    def token(self, **overrides) -> str:
        now = int(time.time())
        claims = {
            "sub": str(self.id), "session_id": str(self.session_id), "role": "authenticated",
            "aud": "authenticated", "iss": f"{SUPABASE_URL}/auth/v1", "iat": now, "exp": now + 3600,
            "auth_time": now, "email": f"{self.id.hex[:8]}@example.com", **overrides,
        }
        return jwt.encode(claims, JWT_SECRET, algorithm="HS256")

    @property
    def headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.token()}"}

    def get(self, path: str, **kwargs):
        return self.client.get(f"/api/v1{path}", headers=self.headers, **kwargs)

    def post(self, path: str, **kwargs):
        return self.client.post(f"/api/v1{path}", headers=self.headers, **kwargs)

    def put(self, path: str, **kwargs):
        return self.client.put(f"/api/v1{path}", headers=self.headers, **kwargs)

    def patch(self, path: str, **kwargs):
        return self.client.patch(f"/api/v1{path}", headers=self.headers, **kwargs)

    def delete(self, path: str, **kwargs):
        return self.client.delete(f"/api/v1{path}", headers=self.headers, **kwargs)


@pytest.fixture
def client(monkeypatch) -> Iterator[TestClient]:
    from app import main
    from app.main import app

    async def no_warmup(**_kwargs) -> None:
        return None

    # TestClient runs the app on its own event loop. The startup warm-up would fill the catalog
    # cache there while an async test uses it on pytest's loop, and an asyncio.Lock cannot be
    # shared between loops (a real server has only one).
    monkeypatch.setattr(main, "_warm_startup", no_warmup)

    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client


@pytest.fixture
def make_user(admin_engine, client) -> Iterator[Callable[..., TestUser]]:
    """Creates Supabase auth users (the auth trigger provisions their profile) and deletes them,
    with everything they own, afterwards."""
    created: list[uuid.UUID] = []

    def factory(plan: str | None = None) -> TestUser:
        user_id = uuid.uuid4()
        with admin_engine.begin() as connection:
            connection.execute(text("INSERT INTO auth.users (id, raw_user_meta_data) VALUES (:id, '{}'::jsonb)"), {"id": user_id})
        created.append(user_id)
        if plan:
            set_plan(admin_engine, user_id, plan)
        return TestUser(user_id, uuid.uuid4(), client)

    yield factory
    with admin_engine.begin() as connection:
        for user_id in created:
            connection.execute(text("DELETE FROM auth.users WHERE id = :id"), {"id": user_id})


def set_plan(admin_engine: Engine, user_id: uuid.UUID, plan: str) -> None:
    """Gives a user an active subscription to `plan` for the current month."""
    with admin_engine.begin() as connection:
        connection.execute(text("""
            INSERT INTO subscriptions (user_id, plan_id, status, provider, current_period_start, current_period_end)
            VALUES (:user_id, :plan, 'active', 'test', now() - interval '1 day', now() + interval '29 days')
        """), {"user_id": user_id, "plan": plan})


def scalar(admin_engine: Engine, sql: str, **params):
    with admin_engine.connect() as connection:
        return connection.execute(text(sql), params).scalar()


def use_credits(admin_engine: Engine, user_id: uuid.UUID, used: int) -> None:
    """Marks `used` of the user's plan credits as spent in the current billing window."""
    import asyncio

    from app.db.session import get_system_session
    from app.services.billing.quotas import period_start_for, quotas_for

    async def window_start():
        async with get_system_session(user_id) as session:
            quotas = await quotas_for(session, user_id)
            return period_start_for("month", quotas.now, quotas.billing_start)

    start = asyncio.run(window_start())
    with admin_engine.begin() as connection:
        connection.execute(text("""
            INSERT INTO feature_usage (user_id, key, period_start, used) VALUES (:u, 'credits', :s, :n)
            ON CONFLICT (user_id, key, period_start) DO UPDATE SET used = :n
        """), {"u": user_id, "s": start, "n": used})


def credits_used(admin_engine: Engine, user_id: uuid.UUID) -> int:
    return scalar(admin_engine, "select coalesce(sum(used), 0) from feature_usage where user_id=:u and key='credits'", u=user_id)
