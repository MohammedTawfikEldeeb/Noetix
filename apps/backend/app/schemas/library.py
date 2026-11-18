from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field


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
    note: str | None = Field(default=None, max_length=20_000)
    start_seconds: float | None = Field(default=None, ge=0)
    end_seconds: float | None = Field(default=None, ge=0)
    color: Literal["blue", "yellow", "green", "pink"] = "yellow"
    anchor_data: dict[str, str] | None = None


class WebPageCreate(BaseModel):
    url: str = Field(min_length=8, max_length=4_000)
    title: str = Field(min_length=1, max_length=500)
    extracted_text: str = Field(min_length=1, max_length=160_000)


class WebPageSummaryCreate(BaseModel):
    content_id: UUID
    selection_text: str | None = Field(default=None, min_length=1, max_length=20_000)
    summary_type: Literal["quick", "detailed", "transcript"] | None = None
    force_regenerate: bool = False


class WebPageNoteDraftCreate(BaseModel):
    content_id: UUID
    selected_text: str | None = Field(default=None, max_length=20_000)
    instruction: str = Field(default="", max_length=2_000)


class ChatMessageCreate(BaseModel):
    conversation_id: UUID | None = None
    body: str = Field(min_length=1, max_length=12_000)


class NotionTargetUpdate(BaseModel):
    page_id: str = Field(
        min_length=32,
        max_length=36,
        pattern=r"^(?:[0-9a-fA-F]{32}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$",
    )


class NotionPageSearch(BaseModel):
    query: str = Field(default="", max_length=100)


class ContentSummary(BaseModel):
    content_id: UUID
    summary_type: Literal["quick", "detailed", "transcript"] = "detailed"
