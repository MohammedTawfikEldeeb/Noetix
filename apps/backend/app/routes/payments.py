from datetime import datetime, timezone
from typing import Literal
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.auth.security import AuthenticatedUser, get_current_user
from app.config.settings import settings
from app.db.models import Profile, Subscription
from app.db.session import get_system_session, get_user_session
from app.schemas.errors import error_payload
from app.services.billing.credits import PACKS_BY_ID
from app.services.billing.errors import BillingError
from app.services.billing.fx import egp_per_usd, egp_price
from app.services.billing.registry import DEFAULT_PLAN_ID, catalog_cache
from app.services.billing.subscriptions import (
    EventType,
    SubscriptionEvent,
    apply_event,
    effective_plan_id,
    get_subscription,
    has_paid_access,
    lock_user,
)
from app.services.billing.trial import is_trial
from app.services.payments.base import CheckoutRequest, InvalidWebhookError, PaymentError
from app.services.payments.cancellation import can_cancel_renewal
from app.services.payments.registry import get_provider, provider_name_for_currency
from app.services.payments.webhooks import process_webhook

router = APIRouter(tags=["payments"])


class CheckoutBody(BaseModel):
    plan_id: str = Field(min_length=1, max_length=32)
    currency: Literal["EGP", "USD"] | None = None


def _payment_error(error: PaymentError) -> JSONResponse:
    return JSONResponse(status_code=error.status_code, content=error_payload(error.code, error.message, retryable=error.status_code >= 500))


@router.post("/billing/checkout")
async def start_checkout(body: CheckoutBody, user: AuthenticatedUser = Depends(get_current_user)):
    """Create a hosted checkout for a paid plan and return where to send the browser."""
    now = datetime.now(timezone.utc)
    async with get_user_session(user.id) as session:
        catalog = await catalog_cache.get(session)
        sub = await get_subscription(session, user.id)
        profile = await session.get(Profile, user.id)
        current = effective_plan_id(sub, now)
    plan = catalog.plans.get(body.plan_id)
    if plan is None or not plan.is_active:
        raise BillingError("unknown_plan", "That plan does not exist.", 404)
    if not plan.price_usd_monthly:
        raise BillingError("plan_not_purchasable", "The free plan does not need a payment.", 400)
    # Early renewal: someone on a paid plan may buy the same plan again, or a dearer one, before
    # their period ends — typically because an allowance ran out. The new membership starts a
    # fresh billing period (which resets every allowance), and when its webhook lands the old
    # membership is cancelled so they are never billed for two (see payments.webhooks).
    # A cheaper plan while the current one still renews is a downgrade, not a renewal: that goes
    # through the subscription page so the time already paid for is not thrown away. A plan that
    # is already ending may be replaced by any plan, as before.
    renewing = bool(sub and has_paid_access(sub, now) and sub.status != "cancelled" and not sub.cancel_at_period_end)
    if renewing and current != DEFAULT_PLAN_ID:
        current_price = catalog.plan(current).price_usd_monthly or 0
        if plan.price_usd_monthly < current_price:
            raise BillingError(
                "downgrade_via_subscription",
                "To move to a cheaper plan, cancel your subscription first, then choose the new plan when your current period ends.",
                409,
            )

    query = {"checkout": "success", "plan": plan.id}
    # The trial is not a plan they bought, so buying from it is never a renewal.
    if sub is not None and has_paid_access(sub, now) and not is_trial(sub):
        # A renewal of the plan they already have does not change the plan id, so the billing
        # page cannot tell from the plan alone that the new membership has landed. It waits for
        # the period to move off this start instead (and then reloads the reset allowances).
        query["since"] = sub.current_period_start.isoformat()
    success_url = f"{settings.web_app_base_url.rstrip('/')}/account/billing?" + urlencode(query)
    try:
        provider = get_provider(provider_name_for_currency(body.currency))
    except PaymentError as error:
        return _payment_error(error)

    is_paymob = provider.name == "paymob"
    amount_minor: int | None = None
    currency = "EGP" if is_paymob else "USD"
    if is_paymob:
        rate = await egp_per_usd()
        egp_amount = egp_price(plan.price_usd_monthly, rate)
        if egp_amount is None:
            return _payment_error(
                PaymentError(
                    "fx_rate_unavailable",
                    "EGP pricing is temporarily unavailable. Please try again in a moment.",
                    503,
                )
            )
        amount_minor = int(round(egp_amount * 100))

    user_meta = user.claims.get("user_metadata")
    meta_name = user_meta.get("full_name") if isinstance(user_meta, dict) else None
    customer_name = (profile.display_name if profile else None) or (meta_name if isinstance(meta_name, str) else None)
    raw_email = user.claims.get("email")
    raw_phone = user.claims.get("phone")
    customer_email = raw_email if isinstance(raw_email, str) else None
    customer_phone = raw_phone if isinstance(raw_phone, str) else None

    try:
        session_ = await provider.create_checkout(
            CheckoutRequest(
                user_id=user.id,
                plan_id=plan.id,
                success_url=success_url,
                currency=currency,
                plan_name=plan.name,
                amount_minor=amount_minor,
                customer_email=customer_email,
                customer_name=customer_name,
                customer_phone=customer_phone,
            )
        )
    except PaymentError as error:
        return _payment_error(error)
    return {"provider": session_.provider, "checkout_url": session_.checkout_url, "plan_id": session_.plan_id}


class PackCheckoutBody(BaseModel):
    pack_id: str = Field(min_length=1, max_length=32)


@router.post("/billing/credits/checkout")
async def start_pack_checkout(body: PackCheckoutBody, user: AuthenticatedUser = Depends(get_current_user)):
    """Create a one-time checkout for a credit pack. Any plan, Free included, may buy one."""
    pack = PACKS_BY_ID.get(body.pack_id)
    if pack is None:
        raise BillingError("unknown_pack", "That credit pack does not exist.", 404)
    success_url = f"{settings.web_app_base_url.rstrip('/')}/account/billing?" + urlencode(
        {"checkout": "credits", "pack": pack.id}
    )
    raw_email = user.claims.get("email")
    try:
        provider = get_provider("whop")
        create = getattr(provider, "create_pack_checkout", None)
        if create is None:
            raise PaymentError("pack_not_purchasable", "This credit pack cannot be bought right now.", 400)
        session_ = await create(CheckoutRequest(
            user_id=user.id,
            plan_id=pack.id,
            success_url=success_url,
            plan_name=f"{pack.credits:,} credits",
            customer_email=raw_email if isinstance(raw_email, str) else None,
        ))
    except PaymentError as error:
        return _payment_error(error)
    return {"provider": session_.provider, "checkout_url": session_.checkout_url, "pack_id": pack.id}


@router.post("/billing/cancel")
async def cancel_renewal(user: AuthenticatedUser = Depends(get_current_user)):
    """Stop the caller's subscription from renewing. They keep it until the paid period ends."""
    now = datetime.now(timezone.utc)
    async with get_user_session(user.id) as session:
        sub = await get_subscription(session, user.id)
    if sub is not None and sub.cancel_at_period_end and has_paid_access(sub, now):
        return {"status": "cancelled", "access_until": sub.current_period_end.isoformat()}
    if sub is None or not can_cancel_renewal(sub):
        raise BillingError("nothing_to_cancel", "You have no subscription that renews.", 409)
    provider_name, membership_id = sub.provider, sub.provider_subscription_id
    access_until = sub.current_period_end
    try:
        await get_provider(provider_name).cancel_at_period_end(membership_id)
    except PaymentError as error:
        return _payment_error(error)
    # Record it now so the page is right at once; the provider's webhook says the same later.
    async with get_system_session(user.id) as session:
        catalog = await catalog_cache.get(session)
        await lock_user(session, user.id)
        stored = await session.get(Subscription, user.id, with_for_update=True)
        if stored is not None and (stored.provider, stored.provider_subscription_id) == (provider_name, membership_id):
            await apply_event(
                session, catalog, user.id,
                SubscriptionEvent(EventType.CANCELLED, provider=provider_name, provider_subscription_id=membership_id),
                now,
            )
    return {"status": "cancelled", "access_until": access_until.isoformat()}


@router.post("/billing/webhooks/{provider_name}")
async def receive_webhook(provider_name: str, request: Request):
    """Public, server-to-server. Authenticity comes from the signature, never from a login."""
    try:
        provider = get_provider(provider_name)
        delivery = provider.verify_webhook(await request.body(), request.headers, request.query_params)
    except PaymentError as error:
        return _payment_error(error)
    except InvalidWebhookError:
        return JSONResponse(status_code=401, content=error_payload("invalid_signature", "Webhook signature is invalid."))
    try:
        status = await process_webhook(provider, delivery, datetime.now(timezone.utc))
    except Exception:
        # 500 makes the provider retry; the failure and payload are stored in provider_events.
        return JSONResponse(status_code=500, content=error_payload("webhook_failed", "Could not process the event.", retryable=True))
    return {"status": status}
