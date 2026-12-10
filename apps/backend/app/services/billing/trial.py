"""The sign-up gift: welcome credits for every new account, once per email address.

New accounts start on Free with `Catalog.welcome_credits` on top, valid for a month. Before
credits, new accounts started a 7-day Pro trial instead: an ordinary subscription row on the
hidden `trial` plan (provider "trial") whose billing period is the 7 days. Accounts that started
one keep it until it ends, so the trial plan and the helpers that read it stay.

Deleting the account notes, under the same keyed email hash as carried-over usage, that the
address already had its gift (or its trial), so signing up again does not give a second.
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


async def had_signup_gift(session: AsyncSession, hashed_email: str | None, now: datetime) -> bool:
    """Whether this address already had its welcome credits (or the old trial) on an account
    since deleted."""
    if not hashed_email:
        return False
    return bool(await session.scalar(
        select(DeletedAccountUsage.email_hash).where(
            DeletedAccountUsage.email_hash == hashed_email,
            DeletedAccountUsage.key == TRIAL_USED_KEY,
            DeletedAccountUsage.expires_at > now,
        )
    ))


async def grant_signup_gift(session: AsyncSession, user_id: uuid.UUID, hashed_email: str | None, now: datetime) -> bool:
    """Give a new account its welcome credits. False when the address had them before."""
    from app.services.billing.credits import grant_welcome

    if await had_signup_gift(session, hashed_email, now):
        return False
    return await grant_welcome(session, await catalog_cache.get(session), user_id, now)


async def start_trial(session: AsyncSession, user_id: uuid.UUID, hashed_email: str | None, now: datetime) -> bool:
    """Put an account on the old 7-day trial. No longer started for new accounts (they get
    welcome credits); kept for tests and for restoring the trial if it is ever wanted back.
    False when it already has a plan, the address had a trial before, or the trial plan is not
    in the catalog."""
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
    """Call before an account is deleted, so the address cannot get a second sign-up gift."""
    statement = insert(DeletedAccountUsage).values(
        email_hash=hashed_email, key=TRIAL_USED_KEY, period_start=TRIAL_MARKER_START,
        used=1, expires_at=now + TRIAL_MEMORY,
    )
    await session.execute(statement.on_conflict_do_update(
        index_elements=["email_hash", "key", "period_start"],
        set_={"expires_at": statement.excluded.expires_at},
    ))
