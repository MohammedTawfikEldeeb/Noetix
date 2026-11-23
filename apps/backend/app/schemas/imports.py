from pydantic import BaseModel, Field, HttpUrl, model_validator


MAX_TRANSCRIPT_CHARS = 2_000_000


class ImportedSegment(BaseModel):
    text: str = Field(min_length=1, max_length=20_000)
    start_seconds: float = Field(ge=0)
    duration_seconds: float | None = Field(default=None, ge=0)


class ImportContentRequest(BaseModel):
    source_url: HttpUrl
    title: str = Field(min_length=1, max_length=500)
    author: str | None = Field(default=None, max_length=255)
    language: str | None = Field(default=None, max_length=35)
    transcript: list[ImportedSegment] = Field(min_length=1, max_length=5000)
    summary: str | None = Field(default=None, max_length=100_000)

    @model_validator(mode="after")
    def _bounded_transcript(self) -> "ImportContentRequest":
        # Per-segment caps alone would allow 5,000 x 20 KB = 100 MB. Two million characters is
        # several times the longest real transcript (a 12-hour lecture is about 650k).
        if sum(len(segment.text) for segment in self.transcript) > MAX_TRANSCRIPT_CHARS:
            raise ValueError("The transcript is too large to import.")
        return self
