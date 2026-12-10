import asyncio
from uuid import uuid4

import pytest

from app.services import study_jobs
from app.services.study_jobs import cancel_job, find_job, follow, running_jobs, start_job


async def _collect(iterator):
    return [item async for item in iterator]


@pytest.mark.asyncio
async def test_job_keeps_running_after_the_follower_leaves_and_can_be_followed_again():
    gate = asyncio.Event()
    ended = []

    async def events():
        yield "data: one\n\n"
        await gate.wait()
        yield "data: two\n\n"

    async def on_end():
        ended.append(True)

    user = uuid4()
    content = uuid4()
    job = start_job(user_id=user, content_id=content, kind="quiz", events=events(), on_end=on_end)

    # A first follower reads the job event and "one", then leaves (a refresh).
    first = follow(job)
    assert '"type": "job"' in await first.__anext__()
    await asyncio.sleep(0)
    assert await first.__anext__() == "data: one\n\n"
    await first.aclose()

    assert [j.id for j in running_jobs(user, content, "quiz")] == [job.id]
    assert running_jobs(uuid4()) == []

    # The job goes on; a second follower gets everything from the start, then the rest live.
    gate.set()
    replay = await _collect(follow(find_job(job.id, user)))
    assert replay[1:] == ["data: one\n\n", "data: two\n\n"]
    assert job.done and ended == [True]
    assert running_jobs(user, content) == []
    assert find_job(job.id, uuid4()) is None


@pytest.mark.asyncio
async def test_cancel_stops_the_job_and_tells_followers():
    async def events():
        yield "data: one\n\n"
        await asyncio.sleep(60)
        yield "data: never\n\n"

    user = uuid4()
    job = start_job(user_id=user, content_id=None, kind="deck", events=events())
    await asyncio.sleep(0.01)
    await cancel_job(job)
    replay = await _collect(follow(job))
    assert "never" not in "".join(replay)
    assert '"code": "CANCELLED"' in replay[-1]
    study_jobs._jobs.pop(job.id, None)
