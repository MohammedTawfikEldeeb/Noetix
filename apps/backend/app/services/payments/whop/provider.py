"""Whop as a payment provider: hosted checkout, webhook verification and reconciliation reads."""

import logging
from collections.abc import Mapping
from typing import Any

import httpx

from app.config.settings import settings
from app.services.billing.registry import Catalog
from app.services.payments.base import (
    CheckoutRequest,
    CheckoutSession,
    CreditPurchase,
    IgnoredEvent,
    PaymentError,
    ResolvedEvent,
    WebhookDelivery,
)
from app.services.payments.whop import mapper
from app.services.payments.whop.webhook import verify_delivery

logger = logging.getLogger(__name__)

TIMEOUT = httpx.Timeout(10.0, connect=5.0)


def _will_not_renew(membership: dict[str, Any]) -> bool:
    return bool(membership.get("cancel_at_period_end")) or membership.get("status") in {"canceled", "expired", "completed"}


class WhopProvider:
    name = "whop"
    supports_reconciliation = True
    supports_period_end_cancel = True

    def __init__(
        self,
        api_key: str | None = None,
        account_id: str | None = None,
        webhook_secret: str | None = None,
        plan_variants: Mapping[str, str] | None = None,
        credit_packs: Mapping[str, str] | None = None,
        api_base: str | None = None,
        api_version_date: str | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
    ):
        self.api_key = api_key if api_key is not None else settings.whop_api_key
        self.account_id = account_id if account_id is not None else settings.whop_account_id
        self.webhook_secret = webhook_secret if webhook_secret is not None else settings.whop_webhook_secret
        self.plan_variants = dict(plan_variants if plan_variants is not None else settings.whop_plan_variants)
        self.credit_packs = dict(credit_packs if credit_packs is not None else settings.whop_credit_packs)
        self.api_base = (api_base or settings.whop_api_base).rstrip("/")
        self.api_version_date = api_version_date or settings.whop_api_version_date
        self._transport = transport

    @property
    def plan_by_variant(self) -> dict[str, str]:
        return {variant: plan for plan, variant in self.plan_variants.items()}

    @property
    def pack_by_variant(self) -> dict[str, str]:
        return {variant: pack for pack, variant in self.credit_packs.items()}

    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.api_key}", "Api-Version-Date": self.api_version_date}

    async def _request(self, method: str, path: str, *, missing_ok: bool = False, **kwargs: Any) -> dict[str, Any]:
        if not self.api_key:
            raise PaymentError("payments_not_configured", "Payments are not configured.", 503)
        try:
            async with httpx.AsyncClient(timeout=TIMEOUT, transport=self._transport) as client:
                response = await client.request(method, f"{self.api_base}{path}", headers=self._headers(), **kwargs)
        except httpx.HTTPError as error:
            logger.warning("Whop %s %s unreachable: %r", method, path, error)
            raise PaymentError("payment_provider_unreachable", "The payment provider could not be reached.", 502) from error
        if missing_ok and response.status_code == 404:
            return {}
        if response.status_code >= 400:
            logger.warning("Whop %s %s -> %s: %s", method, path, response.status_code, response.text[:500])
            raise PaymentError("payment_provider_error", "The payment provider rejected the request.", 502)
        try:
            body = response.json()
        except ValueError as error:
            raise PaymentError("payment_provider_error", "The payment provider sent an unreadable reply.", 502) from error
        return body if isinstance(body, dict) else {}

    async def create_checkout(self, request: CheckoutRequest) -> CheckoutSession:
        variant_id = self.plan_variants.get(request.plan_id)
        if not variant_id:
            raise PaymentError("plan_not_purchasable", "This plan cannot be purchased online.", 400)
        return await self._checkout(
            variant_id, request, {"noetix_user_id": str(request.user_id), "noetix_plan_id": request.plan_id}
        )

    async def create_pack_checkout(self, request: CheckoutRequest) -> CheckoutSession:
        """A one-time checkout for a credit pack; `request.plan_id` is the pack id."""
        variant_id = self.credit_packs.get(request.plan_id)
        if not variant_id:
            raise PaymentError("pack_not_purchasable", "This credit pack cannot be bought right now.", 400)
        return await self._checkout(
            variant_id, request, {"noetix_user_id": str(request.user_id), "noetix_pack_id": request.plan_id}
        )

    async def _checkout(self, variant_id: str, request: CheckoutRequest, metadata: dict[str, str]) -> CheckoutSession:
        if not self.account_id:
            raise PaymentError("payments_not_configured", "Payments are not configured.", 503)
        # The buyer is identified by metadata set here, on the server. Client-supplied metadata
        # could be edited by anyone, so the browser only ever receives the resulting URL.
        payload: dict[str, Any] = {"account_id": self.account_id, "variant_id": variant_id, "metadata": metadata}
        # Whop refuses the whole checkout (400) for a non-https redirect, which is what local
        # development has (http://localhost). Without it the buyer stays on Whop's own
        # confirmation page; production always has https (production_config_problems).
        if request.success_url.startswith("https://"):
            payload["redirect_url"] = request.success_url
        body = await self._request("POST", "/checkout_configurations", json=payload)
        url = body.get("purchase_url")
        if not isinstance(url, str) or not url.startswith("https://"):
            raise PaymentError("payment_provider_error", "The payment provider returned no checkout link.", 502)
        return CheckoutSession(provider=self.name, checkout_url=url, plan_id=request.plan_id)

    def is_configured(self) -> bool:
        return bool(self.api_key and self.account_id)

    def verify_webhook(
        self, body: bytes, headers: Mapping[str, str], query_params: Mapping[str, str] | None = None
    ) -> WebhookDelivery:
        if not self.webhook_secret:
            raise PaymentError("payments_not_configured", "Payments are not configured.", 503)
        return verify_delivery(body, headers, self.webhook_secret)

    def to_credit_purchase(self, delivery: WebhookDelivery) -> CreditPurchase | None:
        return mapper.to_credit_purchase(delivery, self.pack_by_variant)

    def to_event(self, delivery: WebhookDelivery, catalog: Catalog) -> ResolvedEvent:
        data = delivery.payload.get("data")
        if isinstance(data, dict) and mapper.is_pack_membership(data, self.pack_by_variant):
            raise IgnoredEvent("A credit pack's membership carries no plan change.")
        resolved = mapper.to_event(delivery, self.plan_by_variant)
        plan_id = resolved.event.plan_id
        if plan_id is not None and plan_id not in catalog.plans:
            raise IgnoredEvent(f"Plan '{plan_id}' is not in the catalog.")
        return resolved

    async def fetch_state(self, provider_subscription_id: str, catalog: Catalog) -> ResolvedEvent:
        data = await self._request("GET", f"/memberships/{provider_subscription_id}")
        resolved = mapper.membership_to_event(data, activated=False, plan_by_variant=self.plan_by_variant)
        plan_id = resolved.event.plan_id
        if plan_id is not None and plan_id not in catalog.plans:
            raise IgnoredEvent(f"Plan '{plan_id}' is not in the catalog.")
        return resolved

    async def cancel_at_period_end(self, provider_subscription_id: str) -> None:
        """Stop renewing; what is paid for stays usable. Returns only once Whop confirms it."""
        path = f"/memberships/{provider_subscription_id}"
        try:
            # Without this flag Whop ends the membership at once.
            data = await self._request("POST", f"{path}/cancel", json={"cancel_at_period_end": True})
        except PaymentError as refused:
            # Whop does not say how it answers for one that is already ending (cancelled on
            # their site, say). What matters is whether it will renew.
            if not _will_not_renew(await self._request("GET", path)):
                raise refused
            return
        if not _will_not_renew(data):
            raise PaymentError("payment_provider_error", "The payment provider did not confirm the cancellation.", 502)

    async def cancel_subscription(self, provider_subscription_id: str) -> None:
        # No cancel_at_period_end: the membership ends now, so nothing renews after the
        # account (and with it our record of the membership) is gone.
        await self._request("POST", f"/memberships/{provider_subscription_id}/cancel", json={}, missing_ok=True)
