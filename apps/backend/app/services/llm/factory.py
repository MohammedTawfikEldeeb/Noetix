from app.config.settings import settings
from app.services.llm.base import LLMProviderError, OpenAICompatibleProvider
from app.services.llm.providers.groq import GroqProvider
from app.services.llm.providers.openrouter import OpenRouterProvider


def get_llm_provider() -> OpenAICompatibleProvider:
    provider = settings.llm_provider.strip().lower()
    if provider == "groq":
        return GroqProvider()
    if provider == "openrouter":
        return OpenRouterProvider()
    raise LLMProviderError("LLM_PROVIDER must be either 'groq' or 'openrouter'.")
