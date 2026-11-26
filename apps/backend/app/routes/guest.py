"""AI features for signed-out users, within the guest allowance (app.auth.rate_limit).

Signed-in users have their own routes, which read everything from their library. A guest has no
library, so a webpage's text arrives with the request. That makes these routes the one place a
signed-out caller can send their own text to the model, so each is bounded twice: a few uses per
IP (spent by `authorize_ai_call`, given back if the model produces nothing) and a cap on the text.
Video routes read the transcript from the server's cache, never from the request.
"""

import asyncio
from collections.abc import AsyncIterator
from contextlib import aclosing
import logging
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import AfterValidator, BaseModel, Field
from starlette.background import BackgroundTask

from app.auth.rate_limit import require_guest_video
from app.routes.chat import (
    CHAT_SYSTEM_PROMPT,
    WEBPAGE_CHAT_SYSTEM_PROMPT,
    _build_chat_messages,
    chat_source_budget,
)
from app.schemas.errors import error_payload
from app.schemas.library import non_blank
from app.services.billing.errors import BillingError
from app.services.billing.metering import ReleaseIfUnstarted, authorize_ai_call
from app.services.llm.base import LLMProviderError
from app.services.llm.budget import chars_for_tokens
from app.services.notes import draft_timestamped_note, draft_webpage_note
from app.services.retrieval import group_lines, select_passages_detail
from app.services.summaries import stream_webpage_summary_style, webpage_source_problem
from app.services.transcripts import cached_transcript_for_summary
from app.utils.sse import sse_event
from app.utils.timestamps import format_timestamp

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/guest", tags=["guest"])

# How much of a page a guest's request puts in front of the model: a long article, in one pass.
GUEST_TEXT_CHARS = 40_000
# What a guest may send: the extension's own capture limit. Anything past the cap above is cut.
MAX_PAGE_CHARS = 160_000

Text = Annotated[str, AfterValidator(non_blank)]
VideoId = Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{11}$")]


class GuestPageSummary(BaseModel):
    title: str = Field(default="Webpage", max_length=500)
    url: str = Field(default="", max_length=2_000)
    text: Annotated[Text, Field(max_length=MAX_PAGE_CHARS)]
    selection_text: Annotated[Text, Field(max_length=20_000)] | None = None
    summary_type: Literal["quick", "detailed"] = "detailed"


class GuestPageNoteDraft(BaseModel):
    title: str = Field(default="Webpage", max_length=500)
    # The selected passage, or the page text when nothing is selected.
    text: Annotated[Text, Field(max_length=MAX_PAGE_CHARS)]
    instruction: str = Field(default="", max_length=2_000)


class GuestVideoNoteDraft(BaseModel):
    video_id: VideoId
    start_seconds: float = Field(ge=0)
    instruction: str = Field(default="", max_length=2_000)


class GuestTurn(BaseModel):
    role: Literal["user", "assistant"]
    body: str = Field(min_length=1, max_length=8_000)


class GuestChat(BaseModel):
    body: Annotated[Text, Field(max_length=4_000)]
    title: str = Field(default="Webpage", max_length=500)
    # Exactly one source: a video (read server-side) or a webpage's text.
    video_id: VideoId | None = None
    page_text: Annotated[Text, Field(max_length=MAX_PAGE_CHARS)] | None = None
    history: list[GuestTurn] = Field(default_factory=list, max_length=4)


def _streamed(llm, events: AsyncIterator[str]) -> StreamingResponse:
    unstarted = ReleaseIfUnstarted(llm)
    return StreamingResponse(unstarted.wrap(events), media_type="text/event-stream", background=BackgroundTask(unstarted),
                             headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"})


async def _text_events(llm, open_stream, *, code: str, unavailable: str) -> AsyncIterator[str]:
    """`delta` events then `done`, as the signed-in streams send them. Gives the guest's use
    back if the model produced nothing."""
    produced = False
    try:
        async with aclosing(open_stream()) as stream:
            async for delta in stream:
                if delta:
                    produced = True
                    yield sse_event({"type": "delta", "text": delta})
        if not produced:
            yield sse_event({"type": "error", **error_payload(code, "The assistant returned an empty response.", True)["error"]})
            return
        yield sse_event({"type": "done"})
    except BillingError as error:
        yield sse_event({"type": "error", **error.payload()["error"]})
    except (LLMProviderError, ValueError) as error:
        logger.warning("guest.provider_failed", extra={"error": str(error)})
        yield sse_event({"type": "error", **error_payload(code, unavailable, True)["error"]})
    finally:
        await asyncio.shield(llm.release())


@router.post("/webpage/summary/stream")
async def guest_webpage_summary(request: GuestPageSummary, http_request: Request):
    source = (request.selection_text or request.text)[:GUEST_TEXT_CHARS]
    llm = await authorize_ai_call(None, "webpage_summary", http_request)
    problem = webpage_source_problem(source, llm)
    if problem:
        await llm.release()
        raise HTTPException(status_code=422, detail=problem)
    return _streamed(llm, _text_events(
        llm,
        lambda: stream_webpage_summary_style(
            request.title, request.url, source, request.summary_type, None,
            selected=request.selection_text is not None, llm=llm,
        ),
        code="SUMMARY_FAILED",
        unavailable="The summary assistant is temporarily unavailable.",
    ))


async def _guest_note(llm, draft) -> str:
    try:
        return await draft()
    except (LLMProviderError, ValueError) as error:
        await llm.release()
        raise HTTPException(status_code=503, detail="AI note drafting is temporarily unavailable.") from error
    except BaseException:
        await asyncio.shield(llm.release())
        raise


@router.post("/webpage/note-draft")
async def guest_webpage_note(request: GuestPageNoteDraft, http_request: Request) -> dict[str, object]:
    source = request.text[:12_000]
    llm = await authorize_ai_call(None, "note_draft", http_request)
    body = await _guest_note(llm, lambda: draft_webpage_note(request.title, source, request.instruction, None, llm=llm))
    return {"body": body, "source_text": source}


async def _guest_transcript(http_request: Request, video_id: str) -> tuple[str, list[dict[str, object]]]:
    """The guest's own trial video, as this server fetched it."""
    await require_guest_video(http_request, video_id)
    cached = await cached_transcript_for_summary(video_id)
    if not cached or not cached.get("segments"):
        raise HTTPException(status_code=409, detail="Load this video's transcript first.")
    return str(cached.get("title") or "YouTube video"), list(cached["segments"])


def _line(segment: dict[str, object]) -> str:
    return f"[{format_timestamp(float(segment['start_seconds']))}] {segment['text']}"


@router.post("/video/note-draft")
async def guest_video_note(request: GuestVideoNoteDraft, http_request: Request) -> dict[str, object]:
    title, segments = await _guest_transcript(http_request, request.video_id)
    starts = [float(segment["start_seconds"]) for segment in segments]
    nearby = [segment for segment, start in zip(segments, starts) if request.start_seconds - 45 <= start <= request.start_seconds + 75]
    if not nearby:
        nearest = min(range(len(segments)), key=lambda index: abs(starts[index] - request.start_seconds))
        nearby = segments[max(0, nearest - 2):nearest + 3]
    source = "\n".join(_line(segment) for segment in nearby)[:12_000]
    llm = await authorize_ai_call(None, "note_draft", http_request)
    body = await _guest_note(llm, lambda: draft_timestamped_note(title, request.start_seconds, source, request.instruction, None, llm=llm))
    return {"body": body, "source_text": source}


@router.post("/chat/stream")
async def guest_chat(request: GuestChat, http_request: Request):
    if (request.video_id is None) == (request.page_text is None):
        raise HTTPException(status_code=422, detail="Send either a video or a webpage's text.")
    if request.video_id is not None:
        title, segments = await _guest_transcript(http_request, request.video_id)
        lines = [_line(segment) for segment in segments]
        prompt, kind, label = CHAT_SYSTEM_PROMPT, "transcript", "Transcript"
    else:
        title, lines = request.title, request.page_text[:GUEST_TEXT_CHARS].splitlines()
        prompt, kind, label = WEBPAGE_CHAT_SYSTEM_PROMPT, "webpage", "Webpage text"
    llm = await authorize_ai_call(None, "chat", http_request)
    try:
        passages = group_lines(lines)
        budget = chars_for_tokens(chat_source_budget(llm.context_window), "\n".join(passages))
        messages = _build_chat_messages(
            page_prompt=prompt,
            output_language=None,
            source_kind=kind,
            title=title,
            source_label=label,
            selection=select_passages_detail(passages, request.body, budget),
            history_messages=[{"role": turn.role, "content": turn.body} for turn in request.history],
            user_body=request.body,
            saved_summary=None,
        )
    except BaseException:
        await asyncio.shield(llm.release())
        raise
    return _streamed(llm, _text_events(
        llm,
        lambda: llm.stream_chat(messages),
        code="CHAT_FAILED",
        unavailable="The assistant is temporarily unavailable.",
    ))
