"""drop the stored AI model preference

The chosen model now travels with each request (X-Noetix-Model header) and is kept on the
client, so the column is unused.

Revision ID: f6a1d3c9b5e2
Revises: e5f9c2b8a104
"""
from alembic import op
import sqlalchemy as sa

revision = "f6a1d3c9b5e2"
down_revision = "e5f9c2b8a104"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("fk_user_preferences_ai_model", "user_preferences", type_="foreignkey")
    op.drop_column("user_preferences", "ai_model")


def downgrade() -> None:
    op.add_column("user_preferences", sa.Column("ai_model", sa.String(64)))
    op.create_foreign_key(
        "fk_user_preferences_ai_model", "user_preferences", "ai_models", ["ai_model"], ["id"], ondelete="SET NULL"
    )
