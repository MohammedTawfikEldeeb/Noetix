from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select, update

from app.auth.security import AuthenticatedUser, get_current_user
from app.db.models import ContentItem, Export, IntegrationConnection, Summary
from app.db.session import get_user_session
from app.schemas.exports import NotionExportRequest
from app.services.content_store import transcript_for_content
from app.services.exports.notion import NotionExportError, export_to_notion
from app.services.integrations.token_crypto import decrypt_token

router = APIRouter(prefix="/exports", tags=["exports"])


def _timestamp(seconds: float) -> str:
    total = int(seconds)
    hours, remainder = divmod(total, 3600)
    minutes, seconds = divmod(remainder, 60)
    return f"{hours:02d}:{minutes:02d}:{seconds:02d}" if hours else f"{minutes:02d}:{seconds:02d}"


@router.post("/notion")
async def export_notion(request: NotionExportRequest, user: AuthenticatedUser = Depends(get_current_user)) -> dict[str, str]:
    async with get_user_session(user.id) as session:
        content = await session.scalar(select(ContentItem).where(ContentItem.id == request.content_id, ContentItem.user_id == user.id))
        if content is None:
            raise HTTPException(status_code=404, detail="Video is not in your library.")
        connection = await session.scalar(select(IntegrationConnection).where(
            IntegrationConnection.user_id == user.id,
            IntegrationConnection.provider == "notion",
            IntegrationConnection.status == "active",
        ))
        if connection is None:
            raise HTTPException(status_code=409, detail="Connect your Notion account before exporting.")
        if not connection.target_page_id:
            raise HTTPException(status_code=409, detail="Choose a Notion destination before exporting.")
        transcript, segments = await transcript_for_content(session, content.id, user.id)
        if request.content_type == "summary":
            summary = await session.scalar(select(Summary).where(
                Summary.content_id == content.id,
                Summary.user_id == user.id,
            ).order_by(Summary.created_at.desc()).limit(1))
            if summary is None:
                raise HTTPException(status_code=409, detail="Generate a summary before exporting it.")
            markdown = summary.summary_text
        else:
            if transcript is None or not segments:
                raise HTTPException(status_code=409, detail="Load a transcript before exporting it.")
            markdown = "## Transcript\n\n" + "\n".join(
                f"- **{_timestamp(row.start_seconds)}** {row.text}" for row in segments
            )
        export = Export(
            user_id=user.id,
            content_id=content.id,
            destination="notion",
            content_type=request.content_type,
            status="pending",
        )
        session.add(export)
        await session.flush()
        export_id = export.id
        title = content.title
        source_url = content.source_url
        parent_page_id = connection.target_page_id
        token = decrypt_token(connection.encrypted_access_token)

    try:
        result = await export_to_notion(title=title, source_url=source_url, content=markdown, token=token, parent_page_id=parent_page_id)
    except NotionExportError as error:
        async with get_user_session(user.id) as session:
            await session.execute(update(Export).where(Export.id == export_id, Export.user_id == user.id).values(status="failed"))
        raise HTTPException(status_code=502, detail=f"Notion export failed: {error}") from error

    async with get_user_session(user.id) as session:
        await session.execute(update(Export).where(Export.id == export_id, Export.user_id == user.id).values(
            status="succeeded", external_url=result["page_url"],
        ))
    return result
