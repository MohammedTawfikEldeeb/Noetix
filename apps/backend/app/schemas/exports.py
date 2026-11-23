from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, HttpUrl, StringConstraints, model_validator

ExportDocumentKind = Literal["summary", "transcript", "notes", "highlights"]
ExportScope = Literal["summary", "transcript", "notes", "highlights", "all"]


class ObsidianExportRequest(BaseModel):
    # Optional for older extension builds that sent no body; content_id is absent when the
    # item is not in the library yet.
    content_id: UUID | None = None
    scope: ExportScope = "all"


class ExportDocument(BaseModel):
    kind: ExportDocumentKind
    markdown: str = Field(min_length=1, max_length=400_000)


class NotionExportRequest(BaseModel):
    content_id: UUID
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    scope: ExportScope
    documents: list[ExportDocument] = Field(min_length=1, max_length=4)

    @model_validator(mode="after")
    def _check_documents(self) -> "NotionExportRequest":
        kinds = [document.kind for document in self.documents]
        if len(set(kinds)) != len(kinds):
            raise ValueError("Each document kind may appear only once.")
        if self.scope != "all" and kinds != [self.scope]:
            raise ValueError(f"Scope '{self.scope}' requires exactly one '{self.scope}' document.")
        return self


class ExportedDocument(BaseModel):
    kind: ExportDocumentKind
    page_url: HttpUrl


class NotionExportResponse(BaseModel):
    page_id: str
    page_url: HttpUrl
    title: str
    documents: list[ExportedDocument]
