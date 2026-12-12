"""Whiteboard lessons kept for paying plans.

`whiteboards` holds one lesson per row: what the tutor says and draws (`steps`). The voice is
not here but in R2, under `whiteboards/{user}/{lesson}/`. Owned through the same composite key as quizzes, so deleting the
library item deletes the lessons made from it.

Additive: the previous API version ignores it.

Revision ID: a6d2f8b4c1e9
Revises: c4d1e8a2f6b9
Create Date: 2026-12-12 12:00:00.000000
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "a6d2f8b4c1e9"
down_revision = "c4d1e8a2f6b9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "whiteboards",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("content_id", sa.Uuid(), nullable=False),
        sa.Column("title", sa.String(length=300), nullable=False),
        sa.Column("subtitle", sa.String(length=300), server_default=sa.text("''"), nullable=False),
        sa.Column("language", sa.String(length=35), nullable=False),
        sa.Column("dir", sa.String(length=3), nullable=False),
        sa.Column("style", sa.String(length=16), nullable=False),
        sa.Column("voice", sa.String(length=32), nullable=True),
        sa.Column("steps", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("complete", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("model", sa.String(length=128), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("dir IN ('ltr', 'rtl')", name="ck_whiteboards_dir"),
        sa.CheckConstraint("style IN ('simple', 'structured', 'exam')", name="ck_whiteboards_style"),
        sa.CheckConstraint("jsonb_typeof(steps) = 'array'", name="ck_whiteboards_steps_array"),
        sa.ForeignKeyConstraint(["content_id", "user_id"], ["content_items.id", "content_items.user_id"], name="fk_whiteboards_content_owner", ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name="pk_whiteboards"),
    )
    op.create_index("ix_whiteboards_user_content", "whiteboards", ["user_id", "content_id"])
    op.create_index("ix_whiteboards_user_created", "whiteboards", ["user_id", "created_at"])
    op.execute("ALTER TABLE public.whiteboards ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE public.whiteboards FORCE ROW LEVEL SECURITY")
    op.execute(
        "CREATE POLICY noetix_owner_whiteboards ON public.whiteboards FOR ALL TO noetix_runtime "
        "USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id)"
    )
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON public.whiteboards TO noetix_runtime")


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS noetix_owner_whiteboards ON public.whiteboards")
    op.execute("REVOKE ALL ON public.whiteboards FROM noetix_runtime")
    op.drop_index("ix_whiteboards_user_created", table_name="whiteboards")
    op.drop_index("ix_whiteboards_user_content", table_name="whiteboards")
    op.drop_table("whiteboards")
