"""The slide deck schema, kept in step with packages/slides/src/schema.ts.

A slide is data only (a layout and its text), validated here with a discriminated union on
`layout`. These models accept what the editor saves; generated text is trimmed tighter by
app/services/decks.py before it gets here. String caps are generous on purpose: they stop
abuse, while the display limits (the `LIMITS` below, in display units) shape generation.
"""

from __future__ import annotations

from typing import Annotated, Literal, Union
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, HttpUrl, field_validator, model_validator

THEMES = ("aurora", "editorial", "bold", "swiss", "sunset", "notebook", "forest", "ocean", "terminal", "royal")
Theme = Literal["aurora", "editorial", "bold", "swiss", "sunset", "notebook", "forest", "ocean", "terminal", "royal"]
DeckLength = Literal["short", "standard", "detailed"]
LENGTH_SLIDES = {"short": 6, "standard": 10, "detailed": 15}

LAYOUTS = ("cover", "section", "bullets", "stat", "quote", "cards", "code", "compare", "timeline", "closing")

ICON_NAMES = (
    "terminal", "refresh", "code", "file", "git", "folder", "book", "lightbulb", "target", "rocket",
    "shield", "zap", "chart", "trending", "users", "user", "globe", "clock", "calendar", "check",
    "star", "heart", "money", "cart", "sliders", "database", "cloud", "lock", "key", "search",
    "message", "mic", "video", "image", "pin", "flag", "trophy", "sparkles", "flask", "leaf",
    "layers", "link", "cpu", "wrench", "alert", "graduation", "package", "activity", "phone", "home",
)
IconName = Literal[ICON_NAMES]  # type: ignore[valid-type]

COUNTS = {
    "bullets": (2, 5),
    "cards": (3, 4),
    "codeSteps": (2, 4),
    "code": (1, 12),
    "terminal": (0, 6),
    "points": (2, 4),
    "timeline": (3, 5),
    "takeaways": (2, 4),
}

# Display units per field (a CJK character counts as two). Generation trims to these.
LIMITS = {
    "deckTitle": 120, "kicker": 48, "title": 70, "subtitle": 160, "number": 3, "bullet": 110,
    "value": 12, "label": 60, "context": 140, "quote": 200, "speaker": 60, "cardHeading": 32,
    "cardText": 120, "step": 80, "file": 40, "codeLine": 60, "heading": 24, "point": 70,
    "stepLabel": 24, "stepText": 80, "takeaway": 110, "notes": 1000,
}

MAX_SLIDES = 30
MAX_DECKS_PER_ITEM = 10
MAX_REWRITES_PER_DECK = 20

Text = Annotated[str, Field(max_length=600)]
ShortText = Annotated[str, Field(max_length=200)]
CodeLine = Annotated[str, Field(max_length=200)]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class VideoSource(_Strict):
    t: int = Field(ge=0, le=60 * 60 * 24)


class PageSource(_Strict):
    p: int = Field(ge=1, le=100_000)


Source = Union[VideoSource, PageSource]


class _Slide(_Strict):
    id: str = Field(min_length=1, max_length=40, pattern=r"^[A-Za-z0-9_-]+$")
    src: Source | None = None
    notes: Annotated[str, Field(max_length=2000)] | None = None


class CoverSlide(_Slide):
    layout: Literal["cover"]
    kicker: ShortText = ""
    title: Text
    subtitle: Text = ""


class SectionSlide(_Slide):
    layout: Literal["section"]
    number: Annotated[str, Field(max_length=8)] = ""
    title: Text
    subtitle: Text | None = None


class BulletItem(_Strict):
    text: Text
    src: Source | None = None


class BulletsSlide(_Slide):
    layout: Literal["bullets"]
    title: Text
    bullets: list[BulletItem] = Field(max_length=COUNTS["bullets"][1])


class StatSlide(_Slide):
    layout: Literal["stat"]
    value: ShortText
    label: Text
    context: Text = ""


class QuoteSlide(_Slide):
    layout: Literal["quote"]
    quote: Text
    speaker: ShortText | None = None


class Card(_Strict):
    icon: IconName = "sparkles"  # type: ignore[valid-type]
    heading: ShortText
    text: Text
    src: Source | None = None


class CardsSlide(_Slide):
    layout: Literal["cards"]
    title: Text
    cards: list[Card] = Field(max_length=COUNTS["cards"][1])


class CodeSlide(_Slide):
    layout: Literal["code"]
    title: Text
    steps: list[Text] = Field(max_length=COUNTS["codeSteps"][1])
    file: ShortText = ""
    code: list[CodeLine] = Field(max_length=40)
    terminal: list[CodeLine] | None = Field(default=None, max_length=20)


class CompareSide(_Strict):
    heading: ShortText
    points: list[Text] = Field(max_length=COUNTS["points"][1])


class CompareSlide(_Slide):
    layout: Literal["compare"]
    title: Text
    left: CompareSide
    right: CompareSide


class TimelineStep(_Strict):
    label: ShortText
    text: Text
    src: Source | None = None


class TimelineSlide(_Slide):
    layout: Literal["timeline"]
    title: Text
    steps: list[TimelineStep] = Field(max_length=COUNTS["timeline"][1])


class ClosingSlide(_Slide):
    layout: Literal["closing"]
    title: Text
    subtitle: Text | None = None
    takeaways: list[Text] = Field(max_length=COUNTS["takeaways"][1])


Slide = Annotated[
    Union[CoverSlide, SectionSlide, BulletsSlide, StatSlide, QuoteSlide, CardsSlide, CodeSlide, CompareSlide, TimelineSlide, ClosingSlide],
    Field(discriminator="layout"),
]


class DeckLabels(_Strict):
    part: ShortText = "Part"
    vs: ShortText = "vs"
    # The footer's name tag: absent = "Noetix", "" = hidden, other text = the user's own.
    brand: Annotated[str, Field(max_length=40)] | None = None
    # The person's own logo (a base64 image data URL) and brand color, kept in step with
    # LOGO_MAX / isLogoData / isAccent in packages/slides/src/schema.ts.
    logo: Annotated[str, Field(max_length=200_000, pattern=r"^data:image/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$")] | None = None
    accent: Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")] | None = None


def _unique_ids(slides: list) -> list:
    ids = [slide.id for slide in slides]
    if len(ids) != len(set(ids)):
        raise ValueError("Slide ids must be unique within a deck.")
    return slides


class DeckUpdate(BaseModel):
    """PATCH /decks/{id}: what the editor saves. `base_revision` is the revision it edited."""

    model_config = ConfigDict(extra="forbid")

    base_revision: int = Field(ge=1)
    title: Annotated[str, Field(min_length=1, max_length=300)] | None = None
    theme: Theme | None = None
    slides: list[Slide] | None = Field(default=None, min_length=1, max_length=MAX_SLIDES)
    labels: DeckLabels | None = None

    @field_validator("slides")
    @classmethod
    def _slide_ids_unique(cls, slides: list | None) -> list | None:
        return None if slides is None else _unique_ids(slides)


class CreateDeckRequest(BaseModel):
    """Make a deck from a saved library item: by `content_id` (any kind), or by a YouTube `source_url`."""

    model_config = ConfigDict(extra="forbid")

    content_id: UUID | None = None
    source_url: HttpUrl | None = None
    theme: Theme | None = None
    length: DeckLength | None = None
    # The language the person has chosen in the panel; the saved preference is the fallback.
    language: Annotated[str, Field(max_length=12)] | None = None
    # What the person wants from this deck ("for first-year students", "add exam tips"…).
    instructions: Annotated[str, Field(max_length=600)] | None = None

    @model_validator(mode="after")
    def _one_source(self) -> "CreateDeckRequest":
        if (self.content_id is None) == (self.source_url is None):
            raise ValueError("Give either content_id or source_url.")
        return self


class RewriteSlideRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    instruction: Annotated[str, Field(max_length=300)] | None = None
    # The slide as the editor shows it, which may be ahead of the last save.
    slide: Slide | None = None
