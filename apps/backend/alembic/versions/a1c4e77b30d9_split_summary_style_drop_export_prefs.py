"""split summary style per content type and drop export preferences

Webpages and videos need different summary styles: the "transcript" style is a
timestamp-by-timestamp breakdown, which is meaningless for a webpage. The single
default_summary_type is replaced by one column per content type.

Export preferences are removed. The destination is chosen in the export dialog
at export time, and the Obsidian columns were never read by any export code.

Revision ID: a1c4e77b30d9
Revises: e5a7c3b91f20
"""
from alembic import op
import sqlalchemy as sa


revision = "a1c4e77b30d9"
down_revision = "e5a7c3b91f20"
branch_labels = None
depends_on = None

VIDEO_STYLES = "('quick', 'detailed', 'transcript')"
WEBPAGE_STYLES = "('quick', 'detailed')"


def upgrade() -> None:
    op.add_column("user_preferences", sa.Column("video_summary_type", sa.String(length=24), server_default=sa.text("'detailed'"), nullable=False))
    op.add_column("user_preferences", sa.Column("webpage_summary_type", sa.String(length=24), server_default=sa.text("'detailed'"), nullable=False))

    # Carry the existing choice over to both columns. "transcript" has no
    # webpage equivalent, so those users fall back to the detailed style.
    op.execute("UPDATE user_preferences SET video_summary_type = default_summary_type")
    op.execute(
        "UPDATE user_preferences SET webpage_summary_type = "
        "CASE WHEN default_summary_type = 'transcript' THEN 'detailed' ELSE default_summary_type END"
    )

    op.create_check_constraint("ck_user_preferences_video_summary_type", "user_preferences", f"video_summary_type IN {VIDEO_STYLES}")
    op.create_check_constraint("ck_user_preferences_webpage_summary_type", "user_preferences", f"webpage_summary_type IN {WEBPAGE_STYLES}")

    op.drop_constraint("ck_user_preferences_summary_type", "user_preferences", type_="check")
    op.drop_constraint("ck_user_preferences_export_format", "user_preferences", type_="check")
    op.drop_constraint("ck_user_preferences_obsidian_tag_style", "user_preferences", type_="check")

    op.drop_column("user_preferences", "default_summary_type")
    op.drop_column("user_preferences", "default_export_format")
    op.drop_column("user_preferences", "obsidian_vault_path")
    op.drop_column("user_preferences", "obsidian_timestamps")
    op.drop_column("user_preferences", "obsidian_metadata")
    op.drop_column("user_preferences", "obsidian_tag_style")


def downgrade() -> None:
    op.add_column("user_preferences", sa.Column("default_summary_type", sa.String(length=24), server_default=sa.text("'detailed'"), nullable=False))
    op.add_column("user_preferences", sa.Column("default_export_format", sa.String(length=16), server_default=sa.text("'markdown'"), nullable=False))
    op.add_column("user_preferences", sa.Column("obsidian_vault_path", sa.String(length=255), server_default=sa.text("'Knowledge/Noetix-Sync'"), nullable=False))
    op.add_column("user_preferences", sa.Column("obsidian_timestamps", sa.Boolean(), server_default=sa.text("true"), nullable=False))
    op.add_column("user_preferences", sa.Column("obsidian_metadata", sa.Boolean(), server_default=sa.text("true"), nullable=False))
    op.add_column("user_preferences", sa.Column("obsidian_tag_style", sa.String(length=24), server_default=sa.text("'hyphenated'"), nullable=False))

    # The video choice was the richer of the two, so it becomes the single value.
    op.execute("UPDATE user_preferences SET default_summary_type = video_summary_type")

    op.create_check_constraint("ck_user_preferences_summary_type", "user_preferences", f"default_summary_type IN {VIDEO_STYLES}")
    op.create_check_constraint("ck_user_preferences_export_format", "user_preferences", "default_export_format IN ('markdown', 'txt', 'obsidian', 'notion')")
    op.create_check_constraint("ck_user_preferences_obsidian_tag_style", "user_preferences", "obsidian_tag_style IN ('camelCase', 'hyphenated', 'spaced')")

    op.drop_constraint("ck_user_preferences_webpage_summary_type", "user_preferences", type_="check")
    op.drop_constraint("ck_user_preferences_video_summary_type", "user_preferences", type_="check")
    op.drop_column("user_preferences", "webpage_summary_type")
    op.drop_column("user_preferences", "video_summary_type")
