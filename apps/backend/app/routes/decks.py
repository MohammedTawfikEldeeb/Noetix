"""Slide decks: made from a library video in one click, then edited in the web Library.

A deck is generated as a stream (`stage`, `meta`, one `slide` event per slide, then `deck` with
the saved deck), so slides appear while the model is still writing the rest. Edits save the
whole deck against the revision they started from: a stale save gets 409 and the current deck.
"""

from __future__ import annotations

import asyncio
import logging
from contextlib import aclosing
from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import JSONResponse
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.security import AuthenticatedUser, get_authenticated_db, get_current_user
from app.db.models import ContentItem, SlideDeck, SlideDeckRevision, UserPreference
from app.db.session import get_user_session
from app.routes.study_common import NOUNS, PINNED_MODELS, charge_for_source, load_source
from app.schemas.decks import (
    LENGTH_SLIDES,
    MAX_DECKS_PER_ITEM,
    MAX_REWRITES_PER_DECK,
    MAX_SLIDES,
    CreateDeckRequest,
    DeckUpdate,
    RewriteSlideRequest,
)
from app.schemas.errors import error_payload
from app.services import analytics
from app.services.billing.errors import BillingError
from app.services.billing.metering import ReleaseIfUnstarted, authorize_ai_call
from app.services.content_store import youtube_video_id
from app.services.decks import (
    MAX_OUTPUT_TOKENS,
    MIN_SLIDES,
    SourceInfo,
    deck_messages,
    direction_for,
    json_lines,
    normalize_meta,
    normalize_slide,
    outline_of,
    plain_text,
    prepare_material,
    rewrite_messages,
    rewrite_slide,
)
from app.services.language import OUTPUT_LANGUAGES
from app.services.llm.base import LLMProviderError
from app.services.study_jobs import job_response, start_job
from app.utils.sse import sse_event

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/decks", tags=["decks"])

# Restore points: one at most every few minutes of editing, and on every theme change.
SNAPSHOT_EVERY = timedelta(minutes=2)
KEEP_REVISIONS = 20
# A transcript shorter than this has too little in it for a deck.
MIN_TRANSCRIPT_CHARS = 400


def deck_payload(deck: SlideDeck, content: ContentItem) -> dict[str, object]:
    """One deck as the clients read it: `deck` is the shared Deck shape of packages/slides."""
    return {
        "id": str(deck.id),
        "content_id": str(deck.content_id),
        "revision": deck.revision,
        "created_at": deck.created_at.isoformat(),
        "updated_at": deck.updated_at.isoformat(),
        "rewrites_left": max(0, MAX_REWRITES_PER_DECK - deck.rewrites_used),
        "source_type": content.source_type,
        "source_id": content.source_id,
        "source_url": content.source_url,
        "deck": {
            "v": deck.schema_version,
            "title": deck.title,
            "language": deck.language,
            "dir": deck.dir,
            "theme": deck.theme,
            "source": content.title,
            "labels": deck.labels,
            "slides": deck.slides,
        },
    }


def deck_summary(deck: SlideDeck, content: ContentItem) -> dict[str, object]:
    """A list entry: the deck with its cover slide only, enough to draw a thumbnail."""
    payload = deck_payload(deck, content)
    payload["slide_count"] = len(deck.slides)
    payload["deck"] = {**payload["deck"], "slides": deck.slides[:1]}  # type: ignore[dict-item]
    return payload


def _cover(title: str, channel: str | None, slide_id: str) -> dict:
    return {"id": slide_id, "layout": "cover", "kicker": plain_text(channel, 48), "title": title, "subtitle": ""}


def _unused_id(slides: list[dict]) -> str:
    taken = {slide["id"] for slide in slides}
    return next(f"s{n}" for n in range(len(slides) + 1, len(slides) + 100) if f"s{n}" not in taken)


async def _find_content(session: AsyncSession, user: AuthenticatedUser, request: CreateDeckRequest) -> ContentItem:
    if request.content_id is not None:
        content = await session.scalar(select(ContentItem).where(ContentItem.id == request.content_id, ContentItem.user_id == user.id))
    else:
        try:
            video_id = youtube_video_id(str(request.source_url))
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        content = await session.scalar(select(ContentItem).where(
            ContentItem.user_id == user.id, ContentItem.source_type == "youtube", ContentItem.source_id == video_id,
        ))
    if content is None:
        raise HTTPException(status_code=404, detail="Open this in your library before making slides.")
    return content


@router.post("/stream")
@router.post("/youtube/stream")
async def create_deck_stream(
    request: CreateDeckRequest,
    user: AuthenticatedUser = Depends(get_current_user),
):
    async with get_user_session(user.id) as session:
        preference = await session.get(UserPreference, user.id)
        # What the panel shows as the language wins; the saved preference is the fallback.
        output_language = request.language if request.language in OUTPUT_LANGUAGES else (preference.language if preference else None)
        content = await _find_content(session, user, request)
        source = await load_source(session, user.id, content, output_language=output_language, making="slides")
        kind, text, segments, source_language, pages_count = source.kind, source.text, source.segments, source.source_language, source.pages_count
        existing = int(await session.scalar(
            select(func.count(SlideDeck.id)).where(SlideDeck.user_id == user.id, SlideDeck.content_id == content.id)
        ) or 0)
        if existing >= MAX_DECKS_PER_ITEM:
            raise HTTPException(status_code=409, detail=f"This already has {MAX_DECKS_PER_ITEM} slide decks. Delete one to make another.")
        summary_text = source.summary
        theme = request.theme or (preference.slide_theme if preference else None) or "aurora"
        length = request.length or (preference.slide_length if preference else None) or "standard"
        # The style picked here is the one the next deck uses without asking.
        if preference is None:
            preference = UserPreference(user_id=user.id)
            session.add(preference)
        preference.slide_theme, preference.slide_length = theme, length
        content_id, title, channel = content.id, content.title, content.author

    language = output_language or source_language or "en"
    direction = direction_for(language)
    llm = await authorize_ai_call(user.id, "slide_deck", pinned_models=PINNED_MODELS)
    noun = NOUNS.get(kind, "source")
    problem = None
    if len(text) < MIN_TRANSCRIPT_CHARS and not summary_text:
        problem = f"This {noun} has too little text to make slides from."
        await llm.release()
    else:
        await charge_for_source(llm, kind=kind, text=text, summary=summary_text)

    async def events():
        if problem:
            yield sse_event({"type": "error", **error_payload("DECK_FAILED", problem, False)["error"]})
            return
        slides: list[dict] = []
        meta: dict | None = None
        try:
            yield sse_event({"type": "stage", "message": f"Reading the {noun}…"})
            # Reading a big source in parts reports its progress while it works.
            stages: asyncio.Queue[str] = asyncio.Queue()
            task = asyncio.create_task(prepare_material(
                llm, kind=kind, title=title, text=text, summary=summary_text, segments=segments or None, on_stage=stages.put_nowait,
            ))
            try:
                while not task.done():
                    try:
                        yield sse_event({"type": "stage", "message": await asyncio.wait_for(stages.get(), timeout=0.3)})
                    except TimeoutError:
                        continue
                while not stages.empty():
                    yield sse_event({"type": "stage", "message": stages.get_nowait()})
                prepared = task.result()
            finally:
                if not task.done():
                    task.cancel()
            info = SourceInfo(kind, prepared.duration, pages_count)
            messages = deck_messages(
                title=title, material=prepared.material, summary=prepared.summary, output_language=output_language,
                source_language=source_language, length=length, kind=kind, anchored=prepared.anchored,
                material_label=prepared.label, instructions=request.instructions,
            )
            while True:
                slides, meta = [], None
                failure: LLMProviderError | None = None
                model_text: list[str] = []  # the start of what the model wrote, for the log if no deck comes out of it

                async def watched(source):
                    async for piece in source:
                        if sum(map(len, model_text)) < 600:
                            model_text.append(piece)
                        yield piece

                yield sse_event({"type": "stage", "message": "Designing your slides…"})
                try:
                    stream = watched(llm.stream_chat(messages, temperature=0.6, max_tokens=MAX_OUTPUT_TOKENS[length]))
                    async with aclosing(json_lines(stream)) as lines:
                        async for raw in lines:
                            is_meta = isinstance(raw, dict) and raw.get("type") == "deck"
                            if meta is None:
                                meta = normalize_meta(raw if is_meta else {}, title)
                                yield sse_event({"type": "meta", **meta, "language": language, "dir": direction, "theme": theme, "source": title})
                            if is_meta or len(slides) >= MAX_SLIDES:
                                continue
                            slide = normalize_slide(raw, slide_id=_unused_id(slides), source=info)
                            if slide is None:
                                continue
                            slides.append(slide)
                            yield sse_event({"type": "slide", "index": len(slides) - 1, "slide": slide})
                except LLMProviderError as error:
                    failure = error
                    logger.warning("decks.provider_failed", extra={"model": llm.model_id, "status_code": error.status_code, "error": str(error)})
                if len(slides) >= MIN_SLIDES:
                    break
                logger.warning("decks.too_few_slides slides=%d model=%s start=%r", len(slides), llm.model_id, "".join(model_text)[:600])
                if not llm.switch_model():
                    if failure is not None:
                        raise failure
                    # The model wrote something, but not a deck: the user is not charged for it.
                    await llm.refund_unusable()
                    yield sse_event({"type": "error", **error_payload(
                        "DECK_FAILED", "Couldn't build a good deck from this this time. You weren't charged; please try again.", True,
                    )["error"], **llm.usage_snapshot()})
                    return
                # The next model starts over; the client clears what it had drawn.
                yield sse_event({"type": "reset"})
            meta = meta or normalize_meta({}, title)
            if slides[0]["layout"] != "cover":
                slides.insert(0, _cover(meta["title"], channel, _unused_id(slides)))
            if slides[0]["layout"] == "cover" and not slides[0].get("kicker") and channel:
                slides[0]["kicker"] = plain_text(channel, 48)

            async with get_user_session(user.id) as session:
                content = await session.scalar(
                    select(ContentItem).where(ContentItem.id == content_id, ContentItem.user_id == user.id).with_for_update()
                )
                if content is None:
                    yield sse_event({"type": "error", **error_payload("CONTENT_REMOVED", "This was removed from your library before the slides were ready.")["error"]})
                    return
                deck = SlideDeck(
                    user_id=user.id, content_id=content_id, title=meta["title"], language=language, dir=direction,
                    theme=theme, schema_version=1, slides=slides, labels=meta["labels"], revision=1,
                    model=llm.model_id, rewrites_used=0,
                )
                # New slides move the item to the top of the library, like any other new study work.
                content.updated_at = datetime.now(UTC)
                session.add(deck)
                await session.flush()
                session.add(SlideDeckRevision(
                    deck_id=deck.id, revision=1, user_id=user.id, title=deck.title, theme=theme, slides=slides, reason="generated",
                ))
                await session.flush()
                await session.refresh(deck)
                payload = deck_payload(deck, content)
            analytics.capture(user.id, "slide_deck_created", {"source_type": kind, "theme": theme, "length": length, "slides": len(slides)})
            yield sse_event({"type": "deck", **payload, **llm.usage_snapshot()})
        except BillingError as error:
            yield sse_event({"type": "error", **error.payload()["error"]})
        except LLMProviderError as error:
            logger.warning("decks.provider_failed", extra={"provider": error.provider, "status_code": error.status_code, "error": str(error)})
            # Nothing was kept, even if a model had begun to write.
            await llm.refund_unusable()
            yield sse_event({"type": "error", **error_payload("DECK_FAILED", "The slides assistant is temporarily unavailable.", True)["error"], **llm.usage_snapshot()})
        except ValueError as error:
            # Reading the source in parts may already have used the model: nothing usable came of it.
            await llm.refund_unusable()
            yield sse_event({"type": "error", **error_payload("DECK_FAILED", str(error), False)["error"], **llm.usage_snapshot()})
        finally:
            await asyncio.shield(llm.release())

    # Runs as its own job: leaving (a refresh, another tab) no longer stops it, and the client
    # can come back to it (routes/study_jobs). `unstarted` still releases a job that never began.
    unstarted = ReleaseIfUnstarted(llm)
    job = start_job(user_id=user.id, content_id=content_id, kind="deck", events=unstarted.wrap(events()), on_end=unstarted,
                    total=LENGTH_SLIDES.get(length, 10))
    return job_response(job)


@router.get("")
async def list_decks(
    content_id: UUID | None = Query(default=None),
    video_id: str | None = Query(default=None, max_length=32),
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    """The decks of one library item, or with neither filter all of the user's decks (the newest 100),
    newest edit first, each with its cover slide only."""
    if content_id is None and not video_id:
        rows = (await db.execute(
            select(SlideDeck, ContentItem)
            .join(ContentItem, (ContentItem.id == SlideDeck.content_id) & (ContentItem.user_id == SlideDeck.user_id))
            .where(SlideDeck.user_id == user.id)
            .order_by(SlideDeck.updated_at.desc()).limit(100)
        )).all()
        return {"items": [deck_summary(deck, content) for deck, content in rows]}
    filters = [ContentItem.user_id == user.id]
    filters.append(ContentItem.id == content_id if content_id is not None
                   else (ContentItem.source_type == "youtube") & (ContentItem.source_id == video_id))
    content = await db.scalar(select(ContentItem).where(*filters))
    if content is None:
        return {"items": []}
    decks = (await db.scalars(
        select(SlideDeck).where(SlideDeck.user_id == user.id, SlideDeck.content_id == content.id).order_by(SlideDeck.updated_at.desc())
    )).all()
    return {"items": [deck_summary(deck, content) for deck in decks]}


async def _owned_deck(db: AsyncSession, user: AuthenticatedUser, deck_id: UUID, *, lock: bool = False) -> tuple[SlideDeck, ContentItem]:
    query = (
        select(SlideDeck, ContentItem)
        .join(ContentItem, (ContentItem.id == SlideDeck.content_id) & (ContentItem.user_id == SlideDeck.user_id))
        .where(SlideDeck.id == deck_id, SlideDeck.user_id == user.id)
    )
    row = (await db.execute(query.with_for_update(of=SlideDeck) if lock else query)).first()
    if row is None:
        raise HTTPException(status_code=404, detail="Slide deck not found.")
    return row[0], row[1]


@router.get("/{deck_id}")
async def get_deck(
    deck_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    deck, content = await _owned_deck(db, user, deck_id)
    return deck_payload(deck, content)


@router.patch("/{deck_id}", response_model=None)
async def update_deck(
    deck_id: UUID,
    request: DeckUpdate,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object] | JSONResponse:
    """Saves the editor's deck. A save made from an older revision than the stored one is
    refused with 409 and the stored deck, so two tabs never overwrite each other silently."""
    deck, content = await _owned_deck(db, user, deck_id, lock=True)
    if deck.revision != request.base_revision:
        body = error_payload("DECK_CONFLICT", "This deck was changed somewhere else. The latest version is loaded.", False)
        return JSONResponse(status_code=409, content={**body, "deck": deck_payload(deck, content)})

    theme_changed = request.theme is not None and request.theme != deck.theme
    if request.title is not None:
        deck.title = " ".join(request.title.split())[:300] or deck.title
    if request.theme is not None:
        deck.theme = request.theme
    if request.slides is not None:
        deck.slides = [slide.model_dump(exclude_none=True) for slide in request.slides]
    if request.labels is not None:
        deck.labels = request.labels.model_dump(exclude_none=True)
    deck.revision += 1

    last_snapshot = await db.scalar(select(func.max(SlideDeckRevision.created_at)).where(SlideDeckRevision.deck_id == deck.id))
    if theme_changed or last_snapshot is None or datetime.now(UTC) - last_snapshot >= SNAPSHOT_EVERY:
        db.add(SlideDeckRevision(
            deck_id=deck.id, revision=deck.revision, user_id=user.id, title=deck.title, theme=deck.theme, slides=deck.slides, reason="edit",
        ))
        await db.flush()
        keep = select(SlideDeckRevision.revision).where(SlideDeckRevision.deck_id == deck.id).order_by(SlideDeckRevision.revision.desc()).limit(KEEP_REVISIONS)
        await db.execute(delete(SlideDeckRevision).where(SlideDeckRevision.deck_id == deck.id, SlideDeckRevision.revision.not_in(keep)))
    await db.flush()
    await db.refresh(deck)
    return deck_payload(deck, content)


@router.delete("/{deck_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_deck(
    deck_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> None:
    deck, _ = await _owned_deck(db, user, deck_id)
    await db.delete(deck)


@router.post("/{deck_id}/slides/{slide_id}/rewrite")
async def rewrite_deck_slide(
    deck_id: UUID,
    slide_id: str,
    request: RewriteSlideRequest,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, object]:
    """One slide rewritten by the model. It is returned, not saved: the editor applies it as an
    ordinary (undoable) edit. Runs the plan's default model and spends no plan quota; each deck
    has a fixed number of rewrites instead."""
    async with get_user_session(user.id) as session:
        deck, content = await _owned_deck(session, user, deck_id)
        source_kind = content.source_type
        stored = next((slide for slide in deck.slides if slide.get("id") == slide_id), None)
        # The editor sends the slide as it is on screen, which may be ahead of the last save.
        slide = request.slide.model_dump(exclude_none=True) if request.slide is not None and request.slide.id == slide_id else stored
        if slide is None:
            raise HTTPException(status_code=404, detail="Slide not found.")
        reserved = await session.scalar(
            update(SlideDeck)
            .where(SlideDeck.id == deck.id, SlideDeck.user_id == user.id, SlideDeck.rewrites_used < MAX_REWRITES_PER_DECK)
            .values(rewrites_used=SlideDeck.rewrites_used + 1, updated_at=SlideDeck.updated_at)
            .returning(SlideDeck.rewrites_used)
        )
        if reserved is None:
            raise HTTPException(status_code=429, detail=f"This deck has used all {MAX_REWRITES_PER_DECK} AI rewrites.")
        deck_title, language, outline = deck.title, deck.language, outline_of(deck.slides)

    async def give_back() -> None:
        async with get_user_session(user.id) as session:
            await session.execute(
                update(SlideDeck).where(SlideDeck.id == deck_id, SlideDeck.user_id == user.id, SlideDeck.rewrites_used > 0)
                .values(rewrites_used=SlideDeck.rewrites_used - 1, updated_at=SlideDeck.updated_at)
            )

    rewritten = None
    try:
        llm = await authorize_ai_call(user.id, "slide_rewrite", pinned_models=PINNED_MODELS)
        try:
            messages = rewrite_messages(
                deck_title=deck_title, outline=outline, slide=slide, instruction=request.instruction, language=language,
            )
            while True:
                try:
                    raw = await rewrite_slide(llm, messages)
                    rewritten = normalize_slide(raw, slide_id=slide_id, source=SourceInfo(source_kind))
                except LLMProviderError:
                    # The next model gets a turn; with none left the error is the answer.
                    if not llm.switch_model():
                        raise
                    continue
                if rewritten is not None or not llm.switch_model():
                    break
        finally:
            await asyncio.shield(llm.release())
        # A rewrite keeps where the slide came from (the model is not asked to repeat it).
        if rewritten is not None and slide.get("src") and "src" not in rewritten:
            rewritten["src"] = slide["src"]
    except LLMProviderError as error:
        logger.warning("decks.rewrite_provider_failed", extra={"provider": error.provider, "status_code": error.status_code})
        await asyncio.shield(give_back())
        raise HTTPException(status_code=503, detail="The slides assistant is temporarily unavailable.") from error
    except BaseException:
        await asyncio.shield(give_back())
        raise
    if rewritten is None:
        await asyncio.shield(give_back())
        raise HTTPException(status_code=502, detail="The rewrite didn't come out right. Please try again.")
    return {"slide": rewritten, "rewrites_left": max(0, MAX_REWRITES_PER_DECK - reserved)}
