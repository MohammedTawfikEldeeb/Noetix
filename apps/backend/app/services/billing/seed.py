"""Idempotently apply catalog.json to the database: `python -m app.services.billing.seed`."""

import asyncio
import json
from decimal import Decimal
from pathlib import Path

from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import AiModel, BillingSetting, Plan, PlanModel
from app.db.session import get_system_session

CATALOG_PATH = Path(__file__).with_name("catalog.json")
CREDIT_SCALE = 1_000_000
PRICE_FIELDS = (
    "input_cost_per_million",
    "output_cost_per_million",
    "cache_read_cost_per_million",
    "cache_write_cost_per_million",
)


def load_catalog(path: Path = CATALOG_PATH) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def _micro(credits: int | float | None) -> int | None:
    return None if credits is None else int(Decimal(str(credits)) * CREDIT_SCALE)


def model_row(entry: dict) -> dict:
    """A model is active only when the catalog supplies both input and output prices."""
    prices = {field: Decimal(str(entry.get(field) or 0)) for field in PRICE_FIELDS}
    priced = prices["input_cost_per_million"] > 0 and prices["output_cost_per_million"] > 0
    return {
        "id": entry["id"],
        "display_name": entry["display_name"],
        "provider": entry["provider"],
        "provider_model_id": entry["provider_model_id"],
        "description": entry.get("description"),
        "context_window": entry.get("context_window"),
        "max_output_tokens": entry.get("max_output_tokens"),
        "credit_multiplier": Decimal(str(entry.get("credit_multiplier", 1))),
        "capabilities": entry.get("capabilities", []),
        "is_premium": bool(entry.get("is_premium", False)),
        "sort_order": entry.get("sort_order", 0),
        "is_active": priced and bool(entry.get("is_active", True)),
        **prices,
    }


def plan_model_pairs(catalog: dict) -> set[tuple[str, str]]:
    order = {plan["id"]: plan["sort_order"] for plan in catalog["plans"]}
    return {
        (plan_id, model["id"])
        for model in catalog["models"]
        for plan_id, rank in order.items()
        if rank >= order[model["min_plan"]]
    }


async def apply_catalog(session: AsyncSession, catalog: dict) -> dict[str, list[str]]:
    for key, value in catalog["settings"].items():
        stmt = insert(BillingSetting).values(key=key, value=Decimal(str(value)))
        await session.execute(stmt.on_conflict_do_update(index_elements=["key"], set_={"value": stmt.excluded.value}))

    # Models first: plans reference them as default_model_id.
    for entry in catalog["models"]:
        row = model_row(entry)
        stmt = insert(AiModel).values(**row)
        await session.execute(
            stmt.on_conflict_do_update(index_elements=["id"], set_={k: stmt.excluded[k] for k in row if k != "id"})
        )

    for entry in catalog["plans"]:
        row = {
            "id": entry["id"],
            "name": entry["name"],
            "description": entry.get("description"),
            "monthly_credits": _micro(entry["monthly_credits"]),
            "premium_credit_cap": _micro(entry.get("premium_credit_cap")),
            "rollover_max": _micro(entry.get("rollover_max", 0)),
            "price_egp_monthly": entry.get("price_egp_monthly"),
            "price_usd_monthly": entry.get("price_usd_monthly"),
            "limits": entry.get("limits", {}),
            "features": entry.get("features", {}),
            "badge": entry.get("badge"),
            "default_model_id": entry.get("default_model"),
            "sort_order": entry["sort_order"],
        }
        stmt = insert(Plan).values(**row)
        await session.execute(
            stmt.on_conflict_do_update(index_elements=["id"], set_={k: stmt.excluded[k] for k in row if k != "id"})
        )

    await session.execute(delete(PlanModel))
    pairs = sorted(plan_model_pairs(catalog))
    if pairs:
        await session.execute(insert(PlanModel).values([{"plan_id": p, "model_id": m} for p, m in pairs]))

    inactive = (await session.execute(select(AiModel.id).where(AiModel.is_active.is_(False)).order_by(AiModel.id))).scalars().all()
    return {"inactive_unpriced_models": list(inactive)}


async def main() -> None:
    catalog = load_catalog()
    async with get_system_session() as session:
        report = await apply_catalog(session, catalog)
    print(f"Seeded {len(catalog['plans'])} plans and {len(catalog['models'])} models.")
    if report["inactive_unpriced_models"]:
        print("Inactive (no pricing yet): " + ", ".join(report["inactive_unpriced_models"]))


if __name__ == "__main__":
    asyncio.run(main())
