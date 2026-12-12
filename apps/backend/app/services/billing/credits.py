"""Credits: the one balance every AI action spends.

An account's balance has two parts:

* the plan's monthly credits: the `credits` quota, counted in feature_usage like every other
  allowance, so it resets with the billing period (the calendar month on Free);
* credit lots (`credit_lots`): the welcome gift on sign-up and every credit pack bought, each with
  what is left of it and, for the gift, when it expires. Packs never expire.

An action spends the monthly credits first, then the lots, soonest expiry first. All of one
user's spending runs under one transaction-scoped lock, so two requests at once can never take
the same last credit from two places. What a spend took from where is kept in a `CreditSpend`,
so a refund puts every credit back exactly where it came from.

What an action costs is its route's base price (`ACTION_CREDITS`) times the model's multiplier
(`Catalog.credits_for`), times the number of 30k-token blocks its input fills.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from sqlalchemy import delete, func, or_, select, text, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import CreditEvent, CreditLot
from app.services.billing.errors import NotEnoughCreditsError
from app.services.billing.registry import CREDITS_KEY, Catalog

# Base price of one action on a ×1 model, by metering route. Routes that are not listed (and the
# ones at 0) spend nothing: suggested questions come with a summary, and rewriting one slide is
# capped per deck instead.
ACTION_CREDITS: dict[str, int] = {
    "webpage_summary": 1,
    "pdf_summary": 1,
    "video_summary": 1,
    "chat": 1,
    "pdf_chat": 1,
    "note_draft": 1,
    "quiz": 2,
    "flashcards": 2,
    "slide_deck": 3,
    # Mostly the tutor's voice: about $0.14 a lesson, $0.24 at most (2026-12-12).
    "whiteboard": 50,
    "pdf_ocr": 1,
    "questions": 0,
    "slide_rewrite": 0,
}

# The same prices under the names the website shows them by.
PUBLIC_ACTION_CREDITS: dict[str, int] = {
    "summary": ACTION_CREDITS["video_summary"],
    "chat": ACTION_CREDITS["chat"],
    "note_draft": ACTION_CREDITS["note_draft"],
    "quiz": ACTION_CREDITS["quiz"],
    "flashcards": ACTION_CREDITS["flashcards"],
    "slides": ACTION_CREDITS["slide_deck"],
    "whiteboard": ACTION_CREDITS["whiteboard"],
    "ocr_page": ACTION_CREDITS["pdf_ocr"],
}


@dataclass(frozen=True)
class CreditPack:
    id: str
    credits: int
    price_usd: int


# One-time top-ups, bought on Whop. Dearer per credit than any plan, so subscribing stays the
# better deal; their Whop plan ids live in WHOP_CREDIT_PACKS.
CREDIT_PACKS: tuple[CreditPack, ...] = (
    CreditPack("credits_300", 300, 3),
    CreditPack("credits_1000", 1000, 9),
    CreditPack("credits_2500", 2500, 22),
)
PACKS_BY_ID = {pack.id: pack for pack in CREDIT_PACKS}

WELCOME_KIND = "welcome"
PURCHASE_KIND = "purchase"


def action_credits(route: str, multiplier: int, blocks: int = 1) -> int:
    """What one action costs: 0 for a route that is free."""
    return ACTION_CREDITS.get(route, 0) * multiplier * max(1, blocks)


@dataclass
class CreditSpend:
    """Where the credits of one action came from, so a refund can put them all back."""

    plan: int = 0
    lots: dict[uuid.UUID, int] = field(default_factory=dict)
    event_id: uuid.UUID | None = None

    @property
    def total(self) -> int:
        return self.plan + sum(self.lots.values())


@dataclass(frozen=True)
class Balance:
    plan_limit: int | None
    plan_used: int
    plan_resets_at: datetime | None
    extra: int
    welcome: int
    welcome_expires_at: datetime | None

    @property
    def plan_remaining(self) -> int | None:
        return None if self.plan_limit is None else max(0, self.plan_limit - self.plan_used)

    @property
    def total(self) -> int | None:
        remaining = self.plan_remaining
        return None if remaining is None else remaining + self.extra

    def payload(self) -> dict[str, object]:
        return {
            "balance": self.total,
            "plan": {
                "limit": self.plan_limit,
                "used": self.plan_used,
                "remaining": self.plan_remaining,
                "resets_at": self.plan_resets_at.isoformat() if self.plan_resets_at else None,
            },
            # Credits beyond the plan: packs bought plus what is left of the welcome gift.
            "extra": self.extra,
            "welcome": {
                "remaining": self.welcome,
                "expires_at": self.welcome_expires_at.isoformat() if self.welcome_expires_at else None,
            } if self.welcome else None,
        }


async def _lock(session: AsyncSession, user_id: uuid.UUID) -> None:
    await session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"), {"key": f"credits:{user_id}"}
    )


def _live(user_id: uuid.UUID, now: datetime):
    return (
        CreditLot.user_id == user_id,
        CreditLot.remaining > 0,
        or_(CreditLot.expires_at.is_(None), CreditLot.expires_at > now),
    )


async def balance(quotas) -> Balance:
    """The user's balance right now. `quotas` is a quotas.Quotas for this request."""
    state = await quotas.state(CREDITS_KEY)
    lots = list((await quotas.session.execute(
        select(CreditLot.kind, CreditLot.remaining, CreditLot.expires_at).where(*_live(quotas.user_id, quotas.now))
    )).all())
    welcome = [lot for lot in lots if lot.kind == WELCOME_KIND]
    return Balance(
        plan_limit=state.quota.limit,
        plan_used=state.used,
        plan_resets_at=state.resets_at,
        extra=sum(lot.remaining for lot in lots),
        welcome=sum(lot.remaining for lot in welcome),
        welcome_expires_at=min((lot.expires_at for lot in welcome if lot.expires_at), default=None),
    )


async def spend(
    quotas, amount: int, *, route: str, model_id: str | None, into: CreditSpend | None = None
) -> CreditSpend:
    """Take `amount` credits, or raise NotEnoughCreditsError having taken nothing.

    With `into`, the credits are added to an earlier spend of the same action (a long source
    costing more than its first block) and its history row shows the new total.
    """
    spent = into or CreditSpend()
    if amount <= 0:
        return spent
    session, user_id = quotas.session, quotas.user_id
    await _lock(session, user_id)
    quota = quotas.quota(CREDITS_KEY)
    used = await quotas.used(CREDITS_KEY)
    plan_left = amount if quota.unlimited else max(0, (quota.limit or 0) - used)
    lots = list((await session.execute(
        select(CreditLot).where(*_live(user_id, quotas.now))
        .order_by(CreditLot.expires_at.asc().nulls_last(), CreditLot.created_at)
        .with_for_update()
    )).scalars())
    available = plan_left + sum(lot.remaining for lot in lots)
    if available < amount:
        catalog: Catalog = quotas.catalog
        required = catalog.plan_with_room(quotas.plan_id, CREDITS_KEY, used)
        raise NotEnoughCreditsError(
            amount=amount,
            balance=available,
            required_plan=required,
            required_plan_name=catalog.plans[required].name if required else None,
            plan_id=quotas.plan_id,
            resets_at=quotas._window(quota)[1].isoformat() if not quota.unlimited else None,
        )
    from_plan = min(plan_left, amount)
    if from_plan:
        await quotas.consume(CREDITS_KEY, from_plan)
        spent.plan += from_plan
    rest = amount - from_plan
    for lot in lots:
        if rest <= 0:
            break
        take = min(lot.remaining, rest)
        lot.remaining -= take
        spent.lots[lot.id] = spent.lots.get(lot.id, 0) + take
        rest -= take
    if spent.event_id is None:
        event = CreditEvent(user_id=user_id, kind="spend", amount=-amount, route=route, model_id=model_id)
        session.add(event)
        await session.flush()
        spent.event_id = event.id
    else:
        await session.execute(
            update(CreditEvent).where(CreditEvent.id == spent.event_id).values(amount=CreditEvent.amount - amount)
        )
    return spent


async def refund(quotas, spent: CreditSpend) -> None:
    """Put every credit of `spent` back where it came from and drop its history row. `quotas`
    must be loaded at the moment the credits were taken, so the plan's share returns to the
    billing window it left."""
    if spent.total <= 0:
        return
    session = quotas.session
    await _lock(session, quotas.user_id)
    if spent.plan:
        await quotas.refund(CREDITS_KEY, spent.plan)
    for lot_id, amount in spent.lots.items():
        await session.execute(
            update(CreditLot).where(CreditLot.id == lot_id)
            .values(remaining=func.least(CreditLot.remaining + amount, CreditLot.credits))
        )
    if spent.event_id is not None:
        await session.execute(delete(CreditEvent).where(CreditEvent.id == spent.event_id))
    spent.plan, spent.lots = 0, {}


async def add_lot(
    session: AsyncSession,
    user_id: uuid.UUID,
    *,
    kind: str,
    credits: int,
    source: str,
    expires_at: datetime | None = None,
) -> bool:
    """Add credits beyond the plan. False when `source` already added them (a retried webhook,
    a second first request), so the same purchase or gift never counts twice."""
    inserted = await session.scalar(
        insert(CreditLot)
        .values(user_id=user_id, kind=kind, credits=credits, remaining=credits, expires_at=expires_at, source=source)
        .on_conflict_do_nothing(index_elements=["source"])
        .returning(CreditLot.id)
    )
    if inserted is None:
        return False
    session.add(CreditEvent(user_id=user_id, kind=kind, amount=credits))
    await session.flush()
    return True


async def take_back_lot(session: AsyncSession, source: str) -> int:
    """A purchase was refunded: what is left of its credits is removed. Returns how many."""
    lot = await session.scalar(select(CreditLot).where(CreditLot.source == source).with_for_update())
    if lot is None or lot.remaining == 0:
        return 0
    removed = lot.remaining
    lot.remaining = 0
    session.add(CreditEvent(user_id=lot.user_id, kind="refund", amount=-removed))
    await session.flush()
    return removed


async def grant_welcome(session: AsyncSession, catalog: Catalog, user_id: uuid.UUID, now: datetime) -> bool:
    """The sign-up gift. Once per account; the caller checks the address never had one."""
    if catalog.welcome_credits <= 0:
        return False
    return await add_lot(
        session,
        user_id,
        kind=WELCOME_KIND,
        credits=catalog.welcome_credits,
        source=f"welcome:{user_id}",
        expires_at=now + timedelta(days=catalog.welcome_credit_days),
    )
