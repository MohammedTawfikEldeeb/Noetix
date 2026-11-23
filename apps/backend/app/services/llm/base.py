import json
from collections.abc import AsyncIterator
from dataclasses import dataclass

import httpx

from app.utils.http import shared_client

LLM_TIMEOUT = httpx.Timeout(90, connect=15)

class LLMProviderError(Exception):
    """Raised when a configured model provider cannot return a response."""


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


class OpenAICompatibleProvider:
    """Shared streaming implementation for OpenAI-compatible chat APIs."""

    def __init__(self, *, base_url: str, api_key: str | None, model: str):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model
        self.last_usage: TokenUsage | None = None

    def prepare_messages(self, messages: list[dict[str, str]], model: str) -> list[dict]:
        """Hook for provider-specific message shaping. OpenAI-style APIs cache a repeated
        prompt prefix automatically, so by default messages go out unchanged."""
        return messages

    async def stream_chat(
        self,
        messages: list[dict[str, str]],
        *,
        model: str | None = None,
        max_tokens: int | None = None,
    ) -> AsyncIterator[str]:
        if not self.api_key:
            raise LLMProviderError("Add the API key for the selected LLM provider to apps/backend/.env.")

        self.last_usage = None
        headers = {"Authorization": f"Bearer {self.api_key}", "Content-Type": "application/json"}
        payload: dict = {
            "model": model or self.model,
            "messages": self.prepare_messages(messages, model or self.model),
            "stream": True,
            "stream_options": {"include_usage": True},
            "temperature": 0.3,
        }
        if max_tokens:
            payload["max_tokens"] = max_tokens
        try:
            client = shared_client("llm", timeout=LLM_TIMEOUT)
            async with client.stream(
                "POST", f"{self.base_url}/chat/completions", headers=headers, json=payload
            ) as response:
                if response.is_error:
                    detail = (await response.aread()).decode("utf-8", errors="replace")
                    raise LLMProviderError(
                        f"LLM provider returned HTTP {response.status_code}: {detail[:400]}"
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
                    usage = parse_usage(event.get("usage"))
                    if usage:
                        self.last_usage = usage
                    choices = event.get("choices") or []
                    if choices:
                        delta = choices[0].get("delta", {}).get("content")
                        if isinstance(delta, str) and delta:
                            yield delta
        except httpx.HTTPError as error:
            raise LLMProviderError(f"Could not connect to the LLM provider: {error}") from error
