"""Read-only, cached view of the model/plan catalog stored in the database."""

import time
from collections.abc import Callable
from dataclasses import dataclass, field
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import AiModel, BillingSetting, Plan, PlanModel
from app.services.billing.pricing import CreditRates, ModelPricing

CACHE_TTL_SECONDS = 60
DEFAULT_PLAN_ID = "free"
DEFAULT_MAX_OUTPUT_TOKENS = 4096


@dataclass(frozen=True)
class ModelSpec:
    id: str
    display_name: str
    provider: str
    provider_model_id: str
    description: str | None
    context_window: int | None
    max_output_tokens: int | None
    pricing: ModelPricing
    capabilities: tuple[str, ...]
    is_active: bool
    is_premium: bool
    sort_order: int


@dataclass(frozen=True)
class PlanSpec:
    id: str
    name: str
    description: str | None
    monthly_credits: int
    premium_credit_cap: int | None
    rollover_max: int
    price_egp_monthly: Decimal | None
    default_model_id: str | None
    sort_order: int
    is_active: bool
    price_usd_monthly: Decimal | None = None
    limits: dict = field(default_factory=dict)
    badge: str | None = None
    features: dict = field(default_factory=dict)

    def allows(self, feature: str) -> bool:
        return self.features.get(feature) is True

    def limit(self, key: str) -> int | None:
        """A plan cap, or None when the plan has no cap for it."""
        value = self.limits.get(key)
        return int(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None


@dataclass(frozen=True)
class Catalog:
    models: dict[str, ModelSpec]
    plans: dict[str, PlanSpec]
    plan_models: dict[str, frozenset[str]]
    rates: CreditRates
    default_max_output_tokens: int = DEFAULT_MAX_OUTPUT_TOKENS

    def plan(self, plan_id: str) -> PlanSpec:
        return self.plans.get(plan_id) or self.plans[DEFAULT_PLAN_ID]

    def entitled(self, plan_id: str) -> list[ModelSpec]:
        ids = self.plan_models.get(plan_id, frozenset())
        return sorted((m for m in self.models.values() if m.id in ids and m.is_active), key=lambda m: m.sort_order)

    def required_plan(self, model_id: str) -> str | None:
        """Cheapest active plan that includes the model, for upgrade prompts."""
        for plan in sorted(self.plans.values(), key=lambda p: p.sort_order):
            if plan.is_active and model_id in self.plan_models.get(plan.id, frozenset()):
                return plan.id
        return None

    def plan_with_feature(self, plan_id: str, feature: str) -> str | None:
        """Cheapest plan above this one that includes the feature."""
        current = self.plan(plan_id).sort_order
        for plan in sorted(self.plans.values(), key=lambda p: p.sort_order):
            if plan.is_active and plan.sort_order > current and plan.allows(feature):
                return plan.id
        return None

    def plan_with_room(self, plan_id: str, key: str, used: int) -> str | None:
        """Cheapest plan above this one whose cap for `key` still has room (or has none)."""
        current = self.plan(plan_id).sort_order
        for plan in sorted(self.plans.values(), key=lambda p: p.sort_order):
            if plan.is_active and plan.sort_order > current:
                limit = plan.limit(key)
                if limit is None or limit > used:
                    return plan.id
        return None

    def max_output_for(self, model: ModelSpec) -> int:
        return model.max_output_tokens or self.default_max_output_tokens


def build_catalog(
    models: list[AiModel],
    plans: list[Plan],
    plan_models: list[PlanModel],
    settings: dict[str, Decimal],
) -> Catalog:
    model_specs = {
        m.id: ModelSpec(
            id=m.id,
            display_name=m.display_name,
            provider=m.provider,
            provider_model_id=m.provider_model_id,
            description=m.description,
            context_window=m.context_window,
            max_output_tokens=m.max_output_tokens,
            pricing=ModelPricing(
                input_per_million=m.input_cost_per_million,
                output_per_million=m.output_cost_per_million,
                cache_read_per_million=m.cache_read_cost_per_million,
                cache_write_per_million=m.cache_write_cost_per_million,
                credit_multiplier=m.credit_multiplier,
            ),
            capabilities=tuple(m.capabilities or ()),
            is_active=m.is_active,
            is_premium=m.is_premium,
            sort_order=m.sort_order,
        )
        for m in models
    }
    plan_specs = {
        p.id: PlanSpec(
            id=p.id,
            name=p.name,
            description=p.description,
            monthly_credits=p.monthly_credits,
            premium_credit_cap=p.premium_credit_cap,
            rollover_max=p.rollover_max,
            price_egp_monthly=p.price_egp_monthly,
            default_model_id=p.default_model_id,
            sort_order=p.sort_order,
            is_active=p.is_active,
            price_usd_monthly=p.price_usd_monthly,
            limits=dict(p.limits or {}),
            badge=p.badge,
            features=dict(p.features or {}),
        )
        for p in plans
    }
    grouped: dict[str, set[str]] = {}
    for link in plan_models:
        grouped.setdefault(link.plan_id, set()).add(link.model_id)
    rates = CreditRates(
        egp_per_credit=settings.get("egp_per_credit", Decimal("0.01")),
        safety_factor=settings.get("safety_factor", Decimal(1)),
    )
    return Catalog(
        models=model_specs,
        plans=plan_specs,
        plan_models={k: frozenset(v) for k, v in grouped.items()},
        rates=rates,
        default_max_output_tokens=int(settings.get("default_max_output_tokens", DEFAULT_MAX_OUTPUT_TOKENS)),
    )


async def load_catalog(session: AsyncSession) -> Catalog:
    models = list((await session.execute(select(AiModel))).scalars())
    plans = list((await session.execute(select(Plan))).scalars())
    links = list((await session.execute(select(PlanModel))).scalars())
    settings = {row.key: row.value for row in (await session.execute(select(BillingSetting))).scalars()}
    return build_catalog(models, plans, links, settings)


class CatalogCache:
    """Short TTL cache so a price or access change takes effect within a minute, with no redeploy."""

    def __init__(self, ttl: float = CACHE_TTL_SECONDS, clock: Callable[[], float] = time.monotonic):
        self._ttl = ttl
        self._clock = clock
        self._catalog: Catalog | None = None
        self._loaded_at = 0.0

    async def get(self, session: AsyncSession) -> Catalog:
        now = self._clock()
        if self._catalog is None or now - self._loaded_at >= self._ttl:
            self._catalog = await load_catalog(session)
            self._loaded_at = now
        return self._catalog

    def invalidate(self) -> None:
        self._catalog = None


catalog_cache = CatalogCache()
