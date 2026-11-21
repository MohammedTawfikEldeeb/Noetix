"""Whop webhook authentication (the Standard Webhooks scheme, stdlib only).

Headers: webhook-id, webhook-timestamp (unix seconds), webhook-signature ("v1,<base64>", several
separated by spaces). The signature is base64(HMAC-SHA256(key, "<id>.<timestamp>.<raw body>")).

Whop's docs say the `ws_...` secret must not be altered but do not say whether the HMAC key is
its literal bytes or the base64 decoding of what follows the prefix (the Standard Webhooks
norm). Both are derived from the same secret, so accepting either lets nobody in who lacks it.
Once one is confirmed against a real delivery, the other can be dropped.
"""

import base64
import binascii
import hashlib
import hmac
import json
import time
from collections.abc import Iterator, Mapping

from app.services.payments.base import InvalidWebhookError, WebhookDelivery

TOLERANCE_SECONDS = 300
_PREFIXES = ("whsec_", "ws_")


def _candidate_keys(secret: str) -> Iterator[bytes]:
    yield secret.encode("utf-8")
    body = secret
    for prefix in _PREFIXES:
        if secret.startswith(prefix):
            body = secret[len(prefix):]
            break
    try:
        yield base64.b64decode(body, validate=True)
    except (binascii.Error, ValueError):
        pass


def sign(secret_key: bytes, message_id: str, timestamp: str, body: bytes) -> str:
    digest = hmac.new(secret_key, f"{message_id}.{timestamp}.".encode() + body, hashlib.sha256).digest()
    return base64.b64encode(digest).decode()


def verify_delivery(
    body: bytes, headers: Mapping[str, str], secret: str, now: float | None = None
) -> WebhookDelivery:
    lowered = {key.lower(): value for key, value in headers.items()}
    message_id = lowered.get("webhook-id")
    timestamp = lowered.get("webhook-timestamp")
    signatures = lowered.get("webhook-signature")
    if not (message_id and timestamp and signatures):
        raise InvalidWebhookError("Missing webhook signature headers.")
    try:
        sent_at = int(timestamp)
    except ValueError as error:
        raise InvalidWebhookError("Malformed webhook timestamp.") from error
    if abs((now if now is not None else time.time()) - sent_at) > TOLERANCE_SECONDS:
        raise InvalidWebhookError("Webhook timestamp is outside the allowed window.")

    provided = [part.split(",", 1)[1] for part in signatures.split() if part.startswith("v1,")]
    matched = any(
        hmac.compare_digest(sign(key, message_id, timestamp, body), candidate)
        for key in _candidate_keys(secret)
        for candidate in provided
    )
    if not matched:
        raise InvalidWebhookError("Webhook signature does not match.")

    try:
        payload = json.loads(body)
    except ValueError as error:
        raise InvalidWebhookError("Webhook body is not JSON.") from error
    if not isinstance(payload, dict) or not isinstance(payload.get("type"), str):
        raise InvalidWebhookError("Webhook body has no event type.")
    return WebhookDelivery(id=message_id, type=payload["type"], payload=payload)
