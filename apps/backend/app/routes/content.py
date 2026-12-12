import base64
import json
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from sqlalchemy import desc, func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.security import AuthenticatedUser, get_authenticated_db, get_current_user
from app.db.models import ContentItem, Conversation, FlashcardDeck, Highlight, Note, Quiz, SlideDeck, Summary, UserPreference, Whiteboard
from app.db.session import get_system_session, get_user_session
from app.routes.highlights import highlight_payload
from app.routes.notes import note_payload
from app.schemas.library import PdfCreate, PdfOcrPageRequest, PdfUploadUrlRequest, WebPageCreate
from app.services.billing.quotas import quotas_for
from app.services.llm.base import LLMProviderError
from app.services.ocr import read_page_for_user
from app.services.r2_storage import (
    MAX_PDF_CLOUD_FILE_BYTES,
    R2StorageError,
    delete_object as delete_r2_object,
    head_object as head_r2_object,
    is_r2_configured,
    pdf_storage_key,
    presign_get_pdf,
    presign_put_pdf,
)
from app.services.content_store import (
    canonical_webpage_url,
    normalize_webpage_text,
    save_transcript,
    transcript_for_content,
    upsert_webpage_content,
    upsert_youtube_content,
    webpage_for_content,
    youtube_video_id,
)
from app.services.pdf_documents import (
    FREE_MAX_PDF_PAGES,
    PdfProblem,
    clean_pages,
    needs_indexing,
    parse_outline,
    pdf_for_content,
    pdf_source_url,
    schedule_indexing,
    upsert_pdf_content,
)
from app.services.transcripts import transcript_source_hash
from app.services.whiteboards import delete_voices

router = APIRouter(prefix="/content", tags=["content"])

@router.get("/library")
async def list_library(
    limit: int = 30,
    offset: int = 0,
    source_type: Literal["youtube", "webpage", "pdf"] | None = None,
    q: str | None = None,
    has_slides: bool = False,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    page_limit = min(max(limit, 1), 100)
    page_offset = max(offset, 0)
    filters = [ContentItem.user_id == user.id]
    if source_type is not None:
        filters.append(ContentItem.source_type == source_type)
    if has_slides:
        filters.append(select(SlideDeck.id).where(SlideDeck.user_id == user.id, SlideDeck.content_id == ContentItem.id).exists())
    query = (q or "").strip()
    if query:
        escaped = query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        pattern = f"%{escaped}%"
        filters.append(or_(ContentItem.title.ilike(pattern, escape="\\"), ContentItem.source_url.ilike(pattern, escape="\\")))

    items = list((await db.scalars(
        select(ContentItem).where(*filters)
        .order_by(desc(ContentItem.updated_at)).offset(page_offset).limit(page_limit)
    )).all())
    total = int((await db.scalar(select(func.count(ContentItem.id)).where(*filters))) or 0) if hasattr(db, "scalar") else len(items)

    summary_ids: set[UUID] = set()
    notes_counts: dict[UUID, int] = {}
    highlights_counts: dict[UUID, int] = {}
    conversations_counts: dict[UUID, int] = {}
    decks_counts: dict[UUID, int] = {}
    quizzes_counts: dict[UUID, int] = {}
    flashcard_counts: dict[UUID, int] = {}
    if items and hasattr(db, "execute"):
        content_ids = [item.id for item in items]
        summary_ids = set((await db.scalars(
            select(Summary.content_id).where(
                Summary.user_id == user.id, Summary.scope == "page", Summary.content_id.in_(content_ids),
            ).distinct()
        )).all())
        notes_counts = {
            cid: int(count) for cid, count in (await db.execute(
                select(Note.content_id, func.count(Note.id))
                .where(Note.user_id == user.id, Note.content_id.in_(content_ids))
                .group_by(Note.content_id)
            )).all()
        }
        highlights_counts = {
            cid: int(count) for cid, count in (await db.execute(
                select(Highlight.content_id, func.count(Highlight.id))
                .where(Highlight.user_id == user.id, Highlight.content_id.in_(content_ids))
                .group_by(Highlight.content_id)
            )).all()
        }
        conversations_counts = {
            cid: int(count) for cid, count in (await db.execute(
                select(Conversation.content_id, func.count(Conversation.id))
                .where(Conversation.user_id == user.id, Conversation.content_id.in_(content_ids))
                .group_by(Conversation.content_id)
            )).all()
        }
        decks_counts = {
            cid: int(count) for cid, count in (await db.execute(
                select(SlideDeck.content_id, func.count(SlideDeck.id))
                .where(SlideDeck.user_id == user.id, SlideDeck.content_id.in_(content_ids))
                .group_by(SlideDeck.content_id)
            )).all()
        }
        quizzes_counts = {
            cid: int(count) for cid, count in (await db.execute(
                select(Quiz.content_id, func.count(Quiz.id))
                .where(Quiz.user_id == user.id, Quiz.content_id.in_(content_ids))
                .group_by(Quiz.content_id)
            )).all()
        }
        flashcard_counts = {
            cid: int(count) for cid, count in (await db.execute(
                select(FlashcardDeck.content_id, func.count(FlashcardDeck.id))
                .where(FlashcardDeck.user_id == user.id, FlashcardDeck.content_id.in_(content_ids))
                .group_by(FlashcardDeck.content_id)
            )).all()
        }

    return {
        "items": [{
            "id": str(item.id),
            "source_type": item.source_type,
            "source_id": item.source_id,
            "video_id": item.source_id if item.source_type == "youtube" else None,
            "page_id": item.source_id if item.source_type == "webpage" else None,
            "pdf_id": item.source_id if item.source_type == "pdf" else None,
            "url": item.source_url,
            "title": item.title,
            "author": item.author,
            "processing_status": item.processing_status,
            "updated_at": item.updated_at.isoformat(),
            "has_summary": item.id in summary_ids,
            "notes_count": notes_counts.get(item.id, 0),
            "highlights_count": highlights_counts.get(item.id, 0),
            "conversations_count": conversations_counts.get(item.id, 0),
            "decks_count": decks_counts.get(item.id, 0),
            "quizzes_count": quizzes_counts.get(item.id, 0),
            "flashcard_sets_count": flashcard_counts.get(item.id, 0),
        } for item in items],
        "total": total,
        "has_more": page_offset + len(items) < total,
    }


@router.delete("/{content_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_content(
    content_id: UUID,
    background: BackgroundTasks,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> None:
    item = await db.scalar(select(ContentItem).where(ContentItem.id == content_id, ContentItem.user_id == user.id))
    if item is None:
        raise HTTPException(status_code=404, detail="Item is not in your library.")
    storage_key: str | None = None
    if item.source_type == "pdf":
        body = await pdf_for_content(db, item.id, user.id)
        storage_key = body.storage_key if body else None
    boards = list(await db.scalars(select(Whiteboard.id).where(Whiteboard.user_id == user.id, Whiteboard.content_id == item.id)))
    await db.delete(item)
    if boards:
        background.add_task(delete_voices, user.id, boards)
    if storage_key and is_r2_configured():
        await delete_r2_object(storage_key)


async def _webpage_payload(session: AsyncSession, user: AuthenticatedUser, content: ContentItem, page_id: str) -> dict[str, object]:
    body = await webpage_for_content(session, content.id, user.id)
    return await _document_payload(
        session, user, content,
        text_hash=body.text_sha256 if body else "",
        extra={"page_id": page_id, "extracted_text": body.extracted_text if body else ""},
    )


async def _pdf_payload(session: AsyncSession, user: AuthenticatedUser, content: ContentItem, *, start_indexing: bool) -> dict[str, object]:
    """`start_indexing` only from a committed read: the indexer works in its own transaction."""
    body = await pdf_for_content(session, content.id, user.id)
    index_status = body.index_status if body else "none"
    if start_indexing and body is not None and needs_indexing(body):
        schedule_indexing(content.id, user.id)
        index_status = "indexing"
    # The text itself is not sent back: a book can be megabytes, and the client already has it.
    return await _document_payload(
        session, user, content,
        text_hash=body.text_sha256 if body else "",
        extra={
            "pdf_id": content.source_id,
            "page_count": body.page_count if body else 0,
            "size_class": body.size_class if body else "small",
            "index_status": index_status,
            "outline": body.outline if body else [],
            "has_cloud_file": bool(body and body.storage_key),
            "file_size_bytes": body.file_size_bytes if body else None,
            "cloud_storage_configured": is_r2_configured(),
        },
    )


def preferred_summary(rows: list[Summary], language: str | None, text_hash: str | None = None) -> Summary | None:
    """The summary to show from `rows` (newest first).

    One in the user's output language wins, preferring the current source text. Without one,
    the newest in any language is returned, so switching language never hides a saved summary:
    the client says which language it is in and offers to make a new one.
    """
    in_language = [row for row in rows if row.output_language == language]
    for candidates in (in_language, rows):
        if candidates:
            return next((row for row in candidates if row.source_hash == text_hash), candidates[0])
    return None


def selection_summaries_to_show(rows: list[Summary], language: str | None) -> list[Summary]:
    """One summary per selected passage, in the user's language when there is one."""
    chosen: dict[str | None, Summary] = {}
    for row in rows:
        current = chosen.get(row.selected_text)
        if current is None or (current.output_language != language and row.output_language == language):
            chosen[row.selected_text] = row
    return sorted(chosen.values(), key=lambda row: row.created_at, reverse=True)


async def _saved_highlights(session: AsyncSession, user_id: UUID, content_id: UUID) -> list[Highlight]:
    """Oldest first, with only the newest row kept for each highlighted passage."""
    rows = list((await session.scalars(select(Highlight).where(Highlight.user_id == user_id, Highlight.content_id == content_id).order_by(desc(Highlight.created_at)))).all())
    unique: dict[str, Highlight] = {}
    for row in rows:
        unique.setdefault(json.dumps([row.selected_text, row.anchor_data], sort_keys=True, ensure_ascii=False), row)
    return list(reversed(unique.values()))


def _video_start(highlight: Highlight) -> float:
    try:
        return float((highlight.anchor_data or {}).get("start_seconds", 0))
    except ValueError:
        return 0.0


async def _document_payload(
    session: AsyncSession, user: AuthenticatedUser, content: ContentItem, *, text_hash: str, extra: dict[str, object],
) -> dict[str, object]:
    """The saved state of a webpage or PDF: its summary for the current text, notes, chats."""
    preference = await session.get(UserPreference, user.id)
    language = preference.language if preference else None
    summary_type = preference.webpage_summary_type if preference else "detailed"
    summary_rows = list((await session.scalars(select(Summary).where(
        Summary.user_id == user.id, Summary.content_id == content.id,
        Summary.summary_type == summary_type,
    ).order_by(Summary.created_at.desc()).limit(100))).all())
    notes = list((await session.scalars(select(Note).where(Note.user_id == user.id, Note.content_id == content.id).order_by(Note.created_at))).all())
    highlights = await _saved_highlights(session, user.id, content.id)
    conversations = list((await session.scalars(select(Conversation).where(Conversation.user_id == user.id, Conversation.content_id == content.id).order_by(desc(Conversation.updated_at)))).all())
    page_summary = preferred_summary([row for row in summary_rows if row.scope == "page"], language, text_hash)
    selection_summaries = selection_summaries_to_show([row for row in summary_rows if row.scope == "selection"], language)
    return {
        "id": str(content.id), "content_id": str(content.id), "url": content.source_url, "title": content.title,
        "text_sha256": text_hash, **extra,
        "summary": {"id": str(page_summary.id), "type": page_summary.summary_type, "text": page_summary.summary_text, "output_language": page_summary.output_language} if page_summary else None,
        "selection_summaries": [{"id": str(row.id), "text": row.summary_text, "selected_text": row.selected_text, "created_at": row.created_at.isoformat()} for row in selection_summaries],
        "notes": [note_payload(row) for row in notes],
        "highlights": [highlight_payload(row) for row in highlights],
        "conversations": [{"id": str(row.id), "title": row.title, "updated_at": row.updated_at.isoformat()} for row in conversations],
    }


@router.post("/webpage")
async def upsert_webpage(
    request: WebPageCreate,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    """Stores the page text and returns the full saved page, so the client needs no second GET."""
    try:
        canonical_url = canonical_webpage_url(request.url)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    extracted_text = normalize_webpage_text(request.extracted_text)
    if not extracted_text:
        raise HTTPException(status_code=422, detail="No readable text was found on this page.")
    content, source_id = await upsert_webpage_content(
        db,
        user.id,
        canonical_url=canonical_url,
        title=request.title,
        extracted_text=extracted_text,
    )
    return await _webpage_payload(db, user, content, source_id)


@router.get("/webpage/{page_id}")
async def get_webpage(
    page_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    content = await db.scalar(select(ContentItem).where(
        ContentItem.user_id == user.id, ContentItem.source_type == "webpage", ContentItem.source_id == page_id,
    ))
    if content is None:
        raise HTTPException(status_code=404, detail="Webpage is not in your library.")
    return await _webpage_payload(db, user, content, page_id)


@router.post("/pdf")
async def upsert_pdf(
    request: PdfCreate,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, object]:
    """Stores a PDF's page texts. A large PDF starts embedding in the background."""
    try:
        pages = clean_pages(request.pages)
    except PdfProblem as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    async with get_user_session(user.id) as db:
        if len(pages) > FREE_MAX_PDF_PAGES:
            existing_id = await db.scalar(select(ContentItem.id).where(
                ContentItem.user_id == user.id,
                ContentItem.source_type == "pdf",
                ContentItem.source_id == request.file_sha256,
            ))
            if existing_id is None:
                quotas = await quotas_for(db, user.id)
                quotas.require_feature(
                    "long_pdfs",
                    f"Long PDFs (over {FREE_MAX_PDF_PAGES} pages) with deep Q&A",
                )
        content, _, index_now = await upsert_pdf_content(
            db,
            user.id,
            file_sha256=request.file_sha256,
            source_url=pdf_source_url(request.url, request.file_name),
            title=request.title,
            pages=pages,
            outline=parse_outline([item.model_dump() for item in request.outline], len(pages)),
        )
        payload = await _pdf_payload(db, user, content, start_indexing=False)
    # Only now is the text committed, so the background indexer can read it.
    if index_now:
        schedule_indexing(content.id, user.id)
        payload["index_status"] = "indexing"
    return payload


@router.post("/pdf/ocr-page")
async def ocr_pdf_page(
    request: PdfOcrPageRequest,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, str]:
    """Reads one scanned page into text. Spends one page of credits; a failed read is not charged."""
    try:
        image = base64.b64decode(request.image, validate=True)
    except ValueError:
        image = b""
    if not image.startswith(b"\xff\xd8\xff"):
        raise HTTPException(status_code=422, detail="The page image must be a JPEG.")
    try:
        return {"text": await read_page_for_user(user.id, image)}
    except LLMProviderError as error:
        raise HTTPException(status_code=502, detail="Could not read this page right now. Try again.") from error


@router.get("/pdf/{pdf_id}")
async def get_pdf(
    pdf_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    content = await db.scalar(select(ContentItem).where(
        ContentItem.user_id == user.id, ContentItem.source_type == "pdf", ContentItem.source_id == pdf_id,
    ))
    if content is None:
        raise HTTPException(status_code=404, detail="PDF is not in your library.")
    return await _pdf_payload(db, user, content, start_indexing=True)


@router.post("/pdf/{pdf_id}/upload-url")
async def create_pdf_upload_url(
    pdf_id: str,
    request: PdfUploadUrlRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    """Issue a short-lived Cloudflare R2 presigned PUT URL after checking the user's storage quota."""
    if not is_r2_configured():
        raise HTTPException(status_code=503, detail="Cloud PDF storage is not configured on this server.")
    content = await db.scalar(select(ContentItem).where(
        ContentItem.user_id == user.id, ContentItem.source_type == "pdf", ContentItem.source_id == pdf_id,
    ))
    if content is None:
        raise HTTPException(status_code=404, detail="PDF is not in your library.")
    body = await pdf_for_content(db, content.id, user.id)
    if body is None:
        raise HTTPException(status_code=404, detail="PDF metadata is missing.")
    quotas = await quotas_for(db, user.id)
    await quotas.check_pdf_storage_bytes(
        request.file_size_bytes,
        already_stored_bytes=body.file_size_bytes or 0,
    )
    key = pdf_storage_key(user.id, pdf_id)
    try:
        upload_url, expires_in = presign_put_pdf(key)
    except R2StorageError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    return {
        "upload_url": upload_url,
        "storage_key": key,
        "expires_in": expires_in,
        "method": "PUT",
        "content_type": "application/pdf",
    }


@router.post("/pdf/{pdf_id}/confirm-upload")
async def confirm_pdf_upload(
    pdf_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    """Verify the uploaded object in R2 via HEAD, re-check storage quota, and record it on `pdf_contents`."""
    if not is_r2_configured():
        raise HTTPException(status_code=503, detail="Cloud PDF storage is not configured on this server.")
    content = await db.scalar(select(ContentItem).where(
        ContentItem.user_id == user.id, ContentItem.source_type == "pdf", ContentItem.source_id == pdf_id,
    ))
    if content is None:
        raise HTTPException(status_code=404, detail="PDF is not in your library.")
    body = await pdf_for_content(db, content.id, user.id)
    if body is None:
        raise HTTPException(status_code=404, detail="PDF metadata is missing.")

    key = pdf_storage_key(user.id, pdf_id)
    try:
        actual_size = await head_r2_object(key)
    except R2StorageError as error:
        raise HTTPException(status_code=502, detail=str(error)) from error
    if actual_size is None:
        raise HTTPException(status_code=404, detail="Uploaded PDF was not found in cloud storage.")
    if actual_size <= 0 or actual_size > MAX_PDF_CLOUD_FILE_BYTES:
        await delete_r2_object(key)
        raise HTTPException(status_code=422, detail="Uploaded PDF size is out of allowed bounds.")

    quotas = await quotas_for(db, user.id)
    try:
        await quotas.check_pdf_storage_bytes(
            actual_size,
            already_stored_bytes=body.file_size_bytes or 0,
        )
    except Exception:
        if body.storage_key != key:
            await delete_r2_object(key)
        raise

    body.storage_key = key
    body.file_size_bytes = actual_size
    await db.flush()
    return {
        "has_cloud_file": True,
        "file_size_bytes": actual_size,
    }


@router.get("/pdf/{pdf_id}/download-url")
async def get_pdf_download_url(
    pdf_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    """Issue a short-lived Cloudflare R2 presigned GET URL for a synced PDF."""
    if not is_r2_configured():
        raise HTTPException(status_code=503, detail="Cloud PDF storage is not configured on this server.")
    content = await db.scalar(select(ContentItem).where(
        ContentItem.user_id == user.id, ContentItem.source_type == "pdf", ContentItem.source_id == pdf_id,
    ))
    if content is None:
        raise HTTPException(status_code=404, detail="PDF is not in your library.")
    body = await pdf_for_content(db, content.id, user.id)
    if body is None or not body.storage_key:
        raise HTTPException(status_code=404, detail="This PDF is not synced to cloud storage.")
    try:
        download_url, expires_in = presign_get_pdf(body.storage_key)
    except R2StorageError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    return {
        "download_url": download_url,
        "expires_in": expires_in,
        "file_size_bytes": body.file_size_bytes,
    }


@router.get("/youtube/{video_id}")
async def get_youtube_content(
    video_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    item = await db.scalar(select(ContentItem).where(
        ContentItem.user_id == user.id,
        ContentItem.source_type == "youtube",
        ContentItem.source_id == video_id,
    ))
    if item is None:
        raise HTTPException(status_code=404, detail="Video is not in your library.")
    transcript, stored_segments = await transcript_for_content(db, item.id, user.id)
    source_hash = transcript_source_hash(stored_segments) if stored_segments else None
    preference = await db.get(UserPreference, user.id)
    output_language = preference.language if preference else None
    summary_type = preference.video_summary_type if preference else "detailed"
    summary_rows = list((await db.scalars(
        select(Summary).where(
            Summary.user_id == user.id,
            Summary.content_id == item.id,
            Summary.summary_type == summary_type,
            or_(Summary.source_hash == source_hash, Summary.source_hash.is_(None)),
        )
        .order_by(desc(Summary.created_at)).limit(50)
    )).all())
    latest_summary = preferred_summary(summary_rows, output_language, source_hash)
    notes = list((await db.scalars(
        select(Note).where(Note.user_id == user.id, Note.content_id == item.id).order_by(Note.created_at)
    )).all())
    conversations = list((await db.scalars(
        select(Conversation).where(Conversation.user_id == user.id, Conversation.content_id == item.id).order_by(desc(Conversation.updated_at))
    )).all())
    highlights = sorted(await _saved_highlights(db, user.id, item.id), key=_video_start)
    return {
        "id": str(item.id), "video_id": item.source_id, "url": item.source_url, "title": item.title,
        "author": item.author, "processing_status": item.processing_status,
        "transcript": {
            "language": transcript.language,
            "segments": [{"text": row.text, "start_seconds": row.start_seconds, "duration_seconds": row.duration_seconds} for row in stored_segments],
        } if transcript else None,
        "summary": {"id": str(latest_summary.id), "type": latest_summary.summary_type, "text": latest_summary.summary_text, "output_language": latest_summary.output_language} if latest_summary else None,
        "notes": [note_payload(note) for note in notes],
        "highlights": [highlight_payload(row) for row in highlights],
        "conversations": [{"id": str(row.id), "title": row.title, "updated_at": row.updated_at.isoformat()} for row in conversations],
    }
