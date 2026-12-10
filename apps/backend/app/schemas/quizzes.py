"""Quizzes made from a library item, and the answers sent back to be graded.

A question is stored as {id, type, question, options, answer, explanation, src}: `type` is
"mcq" (3–4 options) or "true_false" (2 options, written in the quiz language), `answer` is the
index of the right option, and `src` points back into the source ({"t": second} or {"p": page}).
"""

from __future__ import annotations

from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

Difficulty = Literal["easy", "medium", "hard"]
QuestionCount = Literal[5, 10, 15]
DEFAULT_COUNT = 10

# Display units per field (a CJK character counts as two). Generation trims to these.
LIMITS = {"title": 120, "question": 300, "option": 150, "explanation": 400}
MAX_QUESTIONS = 20
MAX_QUIZZES_PER_ITEM = 10
MIN_QUESTIONS = 3


class CreateQuizRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    content_id: UUID
    count: QuestionCount | None = None
    difficulty: Difficulty | None = None
    # The language picked in the app; the saved preference is the fallback.
    language: Annotated[str, Field(max_length=12)] | None = None
    # What the person wants from this quiz ("focus on the formulas", "exam style"…).
    instructions: Annotated[str, Field(max_length=600)] | None = None


class QuizUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: Annotated[str, Field(min_length=1, max_length=300)]


class AttemptAnswer(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question_id: Annotated[str, Field(min_length=1, max_length=8)]
    # The index of the option chosen; null leaves the question unanswered (it counts as wrong).
    choice: Annotated[int, Field(ge=0, le=3)] | None = None


class AttemptRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    answers: Annotated[list[AttemptAnswer], Field(max_length=MAX_QUESTIONS)]
