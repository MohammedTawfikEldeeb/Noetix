"""Async Resend REST API client and Supabase Auth user contact lookup."""

from __future__ import annotations

import logging
from uuid import UUID

import httpx

from app.config.settings import settings
from app.utils.http import shared_client

logger = logging.getLogger(__name__)

RESEND_EMAILS_URL = "https://api.resend.com/emails"
_TIMEOUT = httpx.Timeout(5.0, connect=2.0)


async def send_email(
    *,
    to: str,
    subject: str,
    html: str,
    text: str,
    idempotency_key: str | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
) -> bool:
    """Send a transactional email via Resend. Never raises; returns False on skip or failure."""
    api_key = (settings.resend_api_key or "").strip()
    if not api_key:
        logger.debug("email.skipped_unconfigured", extra={"subject": subject})
        return False

    payload: dict[str, object] = {
        "from": settings.email_from_address,
        "to": [to],
        "subject": subject,
        "html": html,
        "text": text,
    }
    if settings.email_reply_to:
        payload["reply_to"] = settings.email_reply_to

    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    if idempotency_key:
        headers["Idempotency-Key"] = idempotency_key[:256]

    try:
        if transport is not None:
            async with httpx.AsyncClient(transport=transport, timeout=_TIMEOUT) as client:
                response = await client.post(RESEND_EMAILS_URL, headers=headers, json=payload)
        else:
            client = shared_client("resend", timeout=_TIMEOUT)
            response = await client.post(RESEND_EMAILS_URL, headers=headers, json=payload)

        if response.is_error:
            logger.warning(
                "email.send_rejected",
                extra={"status_code": response.status_code, "subject": subject},
            )
            return False
        return True
    except Exception:
        logger.warning("email.send_failed", extra={"subject": subject}, exc_info=True)
        return False


async def lookup_user_contact(
    user_id: UUID,
    *,
    transport: httpx.AsyncBaseTransport | None = None,
) -> tuple[str | None, str | None]:
    """Fetch `(email, display_name)` from Supabase Auth Admin API without raising."""
    if not settings.supabase_url or not settings.supabase_secret_key:
        return None, None

    url = f"{settings.supabase_url.rstrip('/')}/auth/v1/admin/users/{user_id}"
    headers = {
        "apikey": settings.supabase_secret_key,
        "Authorization": f"Bearer {settings.supabase_secret_key}",
    }
    try:
        if transport is not None:
            async with httpx.AsyncClient(transport=transport, timeout=_TIMEOUT) as client:
                response = await client.get(url, headers=headers)
        else:
            client = shared_client("supabase_auth", timeout=_TIMEOUT)
            response = await client.get(url, headers=headers)

        if response.is_error:
            logger.warning("email.contact_lookup_rejected", extra={"status_code": response.status_code})
            return None, None

        data = response.json() if response.content else {}
        email = data.get("email") if isinstance(data, dict) else None
        meta = data.get("user_metadata") if isinstance(data, dict) else None
        display_name = None
        if isinstance(meta, dict):
            raw_name = meta.get("full_name") or meta.get("name")
            if isinstance(raw_name, str) and raw_name.strip():
                display_name = raw_name.strip()
        return (email.strip() if isinstance(email, str) and email.strip() else None), display_name
    except Exception:
        logger.warning("email.contact_lookup_failed", exc_info=True)
        return None, None
