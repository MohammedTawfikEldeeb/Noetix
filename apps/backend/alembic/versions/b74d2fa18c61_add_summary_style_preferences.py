"""support transcript summaries and saved summary-style preferences

Revision ID: b74d2fa18c61
Revises: c18a5b9d4e72
"""
from alembic import op
import sqlalchemy as sa


revision = "b74d2fa18c61"
down_revision = "c18a5b9d4e72"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("ck_user_preferences_summary_type", "user_preferences", type_="check")
    op.alter_column("user_preferences", "default_summary_type", existing_type=sa.String(length=16), type_=sa.String(length=24), existing_nullable=False)
    op.create_check_constraint("ck_user_preferences_summary_type", "user_preferences", "default_summary_type IN ('quick', 'detailed', 'transcript')")

    op.drop_constraint("ck_summaries_type", "summaries", type_="check")
    op.alter_column("summaries", "summary_type", existing_type=sa.String(length=16), type_=sa.String(length=24), existing_nullable=False)
    op.create_check_constraint("ck_summaries_type", "summaries", "summary_type IN ('quick', 'detailed', 'transcript')")


def downgrade() -> None:
    op.execute("UPDATE summaries SET summary_type = 'detailed' WHERE summary_type = 'transcript'")
    op.execute("UPDATE user_preferences SET default_summary_type = 'detailed' WHERE default_summary_type = 'transcript'")
    op.drop_constraint("ck_summaries_type", "summaries", type_="check")
    op.alter_column("summaries", "summary_type", existing_type=sa.String(length=24), type_=sa.String(length=16), existing_nullable=False)
    op.create_check_constraint("ck_summaries_type", "summaries", "summary_type IN ('quick', 'detailed')")

    op.drop_constraint("ck_user_preferences_summary_type", "user_preferences", type_="check")
    op.alter_column("user_preferences", "default_summary_type", existing_type=sa.String(length=24), type_=sa.String(length=16), existing_nullable=False)
    op.create_check_constraint("ck_user_preferences_summary_type", "user_preferences", "default_summary_type IN ('quick', 'detailed')")
