from app.config.settings import settings
from app.services.llm.base import LLMProviderError, OpenAICompatibleProvider
from app.services.llm.providers.groq import GroqProvider
from app.services.llm.providers.openrouter import OpenRouterProvider
from app.services.llm.providers.sovereigneg import SovereignEGProvider


def get_llm_provider() -> OpenAICompatibleProvider:
    provider = settings.llm_provider.strip().lower()
    if provider == "groq":
        return GroqProvider()
    if provider == "openrouter":
        return OpenRouterProvider()
    if provider in {"sovereigneg", "sovergineeg", "sovereign_eg"}:
        return SovereignEGProvider()
    raise LLMProviderError("LLM_PROVIDER must be 'groq', 'openrouter', or 'sovereigneg'.")
