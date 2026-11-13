from fastapi import APIRouter
from fastapi.responses import JSONResponse

from app.schemas.errors import error_payload
from app.schemas.exports import NotionExportRequest
from app.services.exports.notion import NotionExportError, export_to_notion

router = APIRouter(prefix="/exports", tags=["exports"])


@router.post("/notion")
async def export_notion(request: NotionExportRequest):
    try:
        return await export_to_notion(request)
    except NotionExportError as error:
        return JSONResponse(
            status_code=503,
            content=error_payload("NOTION_EXPORT_FAILED", str(error), True),
        )
