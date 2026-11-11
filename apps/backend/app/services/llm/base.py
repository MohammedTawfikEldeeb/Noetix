import json
from collections.abc import AsyncIterator

import httpx


class LLMProviderError(Exception):
    """Raised when a configured model provider cannot return a response."""


class OpenAICompatibleProvider:
    """Shared streaming implementation for OpenAI-compatible chat APIs."""

    def __init__(self, *, base_url: str, api_key: str | None, model: str):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model

    async def stream_chat(self, messages: list[dict[str, str]]) -> AsyncIterator[str]:
        if not self.api_key:
            raise LLMProviderError("Add the API key for the selected LLM provider to apps/backend/.env.")

        headers = {"Authorization": f"Bearer {self.api_key}", "Content-Type": "application/json"}
        payload = {"model": self.model, "messages": messages, "stream": True, "temperature": 0.3}
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(90, connect=15)) as client:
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
                        choices = event.get("choices") or []
                        if choices:
                            delta = choices[0].get("delta", {}).get("content")
                            if isinstance(delta, str) and delta:
                                yield delta
        except httpx.HTTPError as error:
            raise LLMProviderError(f"Could not connect to the LLM provider: {error}") from error
