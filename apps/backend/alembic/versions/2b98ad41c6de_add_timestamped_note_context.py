"""add timestamped note context

Revision ID: 2b98ad41c6de
Revises: 9a8f3e2c4b71
Create Date: 2026-11-17 13:00:00.000000
"""
from alembic import op
import sqlalchemy as sa


revision = "2b98ad41c6de"
down_revision = "9a8f3e2c4b71"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("notes", sa.Column("start_seconds", sa.Float(), nullable=True))
    op.add_column("notes", sa.Column("source_text", sa.Text(), nullable=True))
    op.add_column("notes", sa.Column("instruction", sa.Text(), nullable=True))
    op.create_check_constraint(
        "ck_notes_start_seconds_nonnegative",
        "notes",
        "start_seconds IS NULL OR start_seconds >= 0",
    )


def downgrade() -> None:
    op.drop_constraint("ck_notes_start_seconds_nonnegative", "notes", type_="check")
    op.drop_column("notes", "instruction")
    op.drop_column("notes", "source_text")
    op.drop_column("notes", "start_seconds")
