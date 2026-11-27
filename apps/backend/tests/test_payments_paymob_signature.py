import json

import pytest

from app.services.payments.base import InvalidWebhookError
from app.services.payments.paymob.webhook import compute_hmac, verify_delivery

SECRET = "test-paymob-hmac-secret-123"


def _tx_obj(**overrides):
    obj = {
        "id": 987654321,
        "pending": False,
        "amount_cents": 29900,
        "success": True,
        "is_auth": False,
        "is_capture": False,
        "is_standalone_payment": True,
        "is_voided": False,
        "is_refunded": False,
        "is_3d_secure": True,
        "integration_id": 4851234,
        "has_parent_transaction": False,
        "created_at": "2026-12-01T10:15:30.000000",
        "currency": "EGP",
        "error_occured": False,
        "owner": 302852,
        "order": {"id": 554433},
        "source_data": {"pan": "2346", "sub_type": None, "type": "card"},
    }
    obj.update(overrides)
    return obj


def _payload(**overrides):
    return {"type": "TRANSACTION", "obj": _tx_obj(**overrides)}


def test_valid_hmac_in_query_params_and_body_are_accepted():
    body_dict = _payload()
    sig = compute_hmac(body_dict["obj"], SECRET)
    raw = json.dumps(body_dict).encode()

    delivery = verify_delivery(raw, {}, {"hmac": sig.upper()}, SECRET)
    assert delivery.id == "txn:987654321:paid"
    assert delivery.type == "transaction.paid"
    assert delivery.object_id == "987654321"

    body_with_sig = dict(body_dict, hmac=sig)
    delivery2 = verify_delivery(json.dumps(body_with_sig).encode(), {}, {}, SECRET)
    assert delivery2.id == "txn:987654321:paid"


@pytest.mark.parametrize(
    "overrides, expected_state",
    [
        ({"is_refunded": True}, "refunded"),
        ({"is_voided": True}, "voided"),
        ({"pending": True, "success": False}, "pending"),
        ({"success": False}, "failed"),
        ({"error_occured": True}, "failed"),
    ],
)
def test_composite_delivery_id_separates_transaction_states(overrides, expected_state):
    body_dict = _payload(**overrides)
    sig = compute_hmac(body_dict["obj"], SECRET)
    delivery = verify_delivery(json.dumps(body_dict).encode(), {}, {"hmac": sig}, SECRET)
    assert delivery.id == f"txn:987654321:{expected_state}"
    assert delivery.type == f"transaction.{expected_state}"


def test_tampered_amount_or_wrong_hmac_is_rejected():
    body_dict = _payload()
    sig = compute_hmac(body_dict["obj"], SECRET)

    with pytest.raises(InvalidWebhookError):
        verify_delivery(json.dumps(body_dict).encode(), {}, {"hmac": "0" * 128}, SECRET)

    tampered = _payload(amount_cents=100)
    with pytest.raises(InvalidWebhookError):
        verify_delivery(json.dumps(tampered).encode(), {}, {"hmac": sig}, SECRET)


@pytest.mark.parametrize(
    "raw, query",
    [
        (b"not-json", {"hmac": "abc"}),
        (json.dumps({"type": "TRANSACTION", "obj": _tx_obj()}).encode(), {}),
        (json.dumps({"type": "OTHER", "obj": _tx_obj()}).encode(), {"hmac": "abc"}),
        (json.dumps({"type": "TRANSACTION"}).encode(), {"hmac": "abc"}),
    ],
)
def test_malformed_or_unsigned_deliveries_raise_invalid_webhook(raw, query):
    with pytest.raises(InvalidWebhookError):
        verify_delivery(raw, {}, query, SECRET)


def test_missing_transaction_id_is_rejected():
    body_dict = _payload(id=None)
    sig = compute_hmac(body_dict["obj"], SECRET)
    with pytest.raises(InvalidWebhookError):
        verify_delivery(json.dumps(body_dict).encode(), {}, {"hmac": sig}, SECRET)
