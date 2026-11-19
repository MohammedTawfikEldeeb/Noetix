from app.config.settings import settings
from app.services.llm.base import OpenAICompatibleProvider


class SovereignEGProvider(OpenAICompatibleProvider):
    def __init__(self):
        super().__init__(
            base_url="https://backend.sovereigneg.com/v1",
            api_key=settings.sovereigneg_api_key,
            model=settings.sovereigneg_model,
        )
