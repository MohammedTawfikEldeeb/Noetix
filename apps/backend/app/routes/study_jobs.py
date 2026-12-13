"""Finding, following and stopping quiz, flashcard, slide and whiteboard generations (see services/study_jobs)."""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import StreamingResponse

from app.auth.security import AuthenticatedUser, get_current_user
from app.services.study_jobs import cancel_job, find_job, follow, running_jobs, SSE_HEADERS

router = APIRouter(prefix="/study-jobs", tags=["study-jobs"])


@router.get("")
async def list_running(
    content_id: UUID | None = Query(default=None),
    kind: str | None = Query(default=None, pattern="^(quiz|flashcards|deck|whiteboard)$"),
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, object]:
    """Generations still running for this account (optionally for one item and one kind), newest first."""
    return {"items": [job.public() for job in running_jobs(user.id, content_id, kind)]}


@router.get("/{job_id}/events")
async def job_events(job_id: str, user: AuthenticatedUser = Depends(get_current_user)) -> StreamingResponse:
    """Every event so far, then the rest live: the same stream the generation started with."""
    job = find_job(job_id, user.id)
    if job is None:
        raise HTTPException(status_code=404, detail="This is no longer being made.")
    return StreamingResponse(follow(job), media_type="text/event-stream", headers=SSE_HEADERS)


@router.delete("/{job_id}", status_code=status.HTTP_204_NO_CONTENT)
async def stop_job(job_id: str, user: AuthenticatedUser = Depends(get_current_user)) -> None:
    """Cancel: stops the generation, as closing the stream used to."""
    job = find_job(job_id, user.id)
    if job is not None:
        await cancel_job(job)
