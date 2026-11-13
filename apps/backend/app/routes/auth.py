from __future__ import annotations

import logging
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

import httpx
import phonenumbers
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.security import AuthenticatedUser, get_authenticated_db, get_current_user, session_hash, token_expiration
from app.auth.rate_limit import limit_otp_requests
from app.config.settings import settings
from app.db.models import Profile, RevokedAuthSession, UserPreference
from app.db.session import get_user_session

logger = logging.getLogger("noetix.auth")
router = APIRouter(prefix="/auth", tags=["auth"])


class PhoneOtpRequest(BaseModel):
    phone: str = Field(min_length=3, max_length=40)
    captcha_token: str | None = Field(default=None, max_length=4096)


class PhoneOtpVerifyRequest(PhoneOtpRequest):
    token: str = Field(pattern=r"^\d{4,10}$")


class DeleteAccountRequest(BaseModel):
    confirmation: Literal["DELETE"]
    apple_access_token: str | None = Field(default=None, max_length=8192)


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
    return {
        "id": str(user.id),
        "display_name": profile.display_name,
        "avatar_url": profile.avatar_url,
        "created_at": profile.created_at.isoformat(),
        "preferences": {
            "default_summary_type": preference.default_summary_type if preference else "detailed",
            "default_export_format": preference.default_export_format if preference else "markdown",
            "language": preference.language if preference else None,
        },
    }


@router.post("/session")
async def record_login_event(user: AuthenticatedUser = Depends(get_current_user)) -> dict[str, str]:
    app_metadata = user.claims.get("app_metadata")
    auth_method = app_metadata.get("provider") if isinstance(app_metadata, dict) else "unknown"
    if auth_method not in {"google", "apple", "phone"}:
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


async def _revoke_apple_token(token: str) -> None:
    if not settings.apple_client_id or not settings.apple_client_secret:
        raise HTTPException(status_code=503, detail="Sign in with Apple revocation is not configured.")
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(10, connect=3)) as client:
            response = await client.post(
                "https://appleid.apple.com/auth/revoke",
                data={"client_id": settings.apple_client_id, "client_secret": settings.apple_client_secret, "token": token, "token_type_hint": "access_token"},
                headers={"Content-Type": "application/x-www-form-urlencoded"},
            )
        if response.is_error:
            raise HTTPException(status_code=503, detail="Could not revoke Sign in with Apple access.")
    except httpx.HTTPError as error:
        logger.exception("auth.apple_revocation_unavailable")
        raise HTTPException(status_code=503, detail="Could not revoke Sign in with Apple access.") from error


@router.delete("/account", status_code=status.HTTP_204_NO_CONTENT)
async def delete_account(
    request: DeleteAccountRequest,
    user: AuthenticatedUser = Depends(get_current_user),
) -> None:
    auth_time = int(user.claims.get("auth_time", 0))
    if datetime.now(UTC).timestamp() - auth_time > 300:
        raise HTTPException(status_code=401, detail="Reauthenticate before deleting your account.")
    supabase_user = await _supabase_admin_request("GET", f"admin/users/{user.id}")
    user_data = supabase_user.get("user", supabase_user)
    identities = user_data.get("identities") if isinstance(user_data, dict) else None
    if not isinstance(identities, list):
        raise HTTPException(status_code=503, detail="Could not verify account sign-in identities before deletion.")
    has_apple = any(isinstance(identity, dict) and identity.get("provider") == "apple" for identity in identities)
    if has_apple:
        if not request.apple_access_token:
            raise HTTPException(status_code=422, detail="Sign in with Apple again before deleting this account.")
        await _revoke_apple_token(request.apple_access_token)
    await _supabase_admin_request("DELETE", f"admin/users/{user.id}")
    logger.info("auth.account_deleted", extra={"user_id": str(user.id), "apple_identity": has_apple})
