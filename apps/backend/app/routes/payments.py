from datetime import datetime, timezone
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.auth.security import AuthenticatedUser, get_current_user
from app.config.settings import settings
from app.db.session import get_user_session
from app.schemas.errors import error_payload
from app.services.billing.errors import BillingError
from app.services.billing.registry import catalog_cache
from app.services.billing.subscriptions import effective_plan_id, get_subscription, has_paid_access
from app.services.payments.base import CheckoutRequest, InvalidWebhookError, PaymentError
from app.services.payments.registry import get_provider
from app.services.payments.webhooks import process_webhook

router = APIRouter(tags=["payments"])


class CheckoutBody(BaseModel):
    plan_id: str = Field(min_length=1, max_length=32)


def _payment_error(error: PaymentError) -> JSONResponse:
    return JSONResponse(status_code=error.status_code, content=error_payload(error.code, error.message, retryable=error.status_code >= 500))


@router.post("/billing/checkout")
async def start_checkout(body: CheckoutBody, user: AuthenticatedUser = Depends(get_current_user)):
    """Create a hosted checkout for a paid plan and return where to send the browser."""
    now = datetime.now(timezone.utc)
    async with get_user_session(user.id) as session:
        catalog = await catalog_cache.get(session)
        sub = await get_subscription(session, user.id)
        current = effective_plan_id(sub, now)
    # Someone whose paid plan is still renewing must change it through their subscription:
    # a second checkout would start a second membership and bill them twice.
    renewing = bool(sub and has_paid_access(sub, now) and sub.status != "cancelled" and not sub.cancel_at_period_end)
    plan = catalog.plans.get(body.plan_id)
    if plan is None or not plan.is_active:
        raise BillingError("unknown_plan", "That plan does not exist.", 404)
    if not plan.price_usd_monthly:
        raise BillingError("plan_not_purchasable", "The free plan does not need a payment.", 400)
    if renewing and body.plan_id == current:
        raise BillingError("already_on_plan", "You are already on this plan.", 409)
    if renewing:
        raise BillingError("already_subscribed", "You already have an active subscription. Change plans from your subscription page.", 409)

    success_url = f"{settings.web_app_base_url.rstrip('/')}/account/billing?" + urlencode({"checkout": "success", "plan": plan.id})
    try:
        session_ = await get_provider().create_checkout(CheckoutRequest(user_id=user.id, plan_id=plan.id, success_url=success_url))
    except PaymentError as error:
        return _payment_error(error)
    return {"provider": session_.provider, "checkout_url": session_.checkout_url, "plan_id": session_.plan_id}


@router.post("/billing/webhooks/{provider_name}")
async def receive_webhook(provider_name: str, request: Request):
    """Public, server-to-server. Authenticity comes from the signature, never from a login."""
    try:
        provider = get_provider(provider_name)
        delivery = provider.verify_webhook(await request.body(), request.headers)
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
