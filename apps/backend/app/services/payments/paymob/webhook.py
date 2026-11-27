"""Paymob Egypt Transaction Processed callback authentication (HMAC-SHA512, stdlib only)."""

import hashlib
import hmac
import json
from collections.abc import Mapping
from typing import Any

from app.services.payments.base import InvalidWebhookError, WebhookDelivery


def _val(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value)


def compute_hmac(obj: Mapping[str, Any], secret: str) -> str:
    """Compute Paymob's SHA-512 HMAC over the 20 ordered Transaction Processed fields."""
    order = obj.get("order")
    order_dict = order if isinstance(order, Mapping) else {}
    source_data = obj.get("source_data")
    source_dict = source_data if isinstance(source_data, Mapping) else {}

    concatenated = "".join([
        _val(obj.get("amount_cents")),
        _val(obj.get("created_at")),
        _val(obj.get("currency")),
        _val(obj.get("error_occured")),
        _val(obj.get("has_parent_transaction")),
        _val(obj.get("id")),
        _val(obj.get("integration_id")),
        _val(obj.get("is_3d_secure")),
        _val(obj.get("is_auth")),
        _val(obj.get("is_capture")),
        _val(obj.get("is_refunded")),
        _val(obj.get("is_standalone_payment")),
        _val(obj.get("is_voided")),
        _val(order_dict.get("id")),
        _val(obj.get("owner")),
        _val(obj.get("pending")),
        _val(source_dict.get("pan")),
        _val(source_dict.get("sub_type")),
        _val(source_dict.get("type")),
        _val(obj.get("success")),
    ])
    return hmac.new(secret.encode("utf-8"), concatenated.encode("utf-8"), hashlib.sha512).hexdigest()


def _transaction_state(obj: Mapping[str, Any]) -> str:
    if obj.get("is_voided") is True:
        return "voided"
    if obj.get("is_refunded") is True:
        return "refunded"
    if obj.get("pending") is True:
        return "pending"
    if obj.get("success") is True and obj.get("error_occured") is not True:
        return "paid"
    return "failed"


def verify_delivery(
    body: bytes,
    headers: Mapping[str, str],
    query_params: Mapping[str, str],
    secret: str,
) -> WebhookDelivery:
    """Authenticate a Paymob Transaction Processed webhook and extract a composite delivery id."""
    try:
        payload = json.loads(body)
    except ValueError as error:
        raise InvalidWebhookError("Webhook body is not JSON.") from error
    if not isinstance(payload, dict):
        raise InvalidWebhookError("Webhook body must be a JSON object.")

    lowered_query = {key.lower(): value for key, value in query_params.items()}
    provided_hmac = lowered_query.get("hmac") or payload.get("hmac")
    if not isinstance(provided_hmac, str) or not provided_hmac.strip():
        raise InvalidWebhookError("Missing Paymob HMAC signature.")

    if payload.get("type") != "TRANSACTION" or not isinstance(payload.get("obj"), dict):
        raise InvalidWebhookError("Webhook payload is not a valid Paymob TRANSACTION event.")

    obj = payload["obj"]
    expected_hmac = compute_hmac(obj, secret)
    if not hmac.compare_digest(expected_hmac.lower(), provided_hmac.strip().lower()):
        raise InvalidWebhookError("Webhook signature does not match.")

    tx_id = obj.get("id")
    if tx_id is None or str(tx_id).strip() == "":
        raise InvalidWebhookError("Paymob transaction has no id.")

    tx_id_str = str(tx_id).strip()
    state = _transaction_state(obj)
    delivery_id = f"txn:{tx_id_str}:{state}"[:64]
    return WebhookDelivery(
        id=delivery_id,
        type=f"transaction.{state}",
        payload=payload,
        object_id=tx_id_str,
    )
