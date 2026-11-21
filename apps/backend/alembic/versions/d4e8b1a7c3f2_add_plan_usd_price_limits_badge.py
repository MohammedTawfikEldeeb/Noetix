"""add plan USD price, feature limits and badge

Revision ID: d4e8b1a7c3f2
Revises: c7d2e9a4f518
"""
from alembic import op
import sqlalchemy as sa

revision = "d4e8b1a7c3f2"
down_revision = "c7d2e9a4f518"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("plans", sa.Column("price_usd_monthly", sa.Numeric(8, 2)))
    # Per-plan caps such as {"highlights": 300}; a missing key or null means unlimited.
    op.add_column("plans", sa.Column("limits", sa.JSON(), server_default=sa.text("'{}'"), nullable=False))
    op.add_column("plans", sa.Column("badge", sa.String(24)))
    op.create_check_constraint("ck_plans_price_usd_non_negative", "plans", "price_usd_monthly IS NULL OR price_usd_monthly >= 0")


def downgrade() -> None:
    op.drop_constraint("ck_plans_price_usd_non_negative", "plans", type_="check")
    op.drop_column("plans", "badge")
    op.drop_column("plans", "limits")
    op.drop_column("plans", "price_usd_monthly")
