"""The contract a payment provider implements.

Billing code (plans, quotas, entitlements) never learns who is paying: a provider only turns
its own webhooks into `SubscriptionEvent`s and starts checkouts. Adding another provider
(for example an Egyptian card/wallet processor) means one new package plus an entry in
`registry.PROVIDERS`; nothing in `services/billing` changes.
"""

import uuid
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Protocol

from app.services.billing.registry import Catalog
from app.services.billing.subscriptions import SubscriptionEvent


class PaymentError(Exception):
    """A provider call failed or the provider is not configured. `status_code` is what we answer with."""

    def __init__(self, code: str, message: str, status_code: int):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


class InvalidWebhookError(Exception):
    """The delivery could not be authenticated."""


class IgnoredEvent(Exception):
    """A valid delivery that carries no plan change (or one we cannot act on). The reason is logged."""


@dataclass(frozen=True)
class CheckoutRequest:
    user_id: uuid.UUID
    plan_id: str
    success_url: str
    currency: str = "USD"
    plan_name: str | None = None
    amount_minor: int | None = None
    customer_email: str | None = None
    customer_name: str | None = None
    customer_phone: str | None = None


@dataclass(frozen=True)
class CheckoutSession:
    provider: str
    checkout_url: str
    plan_id: str


@dataclass(frozen=True)
class WebhookDelivery:
    """An authenticated webhook: its unique delivery id, type and parsed JSON body."""

    id: str
    type: str
    payload: dict[str, Any]
    object_id: str | None = None


@dataclass(frozen=True)
class CreditPurchase:
    """A credit pack paid for (`refunded` False) or refunded. `payment_id` is the provider's id
    of the payment, which makes the credits it adds count once however often it is delivered."""

    payment_id: str
    pack_id: str | None
    user_id: uuid.UUID | None
    refunded: bool = False


@dataclass(frozen=True)
class ResolvedEvent:
    event: SubscriptionEvent
    user_id: uuid.UUID | None  # None: the provider could not say who, look up by the ids below
    provider_customer_id: str | None = None
    manage_url: str | None = None


class PaymentProvider(Protocol):
    name: str
    supports_reconciliation: bool
    supports_period_end_cancel: bool

    async def create_checkout(self, request: CheckoutRequest) -> CheckoutSession: ...

    def verify_webhook(
        self, body: bytes, headers: Mapping[str, str], query_params: Mapping[str, str] = ...
    ) -> WebhookDelivery:
        """Authenticate and parse. Raises InvalidWebhookError."""
        ...

    def to_event(self, delivery: WebhookDelivery, catalog: Catalog) -> ResolvedEvent:
        """The lifecycle change this delivery means. Raises IgnoredEvent when there is none."""
        ...

    async def fetch_state(self, provider_subscription_id: str, catalog: Catalog) -> ResolvedEvent:
        """Current state straight from the provider, for reconciliation after missed webhooks."""
        ...

    async def cancel_at_period_end(self, provider_subscription_id: str) -> None:
        """Stop renewing, keeping access until the paid period ends. Only when
        `supports_period_end_cancel`."""
        ...

    async def cancel_subscription(self, provider_subscription_id: str) -> None:
        """Stop all future charges now (the account is being deleted). Already gone is fine."""
        ...
