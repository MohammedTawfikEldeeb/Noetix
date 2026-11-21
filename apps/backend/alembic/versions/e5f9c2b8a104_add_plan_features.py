"""add per-plan feature flags

Revision ID: e5f9c2b8a104
Revises: d4e8b1a7c3f2
"""
from alembic import op
import sqlalchemy as sa

revision = "e5f9c2b8a104"
down_revision = "d4e8b1a7c3f2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # On/off capabilities such as {"export_notion": true}; a missing key means the plan does not include it.
    op.add_column("plans", sa.Column("features", sa.JSON(), server_default=sa.text("'{}'"), nullable=False))


def downgrade() -> None:
    op.drop_column("plans", "features")
