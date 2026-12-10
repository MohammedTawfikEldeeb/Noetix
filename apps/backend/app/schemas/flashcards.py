"""Flashcard sets made from a library item, cards written by hand, and review ratings."""

from __future__ import annotations

from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

CardCount = Literal[10, 20, 30]
DEFAULT_COUNT = 20
Rating = Literal["again", "hard", "good", "easy"]

# Display units per side (a CJK character counts as two). Generation trims to these.
LIMITS = {"title": 120, "front": 200, "back": 400}
MAX_CARDS_PER_DECK = 200
MAX_FLASHCARD_DECKS_PER_ITEM = 10
MIN_CARDS = 4

Front = Annotated[str, Field(min_length=1, max_length=500)]
Back = Annotated[str, Field(min_length=1, max_length=1000)]


class CreateFlashcardsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    content_id: UUID
    count: CardCount | None = None
    language: Annotated[str, Field(max_length=12)] | None = None
    instructions: Annotated[str, Field(max_length=600)] | None = None


class FlashcardDeckUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: Annotated[str, Field(min_length=1, max_length=300)]


class CardCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    front: Front
    back: Back


class CardUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    front: Front | None = None
    back: Back | None = None

    @model_validator(mode="after")
    def _something(self) -> "CardUpdate":
        if self.front is None and self.back is None:
            raise ValueError("Give front or back.")
        return self


class ReviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    rating: Rating
