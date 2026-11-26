"""Finding the passages of a large PDF that answer a chat question.

Hybrid retrieval: the question's e5 embedding ranks the document's chunks by meaning (works
across languages and paraphrases), and the existing keyword scorer ranks them by exact terms
(names, numbers, code identifiers, with Arabic normalisation). The two rankings are fused with
reciprocal rank fusion. Chunks that do not stand out for the question are dropped; when none
do (a broad or unrelated question), the model gets a small sample of the document instead.

There is no separate "is this about the PDF?" classifier call: retrieval itself decides, which
costs one cheap embedding instead of an LLM round trip and cannot misroute a question.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.embeddings import embed_query, vector_literal
from app.services.pdf_documents import Chunk, chunk_pages, page_label, parse_outline, split_pages
from app.services.retrieval import PassageSelection, keyword_scores

logger = logging.getLogger(__name__)

VECTOR_CANDIDATES = 12
KEYWORD_CANDIDATES = 6
RRF_K = 60
# multilingual-e5 similarities sit in a narrow band, so no absolute cut-off separates relevant
# from unrelated: measured on real e5 output, a relevant cross-lingual (Arabic → English) hit
# scored 0.75 while unrelated questions scored up to 0.77. What does separate them is how far a
# chunk stands out from the document's average similarity to the question: relevant hits were
# 0.05–0.11 above it, unrelated questions' best chunks at most 0.036.
MIN_MARGIN_OVER_AVERAGE = 0.045
MIN_SIMILARITY = 0.68
# Broad questions ("what are the main topics?") match no passage in particular, so they get a
# sample of the whole document instead: its opening plus chunks spread evenly through it.
OVERVIEW_CHUNKS = 8
OVERVIEW_NOTE = (
    "(No passage matched this question specifically. These are samples from across the document: "
    "use them for broad questions about it, and ignore them if the question is unrelated.)"
)

_SMALL_TALK = re.compile(
    r"^\s*(hi|hello|hey|thanks|thank you|thx|ok|okay|cool|great|nice|bye|good (morning|evening|night)|"
    r"اهلا|أهلا|مرحبا|السلام عليكم|سلام|شكرا|شكراً|تمام|ماشي|حلو|جميل|باي|صباح الخير|مساء الخير|اوكي|أوكي)"
    r"[\s!.,؟?]*$",
    re.IGNORECASE,
)
# Follow-ups that only make sense with the previous question ("explain more", "وضح أكتر").
_FOLLOW_UP = re.compile(
    r"\b(more|elaborate|explain (it|that|this)|why|how so|example|continue|and\?)\b|"
    r"(أكتر|اكتر|أكثر|اكثر|وضح|وضّح|ليه|ازاي|إزاي|مثال|كمل|كمّل)",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class RetrievedChunk:
    index: int
    page_start: int
    page_end: int
    section_title: str | None
    text: str


def is_small_talk(question: str) -> bool:
    return bool(_SMALL_TALK.match(question))


def retrieval_query(question: str, previous_user_messages: list[str]) -> str:
    """The text to search with: a short or follow-up question borrows the previous one."""
    question = question.strip()
    if previous_user_messages and (len(question.split()) <= 6 or _FOLLOW_UP.search(question)):
        return f"{previous_user_messages[0].strip()}\n{question}"
    return question


def rrf_fuse(*rankings: list[int], k: int = RRF_K) -> list[int]:
    """Reciprocal rank fusion of several ranked lists of chunk indexes."""
    scores: dict[int, float] = {}
    for ranking in rankings:
        for rank, index in enumerate(ranking):
            scores[index] = scores.get(index, 0.0) + 1.0 / (k + rank + 1)
    return sorted(scores, key=lambda index: (-scores[index], index))


def format_passages(chunks: list[RetrievedChunk]) -> str:
    """Chosen chunks in document order, each headed by its pages so the model can cite them."""
    blocks: list[str] = []
    for chunk in sorted(chunks, key=lambda item: item.index):
        heading = page_label(chunk.page_start, chunk.page_end)
        if chunk.section_title:
            heading += f" · {chunk.section_title}"
        blocks.append(f"[{heading}]\n{chunk.text}")
    return "\n\n[…]\n\n".join(blocks)


def select_chunks(
    chunks: list[RetrievedChunk],
    vector_ranking: list[int],
    query: str,
    budget_chars: int,
) -> tuple[list[RetrievedChunk], bool]:
    """Fuse the vector ranking with keyword ranking and fill the character budget.

    Returns the chosen chunks and whether anything matched the question at all.
    """
    if not chunks:
        return [], False
    by_index = {chunk.index: chunk for chunk in chunks}
    ordered = sorted(chunks, key=lambda chunk: chunk.index)
    scores = keyword_scores([chunk.text for chunk in ordered], query)
    keyword_ranking = [
        ordered[position].index
        for position in sorted(range(len(ordered)), key=lambda i: (-scores[i], i))
        if scores[position] > 0
    ][:KEYWORD_CANDIDATES]
    fused = rrf_fuse(vector_ranking, keyword_ranking)
    if not fused:
        return [], False

    chosen: dict[int, RetrievedChunk] = {}
    used = 0

    def take(index: int) -> bool:
        nonlocal used
        chunk = by_index.get(index)
        if chunk is None or index in chosen:
            return False
        cost = len(chunk.text) + 40
        if used + cost > budget_chars:
            return False
        chosen[index] = chunk
        used += cost
        return True

    for index in fused:
        take(index)
    # Leftover budget goes to the chunk after each top hit: answers often continue there.
    for index in fused[:4]:
        take(index + 1)
    return list(chosen.values()), True


def overview_chunks(chunks: list[RetrievedChunk], budget_chars: int) -> list[RetrievedChunk]:
    """The opening chunk and an even spread of the rest, within the character budget."""
    ordered = sorted(chunks, key=lambda chunk: chunk.index)
    count = min(OVERVIEW_CHUNKS, len(ordered))
    picked: list[RetrievedChunk] = []
    used = 0
    for position in range(count):
        chunk = ordered[position * len(ordered) // count]
        cost = len(chunk.text) + 40
        if used + cost > budget_chars:
            break
        picked.append(chunk)
        used += cost
    return picked


async def vector_ranking(session: AsyncSession, content_id: UUID, user_id: UUID, query: str) -> list[int]:
    """Chunk indexes nearest the query, best first, keeping only chunks that stand out.

    Every chunk of the document is scored exactly (one document is at most a few thousand
    chunks), which also gives the document's average similarity to compare against.
    """
    query_vector = vector_literal(await embed_query(query))
    rows = (await session.execute(text(
        "SELECT chunk_index, similarity, avg(similarity) OVER () AS average FROM ("
        "  SELECT chunk_index, 1 - (embedding OPERATOR(extensions.<=>) CAST(CAST(:query AS text) AS extensions.vector)) AS similarity "
        "  FROM content_chunks WHERE content_id = :content_id AND user_id = :user_id AND embedding IS NOT NULL"
        ") scored ORDER BY similarity DESC LIMIT :limit"
    ), {"query": query_vector, "content_id": content_id, "user_id": user_id, "limit": VECTOR_CANDIDATES})).all()
    return [
        int(row.chunk_index) for row in rows
        if float(row.similarity) >= MIN_SIMILARITY and float(row.similarity) - float(row.average) >= MIN_MARGIN_OVER_AVERAGE
    ]


async def stored_chunks(session: AsyncSession, content_id: UUID, user_id: UUID) -> list[RetrievedChunk]:
    rows = (await session.execute(text(
        "SELECT chunk_index, page_start, page_end, section_title, text FROM content_chunks "
        "WHERE content_id = :content_id AND user_id = :user_id ORDER BY chunk_index"
    ), {"content_id": content_id, "user_id": user_id})).all()
    return [RetrievedChunk(int(row.chunk_index), int(row.page_start), int(row.page_end), row.section_title, row.text) for row in rows]


def chunks_from_text(extracted_text: str, raw_outline: list[dict[str, object]] | None) -> list[RetrievedChunk]:
    """The same chunks the index will hold, computed in memory while indexing is not ready."""
    pages = split_pages(extracted_text)
    chunks: list[Chunk] = chunk_pages(pages, parse_outline(raw_outline, len(pages)))
    return [RetrievedChunk(chunk.index, chunk.page_start, chunk.page_end, chunk.section_title, chunk.text) for chunk in chunks]


async def retrieve_pdf_passages(
    session: AsyncSession,
    *,
    content_id: UUID,
    user_id: UUID,
    query: str,
    budget_chars: int,
    index_ready: bool,
    extracted_text: str,
    outline: list[dict[str, object]] | None,
) -> PassageSelection:
    """Passages for the question as a selection the chat prompt builder understands."""
    ranking: list[int] = []
    chunks: list[RetrievedChunk] = []
    if index_ready:
        try:
            ranking = await vector_ranking(session, content_id, user_id, query)
            chunks = await stored_chunks(session, content_id, user_id)
        except Exception:
            # Embedding outages must not take chat down: keyword retrieval still works.
            logger.exception("pdf.vector_retrieval_failed", extra={"content_id": str(content_id)})
            ranking, chunks = [], []
    if not chunks:
        chunks = chunks_from_text(extracted_text, outline)
    chosen, matched = select_chunks(chunks, ranking, query, budget_chars)
    if not chosen:
        sample = format_passages(overview_chunks(chunks, budget_chars))
        return PassageSelection(f"{OVERVIEW_NOTE}\n\n{sample}", truncated=True, matched=False)
    return PassageSelection(format_passages(chosen), truncated=True, matched=matched)
