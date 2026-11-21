from __future__ import annotations

import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from functools import lru_cache
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.config.settings import settings


@lru_cache(maxsize=1)
def get_session_factory() -> async_sessionmaker[AsyncSession]:
    if not settings.database_url:
        raise RuntimeError("DATABASE_URL is not configured.")
    return async_sessionmaker(create_async_engine(settings.database_url, pool_pre_ping=True), expire_on_commit=False)


@asynccontextmanager
async def get_user_session(user_id: UUID) -> AsyncIterator[AsyncSession]:
    try:
        factory = get_session_factory()
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail="Database is not configured.") from error
    async with factory() as session:
        async with session.begin():
            claims = json.dumps({"sub": str(user_id), "role": "authenticated"})
            await session.execute(text("select set_config('request.jwt.claim.sub', :sub, true)"), {"sub": str(user_id)})
            await session.execute(text("select set_config('request.jwt.claims', :claims, true)"), {"claims": claims})
            yield session


@asynccontextmanager
async def get_system_session(acting_for: UUID | None = None) -> AsyncIterator[AsyncSession]:
    """Session for server-side writes users must not make themselves (OAuth, rate limits, credits).

    `acting_for` additionally satisfies that user's owner policies, so one transaction can
    read their preferences and write their ledger.
    """
    try:
        factory = get_session_factory()
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail="Database is not configured.") from error
    async with factory() as session:
        async with session.begin():
            await session.execute(text("select set_config('request.jwt.claim.sub', :sub, true)"), {"sub": str(acting_for) if acting_for else ""})
            await session.execute(text("select set_config('request.jwt.claims', '{\"role\":\"noetix_system\"}', true)"))
            yield session
