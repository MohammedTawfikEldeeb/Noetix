"""Bring this period's monthly credit grants in line with the plan's current allowance.

Lowering a plan's allowance in catalog.json does not touch grants already issued (that would
silently take credits from paying users). Run this deliberately when a reduction should apply
now, e.g. before launch:

    python -m app.services.billing.reconcile            # dry run, changes nothing
    python -m app.services.billing.reconcile --apply    # apply, with a ledger entry per change

Only grants that exceed the allowance are reduced, and credits already spent are kept spent.
"""

import asyncio
import sys
from dataclasses import dataclass
from datetime import datetime, timezone

from sqlalchemy import select

from app.db.models import CreditGrant, CreditLedgerEntry
from app.db.session import get_system_session
from app.services.billing.ledger import CreditLedger
from app.services.billing.pricing import CREDIT_SCALE
from app.services.billing.registry import load_catalog
from app.services.billing.subscriptions import effective_plan_id, get_subscription


def clamp_grant(amount: int, remaining: int, allowance: int) -> tuple[int, int]:
    """New (amount, remaining) when the allowance dropped. Credits already used stay used."""
    if amount <= allowance:
        return amount, remaining
    used = amount - remaining
    return allowance, max(0, allowance - used)


@dataclass(frozen=True)
class Change:
    user_id: object
    plan_id: str
    old_amount: int
    old_remaining: int
    new_amount: int
    new_remaining: int


async def find_changes(session, catalog, now: datetime) -> list[tuple[CreditGrant, Change]]:
    grants = (
        await session.scalars(
            select(CreditGrant).where(
                CreditGrant.source == "monthly", CreditGrant.expires_at > now, CreditGrant.period_start <= now
            )
        )
    ).all()
    found: list[tuple[CreditGrant, Change]] = []
    for grant in grants:
        plan_id = effective_plan_id(await get_subscription(session, grant.user_id), now)
        allowance = catalog.plan(plan_id).monthly_credits
        new_amount, new_remaining = clamp_grant(grant.amount, grant.remaining, allowance)
        if (new_amount, new_remaining) != (grant.amount, grant.remaining):
            found.append((grant, Change(grant.user_id, plan_id, grant.amount, grant.remaining, new_amount, new_remaining)))
    return found


async def main(apply: bool) -> None:
    now = datetime.now(timezone.utc)
    async with get_system_session() as session:
        catalog = await load_catalog(session)
        found = await find_changes(session, catalog, now)
        for grant, change in found:
            print(
                f"{str(change.user_id)[:8]}  {change.plan_id:9} grant {change.old_amount / CREDIT_SCALE:g} -> {change.new_amount / CREDIT_SCALE:g}"
                f"  remaining {change.old_remaining / CREDIT_SCALE:g} -> {change.new_remaining / CREDIT_SCALE:g}"
            )
            if not apply:
                continue
            await CreditLedger(session).lock_user(grant.user_id)
            session.add(
                CreditLedgerEntry(
                    user_id=grant.user_id,
                    grant_id=grant.id,
                    kind="adjust",
                    delta=change.new_remaining - change.old_remaining,
                    note="plan allowance reduced",
                )
            )
            grant.amount, grant.remaining = change.new_amount, change.new_remaining
    verb = "Applied" if apply else "Would change (dry run; pass --apply)"
    print(f"{verb}: {len(found)} grant(s).")


if __name__ == "__main__":
    asyncio.run(main("--apply" in sys.argv))
