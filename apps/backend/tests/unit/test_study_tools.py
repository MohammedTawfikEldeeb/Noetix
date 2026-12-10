"""Quizzes and flashcards without a database: checking what the model writes, grading, the
prompts, the review schedule, and which allowance each one spends."""

import random
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest

from app.services.decks import SourceInfo
from app.services.flashcards import (
    MINUTE,
    flashcard_messages,
    next_state,
    normalize_card,
    preview,
    review,
)
from app.services.quizzes import grade, normalize_question, quiz_messages

VIDEO = SourceInfo("youtube", duration=600)
PDF = SourceInfo("pdf", pages=12)


# ─────────────────────────── quiz questions ───────────────────────────


def test_a_multiple_choice_question_is_kept_with_its_answer_after_shuffling():
    raw = {"type": "mcq", "question": "What installs Rust?", "options": ["rustup", "npm", "pip", "brew"], "answer": 0, "explanation": "The book uses rustup.", "t": "1:05"}
    for seed in range(20):
        question = normalize_question(raw, question_id="q1", source=VIDEO, rng=random.Random(seed))
        assert question is not None
        assert question["options"][question["answer"]] == "rustup"
        assert sorted(question["options"]) == sorted(raw["options"])
        assert question["src"] == {"t": 65} and question["type"] == "mcq"


def test_shuffling_spreads_the_right_answer_over_the_positions():
    raw = {"question": "Q?", "options": ["right", "b", "c", "d"], "answer": 0}
    positions = {normalize_question(raw, question_id="q1", rng=random.Random(seed))["answer"] for seed in range(40)}
    assert positions == {0, 1, 2, 3}


@pytest.mark.parametrize("answer", [1, "1", "B", "b", "npm"])
def test_the_answer_may_be_an_index_a_letter_or_the_option_text(answer):
    raw = {"question": "Which is a package manager for Node?", "options": ["rustup", "npm", "cargo", "pip"], "answer": answer}
    question = normalize_question(raw, question_id="q2", rng=random.Random(1))
    assert question["options"][question["answer"]] == "npm"


def test_a_true_false_question_keeps_its_order():
    raw = {"type": "true_false", "question": "Rust has a garbage collector.", "options": ["صح", "خطأ"], "answer": 1}
    question = normalize_question(raw, question_id="q3")
    assert (question["type"], question["options"], question["answer"]) == ("true_false", ["صح", "خطأ"], 1)


@pytest.mark.parametrize("raw", [
    "not a dict",
    {"question": "", "options": ["a", "b", "c", "d"], "answer": 0},
    {"question": "Q?", "options": ["a", "b", "c", "d"], "answer": 4},
    {"question": "Q?", "options": ["a", "b", "c", "d"], "answer": True},
    {"question": "Q?", "options": ["a", "a", "c", "d"], "answer": 0},
    {"question": "Q?", "options": ["a", "", "c", "d"], "answer": 0},
    {"question": "Q?", "options": ["only one"], "answer": 0},
    {"question": "Q?", "options": ["a", "b", "c", "d"]},
])
def test_an_unusable_question_is_dropped(raw):
    assert normalize_question(raw, question_id="q1") is None


def test_a_page_pointer_outside_the_document_is_dropped():
    raw = {"question": "Q?", "options": ["a", "b", "c", "d"], "answer": 0}
    assert normalize_question({**raw, "p": 3}, question_id="q1", source=PDF)["src"] == {"p": 3}
    assert "src" not in normalize_question({**raw, "p": 99}, question_id="q1", source=PDF)


def test_grading_counts_right_choices_and_treats_missing_ones_as_wrong():
    questions = [
        {"id": "q1", "options": ["a", "b", "c", "d"], "answer": 2},
        {"id": "q2", "options": ["T", "F"], "answer": 0},
        {"id": "q3", "options": ["a", "b", "c", "d"], "answer": 1},
    ]
    score, results = grade(questions, [
        {"question_id": "q1", "choice": 2},
        {"question_id": "q2", "choice": 3},  # out of range for a true/false question
        {"question_id": "q1", "choice": 0},  # a repeat does not overwrite the first answer
        {"question_id": "zz", "choice": 1},
    ])
    assert score == 1
    assert results == [
        {"question_id": "q1", "choice": 2, "correct": True},
        {"question_id": "q2", "choice": None, "correct": False},
        {"question_id": "q3", "choice": None, "correct": False},
    ]


def test_the_quiz_prompt_asks_for_the_count_difficulty_and_language():
    messages = quiz_messages(title="Rust", material="[00:10] text", output_language="ar", source_language="en",
                             count=10, difficulty="hard", instructions="focus on cargo")
    system, user = messages[0]["content"], messages[1]["content"]
    assert "Exactly 10 questions" in system and "Hard:" in system and "Arabic" in system
    assert '"t"' in system and "focus on cargo" in user and user.startswith("Video title: Rust")


# ─────────────────────────── flashcards ───────────────────────────


def test_a_card_needs_two_different_sides():
    assert normalize_card({"front": "What is cargo?", "back": "Rust's build tool.", "p": 2}, source=PDF) == {
        "front": "What is cargo?", "back": "Rust's build tool.", "src": {"p": 2},
    }
    assert normalize_card({"q": "Term", "a": "Meaning"}) == {"front": "Term", "back": "Meaning"}
    assert normalize_card({"front": "Same", "back": "same"}) is None
    assert normalize_card({"front": "Only a front"}) is None
    assert normalize_card(["front", "back"]) is None


def test_the_flashcards_prompt_asks_for_the_count_and_language():
    messages = flashcard_messages(title="Doc", material="[Page 1] text", output_language=None, source_language="fr", count=20, kind="pdf")
    assert "Exactly 20 cards" in messages[0]["content"] and "French" in messages[0]["content"] and '"p"' in messages[0]["content"]


def test_a_new_card_is_relearned_in_minutes_or_graduates_to_days():
    assert next_state(0, 2.5, "again") == (1 * MINUTE, 2.5, False)
    assert next_state(0, 2.5, "hard") == (6 * MINUTE, 2.5, False)
    assert next_state(0, 2.5, "good") == (1.0, 2.5, False)
    assert next_state(0, 2.5, "easy") == (4.0, 2.65, False)


def test_a_learned_card_grows_by_its_ease_and_a_lapse_lowers_it():
    assert next_state(10, 2.5, "good") == (25.0, 2.5, False)
    assert next_state(10, 2.5, "hard") == (12.0, 2.35, False)
    interval, ease, lapse = next_state(10, 2.5, "easy")
    assert interval == pytest.approx(32.5) and ease == 2.65 and not lapse
    assert next_state(10, 2.5, "again") == (10 * MINUTE, 2.3, True)


def test_intervals_always_move_forward_and_stop_at_a_year():
    assert next_state(1, 1.3, "good")[0] == 2  # at least one day more
    assert next_state(300, 3.0, "easy")[0] == 365
    assert next_state(10, 1.3, "again")[1] == 1.3  # ease never drops below its floor


def test_reviewing_updates_the_card_and_its_due_date():
    now = datetime(2026, 12, 10, 12, tzinfo=UTC)
    card = SimpleNamespace(interval_days=10, ease=2.5, reps=4, lapses=0, last_reviewed_at=None, due_at=now)
    review(card, "again", now)
    assert (card.reps, card.lapses, card.ease, card.last_reviewed_at) == (5, 1, 2.3, now)
    assert card.due_at == now + timedelta(minutes=10)
    review(card, "good", now)
    assert card.due_at == now + timedelta(days=1) and card.lapses == 1


def test_the_preview_gives_seconds_per_button():
    assert preview(0, 2.5) == {"again": 60, "hard": 360, "good": 86400, "easy": 345600}


# ─────────────────────────── billing ───────────────────────────


def test_a_quiz_and_a_flashcard_set_each_cost_two_credits():
    from app.services.billing.credits import action_credits

    assert action_credits("quiz", 1) == action_credits("flashcards", 1) == 2


def test_a_long_source_is_priced_by_what_the_model_reads():
    from app.services.decks import SHORT_SOURCE_TOKENS, material_tokens

    long_text = "word " * 200_000  # far past one block
    # Read in parts, all of it counts.
    assert material_tokens(kind="webpage", text=long_text) > 60_000
    # A PDF with a summary is made from the summary alone; a long video from its summary and a
    # short timeline.
    assert material_tokens(kind="pdf", text=long_text, summary="short summary") < 100
    assert material_tokens(kind="youtube", text=long_text, summary="short summary") < SHORT_SOURCE_TOKENS
    assert material_tokens(kind="youtube", text="a short video", summary="s") < 100


@pytest.mark.asyncio
async def test_a_balance_that_cannot_cover_a_long_source_refuses_and_gives_the_first_block_back():
    from app.routes.study_common import charge_for_source
    from app.services.billing.errors import NotEnoughCreditsError

    calls = []

    class Llm:
        async def charge_for_input(self, tokens):
            calls.append(("charge", tokens))
            raise NotEnoughCreditsError(amount=6, balance=2)

        async def release(self):
            calls.append(("release", None))

    with pytest.raises(NotEnoughCreditsError):
        await charge_for_source(Llm(), kind="webpage", text="word " * 200_000, summary=None)
    assert [c[0] for c in calls] == ["charge", "release"]
