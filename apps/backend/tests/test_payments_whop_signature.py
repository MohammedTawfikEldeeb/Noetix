import base64
import json

import pytest

from app.services.payments.base import InvalidWebhookError
from app.services.payments.whop.webhook import TOLERANCE_SECONDS, sign, verify_delivery

SECRET_RAW = b"a-32-byte-long-signing-key-12345"
SECRET = "ws_" + base64.b64encode(SECRET_RAW).decode()
BODY = json.dumps({"id": "msg_1", "type": "membership.activated", "data": {"id": "mem_1"}}).encode()
NOW = 1_800_000_000


def headers(key: bytes = SECRET_RAW, message_id="msg_1", timestamp=NOW, body=BODY, prefix="v1,"):
    return {
        "webhook-id": message_id,
        "webhook-timestamp": str(timestamp),
        "webhook-signature": prefix + sign(key, message_id, str(timestamp), body),
    }


def test_a_correctly_signed_delivery_is_accepted_and_parsed():
    delivery = verify_delivery(BODY, headers(), SECRET, now=NOW)
    assert delivery.id == "msg_1" and delivery.type == "membership.activated"
    assert delivery.payload["data"]["id"] == "mem_1"


def test_the_key_may_be_the_decoded_secret_or_its_literal_text_until_whops_scheme_is_confirmed():
    assert verify_delivery(BODY, headers(key=SECRET.encode()), SECRET, now=NOW).id == "msg_1"
    assert verify_delivery(BODY, headers(key=SECRET_RAW), SECRET, now=NOW).id == "msg_1"


def test_header_names_are_case_insensitive():
    shouting = {key.upper(): value for key, value in headers().items()}
    assert verify_delivery(BODY, shouting, SECRET, now=NOW).id == "msg_1"


def test_a_body_changed_after_signing_is_rejected():
    with pytest.raises(InvalidWebhookError):
        verify_delivery(BODY.replace(b"mem_1", b"mem_2"), headers(), SECRET, now=NOW)


def test_a_signature_made_with_another_secret_is_rejected():
    with pytest.raises(InvalidWebhookError):
        verify_delivery(BODY, headers(key=b"some-other-secret-entirely-000000"), SECRET, now=NOW)


def test_old_and_future_timestamps_are_rejected_to_stop_replays():
    with pytest.raises(InvalidWebhookError):
        verify_delivery(BODY, headers(timestamp=NOW - TOLERANCE_SECONDS - 1), SECRET, now=NOW)
    with pytest.raises(InvalidWebhookError):
        verify_delivery(BODY, headers(timestamp=NOW + TOLERANCE_SECONDS + 1), SECRET, now=NOW)
    verify_delivery(BODY, headers(timestamp=NOW - TOLERANCE_SECONDS), SECRET, now=NOW)


def test_any_one_of_several_space_separated_signatures_may_match():
    good = headers()["webhook-signature"]
    several = {**headers(), "webhook-signature": f"v1,AAAA {good} v2,BBBB"}
    assert verify_delivery(BODY, several, SECRET, now=NOW).id == "msg_1"


@pytest.mark.parametrize("missing", ["webhook-id", "webhook-timestamp", "webhook-signature"])
def test_a_delivery_missing_any_signature_header_is_rejected(missing):
    partial = {key: value for key, value in headers().items() if key != missing}
    with pytest.raises(InvalidWebhookError):
        verify_delivery(BODY, partial, SECRET, now=NOW)


def test_a_non_numeric_timestamp_or_unversioned_signature_is_rejected():
    with pytest.raises(InvalidWebhookError):
        verify_delivery(BODY, {**headers(), "webhook-timestamp": "yesterday"}, SECRET, now=NOW)
    with pytest.raises(InvalidWebhookError):
        verify_delivery(BODY, headers(prefix=""), SECRET, now=NOW)


def test_a_correctly_signed_body_that_is_not_an_event_is_rejected():
    for body in (b"not json", b"[]", b'{"data": {}}'):
        with pytest.raises(InvalidWebhookError):
            verify_delivery(body, headers(body=body), SECRET, now=NOW)
