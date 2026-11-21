"""Runs one AI request under the user's plan: authorise, hold credits, stream, settle.

`authorize_ai_call` runs before any response starts, so plan and balance problems become
ordinary HTTP errors. `MeteredLLM.stream_chat` is a drop-in for the provider's `stream_chat`:
every call reserves a worst-case hold, and a `finally` settles it at the provider-reported
cost even when the client disconnects or the provider fails mid-stream.
"""

import asyncio
import logging
import uuid
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass, field
from datetime import datetime, timezone

from fastapi import Header, Request

from app.auth.rate_limit import limit_guest_ai
from app.db.models import UsageEvent
from app.db.session import get_system_session
from app.services.billing.entitlements import default_model, resolve_model
from app.services.billing.errors import InsufficientCreditsError, PremiumCapReachedError
from app.services.billing.ledger import CreditLedger
from app.services.billing.pricing import (
    CREDIT_SCALE,
    CreditRates,
    credits_for_cost,
    estimate_hold,
    estimate_input_tokens,
    provider_cost_egp,
)
from app.services.billing.registry import Catalog, ModelSpec, catalog_cache
from app.services.billing.subscriptions import current_period, effective_plan_id, get_subscription, refresh_credits
from app.services.llm.base import TokenUsage
from app.services.llm.factory import get_llm_provider

logger = logging.getLogger("noetix.billing")


def _now() -> datetime:
    return datetime.now(timezone.utc)


MODEL_HEADER = "X-Noetix-Model"


def requested_model_header(x_noetix_model: str | None = Header(default=None, max_length=64)) -> str | None:
    """The model the client chose for this request. Absent, blank or "auto" means the plan default.

    The choice travels with the request rather than living in a stored preference, so what the
    user sees selected is exactly what runs, and no extra lookup happens on the hot path.
    """
    value = (x_noetix_model or "").strip()
    return None if value in ("", "auto") else value


class UnmeteredLLM:
    """The pre-billing behaviour: the env-configured provider and model, no credits.

    Used only while the catalog has no priced, active model, so deploying billing before
    pricing is entered cannot take the AI features down.
    """

    model_id: str | None = None

    def stream_chat(self, messages: list[dict[str, str]]) -> AsyncIterator[str]:
        return get_llm_provider().stream_chat(messages)

    def credits_snapshot(self) -> dict[str, object]:
        return {}


@dataclass
class MeteredLLM:
    model: ModelSpec
    plan_id: str
    route: str
    user_id: uuid.UUID | None
    rates: CreditRates
    max_output_tokens: int
    provider_factory: Callable = field(default=get_llm_provider, repr=False)
    balance_after: int | None = field(default=None, init=False)

    @property
    def model_id(self) -> str:
        return self.model.id

    def credits_snapshot(self) -> dict[str, object]:
        """The remaining balance after this call settled, to ride along with the response.

        Lets the client keep its credit display current without polling. Empty for guests and
        for calls that never settled (nothing changed, so there is nothing to report).
        """
        if self.balance_after is None:
            return {}
        return {"credits": {"balance": round(self.balance_after / CREDIT_SCALE, 2)}}

    async def stream_chat(self, messages: list[dict[str, str]]) -> AsyncIterator[str]:
        request_id = uuid.uuid4()
        input_chars = sum(len(message.get("content", "")) for message in messages)
        if self.user_id is not None:
            await self._reserve(request_id, input_chars)

        provider = self.provider_factory()
        produced_chars = 0
        status = "completed"
        try:
            async for chunk in provider.stream_chat(
                messages, model=self.model.provider_model_id, max_tokens=self.max_output_tokens
            ):
                produced_chars += len(chunk)
                yield chunk
        except (asyncio.CancelledError, GeneratorExit):
            status = "interrupted"
            raise
        except BaseException:
            status = "failed"
            raise
        finally:
            if self.user_id is not None:
                # Shielded so a cancelled request still settles its hold.
                await asyncio.shield(
                    self._settle(request_id, input_chars, produced_chars, getattr(provider, "last_usage", None), status)
                )

    async def _reserve(self, request_id: uuid.UUID, input_chars: int) -> None:
        hold = estimate_hold(self.model.pricing, self.rates, input_chars, self.max_output_tokens)
        now = _now()
        async with get_system_session(self.user_id) as session:
            await CreditLedger(session).reserve(self.user_id, request_id, hold, now)

    async def _settle(
        self, request_id: uuid.UUID, input_chars: int, produced_chars: int, usage: TokenUsage | None, status: str
    ) -> None:
        if usage is None:
            # No provider usage and no output means nothing was generated: refund in full.
            usage = (
                TokenUsage(estimate_input_tokens(input_chars), estimate_input_tokens(produced_chars))
                if produced_chars
                else TokenUsage()
            )
        cost = provider_cost_egp(self.model.pricing, usage)
        credits = credits_for_cost(cost, self.model.pricing, self.rates)
        try:
            async with get_system_session(self.user_id) as session:
                ledger = CreditLedger(session)
                charged = await ledger.settle(self.user_id, request_id, credits, _now())
                self.balance_after = await ledger.balance(self.user_id, _now())
                session.add(
                    UsageEvent(
                        user_id=self.user_id,
                        event_type="ai_request",
                        request_id=request_id,
                        route=self.route,
                        model_id=self.model.id,
                        status=status,
                        is_premium=self.model.is_premium,
                        input_tokens=usage.input_tokens,
                        output_tokens=usage.output_tokens,
                        cache_read_tokens=usage.cache_read_tokens,
                        cache_write_tokens=usage.cache_write_tokens,
                        provider_cost_egp=cost,
                        credits_charged=charged,
                    )
                )
        except Exception:
            # The hold stays in place (the user is never undercharged); surface it for reconciliation.
            logger.exception("billing.settle_failed", extra={"request_id": str(request_id), "user_id": str(self.user_id)})


def _guest_llm(catalog: Catalog, route: str) -> MeteredLLM:
    model = default_model(catalog, "free")
    return MeteredLLM(model, "free", route, None, catalog.rates, catalog.max_output_for(model))


def _is_priced(catalog: Catalog) -> bool:
    return any(model.is_active for model in catalog.models.values())


async def authorize_ai_call(
    user_id: uuid.UUID | None,
    route: str,
    request: Request | None = None,
    requested_model: str | None = None,
) -> MeteredLLM | UnmeteredLLM:
    """Resolve the model for this request and refuse early if the user cannot afford any call.

    `requested_model` is checked against the user's plan (400 unknown, 403 not in plan); without
    one the plan default is used. Guests always run the free plan's default model, with a per-IP
    limit and no ledger.
    """
    if user_id is None:
        if request is not None:
            await limit_guest_ai(request)
        async with get_system_session() as session:
            catalog = await catalog_cache.get(session)
        return _guest_llm(catalog, route) if _is_priced(catalog) else UnmeteredLLM()

    now = _now()
    async with get_system_session(user_id) as session:
        catalog = await catalog_cache.get(session)
        if not _is_priced(catalog):
            logger.warning("billing.catalog_unpriced_using_legacy_provider")
            return UnmeteredLLM()
        ledger = CreditLedger(session)
        await ledger.lock_user(user_id)
        subscription = await get_subscription(session, user_id)
        plan_id = effective_plan_id(subscription, now)
        plan = catalog.plan(plan_id)
        period = current_period(subscription, now)
        model = resolve_model(catalog, plan_id, requested=requested_model)
        await refresh_credits(ledger, user_id, plan, period, now)
        if await ledger.balance(user_id, now) <= 0:
            raise InsufficientCreditsError()
        if model.is_premium and plan.premium_credit_cap is not None:
            if await ledger.premium_spent(user_id, period.start) >= plan.premium_credit_cap:
                raise PremiumCapReachedError()
    return MeteredLLM(model, plan_id, route, user_id, catalog.rates, catalog.max_output_for(model))
