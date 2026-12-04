from __future__ import annotations

import asyncio
import hmac
import hashlib
import logging
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from collections.abc import AsyncIterator
from uuid import UUID

import httpx
import jwt
from fastapi import Depends, Header, HTTPException, status
from jwt.exceptions import PyJWTError
from sqlalchemy import exists, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config.settings import settings
from app.db.models import Profile, RevokedAuthSession
from app.db.session import get_system_session, get_user_session
from app.observability.sentry import set_sentry_user
from app.utils.http import shared_client

logger = logging.getLogger("noetix.auth")
_jwks_lock = asyncio.Lock()
_jwks_cache: dict[str, Any] | None = None
_jwks_expires_at = 0.0


@dataclass(frozen=True)
class AuthenticatedUser:
    id: UUID
    claims: dict[str, Any]
    access_token: str


def _issuer() -> str:
    if settings.supabase_jwt_issuer:
        return settings.supabase_jwt_issuer.rstrip("/")
    if settings.supabase_url:
        return f"{settings.supabase_url.rstrip('/')}/auth/v1"
    raise HTTPException(status_code=503, detail="Supabase Auth is not configured.")


async def _jwks() -> dict[str, Any]:
    global _jwks_cache, _jwks_expires_at
    now = time.monotonic()
    if _jwks_cache and now < _jwks_expires_at:
        return _jwks_cache
    async with _jwks_lock:
        now = time.monotonic()
        if _jwks_cache and now < _jwks_expires_at:
            return _jwks_cache
        if not settings.supabase_url:
            raise HTTPException(status_code=503, detail="Supabase Auth is not configured.")
        url = f"{settings.supabase_url.rstrip('/')}/auth/v1/.well-known/jwks.json"
        try:
            client = shared_client("supabase_auth", timeout=httpx.Timeout(5, connect=2))
            response = await client.get(url)
            response.raise_for_status()
            payload = response.json()
        except (httpx.HTTPError, ValueError) as error:
            logger.error("auth.jwks_unavailable")
            raise HTTPException(status_code=503, detail="Authentication verification is temporarily unavailable.") from error
        keys = payload.get("keys")
        if not isinstance(keys, list) or not keys:
            raise HTTPException(status_code=503, detail="Supabase must use an asymmetric JWT signing key.")
        _jwks_cache = payload
        _jwks_expires_at = now + 3600
        return payload


async def warm_jwks() -> None:
    """Best-effort startup prefetch of Supabase JWKS so the first request pays no TLS/fetch latency."""
    if not settings.supabase_url or settings.supabase_jwt_secret:
        return
    try:
        await _jwks()
    except Exception:
        logger.debug("auth.jwks_warmup_skipped", exc_info=True)


async def _signing_key(token: str) -> tuple[Any, list[str]]:
    global _jwks_expires_at
    try:
        header = jwt.get_unverified_header(token)
        algorithm = header.get("alg")
        kid = header.get("kid")
    except PyJWTError as error:
        raise HTTPException(status_code=401, detail="Invalid access token.") from error

    if algorithm == "HS256" and settings.supabase_jwt_secret:
        return settings.supabase_jwt_secret, ["HS256"]
    if algorithm not in {"RS256", "ES256", "EdDSA"} or not isinstance(kid, str):
        raise HTTPException(status_code=401, detail="Invalid access token.")

    payload = await _jwks()
    key_data = next((item for item in payload["keys"] if item.get("kid") == kid), None)
    if key_data is None:
        _jwks_expires_at = 0
        payload = await _jwks()
        key_data = next((item for item in payload["keys"] if item.get("kid") == kid), None)
    if key_data is None or key_data.get("alg", algorithm) != algorithm:
        raise HTTPException(status_code=401, detail="Invalid access token.")
    try:
        return jwt.PyJWK.from_dict(key_data).key, [algorithm]
    except PyJWTError as error:
        raise HTTPException(status_code=401, detail="Invalid access token.") from error


def session_hash(session_id: str) -> str:
    secret = settings.auth_session_hash_secret
    if not secret:
        raise HTTPException(status_code=503, detail="Authentication session security is not configured.")
    return hmac.new(secret.encode(), session_id.encode(), hashlib.sha256).hexdigest()


async def verify_supabase_token(token: str) -> dict[str, Any]:
    key, algorithms = await _signing_key(token)
    try:
        claims = jwt.decode(
            token,
            key,
            algorithms=algorithms,
            issuer=_issuer(),
            audience=settings.supabase_jwt_audience,
            options={"require": ["exp", "iss", "aud", "sub", "session_id", "role"]},
            leeway=10,
        )
        UUID(claims["sub"])
        UUID(claims["session_id"])
        if claims.get("role") != "authenticated" or claims.get("is_anonymous", False):
            raise PyJWTError("Unprivileged audience")
        return claims
    except (PyJWTError, ValueError, TypeError) as error:
        raise HTTPException(status_code=401, detail="Invalid or expired access token.") from error


async def get_current_user(authorization: str | None = Header(default=None)) -> AuthenticatedUser:
    if not authorization or not authorization.startswith("Bearer "):
        logger.warning("auth.failure", extra={"auth_failure": "missing_bearer_token"})
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Bearer access token required.", headers={"WWW-Authenticate": "Bearer"})
    token = authorization[7:].strip()
    if not token or len(token) > 16_384:
        raise HTTPException(status_code=401, detail="Invalid access token.", headers={"WWW-Authenticate": "Bearer"})
    try:
        claims = await verify_supabase_token(token)
    except HTTPException:
        logger.warning("auth.failure", extra={"auth_failure": "invalid_access_token"})
        raise
    user_id = UUID(claims["sub"])
    session_id = claims["session_id"]
    sess_hash = session_hash(session_id)
    try:
        async with get_user_session(user_id) as session:
            row = (await session.execute(
                select(
                    exists(select(Profile.id).where(Profile.id == user_id)),
                    exists(select(RevokedAuthSession.session_id_hash).where(RevokedAuthSession.session_id_hash == sess_hash)),
                    exists(select(Profile.id).where(Profile.id == user_id, Profile.usage_restored_at.is_(None))),
                )
            )).one()
            has_profile, is_revoked, is_new = bool(row[0]), bool(row[1]), bool(row[2])
    except HTTPException:
        raise
    except Exception as error:
        logger.exception("auth.database_check_failed")
        raise HTTPException(status_code=503, detail="Authentication is temporarily unavailable.") from error
    if not has_profile or is_revoked:
        logger.warning("auth.failure", extra={"auth_failure": "inactive_session"})
        raise HTTPException(status_code=401, detail="Session is no longer active.", headers={"WWW-Authenticate": "Bearer"})
    if is_new:
        await _apply_carried_over_usage(user_id, claims)
    set_sentry_user(user_id)
    return AuthenticatedUser(id=user_id, claims=claims, access_token=token)


async def _apply_carried_over_usage(user_id: UUID, claims: dict[str, Any]) -> None:
    """Runs before a new account's first request does anything. A failure refuses the request
    (the client retries) rather than letting it spend a freshly reset allowance."""
    # Imported here: the billing service itself imports this module.
    from app.services.billing.carryover import restore_usage

    raw_email = claims.get("email")
    email = raw_email if isinstance(raw_email, str) else None
    now = datetime.now(UTC)
    try:
        async with get_system_session(user_id) as session:
            first_request = await restore_usage(session, user_id, email, now)
            trial_started = first_request and await _start_trial(session, user_id, email, now)
    except Exception as error:
        logger.exception("auth.usage_restore_failed")
        raise HTTPException(status_code=503, detail="Authentication is temporarily unavailable.") from error
    if trial_started:
        from app.services import analytics
        from app.services.billing.trial import TRIAL_DAYS

        analytics.capture(user_id, "trial_started", {"plan": "trial", "days": TRIAL_DAYS})


async def _start_trial(session: AsyncSession, user_id: UUID, email: str | None, now: datetime) -> bool:
    """A new account starts on the Pro trial. Signing in must not depend on it: a failure is
    logged and the account simply starts on Free."""
    from app.services.billing.carryover import email_hash
    from app.services.billing.trial import start_trial

    try:
        async with session.begin_nested():
            return await start_trial(session, user_id, email_hash(email) if email and email.strip() else None, now)
    except Exception:
        logger.exception("auth.trial_start_failed")
        return False


async def get_optional_user(authorization: str | None = Header(default=None)) -> AuthenticatedUser | None:
    """Authenticate a supplied bearer token; None when none was sent (the public model catalog)."""
    if not authorization:
        return None
    return await get_current_user(authorization)


async def get_authenticated_db(user: AuthenticatedUser = Depends(get_current_user)) -> AsyncIterator[AsyncSession]:
    """Dependency used by routes requiring a user-scoped, RLS-enforced transaction."""
    async with get_user_session(user.id) as session:
        yield session


def token_expiration(claims: dict[str, Any]) -> datetime:
    return datetime.fromtimestamp(int(claims["exp"]), tz=UTC)
