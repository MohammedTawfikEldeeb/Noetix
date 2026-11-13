from __future__ import annotations

import re
from uuid import UUID

from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import ContentItem, Transcript, TranscriptSegment


def youtube_video_id(url: str) -> str:
    match = re.search(r"(?:v=|youtu\.be/|shorts/|embed/)([A-Za-z0-9_-]{11})", url)
    if not match:
        raise ValueError("Provide a valid YouTube video URL.")
    return match.group(1)


async def upsert_youtube_content(
    session: AsyncSession,
    user_id: UUID,
    video_id: str,
    *,
    title: str,
    author: str | None = None,
    duration_seconds: int | None = None,
) -> UUID:
    values = {
        "user_id": user_id,
        "source_type": "youtube",
        "source_id": video_id,
        "source_url": f"https://www.youtube.com/watch?v={video_id}",
        "title": title[:500] or "YouTube video",
        "author": author[:255] if author else None,
        "duration_seconds": duration_seconds,
        "processing_status": "processing",
    }
    statement = insert(ContentItem).values(**values).on_conflict_do_update(
        index_elements=[ContentItem.user_id, ContentItem.source_type, ContentItem.source_id],
        set_={
            "title": values["title"],
            "author": values["author"],
            "duration_seconds": duration_seconds,
            "updated_at": func.now(),
        },
    ).returning(ContentItem.id)
    result = await session.scalar(statement)
    assert result is not None
    return result


async def save_transcript(
    session: AsyncSession,
    *,
    user_id: UUID,
    content_id: UUID,
    language: str | None,
    provider: str,
    segments: list[dict[str, object]],
) -> UUID:
    statement = insert(Transcript).values(
        user_id=user_id,
        content_id=content_id,
        language=language,
        provider=provider,
    ).on_conflict_do_update(
        index_elements=[Transcript.content_id, Transcript.user_id],
        set_={"language": language, "provider": provider, "updated_at": func.now()},
    ).returning(Transcript.id)
    transcript_id = await session.scalar(statement)
    assert transcript_id is not None
    await session.execute(delete(TranscriptSegment).where(TranscriptSegment.transcript_id == transcript_id))
    session.add_all([
        TranscriptSegment(
            transcript_id=transcript_id,
            user_id=user_id,
            segment_index=index,
            text=str(segment["text"]),
            start_seconds=float(segment["start_seconds"]),
            duration_seconds=float(segment["duration_seconds"]) if segment.get("duration_seconds") is not None else None,
        )
        for index, segment in enumerate(segments)
    ])
    await session.execute(update(ContentItem).where(ContentItem.id == content_id).values(processing_status="ready"))
    return transcript_id


async def transcript_for_content(session: AsyncSession, content_id: UUID, user_id: UUID) -> tuple[Transcript | None, list[TranscriptSegment]]:
    transcript = await session.scalar(
        select(Transcript).where(Transcript.content_id == content_id, Transcript.user_id == user_id)
    )
    if transcript is None:
        return None, []
    segments = list((await session.scalars(
        select(TranscriptSegment)
        .where(TranscriptSegment.transcript_id == transcript.id, TranscriptSegment.user_id == user_id)
        .order_by(TranscriptSegment.segment_index)
    )).all())
    return transcript, segments
