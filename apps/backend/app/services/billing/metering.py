"""Runs one AI request under the user's plan: authorise, take one unit of quota, stream.

`authorize_ai_call` runs before any response starts, so a plan or quota problem becomes an
ordinary HTTP error rather than a half-written stream. It spends one use of the quota the
request belongs to — which quota depends on the route and on the tier of the model the user
picked: a summary on GPT-OSS costs one basic summary, while the same summary on Claude Sonnet
costs premium credits, as many as that model is weighted at (`Catalog.credits_for`). A long
source costs more uses (`charge_for_input`). A basic-tier action also spends a shared daily
"ai_actions" ceiling (summaries + chat + note drafts combined), on top of its own monthly cap,
so Starter/Pro/Ultimate's higher numbers still have a hard daily top.

`MeteredLLM` implements `LLMClient`. A call (or multi-pass operation) that produces nothing at
all gives its unit back once, so a provider outage never costs the user an action.
"""

import asyncio
import logging
import uuid
from collections.abc import AsyncIterator, Callable, Sequence
from contextlib import aclosing, asynccontextmanager
from dataclasses import dataclass, field
from datetime import datetime, timezone

from fastapi import Header

from app.db.models import UsageEvent
from app.db.session import get_system_session
from app.services.billing.entitlements import default_model, resolve_model
from app.services.billing.pricing import estimate_input_tokens, provider_cost_egp
from app.services.billing.quotas import quotas_for
from app.services.billing.registry import (
    PREMIUM_CREDITS_KEY,
    PREMIUM_INPUT_TOKENS_PER_ACTION,
    Catalog,
    ModelSpec,
    catalog_cache,
)
from app.services.llm.base import DEFAULT_TEMPERATURE, TokenUsage
from app.services.llm.factory import get_llm_provider
from app.utils.sse import guarded_stream

logger = logging.getLogger("noetix.billing")

MODEL_HEADER = "X-Noetix-Model"

# Which quota a basic-tier action spends. Suggested questions are a nicety thrown in beside a
# summary, so they are not metered on their own at the basic tier.
ROUTE_QUOTAS: dict[str, str | None] = {
    "webpage_summary": "basic_summaries",
    "pdf_summary": "basic_summaries",
    "video_summary": "basic_summaries",
    "note_draft": "note_drafts",
    "chat": "chat_messages",
    "pdf_chat": "chat_messages",
    "questions": None,
    "slide_deck": "slide_decks",
    # Rewriting one slide of a deck is free at the basic tier (capped per deck instead).
    "slide_rewrite": None,
}

# Above the basic tier the model, not the route, decides: one pool of credits for both tiers.
TIER_QUOTAS = {"advanced": PREMIUM_CREDITS_KEY, "deep": PREMIUM_CREDITS_KEY}

# Basic-tier buckets whose spend also counts against the shared daily "ai_actions" ceiling —
# premium models are bounded by their monthly credits instead, so they are not part of this.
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
    """The pre-billing behaviour: the env-configured SovereignEG provider and model, no quota.

    Used only while the catalog has no priced, active model, so deploying the plan system
    before pricing is entered cannot take the AI features down.
    """

    model_id: str | None = None
    context_window: int | None = None

    @asynccontextmanager
    async def multi_pass(self) -> AsyncIterator[None]:
        yield

    def stream_chat(
        self,
        messages: list[dict[str, str]],
        *,
        temperature: float | None = DEFAULT_TEMPERATURE,
        max_tokens: int | None = None,
        response_format: dict[str, object] | None = None,
    ) -> AsyncIterator[str]:
        return get_llm_provider().stream_chat(
            messages,
            temperature=temperature,
            max_tokens=max_tokens,
            response_format=response_format,
        )

    async def complete(
        self,
        messages: list[dict[str, str]],
        *,
        temperature: float | None = DEFAULT_TEMPERATURE,
        max_tokens: int | None = None,
        response_format: dict[str, object] | None = None,
    ) -> str:
        return await get_llm_provider().complete(
            messages,
            temperature=temperature,
            max_tokens=max_tokens,
            response_format=response_format,
        )

    def usage_snapshot(self) -> dict[str, object]:
        return {}

    async def charge_extra(self, units: int) -> None:
        return None

    async def charge_for_input(self, input_tokens: int, *, basic_units: int = 1) -> None:
        return None

    async def release(self) -> None:
        return None

    async def refund_unusable(self) -> None:
        return None

    def switch_model(self) -> bool:
        return False


@dataclass
class MeteredLLM:
    model: ModelSpec
    plan_id: str
    route: str
    user_id: uuid.UUID
    max_output_tokens: int
    quota_key: str | None = None
    fair_use_spent: bool = False
    # When the unit was taken. Refunds go back to that moment's quota window, so a request
    # that straddles midnight or a billing rollover refunds the window it was charged to.
    charged_at: datetime | None = None
    provider_factory: Callable = field(default=get_llm_provider, repr=False)
    quota_after: dict[str, object] | None = field(default=None, init=False)
    _produced_any: bool = field(default=False, init=False, repr=False)
    _quota_refunded: bool = field(default=False, init=False, repr=False)
    _defer_refund: bool = field(default=False, init=False, repr=False)
    # Uses taken beyond the first (a book-length summary costs more than one).
    extra_units: int = field(default=0, init=False)
    # What one use takes from `quota_key`: the model's premium credits, otherwise 1.
    unit_cost: int = 1
    # Models to move to, in order, when the current one fails or writes something unusable.
    # Only set for routes that pin their models (slide decks); the unit already taken covers them.
    fallbacks: list[tuple[ModelSpec, int]] = field(default_factory=list)

    def switch_model(self) -> bool:
        """Moves to the next fallback model for the calls that follow. False when none is left."""
        if not self.fallbacks:
            return False
        self.model, self.max_output_tokens = self.fallbacks.pop(0)
        return True

    @property
    def model_id(self) -> str:
        return self.model.id

    @property
    def context_window(self) -> int | None:
        return self.model.context_window

    @asynccontextmanager
    async def multi_pass(self) -> AsyncIterator[None]:
        """Groups multiple sub-calls (e.g., map-reduce summaries) under one quota unit.

        Individual calls still record their own UsageEvent for cost telemetry, while quota
        refunds are deferred until the full multi-pass finishes so partial failures never
        refund after earlier passes already produced output, and concurrent failures can
        never double-refund.
        """
        previous = self._defer_refund
        self._defer_refund = True
        try:
            yield
        finally:
            self._defer_refund = previous
            if not previous and not self._produced_any and not self._quota_refunded:
                await asyncio.shield(self._refund_if_unused())

    @property
    def _charged(self) -> int:
        """Everything taken from `quota_key` so far: what a refund has to give back."""
        return (1 + self.extra_units) * self.unit_cost

    async def charge_for_input(self, input_tokens: int, *, basic_units: int = 1) -> None:
        """Top this call up to what its input size costs, or raise a BillingError.

        A premium model costs one use per PREMIUM_INPUT_TOKENS_PER_ACTION of input, because its
        price makes long sources expensive. A basic model costs `basic_units`. Only the
        difference from what is already charged is taken.
        """
        units = (
            -(-input_tokens // PREMIUM_INPUT_TOKENS_PER_ACTION)
            if self.quota_key == PREMIUM_CREDITS_KEY
            else basic_units
        )
        await self.charge_extra(units - 1 - self.extra_units)

    async def charge_extra(self, units: int) -> None:
        """Take `units` more uses of this call's quota, or raise a BillingError. They are
        refunded together with the first one if nothing is produced."""
        if units <= 0 or not self.quota_key:
            return
        async with get_system_session(self.user_id) as session:
            quotas = await quotas_for(session, self.user_id, self.charged_at)
            await quotas.consume(self.quota_key, units * self.unit_cost)
        self.extra_units += units

    async def release(self) -> None:
        """Give the unit back if nothing has been produced yet, e.g. the request was rejected
        after authorisation or ended before reaching the model. Safe to call more than once
        and after a call already refunded: at most one refund ever happens."""
        await self._refund_if_unused()

    async def refund_unusable(self) -> None:
        """Give the unit back even though the model wrote something, because what it wrote could
        not be used (a slide deck with too few valid slides). At most one refund ever happens."""
        if self._quota_refunded:
            return
        self._produced_any = False
        self._defer_refund = False
        await self._refund_if_unused()

    def usage_snapshot(self) -> dict[str, object]:
        """What is left of the quota this call spent, to ride along with the response.

        Lets the client keep its usage display current without polling. Empty
        for calls that spent nothing (so there is nothing to report).
        """
        if self.quota_after is None or self.quota_key is None:
            return {}
        return {"usage": {self.quota_key: self.quota_after}}

    async def stream_chat(
        self,
        messages: list[dict[str, str]],
        *,
        temperature: float | None = DEFAULT_TEMPERATURE,
        max_tokens: int | None = None,
        response_format: dict[str, object] | None = None,
    ) -> AsyncIterator[str]:
        request_id = uuid.uuid4()
        input_chars = sum(len(message.get("content", "")) for message in messages)
        effective_max_tokens = min(max_tokens, self.max_output_tokens) if max_tokens else self.max_output_tokens

        produced_chars = 0
        status = "completed"
        stream = None
        try:
            # Inside the try so even an error opening the stream is recorded (and refunded).
            stream = self.provider_factory().stream_chat(
                messages,
                model=self.model.provider_model_id,
                max_tokens=effective_max_tokens,
                temperature=temperature,
                response_format=response_format,
                cache_prompt=self.model.explicit_cache,
            )
            async with aclosing(stream):
                async for chunk in stream:
                    if chunk:
                        if chunk.strip():
                            produced_chars += len(chunk)
                            self._produced_any = True
                    yield chunk
        except (asyncio.CancelledError, GeneratorExit):
            status = "interrupted"
            raise
        except BaseException:
            status = "failed"
            raise
        finally:
            usage = getattr(stream, "usage", None)
            # Shielded so a cancelled request still records what it used.
            await asyncio.shield(
                self._record(request_id, input_chars, produced_chars, usage, status)
            )

    async def complete(
        self,
        messages: list[dict[str, str]],
        *,
        temperature: float | None = DEFAULT_TEMPERATURE,
        max_tokens: int | None = None,
        response_format: dict[str, object] | None = None,
    ) -> str:
        chunks: list[str] = []
        async with aclosing(
            self.stream_chat(
                messages,
                temperature=temperature,
                max_tokens=max_tokens,
                response_format=response_format,
            )
        ) as stream:
            async for chunk in stream:
                chunks.append(chunk)
        return "".join(chunks).strip()

    async def _refund_if_unused(self) -> None:
        if self._produced_any or self._quota_refunded or self._defer_refund:
            return
        if not self.quota_key and not self.fair_use_spent:
            return
        self._quota_refunded = True
        try:
            async with get_system_session(self.user_id) as session:
                quotas = await quotas_for(session, self.user_id, self.charged_at)
                if self.quota_key:
                    await quotas.refund(self.quota_key, self._charged)
                if self.fair_use_spent:
                    await quotas.refund_fair_use()
                if self.quota_key:
                    self.quota_after = (await quotas.state(self.quota_key)).payload()
        except Exception:
            logger.exception("billing.usage_refund_failed", extra={"user_id": str(self.user_id)})

    async def _record(
        self, request_id: uuid.UUID, input_chars: int, produced_chars: int, usage: TokenUsage | None, status: str
    ) -> None:
        """Log what the call cost us and, if the whole action produced nothing, hand the quota unit back."""
        if usage is None:
            usage = (
                TokenUsage(estimate_input_tokens(input_chars), estimate_input_tokens(produced_chars))
                if produced_chars
                else TokenUsage()
            )
        produced_nothing = produced_chars == 0
        should_refund = (
            produced_nothing
            and not self._defer_refund
            and not self._produced_any
            and not self._quota_refunded
        )
        if should_refund:
            self._quota_refunded = True
        try:
            async with get_system_session(self.user_id) as session:
                quotas = await quotas_for(session, self.user_id, self.charged_at)
                if should_refund:
                    if self.quota_key:
                        await quotas.refund(self.quota_key, self._charged)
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


class ReleaseIfUnstarted:
    """Gives an AI unit back when a streamed response is abandoned before its body ever starts.

    A route's event generator releases the unit in its own `finally`, but a generator that is
    never iterated (the client left first) never runs that. Wrap the generator with `wrap` and
    pass this object as the response's background task: it releases only if the body never
    began, so the release still happens exactly once.
    """

    def __init__(self, llm: "MeteredLLM | UnmeteredLLM | None"):
        self.llm = llm
        self.started = False

    def wrap(self, events: AsyncIterator[str]) -> AsyncIterator[str]:
        async def run() -> AsyncIterator[str]:
            self.started = True
            async for item in guarded_stream(events):
                yield item

        return run()

    async def __call__(self) -> None:
        if not self.started and self.llm is not None:
            await self.llm.release()


def _is_priced(catalog: Catalog) -> bool:
    return any(model.is_active for model in catalog.models.values())


async def authorize_ai_call(
    user_id: uuid.UUID,
    route: str,
    requested_model: str | None = None,
    pinned_models: Sequence[str] | None = None,
) -> MeteredLLM | UnmeteredLLM:
    """Resolve the model for this request and spend its unit of quota, or refuse before any
    response starts.

    `pinned_models` is for routes that choose their own models (slide decks): the first one
    that is active runs, the rest are fallbacks for `MeteredLLM.switch_model`, and the user's
    own model choice is ignored. Only basic-tier models count, so the quota stays the same.

    `requested_model` is checked against the user's plan (400 unknown, 403 not in plan);
    without one the plan default is used.
    """
    async with get_system_session(user_id) as session:
        catalog = await catalog_cache.get(session)
        if not _is_priced(catalog):
            logger.warning("billing.catalog_unpriced_using_legacy_provider")
            return UnmeteredLLM()
        charged_at = _now()
        quotas = await quotas_for(session, user_id, charged_at)
        fallbacks: list[tuple[ModelSpec, int]] = []
        pinned = [
            catalog.models[name] for name in (pinned_models or ())
            if name in catalog.models and catalog.models[name].is_active and catalog.models[name].tier == "basic"
        ]
        if pinned:
            model = pinned[0]
            fallbacks = [(spec, catalog.max_output_for(spec)) for spec in pinned[1:]]
        else:
            model = resolve_model(catalog, quotas.plan_id, requested=requested_model)
        key = quota_key_for(route, model.tier)
        unit_cost = catalog.credits_for(model) if key == PREMIUM_CREDITS_KEY else 1
        fair_use_spent = False
        if key:
            await quotas.consume(key, unit_cost)
            if key in FAIR_USE_ROUTE_KEYS:
                await quotas.consume_fair_use(catalog.fair_use_daily_actions)
                fair_use_spent = True
    return MeteredLLM(
        model, quotas.plan_id, route, user_id, catalog.max_output_for(model),
        quota_key=key, fair_use_spent=fair_use_spent, charged_at=charged_at, unit_cost=unit_cost,
        fallbacks=fallbacks,
    )
