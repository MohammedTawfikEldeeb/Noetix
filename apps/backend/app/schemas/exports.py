from typing import Literal

from pydantic import BaseModel, Field, HttpUrl


class NotionExportRequest(BaseModel):
    title: str = Field(min_length=1, max_length=500)
    source_url: HttpUrl
    content_type: Literal["summary", "transcript"]
    content: str = Field(min_length=1, max_length=120_000)


class NotionExportResponse(BaseModel):
    page_id: str
    page_url: HttpUrl
    title: str
