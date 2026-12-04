"""Spent allowances survive deleting an account, so signing up again is not a reset.

Only what the free plan's current windows have counted is kept, under a keyed hash of the email,
and each row expires when its window ends (a day, a week or the calendar month), which is when
the allowance would have reset anyway. Free windows come from the calendar, not the account, so
a restored row lands in exactly the window the new account is counting.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.security import session_hash
from app.db.models import DeletedAccountUsage, FeatureUsage, Profile
from app.services.billing.quotas import AI_ACTIONS_FAIR_USE_KEY, QUOTA_KEYS, period_end_for, period_start_for
from app.services.billing.registry import Catalog, catalog_cache
from app.services.billing.subscriptions import current_period
from app.services.billing.trial import TRIAL_USED_KEY

FREE_PLAN_ID = "free"


def email_hash(email: str) -> str:
    """Keyed with the server secret: without it the hash cannot be matched to an address.
    Changing that secret forgets what was carried over."""
    return session_hash(f"deleted-account-usage:{email.strip().lower()}")


def _free_windows(catalog: Catalog, now: datetime) -> dict[str, tuple[datetime, datetime]]:
    """Each resettable counter's current free-plan window: key -> (start, end)."""
    period = current_period(None, now)
    plan = catalog.plan(FREE_PLAN_ID)
    periods = {key: plan.quota(key).period for key in QUOTA_KEYS}
    periods[AI_ACTIONS_FAIR_USE_KEY] = "day"
    windows: dict[str, tuple[datetime, datetime]] = {}
    for key, name in periods.items():
        start = period_start_for(name, now, period.start)
        end = period_end_for(name, start, period.end)
        if end is not None:  # lifetime counters follow stored rows, which are deleted for good
            windows[key] = (start, end)
    return windows


async def remember_usage(session: AsyncSession, user_id: uuid.UUID, email: str, now: datetime) -> int:
    """Call before the account is deleted. Returns how many counters were kept."""
    windows = _free_windows(await catalog_cache.get(session), now)
    rows = (await session.execute(
        select(FeatureUsage.key, FeatureUsage.period_start, FeatureUsage.used).where(FeatureUsage.user_id == user_id)
    )).all()
    hashed = email_hash(email)
    kept = 0
    for key, start, used in rows:
        window = windows.get(key)
        if window is None or window[0] != start or used <= 0:
            continue
        statement = insert(DeletedAccountUsage).values(
            email_hash=hashed, key=key, period_start=start, used=used, expires_at=window[1],
        )
        await session.execute(statement.on_conflict_do_update(
            index_elements=["email_hash", "key", "period_start"],
            set_={"used": func.greatest(DeletedAccountUsage.used, statement.excluded.used)},
        ))
        kept += 1
    return kept


async def restore_usage(session: AsyncSession, user_id: uuid.UUID, email: str | None, now: datetime) -> bool:
    """Applies carried-over usage to a new account, once. Updating the profile first locks it,
    so a second request for the same account waits until the counters are committed.
    True for the request that claimed the account's first sign-in, False for any later one."""
    claimed = await session.scalar(
        update(Profile)
        .where(Profile.id == user_id, Profile.usage_restored_at.is_(None))
        .values(usage_restored_at=now)
        .returning(Profile.id)
    )
    if claimed is None:
        return False
    if not email or not email.strip():
        return True
    rows = (await session.execute(
        select(DeletedAccountUsage.key, DeletedAccountUsage.period_start, DeletedAccountUsage.used).where(
            DeletedAccountUsage.email_hash == email_hash(email),
            DeletedAccountUsage.expires_at > now,
            # A marker, not a counter: whether the address already had its trial.
            DeletedAccountUsage.key != TRIAL_USED_KEY,
        )
    )).all()
    for key, start, used in rows:
        statement = insert(FeatureUsage).values(user_id=user_id, key=key, period_start=start, used=used)
        await session.execute(statement.on_conflict_do_update(
            index_elements=["user_id", "key", "period_start"],
            set_={"used": func.greatest(FeatureUsage.used, statement.excluded.used), "updated_at": func.now()},
        ))
    return True


async def purge_expired(session: AsyncSession, now: datetime) -> int:
    result = await session.execute(delete(DeletedAccountUsage).where(DeletedAccountUsage.expires_at <= now))
    return int(result.rowcount or 0)
