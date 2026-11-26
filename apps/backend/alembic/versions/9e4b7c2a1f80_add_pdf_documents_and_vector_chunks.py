"""add PDF documents, pgvector retrieval chunks and cached summary part notes

Revision ID: 9e4b7c2a1f80
Revises: 7d1b4e9a2c63
"""
from alembic import op
import sqlalchemy as sa
from pgvector.sqlalchemy import Vector


revision = "9e4b7c2a1f80"
down_revision = "7d1b4e9a2c63"
branch_labels = None
depends_on = None

USER_TABLES = ("pdf_contents", "content_chunks", "summary_part_notes")


def upgrade() -> None:
    # Supabase keeps extensions in their own schema. The runtime role's search_path does not
    # include it by default, so the `vector` type and `<=>` operator would not resolve.
    op.execute("CREATE SCHEMA IF NOT EXISTS extensions")
    op.execute("CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions")
    op.execute("""
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'noetix_runtime') THEN
                GRANT USAGE ON SCHEMA extensions TO noetix_runtime;
                ALTER ROLE noetix_runtime SET search_path = "$user", public, extensions;
            END IF;
        END
        $$;
    """)
    # This migration's own session needs it too, to create the vector column.
    op.execute("SET LOCAL search_path = \"$user\", public, extensions")

    op.drop_constraint("ck_content_items_source_id", "content_items", type_="check")
    op.drop_constraint("ck_content_items_source_type", "content_items", type_="check")
    op.create_check_constraint("ck_content_items_source_type", "content_items", "source_type IN ('youtube', 'webpage', 'pdf')")
    op.create_check_constraint(
        "ck_content_items_source_id", "content_items",
        "(source_type = 'youtube' AND source_id ~ '^[A-Za-z0-9_-]{11}$') OR (source_type IN ('webpage', 'pdf') AND source_id ~ '^[a-f0-9]{64}$')",
    )

    op.create_table(
        "pdf_contents",
        sa.Column("content_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("file_sha256", sa.String(length=64), nullable=False),
        sa.Column("page_count", sa.Integer(), nullable=False),
        sa.Column("extracted_text", sa.Text(), nullable=False),
        sa.Column("text_sha256", sa.String(length=64), nullable=False),
        sa.Column("outline", sa.JSON(), server_default=sa.text("'[]'"), nullable=False),
        sa.Column("size_class", sa.String(length=8), nullable=False),
        sa.Column("index_status", sa.String(length=12), server_default=sa.text("'none'"), nullable=False),
        sa.Column("index_error", sa.String(length=500), nullable=True),
        sa.Column("embedding_model", sa.String(length=128), nullable=True),
        sa.Column("indexed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("size_class IN ('small', 'large')", name="ck_pdf_contents_size_class"),
        sa.CheckConstraint("index_status IN ('none', 'indexing', 'ready', 'failed')", name="ck_pdf_contents_index_status"),
        sa.CheckConstraint("page_count > 0", name="ck_pdf_contents_page_count_positive"),
        sa.ForeignKeyConstraint(["content_id", "user_id"], ["content_items.id", "content_items.user_id"], name="fk_pdf_contents_content_owner", ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("content_id", name="pk_pdf_contents"),
    )
    op.create_index("ix_pdf_contents_user_content", "pdf_contents", ["user_id", "content_id"])

    op.create_table(
        "content_chunks",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("content_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("chunk_index", sa.Integer(), nullable=False),
        sa.Column("page_start", sa.Integer(), nullable=False),
        sa.Column("page_end", sa.Integer(), nullable=False),
        sa.Column("section_title", sa.String(length=300), nullable=True),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("token_count", sa.Integer(), nullable=False),
        sa.Column("embedding", Vector(1024), nullable=True),
        sa.CheckConstraint("chunk_index >= 0", name="ck_content_chunks_index_nonnegative"),
        sa.CheckConstraint("page_start >= 1 AND page_end >= page_start", name="ck_content_chunks_pages"),
        sa.ForeignKeyConstraint(["content_id", "user_id"], ["content_items.id", "content_items.user_id"], name="fk_content_chunks_content_owner", ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name="pk_content_chunks"),
        sa.UniqueConstraint("content_id", "chunk_index", name="uq_content_chunks_content_index"),
    )
    op.create_index("ix_content_chunks_user_content", "content_chunks", ["user_id", "content_id"])

    op.create_table(
        "summary_part_notes",
        sa.Column("content_id", sa.Uuid(), nullable=False),
        sa.Column("text_sha256", sa.String(length=64), nullable=False),
        sa.Column("part_index", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("label", sa.String(length=300), nullable=False),
        sa.Column("notes", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("part_index >= 0", name="ck_summary_part_notes_index_nonnegative"),
        sa.ForeignKeyConstraint(["content_id", "user_id"], ["content_items.id", "content_items.user_id"], name="fk_summary_part_notes_content_owner", ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("content_id", "text_sha256", "part_index", name="pk_summary_part_notes"),
    )
    op.create_index("ix_summary_part_notes_user_content", "summary_part_notes", ["user_id", "content_id"])

    for table in USER_TABLES:
        op.execute(f"ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE public.{table} FORCE ROW LEVEL SECURITY")
        op.execute(
            f"CREATE POLICY noetix_owner_{table} ON public.{table} FOR ALL TO noetix_runtime "
            "USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id)"
        )
        op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON public.{table} TO noetix_runtime")


def downgrade() -> None:
    op.execute("DELETE FROM public.content_items WHERE source_type = 'pdf'")
    for table in USER_TABLES:
        op.execute(f"DROP POLICY IF EXISTS noetix_owner_{table} ON public.{table}")
        op.execute(f"REVOKE ALL ON public.{table} FROM noetix_runtime")
    op.drop_index("ix_summary_part_notes_user_content", table_name="summary_part_notes")
    op.drop_table("summary_part_notes")
    op.drop_index("ix_content_chunks_user_content", table_name="content_chunks")
    op.drop_table("content_chunks")
    op.drop_index("ix_pdf_contents_user_content", table_name="pdf_contents")
    op.drop_table("pdf_contents")
    op.drop_constraint("ck_content_items_source_id", "content_items", type_="check")
    op.drop_constraint("ck_content_items_source_type", "content_items", type_="check")
    op.create_check_constraint("ck_content_items_source_type", "content_items", "source_type IN ('youtube', 'webpage')")
    op.create_check_constraint(
        "ck_content_items_source_id", "content_items",
        "(source_type = 'youtube' AND source_id ~ '^[A-Za-z0-9_-]{11}$') OR (source_type = 'webpage' AND source_id ~ '^[a-f0-9]{64}$')",
    )
    # The vector extension and the role's search_path are left in place: other objects may use them.
