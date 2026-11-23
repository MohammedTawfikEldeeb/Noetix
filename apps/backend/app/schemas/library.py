from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator


class NoteCreate(BaseModel):
    body: str = Field(min_length=1, max_length=20_000)
    start_seconds: float | None = Field(default=None, ge=0)
    source_text: str | None = Field(default=None, max_length=20_000)
    instruction: str | None = Field(default=None, max_length=2_000)


class NoteDraftCreate(BaseModel):
    start_seconds: float = Field(ge=0)
    instruction: str = Field(default="", max_length=2_000)


class NoteUpdate(BaseModel):
    body: str = Field(min_length=1, max_length=20_000)


class HighlightCreate(BaseModel):
    selected_text: str = Field(min_length=1, max_length=20_000)
    color: Literal["blue", "yellow", "green", "pink"] = "yellow"
    anchor_data: dict[str, str] | None = None

    @field_validator("anchor_data")
    @classmethod
    def _bounded_anchor(cls, value: dict[str, str] | None) -> dict[str, str] | None:
        # A text-quote anchor is {exact, prefix, suffix}: exact matches selected_text's cap and
        # the context is 100 characters each. Bound it so the column cannot be used as storage.
        if value is None:
            return None
        if len(value) > 8 or any(len(key) > 32 for key in value):
            raise ValueError("anchor_data has unexpected fields.")
        if any(len(item) > 20_000 for item in value.values()) or sum(len(item) for item in value.values()) > 21_000:
            raise ValueError("anchor_data is too large.")
        return value


class WebPageCreate(BaseModel):
    url: str = Field(min_length=8, max_length=4_000)
    title: str = Field(min_length=1, max_length=500)
    extracted_text: str = Field(min_length=1, max_length=160_000)


class WebPageSummaryCreate(BaseModel):
    content_id: UUID
    selection_text: str | None = Field(default=None, min_length=1, max_length=20_000)
    # No "transcript": that style breaks a summary into timestamped segments,
    # which a webpage does not have.
    summary_type: Literal["quick", "detailed"] | None = None
    force_regenerate: bool = False


class WebPageNoteDraftCreate(BaseModel):
    content_id: UUID
    selected_text: str | None = Field(default=None, max_length=20_000)
    instruction: str = Field(default="", max_length=2_000)


class ChatMessageCreate(BaseModel):
    conversation_id: UUID | None = None
    body: str = Field(min_length=1, max_length=12_000)


class ContentSummary(BaseModel):
    content_id: UUID
    summary_type: Literal["quick", "detailed", "transcript"] = "detailed"
