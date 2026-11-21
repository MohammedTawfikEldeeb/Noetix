"""Plan lifecycle, independent of any payment provider.

A future Stripe/Whop/etc. adapter only translates its webhooks into SubscriptionEvents and
calls `apply_event`; nothing in the credit or model-access code knows who is paying.
No subscription row, or one that has expired, means the free plan on a calendar month.
"""

import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from enum import Enum

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import CreditGrant, CreditLedgerEntry, Subscription
from app.services.billing.ledger import CreditLedger
from app.services.billing.registry import DEFAULT_PLAN_ID, Catalog, PlanSpec


@dataclass(frozen=True)
class Period:
    start: datetime
    end: datetime


class EventType(str, Enum):
    CREATED = "created"
    UPGRADED = "upgraded"
    DOWNGRADED = "downgraded"  # emit when the downgrade takes effect, not when it is requested
    RENEWED = "renewed"
    CANCELLED = "cancelled"  # keeps access until the period ends
    EXPIRED = "expired"
    PAYMENT_FAILED = "payment_failed"


@dataclass(frozen=True)
class SubscriptionEvent:
    type: EventType
    plan_id: str | None = None
    period_start: datetime | None = None
    period_end: datetime | None = None
    provider: str | None = None
    provider_subscription_id: str | None = None


_PLAN_CHANGING = {EventType.CREATED, EventType.UPGRADED, EventType.DOWNGRADED, EventType.RENEWED}


def month_period(now: datetime) -> Period:
    now = now.astimezone(timezone.utc)
    start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    end = start.replace(year=start.year + 1, month=1) if start.month == 12 else start.replace(month=start.month + 1)
    return Period(start, end)


def has_paid_access(sub: Subscription | None, now: datetime) -> bool:
    return bool(sub and sub.status != "expired" and now < sub.current_period_end)


def effective_plan_id(sub: Subscription | None, now: datetime) -> str:
    return sub.plan_id if has_paid_access(sub, now) and sub else DEFAULT_PLAN_ID


def current_period(sub: Subscription | None, now: datetime) -> Period:
    if has_paid_access(sub, now) and sub:
        return Period(sub.current_period_start, sub.current_period_end)
    return month_period(now)


async def get_subscription(session: AsyncSession, user_id: uuid.UUID) -> Subscription | None:
    return await session.get(Subscription, user_id)


async def refresh_credits(
    ledger: CreditLedger, user_id: uuid.UUID, plan: PlanSpec, period: Period, now: datetime
) -> None:
    """Make sure this period's allowance exists, then retire expired buckets.

    Lazy: runs on first use in a period, so no scheduler is required. Safe to repeat.
    """
    session = ledger.session
    monthly = await session.scalar(
        select(CreditGrant).where(
            CreditGrant.user_id == user_id, CreditGrant.source == "monthly", CreditGrant.period_start == period.start
        )
    )
    if monthly is None:
        carry = 0
        if plan.rollover_max > 0:
            previous = await session.scalar(
                select(CreditGrant)
                .where(CreditGrant.user_id == user_id, CreditGrant.source == "monthly", CreditGrant.period_start < period.start)
                .order_by(CreditGrant.period_start.desc())
                .limit(1)
                .with_for_update()
            )
            if previous and previous.remaining > 0:
                carry = min(previous.remaining, plan.rollover_max)
                previous.remaining -= carry
                session.add(
                    CreditLedgerEntry(user_id=user_id, grant_id=previous.id, kind="expire", delta=-carry, note="rolled over")
                )
        if plan.monthly_credits > 0:
            await ledger.grant(
                user_id, "monthly", plan.monthly_credits, expires_at=period.end, period_start=period.start, note=plan.id
            )
        if carry:
            await ledger.grant(
                user_id, "rollover", carry, expires_at=period.end, period_start=period.start, note="carried over"
            )
    elif monthly.amount < plan.monthly_credits:
        extra = plan.monthly_credits - monthly.amount
        monthly.amount += extra
        monthly.remaining += extra
        session.add(CreditLedgerEntry(user_id=user_id, grant_id=monthly.id, kind="grant", delta=extra, note="plan upgrade top-up"))
        await session.flush()
    await ledger.expire_due(user_id, now)


async def apply_event(
    ledger: CreditLedger,
    catalog: Catalog,
    user_id: uuid.UUID,
    event: SubscriptionEvent,
    now: datetime,
) -> str:
    """Apply a lifecycle event and return the user's effective plan id afterwards."""
    session = ledger.session
    await ledger.lock_user(user_id)
    sub = await session.get(Subscription, user_id, with_for_update=True)

    if event.type in _PLAN_CHANGING:
        if event.plan_id not in catalog.plans:
            raise ValueError(f"Unknown plan '{event.plan_id}'.")
        if not (event.period_start and event.period_end and event.period_end > event.period_start):
            raise ValueError("A plan change needs a valid billing period.")
        if sub is None:
            sub = Subscription(user_id=user_id)
            session.add(sub)
        sub.plan_id = event.plan_id
        sub.status = "active"
        sub.current_period_start = event.period_start
        sub.current_period_end = event.period_end
        sub.cancel_at_period_end = False
        sub.provider = event.provider or sub.provider
        sub.provider_subscription_id = event.provider_subscription_id or sub.provider_subscription_id
    elif sub is not None:
        if event.type is EventType.CANCELLED:
            sub.status = "cancelled"
            sub.cancel_at_period_end = True
        elif event.type is EventType.EXPIRED:
            sub.status = "expired"
        elif event.type is EventType.PAYMENT_FAILED:
            sub.status = "past_due"
    await session.flush()

    plan_id = effective_plan_id(sub, now)
    await refresh_credits(ledger, user_id, catalog.plan(plan_id), current_period(sub, now), now)
    return plan_id
