"""Per-plan feature caps (saved highlights, ...), separate from AI credits."""

import uuid
from datetime import datetime, timezone

from sqlalchemy.ext.asyncio import AsyncSession

from app.services.billing.errors import PlanFeatureError, PlanLimitError
from app.services.billing.registry import Catalog, catalog_cache
from app.services.billing.subscriptions import effective_plan_id, get_subscription


async def plan_for(db: AsyncSession, user_id: uuid.UUID) -> tuple[Catalog, str]:
    catalog = await catalog_cache.get(db)
    return catalog, effective_plan_id(await get_subscription(db, user_id), datetime.now(timezone.utc))


def check_limit(catalog: Catalog, plan_id: str, key: str, used: int) -> None:
    """Refuse the next item once `used` reaches the plan's cap. No cap means unlimited."""
    limit = catalog.plan(plan_id).limit(key)
    if limit is not None and used >= limit:
        raise PlanLimitError(key, limit, catalog.plan_with_room(plan_id, key, used))


def check_feature(catalog: Catalog, plan_id: str, feature: str, label: str) -> None:
    if not catalog.plan(plan_id).allows(feature):
        raise PlanFeatureError(feature, label, catalog.plan_with_feature(plan_id, feature))


async def enforce_feature(db: AsyncSession, user_id: uuid.UUID, feature: str, label: str) -> None:
    catalog, plan_id = await plan_for(db, user_id)
    check_feature(catalog, plan_id, feature, label)


async def enforce_limit(db: AsyncSession, user_id: uuid.UUID, key: str, used: int) -> None:
    catalog, plan_id = await plan_for(db, user_id)
    check_limit(catalog, plan_id, key, used)
