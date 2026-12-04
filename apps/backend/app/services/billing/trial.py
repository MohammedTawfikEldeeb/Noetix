"""The 7-day Pro trial every new account starts on, with no card.

It is an ordinary subscription row on the hidden `trial` plan (provider "trial") whose billing
period is the 7 days, so plan resolution, quotas and model access need no special case: the
trial plan carries Pro's models with a smaller premium allowance, and once the period ends the
account is on Free. Buying a plan replaces the row like any other plan change.

One trial per account, started on its first request. Deleting the account notes, under the same
keyed email hash as carried-over usage, that the address already had one, so signing up again
does not start a second.
"""

from __future__ import annotations

import math
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import DeletedAccountUsage, Subscription
from app.services.billing.registry import catalog_cache
from app.services.billing.subscriptions import has_paid_access

TRIAL_PLAN_ID = "trial"
TRIAL_PROVIDER = "trial"
TRIAL_DAYS = 7
# The deleted_account_usage key that says an address has had its trial.
TRIAL_USED_KEY = "trial_used"
# How long a deleted account's address is remembered as having had one.
TRIAL_MEMORY = timedelta(days=365)
# That table is keyed by window start; the marker has no window, so it uses one fixed start.
TRIAL_MARKER_START = datetime(2000, 1, 1, tzinfo=UTC)


def is_trial(sub: Subscription | None) -> bool:
    return bool(sub and sub.provider == TRIAL_PROVIDER)


def trial_days_left(sub: Subscription | None, now: datetime) -> int | None:
    """Whole days left of a running trial, counting a part day as one; None when none runs."""
    if not is_trial(sub) or not has_paid_access(sub, now):
        return None
    assert sub is not None
    return max(1, math.ceil((sub.current_period_end - now).total_seconds() / 86_400))


async def start_trial(session: AsyncSession, user_id: uuid.UUID, hashed_email: str | None, now: datetime) -> bool:
    """Put a new account on the trial. False when it already has a plan, the address had a trial
    before, or the trial plan is not in the catalog yet (a database not re-seeded)."""
    catalog = await catalog_cache.get(session)
    if TRIAL_PLAN_ID not in catalog.plans:
        return False
    if await session.get(Subscription, user_id) is not None:
        return False
    if hashed_email and await session.scalar(
        select(DeletedAccountUsage.email_hash).where(
            DeletedAccountUsage.email_hash == hashed_email,
            DeletedAccountUsage.key == TRIAL_USED_KEY,
            DeletedAccountUsage.expires_at > now,
        )
    ):
        return False
    session.add(Subscription(
        user_id=user_id,
        plan_id=TRIAL_PLAN_ID,
        status="active",
        current_period_start=now,
        current_period_end=now + timedelta(days=TRIAL_DAYS),
        # Nothing renews: when the 7 days end the account is on Free.
        cancel_at_period_end=True,
        provider=TRIAL_PROVIDER,
    ))
    await session.flush()
    return True


async def remember_trial(session: AsyncSession, hashed_email: str, now: datetime) -> None:
    """Call before an account is deleted, so the address cannot start a second trial."""
    statement = insert(DeletedAccountUsage).values(
        email_hash=hashed_email, key=TRIAL_USED_KEY, period_start=TRIAL_MARKER_START,
        used=1, expires_at=now + TRIAL_MEMORY,
    )
    await session.execute(statement.on_conflict_do_update(
        index_elements=["email_hash", "key", "period_start"],
        set_={"expires_at": statement.excluded.expires_at},
    ))
