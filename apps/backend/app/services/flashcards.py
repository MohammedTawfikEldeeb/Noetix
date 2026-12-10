"""Flashcards: the prompt, checking each card the model writes, and spaced review.

Review follows a small SM-2 style schedule. A card still being learned (its interval under a
day) comes back in minutes after Again or Hard, and graduates to one day on Good or four on Easy.
A learned card grows its interval by its ease on Good; Again sends it back to relearning and
lowers its ease. Intervals stop at a year.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from app.schemas.flashcards import LIMITS
from app.services.decks import KEEP_LATIN, KIND_WORDS, SUMMARY_TOKENS, SourceInfo, _source, plain_text
from app.services.language import output_language_name, source_language_name
from app.services.llm.budget import truncate_to_tokens

TOKENS_PER_CARD = 120
BASE_TOKENS = 300


def max_tokens_for(count: int) -> int:
    return BASE_TOKENS + TOKENS_PER_CARD * count


def flashcard_messages(
    *,
    title: str,
    material: str,
    summary: str | None = None,
    output_language: str | None,
    source_language: str | None,
    count: int,
    kind: str = "youtube",
    anchored: bool = True,
    material_label: str | None = None,
    instructions: str | None = None,
) -> list[dict[str, str]]:
    words = KIND_WORDS.get(kind, KIND_WORDS["youtube"])
    noun = words["noun"]
    language = output_language_name(output_language) or source_language_name(source_language)
    language_rule = (
        f"Write both sides of every card in {language}, whatever the {noun}'s language. {KEEP_LATIN}"
        if language
        else f"Write both sides of every card in the {noun}'s own language. {KEEP_LATIN}"
    )
    marks = ""
    if anchored and kind == "youtube":
        marks = '\n- Each card may have "t": the second in the video it comes from (from the [mm:ss] marks; 1:05 is 65).'
    elif anchored and kind == "pdf":
        marks = '\n- Each card may have "p": the page it comes from (from the [Page N] marks).'
    system = (
        f"You write flashcards for spaced review from {words['a']}. You write the content only.\n\n"
        "Rules:\n"
        f"- Exactly {count} cards, covering the whole {noun} in its order, most important ideas first within each part.\n"
        "- One fact or idea per card. The front is a short, specific question or term (≤ 200 characters); "
        "the back is the answer, short enough to recall (≤ 400 characters, usually one sentence).\n"
        "- Mix kinds: definitions, why/how questions, cause and effect, steps, numbers that matter.\n"
        "- The front never gives the answer away. No yes/no questions. No two cards ask the same thing.\n"
        f"- Use only what the {noun} says. No outside facts.{marks}\n"
        f"- {language_rule}\n\n"
        "Output format: JSON Lines. One JSON object per line, nothing else (no Markdown, no code fences, no list).\n"
        'Line 1, the set: {"type":"set","title":"…"} (a short title in the cards\' language).\n'
        'Then one line per card, for example: {"front":"…","back":"…"}'
    )
    parts = [f"{noun.capitalize()} title: {title}"]
    if summary:
        parts.append(f"A summary of the {noun}:\n{truncate_to_tokens(summary, SUMMARY_TOKENS)}")
    parts.append(f"{material_label or words['material']}:\n{material}")
    wishes = " ".join((instructions or "").split())[:600]
    if wishes:
        parts.append(
            "The person studying these cards asked for the following. Follow it as far as the rules and the "
            f"{noun} allow (focus, which parts to stress); keep the output format, and never invent facts for it:\n<<<\n{wishes}\n>>>"
        )
    if language:
        parts.append(f"Reminder: write all cards in {language}, not in the language of the {noun} above. {KEEP_LATIN}")
    return [{"role": "system", "content": system}, {"role": "user", "content": "\n\n".join(parts)}]


def normalize_meta(raw: Any, fallback_title: str) -> dict:
    data = raw if isinstance(raw, dict) else {}
    return {"title": plain_text(data.get("title"), LIMITS["title"]) or plain_text(fallback_title, LIMITS["title"]) or "Flashcards"}


def normalize_card(raw: Any, *, source: SourceInfo | None = None) -> dict | None:
    if not isinstance(raw, dict):
        return None
    front = plain_text(raw.get("front") or raw.get("q") or raw.get("question"), LIMITS["front"])
    back = plain_text(raw.get("back") or raw.get("a") or raw.get("answer"), LIMITS["back"])
    if not front or not back or front.casefold() == back.casefold():
        return None
    card: dict[str, Any] = {"front": front, "back": back}
    pointer = _source(raw, source or SourceInfo())
    if pointer:
        card["src"] = pointer
    return card


# ─────────────────────────── spaced review ───────────────────────────

MINUTE = 1 / 1440
LEARNING_STEPS = {"again": 1 * MINUTE, "hard": 6 * MINUTE, "good": 1.0, "easy": 4.0}
RELEARN_STEP = 10 * MINUTE
START_EASE, MIN_EASE, MAX_EASE = 2.5, 1.3, 3.0
MAX_INTERVAL = 365.0


def _clamp_ease(value: float) -> float:
    return round(min(MAX_EASE, max(MIN_EASE, value)), 2)


def next_state(interval_days: float, ease: float, rating: str) -> tuple[float, float, bool]:
    """(new interval in days, new ease, whether this was a lapse) for one rating."""
    if interval_days < 1:
        interval = LEARNING_STEPS[rating]
        return interval, _clamp_ease(ease + 0.15) if rating == "easy" else ease, False
    if rating == "again":
        return RELEARN_STEP, _clamp_ease(ease - 0.2), True
    if rating == "hard":
        return min(MAX_INTERVAL, max(interval_days + 1, interval_days * 1.2)), _clamp_ease(ease - 0.15), False
    good = min(MAX_INTERVAL, max(interval_days + 1, interval_days * ease))
    if rating == "good":
        return good, ease, False
    return min(MAX_INTERVAL, max(good + 1, interval_days * ease * 1.3)), _clamp_ease(ease + 0.15), False


def review(card: Any, rating: str, now: datetime) -> None:
    """Applies one rating to a Flashcard row in place."""
    interval, ease, lapse = next_state(float(card.interval_days or 0), float(card.ease or START_EASE), rating)
    card.interval_days = round(interval, 4)
    card.ease = ease
    card.reps = (card.reps or 0) + 1
    if lapse:
        card.lapses = (card.lapses or 0) + 1
    card.last_reviewed_at = now
    card.due_at = now + timedelta(days=interval)


def preview(interval_days: float, ease: float) -> dict[str, int]:
    """Seconds until the card comes back for each rating, for the review buttons ("1m", "4d")."""
    return {
        rating: round(next_state(float(interval_days), float(ease), rating)[0] * 86400)
        for rating in ("again", "hard", "good", "easy")
    }
