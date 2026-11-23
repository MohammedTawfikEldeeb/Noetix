"""EGP plan prices follow the live rate: drop the frozen column and stale credit-era settings

plans.price_egp_monthly is now computed per request from the live USD/EGP rate, and
egp_per_credit / safety_factor belong to the credit system that feature quotas replaced.

Revision ID: f2a7c4e9b1d6
Revises: c3e9a1f7d204
"""
from alembic import op
import sqlalchemy as sa


revision = "f2a7c4e9b1d6"
down_revision = "c3e9a1f7d204"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_column("plans", "price_egp_monthly")
    op.execute("DELETE FROM billing_settings WHERE key IN ('egp_per_credit', 'safety_factor')")


def downgrade() -> None:
    op.add_column("plans", sa.Column("price_egp_monthly", sa.Numeric(12, 2), nullable=True))
