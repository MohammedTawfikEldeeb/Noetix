"""Re-sync subscriptions from the payment provider after missed webhooks.

Whop disables a webhook endpoint after 72 hours of failures and does not resend what happened
in that window, so run this after any outage:

    python -m app.services.payments.reconcile            # dry run, changes nothing
    python -m app.services.payments.reconcile --apply    # apply the provider's current state

The provider's current state is authoritative; each change goes through the same `apply_event`
the webhooks use, so the plan and its allowances follow.
"""

import asyncio
import sys
from dataclasses import dataclass
from datetime import datetime, timezone

from sqlalchemy import select

from app.db.models import Subscription
from app.db.session import get_system_session
from app.services.billing.registry import load_catalog
from app.services.billing.subscriptions import EventType, apply_event, lock_user
from app.services.payments.base import IgnoredEvent, PaymentError, PaymentProvider, ResolvedEvent
from app.services.payments.registry import get_provider, recurring_providers


@dataclass(frozen=True)
class Drift:
    user_id: object
    provider_subscription_id: str
    stored: str
    provider_says: str


def describe_stored(sub: Subscription) -> str:
    return f"{sub.plan_id}/{sub.status}/cancel_at_end={sub.cancel_at_period_end}/until {sub.current_period_end:%Y-%m-%d}"


def describe_event(resolved: ResolvedEvent) -> str:
    event = resolved.event
    if event.plan_id and event.period_end:
        return f"{event.plan_id}/{event.type.value}/until {event.period_end:%Y-%m-%d}"
    return event.type.value


def differs(sub: Subscription, resolved: ResolvedEvent) -> bool:
    event = resolved.event
    if event.type in (EventType.CREATED, EventType.RENEWED, EventType.UPGRADED, EventType.DOWNGRADED):
        return (
            sub.plan_id != event.plan_id
            or sub.status != "active"
            or sub.cancel_at_period_end
            or sub.current_period_end != event.period_end
        )
    if event.type is EventType.CANCELLED:
        # An ended subscription stays ended (apply_event), though Whop still calls it "canceled".
        return sub.status not in ("cancelled", "expired")
    if event.type is EventType.EXPIRED:
        return sub.status != "expired"
    return sub.status != "past_due"


async def reconcile(provider: PaymentProvider, apply: bool) -> list[Drift]:
    """Each provider call happens outside any transaction, and each change commits in its own
    short one under the user's billing lock, so a slow provider never holds locks or a pooled
    connection, and a webhook that lands meanwhile is not overwritten with an older read."""
    now = datetime.now(timezone.utc)
    drifts: list[Drift] = []
    async with get_system_session() as session:
        catalog = await load_catalog(session)
        targets = (
            await session.execute(
                select(Subscription.user_id, Subscription.provider_subscription_id).where(
                    Subscription.provider == provider.name, Subscription.provider_subscription_id.is_not(None)
                )
            )
        ).all()
    for user_id, provider_subscription_id in targets:
        try:
            resolved = await provider.fetch_state(str(provider_subscription_id), catalog)
        except (IgnoredEvent, PaymentError) as reason:
            print(f"skip {user_id}: {reason}")
            continue
        async with get_system_session(user_id) as session:
            await lock_user(session, user_id)
            sub = await session.get(Subscription, user_id)
            if sub is None or sub.provider_subscription_id != provider_subscription_id or not differs(sub, resolved):
                continue
            drifts.append(Drift(user_id, str(provider_subscription_id), describe_stored(sub), describe_event(resolved)))
            if apply:
                await apply_event(session, catalog, user_id, resolved.event, now)
                if resolved.manage_url:
                    sub.provider_manage_url = resolved.manage_url
    return drifts


def main() -> None:
    apply = "--apply" in sys.argv
    provider_name = None
    if "--provider" in sys.argv:
        idx = sys.argv.index("--provider")
        if idx + 1 < len(sys.argv):
            provider_name = sys.argv[idx + 1]
    targets = [get_provider(provider_name)] if provider_name else recurring_providers()
    drifts: list[Drift] = []
    for provider in targets:
        drifts.extend(asyncio.run(reconcile(provider, apply)))
    for item in drifts:
        print(f"{item.user_id} {item.provider_subscription_id}: stored {item.stored} -> provider {item.provider_says}")
    print(f"{len(drifts)} subscription(s) {'updated' if apply else 'differ (dry run, nothing changed)'}.")


if __name__ == "__main__":
    main()
