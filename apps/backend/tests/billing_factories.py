"""Builders for catalog objects, so a test states only the field it is about."""

from decimal import Decimal

from app.services.billing.registry import Catalog, ModelSpec, PlanSpec, Quota
from app.services.billing.pricing import ModelPricing

PRICE = ModelPricing(input_per_million=Decimal(1), output_per_million=Decimal(2))


def pricing(output: float = 2, inp: float = 1) -> ModelPricing:
    return ModelPricing(input_per_million=Decimal(str(inp)), output_per_million=Decimal(str(output)))


def model(
    model_id: str,
    *,
    active: bool = True,
    tier: str = "basic",
    order: int = 0,
    provider: str = "qwen",
    price: ModelPricing | None = None,
    description: str | None = None,
    context_window: int | None = None,
) -> ModelSpec:
    return ModelSpec(
        id=model_id,
        display_name=model_id.title(),
        provider=provider,
        provider_model_id=model_id,
        description=description,
        context_window=context_window,
        max_output_tokens=None,
        pricing=price or PRICE,
        capabilities=(),
        is_active=active,
        tier=tier,
        sort_order=order,
    )


def quotas(**caps: object) -> dict[str, Quota]:
    """`quotas(basic_summaries=(3, "day"), chat_messages=20, highlights=None)`.

    A bare number means a monthly cap; None means unlimited; a pair sets the period.
    """
    out: dict[str, Quota] = {}
    for key, value in caps.items():
        if isinstance(value, tuple):
            out[key] = Quota(key, value[0], value[1])
        else:
            out[key] = Quota(key, value, "total" if key in ("highlights", "notes") else "month")
    return out


def plan(
    plan_id: str,
    order: int = 0,
    default: str | None = None,
    *,
    price_usd: float | None = None,
    price_egp: float | None = None,
    badge: str | None = None,
    active: bool = True,
    description: str | None = None,
    features: dict | None = None,
    **caps: object,
) -> PlanSpec:
    return PlanSpec(
        id=plan_id,
        name=plan_id.title(),
        description=description,
        price_egp_monthly=None if price_egp is None else Decimal(str(price_egp)),
        default_model_id=default,
        sort_order=order,
        is_active=active,
        price_usd_monthly=None if price_usd is None else Decimal(str(price_usd)),
        limits=quotas(**caps),
        badge=badge,
        features=features or {},
    )


def catalog(models: dict | None = None, plans: dict | None = None, plan_models: dict | None = None, **kwargs) -> Catalog:
    return Catalog(
        models=models or {},
        plans=plans or {},
        plan_models={key: frozenset(value) for key, value in (plan_models or {}).items()},
        **kwargs,
    )
