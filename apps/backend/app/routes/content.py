import hashlib
import ipaddress
import json
import re
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import desc, func, or_, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.security import AuthenticatedUser, get_authenticated_db, get_current_user, get_optional_user
from app.db.models import ContentItem, Conversation, Highlight, Note, Summary, UserPreference, WebPageContent
from app.schemas.imports import ImportContentRequest
from app.schemas.library import HighlightCreate, NoteCreate, NoteDraftCreate, NoteUpdate, WebPageCreate, WebPageNoteDraftCreate
from app.services.billing.quotas import enforce_rows, quotas_for
from app.services.billing.metering import authorize_ai_call, requested_model_header
from app.services.content_store import save_transcript, transcript_for_content, upsert_youtube_content, youtube_video_id
from app.services.llm.base import LLMProviderError
from app.services.notes import draft_timestamped_note, draft_webpage_note
from app.services.transcripts import read_cached_transcript, transcript_source_hash
from app.db.session import get_system_session, get_user_session

router = APIRouter(prefix="/content", tags=["content"])

TRACKING_PARAMS = {"fbclid", "gclid", "dclid", "mc_cid", "mc_eid", "ref", "source"}


def canonical_webpage_url(raw_url: str) -> str:
    parsed = urlsplit(raw_url.strip())
    hostname = (parsed.hostname or "").lower().rstrip(".")
    if parsed.scheme not in {"http", "https"} or not hostname or parsed.username or parsed.password:
        raise HTTPException(status_code=422, detail="Only public HTTP and HTTPS webpages are supported.")
    if hostname == "localhost" or hostname.endswith((".localhost", ".local", ".internal")):
        raise HTTPException(status_code=422, detail="Private and browser-internal pages are not supported.")
    try:
        address = ipaddress.ip_address(hostname)
        if not address.is_global:
            raise HTTPException(status_code=422, detail="Private and browser-internal pages are not supported.")
    except ValueError:
        if "." not in hostname:
            raise HTTPException(status_code=422, detail="Provide a public webpage URL.")
    query = [(key, value) for key, value in parse_qsl(parsed.query, keep_blank_values=True)
             if not key.lower().startswith("utm_") and key.lower() not in TRACKING_PARAMS]
    path = re.sub(r"/{2,}", "/", parsed.path or "/")
    return urlunsplit((parsed.scheme.lower(), parsed.netloc.lower(), path, urlencode(query, doseq=True), ""))


def sha256_text(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


# The one free hand-off of a guest's video into a new account. A guest gets that video without
# signing in, so the first import into an account is free; every later one is charged like the
# work it stands for, or signing out, using the free guest path and importing would bypass the plan.
GUEST_IMPORT_KEY = "guest_import"


@router.post("/import", status_code=status.HTTP_200_OK)
async def import_guest_content(
    request: ImportContentRequest,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, str]:
    try:
        video_id = youtube_video_id(str(request.source_url))
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error

    # Prefer the copy this server fetched for the guest over the one the client sent back.
    cached = await read_cached_transcript(video_id, allow_stale=True)
    segments = list(cached["segments"]) if cached else [segment.model_dump() for segment in request.transcript]
    language = (cached or {}).get("language") or request.language
    # System session acting for the user: owner policies still scope the library writes, and
    # only the system may write the quota ledger.
    async with get_system_session(user.id) as session:
        # Same lock as a normal transcript load, so an import racing a load (or a second
        # import) of this video waits, sees what the first saved, and is not charged twice.
        await session.execute(text("select pg_advisory_xact_lock(hashtextextended(:key, 0))"), {"key": f"transcript:{user.id}:{video_id}"})
        existing_id = await session.scalar(select(ContentItem.id).where(
            ContentItem.user_id == user.id, ContentItem.source_type == "youtube", ContentItem.source_id == video_id,
        ))
        has_transcript = False
        current = None
        if existing_id is not None:
            transcript, stored = await transcript_for_content(session, existing_id, user.id)
            has_transcript = transcript is not None and bool(stored)
            current = await session.scalar(
                select(Summary).where(
                    Summary.user_id == user.id, Summary.content_id == existing_id, Summary.summary_type == "detailed",
                ).order_by(Summary.version.desc()).limit(1)
            )
        new_summary = bool(request.summary) and (current is None or current.summary_text != request.summary)
        if not has_transcript or new_summary:
            quotas = await quotas_for(session, user.id)
            if not await quotas.claim_once(GUEST_IMPORT_KEY):
                if not has_transcript:
                    await quotas.consume("transcripts")
                if new_summary:
                    await quotas.consume("basic_summaries")

        content_id = await upsert_youtube_content(
            session,
            user.id,
            video_id,
            title=request.title,
            author=request.author,
        )
        if not has_transcript:
            await save_transcript(
                session,
                user_id=user.id,
                content_id=content_id,
                language=language,
                provider="freetranscript",
                segments=segments,
            )
        if new_summary:
            # Safe without an explicit lock: the content upsert above holds this item's row
            # lock until commit, which also blocks a concurrent summary save on it.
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
                source_hash=transcript_source_hash(segments),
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
        "processing_status": item.processing_status,
        "updated_at": item.updated_at.isoformat(),
    } for item in items]}


async def _webpage_payload(session: AsyncSession, user: AuthenticatedUser, content: ContentItem, page_id: str) -> dict[str, object]:
    body = await session.scalar(select(WebPageContent).where(WebPageContent.content_id == content.id, WebPageContent.user_id == user.id))
    preference = await session.get(UserPreference, user.id)
    language = preference.language if preference else None
    summary_type = preference.webpage_summary_type if preference else "detailed"
    summary_rows = list((await session.scalars(select(Summary).where(
        Summary.user_id == user.id, Summary.content_id == content.id,
        Summary.summary_type == summary_type,
        Summary.output_language == language if language is not None else Summary.output_language.is_(None),
    ).order_by(Summary.created_at.desc()).limit(100))).all())
    notes = list((await session.scalars(select(Note).where(Note.user_id == user.id, Note.content_id == content.id).order_by(Note.created_at))).all())
    highlights = list((await session.scalars(select(Highlight).where(Highlight.user_id == user.id, Highlight.content_id == content.id).order_by(desc(Highlight.created_at)))).all())
    unique_highlights: list[Highlight] = []
    seen_highlights: set[str] = set()
    for highlight in highlights:
        identity = json.dumps([highlight.selected_text, highlight.anchor_data], sort_keys=True, ensure_ascii=False)
        if identity in seen_highlights:
            continue
        seen_highlights.add(identity)
        unique_highlights.append(highlight)
    highlights = list(reversed(unique_highlights))
    conversations = list((await session.scalars(select(Conversation).where(Conversation.user_id == user.id, Conversation.content_id == content.id).order_by(desc(Conversation.updated_at)))).all())
    text_hash = body.text_sha256 if body else ""
    page_summary = next((row for row in summary_rows if row.scope == "page" and row.source_hash == text_hash), None)
    if page_summary is None:
        page_summary = next((row for row in summary_rows if row.scope == "page"), None)
    selection_summaries = [row for row in summary_rows if row.scope == "selection"]
    return {
        "id": str(content.id), "content_id": str(content.id), "page_id": page_id, "url": content.source_url, "title": content.title,
        "extracted_text": body.extracted_text if body else "", "text_sha256": text_hash,
        "summary": {"id": str(page_summary.id), "type": page_summary.summary_type, "text": page_summary.summary_text, "output_language": page_summary.output_language} if page_summary else None,
        "selection_summaries": [{"id": str(row.id), "text": row.summary_text, "selected_text": row.selected_text, "created_at": row.created_at.isoformat()} for row in selection_summaries],
        "notes": [_note_payload(row) for row in notes],
        "highlights": [_highlight_payload(row) for row in highlights],
        "conversations": [{"id": str(row.id), "title": row.title, "updated_at": row.updated_at.isoformat()} for row in conversations],
    }


def _note_payload(note: Note) -> dict[str, object]:
    return {
        "id": str(note.id),
        "body": note.body,
        "start_seconds": note.start_seconds,
        "source_text": note.source_text,
        "instruction": note.instruction,
        "created_at": note.created_at.isoformat() if note.created_at else None,
    }


def _highlight_payload(row: Highlight) -> dict[str, object]:
    return {
        "id": str(row.id), "selected_text": row.selected_text, "color": row.color, "anchor_data": row.anchor_data,
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


@router.post("/webpage")
async def upsert_webpage(
    request: WebPageCreate,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, object]:
    """Stores the page text and returns the full saved page, so the client needs no second GET."""
    canonical_url = canonical_webpage_url(request.url)
    extracted_text = "\n".join(line.strip() for line in request.extracted_text.splitlines() if line.strip())[:160_000]
    if not extracted_text:
        raise HTTPException(status_code=422, detail="No readable text was found on this page.")
    source_id = sha256_text(canonical_url)
    text_hash = sha256_text(extracted_text)
    async with get_user_session(user.id) as session:
        values = {
            "user_id": user.id, "source_type": "webpage", "source_id": source_id,
            "source_url": canonical_url, "title": request.title.strip()[:500] or canonical_url,
            "author": None, "processing_status": "ready",
        }
        content_id = await session.scalar(insert(ContentItem).values(**values).on_conflict_do_update(
            index_elements=[ContentItem.user_id, ContentItem.source_type, ContentItem.source_id],
            set_={"source_url": canonical_url, "title": values["title"], "processing_status": "ready", "updated_at": func.now()},
        ).returning(ContentItem.id))
        assert content_id is not None
        await session.execute(insert(WebPageContent).values(
            content_id=content_id, user_id=user.id, extracted_text=extracted_text, text_sha256=text_hash,
        ).on_conflict_do_update(
            index_elements=[WebPageContent.content_id],
            set_={"extracted_text": extracted_text, "text_sha256": text_hash, "updated_at": func.now()},
        ))
        content = await session.get(ContentItem, content_id)
        assert content is not None
        return await _webpage_payload(session, user, content, source_id)


@router.get("/webpage/{page_id}")
async def get_webpage(
    page_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, object]:
    async with get_user_session(user.id) as session:
        content = await session.scalar(select(ContentItem).where(
            ContentItem.user_id == user.id, ContentItem.source_type == "webpage", ContentItem.source_id == page_id,
        ))
        if content is None:
            raise HTTPException(status_code=404, detail="Webpage is not in your library.")
        return await _webpage_payload(session, user, content, page_id)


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
    latest_summary = await db.scalar(
        select(Summary).where(
            Summary.user_id == user.id,
            Summary.content_id == item.id,
            Summary.summary_type == summary_type,
            Summary.output_language == output_language if output_language is not None else Summary.output_language.is_(None),
            or_(Summary.source_hash == source_hash, Summary.source_hash.is_(None)),
        )
        .order_by(desc(Summary.created_at)).limit(1)
    )
    notes = list((await db.scalars(
        select(Note).where(Note.user_id == user.id, Note.content_id == item.id).order_by(Note.created_at)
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
        "notes": [_note_payload(note) for note in notes],
        "highlights": [],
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
    await enforce_rows(db, user.id, "notes")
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
    await db.refresh(note)
    return _note_payload(note)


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
    return _note_payload(note)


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
        f"[{int(segment.start_seconds // 60):02d}:{int(segment.start_seconds % 60):02d}] {segment.text}"
        for segment in nearby
    )[:12_000]
    llm = await authorize_ai_call(user.id, "note_draft", requested_model=requested_model)
    try:
        body = await draft_timestamped_note(title, request.start_seconds, source_text, request.instruction, output_language, llm=llm)
    except (LLMProviderError, ValueError) as error:
        raise HTTPException(status_code=503, detail="AI note drafting is temporarily unavailable.") from error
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
            ContentItem.id == request.content_id, ContentItem.user_id == user.id, ContentItem.source_type == "webpage",
        ))
        if content is None:
            raise HTTPException(status_code=404, detail="Webpage is not in your library.")
        title = content.title
        page = await db.scalar(select(WebPageContent).where(WebPageContent.content_id == content.id, WebPageContent.user_id == user.id))
        if page is None:
            raise HTTPException(status_code=409, detail="Reload this webpage before drafting a note.")
        source_text = request.selected_text.strip() if request.selected_text else page.extracted_text[:12_000]
        preference = await db.get(UserPreference, user.id)
        language = preference.language if preference else None
    llm = await authorize_ai_call(user.id, "note_draft", requested_model=requested_model)
    try:
        body = await draft_webpage_note(title, source_text, request.instruction, language, llm=llm)
    except (LLMProviderError, ValueError) as error:
        raise HTTPException(status_code=503, detail="AI note drafting is temporarily unavailable.") from error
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


@router.post("/{content_id}/highlights", status_code=status.HTTP_201_CREATED)
async def create_highlight(
    content_id: UUID,
    request: HighlightCreate,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    content_item = await db.scalar(select(ContentItem).where(ContentItem.id == content_id, ContentItem.user_id == user.id))
    if content_item is None:
        raise HTTPException(status_code=404, detail="Content is not in your library.")
    if content_item.source_type != "webpage":
        raise HTTPException(status_code=400, detail="Highlights are only supported for web pages.")
    existing_rows = list((await db.scalars(select(Highlight).where(
        Highlight.user_id == user.id, Highlight.content_id == content_id,
        Highlight.selected_text == request.selected_text.strip(),
    ).order_by(desc(Highlight.created_at)))).all())
    existing = next((row for row in existing_rows if row.anchor_data == request.anchor_data), None)
    if existing is not None:
        existing.color = request.color
        await db.flush()
        return _highlight_payload(existing)
    await enforce_rows(db, user.id, "highlights")
    highlight = Highlight(user_id=user.id, content_id=content_id, **request.model_dump())
    db.add(highlight)
    await db.flush()
    await db.refresh(highlight)
    return _highlight_payload(highlight)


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
