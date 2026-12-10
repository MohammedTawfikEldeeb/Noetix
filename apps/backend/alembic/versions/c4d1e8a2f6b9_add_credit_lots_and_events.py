"""Credits: one balance for every AI action.

Each plan now includes a monthly number of credits (the `credits` quota in feature_usage, so it
resets with the billing period like every other allowance). `credit_lots` holds what an account
has on top of that: the welcome gift and credit packs bought, each with what is left and when it
expires. `credit_events` is the history the user sees: every action's spend and every lot added.

Both are written only by the system session; users read their own rows.

Revision ID: c4d1e8a2f6b9
Revises: f2c8a4d6b1e7
Create Date: 2026-12-11 10:00:00.000000
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "c4d1e8a2f6b9"
down_revision = "f2c8a4d6b1e7"
branch_labels = None
depends_on = None

SYSTEM_CLAIM = "COALESCE(current_setting('request.jwt.claims', true), '{}')::jsonb ->> 'role' = 'noetix_system'"
TABLES = ("credit_lots", "credit_events")


def upgrade() -> None:
    op.create_table(
        "credit_lots",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("credits", sa.Integer(), nullable=False),
        sa.Column("remaining", sa.Integer(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("source", sa.String(length=160), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("credits > 0", name="ck_credit_lots_credits_positive"),
        sa.CheckConstraint("remaining >= 0 AND remaining <= credits", name="ck_credit_lots_remaining_range"),
        sa.CheckConstraint("kind IN ('welcome', 'purchase', 'gift')", name="ck_credit_lots_kind"),
        sa.ForeignKeyConstraint(["user_id"], ["profiles.id"], name="fk_credit_lots_user_id_profiles", ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name="pk_credit_lots"),
        sa.UniqueConstraint("source", name="uq_credit_lots_source"),
    )
    op.create_index("ix_credit_lots_user_expires", "credit_lots", ["user_id", "expires_at"])
    op.create_table(
        "credit_events",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("amount", sa.Integer(), nullable=False),
        sa.Column("route", sa.String(length=32), nullable=True),
        sa.Column("model_id", sa.String(length=64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("kind IN ('spend', 'welcome', 'purchase', 'gift', 'refund')", name="ck_credit_events_kind"),
        sa.ForeignKeyConstraint(["user_id"], ["profiles.id"], name="fk_credit_events_user_id_profiles", ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name="pk_credit_events"),
    )
    op.create_index("ix_credit_events_user_created", "credit_events", ["user_id", "created_at"])

    for table in TABLES:
        op.execute(sa.text(f"ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY"))
        op.execute(sa.text(f"ALTER TABLE public.{table} FORCE ROW LEVEL SECURITY"))
        op.execute(sa.text(
            f"CREATE POLICY noetix_owner_read_{table} ON public.{table} FOR SELECT TO noetix_runtime "
            "USING ((SELECT auth.uid()) = user_id)"
        ))
        op.execute(sa.text(
            f"CREATE POLICY noetix_system_{table} ON public.{table} FOR ALL TO noetix_runtime "
            f"USING ({SYSTEM_CLAIM}) WITH CHECK ({SYSTEM_CLAIM})"
        ))
        op.execute(sa.text(f"GRANT SELECT, INSERT, UPDATE, DELETE ON public.{table} TO noetix_runtime"))


def downgrade() -> None:
    for table in TABLES:
        op.execute(sa.text(f"DROP POLICY IF EXISTS noetix_owner_read_{table} ON public.{table}"))
        op.execute(sa.text(f"DROP POLICY IF EXISTS noetix_system_{table} ON public.{table}"))
        op.execute(sa.text(f"REVOKE ALL ON public.{table} FROM noetix_runtime"))
    op.drop_index("ix_credit_events_user_created", table_name="credit_events")
    op.drop_table("credit_events")
    op.drop_index("ix_credit_lots_user_expires", table_name="credit_lots")
    op.drop_table("credit_lots")
