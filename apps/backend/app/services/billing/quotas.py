"""Per-feature quotas: how much of each metered feature a plan includes, and what is left.

Almost every limit is a plain count of the thing itself — summaries, chat messages,
transcripts, note drafts, saved highlights and notes — so the number the user sees on the
pricing page is the number the backend enforces. The one exception is `premium_credits`, the
pool advanced and deep models share, where one use costs credits according to the model.

Two kinds of counter sit behind a quota:

* stored rows (`highlights`, `notes`): counted from their own tables, so the figure cannot
  drift from reality and no backfill was ever needed;
* actions (`basic_summaries`, `chat_messages`, ...): counted in `feature_usage`, one row per
  (user, key, period start). A new period is simply a new row, so a reset needs no scheduler.

`consume` is a single statement with the cap in its WHERE clause, so two concurrent requests
can never take the same last unit. A request that produces nothing calls `refund`.
"""

import math
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from sqlalchemy import func, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import FeatureUsage, Highlight, Note, PdfContent
from app.services.billing.errors import PlanFeatureError, QuotaExceededError
from app.services.billing.registry import Catalog, Quota, catalog_cache
from app.services.billing.subscriptions import current_period, effective_plan_id, get_subscription

EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)

# Quotas whose usage is the number of rows the user has stored, not a counter we increment.
ROW_COUNTED = {"highlights": Highlight, "notes": Note}

# Everything the entitlements endpoint reports, in the order a plan card lists them.
QUOTA_KEYS = (
    "basic_summaries",
    "premium_credits",
    "chat_messages",
    "note_drafts",
    "transcripts",
    "highlights",
    "notes",
    "exports",
    "pdf_cloud_storage_mb",
)

PDF_CLOUD_STORAGE_KEY = "pdf_cloud_storage_mb"
BYTES_PER_MB = 1024 * 1024

FEATURE_KEYS = ("web_pdf_reader", "long_pdfs", "export_markdown", "priority_support")

# The shared daily ceiling below is invisible fine print, not a plan-card row: it does not
# live in any plan's `limits`, so it carries no upgrade recommendation (see `_refuse`).
AI_ACTIONS_FAIR_USE_KEY = "ai_actions"

# Shown when a quota runs out. Reads as "You have used your 20 chat messages for this month."
QUOTA_LABELS = {
    "basic_summaries": "summaries",
    "premium_credits": "premium credits",
    "chat_messages": "chat messages",
    "note_drafts": "AI note drafts",
    "transcripts": "YouTube transcripts",
    "highlights": "saved highlights",
    "notes": "saved notes",
    "exports": "Notion and Obsidian exports",
    PDF_CLOUD_STORAGE_KEY: "MB of cloud PDF storage",
    AI_ACTIONS_FAIR_USE_KEY: "AI actions",
}

PERIOD_LABELS = {"day": "today", "week": "this week", "month": "this month", "total": "in total"}


def period_start_for(period: str, now: datetime, billing_start: datetime) -> datetime:
    """When the current window for `period` began.

    Everything is anchored to the user's billing period so a renewal resets every counter at
    once: weeks are whole 7-day blocks counted from that anchor, and `total` never resets.
    """
    if period == "total":
        return EPOCH
    if period == "day":
        return now.astimezone(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    if period == "week":
        elapsed = max((now - billing_start).days, 0)
        return billing_start + timedelta(days=7 * (elapsed // 7))
    return billing_start


def period_end_for(period: str, start: datetime, billing_end: datetime) -> datetime | None:
    """When the current window closes, or None for a quota that never resets."""
    if period == "total":
        return None
    if period == "day":
        return start + timedelta(days=1)
    if period == "week":
        return min(start + timedelta(days=7), billing_end)
    return billing_end


@dataclass(frozen=True)
class QuotaState:
    quota: Quota
    used: int
    resets_at: datetime | None

    @property
    def remaining(self) -> int | None:
        return None if self.quota.unlimited else max(0, (self.quota.limit or 0) - self.used)

    def payload(self) -> dict[str, object]:
        return {
            "limit": self.quota.limit,
            "period": self.quota.period,
            "used": self.used,
            "remaining": self.remaining,
            "unlimited": self.quota.unlimited,
            "included": self.quota.included,
            "resets_at": self.resets_at.isoformat() if self.resets_at else None,
        }


class Quotas:
    """Reads and spends one user's quotas for one request."""

    def __init__(self, session: AsyncSession, user_id: uuid.UUID, catalog: Catalog, plan_id: str, now: datetime,
                 billing_start: datetime, billing_end: datetime):
        self.session = session
        self.user_id = user_id
        self.catalog = catalog
        self.plan_id = plan_id
        self.now = now
        self.billing_start = billing_start
        self.billing_end = billing_end

    @property
    def plan(self):
        return self.catalog.plan(self.plan_id)

    def quota(self, key: str) -> Quota:
        return self.plan.quota(key)

    def _window(self, quota: Quota) -> tuple[datetime, datetime | None]:
        start = period_start_for(quota.period, self.now, self.billing_start)
        return start, period_end_for(quota.period, start, self.billing_end)

    async def used_pdf_storage_bytes(self) -> int:
        return int(await self.session.scalar(
            select(func.coalesce(func.sum(PdfContent.file_size_bytes), 0)).where(
                PdfContent.user_id == self.user_id,
                PdfContent.storage_key.is_not(None),
            )
        ) or 0)

    async def used(self, key: str, quota: Quota | None = None) -> int:
        if key == PDF_CLOUD_STORAGE_KEY:
            total_bytes = await self.used_pdf_storage_bytes()
            return math.ceil(total_bytes / BYTES_PER_MB) if total_bytes > 0 else 0
        model = ROW_COUNTED.get(key)
        if model is not None:
            return int(await self.session.scalar(
                select(func.count()).select_from(model).where(model.user_id == self.user_id)
            ) or 0)
        start, _ = self._window(quota or self.quota(key))
        return int(await self.session.scalar(
            select(FeatureUsage.used).where(
                FeatureUsage.user_id == self.user_id, FeatureUsage.key == key, FeatureUsage.period_start == start
            )
        ) or 0)

    async def state(self, key: str) -> QuotaState:
        quota = self.quota(key)
        _, end = self._window(quota)
        return QuotaState(quota, await self.used(key), end)

    async def snapshot(self, keys: tuple[str, ...] = QUOTA_KEYS) -> dict[str, dict[str, object]]:
        return {key: (await self.state(key)).payload() for key in keys}

    def _refuse(self, key: str, quota: Quota, used: int, recommend_upgrade: bool = True, amount: int = 1) -> None:
        required_plan = self.catalog.plan_with_room(self.plan_id, key, used) if recommend_upgrade else None
        resets_at = self._window(quota)[1]
        raise QuotaExceededError(
            key=key,
            label=QUOTA_LABELS.get(key, key),
            limit=quota.limit or 0,
            period=quota.period,
            used=used,
            required_plan=required_plan,
            required_plan_name=self._plan_name(required_plan),
            plan_id=self.plan_id,
            plan_name=self._plan_name(self.plan_id),
            resets_at=resets_at.isoformat() if resets_at else None,
            amount=amount,
        )

    def _plan_name(self, plan_id: str | None) -> str | None:
        return self.catalog.plans[plan_id].name if plan_id and plan_id in self.catalog.plans else None

    async def check(self, key: str) -> None:
        """Refuse now if the quota has nothing left. Use before work that cannot be undone."""
        quota = self.quota(key)
        if quota.unlimited:
            return
        used = await self.used(key)
        if used >= (quota.limit or 0):
            self._refuse(key, quota, used)

    async def check_rows(self, key: str, used: int) -> None:
        """Row-counted variant for a caller that already has the count in hand."""
        quota = self.quota(key)
        if not quota.unlimited and used >= (quota.limit or 0):
            self._refuse(key, quota, used)

    async def check_pdf_storage_bytes(self, file_size_bytes: int, *, already_stored_bytes: int = 0) -> None:
        """Refuse if uploading `file_size_bytes` would exceed the plan's cloud PDF storage cap."""
        quota = self.quota(PDF_CLOUD_STORAGE_KEY)
        if quota.unlimited:
            return
        used_bytes = await self.used_pdf_storage_bytes()
        used_mb = math.ceil(used_bytes / BYTES_PER_MB) if used_bytes > 0 else 0
        if not quota.included:
            self._refuse(PDF_CLOUD_STORAGE_KEY, quota, used_mb)
        limit_bytes = (quota.limit or 0) * BYTES_PER_MB
        projected_bytes = max(0, used_bytes - max(0, already_stored_bytes)) + max(0, file_size_bytes)
        if projected_bytes > limit_bytes:
            self._refuse(PDF_CLOUD_STORAGE_KEY, quota, max(used_mb, math.ceil(projected_bytes / BYTES_PER_MB)))

    async def consume(self, key: str, amount: int = 1) -> None:
        """Take `amount` from the quota, or refuse."""
        await self._consume(self.quota(key), amount)

    async def consume_fair_use(self, limit: int) -> None:
        """A hard daily ceiling across summaries + chat messages + note drafts combined, on
        top of each one's own monthly cap. It is fine print, not a plan-card row, so running
        out never suggests an upgrade — no plan lifts this ceiling."""
        await self._consume(Quota(AI_ACTIONS_FAIR_USE_KEY, limit, "day"), 1, recommend_upgrade=False)

    async def _consume(self, quota: Quota, amount: int, recommend_upgrade: bool = True) -> None:
        """Atomic: the cap lives in the statement's WHERE, so two concurrent requests can
        never both take the last unit."""
        if quota.unlimited:
            return
        if not quota.included or amount > (quota.limit or 0):
            self._refuse(quota.key, quota, await self.used(quota.key, quota), recommend_upgrade, amount)
        start, _ = self._window(quota)
        statement = (
            insert(FeatureUsage)
            .values(user_id=self.user_id, key=quota.key, period_start=start, used=amount)
            .on_conflict_do_update(
                index_elements=["user_id", "key", "period_start"],
                set_={"used": FeatureUsage.used + amount, "updated_at": func.now()},
                where=FeatureUsage.used + amount <= (quota.limit or 0),
            )
            .returning(FeatureUsage.used)
        )
        if await self.session.scalar(statement) is None:
            self._refuse(quota.key, quota, await self.used(quota.key, quota), recommend_upgrade, amount)

    async def claim_once(self, key: str) -> bool:
        """A lifetime one-shot allowance outside the plan (the guest hand-off import). True the
        first time for this user, False ever after; atomic like `consume`."""
        statement = (
            insert(FeatureUsage)
            .values(user_id=self.user_id, key=key, period_start=EPOCH, used=1)
            .on_conflict_do_nothing(index_elements=["user_id", "key", "period_start"])
            .returning(FeatureUsage.used)
        )
        return await self.session.scalar(statement) is not None

    async def refund(self, key: str, amount: int = 1) -> None:
        """Give back units a request reserved but never used (the provider produced nothing)."""
        if self.quota(key).unlimited:
            return
        await self._refund_at(key, self._window(self.quota(key))[0], amount)

    async def refund_fair_use(self, amount: int = 1) -> None:
        """Give back a unit of the shared daily ceiling (not a real plan quota), using the
        same "today" window `consume_fair_use` wrote to."""
        await self._refund_at(AI_ACTIONS_FAIR_USE_KEY, self._window(Quota(AI_ACTIONS_FAIR_USE_KEY, None, "day"))[0], amount)

    async def _refund_at(self, key: str, start: datetime, amount: int) -> None:
        await self.session.execute(
            text(
                "UPDATE feature_usage SET used = GREATEST(used - :amount, 0), updated_at = now() "
                "WHERE user_id = :user_id AND key = :key AND period_start = :start"
            ),
            {"amount": amount, "user_id": self.user_id, "key": key, "start": start},
        )

    def require_feature(self, feature: str, label: str) -> None:
        if not self.plan.allows(feature):
            required = self.catalog.plan_with_feature(self.plan_id, feature)
            raise PlanFeatureError(
                feature,
                label,
                required,
                required_plan_name=self._plan_name(required),
                plan_id=self.plan_id,
                plan_name=self._plan_name(self.plan_id),
            )

    def features(self) -> dict[str, bool]:
        return {key: self.plan.allows(key) for key in FEATURE_KEYS}


async def quotas_for(session: AsyncSession, user_id: uuid.UUID, now: datetime | None = None) -> Quotas:
    """Load the user's plan and billing period and hand back a Quotas for this request."""
    now = now or datetime.now(timezone.utc)
    catalog = await catalog_cache.get(session)
    subscription = await get_subscription(session, user_id)
    plan_id = effective_plan_id(subscription, now)
    period = current_period(subscription, now)
    return Quotas(session, user_id, catalog, plan_id, now, period.start, period.end)


async def enforce_rows(session: AsyncSession, user_id: uuid.UUID, key: str) -> None:
    """Guard a stored-row quota (saved highlights, saved notes) before inserting one more.

    Takes a per-(user, quota) transaction lock first, so two concurrent saves cannot both count
    the same last free slot: the second waits until the first commits, then counts its row.
    Call it in the same transaction as the INSERT.
    """
    await session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"), {"key": f"rows:{user_id}:{key}"}
    )
    quotas = await quotas_for(session, user_id)
    await quotas.check_rows(key, await quotas.used(key))
