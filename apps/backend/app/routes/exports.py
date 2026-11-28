import asyncio
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select, update

from app.auth.security import AuthenticatedUser, get_current_user
from app.db.models import ContentItem, Export, IntegrationConnection
from app.db.session import get_system_session, get_user_session
from app.schemas.exports import NotionExportRequest, NotionExportResponse, ObsidianExportRequest
from app.services import analytics
from app.services.billing.quotas import quotas_for
from app.services.exports.notion import NotionExportError, export_to_notion
from app.services.integrations.token_crypto import decrypt_token

router = APIRouter(prefix="/exports", tags=["exports"])


@router.post("/obsidian", status_code=204)
async def export_obsidian(
    request: ObsidianExportRequest | None = None,
    user: AuthenticatedUser = Depends(get_current_user),
) -> None:
    """Obsidian itself is a local clipboard-and-URL hand-off the extension does on its own; the
    server spends the shared Notion/Obsidian allowance and records the export, in one
    transaction, so the count and the history never disagree.

    Quota rows are system-written (users may only read their usage), hence the system session.
    The hand-off happens on the user's machine, so the server records it as succeeded.
    """
    request = request or ObsidianExportRequest()
    async with get_system_session(user.id) as session:
        if request.content_id is not None:
            owned = await session.scalar(select(ContentItem.id).where(ContentItem.id == request.content_id, ContentItem.user_id == user.id))
            if owned is None:
                raise HTTPException(status_code=404, detail="This item is not in your library.")
        await (await quotas_for(session, user.id)).consume("exports")
        session.add(Export(
            user_id=user.id,
            content_id=request.content_id,
            destination="obsidian",
            content_type=request.scope,
            status="succeeded",
        ))
    analytics.capture(user.id, "export_completed", {"destination": "obsidian", "scope": request.scope})


async def _fail_export(user_id, export_id, charged_at: datetime) -> None:
    async with get_system_session(user_id) as session:
        await session.execute(update(Export).where(Export.id == export_id, Export.user_id == user_id).values(status="failed"))
        await (await quotas_for(session, user_id, charged_at)).refund("exports")


@router.post("/notion", response_model=NotionExportResponse)
async def export_notion(request: NotionExportRequest, user: AuthenticatedUser = Depends(get_current_user)) -> dict[str, object]:
    # System session acting for the user: owner policies still scope the reads, and it may
    # write the quota ledger, which a plain user session cannot.
    async with get_system_session(user.id) as session:
        content = await session.scalar(select(ContentItem).where(ContentItem.id == request.content_id, ContentItem.user_id == user.id))
        if content is None:
            raise HTTPException(status_code=404, detail="This item is not in your library.")
        connection = await session.scalar(select(IntegrationConnection).where(
            IntegrationConnection.user_id == user.id,
            IntegrationConnection.provider == "notion",
            IntegrationConnection.status == "active",
        ))
        if connection is None:
            raise HTTPException(status_code=409, detail="Connect your Notion account before exporting.")
        # Only spend the allowance once we know the export can actually be attempted.
        quotas = await quotas_for(session, user.id)
        await quotas.consume("exports")
        # A refund goes back to the window the unit came from, even if the period rolls over
        # while Notion is still answering.
        charged_at = quotas.now
        export = Export(
            user_id=user.id,
            content_id=content.id,
            destination="notion",
            content_type=request.scope,
            status="pending",
        )
        session.add(export)
        await session.flush()
        export_id = export.id
        source_type = content.source_type
        source_url = content.source_url
        token = decrypt_token(connection.encrypted_access_token)

    try:
        result = await export_to_notion(
            name=request.name,
            source_type=source_type,
            source_url=source_url,
            documents=[(document.kind, document.markdown) for document in request.documents],
            token=token,
        )
    except NotionExportError as error:
        await _fail_export(user.id, export_id, charged_at)
        raise HTTPException(status_code=502, detail=f"Notion export failed: {error}") from error
    except BaseException:
        # Cancelled (the client left) or an unexpected error: nothing reached Notion that we
        # know of, so the export is marked failed and the unit returned rather than lost.
        await asyncio.shield(_fail_export(user.id, export_id, charged_at))
        raise

    async with get_user_session(user.id) as session:
        await session.execute(update(Export).where(Export.id == export_id, Export.user_id == user.id).values(
            status="succeeded", external_url=result["page_url"],
        ))
    analytics.capture(user.id, "export_completed", {"destination": "notion", "scope": request.scope})
    return result
