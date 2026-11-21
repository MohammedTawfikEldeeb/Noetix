from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select

from app.auth.security import AuthenticatedUser, get_current_user, get_optional_user
from app.db.models import Highlight, Note, UsageEvent
from app.db.session import get_system_session, get_user_session
from app.services.billing.entitlements import default_model
from app.services.billing.ledger import CreditLedger
from app.services.billing.presentation import build_plan_cards
from app.services.billing.pricing import CREDIT_SCALE, credits_for_usage
from app.services.billing.registry import Catalog, ModelSpec, catalog_cache
from app.services.billing.subscriptions import current_period, effective_plan_id, get_subscription, refresh_credits
from app.services.llm.base import TokenUsage

router = APIRouter(tags=["billing"])

# A reference request (a long video summary) so models can be compared in the picker.
TYPICAL_REQUEST = TokenUsage(input_tokens=20_000, output_tokens=1_000)
FEATURE_KEYS = ("export_obsidian", "export_notion")


def _plan_ref(catalog: Catalog, plan_id: str | None) -> dict[str, str] | None:
    return {"id": plan_id, "name": catalog.plans[plan_id].name} if plan_id else None


def credits(micro: int) -> float:
    return round(micro / CREDIT_SCALE, 2)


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
        "is_premium": model.is_premium,
        "is_default": model.id == default_id,
        "locked": locked,
        "required_plan": {"id": required, "name": catalog.plans[required].name} if required else None,
        "credits_per_typical_request": credits(credits_for_usage(model.pricing, TYPICAL_REQUEST, catalog.rates)),
    }


@router.get("/models")
async def list_models(user: AuthenticatedUser | None = Depends(get_optional_user)) -> dict[str, object]:
    """Every active model with its lock state for the caller's plan. Display only: the
    backend re-checks entitlement on every AI request."""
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
    """Public plan catalog for the pricing page: price in USD, allowances, caps and model access."""
    async with get_system_session() as session:
        catalog = await catalog_cache.get(session)
    return {"plans": build_plan_cards(catalog)}


@router.get("/billing/me")
async def billing_overview(user: AuthenticatedUser = Depends(get_current_user)) -> dict[str, object]:
    now = datetime.now(timezone.utc)
    async with get_system_session(user.id) as session:
        catalog = await catalog_cache.get(session)
        ledger = CreditLedger(session)
        await ledger.lock_user(user.id)
        subscription = await get_subscription(session, user.id)
        plan_id = effective_plan_id(subscription, now)
        plan = catalog.plan(plan_id)
        period = current_period(subscription, now)
        await refresh_credits(ledger, user.id, plan, period, now)
        balance = await ledger.balance(user.id, now)
        premium_used = await ledger.premium_spent(user.id, period.start) if plan.premium_credit_cap is not None else None
        highlights_used = int(await session.scalar(select(func.count()).select_from(Highlight).where(Highlight.user_id == user.id)) or 0)
        notes_used = int(await session.scalar(select(func.count()).select_from(Note).where(Note.user_id == user.id)) or 0)
    return {
        "plan": {
            "id": plan.id,
            "name": plan.name,
            "price_usd_monthly": float(plan.price_usd_monthly) if plan.price_usd_monthly is not None else None,
            "price_egp_monthly": float(plan.price_egp_monthly) if plan.price_egp_monthly is not None else None,
        },
        "subscription": None
        if subscription is None
        else {"provider": subscription.provider, "manage_url": subscription.provider_manage_url},
        "limits": {
            "highlights": {"used": highlights_used, "limit": plan.limit("highlights")},
            "notes": {"used": notes_used, "limit": plan.limit("notes")},
        },
        "features": {key: plan.allows(key) for key in FEATURE_KEYS},
        "required_plans": {
            key: _plan_ref(catalog, catalog.plan_with_feature(plan_id, key)) for key in FEATURE_KEYS if not plan.allows(key)
        },
        "status": subscription.status if subscription else "active",
        "cancel_at_period_end": bool(subscription and subscription.cancel_at_period_end),
        "period_end": period.end.isoformat(),
        "credits": {"balance": credits(balance), "monthly_allowance": credits(plan.monthly_credits)},
        "premium": None
        if premium_used is None
        else {"used": credits(premium_used), "cap": credits(plan.premium_credit_cap or 0)},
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
                "status": row.status,
                "input_tokens": row.input_tokens,
                "output_tokens": row.output_tokens,
                "credits": credits(row.credits_charged),
            }
            for row in page
        ],
        "has_more": len(rows) > limit,
    }
