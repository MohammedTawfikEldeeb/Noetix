"""Credit balance, holds and the audit ledger.

All methods expect a *system* session inside a transaction and serialise per user with an
advisory lock, so two concurrent requests can never spend the same credits. Amounts are
integer micro-credits. Grants are spent soonest-expiry first (never-expiring last).
"""

import uuid
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import CreditGrant, CreditLedgerEntry, UsageEvent
from app.services.billing.errors import InsufficientCreditsError


@dataclass(frozen=True)
class Bucket:
    id: uuid.UUID
    remaining: int


def spend_order(expires_at: datetime | None, created_at: datetime) -> tuple:
    return (expires_at is None, expires_at or created_at, created_at)


def allocate_spend(buckets: list[Bucket], amount: int) -> list[tuple[uuid.UUID, int]]:
    """Take `amount` from buckets in the order given. Raises ValueError if they cannot cover it."""
    taken: list[tuple[uuid.UUID, int]] = []
    left = amount
    for bucket in buckets:
        if left <= 0:
            break
        take = min(bucket.remaining, left)
        if take > 0:
            taken.append((bucket.id, take))
            left -= take
    if left > 0:
        raise ValueError("insufficient credits")
    return taken


def allocate_refund(spent: list[tuple[uuid.UUID, int]], surplus: int) -> list[tuple[uuid.UUID, int]]:
    """Give `surplus` back to the buckets that were spent, latest-spent first."""
    returned: list[tuple[uuid.UUID, int]] = []
    left = surplus
    for bucket_id, taken in reversed(spent):
        if left <= 0:
            break
        back = min(taken, left)
        returned.append((bucket_id, back))
        left -= back
    return returned


@dataclass(frozen=True)
class Reservation:
    request_id: uuid.UUID
    user_id: uuid.UUID
    held: int


class CreditLedger:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def lock_user(self, user_id: uuid.UUID) -> None:
        await self.session.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"), {"key": f"credits:{user_id}"}
        )

    def _usable(self, now: datetime):
        return or_(CreditGrant.expires_at.is_(None), CreditGrant.expires_at > now)

    async def balance(self, user_id: uuid.UUID, now: datetime) -> int:
        total = await self.session.scalar(
            select(func.coalesce(func.sum(CreditGrant.remaining), 0)).where(
                CreditGrant.user_id == user_id, CreditGrant.remaining > 0, self._usable(now)
            )
        )
        return int(total or 0)

    async def grant(
        self,
        user_id: uuid.UUID,
        source: str,
        amount: int,
        *,
        expires_at: datetime | None = None,
        period_start: datetime | None = None,
        note: str | None = None,
    ) -> CreditGrant:
        """Add a bucket (monthly, purchase, promo, bonus, rollover, adjustment)."""
        grant = CreditGrant(
            user_id=user_id, source=source, amount=amount, remaining=amount, expires_at=expires_at, period_start=period_start
        )
        self.session.add(grant)
        await self.session.flush()
        self.session.add(CreditLedgerEntry(user_id=user_id, grant_id=grant.id, kind="grant", delta=amount, note=note))
        await self.session.flush()
        return grant

    async def expire_due(self, user_id: uuid.UUID, now: datetime) -> int:
        """Zero out expired buckets, recording what was lost. Returns micro-credits expired."""
        rows = (
            await self.session.scalars(
                select(CreditGrant)
                .where(CreditGrant.user_id == user_id, CreditGrant.remaining > 0, CreditGrant.expires_at <= now)
                .with_for_update()
            )
        ).all()
        lost = 0
        for grant in rows:
            self.session.add(
                CreditLedgerEntry(user_id=user_id, grant_id=grant.id, kind="expire", delta=-grant.remaining, note="period ended")
            )
            lost += grant.remaining
            grant.remaining = 0
        await self.session.flush()
        return lost

    async def _spendable(self, user_id: uuid.UUID, now: datetime) -> list[CreditGrant]:
        grants = list(
            (
                await self.session.scalars(
                    select(CreditGrant)
                    .where(CreditGrant.user_id == user_id, CreditGrant.remaining > 0, self._usable(now))
                    .with_for_update()
                )
            ).all()
        )
        return sorted(grants, key=lambda g: spend_order(g.expires_at, g.created_at))

    async def _entries(self, request_id: uuid.UUID, kind: str) -> list[CreditLedgerEntry]:
        return list(
            (
                await self.session.scalars(
                    select(CreditLedgerEntry).where(CreditLedgerEntry.request_id == request_id, CreditLedgerEntry.kind == kind)
                )
            ).all()
        )

    async def reserve(self, user_id: uuid.UUID, request_id: uuid.UUID, amount: int, now: datetime) -> Reservation:
        """Hold `amount` before running a request. Idempotent per request_id."""
        await self.lock_user(user_id)
        existing = await self._entries(request_id, "reserve")
        if existing:
            return Reservation(request_id, user_id, -sum(e.delta for e in existing))
        grants = await self._spendable(user_id, now)
        try:
            plan = allocate_spend([Bucket(g.id, g.remaining) for g in grants], amount)
        except ValueError:
            raise InsufficientCreditsError() from None
        by_id = {g.id: g for g in grants}
        for grant_id, take in plan:
            by_id[grant_id].remaining -= take
            self.session.add(
                CreditLedgerEntry(user_id=user_id, grant_id=grant_id, kind="reserve", delta=-take, request_id=request_id)
            )
        await self.session.flush()
        return Reservation(request_id, user_id, amount)

    async def settle(self, user_id: uuid.UUID, request_id: uuid.UUID, charge: int, now: datetime) -> int:
        """Finalise a hold at the real cost: refund the unused part, or bill a small overrun.

        Returns what the user was actually charged. Idempotent: a second call changes nothing.
        """
        await self.lock_user(user_id)
        reserved = await self._entries(request_id, "reserve")
        if not reserved:
            return 0
        held = -sum(e.delta for e in reserved)
        released = await self._entries(request_id, "release")
        adjusted = await self._entries(request_id, "adjust")
        if released or adjusted:
            return held - sum(e.delta for e in released) - sum(e.delta for e in adjusted)
        charge = max(charge, 0)
        if charge < held:
            grants = {
                g.id: g
                for g in (
                    await self.session.scalars(
                        select(CreditGrant).where(CreditGrant.id.in_([e.grant_id for e in reserved])).with_for_update()
                    )
                ).all()
            }
            ordered = sorted(reserved, key=lambda e: spend_order(grants[e.grant_id].expires_at, grants[e.grant_id].created_at))
            for grant_id, back in allocate_refund([(e.grant_id, -e.delta) for e in ordered], held - charge):
                grants[grant_id].remaining += back
                self.session.add(
                    CreditLedgerEntry(user_id=user_id, grant_id=grant_id, kind="release", delta=back, request_id=request_id)
                )
            await self.session.flush()
            return charge
        if charge > held:
            spendable = await self._spendable(user_id, now)
            extra = min(charge - held, sum(g.remaining for g in spendable))
            by_id = {g.id: g for g in spendable}
            if extra > 0:
                for grant_id, take in allocate_spend([Bucket(g.id, g.remaining) for g in spendable], extra):
                    by_id[grant_id].remaining -= take
                    self.session.add(
                        CreditLedgerEntry(
                            user_id=user_id, grant_id=grant_id, kind="adjust", delta=-take, request_id=request_id,
                            note="usage above estimate",
                        )
                    )
                await self.session.flush()
            return held + extra
        return charge

    async def release(self, user_id: uuid.UUID, request_id: uuid.UUID, now: datetime) -> None:
        """Refund a whole hold, e.g. the provider failed before producing anything."""
        await self.settle(user_id, request_id, 0, now)

    async def premium_spent(self, user_id: uuid.UUID, since: datetime) -> int:
        total = await self.session.scalar(
            select(func.coalesce(func.sum(UsageEvent.credits_charged), 0)).where(
                UsageEvent.user_id == user_id, UsageEvent.is_premium.is_(True), UsageEvent.created_at >= since
            )
        )
        return int(total or 0)
