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
    transcript: list[TranscriptSegment] = Field(min_length=1, max_length=5000)


class SuggestQuestionsRequest(BaseModel):
    video_title: str = Field(default="YouTube video", max_length=500)
    transcript: list[TranscriptSegment] = Field(min_length=1, max_length=5000)
