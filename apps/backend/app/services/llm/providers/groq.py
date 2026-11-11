from app.config.settings import settings
from app.services.llm.base import OpenAICompatibleProvider


class GroqProvider(OpenAICompatibleProvider):
    def __init__(self):
        super().__init__(
            base_url="https://api.groq.com/openai/v1",
            api_key=settings.groq_api_key,
            model=settings.groq_model,
        )
