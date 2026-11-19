import pytest
from unittest.mock import AsyncMock, patch

from app.config.settings import settings
from app.services.llm.base import LLMProviderError
from app.services.llm.factory import get_llm_provider
from app.services.llm.providers.groq import GroqProvider
from app.services.llm.providers.openrouter import OpenRouterProvider
from app.services.llm.providers.sovereigneg import SovereignEGProvider


def test_sovereigneg_provider_defaults():
    with patch.object(settings, "sovereigneg_api_key", "test-key"):
        with patch.object(settings, "sovereigneg_model", "gpt-oss-20b"):
            provider = SovereignEGProvider()
            assert provider.base_url == "https://backend.sovereigneg.com/v1"
            assert provider.model == "gpt-oss-20b"
            assert provider.api_key == "test-key"


def test_factory_returns_sovereigneg():
    for alias in ["sovereigneg", "sovergineeg", "sovereign_eg", "SOVEREIGNEG"]:
        with patch.object(settings, "llm_provider", alias):
            provider = get_llm_provider()
            assert isinstance(provider, SovereignEGProvider)


def test_factory_returns_groq_and_openrouter():
    with patch.object(settings, "llm_provider", "groq"):
        assert isinstance(get_llm_provider(), GroqProvider)
    with patch.object(settings, "llm_provider", "openrouter"):
        assert isinstance(get_llm_provider(), OpenRouterProvider)


def test_factory_invalid_provider():
    with patch.object(settings, "llm_provider", "unknown_provider"):
        with pytest.raises(LLMProviderError, match="LLM_PROVIDER must be 'groq', 'openrouter', or 'sovereigneg'"):
            get_llm_provider()


@pytest.mark.asyncio
async def test_sovereigneg_missing_api_key():
    with patch.object(settings, "sovereigneg_api_key", None):
        provider = SovereignEGProvider()
        with pytest.raises(LLMProviderError, match="Add the API key"):
            async for _ in provider.stream_chat([{"role": "user", "content": "Hello"}]):
                pass


@pytest.mark.asyncio
async def test_sovereigneg_stream_chat_success():
    lines = [
        'data: {"choices": [{"delta": {"content": "Hello"}}]}',
        'data: {"choices": [{"delta": {"content": " from SovereignEG!"}}]}',
        'data: [DONE]',
    ]

    class FakeResponse:
        is_error = False
        status_code = 200

        async def aiter_lines(self):
            for line in lines:
                yield line

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc_val, exc_tb):
            pass

    class FakeClient:
        def stream(self, method, url, headers=None, json=None):
            assert method == "POST"
            assert url == "https://backend.sovereigneg.com/v1/chat/completions"
            assert headers["Authorization"] == "Bearer valid-key"
            assert json["model"] == "gpt-oss-20b"
            return FakeResponse()

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc_val, exc_tb):
            pass

    with patch.object(settings, "sovereigneg_api_key", "valid-key"):
        with patch.object(settings, "sovereigneg_model", "gpt-oss-20b"):
            with patch("httpx.AsyncClient", return_value=FakeClient()):
                provider = SovereignEGProvider()
                result = []
                async for chunk in provider.stream_chat([{"role": "user", "content": "Hello"}]):
                    result.append(chunk)
                assert "".join(result) == "Hello from SovereignEG!"
