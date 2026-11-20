from __future__ import annotations

import logging
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.security import AuthenticatedUser, get_authenticated_db, get_current_user, session_hash, token_expiration
from app.config.settings import settings
from app.db.models import Profile, RevokedAuthSession, UserPreference
from app.db.session import get_user_session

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
    ai_training_opt_out: bool | None = None
    telemetry_sharing: bool | None = None


DEFAULT_PREFERENCES: dict[str, object] = {
    "language": "auto",
    "video_summary_type": "detailed",
    "webpage_summary_type": "detailed",
    "auto_open_youtube": True,
    "default_tab": "summary",
    "ai_training_opt_out": True,
    "telemetry_sharing": False,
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
        "ai_training_opt_out": preference.ai_training_opt_out,
        "telemetry_sharing": preference.telemetry_sharing,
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
        "avatar_url": profile.avatar_url,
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
    if request.ai_training_opt_out is not None:
        preference.ai_training_opt_out = request.ai_training_opt_out
    if request.telemetry_sharing is not None:
        preference.telemetry_sharing = request.telemetry_sharing
    await db.flush()
    return _preferences_payload(preference)


@router.post("/session")
async def record_login_event(user: AuthenticatedUser = Depends(get_current_user)) -> dict[str, str]:
    app_metadata = user.claims.get("app_metadata")
    auth_method = app_metadata.get("provider") if isinstance(app_metadata, dict) else "unknown"
    if auth_method not in {"google", "phone"}:
        auth_method = "unknown"
    logger.info("auth.login", extra={"user_id": str(user.id), "auth_method": auth_method})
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


async def _supabase_admin_request(method: str, path: str) -> dict[str, object]:
    if not settings.supabase_url or not settings.supabase_secret_key:
        raise HTTPException(status_code=503, detail="Account management is not configured.")
    headers = {"apikey": settings.supabase_secret_key}
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(10, connect=3)) as client:
            response = await client.request(method, f"{settings.supabase_url.rstrip('/')}/auth/v1/{path}", headers=headers)
        if response.is_error:
            raise HTTPException(status_code=503, detail="Could not complete account deletion.")
        return response.json() if response.content else {}
    except httpx.HTTPError as error:
        logger.exception("auth.admin_unavailable")
        raise HTTPException(status_code=503, detail="Could not complete account deletion.") from error


@router.delete("/account", status_code=status.HTTP_204_NO_CONTENT)
async def delete_account(
    request: DeleteAccountRequest,
    user: AuthenticatedUser = Depends(get_current_user),
) -> None:
    auth_time = int(user.claims.get("auth_time", 0))
    if datetime.now(UTC).timestamp() - auth_time > 300:
        raise HTTPException(status_code=401, detail="Reauthenticate before deleting your account.")
    await _supabase_admin_request("DELETE", f"admin/users/{user.id}")
    logger.info("auth.account_deleted", extra={"user_id": str(user.id)})
