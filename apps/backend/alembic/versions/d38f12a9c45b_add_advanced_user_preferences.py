"""add advanced user preferences

Revision ID: d38f12a9c45b
Revises: b74d2fa18c61
"""
from alembic import op
import sqlalchemy as sa


revision = "d38f12a9c45b"
down_revision = "b74d2fa18c61"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("user_preferences", sa.Column("auto_open_youtube", sa.Boolean(), server_default=sa.text("true"), nullable=False))
    op.add_column("user_preferences", sa.Column("default_tab", sa.String(length=24), server_default=sa.text("'summary'"), nullable=False))
    op.add_column("user_preferences", sa.Column("obsidian_vault_path", sa.String(length=255), server_default=sa.text("'Knowledge/Noetix-Sync'"), nullable=False))
    op.add_column("user_preferences", sa.Column("obsidian_timestamps", sa.Boolean(), server_default=sa.text("true"), nullable=False))
    op.add_column("user_preferences", sa.Column("obsidian_metadata", sa.Boolean(), server_default=sa.text("true"), nullable=False))
    op.add_column("user_preferences", sa.Column("obsidian_tag_style", sa.String(length=24), server_default=sa.text("'hyphenated'"), nullable=False))
    op.add_column("user_preferences", sa.Column("ai_training_opt_out", sa.Boolean(), server_default=sa.text("true"), nullable=False))
    op.add_column("user_preferences", sa.Column("telemetry_sharing", sa.Boolean(), server_default=sa.text("false"), nullable=False))

    op.create_check_constraint("ck_user_preferences_default_tab", "user_preferences", "default_tab IN ('summary', 'transcript', 'notes', 'chat')")
    op.create_check_constraint("ck_user_preferences_obsidian_tag_style", "user_preferences", "obsidian_tag_style IN ('camelCase', 'hyphenated', 'spaced')")


def downgrade() -> None:
    op.drop_constraint("ck_user_preferences_obsidian_tag_style", "user_preferences", type_="check")
    op.drop_constraint("ck_user_preferences_default_tab", "user_preferences", type_="check")

    op.drop_column("user_preferences", "telemetry_sharing")
    op.drop_column("user_preferences", "ai_training_opt_out")
    op.drop_column("user_preferences", "obsidian_tag_style")
    op.drop_column("user_preferences", "obsidian_metadata")
    op.drop_column("user_preferences", "obsidian_timestamps")
    op.drop_column("user_preferences", "obsidian_vault_path")
    op.drop_column("user_preferences", "default_tab")
    op.drop_column("user_preferences", "auto_open_youtube")
