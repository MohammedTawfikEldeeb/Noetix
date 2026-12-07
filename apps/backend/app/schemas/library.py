from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, BaseModel, Field, field_validator, model_validator


def non_blank(value: str) -> str:
    """Strip surrounding whitespace and reject blank-only strings."""
    stripped = value.strip()
    if not stripped:
        raise ValueError("Value must not be blank.")
    return stripped


def _strip_nul(value: object) -> object:
    if isinstance(value, str):
        return value.replace("\x00", "")
    if isinstance(value, list):
        return [_strip_nul(item) for item in value]
    if isinstance(value, dict):
        return {_strip_nul(key): _strip_nul(item) for key, item in value.items()}
    return value


class TextInput(BaseModel):
    """A request body whose strings may be stored. Postgres text cannot hold NUL, and pdf.js
    emits it for glyphs a font does not map to Unicode, so it is removed before validation."""

    @model_validator(mode="before")
    @classmethod
    def _without_nul(cls, data: object) -> object:
        return _strip_nul(data)


class NoteCreate(TextInput):
    body: Annotated[str, Field(min_length=1, max_length=20_000), AfterValidator(non_blank)]
    start_seconds: float | None = Field(default=None, ge=0)
    source_text: str | None = Field(default=None, max_length=20_000)
    instruction: str | None = Field(default=None, max_length=2_000)


class NoteDraftCreate(TextInput):
    start_seconds: float = Field(ge=0)
    instruction: str = Field(default="", max_length=2_000)


class NoteUpdate(TextInput):
    body: Annotated[str, Field(min_length=1, max_length=20_000), AfterValidator(non_blank)]


class HighlightCreate(TextInput):
    selected_text: Annotated[str, Field(min_length=1, max_length=20_000), AfterValidator(non_blank)]
    color: Literal["blue", "yellow", "green", "pink", "purple", "orange", "red"] = "yellow"
    anchor_data: dict[str, str] | None = None

    @field_validator("anchor_data")
    @classmethod
    def _bounded_anchor(cls, value: dict[str, str] | None) -> dict[str, str] | None:
        # A text-quote anchor is {exact, prefix, suffix}, plus {start_seconds, end_seconds} on a
        # video: exact matches selected_text's cap and the context is 100 characters each. Bound it so the column cannot be used as storage.
        if value is None:
            return None
        if not set(value) <= {"exact", "prefix", "suffix", "start_seconds", "end_seconds"}:
            raise ValueError("anchor_data has unexpected fields.")
        if any(len(item) > 20_000 for item in value.values()) or sum(len(item) for item in value.values()) > 21_000:
            raise ValueError("anchor_data is too large.")
        return value


class WebPageCreate(TextInput):
    url: str = Field(min_length=8, max_length=4_000)
    title: Annotated[str, Field(min_length=1, max_length=500), AfterValidator(non_blank)]
    extracted_text: Annotated[str, Field(min_length=1, max_length=160_000), AfterValidator(non_blank)]


class PdfOutlineItem(TextInput):
    title: str = Field(min_length=1, max_length=300)
    page: int = Field(ge=1)
    depth: int = Field(default=0, ge=0, le=12)


class PdfCreate(TextInput):
    """A PDF's text, extracted page by page in the browser (pdf.js)."""

    url: str | None = Field(default=None, max_length=4_000)
    file_name: str | None = Field(default=None, max_length=255)
    title: Annotated[str, Field(min_length=1, max_length=500), AfterValidator(non_blank)]
    # SHA-256 of the file bytes: the same PDF opened from disk or a URL is one library item.
    file_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    pages: list[Annotated[str, Field(max_length=200_000)]] = Field(min_length=1, max_length=2_000)
    outline: list[PdfOutlineItem] = Field(default_factory=list, max_length=2_000)


class PdfOcrPageRequest(BaseModel):
    """One scanned page, rendered by the extension to a JPEG and base64 encoded."""

    image: str = Field(min_length=1, max_length=4_000_000)


class PdfUploadUrlRequest(BaseModel):
    file_size_bytes: int = Field(ge=1, le=150 * 1024 * 1024)


class PdfSummaryCreate(BaseModel):
    content_id: UUID
    summary_type: Literal["quick", "detailed"] | None = None
    force_regenerate: bool = False


class WebPageSummaryCreate(TextInput):
    content_id: UUID
    selection_text: Annotated[str, Field(min_length=1, max_length=20_000), AfterValidator(non_blank)] | None = None
    # No "transcript": that style breaks a summary into timestamped segments,
    # which a webpage does not have.
    summary_type: Literal["quick", "detailed"] | None = None
    force_regenerate: bool = False


class WebPageNoteDraftCreate(TextInput):
    content_id: UUID
    selected_text: str | None = Field(default=None, max_length=20_000)
    instruction: str = Field(default="", max_length=2_000)


class ChatMessageCreate(TextInput):
    conversation_id: UUID | None = None
    body: Annotated[str, Field(min_length=1, max_length=12_000), AfterValidator(non_blank)]


class ContentSummary(BaseModel):
    content_id: UUID
    summary_type: Literal["quick", "detailed", "transcript"] = "detailed"
