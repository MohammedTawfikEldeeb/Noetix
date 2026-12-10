"""Quizzes: the prompt, turning each line the model writes into a checked question, and grading.

The model writes JSON Lines: the quiz's own line first, then one question per line, so a
question reaches the client while the next is still being written. A line that is not a usable
question is dropped; it never costs the whole quiz.
"""

from __future__ import annotations

import random
from typing import Any

from app.schemas.quizzes import LIMITS
from app.services.decks import KEEP_LATIN, KIND_WORDS, SUMMARY_TOKENS, SourceInfo, _source, plain_text
from app.services.language import output_language_name, source_language_name
from app.services.llm.budget import truncate_to_tokens

LETTERS = "ABCD"

# What the model may write, at most, per question (with its explanation), plus the quiz line.
TOKENS_PER_QUESTION = 260
BASE_TOKENS = 300

DIFFICULTY_RULES = {
    "easy": "Easy: check the main ideas and key terms a learner should recall after one pass.",
    "medium": "Medium: check understanding, not just recall; some questions apply an idea to a short case.",
    "hard": "Hard: check deep understanding: compare ideas, apply them to new cases, spot the subtle mistake. Distractors are close to the truth.",
}


def max_tokens_for(count: int) -> int:
    return BASE_TOKENS + TOKENS_PER_QUESTION * count


def quiz_messages(
    *,
    title: str,
    material: str,
    summary: str | None = None,
    output_language: str | None,
    source_language: str | None,
    count: int,
    difficulty: str,
    kind: str = "youtube",
    anchored: bool = True,
    material_label: str | None = None,
    instructions: str | None = None,
) -> list[dict[str, str]]:
    words = KIND_WORDS.get(kind, KIND_WORDS["youtube"])
    noun = words["noun"]
    language = output_language_name(output_language) or source_language_name(source_language)
    language_rule = (
        f"Write every question, option and explanation in {language}, whatever the {noun}'s language. {KEEP_LATIN}"
        if language
        else f"Write every question, option and explanation in the {noun}'s own language. {KEEP_LATIN}"
    )
    marks = ""
    if anchored and kind == "youtube":
        marks = '\n- Each question may have "t": the second in the video its answer comes from (from the [mm:ss] marks; 1:05 is 65).'
    elif anchored and kind == "pdf":
        marks = '\n- Each question may have "p": the page its answer comes from (from the [Page N] marks).'
    true_false = max(1, count // 5)
    system = (
        f"You write a quiz that checks how well a learner understood {words['a']}. You write the content only.\n\n"
        "Rules:\n"
        f"- Exactly {count} questions, spread over the whole {noun}, in its order.\n"
        f"- About {true_false} of them are true/false (\"type\":\"true_false\", options: the words for True and False, in that order); "
        "the rest are multiple choice (\"type\":\"mcq\") with 4 options.\n"
        "- Exactly one option is right; \"answer\" is its index from 0. Wrong options are plausible, not silly, and about as long as the right one.\n"
        "- Never use \"all of the above\" or \"none of the above\".\n"
        f"- {DIFFICULTY_RULES.get(difficulty, DIFFICULTY_RULES['medium'])}\n"
        f"- Use only what the {noun} says. No outside facts, no invented numbers.\n"
        "- \"explanation\" says in one or two sentences why the answer is right, from the source.\n"
        f"- Question ≤ 300 characters, option ≤ 150, explanation ≤ 400.{marks}\n"
        f"- {language_rule}\n\n"
        "Output format: JSON Lines. One JSON object per line, nothing else (no Markdown, no code fences, no list).\n"
        'Line 1, the quiz: {"type":"quiz","title":"…"} (a short title in the quiz language).\n'
        'Then one line per question, for example: {"type":"mcq","question":"…","options":["…","…","…","…"],"answer":2,"explanation":"…"}'
    )
    parts = [f"{noun.capitalize()} title: {title}"]
    if summary:
        parts.append(f"A summary of the {noun}:\n{truncate_to_tokens(summary, SUMMARY_TOKENS)}")
    parts.append(f"{material_label or words['material']}:\n{material}")
    wishes = " ".join((instructions or "").split())[:600]
    if wishes:
        parts.append(
            "The person taking this quiz asked for the following. Follow it as far as the rules and the "
            f"{noun} allow (focus, style, which parts to stress); keep the output format, and never invent facts for it:\n<<<\n{wishes}\n>>>"
        )
    if language:
        parts.append(f"Reminder: write the whole quiz in {language}, not in the language of the {noun} above. {KEEP_LATIN}")
    return [{"role": "system", "content": system}, {"role": "user", "content": "\n\n".join(parts)}]


def normalize_meta(raw: Any, fallback_title: str) -> dict:
    data = raw if isinstance(raw, dict) else {}
    return {"title": plain_text(data.get("title"), LIMITS["title"]) or plain_text(fallback_title, LIMITS["title"]) or "Quiz"}


def _answer_index(value: Any, options: list[str]) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value if 0 <= value < len(options) else None
    if isinstance(value, str):
        text = value.strip()
        if text.isdigit():
            return _answer_index(int(text), options)
        if len(text) == 1 and text.upper() in LETTERS[: len(options)]:
            return LETTERS.index(text.upper())
        for index, option in enumerate(options):
            if option.casefold() == plain_text(text, LIMITS["option"]).casefold():
                return index
    return None


def normalize_question(raw: Any, *, question_id: str, source: SourceInfo | None = None, rng: random.Random | None = None) -> dict | None:
    """One checked question, or None when the line is not usable. Multiple-choice options are
    shuffled, as models tend to put the right answer first."""
    if not isinstance(raw, dict):
        return None
    question = plain_text(raw.get("question") or raw.get("q"), LIMITS["question"])
    raw_options = raw.get("options") if isinstance(raw.get("options"), list) else []
    options: list[str] = []
    for value in raw_options[:4]:
        text = plain_text(value.get("text") if isinstance(value, dict) else value, LIMITS["option"])
        if text and text.casefold() not in {option.casefold() for option in options}:
            options.append(text)
    if not question or len(options) != len(raw_options[:4]):
        return None  # a blank or repeated option makes the answer index unreliable
    answer = _answer_index(raw.get("answer"), options)
    if answer is None:
        return None
    kind = "true_false" if len(options) == 2 else "mcq"
    if kind == "mcq" and len(options) < 3:
        return None
    if kind == "mcq":
        order = list(range(len(options)))
        (rng or random).shuffle(order)
        options, answer = [options[i] for i in order], order.index(answer)
    item = {
        "id": question_id,
        "type": kind,
        "question": question,
        "options": options,
        "answer": answer,
        "explanation": plain_text(raw.get("explanation") or raw.get("why"), LIMITS["explanation"]),
    }
    pointer = _source(raw, source or SourceInfo())
    if pointer:
        item["src"] = pointer
    return item


def public_question(question: dict) -> dict:
    """A stored question as the client reads it (everything: the client reveals the answer after a choice)."""
    return {key: question[key] for key in ("id", "type", "question", "options", "answer", "explanation", "src") if key in question}


def grade(questions: list[dict], answers: list[dict]) -> tuple[int, list[dict]]:
    """The score and, per question in quiz order, the choice made and whether it was right.
    Unknown question ids are ignored; a question with no answer counts as wrong."""
    chosen: dict[str, int | None] = {}
    for answer in answers:
        chosen.setdefault(answer["question_id"], answer.get("choice"))
    results = []
    for question in questions:
        choice = chosen.get(question["id"])
        if choice is not None and not 0 <= choice < len(question["options"]):
            choice = None
        results.append({"question_id": question["id"], "choice": choice, "correct": choice == question["answer"]})
    return sum(1 for result in results if result["correct"]), results
