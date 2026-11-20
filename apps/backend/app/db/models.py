from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Column,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    Table,
    Text,
    UniqueConstraint,
    Uuid,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base

# Supabase Auth owns this table. The lightweight metadata entry resolves the FK
# without asking Alembic to create or alter anything in the protected auth schema.
Table("users", Base.metadata, Column("id", Uuid(as_uuid=True), primary_key=True), schema="auth", info={"managed_by_supabase": True})


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class Profile(TimestampMixin, Base):
    __tablename__ = "profiles"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("auth.users.id", ondelete="CASCADE"), primary_key=True)
    display_name: Mapped[str | None] = mapped_column(String(120))
    avatar_url: Mapped[str | None] = mapped_column(String(2048))

    preferences: Mapped[UserPreference | None] = relationship(back_populates="profile", cascade="all, delete-orphan")


class UserPreference(TimestampMixin, Base):
    __tablename__ = "user_preferences"
    __table_args__ = (
        CheckConstraint("default_summary_type IN ('quick', 'detailed', 'transcript')", name="ck_user_preferences_summary_type"),
        CheckConstraint("default_export_format IN ('markdown', 'txt', 'obsidian', 'notion')", name="ck_user_preferences_export_format"),
        CheckConstraint("default_tab IN ('summary', 'transcript', 'notes', 'chat')", name="ck_user_preferences_default_tab"),
        CheckConstraint("obsidian_tag_style IN ('camelCase', 'hyphenated', 'spaced')", name="ck_user_preferences_obsidian_tag_style"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("profiles.id", ondelete="CASCADE"), primary_key=True)
    default_summary_type: Mapped[str] = mapped_column(String(24), nullable=False, server_default=text("'detailed'"))
    default_export_format: Mapped[str] = mapped_column(String(16), nullable=False, server_default=text("'markdown'"))
    language: Mapped[str | None] = mapped_column(String(35))
    auto_open_youtube: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"))
    default_tab: Mapped[str] = mapped_column(String(24), nullable=False, server_default=text("'summary'"))
    obsidian_vault_path: Mapped[str] = mapped_column(String(255), nullable=False, server_default=text("'Knowledge/Noetix-Sync'"))
    obsidian_timestamps: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"))
    obsidian_metadata: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"))
    obsidian_tag_style: Mapped[str] = mapped_column(String(24), nullable=False, server_default=text("'hyphenated'"))
    ai_training_opt_out: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"))
    telemetry_sharing: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("false"))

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
        CheckConstraint("source_type IN ('youtube', 'webpage')", name="ck_content_items_source_type"),
        CheckConstraint("(source_type = 'youtube' AND source_id ~ '^[A-Za-z0-9_-]{11}$') OR (source_type = 'webpage' AND source_id ~ '^[a-f0-9]{64}$')", name="ck_content_items_source_id"),
        CheckConstraint("processing_status IN ('new', 'processing', 'ready', 'failed')", name="ck_content_items_processing_status"),
        CheckConstraint("duration_seconds IS NULL OR duration_seconds >= 0", name="ck_content_items_duration_nonnegative"),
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
    duration_seconds: Mapped[int | None] = mapped_column(Integer)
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


class Highlight(TimestampMixin, Base):
    __tablename__ = "highlights"
    __table_args__ = (
        CheckConstraint("end_seconds IS NULL OR (start_seconds IS NOT NULL AND end_seconds >= start_seconds)", name="ck_highlights_time_order"),
        ForeignKeyConstraint(["content_id", "user_id"], ["content_items.id", "content_items.user_id"], ondelete="CASCADE", name="fk_highlights_content_owner"),
        Index("ix_highlights_user_content_created", "user_id", "content_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    content_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    selected_text: Mapped[str] = mapped_column(Text, nullable=False)
    note: Mapped[str | None] = mapped_column(Text)
    start_seconds: Mapped[float | None] = mapped_column()
    end_seconds: Mapped[float | None] = mapped_column()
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
    messages: Mapped[list[ChatMessage]] = relationship(back_populates="conversation", cascade="all, delete-orphan", order_by="ChatMessage.created_at")


class ChatMessage(Base):
    __tablename__ = "messages"
    __table_args__ = (
        CheckConstraint("role IN ('user', 'assistant')", name="ck_messages_role"),
        ForeignKeyConstraint(["conversation_id", "user_id"], ["conversations.id", "conversations.user_id"], ondelete="CASCADE", name="fk_messages_conversation_owner"),
        Index("ix_messages_user_conversation_created", "user_id", "conversation_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    conversation_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)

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
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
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
