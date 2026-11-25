import json

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import desc, func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.security import AuthenticatedUser, get_authenticated_db, get_current_user
from app.db.models import ContentItem, Conversation, Highlight, Note, Summary, UserPreference
from app.db.session import get_system_session
from app.routes.highlights import highlight_payload
from app.routes.notes import note_payload
from app.schemas.imports import ImportContentRequest
from app.schemas.library import WebPageCreate
from app.services.billing.quotas import quotas_for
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
from app.services.transcripts import read_cached_transcript, transcript_source_hash

router = APIRouter(prefix="/content", tags=["content"])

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
        "source_type": item.source_type,
        "source_id": item.source_id,
        "video_id": item.source_id if item.source_type == "youtube" else None,
        "page_id": item.source_id if item.source_type == "webpage" else None,
        "url": item.source_url,
        "title": item.title,
        "author": item.author,
        "processing_status": item.processing_status,
        "updated_at": item.updated_at.isoformat(),
    } for item in items]}


async def _webpage_payload(session: AsyncSession, user: AuthenticatedUser, content: ContentItem, page_id: str) -> dict[str, object]:
    body = await webpage_for_content(session, content.id, user.id)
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
        "notes": [note_payload(note) for note in notes],
        "highlights": [],
        "conversations": [{"id": str(row.id), "title": row.title, "updated_at": row.updated_at.isoformat()} for row in conversations],
    }
