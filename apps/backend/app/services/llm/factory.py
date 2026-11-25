from app.services.llm.base import OpenAICompatibleProvider
from app.services.llm.providers.sovereigneg import SovereignEGProvider


def get_llm_provider() -> OpenAICompatibleProvider:
    return SovereignEGProvider()
