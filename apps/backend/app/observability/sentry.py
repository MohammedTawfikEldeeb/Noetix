"""Sentry error tracking with PII scrubbing and client-error filtering."""

from __future__ import annotations

import logging
from typing import Any
from uuid import UUID

import sentry_sdk
from fastapi import HTTPException
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.config.settings import settings
from app.services.billing.errors import BillingError

logger = logging.getLogger(__name__)

_SENSITIVE_HEADERS = {
    "authorization",
    "cookie",
    "x-webhook-signature",
    "webhook-signature",
    "x-api-key",
    "apikey",
}


def _before_send(event: dict[str, Any], hint: dict[str, Any]) -> dict[str, Any] | None:
    """Drop expected 4xx/billing errors and scrub sensitive request headers before sending."""
    exc_info = hint.get("exc_info")
    if isinstance(exc_info, tuple) and len(exc_info) >= 2:
        exc = exc_info[1]
        if isinstance(exc, BillingError):
            return None
        if isinstance(exc, (HTTPException, StarletteHTTPException)) and exc.status_code < 500:
            return None

    request_data = event.get("request")
    if isinstance(request_data, dict):
        headers = request_data.get("headers")
        if isinstance(headers, dict):
            for key in list(headers.keys()):
                if str(key).lower() in _SENSITIVE_HEADERS:
                    headers[key] = "[Filtered]"

    return event


def init_sentry() -> None:
    """Initialize Sentry SDK only in production when `SENTRY_DSN` is configured."""
    if not settings.is_production or not settings.sentry_dsn:
        return
    try:
        sentry_sdk.init(
            dsn=settings.sentry_dsn,
            environment=settings.environment,
            release=settings.sentry_release or settings.app_version,
            send_default_pii=False,
            traces_sample_rate=settings.sentry_traces_sample_rate,
            before_send=_before_send,
        )
    except Exception:
        logger.warning("sentry.init_failed", exc_info=True)


def set_sentry_user(user_id: str | UUID | None) -> None:
    """Bind or clear the active user UUID on the current Sentry scope (no PII)."""
    try:
        sentry_sdk.set_user({"id": str(user_id)} if user_id is not None else None)
    except Exception:
        logger.debug("sentry.set_user_failed", exc_info=True)


def capture_exception(error: BaseException, *, tags: dict[str, str] | None = None) -> None:
    """Capture an exception in an isolated scope with optional tags."""
    try:
        with sentry_sdk.new_scope() as scope:
            if tags:
                for key, value in tags.items():
                    scope.set_tag(key, value)
            sentry_sdk.capture_exception(error)
    except Exception:
        logger.debug("sentry.capture_failed", exc_info=True)
