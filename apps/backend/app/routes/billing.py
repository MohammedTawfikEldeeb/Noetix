from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select

from app.auth.security import AuthenticatedUser, get_current_user, get_optional_user
from app.config.settings import settings
from app.db.models import UsageEvent
from app.db.session import get_system_session, get_user_session
from app.services.llm.speed import model_speed
from app.services.billing.entitlements import default_model
from app.services.billing.fx import egp_per_usd, egp_price
from app.db.models import CreditEvent
from app.services.billing import credits
from app.services.billing.presentation import FEATURE_COPY, QUOTA_COPY, build_plan_cards, credit_pricing, quota_text
from app.services.billing.quotas import QUOTA_KEYS, quotas_for
from app.services.billing.registry import Catalog, ModelSpec, catalog_cache
from app.services.billing.subscriptions import current_period, effective_plan_id, get_subscription, has_paid_access
from app.services.billing.trial import is_trial, trial_days_left
from app.services.payments.cancellation import can_cancel_renewal

router = APIRouter(tags=["billing"])


def _plan_ref(catalog: Catalog, plan_id: str | None) -> dict[str, str] | None:
    return {"id": plan_id, "name": catalog.plans[plan_id].name} if plan_id and plan_id in catalog.plans else None


def _locked(catalog: Catalog, plan_id: str, model: ModelSpec) -> bool:
    return model.id not in catalog.plan_models.get(plan_id, frozenset())


def _model_payload(catalog: Catalog, plan_id: str, model: ModelSpec, default_id: str | None) -> dict[str, object]:
    locked = _locked(catalog, plan_id, model)
    required = catalog.required_plan(model.id) if locked else None
    return {
        "id": model.id,
        "display_name": model.display_name,
        "provider": model.provider,
        "description": model.description,
        "context_window": model.context_window,
        "capabilities": list(model.capabilities),
        "tier": model.tier,
        # "fast" starts answering right away, "thinking" reasons first; null when not timed.
        "speed": model_speed(model.provider_model_id),
        "is_premium": model.is_premium,
        "is_default": model.id == default_id,
        "locked": locked,
        "required_plan": _plan_ref(catalog, required),
        # Every model spends the one credits balance.
        "quota_key": "credits",
        # The model's multiplier: an action on it costs the action's price times this.
        "credits": catalog.credits_for(model),
    }


@router.get("/models")
async def list_models(user: AuthenticatedUser | None = Depends(get_optional_user)) -> dict[str, object]:
    """Every active model with its lock state and tier for the caller's plan. Display only:
    the backend re-checks entitlement and quota on every AI request."""
    now = datetime.now(timezone.utc)
    if user:
        async with get_user_session(user.id) as session:
            catalog = await catalog_cache.get(session)
            plan_id = effective_plan_id(await get_subscription(session, user.id), now)
    else:
        async with get_system_session() as session:
            catalog = await catalog_cache.get(session)
        plan_id = "free"
    active = sorted((m for m in catalog.models.values() if m.is_active), key=lambda m: m.sort_order)
    default_id = default_model(catalog, plan_id).id if catalog.entitled(plan_id) else None
    plan = catalog.plan(plan_id)
    return {
        "plan": {"id": plan.id, "name": plan.name},
        "default": default_id,
        "models": [_model_payload(catalog, plan_id, m, default_id) for m in active],
    }


@router.get("/plans")
async def list_plans() -> dict[str, object]:
    """Public plan catalog for the pricing page: price, every per-feature limit with the
    wording to show it, the models each allowance buys, and the included features."""
    async with get_system_session() as session:
        catalog = await catalog_cache.get(session)
    egp_mode = "local_pass" if settings.payments_provider_egp == "paymob" else "card_subscription"
    return {
        "plans": build_plan_cards(catalog, await egp_per_usd()),
        "egp_mode": egp_mode,
        "credits": {**credit_pricing(), "welcome": catalog.welcome_credits, "welcome_days": catalog.welcome_credit_days},
    }


@router.get("/billing/me")
async def billing_overview(user: AuthenticatedUser = Depends(get_current_user)) -> dict[str, object]:
    """The user's plan and subscription status. What they may still do is /billing/entitlements."""
    now = datetime.now(timezone.utc)
    async with get_user_session(user.id) as session:
        catalog = await catalog_cache.get(session)
        subscription = await get_subscription(session, user.id)
    plan_id = effective_plan_id(subscription, now)
    plan = catalog.plan(plan_id)
    period = current_period(subscription, now)
    return {
        "plan": {
            "id": plan.id,
            "name": plan.name,
            "description": plan.description,
            "price_usd_monthly": float(plan.price_usd_monthly) if plan.price_usd_monthly is not None else None,
            "price_egp_monthly": egp_price(plan.price_usd_monthly, await egp_per_usd()),
        },
        # The trial is not a subscription anyone pays for or manages.
        "subscription": None
        if subscription is None or is_trial(subscription)
        else {"provider": subscription.provider, "manage_url": subscription.provider_manage_url},
        "trial": {"ends_at": subscription.current_period_end.isoformat(), "days_left": days_left}
        if subscription is not None and (days_left := trial_days_left(subscription, now)) is not None
        else None,
        "status": subscription.status if subscription else "active",
        "cancel_at_period_end": bool(subscription and subscription.cancel_at_period_end),
        "can_cancel": can_cancel_renewal(subscription),
        "auto_renew": bool(
            subscription
            and has_paid_access(subscription, now)
            and subscription.status != "cancelled"
            and not subscription.cancel_at_period_end
        ),
        "period_start": period.start.isoformat(),
        "period_end": period.end.isoformat(),
    }


@router.get("/billing/entitlements")
async def billing_entitlements(user: AuthenticatedUser = Depends(get_current_user)) -> dict[str, object]:
    """Everything the user may still do this period: one row per metered feature with the cap,
    what is used, what is left and when it resets, plus the boolean features.

    Both the web app and the extension render from this, so no client hard-codes a plan number.
    """
    async with get_user_session(user.id) as session:
        quotas = await quotas_for(session, user.id)
        snapshot = await quotas.snapshot()
        catalog, plan_id = quotas.catalog, quotas.plan_id
        plan = quotas.plan
        rows = []
        for key in QUOTA_KEYS:
            state = snapshot[key]
            copy = QUOTA_COPY.get(key, {"label": key, "noun": key})
            rows.append({
                "key": key,
                "label": copy["label"],
                "noun": copy["noun"],
                "text": quota_text(plan.quota(key)),
                **state,
                "required_plan": _plan_ref(
                    catalog, catalog.plan_with_room(plan_id, key, int(state["used"] or 0))
                )
                if not state["unlimited"] and (state["remaining"] or 0) <= 0
                else None,
            })
        balance = (await credits.balance(quotas)).payload()
    return {
        "plan": {"id": plan.id, "name": plan.name},
        "credits": {**balance, **credit_pricing()},
        "quotas": rows,
        "features": [
            {
                "key": key,
                "label": label,
                "included": plan.allows(key),
                "required_plan": _plan_ref(catalog, catalog.plan_with_feature(plan_id, key))
                if not plan.allows(key)
                else None,
            }
            for key, label in FEATURE_COPY.items()
        ],
    }


@router.get("/billing/credits/history")
async def credit_history(
    limit: int = Query(30, ge=1, le=100),
    before: datetime | None = None,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, object]:
    """Every credit spent and added, newest first. Pass the last item's `created_at` as `before`
    for the next page."""
    async with get_user_session(user.id) as session:
        query = select(CreditEvent).where(CreditEvent.user_id == user.id)
        if before is not None:
            query = query.where(CreditEvent.created_at < before)
        rows = list((await session.scalars(query.order_by(CreditEvent.created_at.desc()).limit(limit + 1))).all())
        catalog = await catalog_cache.get(session)
    page = rows[:limit]
    return {
        "items": [
            {
                "id": str(row.id),
                "created_at": row.created_at.isoformat(),
                "kind": row.kind,
                "amount": row.amount,
                "route": row.route,
                "model": catalog.models[row.model_id].display_name if row.model_id in catalog.models else row.model_id,
            }
            for row in page
        ],
        "has_more": len(rows) > limit,
    }


@router.get("/billing/usage")
async def billing_usage(
    limit: int = Query(50, ge=1, le=100),
    before: datetime | None = None,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, object]:
    """Newest first. Pass the last item's `created_at` as `before` for the next page."""
    async with get_user_session(user.id) as session:
        query = select(UsageEvent).where(UsageEvent.user_id == user.id, UsageEvent.event_type == "ai_request")
        if before is not None:
            query = query.where(UsageEvent.created_at < before)
        rows = list((await session.scalars(query.order_by(UsageEvent.created_at.desc()).limit(limit + 1))).all())
    page = rows[:limit]
    return {
        "items": [
            {
                "id": str(row.id),
                "created_at": row.created_at.isoformat(),
                "route": row.route,
                "model": row.model_id,
                "tier": row.tier,
                "status": row.status,
                "input_tokens": row.input_tokens,
                "output_tokens": row.output_tokens,
            }
            for row in page
        ],
        "has_more": len(rows) > limit,
    }
