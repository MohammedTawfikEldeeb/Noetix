"""drop columns nothing reads or writes

profiles.avatar_url, user_preferences.ai_training_opt_out / telemetry_sharing,
content_items.duration_seconds and highlights.note / start_seconds / end_seconds.
Highlights are webpage-only and anchored by anchor_data, so the time and note
columns were never populated.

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

    op.drop_constraint("ck_content_items_duration_nonnegative", "content_items", type_="check")
    op.drop_column("content_items", "duration_seconds")

    op.drop_constraint("ck_highlights_time_order", "highlights", type_="check")
    op.drop_column("highlights", "end_seconds")
    op.drop_column("highlights", "start_seconds")
    op.drop_column("highlights", "note")


def downgrade() -> None:
    op.add_column("highlights", sa.Column("note", sa.Text(), nullable=True))
    op.add_column("highlights", sa.Column("start_seconds", sa.Float(), nullable=True))
    op.add_column("highlights", sa.Column("end_seconds", sa.Float(), nullable=True))
    op.create_check_constraint(
        "ck_highlights_time_order", "highlights",
        "end_seconds IS NULL OR (start_seconds IS NOT NULL AND end_seconds >= start_seconds)",
    )

    op.add_column("content_items", sa.Column("duration_seconds", sa.Integer(), nullable=True))
    op.create_check_constraint(
        "ck_content_items_duration_nonnegative", "content_items", "duration_seconds IS NULL OR duration_seconds >= 0",
    )

    op.add_column("user_preferences", sa.Column("telemetry_sharing", sa.Boolean(), server_default=sa.text("false"), nullable=False))
    op.add_column("user_preferences", sa.Column("ai_training_opt_out", sa.Boolean(), server_default=sa.text("true"), nullable=False))
    op.add_column("profiles", sa.Column("avatar_url", sa.String(length=2048), nullable=True))
