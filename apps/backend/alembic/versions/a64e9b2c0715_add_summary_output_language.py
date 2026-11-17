"""add output language to summaries

Revision ID: a64e9b2c0715
Revises: 2b98ad41c6de
Create Date: 2026-11-17 14:10:00.000000
"""
from alembic import op
import sqlalchemy as sa


revision = "a64e9b2c0715"
down_revision = "2b98ad41c6de"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("summaries", sa.Column("output_language", sa.String(length=35), nullable=True))


def downgrade() -> None:
    op.drop_column("summaries", "output_language")
