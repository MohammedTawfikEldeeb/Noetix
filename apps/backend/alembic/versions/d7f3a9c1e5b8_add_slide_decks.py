"""Slide decks made from a library item, their revision snapshots, and the slide preferences.

`slide_decks` holds one deck per row (its slides as JSON, validated by app/schemas/decks.py),
owned through the same composite key as summaries, so deleting the video deletes its decks.
`slide_deck_revisions` keeps the last snapshots of a deck. `user_preferences` gains the
chosen slide theme (NULL until the user has picked one) and the preferred deck length.

Additive: the previous API version ignores all of it.

Revision ID: d7f3a9c1e5b8
Revises: b8d4f1a6c902
Create Date: 2026-12-09 01:00:00.000000
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "d7f3a9c1e5b8"
down_revision = "b8d4f1a6c902"
branch_labels = None
depends_on = None

USER_TABLES = ("slide_decks", "slide_deck_revisions")
THEMES = "('aurora', 'editorial', 'bold', 'swiss', 'sunset', 'notebook')"


def upgrade() -> None:
    op.create_table(
        "slide_decks",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("content_id", sa.Uuid(), nullable=False),
        sa.Column("title", sa.String(length=300), nullable=False),
        sa.Column("language", sa.String(length=35), nullable=False),
        sa.Column("dir", sa.String(length=3), nullable=False),
        sa.Column("theme", sa.String(length=32), nullable=False),
        sa.Column("schema_version", sa.Integer(), server_default=sa.text("1"), nullable=False),
        sa.Column("slides", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("labels", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("revision", sa.Integer(), server_default=sa.text("1"), nullable=False),
        sa.Column("model", sa.String(length=128), nullable=True),
        sa.Column("rewrites_used", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("revision > 0", name="ck_slide_decks_revision_positive"),
        sa.CheckConstraint("rewrites_used >= 0", name="ck_slide_decks_rewrites_nonnegative"),
        sa.CheckConstraint("dir IN ('ltr', 'rtl')", name="ck_slide_decks_dir"),
        sa.CheckConstraint(f"theme IN {THEMES}", name="ck_slide_decks_theme"),
        sa.CheckConstraint("jsonb_typeof(slides) = 'array'", name="ck_slide_decks_slides_array"),
        sa.ForeignKeyConstraint(["content_id", "user_id"], ["content_items.id", "content_items.user_id"], name="fk_slide_decks_content_owner", ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name="pk_slide_decks"),
        sa.UniqueConstraint("id", "user_id", name="uq_slide_decks_id_user"),
    )
    op.create_index("ix_slide_decks_user_content_updated", "slide_decks", ["user_id", "content_id", "updated_at"])
    op.create_index("ix_slide_decks_user_updated", "slide_decks", ["user_id", "updated_at"])

    op.create_table(
        "slide_deck_revisions",
        sa.Column("deck_id", sa.Uuid(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("title", sa.String(length=300), nullable=False),
        sa.Column("theme", sa.String(length=32), nullable=False),
        sa.Column("slides", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("reason", sa.String(length=16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("reason IN ('generated', 'edit', 'rewrite', 'restore')", name="ck_slide_deck_revisions_reason"),
        sa.ForeignKeyConstraint(["deck_id", "user_id"], ["slide_decks.id", "slide_decks.user_id"], name="fk_slide_deck_revisions_deck_owner", ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("deck_id", "revision", name="pk_slide_deck_revisions"),
    )
    op.create_index("ix_slide_deck_revisions_user", "slide_deck_revisions", ["user_id"])

    for table in USER_TABLES:
        op.execute(f"ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE public.{table} FORCE ROW LEVEL SECURITY")
        op.execute(
            f"CREATE POLICY noetix_owner_{table} ON public.{table} FOR ALL TO noetix_runtime "
            "USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id)"
        )
        op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON public.{table} TO noetix_runtime")

    op.add_column("user_preferences", sa.Column("slide_theme", sa.String(length=32), nullable=True))
    op.add_column("user_preferences", sa.Column("slide_length", sa.String(length=16), server_default=sa.text("'standard'"), nullable=False))
    op.create_check_constraint("ck_user_preferences_slide_theme", "user_preferences", f"slide_theme IS NULL OR slide_theme IN {THEMES}")
    op.create_check_constraint("ck_user_preferences_slide_length", "user_preferences", "slide_length IN ('short', 'standard', 'detailed')")


def downgrade() -> None:
    op.drop_constraint("ck_user_preferences_slide_length", "user_preferences", type_="check")
    op.drop_constraint("ck_user_preferences_slide_theme", "user_preferences", type_="check")
    op.drop_column("user_preferences", "slide_length")
    op.drop_column("user_preferences", "slide_theme")
    for table in USER_TABLES:
        op.execute(f"DROP POLICY IF EXISTS noetix_owner_{table} ON public.{table}")
        op.execute(f"REVOKE ALL ON public.{table} FROM noetix_runtime")
    op.drop_index("ix_slide_deck_revisions_user", table_name="slide_deck_revisions")
    op.drop_table("slide_deck_revisions")
    op.drop_index("ix_slide_decks_user_updated", table_name="slide_decks")
    op.drop_index("ix_slide_decks_user_content_updated", table_name="slide_decks")
    op.drop_table("slide_decks")
