import asyncio
import json
import re
from urllib.parse import urlsplit

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import JSONResponse, StreamingResponse
from sqlalchemy import desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.security import AuthenticatedUser, get_authenticated_db, get_current_user, get_optional_user
from app.db.models import ContentItem, Conversation, Highlight, Note, Summary, UserPreference
from app.schemas.imports import ImportContentRequest
from app.schemas.library import HighlightCreate, NoteCreate, NoteDraftCreate, NoteUpdate
from app.schemas.content import ProcessContentRequest
from app.schemas.errors import error_payload
from app.services.content_store import save_transcript, transcript_for_content, upsert_youtube_content, youtube_video_id
from app.services.llm.base import LLMProviderError
from app.services.notes import draft_timestamped_note
from app.db.session import get_user_session
from app.utils.errors import ContentError
from app.utils.sse import sse_event

router = APIRouter(prefix="/content", tags=["content"])


async def process_payload(request: ProcessContentRequest, emit=None) -> dict[str, object]:
    url = str(request.url)
    if emit:
        await emit("detecting_source", "Checking the source URL")
    hostname = (urlsplit(url).hostname or "").lower().rstrip(".")
    if hostname != "youtu.be" and hostname != "youtube.com" and not hostname.endswith(".youtube.com"):
        raise ContentError("INVALID_YOUTUBE_URL", "Provide a YouTube video URL.")
    match = re.search(r"(?:v=|youtu\.be/|shorts/|embed/)([A-Za-z0-9_-]{11})", url)
    if not match:
        raise ContentError("INVALID_YOUTUBE_URL", "Provide a YouTube video URL.")
    transcript = request.transcript or []
    content = "\n".join(str(segment.get("text", "")).strip() for segment in transcript if segment.get("text"))
    if emit:
        await emit("retrieving_captions", "Using available transcript text")
    return {"source": {"source_type": "youtube", "url": url, "title": request.title, "author": request.author, "duration_seconds": None}, "content": content, "transcript_status": "available" if transcript else "unavailable", "transcript": transcript, "warnings": [] if transcript else ["Transcript text was not supplied."]}


@router.post("/process")
async def process_content(request: ProcessContentRequest, _user: AuthenticatedUser | None = Depends(get_optional_user)):
    try:
        return await process_payload(request)
    except ContentError as error:
        return JSONResponse(status_code=error.status_code, content=error_payload(error.code, error.message, error.retryable))


@router.post("/process/stream")
async def process_content_stream(request: ProcessContentRequest, http_request: Request, _user: AuthenticatedUser | None = Depends(get_optional_user)):
    async def events():
        queue: list[str] = []

        async def stage(stage_name: str, message: str):
            queue.append(sse_event({"type": "stage", "stage": stage_name, "message": message}))

        try:
            task = asyncio.create_task(process_payload(request, stage))
            while not task.done():
                while queue:
                    yield queue.pop(0)
                if await http_request.is_disconnected():
                    task.cancel()
                    return
                await asyncio.sleep(0.05)
            while queue:
                yield queue.pop(0)
            yield sse_event({"type": "result", "data": await task})
        except ContentError as error:
            yield sse_event({"type": "error", **error_payload(error.code, error.message, error.retryable)["error"]})
        except Exception:
            yield sse_event({"type": "error", **error_payload("INTERNAL_ERROR", "Processing failed unexpectedly.")["error"]})

    return StreamingResponse(events(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.post("/import", status_code=status.HTTP_200_OK)
async def import_guest_content(
    request: ImportContentRequest,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, str]:
    try:
        video_id = youtube_video_id(str(request.source_url))
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error

    async with get_user_session(user.id) as session:
        content_id = await upsert_youtube_content(
            session,
            user.id,
            video_id,
            title=request.title,
            author=request.author,
        )
        await save_transcript(
            session,
            user_id=user.id,
            content_id=content_id,
            language=request.language,
            provider="freetranscript",
            segments=[segment.model_dump() for segment in request.transcript],
        )
        if request.summary:
            current = await session.scalar(
                select(Summary).where(
                    Summary.user_id == user.id,
                    Summary.content_id == content_id,
                    Summary.summary_type == "detailed",
                ).order_by(Summary.version.desc()).limit(1)
            )
            if current is None or current.summary_text != request.summary:
                version = (await session.scalar(
                    select(func.coalesce(func.max(Summary.version), 0)).where(
                        Summary.user_id == user.id,
                        Summary.content_id == content_id,
                        Summary.summary_type == "detailed",
                    )
                )) + 1
                session.add(Summary(
                    user_id=user.id,
                    content_id=content_id,
                    summary_type="detailed",
                    version=version,
                    summary_text=request.summary,
                ))
    return {"content_id": str(content_id)}


@router.get("/library")
async def list_library(
    limit: int = 50,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    items = list((await db.scalars(
        select(ContentItem).where(ContentItem.user_id == user.id)
        .order_by(desc(ContentItem.updated_at)).limit(min(max(limit, 1), 100))
    )).all())
    return {"items": [{
        "id": str(item.id),
        "video_id": item.source_id,
        "url": item.source_url,
        "title": item.title,
        "author": item.author,
        "duration_seconds": item.duration_seconds,
        "processing_status": item.processing_status,
        "updated_at": item.updated_at.isoformat(),
    } for item in items]}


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
    from app.services.content_store import transcript_for_content
    transcript, stored_segments = await transcript_for_content(db, item.id, user.id)
    preference = await db.get(UserPreference, user.id)
    output_language = preference.language if preference else None
    latest_summary = await db.scalar(
        select(Summary).where(
            Summary.user_id == user.id,
            Summary.content_id == item.id,
            Summary.output_language == output_language if output_language is not None else Summary.output_language.is_(None),
        )
        .order_by(desc(Summary.created_at)).limit(1)
    )
    notes = list((await db.scalars(
        select(Note).where(Note.user_id == user.id, Note.content_id == item.id).order_by(Note.created_at)
    )).all())
    highlights = list((await db.scalars(
        select(Highlight).where(Highlight.user_id == user.id, Highlight.content_id == item.id).order_by(Highlight.created_at)
    )).all())
    conversations = list((await db.scalars(
        select(Conversation).where(Conversation.user_id == user.id, Conversation.content_id == item.id).order_by(desc(Conversation.updated_at))
    )).all())
    return {
        "id": str(item.id), "video_id": item.source_id, "url": item.source_url, "title": item.title,
        "author": item.author, "processing_status": item.processing_status,
        "transcript": {
            "language": transcript.language,
            "segments": [{"text": row.text, "start_seconds": row.start_seconds, "duration_seconds": row.duration_seconds} for row in stored_segments],
        } if transcript else None,
        "summary": {"id": str(latest_summary.id), "type": latest_summary.summary_type, "text": latest_summary.summary_text, "output_language": latest_summary.output_language} if latest_summary else None,
        "notes": [{
            "id": str(note.id),
            "body": note.body,
            "start_seconds": note.start_seconds,
            "source_text": note.source_text,
            "instruction": note.instruction,
            "created_at": note.created_at.isoformat(),
        } for note in notes],
        "highlights": [{"id": str(row.id), "selected_text": row.selected_text, "note": row.note, "start_seconds": row.start_seconds, "end_seconds": row.end_seconds} for row in highlights],
        "conversations": [{"id": str(row.id), "title": row.title, "updated_at": row.updated_at.isoformat()} for row in conversations],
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
    note = Note(
        user_id=user.id,
        content_id=content_id,
        body=request.body.strip(),
        start_seconds=request.start_seconds,
        source_text=request.source_text.strip() if request.source_text else None,
        instruction=request.instruction.strip() if request.instruction else None,
    )
    db.add(note)
    await db.flush()
    return {
        "id": str(note.id),
        "body": note.body,
        "start_seconds": note.start_seconds,
        "source_text": note.source_text,
        "instruction": note.instruction,
    }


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
    note.body = request.body.strip()
    await db.flush()
    return {
        "id": str(note.id),
        "body": note.body,
        "start_seconds": note.start_seconds,
        "source_text": note.source_text,
        "instruction": note.instruction,
        "created_at": note.created_at.isoformat(),
    }


@router.post("/{content_id}/notes/draft")
async def draft_note(
    content_id: UUID,
    request: NoteDraftCreate,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    content = await db.scalar(select(ContentItem).where(
        ContentItem.id == content_id,
        ContentItem.user_id == user.id,
    ))
    if content is None:
        raise HTTPException(status_code=404, detail="Video is not in your library.")
    transcript, segments = await transcript_for_content(db, content_id, user.id)
    if transcript is None or not segments:
        raise HTTPException(status_code=409, detail="Load this video's transcript before drafting a note.")

    nearest_index = min(range(len(segments)), key=lambda index: abs(segments[index].start_seconds - request.start_seconds))
    nearby = [
        segment for segment in segments
        if request.start_seconds - 45 <= segment.start_seconds <= request.start_seconds + 75
    ]
    if not nearby:
        nearby = segments[max(0, nearest_index - 2):min(len(segments), nearest_index + 3)]
    source_text = "\n".join(
        f"[{int(segment.start_seconds // 60):02d}:{int(segment.start_seconds % 60):02d}] {segment.text}"
        for segment in nearby
    )[:12_000]
    preference = await db.get(UserPreference, user.id)
    output_language = preference.language if preference else None
    try:
        body = await draft_timestamped_note(content.title, request.start_seconds, source_text, request.instruction, output_language)
    except (LLMProviderError, ValueError) as error:
        raise HTTPException(status_code=503, detail="AI note drafting is temporarily unavailable.") from error
    return {"body": body, "source_text": source_text}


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


@router.post("/{content_id}/highlights", status_code=status.HTTP_201_CREATED)
async def create_highlight(
    content_id: UUID,
    request: HighlightCreate,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, str]:
    if await db.scalar(select(ContentItem.id).where(ContentItem.id == content_id, ContentItem.user_id == user.id)) is None:
        raise HTTPException(status_code=404, detail="Video is not in your library.")
    if request.end_seconds is not None and request.start_seconds is None:
        raise HTTPException(status_code=422, detail="A highlight end timestamp requires a start timestamp.")
    if request.end_seconds is not None and request.start_seconds is not None and request.end_seconds < request.start_seconds:
        raise HTTPException(status_code=422, detail="The highlight end timestamp must follow its start timestamp.")
    highlight = Highlight(user_id=user.id, content_id=content_id, **request.model_dump())
    db.add(highlight)
    await db.flush()
    return {"id": str(highlight.id)}


@router.delete("/highlights/{highlight_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_highlight(
    highlight_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> None:
    highlight = await db.scalar(select(Highlight).where(Highlight.id == highlight_id, Highlight.user_id == user.id))
    if highlight is None:
        raise HTTPException(status_code=404, detail="Highlight not found.")
    await db.delete(highlight)
