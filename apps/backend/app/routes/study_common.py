"""What slide decks, quizzes and flashcards share: finding the library item, reading its text,
reading a big source in parts while reporting progress, and streaming the model's JSON Lines
into checked items with a fallback to the next pinned model.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncIterator, Callable
from contextlib import aclosing
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import ContentItem, PdfContent, Summary, WebPageContent
from app.routes.summaries import _segments
from app.services.content_store import transcript_for_content
from app.services.decks import MAX_CHUNK_TOKENS, MAX_CHUNKS, Prepared, condensed_transcript, json_lines, material_tokens, prepare_material
from app.services.llm.base import LLMClient, LLMProviderError
from app.services.pdf_documents import split_pages
from app.services.pdf_summaries import paged_text
from app.utils.sse import sse_event

logger = logging.getLogger(__name__)

# Every generation runs on these models, in this order: the first, and the next one whenever a
# model fails or writes something unusable. The user's own model choice is not used here.
PINNED_MODELS = ("gpt-oss-20b", "gpt-oss-120b", "qwen3.8-27b-fp8")

NOUNS = {"youtube": "video", "webpage": "page", "pdf": "document"}

# A source shorter than this has too little in it to study from.
MIN_SOURCE_CHARS = 400


@dataclass
class StudySource:
    """The text of one library item, ready to be turned into slides, a quiz or flashcards."""

    content_id: UUID
    kind: str
    title: str
    channel: str | None
    text: str
    segments: list = field(default_factory=list)
    source_language: str | None = None
    pages_count: int | None = None
    summary: str | None = None

    @property
    def noun(self) -> str:
        return NOUNS.get(self.kind, "source")


async def latest_summary(session: AsyncSession, user_id: UUID, content_id: UUID, output_language: str | None) -> str | None:
    """The newest saved summary in the output language, a detailed one first: it gives the result its structure."""
    language_match = Summary.output_language == output_language if output_language is not None else Summary.output_language.is_(None)
    return await session.scalar(
        select(Summary.summary_text)
        .where(Summary.user_id == user_id, Summary.content_id == content_id, Summary.scope == "page", language_match)
        .order_by((Summary.summary_type == "detailed").desc(), Summary.created_at.desc())
        .limit(1)
    )


async def owned_content(session: AsyncSession, user_id: UUID, content_id: UUID, *, making: str) -> ContentItem:
    content = await session.scalar(select(ContentItem).where(ContentItem.id == content_id, ContentItem.user_id == user_id))
    if content is None:
        raise HTTPException(status_code=404, detail=f"Open this in your library before making {making}.")
    return content


async def load_source(session: AsyncSession, user_id: UUID, content: ContentItem, *, output_language: str | None, making: str) -> StudySource:
    """The item's text: a condensed transcript, the page text, or the PDF with [Page N] marks.
    `making` names what is being made ("slides", "a quiz", "flashcards") for the error messages."""
    kind = content.source_type
    source = StudySource(content_id=content.id, kind=kind, title=content.title, channel=content.author, text="")
    if kind == "youtube":
        transcript, rows = await transcript_for_content(session, content.id, user_id)
        if transcript is None or not rows:
            raise HTTPException(status_code=409, detail=f"Load this video's transcript before making {making}.")
        source.segments = _segments(rows)
        source.source_language = transcript.language
        source.text, _ = condensed_transcript(source.segments, tokens=MAX_CHUNKS * MAX_CHUNK_TOKENS)
    elif kind == "webpage":
        body = await session.scalar(select(WebPageContent).where(WebPageContent.content_id == content.id, WebPageContent.user_id == user_id))
        if body is None:
            raise HTTPException(status_code=409, detail=f"Reload the page text before making {making}.")
        source.text = body.extracted_text
    else:
        pdf = await session.scalar(select(PdfContent).where(PdfContent.content_id == content.id, PdfContent.user_id == user_id))
        if pdf is None:
            raise HTTPException(status_code=409, detail=f"Reopen the PDF before making {making}.")
        pages = split_pages(pdf.extracted_text)
        source.pages_count = len(pages)
        source.text = paged_text(pages)
    # A video or PDF that is too big for one request is read through its saved summary.
    if kind != "webpage":
        source.summary = await latest_summary(session, user_id, content.id, output_language)
    return source


def too_little(source: StudySource, making: str) -> str | None:
    if len(source.text) < MIN_SOURCE_CHARS and not source.summary:
        return f"This {source.noun} has too little text to make {making} from."
    return None


@dataclass
class Holder:
    """Where a streaming step leaves its result for the caller."""

    prepared: Prepared | None = None
    meta: dict | None = None
    items: list[dict] = field(default_factory=list)


async def stream_material(llm: LLMClient, source: StudySource, holder: Holder, *, purpose: str) -> AsyncIterator[str]:
    """Chooses what the model reads (`holder.prepared`), sending `stage` events while a big source
    is read in parts. Raises ValueError when the source cannot be read."""
    yield sse_event({"type": "stage", "message": f"Reading the {source.noun}…"})
    stages: asyncio.Queue[str] = asyncio.Queue()
    task = asyncio.create_task(prepare_material(
        llm, kind=source.kind, title=source.title, text=source.text, summary=source.summary,
        segments=source.segments or None, on_stage=stages.put_nowait, purpose=purpose,
    ))
    try:
        while not task.done():
            try:
                yield sse_event({"type": "stage", "message": await asyncio.wait_for(stages.get(), timeout=0.3)})
            except TimeoutError:
                continue
        while not stages.empty():
            yield sse_event({"type": "stage", "message": stages.get_nowait()})
        holder.prepared = task.result()
    finally:
        if not task.done():
            task.cancel()


async def charge_for_source(llm: Any, *, kind: str, text: str, summary: str | None) -> None:
    """A long source costs one more block per 30k tokens the model reads. Taken before anything
    streams, so a balance that cannot cover it is a plain 402 and the first block comes back."""
    from app.services.billing.errors import BillingError

    try:
        await llm.charge_for_input(material_tokens(kind=kind, text=text, summary=summary))
    except BillingError:
        await llm.release()
        raise


class NothingUsable(Exception):
    """Every pinned model wrote something, but not enough usable items. The user is refunded."""


async def stream_items(
    llm: LLMClient,
    holder: Holder,
    *,
    messages: list[dict[str, str]],
    max_tokens: int,
    normalize: Callable[[Any, int], dict | None],
    meta_type: str,
    item_event: str,
    min_items: int,
    max_items: int,
    meta_event: Callable[[dict | None], dict],
    temperature: float = 0.5,
    reasoning_effort: str | None = None,
) -> AsyncIterator[str]:
    """Streams the model's JSON Lines: an optional `{"type": meta_type, …}` line (kept raw in
    `holder.meta`), then one item per line, each checked by `normalize(raw, index)` and sent as an
    `item_event` event. A `meta` event built by `meta_event(holder.meta)` goes just before the first item. Too few items moves to the next pinned model (a `reset` event tells the
    client to clear what it drew); when none is left, raises NothingUsable after the refund, or
    the provider's error when the last model failed outright."""
    options: dict[str, Any] = {"reasoning_effort": reasoning_effort} if reasoning_effort else {}
    while True:
        holder.items, holder.meta = [], None
        failure: LLMProviderError | None = None
        model_text: list[str] = []

        async def watched(stream):
            async for piece in stream:
                if sum(map(len, model_text)) < 600:
                    model_text.append(piece)
                yield piece

        try:
            stream = watched(llm.stream_chat(messages, temperature=temperature, max_tokens=max_tokens, **options))
            async with aclosing(json_lines(stream)) as lines:
                async for raw in lines:
                    if isinstance(raw, dict) and raw.get("type") == meta_type:
                        if holder.meta is None:
                            holder.meta = raw
                        continue
                    if len(holder.items) >= max_items:
                        continue
                    item = normalize(raw, len(holder.items))
                    if item is None:
                        continue
                    if not holder.items:
                        yield sse_event({"type": "meta", **meta_event(holder.meta)})
                    holder.items.append(item)
                    yield sse_event({"type": item_event, "index": len(holder.items) - 1, item_event: item})
        except LLMProviderError as error:
            failure = error
            logger.warning("study.provider_failed", extra={"model": llm.model_id, "status_code": error.status_code, "error": str(error)})
        if len(holder.items) >= min_items:
            return
        logger.warning("study.too_few_items kind=%s items=%d model=%s start=%r", item_event, len(holder.items), llm.model_id, "".join(model_text)[:600])
        if not llm.switch_model():
            if failure is not None:
                raise failure
            await llm.refund_unusable()
            raise NothingUsable()
        yield sse_event({"type": "reset"})
