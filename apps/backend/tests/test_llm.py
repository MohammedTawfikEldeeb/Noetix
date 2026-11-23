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
            with patch("app.services.llm.base.shared_client", return_value=FakeClient()):
                provider = SovereignEGProvider()
                result = []
                async for chunk in provider.stream_chat([{"role": "user", "content": "Hello"}]):
                    result.append(chunk)
                assert "".join(result) == "Hello from SovereignEG!"


def test_parse_usage_reads_openai_and_anthropic_cache_fields():
    from app.services.llm.base import TokenUsage, parse_usage

    openai = parse_usage(
        {"prompt_tokens": 1000, "completion_tokens": 50, "prompt_tokens_details": {"cached_tokens": 800}}
    )
    assert openai == TokenUsage(1000, 50, 800, 0)

    anthropic = parse_usage(
        {
            "prompt_tokens": 500,
            "completion_tokens": 20,
            "cache_read_input_tokens": 300,
            "cache_creation_input_tokens": 100,
        }
    )
    assert anthropic == TokenUsage(500, 20, 300, 100)
    assert parse_usage(None) is None
    assert parse_usage({"prompt_tokens": -5, "completion_tokens": True}) == TokenUsage()


@pytest.mark.asyncio
async def test_stream_chat_sends_model_and_captures_usage():
    lines = [
        'data: {"choices": [{"delta": {"content": "Hi"}}]}',
        'data: {"choices": [], "usage": {"prompt_tokens": 12, "completion_tokens": 3}}',
        'data: [DONE]',
    ]
    sent = {}

    class FakeResponse:
        is_error = False
        status_code = 200

        async def aiter_lines(self):
            for line in lines:
                yield line

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

    class FakeClient:
        def stream(self, method, url, headers=None, json=None):
            sent.update(json)
            return FakeResponse()

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

    with patch.object(settings, "sovereigneg_api_key", "valid-key"):
        with patch("app.services.llm.base.shared_client", return_value=FakeClient()):
            provider = SovereignEGProvider()
            chunks = [c async for c in provider.stream_chat([], model="qwen3.8-flash", max_tokens=256)]

    assert chunks == ["Hi"]
    assert sent["model"] == "qwen3.8-flash"
    assert sent["max_tokens"] == 256
    assert sent["stream_options"] == {"include_usage": True}
    assert provider.last_usage is not None
    assert (provider.last_usage.input_tokens, provider.last_usage.output_tokens) == (12, 3)


@pytest.mark.asyncio
async def test_suggest_video_questions_with_thinking_tags():
    from app.services.summaries import suggest_video_questions

    mock_provider = AsyncMock()

    async def mock_stream(messages):
        yield "<think>Let me analyze the transcript and formulate 3 questions.</think>"
        yield '{"questions":[{"question":"What is quantum computing?","context":"quantum computing"},{"question":"How do qubits differ from bits?","context":"qubits differ from bits"},{"question":"What is superposition in physics?","context":"superposition in physics"}]}'

    mock_provider.stream_chat = mock_stream

    with patch("app.services.summaries.get_llm_provider", return_value=mock_provider):
        transcript = [
            {"text": "In this video we talk about quantum computing and how qubits differ from bits and superposition in physics."}
        ]
        questions = await suggest_video_questions("Quantum Physics Intro", transcript)
        assert len(questions) == 3
        assert questions[0]["question"] == "What is quantum computing?"
        assert questions[0]["context"] == "quantum computing"
        assert all(q["question"].endswith("?") for q in questions)


@pytest.mark.asyncio
async def test_suggest_video_questions_fallback_on_unparseable_output():
    from app.services.summaries import suggest_video_questions

    mock_provider = AsyncMock()

    async def mock_stream(messages):
        yield "I cannot generate JSON today, sorry!"

    mock_provider.stream_chat = mock_stream

    with patch("app.services.summaries.get_llm_provider", return_value=mock_provider):
        transcript = [{"text": "Machine learning models require training data to generalize well."}]
        questions = await suggest_video_questions("Machine Learning", transcript)
        assert len(questions) == 3
        assert all(q["question"].endswith("?") for q in questions)
        assert all(isinstance(q["context"], str) and len(q["context"]) > 0 for q in questions)
