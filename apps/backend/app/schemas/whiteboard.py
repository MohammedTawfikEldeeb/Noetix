from __future__ import annotations

from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field

TeachingStyle = Literal["simple", "structured", "exam"]

BOARD_COLORS = ("ink", "blue", "violet", "teal", "amber", "rose", "green")

# What the tutor's hand can do. apps/web-v2/src/board/types.ts reads the same shapes.
DRAW_OPS = ("write", "box", "formula", "icon", "sketch", "plot", "arrow", "mark", "erase")
MARKS = ("circle", "underline", "highlight", "cross", "check")
# Hand-drawn doodles the client has a drawing for (apps/web-v2/src/board/icons.ts).
BOARD_ICONS = (
    "person", "people", "brain", "eye", "hand", "heart", "bulb", "star", "fire", "drop", "sun", "cloud", "tree",
    "lightning", "clock", "lock", "key", "gear", "book", "pencil", "computer", "phone", "camera", "mail", "chart",
    "money", "cart", "house", "building", "car", "rocket", "ball", "target", "flag", "search", "globe", "scale",
    "flask", "atom", "box", "cup", "door", "mountain", "warning", "question", "smile", "sad", "robot", "database",
)

# A step is one beat (a sentence or two, with what is drawn while it is said) or one question.
MIN_STEPS = 6
MAX_STEPS = 40
MAX_DRAWS = 5


class CreateWhiteboardRequest(BaseModel):
    content_id: UUID
    style: TeachingStyle = "structured"
    language: str | None = Field(default=None, max_length=16)
    # The voices the student chose, at most one per language: the lesson's language may only be known here.
    voices: list[Annotated[str, Field(max_length=32)]] = Field(default_factory=list, max_length=20)
    instructions: str | None = Field(default=None, max_length=600)


class WhiteboardTTSRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=900)
    # Came with the step this text belongs to (app/services/board_voice.py).
    key: str = Field(..., pattern=r"^[0-9a-f]{32}$")
    # A lesson that is kept: its recordings are stored, and used again.
    board_id: UUID | None = None
    language: str | None = Field(default="en", max_length=16)
    # The voice of the lesson, as its meta says; the key is only good for that one.
    voice: str | None = Field(default=None, max_length=32)
    rate: float = Field(default=1.0, ge=0.6, le=1.8)
    style: TeachingStyle | None = None
