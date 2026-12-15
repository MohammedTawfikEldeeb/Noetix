"""AI Whiteboard Tutor: streams live whiteboard steps from a saved YouTube video, PDF, or webpage."""

from __future__ import annotations

import asyncio
import hashlib
import logging
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from fastapi.responses import Response, StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.background import BackgroundTask

from app.auth.rate_limit import give_back_board_voice, limit_board_voice, start_drawing, stop_drawing
from app.auth.security import AuthenticatedUser, get_authenticated_db, get_current_user
from app.db.models import ContentItem, UserPreference, Whiteboard
from app.db.session import get_user_session
from app.routes.study_common import (
    Holder,
    NothingUsable,
    charge_for_source,
    latest_summary,
    load_source,
    owned_content,
    stream_items,
    stream_material,
    too_little,
)
from app.schemas.errors import error_payload
from app.schemas.whiteboard import (
    MAX_STEPS,
    MIN_STEPS,
    CreateWhiteboardRequest,
    WhiteboardTTSRequest,
)
from app.services import analytics
from app.services.board_voice import LESSON_CHARS, VoiceBudget, is_voice_key
from app.services.billing.errors import BillingError
from app.services.billing.metering import ReleaseIfUnstarted, authorize_ai_call
from app.services.billing.quotas import quotas_for
from app.services.decks import SourceInfo, direction_for
from app.services.language import OUTPUT_LANGUAGES
from app.services.language_detect import detect_language
from app.services.llm.base import LLMProviderError
from app.services.r2_storage import is_r2_configured
from app.services.study_jobs import job_response, running_jobs, start_job
from app.services.tts import TTSNotConfiguredError, TTSProviderError, TTSRequest, synthesize_speech
from app.services.tts.pronunciation import recording_name
from app.services.tts.catalog import ANY_LANGUAGE_BACKUP, available_voices, voice_by_id, voice_for
from app.services.whiteboard import (
    MAX_TOKENS,
    REASONING_EFFORT,
    TEMPERATURE,
    WHITEBOARD_MODELS,
    lesson_language,
    normalize_meta,
    normalize_step,
    whiteboard_messages,
)
from app.services.whiteboards import (
    LessonSaver,
    delete_voices,
    keeps_lessons,
    lesson_payload,
    lesson_summary,
    load_voice,
    plan_keeps_lessons,
    store_voice,
    voice_prefix,
)
from app.utils.sse import sse_event

router = APIRouter(prefix="/whiteboard", tags=["whiteboard"])
logger = logging.getLogger("noetix.whiteboard")

VOICE_CACHE = "private, max-age=3600"
# How many kept lessons the page lists.
MAX_LISTED = 60


@router.get("/voices")
async def list_voices(_user: AuthenticatedUser = Depends(get_current_user)) -> dict[str, object]:
    """Who can teach; the first voice of a language is its default."""
    return {"voices": [
        {"id": v.id, "language": v.language, "name": v.name, "gender": v.gender, "tone": v.tone} for v in available_voices()
    ]}


@router.post("/tts")
async def synthesize_whiteboard_tts(
    request: WhiteboardTTSRequest,
    user: AuthenticatedUser = Depends(get_current_user),
) -> Response:
    if not is_voice_key(user.id, request.text, request.key, request.voice):
        raise HTTPException(status_code=403, detail="Only the tutor's own words can be read aloud.")
    storage_key = await _voice_storage_key(user.id, request.board_id, recording_name(request.key, request.text.strip()))
    if storage_key:
        stored = await load_voice(storage_key)
        if stored:
            return Response(
                content=stored[0], media_type=stored[1],
                headers={"Cache-Control": VOICE_CACHE, "X-Noetix-TTS-Provider": "saved"},
            )
    await limit_board_voice(request.key)
    voice = voice_by_id(request.voice)
    try:
        result = await synthesize_speech(
            TTSRequest(
                text=request.text.strip(),
                language=voice.language if voice else request.language or "en",
                voice=voice.provider_voice if voice else None,
                provider=voice.provider if voice else None,
                backup=voice.backup if voice else ANY_LANGUAGE_BACKUP,
                rate=request.rate,
                style=request.style,
            )
        )
    except TTSNotConfiguredError as error:
        await give_back_board_voice(request.key)
        raise HTTPException(status_code=503, detail="Voice narration provider is not configured.") from error
    except TTSProviderError as error:
        await give_back_board_voice(request.key)
        logger.warning(
            "whiteboard.tts_failed",
            extra={"provider": error.provider, "status_code": error.status_code, "error": str(error)},
        )
        raise HTTPException(status_code=502, detail="Voice synthesis is temporarily unavailable.") from error

    # What another provider said instead is not kept: the next time may have the right voice again.
    keep = storage_key and (voice is None or result.provider == voice.provider)
    return Response(
        content=result.audio,
        media_type=result.media_type,
        headers={
            "Cache-Control": VOICE_CACHE,
            "X-Noetix-TTS-Provider": result.provider,
            "X-Noetix-TTS-Voice": result.voice,
        },
        background=BackgroundTask(store_voice, storage_key, result.audio, result.media_type) if keep else None,
    )


async def _voice_storage_key(user_id: UUID, board_id: UUID | None, name: str) -> str | None:
    """Where a sentence of a kept lesson is stored; None for a lesson that is not kept."""
    if board_id is None or not is_r2_configured():
        return None
    async with get_user_session(user_id) as session:
        owned = await session.scalar(select(Whiteboard.id).where(Whiteboard.id == board_id, Whiteboard.user_id == user_id))
    return f"{voice_prefix(user_id, board_id)}{name}" if owned else None


# ─────────────────────────── lessons that are kept ───────────────────────────


@router.get("/lessons")
async def list_lessons(
    content_id: UUID | None = Query(default=None),
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    """The newest lessons (or those of one library item), without their steps, and whether this plan keeps new ones."""
    columns = [getattr(Whiteboard, name) for name in (
        "id", "content_id", "title", "language", "dir", "style", "voice", "complete", "created_at", "updated_at",
    )]
    query = (
        select(*columns, func.jsonb_array_length(Whiteboard.steps).label("step_count"), ContentItem)
        .join(ContentItem, (ContentItem.id == Whiteboard.content_id) & (ContentItem.user_id == Whiteboard.user_id))
        .where(Whiteboard.user_id == user.id)
    )
    if content_id is not None:
        query = query.where(Whiteboard.content_id == content_id)
    rows = (await db.execute(query.order_by(Whiteboard.created_at.desc()).limit(MAX_LISTED))).all()
    quotas = await quotas_for(db, user.id)
    return {
        "items": [lesson_summary(row, row.ContentItem) | {"step_count": row.step_count} for row in rows],
        "keeps_lessons": keeps_lessons(quotas.plan),
    }


async def _owned_lesson(db: AsyncSession, user: AuthenticatedUser, board_id: UUID) -> tuple[Whiteboard, ContentItem]:
    row = (await db.execute(
        select(Whiteboard, ContentItem)
        .join(ContentItem, (ContentItem.id == Whiteboard.content_id) & (ContentItem.user_id == Whiteboard.user_id))
        .where(Whiteboard.id == board_id, Whiteboard.user_id == user.id)
    )).first()
    if row is None:
        raise HTTPException(status_code=404, detail="Whiteboard lesson not found.")
    return row[0], row[1]


@router.get("/lessons/{board_id}")
async def get_lesson(
    board_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    return lesson_payload(*await _owned_lesson(db, user, board_id))


@router.delete("/lessons/{board_id}", status_code=204)
async def delete_lesson(
    board_id: UUID,
    background: BackgroundTasks,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> None:
    board, _ = await _owned_lesson(db, user, board_id)
    await db.delete(board)
    background.add_task(delete_voices, user.id, [board_id])


# ─────────────────────────── drawing ───────────────────────────


@router.post("/stream")
async def create_whiteboard_stream(
    request: CreateWhiteboardRequest,
    user: AuthenticatedUser = Depends(get_current_user),
) -> StreamingResponse:
    """Draws a lesson. Asked for again while it is being drawn (a reload, a second click), the same
    lesson is followed, and paid for once."""
    asked = hashlib.sha256(request.model_dump_json().encode()).hexdigest()
    for job in running_jobs(user.id, request.content_id, "whiteboard"):
        if job.request == asked:
            return job_response(job)
    if not await start_drawing(user.id, asked):
        raise HTTPException(status_code=409, detail="This lesson is already being made. Please wait a minute, then try again.")
    try:
        return await _draw(request, user, asked)
    except BaseException:
        await asyncio.shield(stop_drawing(user.id, asked))
        raise


async def _draw(request: CreateWhiteboardRequest, user: AuthenticatedUser, asked: str) -> StreamingResponse:
    async with get_user_session(user.id) as session:
        preference = await session.get(UserPreference, user.id)
        # Without a choice the lesson is in the source's own language, not the one summaries are saved in.
        output_language = request.language if request.language in OUTPUT_LANGUAGES else None
        content = await owned_content(session, user.id, request.content_id, making="a whiteboard lesson")
        source = await load_source(
            session,
            user.id,
            content,
            output_language=output_language,
            making="a whiteboard lesson",
        )
        source_id = content.source_id
        # Only a video's captions say their language.
        source.source_language = source.source_language or detect_language(source.text)
        if output_language is None and source.source_language and source.summary is None and source.kind != "webpage":
            own = source.source_language.replace("_", "-").split("-")[0].lower()
            source.summary = await latest_summary(session, user.id, content.id, own)

    output_language = lesson_language(
        output_language,
        source.source_language,
        egyptian=voice_for("ar-EG", []) is not None,
        dialect=preference.language if preference else None,
    )
    language = output_language or source.source_language or "en"
    direction = direction_for(language)
    tutor = voice_for(language, request.voices)
    tutor_id = tutor.id if tutor else None
    llm = await authorize_ai_call(user.id, "whiteboard", pinned_models=WHITEBOARD_MODELS, flat_price=True)
    problem = too_little(source, "a whiteboard lesson")
    if problem:
        await llm.release()
    else:
        await charge_for_source(llm, kind=source.kind, text=source.text, summary=source.summary)

    keep = not problem and await plan_keeps_lessons(user.id, getattr(llm, "plan_id", None))
    saver = LessonSaver(user.id, source.content_id, keep=keep)

    async def events():
        if problem:
            yield sse_event({"type": "error", **error_payload("WHITEBOARD_FAILED", problem, False)["error"]})
            return
        holder = Holder()
        try:
            async for event in stream_material(llm, source, holder, purpose="whiteboard"):
                yield event
            prepared = holder.prepared
            assert prepared is not None
            info = SourceInfo(source.kind, prepared.duration, source.pages_count)
            messages = whiteboard_messages(
                title=source.title,
                material=prepared.material,
                summary=prepared.summary,
                output_language=output_language,
                source_language=source.source_language,
                style=request.style,
                kind=source.kind,
                anchored=prepared.anchored,
                material_label=prepared.label,
                instructions=request.instructions,
            )
            yield sse_event({"type": "stage", "message": "Setting up the whiteboard…"})

            voice = VoiceBudget(user.id, LESSON_CHARS, tutor_id)

            def normalize(raw, index):
                return voice.add_keys(normalize_step(raw, step_id=f"s{index + 1}", source=info), index)

            def lesson_meta(raw):
                return {**normalize_meta(raw, source.title), "language": language, "dir": direction, "style": request.style, "voice": tutor_id}

            async for event in stream_items(
                llm,
                holder,
                messages=messages,
                max_tokens=MAX_TOKENS,
                temperature=TEMPERATURE,
                reasoning_effort=REASONING_EFFORT,
                normalize=normalize,
                meta_type="board",
                item_event="step",
                min_items=MIN_STEPS,
                max_items=MAX_STEPS,
                meta_event=lambda raw: {
                    **lesson_meta(raw),
                    # Null when the lesson is not kept: it then lives only in the open page.
                    "board_id": str(saver.id) if saver.id else None,
                    "source_type": source.kind,
                    "source_id": source_id,
                    "source_title": source.title,
                },
            ):
                # Before the page hears of a step: it asks for its voice right away.
                await saver.save(holder.items, lesson_meta(holder.meta), model=llm.model_id)
                yield event

            meta = lesson_meta(holder.meta)
            await saver.save(holder.items, meta, model=llm.model_id, complete=True)
            analytics.capture(
                user.id,
                "whiteboard_created",
                {"source_type": source.kind, "style": request.style, "steps": len(holder.items)},
            )
            yield sse_event(
                {
                    "type": "done",
                    "title": meta["title"],
                    "step_count": len(holder.items),
                    **llm.usage_snapshot(),
                }
            )
        except NothingUsable:
            await saver.discard()
            yield sse_event(
                {
                    "type": "error",
                    **error_payload(
                        "WHITEBOARD_FAILED",
                        "Couldn't sketch a whiteboard lesson from this right now. You weren't charged; please try again.",
                        True,
                    )["error"],
                    **llm.usage_snapshot(),
                }
            )
        except BillingError as error:
            yield sse_event({"type": "error", **error.payload()["error"]})
        except LLMProviderError:
            await saver.discard()
            # Nothing was kept, even if a model had begun to write.
            await llm.refund_unusable()
            yield sse_event(
                {
                    "type": "error",
                    **error_payload("WHITEBOARD_FAILED", "The whiteboard tutor is temporarily unavailable.", True)[
                        "error"
                    ],
                    **llm.usage_snapshot(),
                }
            )
        except ValueError as error:
            await saver.discard()
            await llm.refund_unusable()
            yield sse_event(
                {
                    "type": "error",
                    **error_payload("WHITEBOARD_FAILED", str(error), False)["error"],
                    **llm.usage_snapshot(),
                }
            )
        finally:
            await asyncio.shield(llm.release())

    unstarted = ReleaseIfUnstarted(llm)
    # Runs as its own job: the lesson is paid for, so closing the page does not cut it short.

    async def ended() -> None:
        try:
            await unstarted()
        finally:
            await stop_drawing(user.id, asked)

    job = start_job(
        user_id=user.id, content_id=request.content_id, kind="whiteboard", events=unstarted.wrap(events()), on_end=ended, request=asked,
    )
    return job_response(job)
