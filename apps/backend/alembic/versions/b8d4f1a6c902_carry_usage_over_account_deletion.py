"""Keep a deleted account's spent allowances until they would have reset anyway.

Deleting an account cascades its usage counters away, so deleting and signing up again reset the
free plan. `deleted_account_usage` holds only a keyed hash of the email and the counters of the
current free-plan windows, each row expiring when its window ends. `profiles.usage_restored_at`
marks the accounts that have had any such usage applied: new profiles start NULL.

Additive: the previous API version ignores both.

Revision ID: b8d4f1a6c902
Revises: e7a3c5d1f208
Create Date: 2026-11-30 15:00:00.000000
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "b8d4f1a6c902"
down_revision = "e7a3c5d1f208"
branch_labels = None
depends_on = None

SYSTEM_ONLY = "COALESCE(current_setting('request.jwt.claims', true), '{}')::jsonb ->> 'role' = 'noetix_system'"


def upgrade() -> None:
    op.create_table(
        "deleted_account_usage",
        sa.Column("email_hash", sa.String(length=64), nullable=False),
        sa.Column("key", sa.String(length=32), nullable=False),
        sa.Column("period_start", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used", sa.Integer(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("used > 0", name="ck_deleted_account_usage_used_positive"),
        sa.PrimaryKeyConstraint("email_hash", "key", "period_start"),
    )
    op.create_index("ix_deleted_account_usage_expiry", "deleted_account_usage", ["expires_at"], unique=False)
    op.execute("ALTER TABLE public.deleted_account_usage ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE public.deleted_account_usage FORCE ROW LEVEL SECURITY")
    op.execute(
        "CREATE POLICY noetix_system_deleted_account_usage ON public.deleted_account_usage "
        f"FOR ALL TO noetix_runtime USING ({SYSTEM_ONLY}) WITH CHECK ({SYSTEM_ONLY})"
    )
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON public.deleted_account_usage TO noetix_runtime")

    op.add_column("profiles", sa.Column("usage_restored_at", sa.DateTime(timezone=True), nullable=True))
    # Existing accounts have nothing to restore.
    op.execute("UPDATE profiles SET usage_restored_at = created_at")


def downgrade() -> None:
    op.drop_column("profiles", "usage_restored_at")
    op.execute("DROP POLICY IF EXISTS noetix_system_deleted_account_usage ON public.deleted_account_usage")
    op.execute("REVOKE ALL ON public.deleted_account_usage FROM noetix_runtime")
    op.drop_index("ix_deleted_account_usage_expiry", table_name="deleted_account_usage")
    op.drop_table("deleted_account_usage")
