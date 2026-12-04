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
# Settings the app keeps current itself: the catalog value only seeds a missing row.
RUNTIME_SETTINGS = frozenset({"egp_per_usd"})
PRICE_FIELDS = (
    "input_cost_per_million",
    "output_cost_per_million",
    "cache_read_cost_per_million",
    "cache_write_cost_per_million",
)


def load_catalog(path: Path = CATALOG_PATH) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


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
        "capabilities": entry.get("capabilities", []),
        "tier": entry.get("tier", "basic"),
        "sort_order": entry.get("sort_order", 0),
        "is_active": priced and bool(entry.get("is_active", True)),
        **prices,
    }


def plan_model_pairs(catalog: dict) -> set[tuple[str, str]]:
    """A model belongs to every plan ranked at or above its `min_plan`. A plan with
    `models_from` takes that plan's rank here instead of its own (the trial reaches Pro's
    models while ranking below Pro for upgrade prompts)."""
    order = {plan["id"]: plan["sort_order"] for plan in catalog["plans"]}
    access = {plan["id"]: order[plan.get("models_from", plan["id"])] for plan in catalog["plans"]}
    return {
        (plan_id, model["id"])
        for model in catalog["models"]
        for plan_id, rank in access.items()
        if rank >= order[model["min_plan"]]
    }


async def apply_catalog(session: AsyncSession, catalog: dict) -> dict[str, list[str]]:
    for key, value in catalog["settings"].items():
        stmt = insert(BillingSetting).values(key=key, value=Decimal(str(value)))
        if key in RUNTIME_SETTINGS:
            await session.execute(stmt.on_conflict_do_nothing(index_elements=["key"]))
        else:
            await session.execute(stmt.on_conflict_do_update(index_elements=["key"], set_={"value": stmt.excluded.value}))
    # A setting dropped from the catalog would otherwise linger in the table forever.
    await session.execute(delete(BillingSetting).where(BillingSetting.key.not_in(set(catalog["settings"]) | RUNTIME_SETTINGS)))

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
            "price_usd_monthly": entry.get("price_usd_monthly"),
            "limits": entry.get("limits", {}),
            "features": entry.get("features", {}),
            "badge": entry.get("badge"),
            "default_model_id": entry.get("default_model"),
            "sort_order": entry["sort_order"],
            "is_active": bool(entry.get("is_active", True)),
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
