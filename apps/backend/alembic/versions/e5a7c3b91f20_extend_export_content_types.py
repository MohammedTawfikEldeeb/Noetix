"""extend export content types

Revision ID: e5a7c3b91f20
Revises: d38f12a9c45b
"""
from alembic import op


revision = "e5a7c3b91f20"
down_revision = "d38f12a9c45b"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("ck_exports_content_type", "exports", type_="check")
    op.create_check_constraint(
        "ck_exports_content_type",
        "exports",
        "content_type IN ('summary', 'transcript', 'notes', 'highlights', 'all')",
    )


def downgrade() -> None:
    op.execute("DELETE FROM exports WHERE content_type NOT IN ('summary', 'transcript')")
    op.drop_constraint("ck_exports_content_type", "exports", type_="check")
    op.create_check_constraint("ck_exports_content_type", "exports", "content_type IN ('summary', 'transcript')")
