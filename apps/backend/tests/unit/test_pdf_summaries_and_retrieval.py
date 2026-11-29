from contextlib import asynccontextmanager

import pytest

from app.services import pdf_retrieval as retrieval
from app.services import pdf_summaries as summaries
from app.services.pdf_documents import parse_outline
from app.services.pdf_retrieval import RetrievedChunk


def _page(number: int, words: int = 600) -> str:
    return f"Page {number} topic. " + " ".join(f"word{number}_{i}" for i in range(words))


class FakeLLM:
    model_id = "fake"

    def __init__(self, context_window=8_000):
        self.context_window = context_window
        self.completed: list[list[dict[str, str]]] = []
        self.streamed: list[list[dict[str, str]]] = []

    @asynccontextmanager
    async def multi_pass(self):
        yield

    async def complete(self, messages, **_kwargs):
        self.completed.append(messages)
        return f"notes {len(self.completed)} (p. 1)"

    async def stream_chat(self, messages, **_kwargs):
        self.streamed.append(messages)
        yield "Final summary"


# ---------------------------------------------------------------------------- summaries


def test_parts_follow_chapters_merge_small_ones_and_split_big_ones():
    pages = [_page(n, 300) for n in range(1, 41)]
    outline = parse_outline([
        {"title": "Preface", "page": 1},
        {"title": "Chapter 1", "page": 2},
        {"title": "Chapter 2", "page": 4},
        {"title": "Chapter 3", "page": 6},
    ], len(pages))
    parts = summaries.plan_parts(pages, outline, size=4_000)
    # Contiguous, complete coverage of the document.
    assert parts[0].page_start == 1 and parts[-1].page_end == 40
    for previous, current in zip(parts, parts[1:]):
        assert current.page_start == previous.page_end + 1
    # Short chapters merge; the long final chapter is split by page.
    assert "Preface" in parts[0].label and "Chapter" in parts[0].label
    assert sum("Chapter 3" in part.label for part in parts) > 1
    assert all("[Page " in part.text for part in parts)


def test_parts_without_an_outline_are_page_ranges():
    parts = summaries.plan_parts([_page(n, 300) for n in range(1, 21)], [], size=3_000)
    assert parts[0].label.startswith("Pp. 1–")
    assert parts[-1].page_end == 20


def test_summary_units_scale_with_parts():
    assert summaries.summary_units(1) == 1
    assert summaries.summary_units(10) == 1
    assert summaries.summary_units(11) == 2
    assert summaries.summary_units(35) == 4


@pytest.mark.asyncio
async def test_a_mid_size_pdf_is_summarised_in_one_call_with_page_marks():
    llm = FakeLLM(context_window=64_000)
    pages = [_page(n, 200) for n in range(1, 16)]
    out = [chunk async for chunk in summaries.stream_pdf_summary("Doc", pages, [], "detailed", None, llm=llm)]
    assert out == ["Final summary"]
    assert llm.completed == []
    user_message = llm.streamed[0][-1]["content"]
    assert "[Page 1]" in user_message and "[Page 15]" in user_message
    assert "(p. N)" in llm.streamed[0][0]["content"]


@pytest.mark.asyncio
async def test_a_long_pdf_is_map_reduced_and_reuses_cached_part_notes():
    llm = FakeLLM(context_window=8_000)  # budget 6k tokens
    pages = [_page(n) for n in range(1, 61)]
    parts = summaries.summary_parts(pages, [], llm)
    assert len(parts) > 3
    cached = {0: "### cached\nold notes (p. 1)"}
    reported: list[tuple[int, str, str]] = []
    out = [chunk async for chunk in summaries.stream_pdf_summary(
        "Book", pages, [], "detailed", None, llm=llm,
        cached_notes=cached, on_part_notes=lambda *note: reported.append(note),
    )]
    assert out == ["Final summary"]
    # Every part except the cached one was read once (plus any condensing passes).
    assert sorted(index for index, _label, _notes in reported) == list(range(1, len(parts)))
    map_calls = [m for m in llm.completed if m[0]["content"] == summaries.PDF_PART_PROMPT]
    assert len(map_calls) == len(parts) - 1
    assert not any(f"Section: {parts[0].label}\n" in m[-1]["content"] for m in map_calls)
    # The cached notes reached the reduce, directly or through a condensing pass.
    reduce_inputs = [llm.streamed[0][-1]["content"], *(m[-1]["content"] for m in llm.completed if m not in map_calls)]
    assert any("old notes" in text for text in reduce_inputs)


# ---------------------------------------------------------------------------- retrieval


def test_rrf_rewards_chunks_ranked_by_both_signals():
    assert retrieval.rrf_fuse([3, 1, 2], [2, 3]) [:2] == [3, 2]
    assert retrieval.rrf_fuse([], []) == []


def test_small_talk_and_follow_ups():
    assert retrieval.is_small_talk("thanks!")
    assert retrieval.is_small_talk("شكرا")
    assert not retrieval.is_small_talk("thanks, what does chapter 3 say about RAG?")
    assert retrieval.retrieval_query("explain more", ["What is RAG?"]) == "What is RAG?\nexplain more"
    assert retrieval.retrieval_query("وضح أكتر", ["ما هو RAG؟"]).startswith("ما هو RAG؟")
    long_question = "How does the author compare fine-tuning with retrieval augmented generation for enterprise use?"
    assert retrieval.retrieval_query(long_question, ["earlier"]) == long_question


def _chunks():
    return [
        RetrievedChunk(0, 1, 1, "Intro", "Introduction to foundation models and the book's scope."),
        RetrievedChunk(1, 2, 3, "Evaluation", "Evaluating models with AI judges and exact match metrics."),
        RetrievedChunk(2, 4, 4, "RAG", "Retrieval augmented generation combines a retriever with a generator."),
        RetrievedChunk(3, 5, 5, "RAG", "Chunking strategies and embedding models for retrieval quality."),
    ]


def test_select_chunks_fuses_vector_and_keyword_rankings_within_budget():
    chosen, matched = retrieval.select_chunks(_chunks(), [3], "retrieval augmented generation", 10_000)
    assert matched
    assert {chunk.index for chunk in chosen} >= {2, 3}
    tight, _ = retrieval.select_chunks(_chunks(), [3], "retrieval augmented generation", 120)
    assert len(tight) == 1


def test_nothing_relevant_means_no_passages():
    chosen, matched = retrieval.select_chunks(_chunks(), [], "favourite football team", 10_000)
    assert chosen == [] and not matched


def test_passages_are_headed_with_their_pages_in_document_order():
    text = retrieval.format_passages([_chunks()[2], _chunks()[1]])
    assert text.index("[pp. 2–3 · Evaluation]") < text.index("[p. 4 · RAG]")


@pytest.mark.asyncio
async def test_retrieval_falls_back_to_keywords_while_the_index_is_not_ready(monkeypatch):
    async def must_not_embed(_text):
        raise AssertionError("no embedding before the index is ready")

    monkeypatch.setattr(retrieval, "embed_query", must_not_embed)
    filler = "\n".join(f"Background sentence {i} about something else entirely." for i in range(40))
    text = "\f".join([
        f"Introduction to the book.\n{filler}",
        f"Retrieval augmented generation uses a retriever and a generator.\n{filler}",
        f"Unrelated appendix.\n{filler}",
    ])
    selection = await retrieval.retrieve_pdf_passages(
        None, content_id=None, user_id=None, query="retrieval generator", budget_chars=5_000,
        index_ready=False, extracted_text=text, outline=[],
    )
    assert selection.truncated and selection.matched
    assert "[p. 2]" in selection.text


@pytest.mark.asyncio
async def test_an_embedding_outage_degrades_to_keyword_retrieval(monkeypatch):
    async def broken(*_args, **_kwargs):
        raise RuntimeError("gateway down")

    monkeypatch.setattr(retrieval, "vector_ranking", broken)
    selection = await retrieval.retrieve_pdf_passages(
        None, content_id=None, user_id=None, query="generator", budget_chars=5_000,
        index_ready=True,
        extracted_text="\f".join(["intro " + "filler words here " * 120, "the generator writes answers " + "more text " * 120]),
        outline=[],
    )
    assert "the generator writes answers" in selection.text
    assert "[p. 2]" in selection.text


@pytest.mark.asyncio
async def test_vector_ranking_keeps_only_chunks_that_stand_out_from_the_document(monkeypatch):
    async def fake_embed(_text):
        return [0.1, 0.2]

    class Row:
        def __init__(self, index, similarity, average):
            self.chunk_index, self.similarity, self.average = index, similarity, average

    def session_returning(rows):
        class Session:
            async def execute(self, _statement, params):
                assert params["limit"] == retrieval.VECTOR_CANDIDATES
                return type("R", (), {"all": lambda _self: rows})()
        return Session()

    monkeypatch.setattr(retrieval, "embed_query", fake_embed)
    # Values measured on real multilingual-e5 output: a relevant Arabic question about an
    # English passage (0.751 against a 0.69 average) is kept...
    relevant = [Row(4, 0.751, 0.690), Row(7, 0.740, 0.690), Row(2, 0.700, 0.690)]
    assert await retrieval.vector_ranking(session_returning(relevant), "c", "u", "q") == [4, 7]
    # ...while an unrelated question whose best chunk barely beats the average gets nothing,
    # even though its absolute score is higher.
    unrelated = [Row(1, 0.768, 0.755), Row(3, 0.761, 0.755)]
    assert await retrieval.vector_ranking(session_returning(unrelated), "c", "u", "q") == []


@pytest.mark.asyncio
async def test_a_broad_question_gets_a_sample_spread_across_the_document():
    newline, page_break = chr(10), chr(12)
    filler = newline.join(f"Background sentence {i} about something else entirely." for i in range(40))
    text = page_break.join(f"Section {n}.{newline}{filler}" for n in range(1, 31))
    selection = await retrieval.retrieve_pdf_passages(
        None, content_id=None, user_id=None, query="zzz qqq", budget_chars=40_000,
        index_ready=False, extracted_text=text, outline=[],
    )
    assert not selection.matched
    assert selection.text.startswith(retrieval.OVERVIEW_NOTE)
    assert "Section 1." in selection.text
    assert any(f"Section {n}." in selection.text for n in range(22, 31))
    assert len(selection.text) < len(text) / 2
