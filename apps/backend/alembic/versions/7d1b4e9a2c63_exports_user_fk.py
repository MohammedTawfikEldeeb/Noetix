"""exports.user_id references profiles, so every export is deleted with its account

content_id is nullable (an Obsidian export of an item not yet in the library), and the
composite (content_id, user_id) FK is not enforced when content_id is NULL, so such rows
would otherwise outlive a deleted account.

Revision ID: 7d1b4e9a2c63
Revises: 3c8e5a1d9f27
"""
from alembic import op


revision = "7d1b4e9a2c63"
down_revision = "3c8e5a1d9f27"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_foreign_key("fk_exports_user", "exports", "profiles", ["user_id"], ["id"], ondelete="CASCADE")


def downgrade() -> None:
    op.drop_constraint("fk_exports_user", "exports", type_="foreignkey")
