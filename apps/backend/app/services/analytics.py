"""Non-blocking PostHog analytics wrapper for server-side product event tracking."""

from __future__ import annotations

import logging
from uuid import UUID

from posthog import Posthog

from app.config.settings import settings

logger = logging.getLogger(__name__)

_client: Posthog | None = None


def init_analytics() -> None:
    """Initialize the PostHog client when `POSTHOG_API_KEY` is configured."""
    global _client
    if not settings.posthog_api_key:
        _client = None
        return
    try:
        _client = Posthog(project_api_key=settings.posthog_api_key, host=settings.posthog_host)
    except Exception:
        logger.warning("analytics.init_failed", exc_info=True)
        _client = None


def capture(distinct_id: str | UUID, event: str, properties: dict[str, object] | None = None) -> None:
    """Queue a product analytics event without blocking or failing the caller."""
    if _client is None:
        return
    try:
        _client.capture(
            distinct_id=str(distinct_id),
            event=event,
            properties=dict(properties) if properties else {},
        )
    except Exception:
        logger.warning("analytics.capture_failed", extra={"event": event}, exc_info=True)


def shutdown_analytics() -> None:
    """Flush pending analytics events and release the client on shutdown."""
    global _client
    client = _client
    _client = None
    if client is None:
        return
    try:
        client.shutdown()
    except Exception:
        logger.warning("analytics.shutdown_failed", exc_info=True)
