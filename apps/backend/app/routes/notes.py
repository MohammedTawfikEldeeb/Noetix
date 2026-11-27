from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.security import AuthenticatedUser, get_authenticated_db, get_current_user
from app.db.models import ContentItem, Note, Summary, UserPreference
from app.db.session import get_user_session
from app.schemas.library import NoteCreate, NoteDraftCreate, NoteUpdate, WebPageNoteDraftCreate
from app.services.billing.metering import authorize_ai_call, requested_model_header
from app.services.billing.quotas import enforce_rows
from app.services.content_store import transcript_for_content, webpage_for_content
from app.services.pdf_documents import pdf_for_content, plain_text
from app.services.llm.base import LLMProviderError
from app.services.notes import draft_timestamped_note, draft_webpage_note
from app.utils.timestamps import format_timestamp

router = APIRouter(prefix="/content", tags=["notes"])


def note_payload(note: Note) -> dict[str, object]:
    """Serialize a Note ORM row to the extension/API response shape."""
    return {
        "id": str(note.id),
        "body": note.body,
        "start_seconds": note.start_seconds,
        "source_text": note.source_text,
        "instruction": note.instruction,
        "created_at": note.created_at.isoformat() if note.created_at else None,
    }


@router.post("/{content_id}/notes", status_code=status.HTTP_201_CREATED)
async def create_note(
    content_id: UUID,
    request: NoteCreate,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    if await db.scalar(select(ContentItem.id).where(ContentItem.id == content_id, ContentItem.user_id == user.id)) is None:
        raise HTTPException(status_code=404, detail="Video is not in your library.")
    await enforce_rows(db, user.id, "notes")
    note = Note(
        user_id=user.id,
        content_id=content_id,
        body=request.body,
        start_seconds=request.start_seconds,
        source_text=(request.source_text.strip() or None) if request.source_text else None,
        instruction=(request.instruction.strip() or None) if request.instruction else None,
    )
    db.add(note)
    await db.flush()
    await db.refresh(note)
    return note_payload(note)


@router.patch("/notes/{note_id}")
async def update_note(
    note_id: UUID,
    request: NoteUpdate,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    note = await db.scalar(select(Note).where(Note.id == note_id, Note.user_id == user.id))
    if note is None:
        raise HTTPException(status_code=404, detail="Note not found.")
    note.body = request.body
    await db.flush()
    return note_payload(note)


@router.post("/{content_id}/notes/draft")
async def draft_note(
    content_id: UUID,
    request: NoteDraftCreate,
    user: AuthenticatedUser = Depends(get_current_user),
    requested_model: str | None = Depends(requested_model_header),
) -> dict[str, object]:
    # Read everything in one short transaction and release the connection before the LLM call:
    # holding it for the whole generation would starve the pool under concurrent drafts.
    async with get_user_session(user.id) as db:
        content = await db.scalar(select(ContentItem).where(
            ContentItem.id == content_id,
            ContentItem.user_id == user.id,
        ))
        if content is None:
            raise HTTPException(status_code=404, detail="Video is not in your library.")
        title = content.title
        transcript, segments = await transcript_for_content(db, content_id, user.id)
        if transcript is None or not segments:
            raise HTTPException(status_code=409, detail="Load this video's transcript before drafting a note.")
        preference = await db.get(UserPreference, user.id)
        output_language = preference.language if preference else None

    nearest_index = min(range(len(segments)), key=lambda index: abs(segments[index].start_seconds - request.start_seconds))
    nearby = [
        segment for segment in segments
        if request.start_seconds - 45 <= segment.start_seconds <= request.start_seconds + 75
    ]
    if not nearby:
        nearby = segments[max(0, nearest_index - 2):min(len(segments), nearest_index + 3)]
    source_text = "\n".join(
        f"[{format_timestamp(segment.start_seconds)}] {segment.text}"
        for segment in nearby
    )[:12_000]
    llm = await authorize_ai_call(user.id, "note_draft", requested_model=requested_model)
    try:
        body = await draft_timestamped_note(title, request.start_seconds, source_text, request.instruction, output_language, llm=llm)
    except (LLMProviderError, ValueError) as error:
        release = getattr(llm, "release", None)
        if release is not None:
            await release()
        raise HTTPException(status_code=503, detail="AI note drafting is temporarily unavailable.") from error
    except BaseException:
        release = getattr(llm, "release", None)
        if release is not None:
            await release()
        raise
    return {"body": body, "source_text": source_text, **llm.usage_snapshot()}


@router.post("/webpage-note-draft")
async def draft_webpage_note_route(
    request: WebPageNoteDraftCreate,
    user: AuthenticatedUser = Depends(get_current_user),
    requested_model: str | None = Depends(requested_model_header),
) -> dict[str, object]:
    # Short read transaction, released before the LLM call (see draft_note).
    async with get_user_session(user.id) as db:
        content = await db.scalar(select(ContentItem).where(
            ContentItem.id == request.content_id, ContentItem.user_id == user.id, ContentItem.source_type.in_(("webpage", "pdf")),
        ))
        if content is None:
            raise HTTPException(status_code=404, detail="This page is not in your library.")
        title = content.title
        page = await (pdf_for_content if content.source_type == "pdf" else webpage_for_content)(db, content.id, user.id)
        if page is None:
            raise HTTPException(status_code=409, detail="Reload this page before drafting a note.")
        selected_text = request.selected_text.strip() if request.selected_text else ""
        source_text = selected_text or plain_text(page.extracted_text)[:12_000]
        if not selected_text and content.source_type == "pdf":
            # The first 12k characters of a book are its front matter; its saved summary covers it all.
            overview = await db.scalar(select(Summary.summary_text).where(
                Summary.user_id == user.id, Summary.content_id == content.id, Summary.scope == "page",
                Summary.source_hash == page.text_sha256,
            ).order_by(Summary.created_at.desc()).limit(1))
            source_text = overview[:12_000] if overview else source_text
        preference = await db.get(UserPreference, user.id)
        language = preference.language if preference else None
    llm = await authorize_ai_call(user.id, "note_draft", requested_model=requested_model)
    try:
        body = await draft_webpage_note(title, source_text, request.instruction, language, llm=llm)
    except (LLMProviderError, ValueError) as error:
        release = getattr(llm, "release", None)
        if release is not None:
            await release()
        raise HTTPException(status_code=503, detail="AI note drafting is temporarily unavailable.") from error
    except BaseException:
        release = getattr(llm, "release", None)
        if release is not None:
            await release()
        raise
    return {"body": body, "source_text": source_text, **llm.usage_snapshot()}


@router.delete("/notes/{note_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_note(
    note_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> None:
    note = await db.scalar(select(Note).where(Note.id == note_id, Note.user_id == user.id))
    if note is None:
        raise HTTPException(status_code=404, detail="Note not found.")
    await db.delete(note)
