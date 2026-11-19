from __future__ import annotations

import logging
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

import httpx
import phonenumbers
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.security import AuthenticatedUser, get_authenticated_db, get_current_user, session_hash, token_expiration
from app.auth.rate_limit import limit_otp_requests
from app.config.settings import settings
from app.db.models import IntegrationConnection, Profile, RevokedAuthSession, UserPreference
from app.db.session import get_user_session
from app.services.integrations.notion_oauth import notion_request, page_title
from app.services.integrations.token_crypto import decrypt_token

logger = logging.getLogger("noetix.auth")
router = APIRouter(prefix="/auth", tags=["auth"])


class PhoneOtpRequest(BaseModel):
    phone: str = Field(min_length=3, max_length=40)
    captcha_token: str | None = Field(default=None, max_length=4096)


class PhoneOtpVerifyRequest(PhoneOtpRequest):
    token: str = Field(pattern=r"^\d{4,10}$")


class DeleteAccountRequest(BaseModel):
    confirmation: Literal["DELETE"]


class OutputLanguagePreference(BaseModel):
    language: Literal["auto", "en", "ar", "ar-SA", "ar-EG", "es", "fr", "de", "pt", "hi", "ja", "ko", "zh"] | None = None
    default_summary_type: Literal["quick", "detailed", "transcript"] | None = None
    default_export_format: Literal["markdown", "txt", "obsidian", "notion"] | None = None
    auto_open_youtube: bool | None = None
    default_tab: Literal["summary", "transcript", "notes", "chat"] | None = None
    obsidian_vault_path: str | None = None
    obsidian_timestamps: bool | None = None
    obsidian_metadata: bool | None = None
    obsidian_tag_style: Literal["camelCase", "hyphenated", "spaced"] | None = None
    ai_training_opt_out: bool | None = None
    telemetry_sharing: bool | None = None


def normalize_phone(value: str) -> str:
    try:
        phone = phonenumbers.parse(value, None)
    except phonenumbers.NumberParseException as error:
        raise HTTPException(status_code=422, detail="Enter a valid phone number with its country code.") from error
    if not phonenumbers.is_valid_number(phone):
        raise HTTPException(status_code=422, detail="Enter a valid phone number with its country code.")
    return phonenumbers.format_number(phone, phonenumbers.PhoneNumberFormat.E164)


def _supabase_headers() -> dict[str, str]:
    if not settings.supabase_url or not settings.supabase_publishable_key:
        raise HTTPException(status_code=503, detail="Supabase Auth is not configured.")
    return {"apikey": settings.supabase_publishable_key, "Content-Type": "application/json"}


async def _auth_request(
    path: str,
    payload: dict[str, object],
    *,
    method: str = "POST",
    access_token: str | None = None,
) -> dict[str, object]:
    headers = _supabase_headers()
    if access_token:
        headers["Authorization"] = f"Bearer {access_token}"
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(10, connect=3)) as client:
            response = await client.request(method, f"{settings.supabase_url.rstrip('/')}/auth/v1/{path}", headers=headers, json=payload)
        if response.is_error:
            logger.warning("auth.provider_rejected", extra={"provider_status": response.status_code})
            if response.status_code == 429:
                raise HTTPException(status_code=429, detail="Too many sign-in attempts. Wait before trying again.")
            raise HTTPException(status_code=400, detail="Phone verification could not be completed. Check the number or code and try again.")
        return response.json() if response.content else {}
    except httpx.HTTPError as error:
        logger.warning("auth.provider_unavailable", extra={"auth_provider": "supabase"})
        raise HTTPException(status_code=503, detail="Phone sign-in is temporarily unavailable.") from error


@router.post("/phone/otp", status_code=status.HTTP_202_ACCEPTED)
async def send_phone_otp(request: PhoneOtpRequest, http_request: Request) -> dict[str, str]:
    phone = normalize_phone(request.phone)
    if settings.supabase_captcha_required and not request.captcha_token:
        raise HTTPException(status_code=422, detail="Complete the CAPTCHA challenge first.")
    await limit_otp_requests(http_request, phone)
    logger.info("auth.otp_requested", extra={"request_id": getattr(http_request.state, "request_id", None)})
    payload: dict[str, object] = {
        "phone": phone,
        "create_user": True,
    }
    if request.captcha_token:
        payload["gotrue_meta_security"] = {"captcha_token": request.captcha_token}
    await _auth_request("otp", payload)
    return {"status": "sent"}


@router.post("/phone/verify")
async def verify_phone_otp(request: PhoneOtpVerifyRequest, http_request: Request) -> dict[str, object]:
    phone = normalize_phone(request.phone)
    if settings.supabase_captcha_required and not request.captcha_token:
        raise HTTPException(status_code=422, detail="Complete the CAPTCHA challenge first.")
    await limit_otp_requests(http_request, phone, verification=True)
    payload: dict[str, object] = {
        "phone": phone,
        "token": request.token,
        "type": "sms",
    }
    if request.captcha_token:
        payload["gotrue_meta_security"] = {"captcha_token": request.captcha_token}
    payload = await _auth_request("verify", payload)
    # Tokens are returned only to the caller and are never logged or persisted by this API.
    logger.info("auth.login", extra={"auth_method": "phone"})
    return payload


@router.post("/phone/link", status_code=status.HTTP_202_ACCEPTED)
async def send_phone_link_otp(
    request: PhoneOtpRequest,
    http_request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, str]:
    phone = normalize_phone(request.phone)
    if settings.supabase_captcha_required and not request.captcha_token:
        raise HTTPException(status_code=422, detail="Complete the CAPTCHA challenge first.")
    await limit_otp_requests(http_request, phone)
    payload: dict[str, object] = {"phone": phone}
    if request.captcha_token:
        payload["gotrue_meta_security"] = {"captcha_token": request.captcha_token}
    await _auth_request("user", payload, method="PUT", access_token=user.access_token)
    logger.info("auth.phone_link_requested", extra={"user_id": str(user.id)})
    return {"status": "sent"}


@router.post("/phone/link/verify")
async def verify_phone_link_otp(
    request: PhoneOtpVerifyRequest,
    http_request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, object]:
    phone = normalize_phone(request.phone)
    if settings.supabase_captcha_required and not request.captcha_token:
        raise HTTPException(status_code=422, detail="Complete the CAPTCHA challenge first.")
    await limit_otp_requests(http_request, phone, verification=True)
    payload: dict[str, object] = {"phone": phone, "token": request.token, "type": "phone_change"}
    if request.captcha_token:
        payload["gotrue_meta_security"] = {"captcha_token": request.captcha_token}
    result = await _auth_request("verify", payload, access_token=user.access_token)
    logger.info("auth.phone_linked", extra={"user_id": str(user.id)})
    return result


@router.get("/me")
async def get_me(
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    profile = await db.get(Profile, user.id)
    if profile is None:
        raise HTTPException(status_code=401, detail="Account profile is not available.")
    preference = await db.get(UserPreference, user.id)
    notion_connection = await db.scalar(select(IntegrationConnection).where(
        IntegrationConnection.user_id == user.id,
        IntegrationConnection.provider == "notion",
        IntegrationConnection.status == "active",
    ))
    notion_data: dict[str, object] = {
        "connected": notion_connection is not None,
        "workspace_name": notion_connection.workspace_name if notion_connection else None,
        "target_page_id": notion_connection.target_page_id if notion_connection else None,
        "target_page_name": notion_connection.target_page_name if notion_connection else None,
        "pages": [],
    }
    if notion_connection is not None:
        try:
            payload: dict[str, object] = {"filter": {"property": "object", "value": "page"}, "page_size": 100}
            result = await asyncio.wait_for(
                notion_request(decrypt_token(notion_connection.encrypted_access_token), "POST", "search", payload=payload),
                timeout=4.0,
            )
            notion_data["pages"] = [
                {"id": str(page["id"]), "title": page_title(page), "url": str(page.get("url", ""))}
                for page in result.get("results", [])
                if isinstance(page, dict) and page.get("id")
            ]
        except Exception as e:
            logger.warning("auth.me_notion_pages_failed", extra={"error": str(e)})

    return {
        "id": str(user.id),
        "display_name": profile.display_name,
        "avatar_url": profile.avatar_url,
        "created_at": profile.created_at.isoformat(),
        "preferences": {
            "default_summary_type": preference.default_summary_type if preference else "detailed",
            "default_export_format": preference.default_export_format if preference else "markdown",
            "language": preference.language if preference else None,
            "auto_open_youtube": preference.auto_open_youtube if preference and preference.auto_open_youtube is not None else True,
            "default_tab": preference.default_tab if preference else "summary",
            "obsidian_vault_path": preference.obsidian_vault_path if preference else "Knowledge/Noetix-Sync",
            "obsidian_timestamps": preference.obsidian_timestamps if preference and preference.obsidian_timestamps is not None else True,
            "obsidian_metadata": preference.obsidian_metadata if preference and preference.obsidian_metadata is not None else True,
            "obsidian_tag_style": preference.obsidian_tag_style if preference else "hyphenated",
            "ai_training_opt_out": preference.ai_training_opt_out if preference and preference.ai_training_opt_out is not None else True,
            "telemetry_sharing": preference.telemetry_sharing if preference and preference.telemetry_sharing is not None else False,
        },
        "integrations": {
            "notion": notion_data,
        },
    }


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
    if request.default_summary_type is not None:
        preference.default_summary_type = request.default_summary_type
    if request.default_export_format is not None:
        preference.default_export_format = request.default_export_format
    if request.auto_open_youtube is not None:
        preference.auto_open_youtube = request.auto_open_youtube
    if request.default_tab is not None:
        preference.default_tab = request.default_tab
    if request.obsidian_vault_path is not None:
        preference.obsidian_vault_path = request.obsidian_vault_path.strip() or "Knowledge/Noetix-Sync"
    if request.obsidian_timestamps is not None:
        preference.obsidian_timestamps = request.obsidian_timestamps
    if request.obsidian_metadata is not None:
        preference.obsidian_metadata = request.obsidian_metadata
    if request.obsidian_tag_style is not None:
        preference.obsidian_tag_style = request.obsidian_tag_style
    if request.ai_training_opt_out is not None:
        preference.ai_training_opt_out = request.ai_training_opt_out
    if request.telemetry_sharing is not None:
        preference.telemetry_sharing = request.telemetry_sharing
    await db.flush()
    return {
        "language": request.language or (preference.language or "auto"),
        "default_summary_type": preference.default_summary_type,
        "default_export_format": preference.default_export_format,
        "auto_open_youtube": preference.auto_open_youtube,
        "default_tab": preference.default_tab,
        "obsidian_vault_path": preference.obsidian_vault_path,
        "obsidian_timestamps": preference.obsidian_timestamps,
        "obsidian_metadata": preference.obsidian_metadata,
        "obsidian_tag_style": preference.obsidian_tag_style,
        "ai_training_opt_out": preference.ai_training_opt_out,
        "telemetry_sharing": preference.telemetry_sharing,
    }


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
