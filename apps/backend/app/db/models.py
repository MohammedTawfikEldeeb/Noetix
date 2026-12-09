from __future__ import annotations

import uuid
from datetime import datetime

from decimal import Decimal

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    Column,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Identity,
    Index,
    Integer,
    Numeric,
    String,
    Table,
    Text,
    UniqueConstraint,
    Uuid,
    func,
    text,
)
from pgvector.sqlalchemy import Vector
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base

# multilingual-e5-large
EMBEDDING_DIMENSIONS = 1024

# Supabase Auth owns this table. The lightweight metadata entry resolves the FK
# without asking Alembic to create or alter anything in the protected auth schema.
Table("users", Base.metadata, Column("id", Uuid(as_uuid=True), primary_key=True), schema="auth", info={"managed_by_supabase": True})


# The slide themes of packages/slides (app/schemas/decks.py lists them for the API).
SLIDE_THEMES_SQL = "('aurora', 'editorial', 'bold', 'swiss', 'sunset', 'notebook', 'forest', 'ocean', 'terminal', 'royal')"


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class Profile(TimestampMixin, Base):
    __tablename__ = "profiles"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("auth.users.id", ondelete="CASCADE"), primary_key=True)
    display_name: Mapped[str | None] = mapped_column(String(120))
    welcome_email_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # NULL until the first request: usage carried over from a deleted account is applied then.
    usage_restored_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    preferences: Mapped[UserPreference | None] = relationship(back_populates="profile", cascade="all, delete-orphan")


class UserPreference(TimestampMixin, Base):
    __tablename__ = "user_preferences"
    __table_args__ = (
        # Videos and webpages have separate styles: "transcript" is a
        # timestamp-by-timestamp breakdown, which a webpage cannot support.
        CheckConstraint("video_summary_type IN ('quick', 'detailed', 'transcript')", name="ck_user_preferences_video_summary_type"),
        CheckConstraint("webpage_summary_type IN ('quick', 'detailed')", name="ck_user_preferences_webpage_summary_type"),
        CheckConstraint("default_tab IN ('summary', 'transcript', 'notes', 'chat')", name="ck_user_preferences_default_tab"),
        CheckConstraint(f"slide_theme IS NULL OR slide_theme IN {SLIDE_THEMES_SQL}", name="ck_user_preferences_slide_theme"),
        CheckConstraint("slide_length IN ('short', 'standard', 'detailed')", name="ck_user_preferences_slide_length"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("profiles.id", ondelete="CASCADE"), primary_key=True)
    video_summary_type: Mapped[str] = mapped_column(String(24), nullable=False, server_default=text("'detailed'"))
    webpage_summary_type: Mapped[str] = mapped_column(String(24), nullable=False, server_default=text("'detailed'"))
    language: Mapped[str | None] = mapped_column(String(35))
    auto_open_youtube: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"))
    default_tab: Mapped[str] = mapped_column(String(24), nullable=False, server_default=text("'summary'"))
    # NULL until the user picks a slide theme: the first "Make slides" shows the style picker.
    slide_theme: Mapped[str | None] = mapped_column(String(32))
    slide_length: Mapped[str] = mapped_column(String(16), nullable=False, server_default=text("'standard'"))

    profile: Mapped[Profile] = relationship(back_populates="preferences")


class IntegrationConnection(TimestampMixin, Base):
    __tablename__ = "integration_connections"
    __table_args__ = (
        CheckConstraint("provider IN ('notion')", name="ck_integration_connections_provider"),
        CheckConstraint("status IN ('active', 'disconnected')", name="ck_integration_connections_status"),
        UniqueConstraint("user_id", "provider", name="uq_integration_connections_user_provider"),
        Index("ix_integration_connections_user_provider", "user_id", "provider"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("profiles.id", ondelete="CASCADE"), nullable=False)
    provider: Mapped[str] = mapped_column(String(32), nullable=False, server_default=text("'notion'"))
    provider_account_id: Mapped[str] = mapped_column(String(255), nullable=False)
    workspace_name: Mapped[str | None] = mapped_column(String(255))
    target_page_id: Mapped[str | None] = mapped_column(String(255))
    target_page_name: Mapped[str | None] = mapped_column(String(255))
    encrypted_access_token: Mapped[str] = mapped_column(Text, nullable=False)
    encrypted_refresh_token: Mapped[str | None] = mapped_column(Text)
    token_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    scopes: Mapped[list[str]] = mapped_column(JSON, nullable=False, server_default=text("'[]'"))
    status: Mapped[str] = mapped_column(String(16), nullable=False, server_default=text("'active'"))
    connected_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class ContentItem(TimestampMixin, Base):
    __tablename__ = "content_items"
    __table_args__ = (
        CheckConstraint("source_type IN ('youtube', 'webpage', 'pdf')", name="ck_content_items_source_type"),
        CheckConstraint("(source_type = 'youtube' AND source_id ~ '^[A-Za-z0-9_-]{11}$') OR (source_type IN ('webpage', 'pdf') AND source_id ~ '^[a-f0-9]{64}$')", name="ck_content_items_source_id"),
        CheckConstraint("processing_status IN ('new', 'processing', 'ready', 'failed')", name="ck_content_items_processing_status"),
        UniqueConstraint("id", "user_id", name="uq_content_items_id_user"),
        UniqueConstraint("user_id", "source_type", "source_id", name="uq_content_items_user_source"),
        Index("ix_content_items_user_updated", "user_id", "updated_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("profiles.id", ondelete="CASCADE"), nullable=False)
    source_type: Mapped[str] = mapped_column(String(16), nullable=False, server_default=text("'youtube'"))
    source_id: Mapped[str] = mapped_column(String(64), nullable=False)
    source_url: Mapped[str] = mapped_column(Text, nullable=False)
    title: Mapped[str] = mapped_column(String(500), nullable=False)
    author: Mapped[str | None] = mapped_column(String(255))
    processing_status: Mapped[str] = mapped_column(String(16), nullable=False, server_default=text("'new'"))


class WebPageContent(Base):
    __tablename__ = "webpage_contents"
    __table_args__ = (
        ForeignKeyConstraint(["content_id", "user_id"], ["content_items.id", "content_items.user_id"], ondelete="CASCADE", name="fk_webpage_contents_content_owner"),
        Index("ix_webpage_contents_user_content", "user_id", "content_id"),
    )

    content_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    extracted_text: Mapped[str] = mapped_column(Text, nullable=False)
    text_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False)


class PdfContent(Base):
    """A PDF's extracted text and its retrieval-index state.

    `extracted_text` holds the pages joined with form feeds (`\\f`), so page numbers survive.
    Small PDFs are used whole, like a webpage; large ones are also chunked and embedded into
    `content_chunks` for retrieval.
    """

    __tablename__ = "pdf_contents"
    __table_args__ = (
        CheckConstraint("size_class IN ('small', 'large')", name="ck_pdf_contents_size_class"),
        CheckConstraint("index_status IN ('none', 'indexing', 'ready', 'failed')", name="ck_pdf_contents_index_status"),
        CheckConstraint("page_count > 0", name="ck_pdf_contents_page_count_positive"),
        CheckConstraint("file_size_bytes IS NULL OR file_size_bytes > 0", name="ck_pdf_contents_file_size_positive"),
        ForeignKeyConstraint(["content_id", "user_id"], ["content_items.id", "content_items.user_id"], ondelete="CASCADE", name="fk_pdf_contents_content_owner"),
        Index("ix_pdf_contents_user_content", "user_id", "content_id"),
    )

    content_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    file_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    page_count: Mapped[int] = mapped_column(Integer, nullable=False)
    extracted_text: Mapped[str] = mapped_column(Text, nullable=False)
    text_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    outline: Mapped[list[dict[str, object]]] = mapped_column(JSON, nullable=False, server_default=text("'[]'"))
    size_class: Mapped[str] = mapped_column(String(8), nullable=False)
    index_status: Mapped[str] = mapped_column(String(12), nullable=False, server_default=text("'none'"))
    index_error: Mapped[str | None] = mapped_column(String(500))
    embedding_model: Mapped[str | None] = mapped_column(String(128))
    indexed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    storage_key: Mapped[str | None] = mapped_column(String(255))
    file_size_bytes: Mapped[int | None] = mapped_column(BigInteger)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False)


class ContentChunk(Base):
    """One retrieval chunk of a large document, with its embedding."""

    __tablename__ = "content_chunks"
    __table_args__ = (
        CheckConstraint("chunk_index >= 0", name="ck_content_chunks_index_nonnegative"),
        CheckConstraint("page_start >= 1 AND page_end >= page_start", name="ck_content_chunks_pages"),
        ForeignKeyConstraint(["content_id", "user_id"], ["content_items.id", "content_items.user_id"], ondelete="CASCADE", name="fk_content_chunks_content_owner"),
        UniqueConstraint("content_id", "chunk_index", name="uq_content_chunks_content_index"),
        # Searches are always scoped to one document, so they scan its chunks exactly via this
        # index; a global ANN index would only lose recall under the per-document filter.
        Index("ix_content_chunks_user_content", "user_id", "content_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    content_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    chunk_index: Mapped[int] = mapped_column(Integer, nullable=False)
    page_start: Mapped[int] = mapped_column(Integer, nullable=False)
    page_end: Mapped[int] = mapped_column(Integer, nullable=False)
    section_title: Mapped[str | None] = mapped_column(String(300))
    text: Mapped[str] = mapped_column(Text, nullable=False)
    token_count: Mapped[int] = mapped_column(Integer, nullable=False)
    embedding: Mapped[list[float] | None] = mapped_column(Vector(EMBEDDING_DIMENSIONS))


class SummaryPartNote(Base):
    """Map-step notes of a long document summary, reused when only the style or language changes."""

    __tablename__ = "summary_part_notes"
    __table_args__ = (
        CheckConstraint("part_index >= 0", name="ck_summary_part_notes_index_nonnegative"),
        ForeignKeyConstraint(["content_id", "user_id"], ["content_items.id", "content_items.user_id"], ondelete="CASCADE", name="fk_summary_part_notes_content_owner"),
        Index("ix_summary_part_notes_user_content", "user_id", "content_id"),
    )

    content_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    text_sha256: Mapped[str] = mapped_column(String(64), primary_key=True)
    part_index: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    label: Mapped[str] = mapped_column(String(300), nullable=False)
    notes: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class Transcript(TimestampMixin, Base):
    __tablename__ = "transcripts"
    __table_args__ = (
        UniqueConstraint("id", "user_id", name="uq_transcripts_id_user"),
        UniqueConstraint("content_id", "user_id", name="uq_transcripts_content_user"),
        ForeignKeyConstraint(["content_id", "user_id"], ["content_items.id", "content_items.user_id"], ondelete="CASCADE", name="fk_transcripts_content_owner"),
        Index("ix_transcripts_user_created", "user_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    content_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    language: Mapped[str | None] = mapped_column(String(35))
    provider: Mapped[str | None] = mapped_column(String(64))
    segments: Mapped[list[TranscriptSegment]] = relationship(back_populates="transcript", cascade="all, delete-orphan", order_by="TranscriptSegment.segment_index")


class TranscriptSegment(Base):
    __tablename__ = "transcript_segments"
    __table_args__ = (
        CheckConstraint("segment_index >= 0", name="ck_transcript_segments_index_nonnegative"),
        CheckConstraint("start_seconds >= 0", name="ck_transcript_segments_start_nonnegative"),
        CheckConstraint("duration_seconds IS NULL OR duration_seconds >= 0", name="ck_transcript_segments_duration_nonnegative"),
        ForeignKeyConstraint(["transcript_id", "user_id"], ["transcripts.id", "transcripts.user_id"], ondelete="CASCADE", name="fk_transcript_segments_transcript_owner"),
        Index("ix_transcript_segments_user_transcript", "user_id", "transcript_id"),
    )

    transcript_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    segment_index: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    start_seconds: Mapped[float] = mapped_column(nullable=False)
    duration_seconds: Mapped[float | None] = mapped_column()

    transcript: Mapped[Transcript] = relationship(back_populates="segments")


class Summary(Base):
    __tablename__ = "summaries"
    __table_args__ = (
        CheckConstraint("summary_type IN ('quick', 'detailed', 'transcript')", name="ck_summaries_type"),
        CheckConstraint("scope IN ('page', 'selection')", name="ck_summaries_scope"),
        CheckConstraint("version > 0", name="ck_summaries_version_positive"),
        ForeignKeyConstraint(["content_id", "user_id"], ["content_items.id", "content_items.user_id"], ondelete="CASCADE", name="fk_summaries_content_owner"),
        UniqueConstraint("content_id", "summary_type", "version", name="uq_summaries_content_type_version"),
        Index("ix_summaries_user_content_created", "user_id", "content_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    content_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    summary_type: Mapped[str] = mapped_column(String(24), nullable=False, server_default=text("'detailed'"))
    version: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("1"))
    summary_text: Mapped[str] = mapped_column(Text, nullable=False)
    output_language: Mapped[str | None] = mapped_column(String(35))
    scope: Mapped[str] = mapped_column(String(16), nullable=False, server_default=text("'page'"))
    selected_text: Mapped[str | None] = mapped_column(Text)
    source_hash: Mapped[str | None] = mapped_column(String(64))
    model: Mapped[str | None] = mapped_column(String(128))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class Note(TimestampMixin, Base):
    __tablename__ = "notes"
    __table_args__ = (
        CheckConstraint("start_seconds IS NULL OR start_seconds >= 0", name="ck_notes_start_seconds_nonnegative"),
        ForeignKeyConstraint(["content_id", "user_id"], ["content_items.id", "content_items.user_id"], ondelete="CASCADE", name="fk_notes_content_owner"),
        Index("ix_notes_user_content_created", "user_id", "content_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    content_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    start_seconds: Mapped[float | None] = mapped_column()
    source_text: Mapped[str | None] = mapped_column(Text)
    instruction: Mapped[str | None] = mapped_column(Text)


class SlideDeck(TimestampMixin, Base):
    """A slide deck made from a library item. `slides` is the list of slides in the shared
    schema (packages/slides, app/schemas/decks.py); `revision` rises with every saved change."""

    __tablename__ = "slide_decks"
    __table_args__ = (
        CheckConstraint("revision > 0", name="ck_slide_decks_revision_positive"),
        CheckConstraint("rewrites_used >= 0", name="ck_slide_decks_rewrites_nonnegative"),
        CheckConstraint("dir IN ('ltr', 'rtl')", name="ck_slide_decks_dir"),
        CheckConstraint(f"theme IN {SLIDE_THEMES_SQL}", name="ck_slide_decks_theme"),
        CheckConstraint("jsonb_typeof(slides) = 'array'", name="ck_slide_decks_slides_array"),
        ForeignKeyConstraint(["content_id", "user_id"], ["content_items.id", "content_items.user_id"], ondelete="CASCADE", name="fk_slide_decks_content_owner"),
        UniqueConstraint("id", "user_id", name="uq_slide_decks_id_user"),
        Index("ix_slide_decks_user_content_updated", "user_id", "content_id", "updated_at"),
        Index("ix_slide_decks_user_updated", "user_id", "updated_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    content_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    language: Mapped[str] = mapped_column(String(35), nullable=False)
    dir: Mapped[str] = mapped_column(String(3), nullable=False)
    theme: Mapped[str] = mapped_column(String(32), nullable=False)
    schema_version: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("1"))
    slides: Mapped[list] = mapped_column(JSONB, nullable=False)
    labels: Mapped[dict] = mapped_column(JSONB, nullable=False)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("1"))
    model: Mapped[str | None] = mapped_column(String(128))
    rewrites_used: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))


class SlideDeckRevision(Base):
    """A snapshot of a deck, kept so a change can be undone later (the last 20 per deck)."""

    __tablename__ = "slide_deck_revisions"
    __table_args__ = (
        CheckConstraint("reason IN ('generated', 'edit', 'rewrite', 'restore')", name="ck_slide_deck_revisions_reason"),
        ForeignKeyConstraint(["deck_id", "user_id"], ["slide_decks.id", "slide_decks.user_id"], ondelete="CASCADE", name="fk_slide_deck_revisions_deck_owner"),
        Index("ix_slide_deck_revisions_user", "user_id"),
    )

    deck_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    revision: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    theme: Mapped[str] = mapped_column(String(32), nullable=False)
    slides: Mapped[list] = mapped_column(JSONB, nullable=False)
    reason: Mapped[str] = mapped_column(String(16), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class Highlight(TimestampMixin, Base):
    __tablename__ = "highlights"
    __table_args__ = (
        ForeignKeyConstraint(["content_id", "user_id"], ["content_items.id", "content_items.user_id"], ondelete="CASCADE", name="fk_highlights_content_owner"),
        Index("ix_highlights_user_content_created", "user_id", "content_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    content_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    selected_text: Mapped[str] = mapped_column(Text, nullable=False)
    color: Mapped[str] = mapped_column(String(12), nullable=False, server_default=text("'yellow'"))
    anchor_data: Mapped[dict | None] = mapped_column(JSON)


class Conversation(TimestampMixin, Base):
    __tablename__ = "conversations"
    __table_args__ = (
        ForeignKeyConstraint(["content_id", "user_id"], ["content_items.id", "content_items.user_id"], ondelete="CASCADE", name="fk_conversations_content_owner"),
        UniqueConstraint("id", "user_id", name="uq_conversations_id_user"),
        Index("ix_conversations_user_updated", "user_id", "updated_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    content_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False, server_default=text("'Video chat'"))
    messages: Mapped[list[ChatMessage]] = relationship(back_populates="conversation", cascade="all, delete-orphan", order_by="ChatMessage.seq")


class ChatMessage(Base):
    __tablename__ = "messages"
    __table_args__ = (
        CheckConstraint("role IN ('user', 'assistant')", name="ck_messages_role"),
        ForeignKeyConstraint(["conversation_id", "user_id"], ["conversations.id", "conversations.user_id"], ondelete="CASCADE", name="fk_messages_conversation_owner"),
        Index("ix_messages_user_conversation_seq", "user_id", "conversation_id", "seq"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    conversation_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    # Insertion order. created_at is the transaction start, so a question and its answer
    # saved together share it exactly; seq is what orders a conversation.
    seq: Mapped[int] = mapped_column(BigInteger, Identity(always=False), nullable=False)

    conversation: Mapped[Conversation] = relationship(back_populates="messages")


class Export(TimestampMixin, Base):
    __tablename__ = "exports"
    __table_args__ = (
        CheckConstraint("destination IN ('markdown', 'txt', 'obsidian', 'notion')", name="ck_exports_destination"),
        CheckConstraint("content_type IN ('summary', 'transcript', 'notes', 'highlights', 'all')", name="ck_exports_content_type"),
        CheckConstraint("status IN ('pending', 'succeeded', 'failed')", name="ck_exports_status"),
        ForeignKeyConstraint(["content_id", "user_id"], ["content_items.id", "content_items.user_id"], ondelete="CASCADE", name="fk_exports_content_owner"),
        Index("ix_exports_user_created", "user_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    # Direct owner FK: content_id is optional (an Obsidian export of an unsaved item), and a
    # composite FK with a NULL column is not enforced, so it alone would not cascade.
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("profiles.id", ondelete="CASCADE", name="fk_exports_user"), nullable=False)
    content_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True))
    destination: Mapped[str] = mapped_column(String(16), nullable=False)
    content_type: Mapped[str] = mapped_column(String(16), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, server_default=text("'pending'"))
    external_url: Mapped[str | None] = mapped_column(Text)


class UsageEvent(Base):
    __tablename__ = "usage_events"
    __table_args__ = (
        CheckConstraint("quantity > 0", name="ck_usage_events_quantity_positive"),
        Index("ix_usage_events_user_type_created", "user_id", "event_type", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("profiles.id", ondelete="CASCADE"), nullable=False)
    event_type: Mapped[str] = mapped_column(String(64), nullable=False)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("1"))
    request_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    # AI metering. model_id is deliberately not a FK so history survives a model being removed.
    route: Mapped[str | None] = mapped_column(String(32))
    model_id: Mapped[str | None] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(16), nullable=False, server_default=text("'completed'"))
    tier: Mapped[str] = mapped_column(String(16), nullable=False, server_default=text("'basic'"))
    input_tokens: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))
    output_tokens: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))
    cache_read_tokens: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))
    cache_write_tokens: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))
    provider_cost_egp: Mapped[Decimal] = mapped_column(Numeric(18, 8), nullable=False, server_default=text("0"))


class BillingSetting(Base):
    """Numeric tunables so they change without a deploy.

    `egp_per_usd` is owned by the FX service (app.services.billing.fx): it holds the last live
    rate it fetched, and the catalog only seeds it when the row does not exist yet.
    """

    __tablename__ = "billing_settings"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[Decimal] = mapped_column(Numeric(18, 6), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False)


class AiModel(TimestampMixin, Base):
    __tablename__ = "ai_models"
    __table_args__ = (
        CheckConstraint("tier IN ('basic', 'advanced', 'deep')", name="ck_ai_models_tier"),
        CheckConstraint(
            "input_cost_per_million >= 0 AND output_cost_per_million >= 0 "
            "AND cache_read_cost_per_million >= 0 AND cache_write_cost_per_million >= 0",
            name="ck_ai_models_costs_non_negative",
        ),
        # An unpriced model would be free to run, so it cannot be switched on.
        CheckConstraint(
            "NOT is_active OR (input_cost_per_million > 0 AND output_cost_per_million > 0)",
            name="ck_ai_models_active_requires_pricing",
        ),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    display_name: Mapped[str] = mapped_column(String(80), nullable=False)
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    provider_model_id: Mapped[str] = mapped_column(String(128), nullable=False)
    description: Mapped[str | None] = mapped_column(String(240))
    context_window: Mapped[int | None] = mapped_column(Integer)
    max_output_tokens: Mapped[int | None] = mapped_column(Integer)
    input_cost_per_million: Mapped[Decimal] = mapped_column(Numeric(14, 6), nullable=False, server_default=text("0"))
    output_cost_per_million: Mapped[Decimal] = mapped_column(Numeric(14, 6), nullable=False, server_default=text("0"))
    cache_read_cost_per_million: Mapped[Decimal] = mapped_column(Numeric(14, 6), nullable=False, server_default=text("0"))
    cache_write_cost_per_million: Mapped[Decimal] = mapped_column(Numeric(14, 6), nullable=False, server_default=text("0"))
    capabilities: Mapped[list] = mapped_column(JSON, nullable=False, server_default=text("'[]'"))
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("false"))
    # basic / advanced / deep. Each tier is metered by its own per-plan quota, because one
    # summary costs 0.03 EGP on the cheapest model and 16.6 EGP on the most expensive.
    tier: Mapped[str] = mapped_column(String(16), nullable=False, server_default=text("'basic'"))
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))


class Plan(TimestampMixin, Base):
    __tablename__ = "plans"
    __table_args__ = (
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    name: Mapped[str] = mapped_column(String(48), nullable=False)
    description: Mapped[str | None] = mapped_column(String(240))
    price_usd_monthly: Mapped[Decimal | None] = mapped_column(Numeric(8, 2))
    # {quota_key: {"limit": int | null, "period": "day" | "week" | "month" | "total"}}.
    # A null limit means unlimited; 0 means the feature is not included in the plan.
    limits: Mapped[dict] = mapped_column(JSON, nullable=False, server_default=text("'{}'"))
    features: Mapped[dict] = mapped_column(JSON, nullable=False, server_default=text("'{}'"))
    badge: Mapped[str | None] = mapped_column(String(24))
    default_model_id: Mapped[str | None] = mapped_column(String(64), ForeignKey("ai_models.id", ondelete="SET NULL"))
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"))


class PlanModel(Base):
    __tablename__ = "plan_models"

    plan_id: Mapped[str] = mapped_column(String(32), ForeignKey("plans.id", ondelete="CASCADE"), primary_key=True)
    model_id: Mapped[str] = mapped_column(String(64), ForeignKey("ai_models.id", ondelete="CASCADE"), primary_key=True)


class Subscription(TimestampMixin, Base):
    """Payment-provider-agnostic. A user with no row is on the free plan."""

    __tablename__ = "subscriptions"
    __table_args__ = (
        CheckConstraint("status IN ('active', 'past_due', 'cancelled', 'expired')", name="ck_subscriptions_status"),
        Index("ix_subscriptions_provider_customer", "provider", "provider_customer_id"),
        # One membership can belong to one user only.
        Index(
            "uq_subscriptions_provider_subscription", "provider", "provider_subscription_id",
            unique=True, postgresql_where=text("provider_subscription_id IS NOT NULL"),
        ),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("profiles.id", ondelete="CASCADE"), primary_key=True)
    plan_id: Mapped[str] = mapped_column(String(32), ForeignKey("plans.id"), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, server_default=text("'active'"))
    current_period_start: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    current_period_end: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    cancel_at_period_end: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("false"))
    provider: Mapped[str | None] = mapped_column(String(32))
    provider_subscription_id: Mapped[str | None] = mapped_column(String(128))
    provider_customer_id: Mapped[str | None] = mapped_column(String(64))
    provider_manage_url: Mapped[str | None] = mapped_column(String(500))


class FeatureUsage(Base):
    """How much of one quota a user has spent in one period.

    One row per (user, quota key, period start): a new period simply means a new row, so a
    reset needs no scheduler and history stays readable. `period_start` is derived from the
    plan's period for that key (see `quotas.period_start_for`), never stored by the caller.
    Quotas backed by stored rows (highlights, notes) are counted from those tables instead and
    have no row here.
    """

    __tablename__ = "feature_usage"
    __table_args__ = (
        CheckConstraint("used >= 0", name="ck_feature_usage_used_non_negative"),
        Index("ix_feature_usage_user_key", "user_id", "key"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("profiles.id", ondelete="CASCADE"), primary_key=True
    )
    key: Mapped[str] = mapped_column(String(32), primary_key=True)
    period_start: Mapped[datetime] = mapped_column(DateTime(timezone=True), primary_key=True)
    used: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class ProviderEvent(Base):
    """One payment-provider webhook delivery. The provider's delivery id is the key, so a retry is a no-op."""

    __tablename__ = "provider_events"
    __table_args__ = (
        CheckConstraint("status IN ('received', 'applied', 'ignored', 'failed')", name="ck_provider_events_status"),
        Index("ix_provider_events_received", "received_at"),
    )

    provider: Mapped[str] = mapped_column(String(32), primary_key=True)
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    event_type: Mapped[str] = mapped_column(String(64), nullable=False)
    provider_object_id: Mapped[str | None] = mapped_column(String(128))
    user_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("profiles.id", ondelete="SET NULL"))
    status: Mapped[str] = mapped_column(String(16), nullable=False, server_default=text("'received'"))
    payload: Mapped[dict] = mapped_column(JSON, nullable=False)
    error: Mapped[str | None] = mapped_column(String(500))
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class OAuthState(Base):
    __tablename__ = "oauth_states"
    __table_args__ = (
        CheckConstraint("provider = 'notion'", name="ck_oauth_states_provider"),
        Index("ix_oauth_states_expiry", "expires_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("profiles.id", ondelete="CASCADE"), nullable=False)
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    state_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class RevokedAuthSession(Base):
    __tablename__ = "revoked_auth_sessions"
    __table_args__ = (Index("ix_revoked_auth_sessions_expiry", "expires_at"),)

    session_id_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("profiles.id", ondelete="CASCADE"))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class DeletedAccountUsage(Base):
    """Allowances a deleted account had spent, kept until their window ends so that signing up
    again does not reset the free plan (`services/billing/carryover`). Server-only."""

    __tablename__ = "deleted_account_usage"
    __table_args__ = (
        CheckConstraint("used > 0", name="ck_deleted_account_usage_used_positive"),
        Index("ix_deleted_account_usage_expiry", "expires_at"),
    )

    email_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    key: Mapped[str] = mapped_column(String(32), primary_key=True)
    period_start: Mapped[datetime] = mapped_column(DateTime(timezone=True), primary_key=True)
    used: Mapped[int] = mapped_column(Integer, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class AuthRateLimit(Base):
    __tablename__ = "auth_rate_limits"
    __table_args__ = (
        CheckConstraint("request_count > 0", name="ck_auth_rate_limits_positive_count"),
        Index("ix_auth_rate_limits_expiry", "expires_at"),
    )

    bucket_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    window_started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    request_count: Mapped[int] = mapped_column(Integer, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class YoutubeTranscriptCache(Base):
    """One shared copy of a public YouTube transcript, so a video is fetched from the paid
    provider once rather than once per user. Server-only: users never read it directly."""

    __tablename__ = "youtube_transcript_cache"
    __table_args__ = (Index("ix_youtube_transcript_cache_fetched", "fetched_at"),)

    video_id: Mapped[str] = mapped_column(String(11), primary_key=True)
    # The language the client asked for, or '' for the provider's default track.
    language_key: Mapped[str] = mapped_column(String(35), primary_key=True, server_default=text("''"))
    title: Mapped[str | None] = mapped_column(String(500))
    language: Mapped[str | None] = mapped_column(String(35))
    segments: Mapped[list] = mapped_column(JSON, nullable=False)
    source_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
