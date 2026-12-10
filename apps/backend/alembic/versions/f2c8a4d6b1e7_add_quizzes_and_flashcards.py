"""Quizzes and flashcards made from a library item.

`quizzes` holds one quiz per row (its questions as JSON, validated by app/schemas/quizzes.py) and
`quiz_attempts` the graded runs through it. `flashcard_decks` holds a set of cards and
`flashcards` one card per row with its spaced-review state. All of it is owned through the same
composite keys as slide decks, so deleting the item deletes what was made from it.

Additive: the previous API version ignores all of it.

Revision ID: f2c8a4d6b1e7
Revises: e9b5c2d7f1a3
Create Date: 2026-12-10 18:00:00.000000
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "f2c8a4d6b1e7"
down_revision = "e9b5c2d7f1a3"
branch_labels = None
depends_on = None

USER_TABLES = ("quizzes", "quiz_attempts", "flashcard_decks", "flashcards")


def upgrade() -> None:
    op.create_table(
        "quizzes",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("content_id", sa.Uuid(), nullable=False),
        sa.Column("title", sa.String(length=300), nullable=False),
        sa.Column("language", sa.String(length=35), nullable=False),
        sa.Column("dir", sa.String(length=3), nullable=False),
        sa.Column("difficulty", sa.String(length=16), nullable=False),
        sa.Column("questions", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("model", sa.String(length=128), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("dir IN ('ltr', 'rtl')", name="ck_quizzes_dir"),
        sa.CheckConstraint("difficulty IN ('easy', 'medium', 'hard')", name="ck_quizzes_difficulty"),
        sa.CheckConstraint("jsonb_typeof(questions) = 'array'", name="ck_quizzes_questions_array"),
        sa.ForeignKeyConstraint(["content_id", "user_id"], ["content_items.id", "content_items.user_id"], name="fk_quizzes_content_owner", ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name="pk_quizzes"),
        sa.UniqueConstraint("id", "user_id", name="uq_quizzes_id_user"),
    )
    op.create_index("ix_quizzes_user_content_updated", "quizzes", ["user_id", "content_id", "updated_at"])
    op.create_index("ix_quizzes_user_updated", "quizzes", ["user_id", "updated_at"])

    op.create_table(
        "quiz_attempts",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("quiz_id", sa.Uuid(), nullable=False),
        sa.Column("answers", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("score", sa.Integer(), nullable=False),
        sa.Column("total", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("score >= 0 AND score <= total", name="ck_quiz_attempts_score"),
        sa.CheckConstraint("jsonb_typeof(answers) = 'array'", name="ck_quiz_attempts_answers_array"),
        sa.ForeignKeyConstraint(["quiz_id", "user_id"], ["quizzes.id", "quizzes.user_id"], name="fk_quiz_attempts_quiz_owner", ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name="pk_quiz_attempts"),
    )
    op.create_index("ix_quiz_attempts_user_quiz_created", "quiz_attempts", ["user_id", "quiz_id", "created_at"])

    op.create_table(
        "flashcard_decks",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("content_id", sa.Uuid(), nullable=False),
        sa.Column("title", sa.String(length=300), nullable=False),
        sa.Column("language", sa.String(length=35), nullable=False),
        sa.Column("dir", sa.String(length=3), nullable=False),
        sa.Column("model", sa.String(length=128), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("dir IN ('ltr', 'rtl')", name="ck_flashcard_decks_dir"),
        sa.ForeignKeyConstraint(["content_id", "user_id"], ["content_items.id", "content_items.user_id"], name="fk_flashcard_decks_content_owner", ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name="pk_flashcard_decks"),
        sa.UniqueConstraint("id", "user_id", name="uq_flashcard_decks_id_user"),
    )
    op.create_index("ix_flashcard_decks_user_content_updated", "flashcard_decks", ["user_id", "content_id", "updated_at"])
    op.create_index("ix_flashcard_decks_user_updated", "flashcard_decks", ["user_id", "updated_at"])

    op.create_table(
        "flashcards",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("deck_id", sa.Uuid(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("front", sa.Text(), nullable=False),
        sa.Column("back", sa.Text(), nullable=False),
        sa.Column("src", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("due_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("interval_days", sa.Numeric(precision=8, scale=4), server_default=sa.text("0"), nullable=False),
        sa.Column("ease", sa.Numeric(precision=4, scale=2), server_default=sa.text("2.5"), nullable=False),
        sa.Column("reps", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("lapses", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("last_reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("interval_days >= 0", name="ck_flashcards_interval_nonnegative"),
        sa.CheckConstraint("ease >= 1.3 AND ease <= 3.0", name="ck_flashcards_ease_range"),
        sa.CheckConstraint("reps >= 0 AND lapses >= 0", name="ck_flashcards_counts_nonnegative"),
        sa.ForeignKeyConstraint(["deck_id", "user_id"], ["flashcard_decks.id", "flashcard_decks.user_id"], name="fk_flashcards_deck_owner", ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name="pk_flashcards"),
    )
    op.create_index("ix_flashcards_user_deck_position", "flashcards", ["user_id", "deck_id", "position"])
    op.create_index("ix_flashcards_user_due", "flashcards", ["user_id", "due_at"])

    for table in USER_TABLES:
        op.execute(f"ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE public.{table} FORCE ROW LEVEL SECURITY")
        op.execute(
            f"CREATE POLICY noetix_owner_{table} ON public.{table} FOR ALL TO noetix_runtime "
            "USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id)"
        )
        op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON public.{table} TO noetix_runtime")


def downgrade() -> None:
    for table in reversed(USER_TABLES):
        op.execute(f"DROP POLICY IF EXISTS noetix_owner_{table} ON public.{table}")
        op.execute(f"REVOKE ALL ON public.{table} FROM noetix_runtime")
    op.drop_index("ix_flashcards_user_due", table_name="flashcards")
    op.drop_index("ix_flashcards_user_deck_position", table_name="flashcards")
    op.drop_table("flashcards")
    op.drop_index("ix_flashcard_decks_user_updated", table_name="flashcard_decks")
    op.drop_index("ix_flashcard_decks_user_content_updated", table_name="flashcard_decks")
    op.drop_table("flashcard_decks")
    op.drop_index("ix_quiz_attempts_user_quiz_created", table_name="quiz_attempts")
    op.drop_table("quiz_attempts")
    op.drop_index("ix_quizzes_user_updated", table_name="quizzes")
    op.drop_index("ix_quizzes_user_content_updated", table_name="quizzes")
    op.drop_table("quizzes")
