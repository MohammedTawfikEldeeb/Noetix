from math import isfinite
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import desc, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.security import AuthenticatedUser, get_authenticated_db, get_current_user
from app.db.models import ContentItem, Highlight
from app.schemas.library import HighlightCreate
from app.services.billing.quotas import enforce_rows

router = APIRouter(prefix="/content", tags=["highlights"])


def highlight_payload(row: Highlight) -> dict[str, object]:
    """Serialize a Highlight ORM row to the extension/API response shape."""
    return {
        "id": str(row.id),
        "selected_text": row.selected_text,
        "color": row.color,
        "anchor_data": row.anchor_data,
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


def _has_time_range(anchor: dict[str, str] | None) -> bool:
    try:
        start = float((anchor or {})["start_seconds"])
        end = float((anchor or {})["end_seconds"])
    except (KeyError, ValueError):
        return False
    return isfinite(start) and isfinite(end) and 0 <= start <= end


@router.post("/{content_id}/highlights", status_code=status.HTTP_201_CREATED)
async def create_highlight(
    content_id: UUID,
    request: HighlightCreate,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> dict[str, object]:
    content_item = await db.scalar(select(ContentItem).where(ContentItem.id == content_id, ContentItem.user_id == user.id))
    if content_item is None:
        raise HTTPException(status_code=404, detail="Content is not in your library.")
    if content_item.source_type not in ("webpage", "pdf", "youtube"):
        raise HTTPException(status_code=400, detail="Highlights are not supported for this content.")
    if content_item.source_type == "youtube" and not _has_time_range(request.anchor_data):
        raise HTTPException(status_code=400, detail="Video highlights need a time range.")
    selected_text = request.selected_text
    if hasattr(db, "execute"):
        await db.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
            {"key": f"highlight:{user.id}:{content_id}"},
        )
    existing_rows = list((await db.scalars(select(Highlight).where(
        Highlight.user_id == user.id,
        Highlight.content_id == content_id,
        Highlight.selected_text == selected_text,
    ).order_by(desc(Highlight.created_at)))).all())
    existing = next((row for row in existing_rows if row.anchor_data == request.anchor_data), None)
    if existing is not None:
        existing.color = request.color
        await db.flush()
        return highlight_payload(existing)
    await enforce_rows(db, user.id, "highlights")
    highlight = Highlight(
        user_id=user.id,
        content_id=content_id,
        selected_text=selected_text,
        color=request.color,
        anchor_data=request.anchor_data,
    )
    db.add(highlight)
    await db.flush()
    await db.refresh(highlight)
    return highlight_payload(highlight)


@router.delete("/highlights/{highlight_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_highlight(
    highlight_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_authenticated_db),
) -> None:
    highlight = await db.scalar(select(Highlight).where(Highlight.id == highlight_id, Highlight.user_id == user.id))
    if highlight is None:
        raise HTTPException(status_code=404, detail="Highlight not found.")
    await db.delete(highlight)
