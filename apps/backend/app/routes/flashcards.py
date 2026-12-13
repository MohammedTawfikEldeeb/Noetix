"""Flashcard sets made from a library item, edited by hand, and studied with spaced review.

A set is generated as a stream (`stage`, `meta`, one `card` event per card, then `set` with the
saved set). Each card keeps its own review state: rating it moves its due date, and the review
queue is every card that is due, across all sets or within one.
"""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.security import AuthenticatedUser, get_authenticated_db, get_current_user
from app.db.models import ContentItem, Flashcard, FlashcardDeck, UserPreference
from app.db.session import get_user_session
from app.routes.study_common import (
    charge_for_source,
    PINNED_MODELS,
    Holder,
    NothingUsable,
    load_source,
    owned_content,
    stream_items,
    stream_material,
    too_little,
)
from app.schemas.errors import error_payload
from app.schemas.flashcards import (
    DEFAULT_COUNT,
    MAX_CARDS_PER_DECK,
    MAX_FLASHCARD_DECKS_PER_ITEM,
    MIN_CARDS,
    CardCreate,
    CardUpdate,
    CreateFlashcardsRequest,
    FlashcardDeckUpdate,
    ReviewRequest,
)
from app.services import analytics
from app.services.billing.errors import BillingError
from app.services.billing.metering import ReleaseIfUnstarted, authorize_ai_call
from app.services.decks import SourceInfo, direction_for
from app.services.flashcards import flashcard_messages, max_tokens_for, normalize_card, normalize_meta, preview, review
from app.services.language import OUTPUT_LANGUAGES
from app.services.llm.base import LLMProviderError
from app.services.study_jobs import job_response, start_job
from app.utils.sse import sse_event

router = APIRouter(prefix="/flashcards", tags=["flashcards"])

REVIEW_BATCH = 50


def card_payload(card: Flashcard) -> dict[str, object]:
    return {
        "id": str(card.id),
        "deck_id": str(card.deck_id),
        "position": card.position,
        "front": card.front,
        "back": card.back,
        "src": card.src,
        "due_at": card.due_at.isoformat(),
        "interval_days": float(card.interval_days),
        "reps": card.reps,
        "lapses": card.lapses,
        "last_reviewed_at": card.last_reviewed_at.isoformat() if card.last_reviewed_at else None,
        # Seconds until the card comes back for each rating, for the review buttons.
        "next": preview(float(card.interval_days), float(card.ease)),
    }


def set_payload(deck: FlashcardDeck, content: ContentItem, counts: tuple[int, int, int] = (0, 0, 0)) -> dict[str, object]:
    total, due, new = counts
    return {
        "id": str(deck.id),
        "content_id": str(deck.content_id),
        "title": deck.title,
        "language": deck.language,
        "dir": deck.dir,
        "card_count": total,
        "due_count": due,
        "new_count": new,
        "source_type": content.source_type,
        "source_id": content.source_id,
        "source_url": content.source_url,
        "source_title": content.title,
        "created_at": deck.created_at.isoformat(),
        "updated_at": deck.updated_at.isoformat(),
    }


async def _counts(db: AsyncSession, user_id: UUID, deck_ids: list[UUID]) -> dict[UUID, tuple[int, int, int]]:
    """(cards, due now, never reviewed) per set."""
    if not deck_ids:
        return {}
    now = datetime.now(UTC)
    rows = (await db.execute(
        select(
            Flashcard.deck_id,
            func.count(Flashcard.id),
            func.sum(case((Flashcard.due_at <= now, 1), else_=0)),
            func.sum(case((Flashcard.reps == 0, 1), else_=0)),
        ).where(Flashcard.user_id == user_id, Flashcard.deck_id.in_(deck_ids)).group_by(Flashcard.deck_id)
    )).all()
    return {deck_id: (int(total), int(due or 0), int(new or 0)) for deck_id, total, due, new in rows}


@router.post("/stream")
async def create_flashcards_stream(request: CreateFlashcardsRequest, user: AuthenticatedUser = Depends(get_current_user)):
    async with get_user_session(user.id) as session:
        preference = await session.get(UserPreference, user.id)
        output_language = request.language if request.language in OUTPUT_LANGUAGES else (preference.language if preference else None)
        content = await owned_content(session, user.id, request.content_id, making="flashcards")
        source = await load_source(session, user.id, content, output_language=output_language, making="flashcards")
        existing = int(await session.scalar(
            select(func.count(FlashcardDeck.id)).where(FlashcardDeck.user_id == user.id, FlashcardDeck.content_id == content.id)
        ) or 0)
        if existing >= MAX_FLASHCARD_DECKS_PER_ITEM:
            raise HTTPException(status_code=409, detail=f"This already has {MAX_FLASHCARD_DECKS_PER_ITEM} flashcard sets. Delete one to make another.")

    count = request.count or DEFAULT_COUNT
    language = output_language or source.source_language or "en"
    direction = direction_for(language)
    llm = await authorize_ai_call(user.id, "flashcards", pinned_models=PINNED_MODELS)
    problem = too_little(source, "flashcards")
    if problem:
        await llm.release()
    else:
        await charge_for_source(llm, kind=source.kind, text=source.text, summary=source.summary)

    async def events():
        if problem:
            yield sse_event({"type": "error", **error_payload("FLASHCARDS_FAILED", problem, False)["error"]})
            return
        holder = Holder()
        try:
            async for event in stream_material(llm, source, holder, purpose="flashcards"):
                yield event
            prepared = holder.prepared
            info = SourceInfo(source.kind, prepared.duration, source.pages_count)
            messages = flashcard_messages(
                title=source.title, material=prepared.material, summary=prepared.summary, output_language=output_language,
                source_language=source.source_language, count=count, kind=source.kind, anchored=prepared.anchored,
                material_label=prepared.label, instructions=request.instructions,
            )
            yield sse_event({"type": "stage", "message": "Writing your cards…"})
            seen: set[str] = set()

            def normalize(raw, index):
                if index == 0:
                    seen.clear()  # a new model starts over
                card = normalize_card(raw, source=info)
                if card is None or card["front"].casefold() in seen:
                    return None
                seen.add(card["front"].casefold())
                return card

            async for event in stream_items(
                llm, holder, messages=messages, max_tokens=max_tokens_for(count), normalize=normalize,
                meta_type="set", item_event="card", min_items=min(MIN_CARDS, count), max_items=count + 4,
                meta_event=lambda raw: {**normalize_meta(raw, source.title), "language": language, "dir": direction, "count": count},
            ):
                yield event
            meta = normalize_meta(holder.meta, source.title)

            async with get_user_session(user.id) as session:
                content = await session.scalar(
                    select(ContentItem).where(ContentItem.id == source.content_id, ContentItem.user_id == user.id).with_for_update()
                )
                if content is None:
                    yield sse_event({"type": "error", **error_payload("CONTENT_REMOVED", "This was removed from your library before the flashcards were ready.")["error"]})
                    return
                deck = FlashcardDeck(user_id=user.id, content_id=source.content_id, title=meta["title"], language=language, dir=direction, model=llm.model_id)
                content.updated_at = datetime.now(UTC)
                session.add(deck)
                await session.flush()
                now = datetime.now(UTC)
                cards = [
                    Flashcard(user_id=user.id, deck_id=deck.id, position=index, front=card["front"], back=card["back"], src=card.get("src"), due_at=now)
                    for index, card in enumerate(holder.items)
                ]
                session.add_all(cards)
                await session.flush()
                await session.refresh(deck)
                for card in cards:
                    await session.refresh(card)
                payload = {
                    **set_payload(deck, content, (len(cards), len(cards), len(cards))),
                    "cards": [card_payload(card) for card in cards],
                }
            analytics.capture(user.id, "flashcards_created", {"source_type": source.kind, "cards": len(holder.items)})
            yield sse_event({"type": "set", **payload, **llm.usage_snapshot()})
        except NothingUsable:
            yield sse_event({"type": "error", **error_payload(
                "FLASHCARDS_FAILED", "Couldn't write good flashcards from this this time. You weren't charged; please try again.", True,
            )["error"], **llm.usage_snapshot()})
        except BillingError as error:
            yield sse_event({"type": "error", **error.payload()["error"]})
        except LLMProviderError:
            # Nothing was kept, even if a model had begun to write.
            await llm.refund_unusable()
            yield sse_event({"type": "error", **error_payload("FLASHCARDS_FAILED", "The flashcards assistant is temporarily unavailable.", True)["error"], **llm.usage_snapshot()})
        except ValueError as error:
            await llm.refund_unusable()
            yield sse_event({"type": "error", **error_payload("FLASHCARDS_FAILED", str(error), False)["error"], **llm.usage_snapshot()})
        finally:
            await asyncio.shield(llm.release())

    # Runs as its own job: leaving (a refresh, another tab) no longer stops it, and the client
    # can come back to it (routes/study_jobs). `unstarted` still releases a job that never began.
    unstarted = ReleaseIfUnstarted(llm)
    job = start_job(user_id=user.id, content_id=request.content_id, kind="flashcards", events=unstarted.wrap(events()), on_end=unstarted, total=count)
    return job_response(job)


@router.get("")
async def list_sets(
    content_id: UUID | None = Query(default=None),
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    """The flashcard sets of one library item, or with no filter all of the user's (the newest 100), newest first."""
    query = (
        select(FlashcardDeck, ContentItem)
        .join(ContentItem, (ContentItem.id == FlashcardDeck.content_id) & (ContentItem.user_id == FlashcardDeck.user_id))
        .where(FlashcardDeck.user_id == user.id)
    )
    if content_id is not None:
        query = query.where(FlashcardDeck.content_id == content_id)
    rows = (await db.execute(query.order_by(FlashcardDeck.updated_at.desc()).limit(100))).all()
    counts = await _counts(db, user.id, [deck.id for deck, _ in rows])
    return {"items": [set_payload(deck, content, counts.get(deck.id, (0, 0, 0))) for deck, content in rows]}


@router.get("/review")
async def review_queue(
    deck_id: UUID | None = Query(default=None),
    limit: int = Query(default=REVIEW_BATCH, ge=1, le=200),
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    """The cards due now, the longest overdue first (cards never seen come after those already
    learned, in set order), with how many are due in total."""
    now = datetime.now(UTC)
    filters = [Flashcard.user_id == user.id, Flashcard.due_at <= now]
    if deck_id is not None:
        filters.append(Flashcard.deck_id == deck_id)
    due_total = int(await db.scalar(select(func.count(Flashcard.id)).where(*filters)) or 0)
    cards = (await db.scalars(
        select(Flashcard).where(*filters)
        .order_by((Flashcard.reps == 0).asc(), Flashcard.due_at.asc(), Flashcard.position.asc())
        .limit(limit)
    )).all()
    return {"items": [card_payload(card) for card in cards], "due_count": due_total}


async def _owned_set(db: AsyncSession, user: AuthenticatedUser, deck_id: UUID) -> tuple[FlashcardDeck, ContentItem]:
    row = (await db.execute(
        select(FlashcardDeck, ContentItem)
        .join(ContentItem, (ContentItem.id == FlashcardDeck.content_id) & (ContentItem.user_id == FlashcardDeck.user_id))
        .where(FlashcardDeck.id == deck_id, FlashcardDeck.user_id == user.id)
    )).first()
    if row is None:
        raise HTTPException(status_code=404, detail="Flashcard set not found.")
    return row[0], row[1]


async def _full_set(db: AsyncSession, user: AuthenticatedUser, deck: FlashcardDeck, content: ContentItem) -> dict[str, object]:
    cards = (await db.scalars(
        select(Flashcard).where(Flashcard.user_id == user.id, Flashcard.deck_id == deck.id).order_by(Flashcard.position, Flashcard.created_at)
    )).all()
    counts = (await _counts(db, user.id, [deck.id])).get(deck.id, (0, 0, 0))
    return {**set_payload(deck, content, counts), "cards": [card_payload(card) for card in cards]}


@router.get("/{deck_id}")
async def get_set(
    deck_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    deck, content = await _owned_set(db, user, deck_id)
    return await _full_set(db, user, deck, content)


@router.patch("/{deck_id}")
async def rename_set(
    deck_id: UUID,
    request: FlashcardDeckUpdate,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    deck, content = await _owned_set(db, user, deck_id)
    deck.title = " ".join(request.title.split())[:300] or deck.title
    await db.flush()
    await db.refresh(deck)
    return await _full_set(db, user, deck, content)


@router.delete("/{deck_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_set(
    deck_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> None:
    deck, _ = await _owned_set(db, user, deck_id)
    await db.delete(deck)


async def _owned_card(db: AsyncSession, user: AuthenticatedUser, deck_id: UUID, card_id: UUID) -> Flashcard:
    card = await db.scalar(select(Flashcard).where(Flashcard.id == card_id, Flashcard.deck_id == deck_id, Flashcard.user_id == user.id))
    if card is None:
        raise HTTPException(status_code=404, detail="Card not found.")
    return card


@router.post("/{deck_id}/cards", status_code=status.HTTP_201_CREATED)
async def add_card(
    deck_id: UUID,
    request: CardCreate,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    deck, _ = await _owned_set(db, user, deck_id)
    count, last = (await db.execute(
        select(func.count(Flashcard.id), func.max(Flashcard.position)).where(Flashcard.user_id == user.id, Flashcard.deck_id == deck.id)
    )).one()
    if int(count or 0) >= MAX_CARDS_PER_DECK:
        raise HTTPException(status_code=409, detail=f"A set holds at most {MAX_CARDS_PER_DECK} cards.")
    card = Flashcard(user_id=user.id, deck_id=deck.id, position=(last if last is not None else -1) + 1,
                     front=request.front.strip(), back=request.back.strip(), due_at=datetime.now(UTC))
    db.add(card)
    deck.updated_at = datetime.now(UTC)
    await db.flush()
    await db.refresh(card)
    return card_payload(card)


@router.patch("/{deck_id}/cards/{card_id}")
async def update_card(
    deck_id: UUID,
    card_id: UUID,
    request: CardUpdate,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    card = await _owned_card(db, user, deck_id, card_id)
    if request.front is not None:
        card.front = request.front.strip() or card.front
    if request.back is not None:
        card.back = request.back.strip() or card.back
    await db.flush()
    await db.refresh(card)
    return card_payload(card)


@router.delete("/{deck_id}/cards/{card_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_card(
    deck_id: UUID,
    card_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> None:
    card = await _owned_card(db, user, deck_id, card_id)
    await db.delete(card)


@router.post("/{deck_id}/cards/{card_id}/review")
async def review_card(
    deck_id: UUID,
    card_id: UUID,
    request: ReviewRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    """Rates one card (again, hard, good, easy) and returns it with its next due date."""
    card = await _owned_card(db, user, deck_id, card_id)
    review(card, request.rating, datetime.now(UTC))
    await db.flush()
    await db.refresh(card)
    return card_payload(card)
