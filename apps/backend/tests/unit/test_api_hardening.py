import asyncio
from contextlib import asynccontextmanager
from types import SimpleNamespace

import pytest

from app.auth import rate_limit
from app.schemas.summaries import CreateSummaryRequest, TranscriptSegment
from app.services import summaries
from app.services import transcripts as transcript_service
from app.services.llm.base import mark_cacheable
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


def test_client_ip_groups_ipv6_addresses_by_their_64_prefix(monkeypatch):
    monkeypatch.setattr(rate_limit.settings, "trusted_proxy_hops", 1)
    # Two addresses in the same /64 (e.g. after a daily privacy-extension rotation) share a bucket.
    first = rate_limit.client_ip(_request("10.0.0.1", "2001:db8:abcd:0012:1111:2222:3333:4444"))
    rotated = rate_limit.client_ip(_request("10.0.0.1", "2001:db8:abcd:12::9999"))
    other_subnet = rate_limit.client_ip(_request("10.0.0.1", "2001:db8:abcd:13::1"))
    assert first == rotated == "2001:db8:abcd:12::/64"
    assert other_subnet == "2001:db8:abcd:13::/64"


def test_client_ip_unwraps_ipv4_mapped_ipv6_addresses(monkeypatch):
    monkeypatch.setattr(rate_limit.settings, "trusted_proxy_hops", 0)
    assert rate_limit.client_ip(_request("::ffff:1.2.3.4")) == "1.2.3.4"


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


def test_arabic_normalization_and_stop_words_improve_retrieval():
    from app.services.retrieval import _terms, select_passages_detail

    assert "تسعير" in _terms("ما هي خطة التسعير والأَسْعَارُ في هذا الفيديو؟")
    assert "فيديو" not in _terms("اشرح هذا الفيديو من فضلك")

    passages = [f"مقدمة عامة عن الموضوع رقم {index} " * 20 for index in range(80)]
    passages[60] = "هنا نتحدث بالتفصيل عن تسعير الباقات السنوية وتخفيضات الشركات. " * 4
    selection = select_passages_detail(passages, "ما هي تفاصيل التسعير؟", 4_000)
    assert selection.truncated is True
    assert selection.matched is True
    assert "تسعير الباقات" in selection.text


def test_select_passages_detail_handles_literal_gap_and_tiny_budget():
    from app.services.retrieval import select_passages_detail

    short = ["This line literally contains […] inside the text."]
    selection = select_passages_detail(short, "anything", 1_000)
    assert selection.truncated is False
    assert selection.text == short[0]

    tiny = select_passages_detail(["x" * 2_000, "y" * 2_000], "missing", 100)
    assert tiny.truncated is True
    assert len(tiny.text) == 100


def test_script_mismatch_and_query_expansion():
    from app.services.retrieval import expand_query_keywords, has_script_mismatch

    assert has_script_mismatch("ما هو التسعير في هذا الفيديو؟", "Welcome to our SaaS pricing walkthrough and benchmarks.")
    assert not has_script_mismatch("What is the pricing?", "Welcome to our SaaS pricing walkthrough and benchmarks.")
    assert not has_script_mismatch("ما هو التسعير؟", "أهلاً بكم في شرح تفصيلي لخطة التسعير والمميزات.")

    class StubLLM(RecordingLLM):
        async def complete(self, messages, **_kwargs):
            return "<think>reasoning</think> pricing tiers   annual discount"

    class FailingLLM(RecordingLLM):
        async def complete(self, messages, **_kwargs):
            raise RuntimeError("upstream down")

    expanded = asyncio.run(expand_query_keywords("ما هو التسعير؟", "English sample", llm=StubLLM()))
    assert expanded == "pricing tiers annual discount"
    assert asyncio.run(expand_query_keywords("ما هو التسعير؟", "English sample", llm=FailingLLM())) == ""


# --- long-video summaries --------------------------------------------------------------------

class RecordingLLM:
    model_id = None
    context_window = None

    @asynccontextmanager
    async def multi_pass(self):
        yield

    def usage_snapshot(self):
        return {}

    def __init__(self):
        self.calls: list[list[dict[str, str]]] = []

    async def stream_chat(self, messages, **_kwargs):
        self.calls.append(messages)
        yield f"notes {len(self.calls)}"

    async def complete(self, messages, **_kwargs):
        self.calls.append(messages)
        return f"notes {len(self.calls)}"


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
    stages: list[str] = []
    request = _summary_request(600, 400)  # ~250k characters
    assert summaries.needs_multi_pass(request.transcript)
    output = [chunk async for chunk in summaries.stream_video_summary(request, llm=llm, on_stage=stages.append)]
    parts = len(llm.calls) - 1
    assert parts >= 4
    final_prompt = llm.calls[-1][1]["content"]
    assert all(f"notes {index}" in final_prompt for index in range(1, parts + 1))
    assert output == [f"notes {parts + 1}"]
    assert len(stages) == parts + 1
    assert stages[-1] == "Combining notes into your summary…"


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

def test_long_system_prompts_are_marked_cacheable():
    messages = [{"role": "system", "content": "s" * 5_000}, {"role": "user", "content": "q"}]
    marked = mark_cacheable(messages)
    assert marked[0]["content"][0]["cache_control"] == {"type": "ephemeral"}
    assert marked[1] == messages[1]
    short = [{"role": "system", "content": "short"}]
    assert mark_cacheable(short) == short


def test_catalog_flags_explicit_cache_models():
    from app.services.billing.seed import load_catalog

    flagged = {m["id"] for m in load_catalog()["models"] if "explicit_cache" in m.get("capabilities", [])}
    assert {"claude-sonnet-5.5", "gemini-3.8-flash"} <= flagged
    assert "gpt-oss-20b" not in flagged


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


@pytest.mark.asyncio
async def test_user_session_retries_once_on_stale_connection_before_yield_only(monkeypatch):
    from uuid import uuid4
    from sqlalchemy.exc import OperationalError

    from app.db import session as db_session

    attempts = 0
    invalidated = 0
    closed = 0
    rolled_back = 0

    class FakeTx:
        def __init__(self, session):
            self.session = session

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, _exc, _tb):
            nonlocal rolled_back
            if exc_type is not None:
                rolled_back += 1

    class FakeAsyncSession:
        def __init__(self, idx: int):
            self.idx = idx

        def begin(self):
            return FakeTx(self)

        async def execute(self, *_args, **_kwargs):
            if self.idx == 1:
                raise OperationalError("SELECT 1", {}, Exception("connection closed"))
            return None

        async def invalidate(self):
            nonlocal invalidated
            invalidated += 1

        async def close(self):
            nonlocal closed
            closed += 1

    def fake_factory():
        nonlocal attempts
        attempts += 1
        return FakeAsyncSession(attempts)

    monkeypatch.setattr(db_session, "get_session_factory", lambda: fake_factory)

    async with db_session.get_user_session(uuid4()) as sess:
        assert sess.idx == 2
    assert attempts == 2
    assert invalidated == 1
    assert closed == 2

    # Errors raised after yield must not retry.
    attempts = 0
    invalidated = 0
    closed = 0
    rolled_back = 0
    with pytest.raises(OperationalError):
        async with db_session.get_user_session(uuid4()):
            raise OperationalError("SELECT 1", {}, Exception("query failed"))
    assert attempts == 2  # initial failed once on _set_claims + 1 retry succeeded, then yielded once
    assert rolled_back == 2  # once on attempt 1 cleanup, once on post-yield failure
    assert closed == 2
