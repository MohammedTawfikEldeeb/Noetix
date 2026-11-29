import asyncio
from contextlib import asynccontextmanager
from unittest.mock import patch

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config.settings import settings
from app.main import app
from app.routes.chat import chat_source_budget
from app.services.billing.metering import UnmeteredLLM
from app.services.llm.base import LLMClient, LLMProviderError, TokenUsage, parse_retry_after, parse_usage
from app.services.llm.budget import chars_for_tokens, estimate_tokens, truncate_to_tokens
from app.services.llm.factory import get_llm_provider
from app.services.llm.providers.sovereigneg import SovereignEGProvider
from app.services.notes import draft_timestamped_note, draft_webpage_note
from app.services.summaries import (
    single_pass_limit_for,
    stream_webpage_summary_style,
    suggest_video_questions,
    webpage_limit_for,
)


class FakeLLMBase:
    """The LLMClient surface beyond stream_chat/complete, for test doubles."""

    model_id = None
    context_window = None

    @asynccontextmanager
    async def multi_pass(self):
        yield

    def usage_snapshot(self):
        return {}

    async def release(self):
        return None

    async def charge_for_input(self, input_tokens, *, basic_units=1):
        return None


def _fake_stream_response(
    lines: list[str], *, status_code: int = 200, body: bytes = b"", headers: dict[str, str] | None = None
):
    class FakeResponse:
        is_error = status_code >= 400

        def __init__(self):
            self.status_code = status_code
            self.headers = headers or {}

        async def aread(self):
            return body

        async def aiter_lines(self):
            for line in lines:
                yield line

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

    return FakeResponse()


def test_sovereigneg_provider_defaults_and_protocol():
    with patch.object(settings, "sovereigneg_api_key", "test-key"):
        with patch.object(settings, "sovereigneg_model", "gpt-oss-20b"):
            provider = SovereignEGProvider()
            assert provider.base_url == "https://backend.sovereigneg.com/v1"
            assert provider.model == "gpt-oss-20b"
            assert provider.api_key == "test-key"
            # Providers are transport beneath the client, not LLMClients themselves.
            assert not isinstance(provider, LLMClient)
            assert isinstance(UnmeteredLLM(), LLMClient)
            assert not hasattr(provider, "last_usage")


def test_factory_always_returns_sovereigneg():
    provider = get_llm_provider()
    assert isinstance(provider, SovereignEGProvider)


@pytest.mark.asyncio
async def test_sovereigneg_missing_api_key():
    with patch.object(settings, "sovereigneg_api_key", None):
        provider = SovereignEGProvider()
        with pytest.raises(LLMProviderError, match="SOVEREIGNEG_API_KEY") as exc_info:
            async for _ in provider.stream_chat([{"role": "user", "content": "Hello"}]):
                pass
        assert exc_info.value.retryable is False


@pytest.mark.asyncio
async def test_sovereigneg_stream_chat_success():
    lines = [
        'data: {"choices": [{"delta": {"content": "Hello"}}]}',
        'data: {"choices": [{"delta": {"content": " from SovereignEG!"}}]}',
        "data: [DONE]",
    ]

    class FakeClient:
        def stream(self, method, url, headers=None, json=None):
            assert method == "POST"
            assert url == "https://backend.sovereigneg.com/v1/chat/completions"
            assert headers["Authorization"] == "Bearer valid-key"
            assert json["model"] == "gpt-oss-20b"
            return _fake_stream_response(lines)

    with patch.object(settings, "sovereigneg_api_key", "valid-key"):
        with patch.object(settings, "sovereigneg_model", "gpt-oss-20b"):
            with patch("app.services.llm.base.shared_client", return_value=FakeClient()):
                provider = SovereignEGProvider()
                result = [chunk async for chunk in provider.stream_chat([{"role": "user", "content": "Hello"}])]
                assert "".join(result) == "Hello from SovereignEG!"


def test_parse_usage_reads_openai_and_anthropic_cache_fields():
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
async def test_stream_chat_sends_options_and_isolates_usage_per_call():
    sent: list[dict] = []

    class FakeClient:
        def stream(self, method, url, headers=None, json=None):
            sent.append(dict(json))
            prompt_tokens = 12 if json["model"] == "qwen3.8-flash" else 99
            completion_tokens = 3 if json["model"] == "qwen3.8-flash" else 44
            text = "Hi" if json["model"] == "qwen3.8-flash" else "Bye"

            class DelayedResponse:
                is_error = False
                status_code = 200

                async def aiter_lines(self):
                    yield f'data: {{"choices": [{{"delta": {{"content": "{text}"}}}}]}}'
                    await asyncio.sleep(0.01)
                    yield f'data: {{"choices": [], "usage": {{"prompt_tokens": {prompt_tokens}, "completion_tokens": {completion_tokens}}}}}'
                    yield "data: [DONE]"

                async def __aenter__(self):
                    return self

                async def __aexit__(self, *args):
                    pass

            return DelayedResponse()

    with patch.object(settings, "sovereigneg_api_key", "valid-key"):
        with patch("app.services.llm.base.shared_client", return_value=FakeClient()):
            provider = SovereignEGProvider()

            async def run(model: str, temperature: float | None, response_format=None):
                stream = provider.stream_chat(
                    [],
                    model=model,
                    max_tokens=256,
                    temperature=temperature,
                    response_format=response_format,
                )
                chunks = [c async for c in stream]
                return chunks, stream.usage

            (chunks_a, usage_a), (chunks_b, usage_b) = await asyncio.gather(
                run("qwen3.8-flash", 0.2, {"type": "json_object"}),
                run("claude-haiku-5.5", None),
            )

    assert chunks_a == ["Hi"]
    assert chunks_b == ["Bye"]
    assert (usage_a.input_tokens, usage_a.output_tokens) == (12, 3)
    assert (usage_b.input_tokens, usage_b.output_tokens) == (99, 44)
    first_payload = next(p for p in sent if p["model"] == "qwen3.8-flash")
    assert first_payload["max_tokens"] == 256
    assert first_payload["temperature"] == 0.2
    assert first_payload["response_format"] == {"type": "json_object"}
    assert first_payload["stream_options"] == {"include_usage": True}
    second_payload = next(p for p in sent if p["model"] == "claude-haiku-5.5")
    assert "temperature" not in second_payload


@pytest.mark.asyncio
async def test_mid_stream_sse_error_raises_structured_provider_error():
    lines = [
        'data: {"error": {"message": "Upstream rate limit", "code": 429}}',
    ]

    class FakeClient:
        def stream(self, method, url, headers=None, json=None):
            return _fake_stream_response(lines)

    with patch.object(settings, "sovereigneg_api_key", "valid-key"):
        with patch("app.services.llm.base.shared_client", return_value=FakeClient()):
            provider = SovereignEGProvider()
            provider.max_retries = 0
            with pytest.raises(LLMProviderError, match="Upstream rate limit") as exc_info:
                async for _ in provider.stream_chat([{"role": "user", "content": "hi"}]):
                    pass
            assert exc_info.value.status_code == 429
            assert exc_info.value.retryable is True


@pytest.mark.asyncio
async def test_retries_transient_errors_only_before_first_chunk():
    attempts = 0

    class FlakyClient:
        def stream(self, method, url, headers=None, json=None):
            nonlocal attempts
            attempts += 1
            if attempts == 1:
                raise httpx.ConnectError("transient disconnect")
            if attempts == 2:
                return _fake_stream_response([], status_code=503, body=b"overloaded")
            return _fake_stream_response([
                'data: {"choices": [{"delta": {"content": "Recovered"}}]}',
                "data: [DONE]",
            ])

    with patch.object(settings, "sovereigneg_api_key", "valid-key"):
        with patch("app.services.llm.base.shared_client", return_value=FlakyClient()):
            provider = SovereignEGProvider()
            provider.retry_base_delay = 0
            result = await provider.complete([{"role": "user", "content": "hi"}])

    assert result == "Recovered"
    assert attempts == 3


@pytest.mark.asyncio
async def test_does_not_retry_after_first_chunk_or_on_400():
    midstream_attempts = 0

    class MidstreamFailClient:
        def stream(self, method, url, headers=None, json=None):
            nonlocal midstream_attempts
            midstream_attempts += 1
            return _fake_stream_response([
                'data: {"choices": [{"delta": {"content": "partial"}}]}',
                'data: {"error": {"message": "upstream dropped", "code": 503}}',
            ])

    bad_request_attempts = 0

    class BadRequestClient:
        def stream(self, method, url, headers=None, json=None):
            nonlocal bad_request_attempts
            bad_request_attempts += 1
            return _fake_stream_response([], status_code=400, body=b"invalid parameter")

    with patch.object(settings, "sovereigneg_api_key", "valid-key"):
        provider = SovereignEGProvider()
        provider.retry_base_delay = 0
        with patch("app.services.llm.base.shared_client", return_value=MidstreamFailClient()):
            seen: list[str] = []
            with pytest.raises(LLMProviderError):
                async for chunk in provider.stream_chat([{"role": "user", "content": "hi"}]):
                    seen.append(chunk)
            assert seen == ["partial"]
            assert midstream_attempts == 1

        with patch("app.services.llm.base.shared_client", return_value=BadRequestClient()):
            with pytest.raises(LLMProviderError) as exc_info:
                await provider.complete([{"role": "user", "content": "hi"}])
            assert exc_info.value.status_code == 400
            assert exc_info.value.retryable is False
            assert bad_request_attempts == 1


@pytest.mark.asyncio
async def test_suggest_video_questions_with_thinking_tags_and_response_format():
    class FakeLLM(FakeLLMBase):
        context_window = None

        def __init__(self):
            self.seen_kwargs = []

        async def complete(self, messages, **kwargs):
            self.seen_kwargs.append(kwargs)
            return (
                "<think>Let me analyze the transcript and formulate 3 questions.</think>"
                '{"questions":[{"question":"What is quantum computing?","context":"quantum computing"},'
                '{"question":"How do qubits differ from bits?","context":"qubits differ from bits"},'
                '{"question":"What is superposition in physics?","context":"superposition in physics"}]}'
            )

        async def stream_chat(self, messages, **kwargs):
            yield ""

    llm = FakeLLM()
    transcript = [
        {"text": "In this video we talk about quantum computing and how qubits differ from bits and superposition in physics."}
    ]
    questions = await suggest_video_questions("Quantum Physics Intro", transcript, llm=llm)
    assert len(questions) == 3
    assert questions[0]["question"] == "What is quantum computing?"
    assert questions[0]["context"] == "quantum computing"
    assert all(q["question"].endswith("?") for q in questions)
    assert llm.seen_kwargs[0]["response_format"] == {"type": "json_object"}


@pytest.mark.asyncio
async def test_suggest_video_questions_retries_without_response_format_on_400():
    class NoJsonModeLLM(FakeLLMBase):
        context_window = None

        def __init__(self):
            self.calls = []

        async def complete(self, messages, **kwargs):
            self.calls.append(kwargs)
            if kwargs.get("response_format"):
                raise LLMProviderError("response_format unsupported", status_code=400)
            return '{"questions":[{"question":"What is gravity?","context":"gravity pulls"}]}'

        async def stream_chat(self, messages, **kwargs):
            yield ""

    llm = NoJsonModeLLM()
    questions = await suggest_video_questions("Physics", [{"text": "In space gravity pulls objects together."}], llm=llm)
    assert len(llm.calls) == 2
    assert "response_format" in llm.calls[0]
    assert "response_format" not in llm.calls[1]
    assert questions[0]["question"] == "What is gravity?"


@pytest.mark.asyncio
async def test_suggest_video_questions_fallback_on_unparseable_output():
    class BrokenJsonLLM(FakeLLMBase):
        context_window = None

        async def complete(self, messages, **kwargs):
            return "I cannot generate JSON today, sorry!"

        async def stream_chat(self, messages, **kwargs):
            yield ""

    transcript = [{"text": "Machine learning models require training data to generalize well."}]
    questions = await suggest_video_questions("Machine Learning", transcript, llm=BrokenJsonLLM())
    assert len(questions) == 3
    assert all(q["question"].endswith("?") for q in questions)
    assert all(isinstance(q["context"], str) and len(q["context"]) > 0 for q in questions)


@pytest.mark.asyncio
@pytest.mark.parametrize("summary_type", ["quick", "detailed", "transcript"])
async def test_webpage_summary_uses_the_authorized_llm_for_every_style(summary_type):
    class FakeLLM(FakeLLMBase):
        context_window = None

        def __init__(self):
            self.calls = 0

        async def stream_chat(self, messages, **kwargs):
            self.calls += 1
            yield "summary"

        async def complete(self, messages, **kwargs):
            return "summary"

    llm = FakeLLM()
    chunks = [
        chunk
        async for chunk in stream_webpage_summary_style(
            "Title", "https://example.com", "Some page text.", summary_type, llm=llm
        )
    ]
    assert chunks == ["summary"]
    assert llm.calls == 1


@pytest.mark.asyncio
async def test_notes_and_summaries_require_explicit_llm_client():
    class StubLLM(FakeLLMBase):
        context_window = None

        async def complete(self, messages, **kwargs):
            return "Draft note"

        async def stream_chat(self, messages, **kwargs):
            yield "Draft note"

    llm = StubLLM()
    assert await draft_timestamped_note("Video", 65.0, "excerpt", "", llm=llm) == "Draft note"
    assert await draft_webpage_note("Page", "passage", "", llm=llm) == "Draft note"

    with pytest.raises(TypeError):
        await draft_timestamped_note("Video", 65.0, "excerpt", "")  # type: ignore[call-arg]
    with pytest.raises(TypeError):
        await suggest_video_questions("Title", [])  # type: ignore[call-arg]


def test_context_window_budgets_scale_with_model():
    class TinyLLM:
        context_window = 32_000

    class HugeLLM:
        context_window = 1_000_000

    assert single_pass_limit_for(None) == 27_000
    assert single_pass_limit_for(TinyLLM()) < 27_000
    assert single_pass_limit_for(HugeLLM()) == 55_000
    assert webpage_limit_for(HugeLLM()) == 55_000
    assert chat_source_budget(None) == 20_000
    assert chat_source_budget(32_000) < 20_000
    assert chat_source_budget(1_000_000) == 40_000


def test_token_estimates_count_arabic_heavier_than_english():
    english = "a" * 4_000
    arabic = "\u0628" * 4_000
    assert estimate_tokens(english) == 1_000
    assert estimate_tokens(arabic) == 2_000
    # The same token budget admits half as many Arabic characters.
    assert chars_for_tokens(500, english) == 2_000
    assert chars_for_tokens(500, arabic) == 1_000
    assert truncate_to_tokens(arabic, 500) == "\u0628" * 1_000
    assert truncate_to_tokens("short", 500) == "short"


def test_arabic_transcripts_switch_to_multi_pass_sooner():
    from types import SimpleNamespace

    from app.services.summaries import needs_multi_pass

    def segments(char):
        return [SimpleNamespace(text=char * 1_000, start_seconds=float(i)) for i in range(70)]

    assert not needs_multi_pass(segments("a"))  # ~18k tokens
    assert needs_multi_pass(segments("\u0628"))  # ~35k tokens


def test_retry_after_is_parsed_from_seconds_and_dates():
    from datetime import datetime, timedelta, timezone
    from email.utils import format_datetime

    assert parse_retry_after("3") == 3.0
    assert parse_retry_after(None) is None
    assert parse_retry_after("soon") is None
    future = format_datetime(datetime.now(timezone.utc) + timedelta(seconds=30), usegmt=True)
    assert 25 <= parse_retry_after(future) <= 30


@pytest.mark.asyncio
async def test_rate_limits_wait_for_retry_after_and_give_up_when_it_is_too_long(monkeypatch):
    sleeps: list[float] = []

    async def fake_sleep(seconds):
        sleeps.append(seconds)

    monkeypatch.setattr("app.services.llm.base.asyncio.sleep", fake_sleep)
    attempts = 0

    class RateLimitedOnce:
        def stream(self, method, url, headers=None, json=None):
            nonlocal attempts
            attempts += 1
            if attempts == 1:
                return _fake_stream_response([], status_code=429, body=b"slow down", headers={"retry-after": "2"})
            return _fake_stream_response(['data: {"choices": [{"delta": {"content": "ok"}}]}', "data: [DONE]"])

    class RateLimitedLong:
        def stream(self, method, url, headers=None, json=None):
            nonlocal attempts
            attempts += 1
            return _fake_stream_response([], status_code=429, body=b"slow down", headers={"retry-after": "120"})

    with patch.object(settings, "sovereigneg_api_key", "valid-key"):
        provider = SovereignEGProvider()
        provider.retry_base_delay = 0.01
        with patch("app.services.llm.base.shared_client", return_value=RateLimitedOnce()):
            assert await provider.complete([{"role": "user", "content": "hi"}]) == "ok"
        assert sleeps == [2.0]

        attempts = 0
        with patch("app.services.llm.base.shared_client", return_value=RateLimitedLong()):
            with pytest.raises(LLMProviderError) as exc_info:
                await provider.complete([{"role": "user", "content": "hi"}])
        assert attempts == 1 and exc_info.value.retry_after == 120.0


def test_backoff_is_jittered_within_bounds():
    provider = SovereignEGProvider()
    provider.retry_base_delay = 1.0
    error = LLMProviderError("x", retryable=True)
    delays = {provider._retry_delay(2, error) for _ in range(50)}
    assert all(2.0 <= delay <= 4.0 for delay in delays)
    assert len(delays) > 1


@pytest.mark.asyncio
async def test_provider_marks_the_prompt_cacheable_only_when_asked():
    seen: list[object] = []

    class CapturingClient:
        def stream(self, method, url, headers=None, json=None):
            seen.append(json["messages"][0]["content"])
            return _fake_stream_response(["data: [DONE]"])

    messages = [{"role": "system", "content": "s" * 5_000}, {"role": "user", "content": "q"}]
    with patch.object(settings, "sovereigneg_api_key", "valid-key"):
        with patch("app.services.llm.base.shared_client", return_value=CapturingClient()):
            provider = SovereignEGProvider()
            await provider.complete(messages)
            await provider.complete(messages, cache_prompt=True)
    assert isinstance(seen[0], str)
    assert seen[1][0]["cache_control"] == {"type": "ephemeral"}


def test_summary_route_hides_raw_upstream_provider_errors(monkeypatch):
    async def cached_guest_transcript(_video_id):
        return {"title": "Video", "segments": [{"text": "hello world", "start_seconds": 0}]}

    class FailingLLM(FakeLLMBase):
        model_id = "gpt-oss-20b"
        context_window = 131_000

        def usage_snapshot(self):
            return {}

        async def stream_chat(self, messages, **kwargs):
            raise LLMProviderError("LLM provider returned HTTP 502: secret internal gateway trace", status_code=502, retryable=True)
            yield ""  # pragma: no cover

        async def complete(self, messages, **kwargs):
            raise LLMProviderError("LLM provider returned HTTP 502: secret internal gateway trace", status_code=502, retryable=True)

    async def authorize(*_args, **_kwargs):
        return FailingLLM()

    monkeypatch.setattr("app.routes.summaries.authorize_ai_call", authorize)
    monkeypatch.setattr("app.routes.summaries.cached_transcript_for_summary", cached_guest_transcript)
    response = TestClient(app).post(
        "/api/v1/summaries/stream",
        json={"video_title": "Video", "source_url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"},
    )
    assert response.status_code == 200
    assert "temporarily unavailable" in response.text
    assert "secret internal gateway trace" not in response.text


# --- quota stays with the user when the request is rejected ---------------------------------

class ReleaseTrackingLLM(FakeLLMBase):
    context_window = 131_000

    def __init__(self):
        self.released = 0
        self.called = False

    async def release(self):
        self.released += 1

    async def stream_chat(self, messages, **kwargs):
        self.called = True
        yield "summary"

    async def complete(self, messages, **kwargs):
        self.called = True
        return "summary"


def test_a_video_too_long_to_summarise_gives_its_unit_back_without_calling_the_model(monkeypatch):
    llm = ReleaseTrackingLLM()

    async def authorize(*_args, **_kwargs):
        return llm

    async def huge_transcript(_video_id):
        # ~ 2.2M characters: more parts than MAX_PARTS allows.
        return {"title": "Video", "segments": [{"text": "w" * 2_000, "start_seconds": i} for i in range(1_100)]}

    monkeypatch.setattr("app.routes.summaries.authorize_ai_call", authorize)
    monkeypatch.setattr("app.routes.summaries.cached_transcript_for_summary", huge_transcript)
    response = TestClient(app).post(
        "/api/v1/summaries/stream",
        json={"video_title": "Video", "source_url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"},
    )
    assert response.status_code == 200
    assert "too long to summarize" in response.text
    assert llm.called is False
    assert llm.released >= 1


def test_summary_streams_release_the_unit_when_they_end_and_keep_it_once_text_was_produced(monkeypatch):
    llm = ReleaseTrackingLLM()

    async def authorize(*_args, **_kwargs):
        return llm

    async def small_transcript(_video_id):
        return {"title": "Video", "segments": [{"text": "hello world", "start_seconds": 0}]}

    monkeypatch.setattr("app.routes.summaries.authorize_ai_call", authorize)
    monkeypatch.setattr("app.routes.summaries.cached_transcript_for_summary", small_transcript)
    response = TestClient(app).post(
        "/api/v1/summaries/stream",
        json={"video_title": "Video", "source_url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"},
    )
    assert "summary" in response.text and llm.called
    # release() is always offered at the end; the real MeteredLLM ignores it once text was produced.
    assert llm.released == 1


def test_webpage_source_problems_are_detected_before_streaming():
    from app.services.summaries import NO_PAGE_TEXT, PAGE_TOO_LONG, webpage_source_problem

    assert webpage_source_problem("   ") == NO_PAGE_TEXT
    assert webpage_source_problem("a" * 1_000_000) == PAGE_TOO_LONG
    assert webpage_source_problem("A normal page.") is None


def test_question_suggestions_ignore_the_model_picker(monkeypatch):
    seen: dict[str, object] = {}

    async def authorize(user_id, route, request=None, requested_model=None):
        seen.update(route=route, model=requested_model)
        return ReleaseTrackingLLM()

    async def cached(_video_id):
        return {"title": "Video", "segments": [{"text": "hello world", "start_seconds": 0}]}

    monkeypatch.setattr("app.routes.summaries.authorize_ai_call", authorize)
    monkeypatch.setattr("app.routes.summaries.cached_transcript_for_summary", cached)
    TestClient(app).post(
        "/api/v1/summaries/questions",
        json={"video_title": "Video", "source_url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"},
        headers={"X-Noetix-Model": "claude-opus-5.5"},
    )
    assert seen == {"route": "questions", "model": None}


@pytest.mark.asyncio
async def test_long_arabic_webpage_summarizes_via_map_reduce():
    from app.services.summaries import PAGE_TOO_LONG, needs_webpage_multi_pass, webpage_source_problem

    class RecordingPageLLM(FakeLLMBase):
        context_window = None

        def __init__(self):
            self.calls = []

        async def complete(self, messages, **kwargs):
            self.calls.append(messages)
            return f"part notes {len(self.calls)}"

        async def stream_chat(self, messages, **kwargs):
            self.calls.append(messages)
            yield "final webpage summary"

    # 160k Arabic chars (~80k tokens): exceeds single-pass 30k webpage limit, fits within MAX_PARTS=10 * 15k.
    long_arabic_page = ("\u0645\u0642\u0627\u0644 \u0637\u0648\u064a\u0644 \u062c\u062f\u0627 " * 100 + "\n") * 100
    assert len(long_arabic_page) <= 160_000
    assert needs_webpage_multi_pass(long_arabic_page) is True
    assert webpage_source_problem(long_arabic_page) is None
    assert webpage_source_problem("a" * 1_000_000) == PAGE_TOO_LONG

    llm = RecordingPageLLM()
    stages: list[str] = []
    chunks = [
        chunk
        async for chunk in stream_webpage_summary_style(
            "Arabic Article",
            "https://example.com/ar",
            long_arabic_page,
            "detailed",
            llm=llm,
            on_stage=stages.append,
        )
    ]
    assert chunks == ["final webpage summary"]
    assert len(llm.calls) >= 4
    assert "Respond entirely in Arabic." in llm.calls[-1][0]["content"]
    assert stages[-1] == "Combining notes into your summary…"


@pytest.mark.asyncio
async def test_transcript_multi_pass_uses_timestamp_preserving_part_prompt():
    from app.schemas.summaries import CreateSummaryRequest, TranscriptSegment
    from app.services.summaries import TRANSCRIPT_PART_PROMPT, stream_video_summary

    class RecordingVideoLLM(FakeLLMBase):
        context_window = None

        def __init__(self):
            self.calls = []

        async def complete(self, messages, **kwargs):
            self.calls.append(messages)
            return "[00:00] note"

        async def stream_chat(self, messages, **kwargs):
            self.calls.append(messages)
            yield "final"

    segments = [
        TranscriptSegment.model_construct(text="w" * 400, start_seconds=float(i * 30))
        for i in range(600)
    ]
    req = CreateSummaryRequest.model_construct(
        video_title="Lecture",
        source_url="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        summary_type="transcript",
        force_regenerate=False,
        transcript=segments,
    )
    llm = RecordingVideoLLM()
    _ = [c async for c in stream_video_summary(req, llm=llm)]
    assert llm.calls[0][0]["content"] == TRANSCRIPT_PART_PROMPT


@pytest.mark.asyncio
async def test_webpage_note_prompt_uses_page_language_and_plain_text():
    seen = []

    class CaptureLLM(FakeLLMBase):
        async def complete(self, messages, **kwargs):
            seen.append(messages)
            return "Plain note"

        async def stream_chat(self, messages, **kwargs):
            yield "Plain note"

    result = await draft_webpage_note("Line1\nLine2", "Body text", "", llm=CaptureLLM())
    assert result == "Plain note"
    assert "without Markdown markers" in seen[0][0]["content"]
    assert "one takeaway sentence" in seen[0][0]["content"]
    assert "main idea and one useful detail" not in seen[0][1]["content"]
    assert "page's dominant language" in seen[0][0]["content"]
    assert "Page: Line1 Line2" in seen[0][1]["content"]
