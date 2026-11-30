"""Periodic upkeep that keeps billing honest without anyone remembering to run it.

* Every hour, expired `auth_rate_limits` rows are deleted. A window that has passed is reset on
  its next hit anyway, so these rows only make the table grow forever.
* Every day, subscriptions are reconciled against the payment provider and its current state is
  applied. Whop disables a webhook endpoint after 72 hours of failures and never resends what
  it missed, so without this a dropped webhook would leave a plan wrong until someone noticed.

Started from the app's lifespan when `settings.run_maintenance_jobs` is on (the default in
production). Every API worker runs the loop, but each tick first claims a short-lived lease row
(in `auth_rate_limits`, committed in its own tiny transaction), so only one worker per interval
does the work. The job itself then runs with no transaction held open: reconciliation makes a
provider call per subscription, and holding a transaction (or an advisory xact lock) across
that would sit `idle in transaction`, pin a pooled connection and get cut off by
`idle_in_transaction_session_timeout`. Session-level advisory locks are avoided too, because a
transaction-mode pooler (PgBouncer, Supavisor) does not keep a session to hold them. Both jobs
are idempotent, so a rare overlap is harmless anyway. Run once by hand with:

    python -m app.services.maintenance
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete

from app.auth.rate_limit import _consume as consume_window
from app.db.models import AuthRateLimit
from app.db.session import get_system_session
from app.services.billing.carryover import purge_expired as purge_expired_carryover

logger = logging.getLogger("noetix.maintenance")

RATE_LIMIT_CLEANUP_SECONDS = 60 * 60
RECONCILE_SECONDS = 24 * 60 * 60
# Lets the app finish starting (and a deploy settle) before the first run.
FIRST_RUN_DELAY_SECONDS = 5 * 60


async def purge_expired_rate_limits(now: datetime | None = None) -> int:
    """Delete rate-limit windows that have already ended. Returns how many went."""
    now = now or datetime.now(UTC)
    async with get_system_session() as session:
        result = await session.execute(delete(AuthRateLimit).where(AuthRateLimit.expires_at < now))
        # Usage kept from deleted accounts goes as soon as its window has ended.
        await purge_expired_carryover(session, now)
    return int(result.rowcount or 0)


async def reconcile_subscriptions() -> int:
    """Apply each recurring payment provider's current state to every stored subscription that drifted."""
    from app.services.payments.reconcile import reconcile
    from app.services.payments.registry import recurring_providers

    total = 0
    for provider in recurring_providers():
        drifts = await reconcile(provider, apply=True)
        for drift in drifts:
            logger.warning(
                "maintenance.subscription_drift_fixed",
                extra={"user_id": str(drift.user_id), "stored": drift.stored, "provider": drift.provider_says},
            )
        total += len(drifts)
    return total


def lease_window(seconds: float) -> timedelta:
    """How long one claim keeps other workers off a job: a little under its interval, so the
    worker that ran it last can claim it again on its next tick despite timer drift."""
    return timedelta(seconds=seconds * 0.9)


async def claim_run(name: str, window: timedelta, now: datetime | None = None) -> bool:
    """Take this job's lease for `window`. True for exactly one caller per window.

    The claim commits on its own before the job starts, so no transaction stays open while
    the job runs. A worker that dies mid-job leaves the lease to lapse; the job is retried at
    the next interval, the same as a failed run.
    """
    now = now or datetime.now(UTC)
    async with get_system_session() as session:
        exceeded = await consume_window(session, f"maintenance:{name}", 1, window, now)
    return not exceeded


async def run_exclusive(name: str, job: Callable[[], Awaitable[int]], window: timedelta) -> int | None:
    """Run `job` unless another worker already claimed it for this window. None when skipped."""
    if not await claim_run(name, window):
        return None
    return await job()


async def _every(name: str, seconds: float, job: Callable[[], Awaitable[int]]) -> None:
    await asyncio.sleep(FIRST_RUN_DELAY_SECONDS)
    while True:
        try:
            done = await run_exclusive(name, job, lease_window(seconds))
            if done is not None:
                logger.info("maintenance.%s", name, extra={"count": done})
        except asyncio.CancelledError:
            raise
        except Exception:
            # A failed run (database or provider down) is retried at the next tick.
            logger.exception("maintenance.%s_failed", name)
        await asyncio.sleep(seconds)


def start_maintenance() -> list[asyncio.Task]:
    """Start the periodic jobs; the caller cancels the returned tasks on shutdown."""
    return [
        asyncio.create_task(_every("purge_rate_limits", RATE_LIMIT_CLEANUP_SECONDS, purge_expired_rate_limits)),
        asyncio.create_task(_every("reconcile_subscriptions", RECONCILE_SECONDS, reconcile_subscriptions)),
    ]


async def _run_once() -> None:
    print(f"purged {await purge_expired_rate_limits()} expired rate-limit row(s)")
    print(f"reconciled {await reconcile_subscriptions()} subscription(s)")


if __name__ == "__main__":
    asyncio.run(_run_once())
