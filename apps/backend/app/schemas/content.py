from typing import Literal

from pydantic import BaseModel, HttpUrl


class ProcessContentRequest(BaseModel):
    source_type: Literal["youtube", "webpage"]
    url: HttpUrl
    language: str | None = None
    title: str | None = None
    author: str | None = None
    transcript: list[dict[str, float | str]] | None = None
