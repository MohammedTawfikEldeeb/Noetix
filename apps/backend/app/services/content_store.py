from __future__ import annotations

import hashlib
import ipaddress
import re
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from uuid import UUID

from sqlalchemy import delete, func, insert, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import ContentItem, Transcript, TranscriptSegment, WebPageContent

SEGMENT_INSERT_BATCH_SIZE = 500
TRACKING_PARAMS = {"fbclid", "gclid", "dclid", "mc_cid", "mc_eid", "ref", "source"}


def sha256_text(value: str) -> str:
    """Return the lowercase hex SHA-256 digest of a UTF-8 string."""
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def youtube_video_id(url: str) -> str:
    match = re.search(r"(?:v=|youtu\.be/|shorts/|embed/)([A-Za-z0-9_-]{11})", url)
    if not match:
        raise ValueError("Provide a valid YouTube video URL.")
    return match.group(1)


def canonical_webpage_url(raw_url: str) -> str:
    """Validate and canonicalize a public HTTP(S) webpage URL, stripping tracking params."""
    parsed = urlsplit(raw_url.strip())
    hostname = (parsed.hostname or "").lower().rstrip(".")
    if parsed.scheme not in {"http", "https"} or not hostname or parsed.username or parsed.password:
        raise ValueError("Only public HTTP and HTTPS webpages are supported.")
    if hostname == "localhost" or hostname.endswith((".localhost", ".local", ".internal")):
        raise ValueError("Private and browser-internal pages are not supported.")
    try:
        address = ipaddress.ip_address(hostname)
    except ValueError:
        address = None
        if "." not in hostname:
            raise ValueError("Provide a public webpage URL.")
    if address is not None and not address.is_global:
        raise ValueError("Private and browser-internal pages are not supported.")
    query = [
        (key, value)
        for key, value in parse_qsl(parsed.query, keep_blank_values=True)
        if not key.lower().startswith("utm_") and key.lower() not in TRACKING_PARAMS
    ]
    path = re.sub(r"/{2,}", "/", parsed.path or "/")
    return urlunsplit((parsed.scheme.lower(), parsed.netloc.lower(), path, urlencode(query, doseq=True), ""))


def normalize_webpage_text(raw_text: str) -> str:
    """Strip blank lines and cap extracted webpage text to the storage limit."""
    return "\n".join(line.strip() for line in raw_text.splitlines() if line.strip())[:160_000]


async def upsert_youtube_content(
    session: AsyncSession,
    user_id: UUID,
    video_id: str,
    *,
    title: str,
    author: str | None = None,
) -> UUID:
    values = {
        "user_id": user_id,
        "source_type": "youtube",
        "source_id": video_id,
        "source_url": f"https://www.youtube.com/watch?v={video_id}",
        "title": title[:500] or "YouTube video",
        "author": author[:255] if author else None,
        "processing_status": "processing",
    }
    statement = pg_insert(ContentItem).values(**values).on_conflict_do_update(
        index_elements=[ContentItem.user_id, ContentItem.source_type, ContentItem.source_id],
        set_={
            "title": values["title"],
            "author": values["author"],
            "updated_at": func.now(),
        },
    ).returning(ContentItem.id)
    result = await session.scalar(statement)
    if result is None:
        raise RuntimeError("Failed to upsert YouTube content.")
    return result


async def upsert_webpage_content(
    session: AsyncSession,
    user_id: UUID,
    *,
    canonical_url: str,
    title: str,
    extracted_text: str,
) -> tuple[ContentItem, str]:
    """Upsert a webpage ContentItem and its WebPageContent body, returning `(content, page_id)`."""
    source_id = sha256_text(canonical_url)
    text_hash = sha256_text(extracted_text)
    values = {
        "user_id": user_id,
        "source_type": "webpage",
        "source_id": source_id,
        "source_url": canonical_url,
        "title": title.strip()[:500] or canonical_url,
        "author": None,
        "processing_status": "ready",
    }
    content_id = await session.scalar(pg_insert(ContentItem).values(**values).on_conflict_do_update(
        index_elements=[ContentItem.user_id, ContentItem.source_type, ContentItem.source_id],
        set_={
            "source_url": canonical_url,
            "title": values["title"],
            "processing_status": "ready",
            "updated_at": func.now(),
        },
    ).returning(ContentItem.id))
    if content_id is None:
        raise RuntimeError("Failed to upsert webpage content.")
    await session.execute(pg_insert(WebPageContent).values(
        content_id=content_id,
        user_id=user_id,
        extracted_text=extracted_text,
        text_sha256=text_hash,
    ).on_conflict_do_update(
        index_elements=[WebPageContent.content_id],
        set_={"extracted_text": extracted_text, "text_sha256": text_hash, "updated_at": func.now()},
    ))
    content = await session.get(ContentItem, content_id)
    if content is None:
        raise RuntimeError("Failed to load upserted webpage content.")
    return content, source_id


async def webpage_for_content(session: AsyncSession, content_id: UUID, user_id: UUID) -> WebPageContent | None:
    """Return the stored WebPageContent row for a user-owned content item, if present."""
    return await session.scalar(
        select(WebPageContent).where(WebPageContent.content_id == content_id, WebPageContent.user_id == user_id)
    )


async def save_transcript(
    session: AsyncSession,
    *,
    user_id: UUID,
    content_id: UUID,
    language: str | None,
    provider: str,
    segments: list[dict[str, object]],
) -> UUID:
    statement = pg_insert(Transcript).values(
        user_id=user_id,
        content_id=content_id,
        language=language,
        provider=provider,
    ).on_conflict_do_update(
        index_elements=[Transcript.content_id, Transcript.user_id],
        set_={"language": language, "provider": provider, "updated_at": func.now()},
    ).returning(Transcript.id)
    transcript_id = await session.scalar(statement)
    if transcript_id is None:
        raise RuntimeError("Failed to save transcript.")
    await session.execute(
        delete(TranscriptSegment).where(
            TranscriptSegment.transcript_id == transcript_id,
            TranscriptSegment.user_id == user_id,
        )
    )
    rows = [
        {
            "transcript_id": transcript_id,
            "user_id": user_id,
            "segment_index": index,
            "text": str(segment["text"]),
            "start_seconds": float(segment["start_seconds"]),
            "duration_seconds": float(segment["duration_seconds"]) if segment.get("duration_seconds") is not None else None,
        }
        for index, segment in enumerate(segments)
    ]
    for offset in range(0, len(rows), SEGMENT_INSERT_BATCH_SIZE):
        await session.execute(insert(TranscriptSegment).values(rows[offset:offset + SEGMENT_INSERT_BATCH_SIZE]))
    await session.execute(
        update(ContentItem)
        .where(ContentItem.id == content_id, ContentItem.user_id == user_id)
        .values(processing_status="ready")
    )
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
