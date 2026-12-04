"""PDF documents: storage, size class, chunking and background embedding.

The extension extracts the text page by page (pdf.js) and sends it here. Pages are stored
joined with form feeds so page numbers survive every later step. A small PDF is used whole,
like a webpage. A large one is also cut into overlapping chunks that are embedded into
`content_chunks`, so chat can retrieve the passages a question needs instead of sending the
whole document.
"""

from __future__ import annotations

import asyncio
import logging
import re
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from urllib.parse import unquote, urlsplit
from uuid import UUID

from sqlalchemy import func, select, text, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import ContentItem, PdfContent
from app.db.session import get_system_session
from app.services.content_store import canonical_webpage_url, sha256_text
from app.services.embeddings import embed_passages, embedding_model, record_embedding_usage, vector_literal
from app.services.llm.budget import chars_for_tokens, estimate_tokens

logger = logging.getLogger(__name__)

PAGE_BREAK = "\f"
# Up to this many tokens a PDF is "small": the whole text goes into every prompt, exactly like
# a webpage (about 4–6 normal pages). Anything longer is indexed and chat retrieves from it.
PDF_SMALL_TOKENS = 6_000
FREE_MAX_PDF_PAGES = 50
MAX_PAGES = 2_000
MAX_TOTAL_CHARS = 3_000_000
MAX_PAGE_CHARS = 60_000
MIN_TEXT_CHARS = 80

CHUNK_TOKENS = 380
CHUNK_OVERLAP_TOKENS = 60
INSERT_BATCH = 200
# An "indexing" row older than this is treated as abandoned (e.g. the process restarted).
STALE_INDEXING = timedelta(minutes=10)

NO_TEXT_LAYER = "This PDF has no selectable text (it looks scanned), so Noetix can't read it yet."
PDF_TOO_LARGE = f"This PDF is too large. Noetix reads PDFs of up to {MAX_PAGES:,} pages."

_SENTENCE_END = re.compile(r"(?<=[.!?؟。])\s+")
_SPACES = re.compile(r"[ \t ]+")


class PdfProblem(ValueError):
    """The PDF cannot be used; the message is safe to show the user."""


@dataclass(frozen=True)
class OutlineEntry:
    title: str
    page: int
    depth: int


@dataclass(frozen=True)
class Chunk:
    index: int
    page_start: int
    page_end: int
    section_title: str | None
    text: str
    token_count: int


# ---------------------------------------------------------------------------- pages and outline


def clean_page(raw: str) -> str:
    lines = (_SPACES.sub(" ", line).strip() for line in raw.replace(PAGE_BREAK, " ").splitlines())
    return "\n".join(line for line in lines if line)[:MAX_PAGE_CHARS]


def clean_pages(raw_pages: list[str]) -> list[str]:
    """Normalised page texts, or a PdfProblem the user can act on."""
    if len(raw_pages) > MAX_PAGES:
        raise PdfProblem(PDF_TOO_LARGE)
    pages = [clean_page(page) for page in raw_pages]
    total = sum(len(page) for page in pages)
    if total < MIN_TEXT_CHARS:
        raise PdfProblem(NO_TEXT_LAYER)
    if total > MAX_TOTAL_CHARS:
        raise PdfProblem(PDF_TOO_LARGE)
    return pages


def join_pages(pages: list[str]) -> str:
    return PAGE_BREAK.join(pages)


def split_pages(extracted_text: str) -> list[str]:
    return extracted_text.split(PAGE_BREAK)


def size_class_for(extracted_text: str) -> str:
    return "small" if estimate_tokens(extracted_text) <= PDF_SMALL_TOKENS else "large"


def plain_text(extracted_text: str) -> str:
    """The document as one text with page breaks turned into blank lines (for prompts)."""
    return extracted_text.replace(PAGE_BREAK, "\n\n")


def parse_outline(raw: list[dict[str, object]] | None, page_count: int) -> list[OutlineEntry]:
    entries: list[OutlineEntry] = []
    for item in raw or []:
        title = str(item.get("title") or "").strip()[:300]
        page = item.get("page")
        depth = item.get("depth", 0)
        if not title or not isinstance(page, int) or isinstance(page, bool) or not 1 <= page <= page_count:
            continue
        entries.append(OutlineEntry(title, page, depth if isinstance(depth, int) and depth >= 0 else 0))
    entries.sort(key=lambda entry: (entry.page, entry.depth))
    return entries[:2_000]


def section_for_page(outline: list[OutlineEntry], page: int) -> str | None:
    """The most specific outline heading that starts on or before `page`."""
    current: OutlineEntry | None = None
    for entry in outline:
        if entry.page > page:
            break
        if current is None or entry.page > current.page or entry.depth >= current.depth:
            current = entry
    return current.title if current else None


def page_label(start: int, end: int) -> str:
    return f"p. {start}" if start == end else f"pp. {start}–{end}"


# ---------------------------------------------------------------------------- chunking


def _units(page_number: int, page: str, limit: int) -> list[tuple[int, str]]:
    """Paragraph-sized pieces of a page, each at most `limit` estimated tokens."""
    units: list[tuple[int, str]] = []
    for paragraph in page.split("\n"):
        paragraph = paragraph.strip()
        if not paragraph:
            continue
        if estimate_tokens(paragraph) <= limit:
            units.append((page_number, paragraph))
            continue
        for sentence in _SENTENCE_END.split(paragraph):
            while sentence:
                if estimate_tokens(sentence) <= limit:
                    units.append((page_number, sentence))
                    break
                cap = max(1, chars_for_tokens(limit, sentence))
                cut = sentence.rfind(" ", 0, cap + 1)
                cut = cut if cut > 0 else cap
                units.append((page_number, sentence[:cut].strip()))
                sentence = sentence[cut:].strip()
    return units


def chunk_pages(
    pages: list[str],
    outline: list[OutlineEntry] | None = None,
    *,
    size: int = CHUNK_TOKENS,
    overlap: int = CHUNK_OVERLAP_TOKENS,
) -> list[Chunk]:
    """Overlapping retrieval chunks that remember the pages they came from."""
    outline = outline or []
    units = [unit for number, page in enumerate(pages, start=1) for unit in _units(number, page, size)]
    chunks: list[Chunk] = []
    current: list[tuple[int, str]] = []
    used = 0
    fresh = False  # whether `current` holds anything not already in the last chunk

    def flush() -> None:
        nonlocal fresh
        fresh = False
        body = "\n".join(piece for _, piece in current)
        start, end = current[0][0], current[-1][0]
        chunks.append(Chunk(len(chunks), start, end, section_for_page(outline, start), body, estimate_tokens(body)))

    for unit in units:
        tokens = estimate_tokens(unit[1]) + 1
        if current and used + tokens > size:
            flush()
            # Carry the tail of this chunk into the next, so an answer that straddles the
            # boundary is still whole in at least one chunk.
            carried: list[tuple[int, str]] = []
            carried_tokens = 0
            for previous in reversed(current):
                cost = estimate_tokens(previous[1]) + 1
                if carried_tokens + cost > overlap:
                    break
                carried.insert(0, previous)
                carried_tokens += cost
            current, used = carried, carried_tokens
        current.append(unit)
        used += tokens
        fresh = True
    if fresh:
        flush()
    return chunks


# ---------------------------------------------------------------------------- storage


def pdf_source_url(raw_url: str | None, file_name: str | None) -> str:
    """A public URL is kept (canonicalised). A local file keeps only its name, never its path."""
    if raw_url:
        try:
            return canonical_webpage_url(raw_url)
        except ValueError:
            pass
        parsed = urlsplit(raw_url)
        if parsed.scheme == "file":
            file_name = file_name or unquote(parsed.path.rsplit("/", 1)[-1])
    name = (file_name or "document.pdf").replace("\x00", "").strip()[:200] or "document.pdf"
    return f"file:///{name}"


async def upsert_pdf_content(
    session: AsyncSession,
    user_id: UUID,
    *,
    file_sha256: str,
    source_url: str,
    title: str,
    pages: list[str],
    outline: list[OutlineEntry],
) -> tuple[ContentItem, PdfContent, bool]:
    """Save the PDF and its text. Returns `(content, body, needs_indexing)`."""
    extracted_text = join_pages(pages)
    text_hash = sha256_text(extracted_text)
    size_class = size_class_for(extracted_text)
    content_id = await session.scalar(pg_insert(ContentItem).values(
        user_id=user_id, source_type="pdf", source_id=file_sha256, source_url=source_url,
        title=title.strip()[:500] or "PDF document", author=None, processing_status="ready",
    ).on_conflict_do_update(
        index_elements=[ContentItem.user_id, ContentItem.source_type, ContentItem.source_id],
        set_={"source_url": source_url, "title": title.strip()[:500] or "PDF document", "processing_status": "ready", "updated_at": func.now()},
    ).returning(ContentItem.id))
    if content_id is None:
        raise RuntimeError("Failed to upsert PDF content.")

    existing = await session.scalar(select(PdfContent).where(PdfContent.content_id == content_id, PdfContent.user_id == user_id).with_for_update())
    outline_json = [{"title": entry.title, "page": entry.page, "depth": entry.depth} for entry in outline]
    if existing is not None and existing.text_sha256 == text_hash:
        existing.outline = outline_json
        body = existing
    else:
        values = {
            "file_sha256": file_sha256, "page_count": max(1, len(pages)), "extracted_text": extracted_text,
            "text_sha256": text_hash, "outline": outline_json, "size_class": size_class,
            "index_status": "none", "index_error": None, "embedding_model": None, "indexed_at": None,
        }
        await session.execute(pg_insert(PdfContent).values(content_id=content_id, user_id=user_id, **values).on_conflict_do_update(
            index_elements=[PdfContent.content_id], set_={**values, "updated_at": func.now()},
        ))
        body = await session.scalar(select(PdfContent).where(PdfContent.content_id == content_id).execution_options(populate_existing=True))
    content = await session.get(ContentItem, content_id)
    if content is None or body is None:
        raise RuntimeError("Failed to load upserted PDF content.")
    return content, body, needs_indexing(body)


async def pdf_for_content(session: AsyncSession, content_id: UUID, user_id: UUID) -> PdfContent | None:
    return await session.scalar(select(PdfContent).where(PdfContent.content_id == content_id, PdfContent.user_id == user_id))


def needs_indexing(body: PdfContent, now: datetime | None = None) -> bool:
    """Large PDFs are indexed once per text version; a stalled or failed run is retried."""
    if body.size_class != "large":
        return False
    if body.index_status in ("none", "failed"):
        return True
    if body.index_status == "indexing":
        now = now or datetime.now(timezone.utc)
        return body.updated_at is not None and now - body.updated_at > STALE_INDEXING
    return body.embedding_model not in (None, embedding_model())


# ---------------------------------------------------------------------------- indexing

_running: dict[UUID, asyncio.Task[None]] = {}


def schedule_indexing(content_id: UUID, user_id: UUID) -> None:
    """Embed a large PDF in the background. At most one run per document per process."""
    task = _running.get(content_id)
    if task is not None and not task.done():
        return
    task = asyncio.create_task(index_pdf(content_id, user_id), name=f"pdf-index:{content_id}")
    _running[content_id] = task
    task.add_done_callback(lambda _: _running.pop(content_id, None))


async def index_pdf(content_id: UUID, user_id: UUID) -> None:
    try:
        async with get_system_session(user_id) as session:
            body = await session.scalar(select(PdfContent).where(PdfContent.content_id == content_id, PdfContent.user_id == user_id).with_for_update())
            if body is None or not needs_indexing(body):
                return
            body.index_status = "indexing"
            body.index_error = None
            body.updated_at = datetime.now(timezone.utc)
            text_hash, extracted_text, raw_outline = body.text_sha256, body.extracted_text, body.outline
        pages = split_pages(extracted_text)
        chunks = chunk_pages(pages, parse_outline(raw_outline, len(pages)))
        vectors, tokens = await embed_passages([chunk.text for chunk in chunks])
        await record_embedding_usage(user_id, "pdf_index", tokens)
        async with get_system_session(user_id) as session:
            current = await session.scalar(select(PdfContent.text_sha256).where(PdfContent.content_id == content_id).with_for_update())
            if current != text_hash:
                return  # A newer upload replaced the text; its own run indexes it.
            await session.execute(text("DELETE FROM content_chunks WHERE content_id = :content_id"), {"content_id": content_id})
            rows = [{
                "content_id": content_id, "user_id": user_id, "chunk_index": chunk.index,
                "page_start": chunk.page_start, "page_end": chunk.page_end, "section_title": chunk.section_title,
                "text": chunk.text, "token_count": chunk.token_count, "embedding": vector_literal(vector),
            } for chunk, vector in zip(chunks, vectors, strict=True)]
            for start in range(0, len(rows), INSERT_BATCH):
                await session.execute(text(
                    "INSERT INTO content_chunks (id, content_id, user_id, chunk_index, page_start, page_end, section_title, text, token_count, embedding) "
                    "VALUES (gen_random_uuid(), :content_id, :user_id, :chunk_index, :page_start, :page_end, :section_title, :text, :token_count, "
                    "CAST(CAST(:embedding AS text) AS extensions.vector))"
                ), rows[start:start + INSERT_BATCH])
            await session.execute(update(PdfContent).where(PdfContent.content_id == content_id).values(
                index_status="ready", index_error=None, embedding_model=embedding_model(), indexed_at=func.now(), updated_at=func.now(),
            ))
        logger.info("pdf.indexed", extra={"content_id": str(content_id), "chunks": len(chunks), "tokens": tokens})
    except asyncio.CancelledError:
        raise
    except Exception as error:
        logger.exception("pdf.index_failed", extra={"content_id": str(content_id)})
        try:
            async with get_system_session(user_id) as session:
                await session.execute(update(PdfContent).where(PdfContent.content_id == content_id).values(
                    index_status="failed", index_error=str(error)[:500], updated_at=func.now(),
                ))
        except Exception:
            logger.exception("pdf.index_status_update_failed", extra={"content_id": str(content_id)})
