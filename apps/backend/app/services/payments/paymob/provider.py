"""Paymob Egypt as a payment provider: Intention API + Unified Checkout (30-day EGP passes)."""

import logging
import uuid
from collections.abc import Mapping, Sequence
from typing import Any
from urllib.parse import urlencode

import httpx

from app.config.settings import settings
from app.services.billing.registry import Catalog
from app.services.payments.base import (
    CheckoutRequest,
    CheckoutSession,
    IgnoredEvent,
    PaymentError,
    ResolvedEvent,
    WebhookDelivery,
)
from app.services.payments.paymob import mapper
from app.services.payments.paymob.webhook import verify_delivery

logger = logging.getLogger(__name__)

TIMEOUT = httpx.Timeout(10.0, connect=5.0)


def _split_name(full_name: str | None) -> tuple[str, str]:
    cleaned = (full_name or "").strip()
    if not cleaned:
        return "Noetix", "User"
    parts = cleaned.split(None, 1)
    first = parts[0][:60]
    last = parts[1][:60] if len(parts) > 1 and parts[1].strip() else "User"
    return first, last


class PaymobProvider:
    name = "paymob"
    supports_reconciliation = False
    supports_period_end_cancel = False  # one-time passes: nothing renews

    def __init__(
        self,
        secret_key: str | None = None,
        public_key: str | None = None,
        hmac_secret: str | None = None,
        integration_ids: Sequence[int] | None = None,
        api_base: str | None = None,
        api_public_base_url: str | None = None,
        pass_days: int | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
    ):
        self.secret_key = secret_key if secret_key is not None else settings.paymob_secret_key
        self.public_key = public_key if public_key is not None else settings.paymob_public_key
        self.hmac_secret = hmac_secret if hmac_secret is not None else settings.paymob_hmac_secret
        self.integration_ids = list(
            integration_ids if integration_ids is not None else settings.paymob_integration_ids
        )
        self.api_base = (api_base or settings.paymob_api_base).rstrip("/")
        self.api_public_base_url = (
            api_public_base_url if api_public_base_url is not None else settings.api_public_base_url
        )
        self.pass_days = pass_days if pass_days is not None else settings.paymob_pass_days
        self._transport = transport

    def is_configured(self) -> bool:
        return bool(self.secret_key and self.public_key and self.hmac_secret and self.integration_ids)

    async def _request(self, method: str, path: str, **kwargs: Any) -> dict[str, Any]:
        if not self.secret_key:
            raise PaymentError("payments_not_configured", "Payments are not configured.", 503)
        headers = {"Authorization": f"Token {self.secret_key}"}
        try:
            async with httpx.AsyncClient(timeout=TIMEOUT, transport=self._transport) as client:
                response = await client.request(method, f"{self.api_base}{path}", headers=headers, **kwargs)
        except httpx.HTTPError as error:
            logger.warning("Paymob %s %s unreachable: %r", method, path, error)
            raise PaymentError("payment_provider_unreachable", "The payment provider could not be reached.", 502) from error
        if response.status_code >= 400:
            logger.warning("Paymob %s %s -> %s: %s", method, path, response.status_code, response.text[:500])
            raise PaymentError("payment_provider_error", "The payment provider rejected the request.", 502)
        try:
            body = response.json()
        except ValueError as error:
            raise PaymentError("payment_provider_error", "The payment provider sent an unreadable reply.", 502) from error
        return body if isinstance(body, dict) else {}

    async def create_checkout(self, request: CheckoutRequest) -> CheckoutSession:
        if not (self.secret_key and self.public_key and self.integration_ids):
            raise PaymentError("payments_not_configured", "Payments are not configured.", 503)
        if not request.amount_minor or request.amount_minor <= 0:
            raise PaymentError(
                "fx_rate_unavailable",
                "EGP pricing is temporarily unavailable. Please try again in a moment.",
                503,
            )

        first_name, last_name = _split_name(request.customer_name)
        plan_label = request.plan_name or request.plan_id.capitalize()
        payload: dict[str, Any] = {
            "amount": request.amount_minor,
            "currency": "EGP",
            "payment_methods": self.integration_ids,
            "items": [
                {
                    "name": f"Noetix {plan_label} ({self.pass_days}-day pass)",
                    "amount": request.amount_minor,
                    "description": f"{self.pass_days}-day access to Noetix {plan_label}",
                    "quantity": 1,
                }
            ],
            "billing_data": {
                "first_name": first_name,
                "last_name": last_name,
                "email": request.customer_email or "billing@noetixhub.com",
                "phone_number": request.customer_phone or "+201000000000",
                "apartment": "NA",
                "floor": "NA",
                "street": "NA",
                "building": "NA",
                "shipping_method": "NA",
                "postal_code": "NA",
                "city": "Cairo",
                "country": "EG",
                "state": "Cairo",
            },
            "special_reference": f"noetix:{request.plan_id}:{uuid.uuid4().hex}",
            "extras": {
                "noetix_user_id": str(request.user_id),
                "noetix_plan_id": request.plan_id,
                "expected_amount_cents": request.amount_minor,
            },
            "redirection_url": request.success_url,
        }
        if self.api_public_base_url:
            base = self.api_public_base_url.rstrip("/")
            payload["notification_url"] = f"{base}{settings.api_prefix}/billing/webhooks/paymob"

        body = await self._request("POST", "/v1/intention/", json=payload)
        client_secret = body.get("client_secret")
        if not isinstance(client_secret, str) or not client_secret.strip():
            raise PaymentError("payment_provider_error", "The payment provider returned no checkout link.", 502)

        checkout_url = f"{self.api_base}/unifiedcheckout/?" + urlencode(
            {"publicKey": self.public_key, "clientSecret": client_secret.strip()}
        )
        if not checkout_url.startswith("https://"):
            raise PaymentError("payment_provider_error", "The payment provider returned no checkout link.", 502)
        return CheckoutSession(provider=self.name, checkout_url=checkout_url, plan_id=request.plan_id)

    def verify_webhook(
        self, body: bytes, headers: Mapping[str, str], query_params: Mapping[str, str] | None = None
    ) -> WebhookDelivery:
        if not self.hmac_secret:
            raise PaymentError("payments_not_configured", "Payments are not configured.", 503)
        return verify_delivery(body, headers, query_params or {}, self.hmac_secret)

    def to_event(self, delivery: WebhookDelivery, catalog: Catalog) -> ResolvedEvent:
        resolved = mapper.to_event(delivery, pass_days=self.pass_days)
        plan_id = resolved.event.plan_id
        if plan_id is not None and plan_id not in catalog.plans:
            raise IgnoredEvent(f"Plan '{plan_id}' is not in the catalog.")
        return resolved

    async def fetch_state(self, provider_subscription_id: str, catalog: Catalog) -> ResolvedEvent:
        raise IgnoredEvent("Paymob passes do not auto-renew.")

    async def cancel_subscription(self, provider_subscription_id: str) -> None:
        return None
