from typing import Literal
from uuid import UUID

from pydantic import BaseModel, HttpUrl


class NotionExportRequest(BaseModel):
    content_id: UUID
    content_type: Literal["summary", "transcript"]


class NotionExportResponse(BaseModel):
    page_id: str
    page_url: HttpUrl
    title: str
