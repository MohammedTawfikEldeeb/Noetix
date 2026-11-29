import asyncio
from collections.abc import AsyncIterator, Callable
from contextlib import aclosing
import logging

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from starlette.background import BackgroundTask
from sqlalchemy import func, or_, select
from sqlalchemy.dialects.postgresql import insert as pg_insert

from app.auth.rate_limit import limit_user_questions, require_guest_video, sign_in_required
from app.auth.security import AuthenticatedUser, get_current_user, get_optional_user
from app.db.models import ContentItem, PdfContent, Summary, SummaryPartNote, UserPreference, WebPageContent
from app.db.session import get_user_session
from app.schemas.errors import error_payload
from app.schemas.summaries import CreateSummaryRequest, SuggestQuestionsRequest, TranscriptSegment
from app.schemas.library import PdfSummaryCreate, WebPageSummaryCreate
from app.services import analytics
from app.services.billing.errors import BillingError
from app.services.billing.metering import (
    MeteredLLM,
    ReleaseIfUnstarted,
    UnmeteredLLM,
    authorize_ai_call,
    requested_model_header,
)
from app.services.content_store import transcript_for_content, youtube_video_id
from app.services.llm.base import LLMProviderError
from app.services.llm.budget import estimate_tokens
from app.services.summaries import (
    needs_multi_pass,
    needs_webpage_multi_pass,
    stream_video_summary,
    stream_webpage_summary_style,
    suggest_video_questions,
    transcript_lines,
    video_transcript_problem,
    webpage_source_problem,
)
from app.services.pdf_documents import parse_outline, split_pages
from app.services.pdf_summaries import (
    MAX_PDF_PARTS,
    fits_single_pass,
    paged_text,
    stream_pdf_summary,
    summary_parts,
    summary_units,
)
from app.services.transcripts import cached_transcript_for_summary, transcript_source_hash
from app.utils.sse import sse_event

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/summaries", tags=["summaries"])


async def _charge_for_source(llm: MeteredLLM | UnmeteredLLM, source_text: str) -> None:
    """Take what a source of this size costs before the stream starts, so running short is an
    ordinary HTTP error. What was already taken goes back if that fails."""
    try:
        await llm.charge_for_input(estimate_tokens(source_text))
    except BaseException:
        await asyncio.shield(llm.release())
        raise


async def _stream_with_stages(
    stream_factory: Callable[[Callable[[str], None]], AsyncIterator[str]],
    chunks: list[str],
    *,
    initial_stage: str,
) -> AsyncIterator[str]:
    yield sse_event({"type": "stage", "message": initial_stage})
    queue: asyncio.Queue[tuple[str, str] | BaseException | None] = asyncio.Queue()

    async def produce() -> None:
        try:
            async with aclosing(
                stream_factory(lambda message: queue.put_nowait(("stage", message)))
            ) as stream:
                async for delta in stream:
                    queue.put_nowait(("delta", delta))
            queue.put_nowait(None)
        except BaseException as exc:
            queue.put_nowait(exc)

    producer = asyncio.create_task(produce())
    try:
        while True:
            item = await queue.get()
            if item is None:
                break
            if isinstance(item, BaseException):
                raise item
            kind, payload_text = item
            if kind == "stage":
                yield sse_event({"type": "stage", "message": payload_text})
            else:
                chunks.append(payload_text)
                yield sse_event({"type": "delta", "text": payload_text})
    finally:
        if not producer.done():
            producer.cancel()
        await asyncio.gather(producer, return_exceptions=True)


@router.post("/webpage/stream")
async def create_webpage_summary_stream(
    request: WebPageSummaryCreate,
    user: AuthenticatedUser = Depends(get_current_user),
    requested_model: str | None = Depends(requested_model_header),
):
    # A selected passage is summarised the same way wherever it was selected, so this route
    # also takes selections from PDFs. Whole PDFs go through /summaries/pdf/stream.
    source_types = ("webpage", "pdf") if request.selection_text else ("webpage",)
    async with get_user_session(user.id) as session:
        content = await session.scalar(select(ContentItem).where(
            ContentItem.id == request.content_id, ContentItem.user_id == user.id, ContentItem.source_type.in_(source_types),
        ))
        if content is None:
            raise HTTPException(status_code=404, detail="Webpage is not in your library.")
        body_model = PdfContent if content.source_type == "pdf" else WebPageContent
        page_content = await session.scalar(select(body_model).where(body_model.content_id == content.id, body_model.user_id == user.id))
        if page_content is None:
            raise HTTPException(status_code=409, detail="Reload the webpage text before summarizing it.")
        preference = await session.get(UserPreference, user.id)
        output_language = preference.language if preference else None
        summary_type = request.summary_type or (preference.webpage_summary_type if preference else "detailed")
        scope = "selection" if request.selection_text else "page"
        selected_text = request.selection_text.strip() if request.selection_text else None
        query = select(Summary).where(
            Summary.user_id == user.id, Summary.content_id == content.id,
            Summary.summary_type == summary_type, Summary.scope == scope,
            Summary.output_language == output_language if output_language is not None else Summary.output_language.is_(None),
            Summary.source_hash == page_content.text_sha256,
        )
        if selected_text is not None:
            query = query.where(Summary.selected_text == selected_text)
        saved = await session.scalar(query.order_by(Summary.version.desc()).limit(1))
        cached_summary = saved.summary_text if saved and not request.force_regenerate else None
        title, url, page_text, page_hash, source_type = (
            content.title,
            content.source_url,
            page_content.extracted_text,
            page_content.text_sha256,
            content.source_type,
        )

    source_text = selected_text if selected_text is not None else page_text
    llm = None if cached_summary else await authorize_ai_call(user.id, "webpage_summary", requested_model=requested_model)
    # The page's size limit depends on the model, so it is checked right after authorising;
    # a rejected page hands its unit straight back instead of costing the user an action.
    problem = webpage_source_problem(source_text, llm) if llm is not None else None
    if problem:
        await llm.release()
    elif llm is not None:
        await _charge_for_source(llm, source_text)

    async def events():
        if cached_summary:
            yield sse_event({"type": "delta", "text": cached_summary})
            yield sse_event({"type": "done"})
            return
        if problem:
            yield sse_event({"type": "error", **error_payload("SUMMARY_FAILED", problem, False)["error"]})
            return
        parts: list[str] = []
        long_page = needs_webpage_multi_pass(source_text, llm=llm)
        try:
            if long_page:
                async for event in _stream_with_stages(
                    lambda on_stage: stream_webpage_summary_style(
                        title,
                        url,
                        source_text,
                        summary_type,
                        output_language,
                        selected=selected_text is not None,
                        llm=llm,
                        on_stage=on_stage,
                    ),
                    parts,
                    initial_stage="Reading this long page in parts…",
                ):
                    yield event
            else:
                async with aclosing(stream_webpage_summary_style(
                    title, url, source_text, summary_type, output_language, selected=selected_text is not None, llm=llm,
                )) as stream:
                    async for delta in stream:
                        parts.append(delta)
                        yield sse_event({"type": "delta", "text": delta})
            result = "".join(parts).strip()
            if not result:
                yield sse_event({"type": "error", **error_payload("SUMMARY_FAILED", "The assistant returned an empty summary.", True)["error"]})
                return
            async with get_user_session(user.id) as session:
                # Row lock serialises concurrent saves (two selections summarised at once), so
                # both cannot compute the same next version and collide on the unique key.
                owned = await session.scalar(select(ContentItem.id).where(
                    ContentItem.id == request.content_id, ContentItem.user_id == user.id, ContentItem.source_type.in_(source_types),
                ).with_for_update())
                if owned is None:
                    yield sse_event({"type": "error", **error_payload("CONTENT_REMOVED", "Webpage is no longer in your library.", False)["error"]})
                    return
                version = (await session.scalar(select(func.coalesce(func.max(Summary.version), 0)).where(
                    Summary.user_id == user.id, Summary.content_id == request.content_id, Summary.summary_type == summary_type,
                ))) + 1
                session.add(Summary(
                    user_id=user.id, content_id=request.content_id, summary_type=summary_type, version=version,
                    summary_text=result, output_language=output_language, scope=scope,
                    selected_text=selected_text, source_hash=page_hash, model=llm.model_id,
                ))
            analytics.capture(
                user.id,
                "summary_created",
                {"source_type": source_type, "summary_type": summary_type, "scope": scope, "is_guest": False},
            )
            yield sse_event({"type": "done", **llm.usage_snapshot()})
        except BillingError as error:
            yield sse_event({"type": "error", **error.payload()["error"]})
        except LLMProviderError as error:
            logger.warning(
                "summaries.webpage_provider_failed",
                extra={"provider": error.provider, "status_code": error.status_code, "error": str(error)},
            )
            yield sse_event({"type": "error", **error_payload("SUMMARY_FAILED", "The summary assistant is temporarily unavailable.", True)["error"]})
        except ValueError as error:
            yield sse_event({"type": "error", **error_payload("SUMMARY_FAILED", str(error), False)["error"]})
        finally:
            # Anything that ended the request before the model produced text gives the unit back.
            await asyncio.shield(llm.release())

    # A client that leaves before the stream starts never runs the generator's `finally`.
    unstarted = ReleaseIfUnstarted(llm)
    return StreamingResponse(unstarted.wrap(events()), media_type="text/event-stream", background=BackgroundTask(unstarted),
                             headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"})


@router.post("/pdf/stream")
async def create_pdf_summary_stream(
    request: PdfSummaryCreate,
    user: AuthenticatedUser = Depends(get_current_user),
    requested_model: str | None = Depends(requested_model_header),
):
    async with get_user_session(user.id) as session:
        content = await session.scalar(select(ContentItem).where(
            ContentItem.id == request.content_id, ContentItem.user_id == user.id, ContentItem.source_type == "pdf",
        ))
        if content is None:
            raise HTTPException(status_code=404, detail="PDF is not in your library.")
        body = await session.scalar(select(PdfContent).where(PdfContent.content_id == content.id, PdfContent.user_id == user.id))
        if body is None:
            raise HTTPException(status_code=409, detail="Reopen the PDF before summarizing it.")
        preference = await session.get(UserPreference, user.id)
        output_language = preference.language if preference else None
        summary_type = request.summary_type or (preference.webpage_summary_type if preference else "detailed")
        saved = await session.scalar(select(Summary).where(
            Summary.user_id == user.id, Summary.content_id == content.id,
            Summary.summary_type == summary_type, Summary.scope == "page",
            Summary.output_language == output_language if output_language is not None else Summary.output_language.is_(None),
            Summary.source_hash == body.text_sha256,
        ).order_by(Summary.version.desc()).limit(1))
        cached_summary = saved.summary_text if saved and not request.force_regenerate else None
        cached_notes: dict[int, str] = {}
        if not cached_summary:
            cached_notes = {
                row.part_index: row.notes for row in (await session.scalars(select(SummaryPartNote).where(
                    SummaryPartNote.user_id == user.id, SummaryPartNote.content_id == content.id,
                    SummaryPartNote.text_sha256 == body.text_sha256,
                ))).all()
            }
        title, text_hash = content.title, body.text_sha256
        pages = split_pages(body.extracted_text)
        outline = parse_outline(body.outline, len(pages))

    llm = None if cached_summary else await authorize_ai_call(user.id, "pdf_summary", requested_model=requested_model)
    problem: str | None = None
    long_document = False
    if llm is not None:
        long_document = not fits_single_pass(pages, llm)
        if long_document:
            parts = summary_parts(pages, outline, llm)
            if len(parts) > MAX_PDF_PARTS:
                problem = "This PDF is too long to summarize in one go."
                await llm.release()
            else:
                # A book costs in proportion to its length; sections summarised before are free.
                new_parts = sum(1 for index in range(len(parts)) if index not in cached_notes)
                new_tokens = sum(
                    estimate_tokens(part.text) for index, part in enumerate(parts) if index not in cached_notes
                )
                try:
                    await llm.charge_for_input(new_tokens, basic_units=summary_units(new_parts) if new_parts else 1)
                except BaseException:
                    await asyncio.shield(llm.release())
                    raise
        else:
            await _charge_for_source(llm, paged_text(pages))

    async def events():
        if cached_summary:
            yield sse_event({"type": "delta", "text": cached_summary})
            yield sse_event({"type": "done"})
            return
        if problem:
            yield sse_event({"type": "error", **error_payload("SUMMARY_FAILED", problem, False)["error"]})
            return
        parts_out: list[str] = []
        new_notes: list[tuple[int, str, str]] = []

        def stream_factory(on_stage=None):
            return stream_pdf_summary(
                title, pages, outline, summary_type, output_language, llm=llm,
                cached_notes=cached_notes, on_part_notes=lambda *note: new_notes.append(note), on_stage=on_stage,
            )

        try:
            if long_document:
                async for event in _stream_with_stages(stream_factory, parts_out, initial_stage="Reading this PDF in sections…"):
                    yield event
            else:
                async with aclosing(stream_factory()) as stream:
                    async for delta in stream:
                        parts_out.append(delta)
                        yield sse_event({"type": "delta", "text": delta})
            result = "".join(parts_out).strip()
            if not result:
                yield sse_event({"type": "error", **error_payload("SUMMARY_FAILED", "The assistant returned an empty summary.", True)["error"]})
                return
            async with get_user_session(user.id) as session:
                owned = await session.scalar(select(ContentItem.id).where(
                    ContentItem.id == request.content_id, ContentItem.user_id == user.id, ContentItem.source_type == "pdf",
                ).with_for_update())
                if owned is None:
                    yield sse_event({"type": "error", **error_payload("CONTENT_REMOVED", "PDF is no longer in your library.", False)["error"]})
                    return
                version = (await session.scalar(select(func.coalesce(func.max(Summary.version), 0)).where(
                    Summary.user_id == user.id, Summary.content_id == request.content_id, Summary.summary_type == summary_type,
                ))) + 1
                session.add(Summary(
                    user_id=user.id, content_id=request.content_id, summary_type=summary_type, version=version,
                    summary_text=result, output_language=output_language, scope="page",
                    source_hash=text_hash, model=llm.model_id,
                ))
            analytics.capture(
                user.id,
                "summary_created",
                {"source_type": "pdf", "summary_type": summary_type, "scope": "page", "is_guest": False},
            )
            yield sse_event({"type": "done", **llm.usage_snapshot()})
        except BillingError as error:
            yield sse_event({"type": "error", **error.payload()["error"]})
        except LLMProviderError as error:
            logger.warning(
                "summaries.pdf_provider_failed",
                extra={"provider": error.provider, "status_code": error.status_code, "error": str(error)},
            )
            yield sse_event({"type": "error", **error_payload("SUMMARY_FAILED", "The summary assistant is temporarily unavailable.", True)["error"]})
        except ValueError as error:
            yield sse_event({"type": "error", **error_payload("SUMMARY_FAILED", str(error), False)["error"]})
        finally:
            await asyncio.shield(llm.release())
            if new_notes:
                # Kept even when the reduce step failed, so a retry only redoes what is missing.
                await asyncio.shield(_save_part_notes(user.id, request.content_id, text_hash, new_notes))

    unstarted = ReleaseIfUnstarted(llm)
    return StreamingResponse(unstarted.wrap(events()), media_type="text/event-stream", background=BackgroundTask(unstarted),
                             headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"})


async def _save_part_notes(user_id, content_id, text_hash: str, notes: list[tuple[int, str, str]]) -> None:
    try:
        async with get_user_session(user_id) as session:
            await session.execute(pg_insert(SummaryPartNote).values([
                {"content_id": content_id, "user_id": user_id, "text_sha256": text_hash, "part_index": index, "label": label[:300], "notes": body}
                for index, label, body in notes
            ]).on_conflict_do_nothing(index_elements=[SummaryPartNote.content_id, SummaryPartNote.text_sha256, SummaryPartNote.part_index]))
    except Exception:
        logger.exception("summaries.pdf_part_notes_save_failed", extra={"content_id": str(content_id)})


def _segments(rows) -> list[TranscriptSegment]:
    """Segments from library rows or cached dicts, without re-validating server-owned data."""
    return [
        TranscriptSegment.model_construct(
            text=str(row["text"] if isinstance(row, dict) else row.text),
            start_seconds=float(row["start_seconds"] if isinstance(row, dict) else row.start_seconds),
        )
        for row in rows
    ]


async def _library_video(user: AuthenticatedUser, video_id: str):
    """The user's saved video, its transcript segments and their output language."""
    async with get_user_session(user.id) as session:
        preference = await session.get(UserPreference, user.id)
        content = await session.scalar(select(ContentItem).where(
            ContentItem.user_id == user.id, ContentItem.source_type == "youtube", ContentItem.source_id == video_id,
        ))
        segments = []
        if content is not None:
            _, segments = await transcript_for_content(session, content.id, user.id)
        return content, segments, preference


GENERIC_QUESTIONS = (
    ("What is the main topic of this video?", None),
    ("What key argument is made here?", "key argument"),
    ("What is the central conclusion presented?", "conclusion"),
)


@router.post("/questions")
async def create_question_suggestions(
    request: SuggestQuestionsRequest,
    http_request: Request,
    user: AuthenticatedUser | None = Depends(get_optional_user),
) -> dict[str, object]:
    """Suggested chat questions. The transcript always comes from the server — the user's library,
    or the shared cache for guests — never from the request, so this cannot be used to run
    arbitrary text through the LLM.

    Always runs the plan's default model, which is basic tier, so it spends no plan quota: the
    model picker's choice is ignored here, or a background nicety would eat a user's premium
    allowance. Signed-in calls are rate limited per user instead."""
    usage: dict[str, object] = {}
    questions: list[dict[str, str]] | None = None
    try:
        video_id = youtube_video_id(str(request.source_url)) if request.source_url else None
        output_language = None
        segments: list[TranscriptSegment] = []
        title = request.video_title
        if video_id and user:
            content, rows, preference = await _library_video(user, video_id)
            output_language = preference.language if preference else None
            if content is not None:
                title, segments = content.title, _segments(rows)
        elif video_id:
            await require_guest_video(http_request, video_id)
            cached = await cached_transcript_for_summary(video_id)
            if cached:
                title, segments = str(cached.get("title") or title), _segments(cached["segments"])
        if segments:
            if user:
                await limit_user_questions(user.id)
            llm = await authorize_ai_call(user.id if user else None, "questions", http_request)
            transcript = [{"text": segment.text, "start_seconds": segment.start_seconds} for segment in segments]
            questions = await suggest_video_questions(title, transcript, output_language, llm=llm)
            usage = llm.usage_snapshot()
    except Exception as error:
        # Suggestions are a nicety: a used-up quota or a rate limit gets the generic set, not an error.
        if not isinstance(error, (BillingError, HTTPException, ValueError)):
            logger.exception("summaries.questions_failed", extra={"error": str(error)})
    if not questions:
        questions = [
            {"question": question, "context": context or (request.video_title[:20].strip() or "video content")}
            for question, context in GENERIC_QUESTIONS
        ]
    return {"questions": questions, **usage}


@router.post("/stream")
async def create_summary_stream(
    request: CreateSummaryRequest,
    http_request: Request,
    user: AuthenticatedUser | None = Depends(get_optional_user),
    requested_model: str | None = Depends(requested_model_header),
):
    try:
        video_id = youtube_video_id(str(request.source_url))
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    content_id = None
    cached_summary_text = None
    output_language = None
    source_language = None
    source_hash = None
    if user:
        async with get_user_session(user.id) as session:
            preference = await session.get(UserPreference, user.id)
            output_language = preference.language if preference else None
            content = await session.scalar(select(ContentItem).where(
                ContentItem.user_id == user.id,
                ContentItem.source_type == "youtube",
                ContentItem.source_id == video_id,
            ))
            if content is None:
                raise HTTPException(status_code=404, detail="Load this video's transcript before generating a summary.")
            content_id = content.id
            title = content.title
            canonical_url = content.source_url
            transcript, rows = await transcript_for_content(session, content.id, user.id)
            if transcript is None or not rows:
                raise HTTPException(status_code=409, detail="Load this video's transcript before generating a summary.")
            segments = _segments(rows)
            source_language = transcript.language
            source_hash = transcript_source_hash(segments)
            # A summary is reused only if it was made from this exact transcript. Rows saved
            # before summaries were fingerprinted (NULL hash) are still accepted.
            saved_summary = await session.scalar(
                select(Summary).where(
                    Summary.user_id == user.id,
                    Summary.content_id == content.id,
                    Summary.summary_type == request.summary_type,
                    Summary.output_language == output_language if output_language is not None else Summary.output_language.is_(None),
                    or_(Summary.source_hash == source_hash, Summary.source_hash.is_(None)),
                ).order_by(Summary.version.desc()).limit(1)
            )
            cached_summary_text = (
                saved_summary.summary_text
                if saved_summary is not None and not request.force_regenerate
                else None
            )
    else:
        # A guest gets one summary of their one free video. Regenerating is an account feature:
        # each one is a full model call, and the guest's per-IP allowance is meant for that
        # first summary, not for re-rolling it.
        if request.force_regenerate:
            raise sign_in_required("Sign in to regenerate summaries; it's free.")
        await require_guest_video(http_request, video_id)
        # Guests are summarised only from a transcript this server fetched for that video.
        cached = await cached_transcript_for_summary(video_id)
        if not cached or not cached.get("segments"):
            raise HTTPException(status_code=409, detail="Load this video's transcript before generating a summary.")
        title = str(cached.get("title") or request.video_title)
        canonical_url = f"https://www.youtube.com/watch?v={video_id}"
        segments = _segments(cached["segments"])
        source_language = str(cached.get("language") or "") or None

    summary_request = CreateSummaryRequest.model_construct(
        video_title=title,
        source_url=canonical_url,
        summary_type=request.summary_type,
        force_regenerate=request.force_regenerate,
        transcript=segments,
    )
    llm = None if cached_summary_text else await authorize_ai_call(user.id if user else None, "video_summary", http_request, requested_model)
    # Checked right after authorising (the limit depends on the model); a rejected video hands
    # its unit straight back instead of costing the user an action.
    problem = video_transcript_problem(segments, llm) if llm is not None else None
    if problem:
        await llm.release()
    elif llm is not None:
        await _charge_for_source(llm, "\n".join(transcript_lines(segments)))

    async def events():
        if cached_summary_text:
            yield sse_event({"type": "stage", "message": "Loading your saved summary…"})
            yield sse_event({"type": "delta", "text": cached_summary_text})
            yield sse_event({"type": "done"})
            return
        if problem:
            yield sse_event({"type": "error", **error_payload("SUMMARY_FAILED", problem, False)["error"]})
            return

        chunks: list[str] = []
        long_video = needs_multi_pass(segments, llm=llm)
        try:
            if long_video:
                async for event in _stream_with_stages(
                    lambda on_stage: stream_video_summary(
                        summary_request,
                        output_language,
                        llm=llm,
                        on_stage=on_stage,
                        source_language=source_language,
                    ),
                    chunks,
                    initial_stage="Reading this long video in parts…",
                ):
                    yield event
            else:
                yield sse_event({"type": "stage", "message": "Preparing your video summary…"})
                async with aclosing(stream_video_summary(summary_request, output_language, llm=llm, source_language=source_language)) as stream:
                    async for delta in stream:
                        chunks.append(delta)
                        yield sse_event({"type": "delta", "text": delta})
            result = "".join(chunks).strip()
            if result and user and content_id:
                async with get_user_session(user.id) as session:
                    content_exists = await session.scalar(
                        select(ContentItem.id).where(ContentItem.id == content_id, ContentItem.user_id == user.id).with_for_update()
                    )
                    if content_exists is None:
                        yield sse_event({"type": "error", **error_payload("CONTENT_REMOVED", "This video was removed from your library before the summary finished.")['error']})
                        return
                    version = (await session.scalar(
                        select(func.coalesce(func.max(Summary.version), 0)).where(
                            Summary.user_id == user.id,
                            Summary.content_id == content_id,
                            Summary.summary_type == request.summary_type,
                        )
                    )) + 1
                    session.add(Summary(
                        user_id=user.id,
                        content_id=content_id,
                        summary_type=request.summary_type,
                        version=version,
                        summary_text=result,
                        output_language=output_language,
                        source_hash=source_hash,
                        model=llm.model_id,
                    ))
            if result:
                analytics.capture(
                    user.id if user else "guest",
                    "summary_created",
                    {"source_type": "youtube", "summary_type": request.summary_type, "is_guest": user is None},
                )
            yield sse_event({"type": "done", **llm.usage_snapshot()})
        except BillingError as error:
            yield sse_event({"type": "error", **error.payload()["error"]})
        except LLMProviderError as error:
            logger.warning(
                "summaries.video_provider_failed",
                extra={"provider": error.provider, "status_code": error.status_code, "error": str(error)},
            )
            yield sse_event({"type": "error", **error_payload("SUMMARY_FAILED", "The summary assistant is temporarily unavailable.", True)["error"]})
        except ValueError as error:
            yield sse_event({"type": "error", **error_payload("SUMMARY_FAILED", str(error), False)["error"]})
        finally:
            # Anything that ended the request before the model produced text gives the unit back.
            await asyncio.shield(llm.release())

    # A client that leaves before the stream starts never runs the generator's `finally`.
    unstarted = ReleaseIfUnstarted(llm)
    return StreamingResponse(unstarted.wrap(events()), media_type="text/event-stream", background=BackgroundTask(unstarted),
                             headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"})
