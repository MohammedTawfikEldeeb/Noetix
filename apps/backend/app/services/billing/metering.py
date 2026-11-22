"""Runs one AI request under the user's plan: authorise, take one unit of quota, stream.

`authorize_ai_call` runs before any response starts, so a plan or quota problem becomes an
ordinary HTTP error rather than a half-written stream. It spends exactly one unit of the
quota the action belongs to — which quota depends on the route and on the tier of the model
the user picked, so a summary on Claude Sonnet draws on the advanced allowance while the same
summary on GPT-OSS draws on the basic one. A basic-tier action also spends a shared daily
"ai_actions" ceiling (summaries + chat + note drafts combined), on top of its own monthly cap,
so Starter/Pro/Ultimate's higher numbers still have a hard daily top.

`MeteredLLM.stream_chat` is a drop-in for the provider's `stream_chat`. A call that produces
nothing at all gives its unit back, so a provider outage never costs the user an action.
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
from app.services.billing.pricing import estimate_input_tokens, provider_cost_egp
from app.services.billing.quotas import quotas_for
from app.services.billing.registry import Catalog, ModelSpec, catalog_cache
from app.services.llm.base import TokenUsage
from app.services.llm.factory import get_llm_provider

logger = logging.getLogger("noetix.billing")

MODEL_HEADER = "X-Noetix-Model"

# Which quota a basic-tier action spends. Suggested questions are a nicety thrown in beside a
# summary, so they are not metered on their own at the basic tier.
ROUTE_QUOTAS: dict[str, str | None] = {
    "webpage_summary": "basic_summaries",
    "video_summary": "basic_summaries",
    "note_draft": "note_drafts",
    "chat": "chat_messages",
    "questions": None,
}

# Above the basic tier the model, not the route, decides: one pooled allowance per tier.
TIER_QUOTAS = {"advanced": "advanced_actions", "deep": "deep_actions"}

# Basic-tier buckets whose spend also counts against the shared daily "ai_actions" ceiling —
# advanced/deep actions have their own monthly allowance instead, so they are not part of this.
FAIR_USE_ROUTE_KEYS = frozenset(key for key in ROUTE_QUOTAS.values() if key)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def quota_key_for(route: str, tier: str) -> str | None:
    """The quota one action spends, or None when the action is not metered."""
    return TIER_QUOTAS.get(tier) or ROUTE_QUOTAS.get(route)


def requested_model_header(x_noetix_model: str | None = Header(default=None, max_length=64)) -> str | None:
    """The model the client chose for this request. Absent, blank or "auto" means the plan default.

    The choice travels with the request rather than living in a stored preference, so what the
    user sees selected is exactly what runs, and no extra lookup happens on the hot path.
    """
    value = (x_noetix_model or "").strip()
    return None if value in ("", "auto") else value


class UnmeteredLLM:
    """The pre-billing behaviour: the env-configured provider and model, no quota.

    Used only while the catalog has no priced, active model, so deploying the plan system
    before pricing is entered cannot take the AI features down.
    """

    model_id: str | None = None

    def stream_chat(self, messages: list[dict[str, str]]) -> AsyncIterator[str]:
        return get_llm_provider().stream_chat(messages)

    def usage_snapshot(self) -> dict[str, object]:
        return {}


@dataclass
class MeteredLLM:
    model: ModelSpec
    plan_id: str
    route: str
    user_id: uuid.UUID | None
    max_output_tokens: int
    quota_key: str | None = None
    fair_use_spent: bool = False
    provider_factory: Callable = field(default=get_llm_provider, repr=False)
    quota_after: dict[str, object] | None = field(default=None, init=False)

    @property
    def model_id(self) -> str:
        return self.model.id

    def usage_snapshot(self) -> dict[str, object]:
        """What is left of the quota this call spent, to ride along with the response.

        Lets the client keep its usage display current without polling. Empty for guests and
        for calls that spent nothing (so there is nothing to report).
        """
        if self.quota_after is None or self.quota_key is None:
            return {}
        return {"usage": {self.quota_key: self.quota_after}}

    async def stream_chat(self, messages: list[dict[str, str]]) -> AsyncIterator[str]:
        request_id = uuid.uuid4()
        input_chars = sum(len(message.get("content", "")) for message in messages)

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
                # Shielded so a cancelled request still records what it used.
                await asyncio.shield(
                    self._record(request_id, input_chars, produced_chars, getattr(provider, "last_usage", None), status)
                )

    async def _record(
        self, request_id: uuid.UUID, input_chars: int, produced_chars: int, usage: TokenUsage | None, status: str
    ) -> None:
        """Log what the call cost us and, if it produced nothing, hand the quota unit back."""
        if usage is None:
            usage = (
                TokenUsage(estimate_input_tokens(input_chars), estimate_input_tokens(produced_chars))
                if produced_chars
                else TokenUsage()
            )
        produced_nothing = produced_chars == 0 and usage.output_tokens == 0
        try:
            async with get_system_session(self.user_id) as session:
                quotas = await quotas_for(session, self.user_id)
                if produced_nothing:
                    if self.quota_key:
                        await quotas.refund(self.quota_key)
                    if self.fair_use_spent:
                        await quotas.refund_fair_use()
                if self.quota_key:
                    self.quota_after = (await quotas.state(self.quota_key)).payload()
                session.add(
                    UsageEvent(
                        user_id=self.user_id,
                        event_type="ai_request",
                        request_id=request_id,
                        route=self.route,
                        model_id=self.model.id,
                        status=status,
                        tier=self.model.tier,
                        input_tokens=usage.input_tokens,
                        output_tokens=usage.output_tokens,
                        cache_read_tokens=usage.cache_read_tokens,
                        cache_write_tokens=usage.cache_write_tokens,
                        provider_cost_egp=provider_cost_egp(self.model.pricing, usage),
                    )
                )
        except Exception:
            # Never fail a served response over bookkeeping; surface it for reconciliation.
            logger.exception(
                "billing.usage_record_failed", extra={"request_id": str(request_id), "user_id": str(self.user_id)}
            )


def _guest_llm(catalog: Catalog, route: str) -> MeteredLLM:
    model = default_model(catalog, "free")
    return MeteredLLM(model, "free", route, None, catalog.max_output_for(model))


def _is_priced(catalog: Catalog) -> bool:
    return any(model.is_active for model in catalog.models.values())


async def authorize_ai_call(
    user_id: uuid.UUID | None,
    route: str,
    request: Request | None = None,
    requested_model: str | None = None,
) -> MeteredLLM | UnmeteredLLM:
    """Resolve the model for this request and spend its unit of quota, or refuse before any
    response starts.

    `requested_model` is checked against the user's plan (400 unknown, 403 not in plan);
    without one the plan default is used. Guests always run the free plan's default model,
    with a per-IP limit and no quota of their own.
    """
    if user_id is None:
        if request is not None:
            await limit_guest_ai(request)
        async with get_system_session() as session:
            catalog = await catalog_cache.get(session)
        return _guest_llm(catalog, route) if _is_priced(catalog) else UnmeteredLLM()

    async with get_system_session(user_id) as session:
        catalog = await catalog_cache.get(session)
        if not _is_priced(catalog):
            logger.warning("billing.catalog_unpriced_using_legacy_provider")
            return UnmeteredLLM()
        quotas = await quotas_for(session, user_id, _now())
        model = resolve_model(catalog, quotas.plan_id, requested=requested_model)
        key = quota_key_for(route, model.tier)
        fair_use_spent = False
        if key:
            await quotas.consume(key)
            if key in FAIR_USE_ROUTE_KEYS:
                await quotas.consume_fair_use(catalog.fair_use_daily_actions)
                fair_use_spent = True
    return MeteredLLM(
        model, quotas.plan_id, route, user_id, catalog.max_output_for(model),
        quota_key=key, fair_use_spent=fair_use_spent,
    )
