from typing import Literal

from pydantic import BaseModel, Field, HttpUrl


class TranscriptSegment(BaseModel):
    text: str = Field(min_length=1, max_length=20_000)
    start_seconds: float = Field(ge=0)


class CreateSummaryRequest(BaseModel):
    video_title: str = Field(default="YouTube video", max_length=500)
    source_url: HttpUrl
    summary_type: Literal["quick", "detailed", "transcript"] = "detailed"
    force_regenerate: bool = False
    # Ignored by the API: the transcript is always read server-side (the user's library, or the
    # shared cache for guests). Still accepted, size-capped, so older extension builds keep working.
    transcript: list[TranscriptSegment] = Field(default_factory=list, max_length=5000)


class SuggestQuestionsRequest(BaseModel):
    video_title: str = Field(default="YouTube video", max_length=500)
    source_url: HttpUrl | None = None
    # Ignored, as above.
    transcript: list[TranscriptSegment] = Field(default_factory=list, max_length=5000)
