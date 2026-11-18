"""add webpage content and persistent highlight anchors

Revision ID: c18a5b9d4e72
Revises: a64e9b2c0715
"""
from alembic import op
import sqlalchemy as sa


revision = "c18a5b9d4e72"
down_revision = "a64e9b2c0715"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("ck_content_items_youtube_only", "content_items", type_="check")
    op.drop_constraint("ck_content_items_youtube_id", "content_items", type_="check")
    op.alter_column("content_items", "source_id", existing_type=sa.String(length=11), type_=sa.String(length=64), existing_nullable=False)
    op.create_check_constraint("ck_content_items_source_type", "content_items", "source_type IN ('youtube', 'webpage')")
    op.create_check_constraint("ck_content_items_source_id", "content_items", "(source_type = 'youtube' AND source_id ~ '^[A-Za-z0-9_-]{11}$') OR (source_type = 'webpage' AND source_id ~ '^[a-f0-9]{64}$')")

    op.create_table(
        "webpage_contents",
        sa.Column("content_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("extracted_text", sa.Text(), nullable=False),
        sa.Column("text_sha256", sa.String(length=64), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["content_id", "user_id"], ["content_items.id", "content_items.user_id"], name="fk_webpage_contents_content_owner", ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("content_id", name="pk_webpage_contents"),
    )
    op.create_index("ix_webpage_contents_user_content", "webpage_contents", ["user_id", "content_id"])

    op.add_column("summaries", sa.Column("scope", sa.String(length=16), server_default="page", nullable=False))
    op.add_column("summaries", sa.Column("selected_text", sa.Text(), nullable=True))
    op.add_column("summaries", sa.Column("source_hash", sa.String(length=64), nullable=True))
    op.create_check_constraint("ck_summaries_scope", "summaries", "scope IN ('page', 'selection')")
    op.add_column("highlights", sa.Column("color", sa.String(length=12), server_default="yellow", nullable=False))
    op.add_column("highlights", sa.Column("anchor_data", sa.JSON(), nullable=True))

    op.execute("ALTER TABLE public.webpage_contents ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE public.webpage_contents FORCE ROW LEVEL SECURITY")
    op.execute("CREATE POLICY noetix_owner_webpage_contents ON public.webpage_contents FOR ALL TO noetix_runtime USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id)")
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON public.webpage_contents TO noetix_runtime")


def downgrade() -> None:
    op.execute("DELETE FROM public.content_items WHERE source_type = 'webpage'")
    op.execute("DROP POLICY IF EXISTS noetix_owner_webpage_contents ON public.webpage_contents")
    op.execute("ALTER TABLE public.webpage_contents NO FORCE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE public.webpage_contents DISABLE ROW LEVEL SECURITY")
    op.execute("REVOKE ALL ON public.webpage_contents FROM noetix_runtime")
    op.drop_column("highlights", "anchor_data")
    op.drop_column("highlights", "color")
    op.drop_constraint("ck_summaries_scope", "summaries", type_="check")
    op.drop_column("summaries", "selected_text")
    op.drop_column("summaries", "source_hash")
    op.drop_column("summaries", "scope")
    op.drop_index("ix_webpage_contents_user_content", table_name="webpage_contents")
    op.drop_table("webpage_contents")
    op.drop_constraint("ck_content_items_source_id", "content_items", type_="check")
    op.drop_constraint("ck_content_items_source_type", "content_items", type_="check")
    op.alter_column("content_items", "source_id", existing_type=sa.String(length=64), type_=sa.String(length=11), existing_nullable=False)
    op.create_check_constraint("ck_content_items_youtube_only", "content_items", "source_type = 'youtube'")
    op.create_check_constraint("ck_content_items_youtube_id", "content_items", "source_id ~ '^[A-Za-z0-9_-]{11}$'")
