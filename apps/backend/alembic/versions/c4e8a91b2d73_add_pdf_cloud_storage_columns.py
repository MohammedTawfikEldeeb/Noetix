"""add Cloudflare R2 cloud storage columns to pdf_contents

Revision ID: c4e8a91b2d73
Revises: 9e4b7c2a1f80
"""

from alembic import op
import sqlalchemy as sa


revision = "c4e8a91b2d73"
down_revision = "9e4b7c2a1f80"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("pdf_contents", sa.Column("storage_key", sa.String(length=255), nullable=True))
    op.add_column("pdf_contents", sa.Column("file_size_bytes", sa.BigInteger(), nullable=True))
    op.create_check_constraint(
        "ck_pdf_contents_file_size_positive",
        "pdf_contents",
        "file_size_bytes IS NULL OR file_size_bytes > 0",
    )


def downgrade() -> None:
    op.drop_constraint("ck_pdf_contents_file_size_positive", "pdf_contents", type_="check")
    op.drop_column("pdf_contents", "file_size_bytes")
    op.drop_column("pdf_contents", "storage_key")
