"""Quiz, flashcard, slide and whiteboard generation that outlives the request that started it.

A generation used to run inside its HTTP response: a refresh, a closed tab or a switched panel
dropped the connection, the generator was cancelled and nothing was saved, although the model
had already been paid for. Now each one runs as its own task on this process. The response only
follows it, so the client can leave and come back: `GET /study-jobs` finds what is still running
for an item, and `GET /study-jobs/{id}/events` replays every event so far, then follows live.
The result is saved by the job itself, exactly as before.

Jobs live in this process's memory and are forgotten a while after they end. A restart cancels a
running job; the client then finds nothing to follow and shows the list again.
"""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass, field
from typing import AsyncIterator, Awaitable, Callable, Literal
from uuid import UUID, uuid4

from fastapi.responses import StreamingResponse

from app.utils.sse import sse_event

logger = logging.getLogger(__name__)

JobKind = Literal["quiz", "flashcards", "deck", "whiteboard"]

# How long a finished job stays readable, so a client that comes back just after the end still
# sees the final event (the saved quiz, set or deck).
KEEP_FINISHED_SECONDS = 600
SSE_HEADERS = {"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"}


@dataclass
class StudyJob:
    id: str
    user_id: UUID
    content_id: UUID | None
    kind: JobKind
    started_at: float = field(default_factory=time.time)
    events: list[str] = field(default_factory=list)
    done: bool = False
    ended_at: float | None = None
    task: asyncio.Task[None] | None = None
    changed: asyncio.Event = field(default_factory=asyncio.Event)
    # What exactly was asked for, where asking for the same again follows this job instead.
    request: str | None = None

    def publish(self, event: str) -> None:
        self.events.append(event)
        self.changed.set()

    def public(self) -> dict[str, object]:
        return {
            "id": self.id, "kind": self.kind, "content_id": str(self.content_id) if self.content_id else None,
            "done": self.done, "started_at": self.started_at,
        }


_jobs: dict[str, StudyJob] = {}


def _forget_old() -> None:
    now = time.time()
    for job_id in [j.id for j in _jobs.values() if j.done and j.ended_at and now - j.ended_at > KEEP_FINISHED_SECONDS]:
        _jobs.pop(job_id, None)


def start_job(
    *, user_id: UUID, content_id: UUID | None, kind: JobKind, events: AsyncIterator[str],
    on_end: Callable[[], Awaitable[None]] | None = None, total: int | None = None,
    request: str | None = None,
) -> StudyJob:
    """Runs `events` to the end on its own task, keeping every event it yields."""
    _forget_old()
    job = StudyJob(id=uuid4().hex, user_id=user_id, content_id=content_id, kind=kind, request=request)
    # The first event names the job, so the client can cancel it or come back to it.
    # `total` (questions, cards or slides asked for) lets a returning client draw the progress bar.
    job.publish(sse_event({"type": "job", "id": job.id, "kind": kind, "total": total}))

    async def run() -> None:
        try:
            async for event in events:
                job.publish(event)
        except asyncio.CancelledError:
            job.publish(sse_event({"type": "error", "code": "CANCELLED", "message": "Stopped.", "retryable": True}))
            raise
        except Exception:  # pragma: no cover: guarded_stream turns failures into events already
            logger.exception("study_jobs.failed", extra={"kind": kind})
        finally:
            try:
                if on_end is not None:
                    await asyncio.shield(on_end())
            finally:
                job.done = True
                job.ended_at = time.time()
                job.changed.set()

    job.task = asyncio.create_task(run(), name=f"study-job-{kind}-{job.id}")
    _jobs[job.id] = job
    return job


async def follow(job: StudyJob, start: int = 0) -> AsyncIterator[str]:
    """Every event of `job` from `start`, then the new ones as they come, until it ends."""
    index = start
    while True:
        while index < len(job.events):
            yield job.events[index]
            index += 1
        if job.done:
            return
        job.changed.clear()
        # Re-check after clearing: an event may have landed in between.
        if index < len(job.events) or job.done:
            continue
        await job.changed.wait()


def job_response(job: StudyJob) -> StreamingResponse:
    # Leaving this response cancels only the following, never the job.
    return StreamingResponse(follow(job), media_type="text/event-stream", headers=SSE_HEADERS)


def find_job(job_id: str, user_id: UUID) -> StudyJob | None:
    job = _jobs.get(job_id)
    return job if job is not None and job.user_id == user_id else None


def running_jobs(user_id: UUID, content_id: UUID | None = None, kind: str | None = None) -> list[StudyJob]:
    _forget_old()
    return sorted(
        (j for j in _jobs.values()
         if j.user_id == user_id and not j.done
         and (content_id is None or j.content_id == content_id) and (kind is None or j.kind == kind)),
        key=lambda j: j.started_at, reverse=True,
    )


async def cancel_job(job: StudyJob) -> None:
    if job.task is not None and not job.done:
        job.task.cancel()
        try:
            await job.task
        except (asyncio.CancelledError, Exception):
            pass
