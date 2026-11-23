import asyncio
from types import SimpleNamespace

import pytest

from app.auth import rate_limit
from app.schemas.summaries import CreateSummaryRequest, TranscriptSegment
from app.services import summaries
from app.services import transcripts as transcript_service
from app.services.llm.providers.openrouter import OpenRouterProvider
from app.services.retrieval import GAP, group_lines, select_passages
from app.services.transcripts import transcript_source_hash


# --- client IP behind proxies -------------------------------------------------------------

def _request(host: str, forwarded: str | None = None):
    headers = {"x-forwarded-for": forwarded} if forwarded else {}
    return SimpleNamespace(client=SimpleNamespace(host=host), headers=headers)


def test_client_ip_ignores_forwarded_header_without_trusted_proxies(monkeypatch):
    monkeypatch.setattr(rate_limit.settings, "trusted_proxy_hops", 0)
    assert rate_limit.client_ip(_request("10.0.0.1", "1.2.3.4")) == "10.0.0.1"


def test_client_ip_reads_the_address_the_trusted_proxy_appended(monkeypatch):
    monkeypatch.setattr(rate_limit.settings, "trusted_proxy_hops", 1)
    # "6.6.6.6" was written by the client (forgeable); the proxy appended the real 1.2.3.4.
    assert rate_limit.client_ip(_request("10.0.0.1", "6.6.6.6, 1.2.3.4")) == "1.2.3.4"
    assert rate_limit.client_ip(_request("10.0.0.1")) == "10.0.0.1"


# --- chat retrieval -------------------------------------------------------------------------

def test_short_sources_pass_through_unchanged():
    passages = ["alpha beta", "gamma delta"]
    assert select_passages(passages, "anything", 1_000) == "alpha beta\ngamma delta"


def test_long_sources_keep_the_passages_that_match_the_question():
    passages = [f"filler passage number {index} " * 20 for index in range(200)]
    passages[150] = "The mitochondria is the powerhouse of the cell. " * 5
    selected = select_passages(passages, "What is the mitochondria?", 6_000)
    assert "mitochondria" in selected
    assert passages[0] in selected  # the opening is kept for context
    assert GAP in selected
    assert len(selected) <= 6_000


def test_group_lines_respects_the_passage_size():
    passages = group_lines([f"line {index}" for index in range(1_000)], size=200)
    assert all(len(passage) <= 200 for passage in passages)
    assert "\n".join(passages).count("line") == 1_000


# --- long-video summaries --------------------------------------------------------------------

class RecordingLLM:
    def __init__(self):
        self.calls: list[list[dict[str, str]]] = []

    async def stream_chat(self, messages):
        self.calls.append(messages)
        yield f"notes {len(self.calls)}"


def _summary_request(segment_count: int, text_size: int) -> CreateSummaryRequest:
    segments = [TranscriptSegment.model_construct(text="w" * text_size, start_seconds=float(index * 30)) for index in range(segment_count)]
    return CreateSummaryRequest.model_construct(
        video_title="Lecture", source_url="https://www.youtube.com/watch?v=dQw4w9WgXcQ", summary_type="detailed",
        force_regenerate=False, transcript=segments,
    )


@pytest.mark.asyncio
async def test_short_videos_are_summarised_in_one_call():
    llm = RecordingLLM()
    output = [chunk async for chunk in summaries.stream_video_summary(_summary_request(10, 100), llm=llm)]
    assert len(llm.calls) == 1 and output == ["notes 1"]


@pytest.mark.asyncio
async def test_long_videos_are_summarised_in_parts_then_combined():
    llm = RecordingLLM()
    request = _summary_request(600, 400)  # ~250k characters
    assert summaries.needs_multi_pass(request.transcript)
    output = [chunk async for chunk in summaries.stream_video_summary(request, llm=llm)]
    parts = len(llm.calls) - 1
    assert parts >= 4
    final_prompt = llm.calls[-1][1]["content"]
    assert all(f"notes {index}" in final_prompt for index in range(1, parts + 1))
    assert output == [f"notes {parts + 1}"]


@pytest.mark.asyncio
async def test_extremely_long_videos_are_refused_before_any_call():
    llm = RecordingLLM()
    with pytest.raises(ValueError):
        _ = [chunk async for chunk in summaries.stream_video_summary(_summary_request(3_000, 400), llm=llm)]
    assert llm.calls == []


# --- transcripts --------------------------------------------------------------------------------

def test_transcript_hash_changes_with_text_and_timing():
    base = [{"text": "a", "start_seconds": 0}, {"text": "b", "start_seconds": 5}]
    assert transcript_source_hash(base) == transcript_source_hash([dict(row) for row in base])
    assert transcript_source_hash(base) != transcript_source_hash([{"text": "a", "start_seconds": 0}, {"text": "c", "start_seconds": 5}])
    assert transcript_source_hash(base) != transcript_source_hash([{"text": "a", "start_seconds": 0}, {"text": "b", "start_seconds": 6}])


@pytest.mark.asyncio
async def test_concurrent_requests_for_one_video_share_a_single_provider_call(monkeypatch):
    calls: list[str] = []
    stored: list[str] = []

    async def nothing_cached(*_args, **_kwargs):
        return None

    async def store(video_id, _language, _data):
        stored.append(video_id)

    async def provider(video_id, _language=None):
        calls.append(video_id)
        await asyncio.sleep(0.01)
        return {"title": "t", "language": "en", "segments": [{"text": "x", "start_seconds": 0}]}

    monkeypatch.setattr(transcript_service, "read_cached_transcript", nothing_cached)
    monkeypatch.setattr(transcript_service, "_store_cached_transcript", store)
    monkeypatch.setattr(transcript_service, "get_youtube_transcript", provider)
    results = await asyncio.gather(*(transcript_service.load_youtube_transcript("dQw4w9WgXcQ") for _ in range(5)))
    assert calls == ["dQw4w9WgXcQ"] and stored == ["dQw4w9WgXcQ"]
    assert all(result["segments"] == [{"text": "x", "start_seconds": 0}] for result in results)


# --- prompt caching ---------------------------------------------------------------------------

def test_openrouter_marks_long_system_prompts_cacheable_only_for_explicit_cache_models():
    provider = OpenRouterProvider()
    messages = [{"role": "system", "content": "s" * 5_000}, {"role": "user", "content": "q"}]
    marked = provider.prepare_messages(messages, "anthropic/claude-sonnet-5.5")
    assert marked[0]["content"][0]["cache_control"] == {"type": "ephemeral"}
    assert marked[1] == messages[1]
    assert provider.prepare_messages(messages, "openai/gpt-oss-20b") == messages
    short = [{"role": "system", "content": "short"}]
    assert provider.prepare_messages(short, "anthropic/claude-sonnet-5.5") == short


def test_oversized_bodies_are_refused_before_parsing():
    from fastapi import FastAPI, Request
    from fastapi.testclient import TestClient

    from app.utils.body_limit import BodySizeLimitMiddleware

    tiny = FastAPI()
    tiny.add_middleware(BodySizeLimitMiddleware, max_bytes=10)

    @tiny.post("/echo")
    async def echo(request: Request):
        return {"size": len(await request.body())}

    client = TestClient(tiny)
    assert client.post("/echo", content=b"0123456789").json() == {"size": 10}
    assert client.post("/echo", content=b"0123456789!").status_code == 413

    def chunks():  # streamed with no Content-Length
        yield b"012345"
        yield b"6789!"

    assert client.post("/echo", content=chunks()).status_code == 413


def test_imports_and_anchors_have_total_size_caps():
    import pytest as _pytest
    from pydantic import ValidationError

    from app.schemas.imports import ImportContentRequest
    from app.schemas.library import HighlightCreate

    segment = {"text": "x" * 20_000, "start_seconds": 0}
    with _pytest.raises(ValidationError):
        ImportContentRequest(source_url="https://youtube.com/watch?v=abc", title="t", transcript=[segment] * 101)
    ImportContentRequest(source_url="https://youtube.com/watch?v=abc", title="t", transcript=[segment] * 100)

    HighlightCreate(selected_text="a", anchor_data={"exact": "a" * 20_000, "prefix": "p" * 100, "suffix": "s" * 100})
    with _pytest.raises(ValidationError):
        HighlightCreate(selected_text="a", anchor_data={f"k{i}": "v" for i in range(9)})
    with _pytest.raises(ValidationError):
        HighlightCreate(selected_text="a", anchor_data={"exact": "a" * 20_000, "prefix": "p" * 1_001})
