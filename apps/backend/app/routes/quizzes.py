"""Quizzes made from a library item, and graded attempts at them.

A quiz is generated as a stream (`stage`, `meta`, one `question` event per question, then `quiz`
with the saved quiz), so the first questions show while the model writes the rest. An attempt
is graded here, against the stored answers, and kept so the app can show progress.
"""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.security import AuthenticatedUser, get_authenticated_db, get_current_user
from app.db.models import ContentItem, Quiz, QuizAttempt, UserPreference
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
from app.schemas.quizzes import (
    DEFAULT_COUNT,
    MAX_QUESTIONS,
    MAX_QUIZZES_PER_ITEM,
    MIN_QUESTIONS,
    AttemptRequest,
    CreateQuizRequest,
    QuizUpdate,
)
from app.services import analytics
from app.services.billing.errors import BillingError
from app.services.billing.metering import ReleaseIfUnstarted, authorize_ai_call
from app.services.decks import SourceInfo, direction_for
from app.services.language import OUTPUT_LANGUAGES
from app.services.llm.base import LLMProviderError
from app.services.quizzes import grade, max_tokens_for, normalize_meta, normalize_question, public_question, quiz_messages
from app.services.study_jobs import job_response, start_job
from app.utils.sse import sse_event

router = APIRouter(prefix="/quizzes", tags=["quizzes"])

# The attempts listed with a quiz, newest first.
RECENT_ATTEMPTS = 10


def _attempt_payload(attempt: QuizAttempt) -> dict[str, object]:
    return {
        "id": str(attempt.id),
        "score": attempt.score,
        "total": attempt.total,
        "answers": attempt.answers,
        "created_at": attempt.created_at.isoformat(),
    }


def quiz_payload(quiz: Quiz, content: ContentItem, attempts: list[QuizAttempt] | None = None) -> dict[str, object]:
    payload: dict[str, object] = {
        "id": str(quiz.id),
        "content_id": str(quiz.content_id),
        "title": quiz.title,
        "language": quiz.language,
        "dir": quiz.dir,
        "difficulty": quiz.difficulty,
        "question_count": len(quiz.questions),
        "questions": [public_question(question) for question in quiz.questions],
        "source_type": content.source_type,
        "source_id": content.source_id,
        "source_url": content.source_url,
        "source_title": content.title,
        "created_at": quiz.created_at.isoformat(),
        "updated_at": quiz.updated_at.isoformat(),
    }
    if attempts is not None:
        payload["attempts"] = [_attempt_payload(attempt) for attempt in attempts]
    return payload


def quiz_summary(quiz: Quiz, content: ContentItem, best: int | None, last: int | None, attempts: int) -> dict[str, object]:
    """A list entry: no questions, with how the user has done so far."""
    payload = quiz_payload(quiz, content)
    del payload["questions"]
    payload.update({"attempts_count": attempts, "best_score": best, "last_score": last})
    return payload


@router.post("/stream")
async def create_quiz_stream(request: CreateQuizRequest, user: AuthenticatedUser = Depends(get_current_user)):
    async with get_user_session(user.id) as session:
        preference = await session.get(UserPreference, user.id)
        output_language = request.language if request.language in OUTPUT_LANGUAGES else (preference.language if preference else None)
        content = await owned_content(session, user.id, request.content_id, making="a quiz")
        source = await load_source(session, user.id, content, output_language=output_language, making="a quiz")
        existing = int(await session.scalar(
            select(func.count(Quiz.id)).where(Quiz.user_id == user.id, Quiz.content_id == content.id)
        ) or 0)
        if existing >= MAX_QUIZZES_PER_ITEM:
            raise HTTPException(status_code=409, detail=f"This already has {MAX_QUIZZES_PER_ITEM} quizzes. Delete one to make another.")

    count = request.count or DEFAULT_COUNT
    difficulty = request.difficulty or "medium"
    language = output_language or source.source_language or "en"
    direction = direction_for(language)
    llm = await authorize_ai_call(user.id, "quiz", pinned_models=PINNED_MODELS)
    problem = too_little(source, "a quiz")
    if problem:
        await llm.release()
    else:
        await charge_for_source(llm, kind=source.kind, text=source.text, summary=source.summary)

    async def events():
        if problem:
            yield sse_event({"type": "error", **error_payload("QUIZ_FAILED", problem, False)["error"]})
            return
        holder = Holder()
        try:
            async for event in stream_material(llm, source, holder, purpose="quiz"):
                yield event
            prepared = holder.prepared
            info = SourceInfo(source.kind, prepared.duration, source.pages_count)
            messages = quiz_messages(
                title=source.title, material=prepared.material, summary=prepared.summary, output_language=output_language,
                source_language=source.source_language, count=count, difficulty=difficulty, kind=source.kind,
                anchored=prepared.anchored, material_label=prepared.label, instructions=request.instructions,
            )
            yield sse_event({"type": "stage", "message": "Writing your questions…"})

            def normalize(raw, index):
                return normalize_question(raw, question_id=f"q{index + 1}", source=info)

            async for event in stream_items(
                llm, holder, messages=messages, max_tokens=max_tokens_for(count), normalize=normalize,
                meta_type="quiz", item_event="question", min_items=min(MIN_QUESTIONS, count), max_items=min(count + 2, MAX_QUESTIONS),
                meta_event=lambda raw: {**normalize_meta(raw, source.title), "language": language, "dir": direction, "difficulty": difficulty, "count": count},
            ):
                yield event
            meta = normalize_meta(holder.meta, source.title)

            async with get_user_session(user.id) as session:
                content = await session.scalar(
                    select(ContentItem).where(ContentItem.id == source.content_id, ContentItem.user_id == user.id).with_for_update()
                )
                if content is None:
                    yield sse_event({"type": "error", **error_payload("CONTENT_REMOVED", "This was removed from your library before the quiz was ready.")["error"]})
                    return
                quiz = Quiz(
                    user_id=user.id, content_id=source.content_id, title=meta["title"], language=language, dir=direction,
                    difficulty=difficulty, questions=holder.items, model=llm.model_id,
                )
                content.updated_at = datetime.now(UTC)
                session.add(quiz)
                await session.flush()
                await session.refresh(quiz)
                payload = quiz_payload(quiz, content, [])
            analytics.capture(user.id, "quiz_created", {"source_type": source.kind, "difficulty": difficulty, "questions": len(holder.items)})
            yield sse_event({"type": "quiz", **payload, **llm.usage_snapshot()})
        except NothingUsable:
            yield sse_event({"type": "error", **error_payload(
                "QUIZ_FAILED", "Couldn't write a good quiz from this this time. You weren't charged; please try again.", True,
            )["error"], **llm.usage_snapshot()})
        except BillingError as error:
            yield sse_event({"type": "error", **error.payload()["error"]})
        except LLMProviderError:
            # Nothing was kept, even if a model had begun to write.
            await llm.refund_unusable()
            yield sse_event({"type": "error", **error_payload("QUIZ_FAILED", "The quiz assistant is temporarily unavailable.", True)["error"], **llm.usage_snapshot()})
        except ValueError as error:
            await llm.refund_unusable()
            yield sse_event({"type": "error", **error_payload("QUIZ_FAILED", str(error), False)["error"], **llm.usage_snapshot()})
        finally:
            await asyncio.shield(llm.release())

    # Runs as its own job: leaving (a refresh, another tab) no longer stops it, and the client
    # can come back to it (routes/study_jobs). `unstarted` still releases a job that never began.
    unstarted = ReleaseIfUnstarted(llm)
    job = start_job(user_id=user.id, content_id=request.content_id, kind="quiz", events=unstarted.wrap(events()), on_end=unstarted, total=count)
    return job_response(job)


@router.get("")
async def list_quizzes(
    content_id: UUID | None = Query(default=None),
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    """The quizzes of one library item, or with no filter all of the user's (the newest 100), newest first."""
    query = (
        select(Quiz, ContentItem)
        .join(ContentItem, (ContentItem.id == Quiz.content_id) & (ContentItem.user_id == Quiz.user_id))
        .where(Quiz.user_id == user.id)
    )
    if content_id is not None:
        query = query.where(Quiz.content_id == content_id)
    rows = (await db.execute(query.order_by(Quiz.updated_at.desc()).limit(100))).all()
    if not rows:
        return {"items": []}
    quiz_ids = [quiz.id for quiz, _ in rows]
    stats = {
        quiz_id: (best, attempts) for quiz_id, best, attempts in (await db.execute(
            select(QuizAttempt.quiz_id, func.max(QuizAttempt.score), func.count(QuizAttempt.id))
            .where(QuizAttempt.user_id == user.id, QuizAttempt.quiz_id.in_(quiz_ids))
            .group_by(QuizAttempt.quiz_id)
        )).all()
    }
    newest = (
        select(QuizAttempt.quiz_id, func.max(QuizAttempt.created_at).label("at"))
        .where(QuizAttempt.user_id == user.id, QuizAttempt.quiz_id.in_(quiz_ids))
        .group_by(QuizAttempt.quiz_id)
        .subquery()
    )
    last = dict((await db.execute(
        select(QuizAttempt.quiz_id, QuizAttempt.score)
        .join(newest, (QuizAttempt.quiz_id == newest.c.quiz_id) & (QuizAttempt.created_at == newest.c.at))
        .where(QuizAttempt.user_id == user.id)
    )).all())
    return {"items": [
        quiz_summary(quiz, content, stats.get(quiz.id, (None, 0))[0], last.get(quiz.id), stats.get(quiz.id, (None, 0))[1])
        for quiz, content in rows
    ]}


async def _owned_quiz(db: AsyncSession, user: AuthenticatedUser, quiz_id: UUID) -> tuple[Quiz, ContentItem]:
    row = (await db.execute(
        select(Quiz, ContentItem)
        .join(ContentItem, (ContentItem.id == Quiz.content_id) & (ContentItem.user_id == Quiz.user_id))
        .where(Quiz.id == quiz_id, Quiz.user_id == user.id)
    )).first()
    if row is None:
        raise HTTPException(status_code=404, detail="Quiz not found.")
    return row[0], row[1]


async def _recent_attempts(db: AsyncSession, user: AuthenticatedUser, quiz_id: UUID) -> list[QuizAttempt]:
    return list((await db.scalars(
        select(QuizAttempt).where(QuizAttempt.user_id == user.id, QuizAttempt.quiz_id == quiz_id)
        .order_by(QuizAttempt.created_at.desc()).limit(RECENT_ATTEMPTS)
    )).all())


@router.get("/{quiz_id}")
async def get_quiz(
    quiz_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    quiz, content = await _owned_quiz(db, user, quiz_id)
    return quiz_payload(quiz, content, await _recent_attempts(db, user, quiz.id))


@router.patch("/{quiz_id}")
async def rename_quiz(
    quiz_id: UUID,
    request: QuizUpdate,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    quiz, content = await _owned_quiz(db, user, quiz_id)
    quiz.title = " ".join(request.title.split())[:300] or quiz.title
    await db.flush()
    await db.refresh(quiz)
    return quiz_payload(quiz, content, await _recent_attempts(db, user, quiz.id))


@router.delete("/{quiz_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_quiz(
    quiz_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> None:
    quiz, _ = await _owned_quiz(db, user, quiz_id)
    await db.delete(quiz)


@router.post("/{quiz_id}/attempts", status_code=status.HTTP_201_CREATED)
async def submit_attempt(
    quiz_id: UUID,
    request: AttemptRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    """Grades a run through the quiz and keeps it. Free: the quiz was paid for when it was made."""
    quiz, _ = await _owned_quiz(db, user, quiz_id)
    score, results = grade(quiz.questions, [answer.model_dump() for answer in request.answers])
    attempt = QuizAttempt(user_id=user.id, quiz_id=quiz.id, answers=results, score=score, total=len(quiz.questions))
    db.add(attempt)
    quiz.updated_at = datetime.now(UTC)
    await db.flush()
    await db.refresh(attempt)
    analytics.capture(user.id, "quiz_attempted", {"score": score, "total": attempt.total})
    return _attempt_payload(attempt)
