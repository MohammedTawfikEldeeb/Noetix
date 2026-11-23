"""add shared youtube transcript cache

Revision ID: d1f4a8c2e6b3
Revises: b2e74c9a0d31
"""
from alembic import op
import sqlalchemy as sa

revision = "d1f4a8c2e6b3"
down_revision = "b2e74c9a0d31"
branch_labels = None
depends_on = None

SYSTEM_ONLY = "COALESCE(current_setting('request.jwt.claims', true), '{}')::jsonb ->> 'role' = 'noetix_system'"


def upgrade() -> None:
    op.create_table(
        "youtube_transcript_cache",
        sa.Column("video_id", sa.String(length=11), nullable=False),
        sa.Column("language_key", sa.String(length=35), server_default=sa.text("''"), nullable=False),
        sa.Column("title", sa.String(length=500), nullable=True),
        sa.Column("language", sa.String(length=35), nullable=True),
        sa.Column("segments", sa.JSON(), nullable=False),
        sa.Column("source_hash", sa.String(length=64), nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("video_id", "language_key"),
    )
    op.create_index("ix_youtube_transcript_cache_fetched", "youtube_transcript_cache", ["fetched_at"], unique=False)
    op.execute("ALTER TABLE public.youtube_transcript_cache ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE public.youtube_transcript_cache FORCE ROW LEVEL SECURITY")
    op.execute(
        "CREATE POLICY noetix_system_youtube_transcript_cache ON public.youtube_transcript_cache "
        f"FOR ALL TO noetix_runtime USING ({SYSTEM_ONLY}) WITH CHECK ({SYSTEM_ONLY})"
    )
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON public.youtube_transcript_cache TO noetix_runtime")


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS noetix_system_youtube_transcript_cache ON public.youtube_transcript_cache")
    op.execute("REVOKE ALL ON public.youtube_transcript_cache FROM noetix_runtime")
    op.drop_index("ix_youtube_transcript_cache_fetched", table_name="youtube_transcript_cache")
    op.drop_table("youtube_transcript_cache")
