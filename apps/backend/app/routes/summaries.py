from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select

from app.auth.security import AuthenticatedUser, get_optional_user
from app.db.models import ContentItem, Summary, UserPreference
from app.db.session import get_user_session
from app.schemas.errors import error_payload
from app.schemas.summaries import CreateSummaryRequest, SuggestQuestionsRequest
from app.services.content_store import transcript_for_content, youtube_video_id
from app.services.llm.base import LLMProviderError
from app.services.summaries import stream_video_summary, suggest_video_questions
from app.utils.sse import sse_event

router = APIRouter(prefix="/summaries", tags=["summaries"])


@router.post("/questions")
async def create_question_suggestions(
    request: SuggestQuestionsRequest,
    user: AuthenticatedUser | None = Depends(get_optional_user),
) -> dict[str, object]:
    transcript = [segment.model_dump() for segment in request.transcript]
    output_language = None
    if user:
        async with get_user_session(user.id) as session:
            preference = await session.get(UserPreference, user.id)
            output_language = preference.language if preference else None
    try:
        questions = await suggest_video_questions(request.video_title, transcript, output_language)
    except (LLMProviderError, ValueError) as error:
        raise HTTPException(status_code=503, detail="Video question suggestions are temporarily unavailable.") from error
    return {"questions": questions}


@router.post("/stream")
async def create_summary_stream(
    request: CreateSummaryRequest,
    user: AuthenticatedUser | None = Depends(get_optional_user),
):
    try:
        video_id = youtube_video_id(str(request.source_url))
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    content_id = None
    cached_summary_text = None
    output_language = None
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
            transcript, segments = await transcript_for_content(session, content.id, user.id)
            if transcript is None or not segments:
                raise HTTPException(status_code=409, detail="Load this video's transcript before generating a summary.")
            saved_summary = await session.scalar(
                select(Summary).where(
                    Summary.user_id == user.id,
                    Summary.content_id == content.id,
                    Summary.summary_type == request.summary_type,
                    Summary.output_language == output_language if output_language is not None else Summary.output_language.is_(None),
                ).order_by(Summary.version.desc()).limit(1)
            )
            cached_summary_text = (
                saved_summary.summary_text
                if saved_summary is not None and not request.force_regenerate
                else None
            )
    else:
        title = request.video_title
        canonical_url = str(request.source_url)
        segments = request.transcript

    summary_request = CreateSummaryRequest(
        video_title=title,
        source_url=canonical_url,
        summary_type=request.summary_type,
        transcript=[{"text": segment.text, "start_seconds": segment.start_seconds} for segment in segments],
    )

    async def events():
        if cached_summary_text:
            yield sse_event({"type": "stage", "message": "Loading your saved summary…"})
            yield sse_event({"type": "delta", "text": cached_summary_text})
            yield sse_event({"type": "done"})
            return

        chunks: list[str] = []
        yield sse_event({"type": "stage", "message": "Preparing your video summary…"})
        try:
            async for delta in stream_video_summary(summary_request, output_language):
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
                    ))
            yield sse_event({"type": "done"})
        except (LLMProviderError, ValueError) as error:
            yield sse_event({"type": "error", **error_payload("SUMMARY_FAILED", str(error), True)["error"]})

    return StreamingResponse(events(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
