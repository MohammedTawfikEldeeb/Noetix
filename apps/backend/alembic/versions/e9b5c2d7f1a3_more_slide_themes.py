"""Four more slide themes (forest, ocean, terminal, royal).

Only the two CHECK constraints that list the theme names change; no data moves.

Revision ID: e9b5c2d7f1a3
Revises: d7f3a9c1e5b8
Create Date: 2026-12-09 14:00:00.000000
"""

from __future__ import annotations

from alembic import op

revision = "e9b5c2d7f1a3"
down_revision = "d7f3a9c1e5b8"
branch_labels = None
depends_on = None

OLD = "('aurora', 'editorial', 'bold', 'swiss', 'sunset', 'notebook')"
NEW = "('aurora', 'editorial', 'bold', 'swiss', 'sunset', 'notebook', 'forest', 'ocean', 'terminal', 'royal')"


def _set(names: str) -> None:
    op.drop_constraint("ck_slide_decks_theme", "slide_decks", type_="check")
    op.drop_constraint("ck_user_preferences_slide_theme", "user_preferences", type_="check")
    op.create_check_constraint("ck_slide_decks_theme", "slide_decks", f"theme IN {names}")
    op.create_check_constraint(
        "ck_user_preferences_slide_theme", "user_preferences", f"slide_theme IS NULL OR slide_theme IN {names}"
    )


def upgrade() -> None:
    _set(NEW)


def downgrade() -> None:
    # Decks already made in a new theme go back to the default one first.
    op.execute(f"UPDATE slide_decks SET theme = 'aurora' WHERE theme NOT IN {OLD}")
    op.execute(f"UPDATE user_preferences SET slide_theme = NULL WHERE slide_theme NOT IN {OLD}")
    _set(OLD)
