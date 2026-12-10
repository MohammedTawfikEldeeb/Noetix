"""Read-only, cached view of the model/plan catalog stored in the database."""

import asyncio
import math
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import AiModel, BillingSetting, Plan, PlanModel
from app.services.billing.pricing import ModelPricing, provider_cost_egp
from app.services.llm.base import TokenUsage

CACHE_TTL_SECONDS = 60
DEFAULT_PLAN_ID = "free"
DEFAULT_MAX_OUTPUT_TOKENS = 4096
DEFAULT_FAIR_USE_DAILY_ACTIONS = 300
TIERS = ("basic", "advanced", "deep")
PERIODS = ("day", "week", "month", "total")
EXPLICIT_CACHE_CAPABILITY = "explicit_cache"

# Every AI action spends one balance of credits. What an action costs is its route's base price
# (credits.ACTION_CREDITS) times the model's multiplier, derived from what the model costs us: on
# the reference request below (one long summary) one credit covers at most `egp_per_credit` of
# provider cost, so no action ever costs more than its credits are worth whichever model runs.
CREDITS_KEY = "credits"
DEFAULT_EGP_PER_CREDIT = Decimal("0.1184")
CREDIT_REFERENCE_USAGE = TokenUsage(input_tokens=25_000, output_tokens=2_000)
# One action covers this much input; a longer source costs one more action per block.
INPUT_TOKENS_PER_ACTION = 30_000
# Multipliers are rounded up to one of these, so the picker shows a few round numbers.
MODEL_MULTIPLIERS = (1, 2, 5, 8, 15, 25, 40, 50, 75, 150)
DEFAULT_WELCOME_CREDITS = 100
DEFAULT_WELCOME_CREDIT_DAYS = 30


@dataclass(frozen=True)
class Quota:
    """One plan's cap for one metered feature. A None limit is unlimited, 0 is not included."""

    key: str
    limit: int | None
    period: str

    @property
    def unlimited(self) -> bool:
        return self.limit is None

    @property
    def included(self) -> bool:
        return self.limit is None or self.limit > 0


def parse_quota(key: str, raw: object) -> Quota:
    """Read one plans.limits entry. Anything unrecognised becomes unlimited, so adding a new
    metered action cannot lock every user out before the catalog is re-seeded."""
    if not isinstance(raw, dict):
        return Quota(key, None, "month")
    limit = raw.get("limit")
    period = raw.get("period")
    return Quota(
        key,
        int(limit) if isinstance(limit, (int, float)) and not isinstance(limit, bool) else None,
        period if period in PERIODS else "month",
    )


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
    tier: str
    sort_order: int

    @property
    def is_premium(self) -> bool:
        """Anything above the basic tier: metered against its own quota, flagged in the picker."""
        return self.tier != "basic"

    @property
    def explicit_cache(self) -> bool:
        """The model caches a prompt prefix only when the request marks it (Claude, Gemini);
        most others cache repeated prefixes automatically."""
        return EXPLICIT_CACHE_CAPABILITY in self.capabilities


@dataclass(frozen=True)
class PlanSpec:
    id: str
    name: str
    description: str | None
    default_model_id: str | None
    sort_order: int
    is_active: bool
    price_usd_monthly: Decimal | None = None
    limits: dict[str, Quota] = field(default_factory=dict)
    badge: str | None = None
    features: dict = field(default_factory=dict)

    def allows(self, feature: str) -> bool:
        return self.features.get(feature) is True

    def quota(self, key: str) -> Quota:
        if key in self.limits:
            return self.limits[key]
        # Credits fail closed: a database not yet re-seeded must not give away what costs money.
        return Quota(key, 0 if key == CREDITS_KEY else None, "month")

    def limit(self, key: str) -> int | None:
        """The plain cap for a key, or None when it is unlimited."""
        return self.quota(key).limit


@dataclass(frozen=True)
class Catalog:
    models: dict[str, ModelSpec]
    plans: dict[str, PlanSpec]
    plan_models: dict[str, frozenset[str]]
    default_max_output_tokens: int = DEFAULT_MAX_OUTPUT_TOKENS
    fair_use_daily_actions: int = DEFAULT_FAIR_USE_DAILY_ACTIONS
    egp_per_credit: Decimal = DEFAULT_EGP_PER_CREDIT
    welcome_credits: int = DEFAULT_WELCOME_CREDITS
    welcome_credit_days: int = DEFAULT_WELCOME_CREDIT_DAYS

    def credits_for(self, model: ModelSpec) -> int:
        """The model's multiplier: what one action costs on it, in units of the action's base
        price. Derived from the model's price and rounded up to a round step, so a price change
        re-weights it with no second edit and a credit never buys more than it is worth."""
        cost = provider_cost_egp(model.pricing, CREDIT_REFERENCE_USAGE)
        raw = max(1, math.ceil(cost / self.egp_per_credit))
        return next((step for step in MODEL_MULTIPLIERS if step >= raw), raw)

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

    def tier_models(self, plan_id: str, tier: str) -> list[ModelSpec]:
        """Models of one tier the plan can reach, most capable first, to name them on a plan card."""
        return sorted(
            (m for m in self.entitled(plan_id) if m.tier == tier),
            key=lambda m: m.pricing.output_per_million,
            reverse=True,
        )

    def plan_with_tier(self, plan_id: str, tier: str) -> str | None:
        """Cheapest plan above this one that includes any of `tier`, for upgrade prompts."""
        current = self.plan(plan_id).sort_order
        for plan in sorted(self.plans.values(), key=lambda p: p.sort_order):
            if plan.is_active and plan.sort_order > current and self.tier_models(plan.id, tier):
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
            ),
            capabilities=tuple(m.capabilities or ()),
            is_active=m.is_active,
            tier=m.tier,
            sort_order=m.sort_order,
        )
        for m in models
    }
    plan_specs = {
        p.id: PlanSpec(
            id=p.id,
            name=p.name,
            description=p.description,
            default_model_id=p.default_model_id,
            sort_order=p.sort_order,
            is_active=p.is_active,
            price_usd_monthly=p.price_usd_monthly,
            limits={key: parse_quota(key, value) for key, value in (p.limits or {}).items()},
            badge=p.badge,
            features=dict(p.features or {}),
        )
        for p in plans
    }
    grouped: dict[str, set[str]] = {}
    for link in plan_models:
        grouped.setdefault(link.plan_id, set()).add(link.model_id)
    return Catalog(
        models=model_specs,
        plans=plan_specs,
        plan_models={k: frozenset(v) for k, v in grouped.items()},
        default_max_output_tokens=int(settings.get("default_max_output_tokens", DEFAULT_MAX_OUTPUT_TOKENS)),
        fair_use_daily_actions=int(settings.get("fair_use_daily_ai_actions", DEFAULT_FAIR_USE_DAILY_ACTIONS)),
        egp_per_credit=Decimal(str(settings.get("egp_per_credit") or DEFAULT_EGP_PER_CREDIT)),
        welcome_credits=int(settings.get("welcome_credits", DEFAULT_WELCOME_CREDITS)),
        welcome_credit_days=int(settings.get("welcome_credit_days", DEFAULT_WELCOME_CREDIT_DAYS)),
    )


async def load_catalog(session: AsyncSession) -> Catalog:
    models = list((await session.execute(select(AiModel))).scalars())
    plans = list((await session.execute(select(Plan))).scalars())
    links = list((await session.execute(select(PlanModel))).scalars())
    settings = {row.key: row.value for row in (await session.execute(select(BillingSetting))).scalars()}
    return build_catalog(models, plans, links, settings)


def catalog_problems(catalog: Catalog) -> list[str]:
    """Why this catalog is unsafe to serve, empty when it is fine.

    Migrations reset plan limits and missing limit keys read as unlimited, so an unseeded
    database would silently give every user unlimited usage, or unmetered AI calls.
    """
    problems: list[str] = []
    if DEFAULT_PLAN_ID not in catalog.plans:
        problems.append(f"plan '{DEFAULT_PLAN_ID}' is missing")
    unlimited = sorted(plan.id for plan in catalog.plans.values() if plan.is_active and not plan.limits)
    if unlimited:
        problems.append(f"active plans with no limits: {', '.join(unlimited)}")
    if not any(model.is_active for model in catalog.models.values()):
        problems.append("no active priced AI model")
    return problems


class CatalogCache:
    """Short TTL cache so a price or access change takes effect within a minute, with no redeploy."""

    def __init__(self, ttl: float = CACHE_TTL_SECONDS, clock: Callable[[], float] = time.monotonic):
        self._ttl = ttl
        self._clock = clock
        self._catalog: Catalog | None = None
        self._loaded_at = 0.0
        # One reload at a time: when the TTL lapses under load, the first request reloads and
        # the rest wait for it instead of each running the same catalog queries.
        self._lock = asyncio.Lock()

    def _fresh(self, now: float) -> bool:
        return self._catalog is not None and now - self._loaded_at < self._ttl

    async def get(self, session: AsyncSession) -> Catalog:
        if self._fresh(self._clock()):
            return self._catalog  # type: ignore[return-value]
        async with self._lock:
            now = self._clock()
            if not self._fresh(now):
                self._catalog = await load_catalog(session)
                self._loaded_at = now
            return self._catalog  # type: ignore[return-value]

    def invalidate(self) -> None:
        self._catalog = None


catalog_cache = CatalogCache()
