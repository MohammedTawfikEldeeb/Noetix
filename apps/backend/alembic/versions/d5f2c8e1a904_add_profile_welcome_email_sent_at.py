"""Add welcome_email_sent_at to profiles for idempotent one-time welcome emails.

Revision ID: d5f2c8e1a904
Revises: c4e8a91b2d73
Create Date: 2026-11-29 12:24:00.000000
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "d5f2c8e1a904"
down_revision = "c4e8a91b2d73"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("profiles", sa.Column("welcome_email_sent_at", sa.DateTime(timezone=True), nullable=True))
    # Backfill existing accounts so only newly created users receive the welcome email.
    op.execute("UPDATE profiles SET welcome_email_sent_at = created_at WHERE welcome_email_sent_at IS NULL")


def downgrade() -> None:
    op.drop_column("profiles", "welcome_email_sent_at")
