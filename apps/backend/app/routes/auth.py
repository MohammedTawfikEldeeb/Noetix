from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import UUID

import httpx
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.rate_limit import limit_extension_connects
from app.auth.security import AuthenticatedUser, get_authenticated_db, get_current_user, session_hash, token_expiration
from app.config.settings import settings
from app.db.models import PdfContent, Profile, RevokedAuthSession, Subscription, UserPreference
from app.db.session import get_system_session, get_user_session
from app.services import analytics
from app.services.billing.carryover import email_hash, remember_usage
from app.services.billing.registry import catalog_cache
from app.services.billing.trial import remember_trial
from app.services.email import send_email, welcome_email
from app.services.payments.base import PaymentError
from app.services.payments.registry import get_provider
from app.schemas.decks import DeckLength, Theme
from app.services.r2_storage import delete_object as delete_r2_object, delete_prefix as delete_r2_prefix, is_r2_configured, pdf_storage_key
from app.services.whiteboards import voice_prefix

logger = logging.getLogger("noetix.auth")
router = APIRouter(prefix="/auth", tags=["auth"])


class DeleteAccountRequest(BaseModel):
    confirmation: Literal["DELETE"]


class OutputLanguagePreference(BaseModel):
    language: Literal["auto", "en", "ar", "ar-SA", "ar-EG", "es", "fr", "de", "pt", "hi", "ja", "ko", "zh"] | None = None
    # "transcript" is a timestamp-by-timestamp breakdown, so it is video-only.
    video_summary_type: Literal["quick", "detailed", "transcript"] | None = None
    webpage_summary_type: Literal["quick", "detailed"] | None = None
    auto_open_youtube: bool | None = None
    default_tab: Literal["summary", "transcript", "notes", "chat"] | None = None
    # The slide style is unset until the first deck: the style picker shows while it is null.
    slide_theme: Theme | None = None
    slide_length: DeckLength | None = None


DEFAULT_PREFERENCES: dict[str, object] = {
    "language": "auto",
    "video_summary_type": "detailed",
    "webpage_summary_type": "detailed",
    "auto_open_youtube": True,
    "default_tab": "summary",
    "slide_theme": None,
    "slide_length": "standard",
}


def _preferences_payload(preference: UserPreference | None) -> dict[str, object]:
    """The preferences resource, shaped identically by GET and PUT."""
    if preference is None:
        return dict(DEFAULT_PREFERENCES)
    # "auto" is stored as NULL, and columns added by later migrations are NULL
    # on existing rows, so every unset value falls back to its default.
    stored: dict[str, object | None] = {
        "language": preference.language or "auto",
        "video_summary_type": preference.video_summary_type,
        "webpage_summary_type": preference.webpage_summary_type,
        "auto_open_youtube": preference.auto_open_youtube,
        "default_tab": preference.default_tab,
        "slide_theme": preference.slide_theme,
        "slide_length": preference.slide_length,
    }
    return {key: default if stored[key] is None else stored[key] for key, default in DEFAULT_PREFERENCES.items()}


def _supabase_headers() -> dict[str, str]:
    if not settings.supabase_url or not settings.supabase_publishable_key:
        raise HTTPException(status_code=503, detail="Supabase Auth is not configured.")
    return {"apikey": settings.supabase_publishable_key, "Content-Type": "application/json"}


@router.get("/me")
async def get_me(
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    profile = await db.get(Profile, user.id)
    if profile is None:
        raise HTTPException(status_code=401, detail="Account profile is not available.")
    return {
        "id": str(user.id),
        "display_name": profile.display_name,
        "created_at": profile.created_at.isoformat(),
    }


@router.get("/preferences")
async def get_preferences(
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    return _preferences_payload(await db.get(UserPreference, user.id))


@router.put("/preferences")
async def update_preferences(
    request: OutputLanguagePreference,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    preference = await db.get(UserPreference, user.id)
    if preference is None:
        preference = UserPreference(user_id=user.id)
        db.add(preference)
    if request.language is not None:
        preference.language = None if request.language == "auto" else request.language
    if request.video_summary_type is not None:
        preference.video_summary_type = request.video_summary_type
    if request.webpage_summary_type is not None:
        preference.webpage_summary_type = request.webpage_summary_type
    if request.auto_open_youtube is not None:
        preference.auto_open_youtube = request.auto_open_youtube
    if request.default_tab is not None:
        preference.default_tab = request.default_tab
    if request.slide_theme is not None:
        preference.slide_theme = request.slide_theme
    if request.slide_length is not None:
        preference.slide_length = request.slide_length
    await db.flush()
    return _preferences_payload(preference)


async def _maybe_send_welcome_email(user: AuthenticatedUser) -> None:
    """Send the welcome email once per account, claimed atomically on `profiles.welcome_email_sent_at`."""
    if not (settings.resend_api_key or "").strip():
        return
    email = user.claims.get("email")
    if not isinstance(email, str) or not email.strip():
        return
    try:
        async with get_user_session(user.id) as db:
            claimed = (
                await db.execute(
                    update(Profile)
                    .where(Profile.id == user.id, Profile.welcome_email_sent_at.is_(None))
                    .values(welcome_email_sent_at=func.now())
                    .returning(Profile.display_name)
                )
            ).first()
            catalog = None
            if claimed is not None:
                try:
                    catalog = await catalog_cache.get(db)
                except Exception:  # the default gift amounts still make a good email
                    logger.debug("auth.welcome_email_catalog_unavailable", exc_info=True)
        if claimed is None:
            return
        display_name = claimed[0]
        if not display_name:
            meta = user.claims.get("user_metadata")
            if isinstance(meta, dict):
                raw = meta.get("full_name") or meta.get("name")
                if isinstance(raw, str) and raw.strip():
                    display_name = raw.strip()
        msg = (
            welcome_email(display_name, catalog.welcome_credits, catalog.welcome_credit_days)
            if catalog is not None
            else welcome_email(display_name)
        )
        await send_email(
            to=email.strip(),
            subject=msg.subject,
            html=msg.html,
            text=msg.text,
            idempotency_key=f"welcome:{user.id}",
        )
    except Exception:
        logger.debug("auth.welcome_email_skipped", extra={"user_id": str(user.id)}, exc_info=True)


@router.post("/session")
async def record_login_event(
    background_tasks: BackgroundTasks,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, str]:
    app_metadata = user.claims.get("app_metadata")
    auth_method = app_metadata.get("provider") if isinstance(app_metadata, dict) else "unknown"
    if auth_method not in {"google", "phone"}:
        auth_method = "unknown"
    logger.info("auth.login", extra={"user_id": str(user.id), "auth_method": auth_method})
    analytics.capture(user.id, "user_logged_in", {"auth_method": auth_method})
    background_tasks.add_task(_maybe_send_welcome_email, user)
    return {"status": "active"}


@router.post("/logout")
async def logout(
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, str]:
    session_id = str(user.claims["session_id"])
    async with get_user_session(user.id) as db:
        await db.merge(RevokedAuthSession(
            session_id_hash=session_hash(session_id),
            user_id=user.id,
            expires_at=token_expiration(user.claims),
        ))
    headers = _supabase_headers()
    headers["Authorization"] = f"Bearer {user.access_token}"
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(5, connect=2)) as client:
            response = await client.post(f"{settings.supabase_url.rstrip('/')}/auth/v1/logout", headers=headers)
            if response.is_error:
                logger.warning("auth.logout_provider_rejected", extra={"user_id": str(user.id)})
    except httpx.HTTPError:
        logger.warning("auth.logout_provider_unavailable", extra={"user_id": str(user.id)})
    logger.info("auth.logout", extra={"user_id": str(user.id)})
    return {"status": "signed_out"}


async def _live_supabase_user(access_token: str) -> dict[str, object]:
    """Asks Supabase whether this session still exists. Our own token check only reads the JWT,
    so it keeps accepting a signed-out session's token until it expires."""
    headers = _supabase_headers()
    headers["Authorization"] = f"Bearer {access_token}"
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(5, connect=2)) as client:
            response = await client.get(f"{settings.supabase_url.rstrip('/')}/auth/v1/user", headers=headers)
    except httpx.HTTPError as error:
        logger.warning("auth.session_check_unavailable")
        raise HTTPException(status_code=503, detail="Could not connect the extension. Try again.") from error
    if response.status_code in (401, 403):
        raise HTTPException(status_code=401, detail="Session is no longer active.", headers={"WWW-Authenticate": "Bearer"})
    if response.is_error:
        raise HTTPException(status_code=503, detail="Could not connect the extension. Try again.")
    return response.json()


@router.post("/extension-session")
async def create_extension_session(user: AuthenticatedUser = Depends(get_current_user)) -> dict[str, str]:
    """A one-time sign-in code that gives the browser extension its own Supabase session.

    The website must never hand over its own tokens: Supabase refresh tokens are single use, so
    two clients holding one session keep spending each other's, and Supabase answers a reused
    token by revoking the session, which signed the extension out at random.
    """
    account = await _live_supabase_user(user.access_token)
    email = account.get("email")
    if account.get("id") != str(user.id) or not email:
        raise HTTPException(status_code=422, detail="This account cannot be connected to the extension.")
    await limit_extension_connects(user.id)
    link = await _supabase_admin_request(
        "POST", "admin/generate_link", {"type": "magiclink", "email": email},
        failure="Could not connect the extension. Try again.",
    )
    token_hash = link.get("hashed_token")
    # generate_link looks the account up by email: never hand out a code for anyone else.
    if link.get("id") != str(user.id) or not isinstance(token_hash, str) or not token_hash:
        logger.error("auth.extension_link_invalid", extra={"user_id": str(user.id)})
        raise HTTPException(status_code=503, detail="Could not connect the extension. Try again.")
    logger.info("auth.extension_connect", extra={"user_id": str(user.id)})
    analytics.capture(user.id, "extension_connected")
    return {"token_hash": token_hash}


async def _supabase_admin_request(
    method: str,
    path: str,
    payload: dict[str, object] | None = None,
    *,
    failure: str = "Could not complete account deletion.",
) -> dict[str, object]:
    if not settings.supabase_url or not settings.supabase_secret_key:
        raise HTTPException(status_code=503, detail="Account management is not configured.")
    headers = {"apikey": settings.supabase_secret_key}
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(10, connect=3)) as client:
            body = {} if payload is None else {"json": payload}
            response = await client.request(method, f"{settings.supabase_url.rstrip('/')}/auth/v1/{path}", headers=headers, **body)
        if response.is_error:
            raise HTTPException(status_code=503, detail=failure)
        return response.json() if response.content else {}
    except httpx.HTTPError as error:
        logger.exception("auth.admin_unavailable")
        raise HTTPException(status_code=503, detail=failure) from error


async def _cancel_paid_subscription(user_id: UUID) -> None:
    """Deleting the user cascades away our record of their membership, and later webhooks then
    match nobody, so a renewing membership must be cancelled at the provider first. If that
    fails the account is kept: deleting it would leave the user billed with no way to stop it."""
    async with get_system_session(user_id) as session:
        sub = await session.get(Subscription, user_id)
        renewing = (
            sub is not None and sub.provider and sub.provider_subscription_id
            and sub.status in ("active", "past_due") and not sub.cancel_at_period_end
        )
        target = (sub.provider, sub.provider_subscription_id) if renewing else None
    if target is None:
        return
    try:
        await get_provider(target[0]).cancel_subscription(target[1])
    except PaymentError as error:
        logger.warning("auth.account_deletion_cancel_failed", extra={"user_id": str(user_id), "code": error.code})
        raise HTTPException(
            status_code=502,
            detail="We could not cancel your subscription, so your account was not deleted. Try again in a minute.",
        ) from error
    logger.info("auth.subscription_cancelled_for_deletion", extra={"user_id": str(user_id)})


# How many cloud files are deleted at once while an account is removed.
_CLOUD_DELETE_CONCURRENCY = 8


async def _delete_cloud_files(user_id: UUID) -> None:
    """Removes the user's PDFs from cloud storage. This must happen before the user is deleted:
    the cascade removes the rows that say which files are theirs. If any file cannot be removed
    the account is kept, so nothing is left behind unnoticed.

    Every PDF's key is tried, not only recorded uploads: an upload that was never confirmed
    leaves a file with no `storage_key`. Deleting a file that does not exist succeeds.
    """
    async with get_user_session(user_id) as db:
        rows = (await db.execute(
            select(PdfContent.file_sha256, PdfContent.storage_key).where(PdfContent.user_id == user_id)
        )).all()
    keys = {pdf_storage_key(user_id, sha) for sha, _ in rows} | {stored for _, stored in rows if stored}
    failure = HTTPException(
        status_code=502,
        detail="We could not delete your saved PDF files, so your account was not deleted. Try again in a minute.",
    )
    if not is_r2_configured():
        # Nothing was ever uploaded unless a row says so.
        if any(stored for _, stored in rows):
            logger.error("auth.account_deletion_storage_unconfigured", extra={"user_id": str(user_id)})
            raise failure
        return
    limit = asyncio.Semaphore(_CLOUD_DELETE_CONCURRENCY)

    async def remove(key: str) -> bool:
        async with limit:
            return await delete_r2_object(key)

    results = list(await asyncio.gather(*(remove(key) for key in sorted(keys))))
    results.append(await delete_r2_prefix(voice_prefix(user_id)))  # the voice of kept whiteboard lessons
    if not all(results):
        logger.warning(
            "auth.account_deletion_files_failed",
            extra={"user_id": str(user_id), "failed": results.count(False), "total": len(results)},
        )
        raise failure


async def _remember_usage(user: AuthenticatedUser) -> None:
    """The counters go with the account, so what was spent is noted first, and that the address
    had its trial; otherwise deleting and signing up again would reset the free plan."""
    email = user.claims.get("email")
    if not isinstance(email, str) or not email.strip():
        return
    now = datetime.now(UTC)
    async with get_system_session(user.id) as session:
        await remember_usage(session, user.id, email, now)
        await remember_trial(session, email_hash(email), now)


# Deleting an account needs a Google sign-in this recent. Only "oauth" counts: the extension's
# sessions come from a one-time code ("otp") that any signed-in website session can ask for, so
# counting it would let an old session approve its own deletion.
REAUTH_WINDOW_SECONDS = 300
REAUTH_METHOD = "oauth"


def signed_in_recently(claims: dict[str, object], now: float) -> bool:
    """Reads Supabase's `amr` claim: how and when this session was authenticated. A token
    refresh keeps the original timestamps, so only a new sign-in moves them."""
    methods = claims.get("amr")
    if not isinstance(methods, list):
        return False
    return any(
        isinstance(entry, dict)
        and entry.get("method") == REAUTH_METHOD
        and isinstance(entry.get("timestamp"), (int, float))
        and now - entry["timestamp"] <= REAUTH_WINDOW_SECONDS
        for entry in methods
    )


@router.delete("/account", status_code=status.HTTP_204_NO_CONTENT)
async def delete_account(
    request: DeleteAccountRequest,
    user: AuthenticatedUser = Depends(get_current_user),
) -> None:
    # 403, not 401: the session is valid, so the client must not treat this as being signed out.
    if not signed_in_recently(user.claims, datetime.now(UTC).timestamp()):
        raise HTTPException(status_code=403, detail="Sign in with Google again to confirm deleting your account.")
    await _cancel_paid_subscription(user.id)
    await _delete_cloud_files(user.id)
    await _remember_usage(user)
    await _supabase_admin_request("DELETE", f"admin/users/{user.id}")
    logger.info("auth.account_deleted", extra={"user_id": str(user.id)})
    analytics.capture(user.id, "account_deleted")
