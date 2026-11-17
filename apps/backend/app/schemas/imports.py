from pydantic import BaseModel, Field, HttpUrl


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
