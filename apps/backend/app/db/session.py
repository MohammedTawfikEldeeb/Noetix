from __future__ import annotations

import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from functools import lru_cache
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import DBAPIError, InterfaceError, OperationalError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.config.settings import settings


def _engine_options(url: str) -> dict[str, object]:
    options: dict[str, object] = {
        "pool_pre_ping": False,
        "pool_size": settings.database_pool_size,
        "max_overflow": settings.database_max_overflow,
        "pool_timeout": settings.database_pool_timeout_seconds,
        # Drop connections before the server or a proxy silently closes idle ones.
        "pool_recycle": settings.database_pool_recycle_seconds,
    }
    if "asyncpg" in make_url(url).drivername:
        # Server-side guards: a runaway query or a transaction left open by a bug is cut off
        # instead of holding locks and a pooled connection indefinitely.
        options["connect_args"] = {"server_settings": {
            "statement_timeout": str(settings.database_statement_timeout_ms),
            "idle_in_transaction_session_timeout": str(settings.database_idle_in_transaction_timeout_ms),
        }}
    return options


@lru_cache(maxsize=1)
def get_session_factory() -> async_sessionmaker[AsyncSession]:
    if not settings.database_url:
        raise RuntimeError("DATABASE_URL is not configured.")
    engine = create_async_engine(settings.database_url, **_engine_options(settings.database_url))
    return async_sessionmaker(engine, expire_on_commit=False)


async def dispose_engine() -> None:
    """Close pooled connections on shutdown, if the engine was ever created."""
    if get_session_factory.cache_info().currsize:
        engine = get_session_factory().kw["bind"]
        get_session_factory.cache_clear()
        await engine.dispose()


async def _set_claims(session: AsyncSession, sub: str, claims: str) -> None:
    # One round trip for both settings; transaction-local, so they never leak to the next
    # request that borrows this pooled connection.
    await session.execute(
        text("select set_config('request.jwt.claim.sub', :sub, true), set_config('request.jwt.claims', :claims, true)"),
        {"sub": sub, "claims": claims},
    )


@asynccontextmanager
async def _open_session_with_claims(sub: str, claims: str) -> AsyncIterator[AsyncSession]:
    """Open a transaction-scoped session with JWT claims, retrying once if a pooled connection went stale."""
    try:
        factory = get_session_factory()
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail="Database is not configured.") from error

    for attempt in range(2):
        session = factory()
        tx = session.begin()
        entered_tx = False
        try:
            await tx.__aenter__()
            entered_tx = True
            await _set_claims(session, sub, claims)
        except (OperationalError, InterfaceError, DBAPIError, OSError) as error:
            is_disconnect = isinstance(error, (OperationalError, InterfaceError, OSError)) or bool(
                getattr(error, "connection_invalidated", False)
            )
            if entered_tx:
                try:
                    await tx.__aexit__(type(error), error, error.__traceback__)
                except Exception:
                    pass
            if is_disconnect:
                try:
                    await session.invalidate()
                except Exception:
                    pass
            try:
                await session.close()
            except Exception:
                pass
            if attempt == 0 and is_disconnect:
                continue
            raise
        except BaseException as error:
            if entered_tx:
                try:
                    await tx.__aexit__(type(error), error, error.__traceback__)
                except Exception:
                    pass
            try:
                await session.close()
            except Exception:
                pass
            raise

        try:
            yield session
        except BaseException as error:
            await tx.__aexit__(type(error), error, error.__traceback__)
            raise
        else:
            await tx.__aexit__(None, None, None)
        finally:
            await session.close()
        return


@asynccontextmanager
async def get_user_session(user_id: UUID) -> AsyncIterator[AsyncSession]:
    claims = json.dumps({"sub": str(user_id), "role": "authenticated"})
    async with _open_session_with_claims(str(user_id), claims) as session:
        yield session


@asynccontextmanager
async def get_system_session(acting_for: UUID | None = None) -> AsyncIterator[AsyncSession]:
    """Session for server-side writes users must not make themselves (OAuth, rate limits, usage).

    `acting_for` additionally satisfies that user's owner policies, so one transaction can
    read their preferences and write their ledger.
    """
    claims = json.dumps({"role": "noetix_system"})
    async with _open_session_with_claims(str(acting_for) if acting_for else "", claims) as session:
        yield session
