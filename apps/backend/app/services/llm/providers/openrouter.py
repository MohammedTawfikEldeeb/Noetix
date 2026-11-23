from app.config.settings import settings
from app.services.llm.base import OpenAICompatibleProvider

# Models that cache a prompt prefix only when it is marked explicitly. OpenAI, DeepSeek, Grok
# and most others cache a repeated prefix on their own and need nothing here.
EXPLICIT_CACHE_PREFIXES = ("anthropic/", "google/gemini")
# Below this the cache write costs more than it can save.
MIN_CACHEABLE_CHARS = 4_000


class OpenRouterProvider(OpenAICompatibleProvider):
    def __init__(self):
        super().__init__(
            base_url="https://openrouter.ai/api/v1",
            api_key=settings.openrouter_api_key,
            model=settings.openrouter_model,
        )

    def prepare_messages(self, messages: list[dict[str, str]], model: str) -> list[dict]:
        """Marks a long system prompt (the source transcript or page) as cacheable, so each
        follow-up chat message re-reads it at the cached-token price instead of full price."""
        if not model.startswith(EXPLICIT_CACHE_PREFIXES):
            return messages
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
