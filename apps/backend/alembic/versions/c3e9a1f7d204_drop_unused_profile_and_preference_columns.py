"""drop unused profile avatar_url and ai_training_opt_out / telemetry_sharing preferences

Revision ID: c3e9a1f7d204
Revises: d1f4a8c2e6b3
"""
from alembic import op
import sqlalchemy as sa


revision = "c3e9a1f7d204"
down_revision = "d1f4a8c2e6b3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_column("profiles", "avatar_url")
    op.drop_column("user_preferences", "ai_training_opt_out")
    op.drop_column("user_preferences", "telemetry_sharing")


def downgrade() -> None:
    op.add_column("user_preferences", sa.Column("telemetry_sharing", sa.Boolean(), server_default=sa.text("false"), nullable=False))
    op.add_column("user_preferences", sa.Column("ai_training_opt_out", sa.Boolean(), server_default=sa.text("true"), nullable=False))
    op.add_column("profiles", sa.Column("avatar_url", sa.String(length=2048), nullable=True))
