import asyncio
import json
import logging
import random
from collections.abc import AsyncIterator, Callable
from contextlib import AbstractAsyncContextManager, aclosing
from dataclasses import dataclass
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from typing import Protocol, runtime_checkable

import httpx

from app.services.llm.speed import REASONING_EFFORT
from app.utils.http import shared_client

logger = logging.getLogger("noetix.llm")

LLM_TIMEOUT = httpx.Timeout(read=90.0, connect=15.0, write=30.0, pool=15.0)
DEFAULT_TEMPERATURE = 0.3
RETRYABLE_STATUS_CODES = frozenset({408, 429, 500, 502, 503, 504})
# A provider asking us to wait longer than this is not worth holding the user's request open for.
MAX_RETRY_AFTER_SECONDS = 10.0
# Below this the cache write costs more than it can save.
MIN_CACHEABLE_CHARS = 4_000


class LLMProviderError(Exception):
    """Raised when the configured LLM provider cannot return a response."""

    def __init__(
        self,
        message: str,
        *,
        status_code: int | None = None,
        retryable: bool = False,
        provider: str | None = None,
        retry_after: float | None = None,
    ):
        super().__init__(message)
        self.status_code = status_code
        self.retryable = retryable
        self.provider = provider
        self.retry_after = retry_after


@dataclass(frozen=True)
class TokenUsage:
    """Provider-reported token counts. input_tokens includes cached tokens."""

    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_tokens: int = 0
    cache_write_tokens: int = 0


def _int(value: object) -> int:
    return value if isinstance(value, int) and not isinstance(value, bool) and value > 0 else 0


def parse_usage(raw: object) -> TokenUsage | None:
    if not isinstance(raw, dict):
        return None
    details = raw.get("prompt_tokens_details")
    details = details if isinstance(details, dict) else {}
    cache_read = _int(details.get("cached_tokens")) or _int(raw.get("cache_read_input_tokens"))
    cache_write = _int(details.get("cache_write_tokens")) or _int(raw.get("cache_creation_input_tokens"))
    return TokenUsage(
        input_tokens=_int(raw.get("prompt_tokens")),
        output_tokens=_int(raw.get("completion_tokens")),
        cache_read_tokens=cache_read,
        cache_write_tokens=cache_write,
    )


def parse_retry_after(value: str | None) -> float | None:
    """Seconds to wait from a Retry-After header (delta-seconds or an HTTP date), or None."""
    if not value:
        return None
    try:
        return max(0.0, float(value))
    except ValueError:
        pass
    try:
        when = parsedate_to_datetime(value)
    except (TypeError, ValueError):
        return None
    if when.tzinfo is None:
        when = when.replace(tzinfo=timezone.utc)
    return max(0.0, (when - datetime.now(timezone.utc)).total_seconds())


def mark_cacheable(messages: list[dict[str, str]]) -> list[dict]:
    """Marks a long system prompt (the source transcript or page) with a cache_control breakpoint,
    for models that cache a prefix only when told to, so follow-up turns re-read it at the
    cached-token price instead of full price."""
    prepared: list[dict] = []
    for message in messages:
        content = message.get("content")
        if message.get("role") == "system" and isinstance(content, str) and len(content) >= MIN_CACHEABLE_CHARS:
            prepared.append({
                "role": "system",
                "content": [{"type": "text", "text": content, "cache_control": {"type": "ephemeral"}}],
            })
        else:
            prepared.append(message)
    return prepared


class ChatStream:
    """One call's async stream of text deltas. `usage` is set once the provider reports it."""

    def __init__(self, produce: Callable[["ChatStream"], AsyncIterator[str]]):
        self.usage: TokenUsage | None = None
        self._iterator = produce(self)

    def __aiter__(self) -> "ChatStream":
        return self

    async def __anext__(self) -> str:
        return await self._iterator.__anext__()

    async def aclose(self) -> None:
        close = getattr(self._iterator, "aclose", None)
        if close is not None:
            await close()


@runtime_checkable
class LLMClient(Protocol):
    """What routes and services call: MeteredLLM and UnmeteredLLM.

    Providers are the transport beneath these and are not LLMClients themselves: they take a
    raw provider model id and know nothing of plans, quotas or the catalog.
    """

    @property
    def model_id(self) -> str | None: ...

    @property
    def context_window(self) -> int | None: ...

    def switch_model(self) -> bool:
        """Moves to the next fallback model, if the route set any. False when there is none."""
        ...

    def multi_pass(self) -> AbstractAsyncContextManager[None]:
        """Groups several calls (e.g., a map-reduce summary) into one billed action."""
        ...

    def usage_snapshot(self) -> dict[str, object]: ...

    async def release(self) -> None:
        """Hands back the quota unit if nothing was produced (the request ended early)."""
        ...

    def stream_chat(
        self,
        messages: list[dict[str, str]],
        *,
        temperature: float | None = DEFAULT_TEMPERATURE,
        max_tokens: int | None = None,
        response_format: dict[str, object] | None = None,
    ) -> AsyncIterator[str]: ...

    async def complete(
        self,
        messages: list[dict[str, str]],
        *,
        temperature: float | None = DEFAULT_TEMPERATURE,
        max_tokens: int | None = None,
        response_format: dict[str, object] | None = None,
    ) -> str: ...


class OpenAICompatibleProvider:
    """Stateless streaming client for any OpenAI-compatible chat completions API."""

    def __init__(
        self,
        *,
        base_url: str,
        api_key: str | None,
        model: str,
        provider_name: str,
        missing_key_message: str | None = None,
        max_retries: int = 2,
        retry_base_delay: float = 0.5,
    ):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model
        self.provider_name = provider_name
        self.missing_key_message = missing_key_message or f"No API key is configured for {provider_name}."
        self.max_retries = max_retries
        self.retry_base_delay = retry_base_delay

    def stream_chat(
        self,
        messages: list[dict[str, str]],
        *,
        model: str | None = None,
        max_tokens: int | None = None,
        temperature: float | None = DEFAULT_TEMPERATURE,
        response_format: dict[str, object] | None = None,
        cache_prompt: bool = False,
        reasoning_effort: str | None = None,
    ) -> ChatStream:
        return ChatStream(
            lambda stream: self._stream_chat_iter(
                messages,
                stream=stream,
                model=model,
                max_tokens=max_tokens,
                temperature=temperature,
                response_format=response_format,
                cache_prompt=cache_prompt,
                reasoning_effort=reasoning_effort,
            )
        )

    async def complete(
        self,
        messages: list[dict[str, str]],
        *,
        model: str | None = None,
        max_tokens: int | None = None,
        temperature: float | None = DEFAULT_TEMPERATURE,
        response_format: dict[str, object] | None = None,
        cache_prompt: bool = False,
    ) -> str:
        chunks: list[str] = []
        async with aclosing(
            self.stream_chat(
                messages,
                model=model,
                max_tokens=max_tokens,
                temperature=temperature,
                response_format=response_format,
                cache_prompt=cache_prompt,
            )
        ) as stream:
            async for chunk in stream:
                chunks.append(chunk)
        return "".join(chunks).strip()

    def _retry_delay(self, attempt: int, error: LLMProviderError) -> float | None:
        """Jittered exponential backoff, stretched to honour Retry-After; None to give up."""
        backoff = self.retry_base_delay * (2**attempt)
        delay = random.uniform(backoff / 2, backoff)
        if error.retry_after is not None:
            if error.retry_after > MAX_RETRY_AFTER_SECONDS:
                return None
            delay = max(delay, error.retry_after)
        return delay

    async def embed(self, inputs: list[str], *, model: str) -> tuple[list[list[float]], int]:
        """Embed `inputs` with an OpenAI-compatible `/embeddings` model.

        Returns the vectors in input order and the prompt tokens the provider billed. Retries
        transient failures with the same backoff as chat calls.
        """
        if not self.api_key:
            raise LLMProviderError(self.missing_key_message, retryable=False, provider=self.provider_name)
        if not inputs:
            return [], 0
        headers = {"Authorization": f"Bearer {self.api_key}", "Content-Type": "application/json"}
        payload = {"model": model, "input": inputs}
        for attempt in range(self.max_retries + 1):
            try:
                client = shared_client("llm", timeout=LLM_TIMEOUT)
                response = await client.post(f"{self.base_url}/embeddings", headers=headers, json=payload)
                if response.is_error:
                    raise LLMProviderError(
                        f"Embedding provider returned HTTP {response.status_code}: {response.text[:400]}",
                        status_code=response.status_code,
                        retryable=response.status_code in RETRYABLE_STATUS_CODES,
                        provider=self.provider_name,
                        retry_after=parse_retry_after(response.headers.get("retry-after")),
                    )
                body = response.json()
                rows = sorted(body.get("data") or [], key=lambda row: row.get("index", 0))
                vectors = [row["embedding"] for row in rows]
                if len(vectors) != len(inputs):
                    raise LLMProviderError(
                        f"Embedding provider returned {len(vectors)} vectors for {len(inputs)} inputs.",
                        retryable=False, provider=self.provider_name,
                    )
                return vectors, _int((body.get("usage") or {}).get("prompt_tokens"))
            except httpx.HTTPError as error:
                provider_error = LLMProviderError(
                    f"Could not connect to the embedding provider: {error}", retryable=True, provider=self.provider_name,
                )
            except LLMProviderError as error:
                provider_error = error
            delay = self._retry_delay(attempt, provider_error) if provider_error.retryable and attempt < self.max_retries else None
            if delay is None:
                raise provider_error
            await asyncio.sleep(delay)
        raise AssertionError("unreachable")

    async def _stream_chat_iter(
        self,
        messages: list[dict[str, str]],
        *,
        stream: ChatStream,
        model: str | None,
        max_tokens: int | None,
        temperature: float | None,
        response_format: dict[str, object] | None,
        cache_prompt: bool,
        reasoning_effort: str | None = None,
    ) -> AsyncIterator[str]:
        if not self.api_key:
            raise LLMProviderError(self.missing_key_message, retryable=False, provider=self.provider_name)

        effective_model = model or self.model
        headers = {"Authorization": f"Bearer {self.api_key}", "Content-Type": "application/json"}
        payload: dict[str, object] = {
            "model": effective_model,
            "messages": mark_cacheable(messages) if cache_prompt else messages,
            "stream": True,
            "stream_options": {"include_usage": True},
        }
        if temperature is not None:
            payload["temperature"] = temperature
        if max_tokens:
            payload["max_tokens"] = max_tokens
        if response_format is not None:
            payload["response_format"] = response_format
        effort = reasoning_effort or REASONING_EFFORT.get(effective_model)
        if effort:
            payload["reasoning_effort"] = effort

        for attempt in range(self.max_retries + 1):
            yielded_any = False
            stream.usage = None
            try:
                client = shared_client("llm", timeout=LLM_TIMEOUT)
                async with client.stream(
                    "POST", f"{self.base_url}/chat/completions", headers=headers, json=payload
                ) as response:
                    if response.is_error:
                        detail = (await response.aread()).decode("utf-8", errors="replace")
                        response_headers = getattr(response, "headers", None) or {}
                        raise LLMProviderError(
                            f"LLM provider returned HTTP {response.status_code}: {detail[:400]}",
                            status_code=response.status_code,
                            retryable=response.status_code in RETRYABLE_STATUS_CODES,
                            provider=self.provider_name,
                            retry_after=parse_retry_after(response_headers.get("retry-after")),
                        )
                    async for line in response.aiter_lines():
                        if not line.startswith("data:"):
                            continue
                        data = line[5:].strip()
                        if data == "[DONE]":
                            return
                        try:
                            event = json.loads(data)
                        except ValueError:
                            continue
                        if not isinstance(event, dict):
                            continue
                        if event.get("error"):
                            err = event["error"]
                            err_msg = err.get("message") if isinstance(err, dict) else str(err)
                            raw_code = err.get("code") if isinstance(err, dict) else None
                            err_code = raw_code if isinstance(raw_code, int) and not isinstance(raw_code, bool) else None
                            raise LLMProviderError(
                                f"LLM provider stream error: {str(err_msg)[:400]}",
                                status_code=err_code,
                                retryable=err_code in RETRYABLE_STATUS_CODES if err_code is not None else False,
                                provider=self.provider_name,
                            )
                        usage = parse_usage(event.get("usage"))
                        if usage:
                            stream.usage = usage
                        choices = event.get("choices") or []
                        if choices:
                            delta = choices[0].get("delta", {}).get("content")
                            if isinstance(delta, str) and delta:
                                yielded_any = True
                                yield delta
                    return
            except httpx.HTTPError as error:
                provider_error = LLMProviderError(
                    f"Could not connect to the LLM provider: {error}",
                    retryable=True,
                    provider=self.provider_name,
                )
            except LLMProviderError as error:
                provider_error = error

            delay = (
                self._retry_delay(attempt, provider_error)
                if provider_error.retryable and not yielded_any and attempt < self.max_retries
                else None
            )
            if delay is None:
                raise provider_error
            logger.warning(
                "llm.retry_attempt",
                extra={
                    "provider": self.provider_name,
                    "model": effective_model,
                    "attempt": attempt + 1,
                    "status_code": provider_error.status_code,
                    "delay_seconds": delay,
                },
            )
            if delay > 0:
                await asyncio.sleep(delay)
