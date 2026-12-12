"""Slide decks: the prompt, reading the model's JSON Lines as they stream, and turning each
line into a valid slide of the shared schema (app/schemas/decks.py, packages/slides).

The model writes data only: one JSON object per line, the deck's own line first, then one line
per slide. Each line is checked on its own the moment it is complete, so a slide reaches the
client while the next is still being written, and one broken line costs one slide, not the deck.
"""

from __future__ import annotations

import asyncio
import json
import logging
import math
import re
import unicodedata
from collections.abc import AsyncIterator, Callable
from contextlib import aclosing
from dataclasses import dataclass
from typing import Any

from pydantic import TypeAdapter, ValidationError

from app.schemas.decks import COUNTS, ICON_NAMES, LAYOUTS, LENGTH_SLIDES, LIMITS, Slide
from app.services.language import output_language_name, source_language_name
from app.services.llm.base import LLMClient, LLMProviderError
from app.services.llm.budget import estimate_tokens, truncate_to_tokens
from app.utils.timestamps import format_timestamp

logger = logging.getLogger(__name__)

SLIDE_ADAPTER: TypeAdapter = TypeAdapter(Slide)
MIN_SLIDES = 4
# What the model may write, at most, for one deck.
MAX_OUTPUT_TOKENS = {"short": 2600, "standard": 4000, "detailed": 5600}
# How much of the transcript goes in. Decks need the gist, not every line.
SOURCE_TOKENS = 24_000
SUMMARY_TOKENS = 3_000
# Transcript lines are merged into steps of about this many seconds.
LINE_SECONDS = 25

RTL_LANGUAGES = re.compile(r"^(ar|fa|he|iw|ur)(-|$)", re.IGNORECASE)


def direction_for(language: str) -> str:
    return "rtl" if RTL_LANGUAGES.match(language or "") else "ltr"


# ─────────────────────────── text limits ───────────────────────────


def display_units(text: str) -> int:
    return sum(2 if unicodedata.east_asian_width(char) in ("W", "F") else 1 for char in text)


def trim(text: Any, limit: int) -> str:
    """`text` as one clean line of at most `limit` display units, cut at a word if it must be."""
    value = re.sub(r"\s+", " ", str(text if text is not None else "")).strip()
    if display_units(value) <= limit:
        return value
    out, units = [], 0
    for char in value:
        units += 2 if unicodedata.east_asian_width(char) in ("W", "F") else 1
        if units > limit - 1:
            break
        out.append(char)
    cut = "".join(out)
    space = cut.rfind(" ")
    if space > len(cut) * 0.6:
        cut = cut[:space]
    return cut.rstrip(" ,;:-–—") + "…"


def balance_marks(text: str) -> str:
    """Keeps `*highlight*` marks only when they pair up, and at most one highlighted part."""
    if text.count("*") % 2:
        return text.replace("*", "")
    seen = 0

    def keep(match: re.Match) -> str:
        nonlocal seen
        seen += 1
        return match.group(0) if seen == 1 and match.group(1).strip() else match.group(1)

    return re.sub(r"\*([^*]*)\*", keep, text)


def title_text(value: Any, limit: int = LIMITS["title"]) -> str:
    return balance_marks(trim(value, limit + 2))


def plain_text(value: Any, limit: int) -> str:
    return trim(value, limit).replace("*", "")


def code_line(value: Any) -> str:
    line = str(value if value is not None else "").replace("\t", "    ").rstrip()
    return line if len(line) <= LIMITS["codeLine"] else line[: LIMITS["codeLine"] - 1] + "…"


# ─────────────────────────── one slide ───────────────────────────


@dataclass(frozen=True)
class SourceInfo:
    """What a deck is made from, and how far a slide's pointer back into it may reach."""

    kind: str = "youtube"  # "youtube" (a second), "pdf" (a page), "webpage" (no pointer)
    duration: float | None = None
    pages: int | None = None


def _source(raw: dict, info: SourceInfo) -> dict | None:
    src = raw.get("src")
    if info.kind == "webpage":
        return None
    if info.kind == "pdf":
        page = raw.get("p", raw.get("page"))
        if page is None and isinstance(src, dict):
            page = src.get("p")
        if isinstance(page, str) and page.strip().isdigit():
            page = int(page)
        if isinstance(page, bool) or not isinstance(page, int) or page < 1 or (info.pages is not None and page > info.pages):
            return None
        return {"p": page}
    duration = info.duration
    value = raw.get("t", raw.get("at"))
    if value is None and isinstance(src, dict):
        value = src.get("t")
    if isinstance(value, str):
        match = re.fullmatch(r"\s*(?:(\d+):)?(\d{1,2}):(\d{2})\s*", value)
        value = (int(match.group(1) or 0) * 3600 + int(match.group(2)) * 60 + int(match.group(3))) if match else None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value < 0:
        return None
    if duration is not None and value > duration + 5:
        return None
    return {"t": int(min(value, duration) if duration is not None else value)}


def _texts(raw: Any, limit: int, low: int, high: int) -> list[str]:
    items = raw if isinstance(raw, list) else []
    values = [plain_text(item.get("text") if isinstance(item, dict) else item, limit) for item in items]
    values = [value for value in values if value][:high]
    return values if len(values) >= low else []


def normalize_slide(raw: Any, *, slide_id: str, duration: float | None = None, source: SourceInfo | None = None) -> dict | None:
    """One model-written slide as a valid slide dict, or None when it cannot be saved."""
    if not isinstance(raw, dict):
        return None
    info = source or SourceInfo("youtube", duration)
    layout = raw.get("layout")
    if layout not in LAYOUTS:
        return None
    slide: dict[str, Any] = {"id": slide_id, "layout": layout}
    src = _source(raw, info)

    if layout == "cover":
        slide |= {"kicker": plain_text(raw.get("kicker"), LIMITS["kicker"]), "title": title_text(raw.get("title")), "subtitle": plain_text(raw.get("subtitle"), LIMITS["subtitle"])}
    elif layout == "section":
        number = re.sub(r"\D", "", str(raw.get("number", "")))[:2]
        slide |= {"number": number.zfill(2) if number else "", "title": title_text(raw.get("title"))}
        subtitle = plain_text(raw.get("subtitle"), LIMITS["subtitle"])
        if subtitle:
            slide["subtitle"] = subtitle
    elif layout == "bullets":
        items = []
        for item in (raw.get("bullets") if isinstance(raw.get("bullets"), list) else [])[: COUNTS["bullets"][1]]:
            text = balance_marks(trim(item.get("text") if isinstance(item, dict) else item, LIMITS["bullet"]))
            if not text:
                continue
            entry: dict[str, Any] = {"text": text}
            item_src = _source(item, info) if isinstance(item, dict) else None
            if item_src:
                entry["src"] = item_src
            items.append(entry)
        if len(items) < COUNTS["bullets"][0]:
            return None
        slide |= {"title": title_text(raw.get("title")), "bullets": items}
    elif layout == "stat":
        value = plain_text(raw.get("value"), LIMITS["value"])
        if not value:
            return None
        slide |= {"value": value, "label": title_text(raw.get("label"), LIMITS["label"]), "context": plain_text(raw.get("context"), LIMITS["context"])}
    elif layout == "quote":
        quote = plain_text(raw.get("quote"), LIMITS["quote"]).strip("\"“”«»")
        if not quote:
            return None
        slide["quote"] = quote
        speaker = plain_text(raw.get("speaker"), LIMITS["speaker"])
        if speaker:
            slide["speaker"] = speaker
    elif layout == "cards":
        cards = []
        for item in (raw.get("cards") if isinstance(raw.get("cards"), list) else [])[: COUNTS["cards"][1]]:
            if not isinstance(item, dict):
                continue
            heading = plain_text(item.get("heading"), LIMITS["cardHeading"])
            text = plain_text(item.get("text"), LIMITS["cardText"])
            if not heading or not text:
                continue
            card: dict[str, Any] = {"icon": item.get("icon") if item.get("icon") in ICON_NAMES else "sparkles", "heading": heading, "text": text}
            card_src = _source(item, info)
            if card_src:
                card["src"] = card_src
            cards.append(card)
        if len(cards) < COUNTS["cards"][0]:
            return None
        slide |= {"title": title_text(raw.get("title")), "cards": cards}
    elif layout == "code":
        steps = _texts(raw.get("steps"), LIMITS["step"], *COUNTS["codeSteps"])
        code = [code_line(line) for line in (raw.get("code") if isinstance(raw.get("code"), list) else [])][: COUNTS["code"][1]]
        while code and not code[-1].strip():
            code.pop()
        if not steps or not code:
            return None
        slide |= {"title": title_text(raw.get("title")), "steps": steps, "file": plain_text(raw.get("file"), LIMITS["file"]), "code": code}
        terminal = [code_line(line) for line in (raw.get("terminal") if isinstance(raw.get("terminal"), list) else []) if str(line).strip()][: COUNTS["terminal"][1]]
        if terminal:
            slide["terminal"] = terminal
    elif layout == "compare":
        sides = {}
        for key in ("left", "right"):
            side = raw.get(key) if isinstance(raw.get(key), dict) else {}
            points = _texts(side.get("points"), LIMITS["point"], *COUNTS["points"])
            heading = plain_text(side.get("heading"), LIMITS["heading"])
            if not points or not heading:
                return None
            sides[key] = {"heading": heading, "points": points}
        slide |= {"title": title_text(raw.get("title")), **sides}
    elif layout == "timeline":
        steps = []
        for item in (raw.get("steps") if isinstance(raw.get("steps"), list) else [])[: COUNTS["timeline"][1]]:
            if not isinstance(item, dict):
                continue
            label = plain_text(item.get("label"), LIMITS["stepLabel"])
            text = plain_text(item.get("text"), LIMITS["stepText"])
            if not label or not text:
                continue
            step: dict[str, Any] = {"label": label, "text": text}
            step_src = _source(item, info)
            if step_src:
                step["src"] = step_src
            steps.append(step)
        if len(steps) < COUNTS["timeline"][0]:
            return None
        slide |= {"title": title_text(raw.get("title")), "steps": steps}
    elif layout == "closing":
        takeaways = _texts(raw.get("takeaways"), LIMITS["takeaway"], *COUNTS["takeaways"])
        if not takeaways:
            return None
        slide |= {"title": title_text(raw.get("title")), "takeaways": takeaways}
        subtitle = plain_text(raw.get("subtitle"), LIMITS["subtitle"])
        if subtitle:
            slide["subtitle"] = subtitle

    if "title" in slide and not slide["title"].replace("*", "").strip():
        return None
    if src:
        slide["src"] = src
    try:
        return SLIDE_ADAPTER.validate_python(slide).model_dump(exclude_none=True)
    except ValidationError:
        logger.info("decks.slide_rejected", extra={"layout": layout})
        return None


def normalize_meta(raw: Any, fallback_title: str) -> dict:
    data = raw if isinstance(raw, dict) else {}
    labels = data.get("labels") if isinstance(data.get("labels"), dict) else {}
    title = plain_text(data.get("title"), LIMITS["deckTitle"]) or plain_text(fallback_title, LIMITS["deckTitle"]) or "Slides"
    return {
        "title": title,
        "labels": {
            "part": plain_text(labels.get("part"), 20) or "Part",
            "vs": plain_text(labels.get("vs"), 12) or "vs",
        },
    }


# ─────────────────────────── reading the stream ───────────────────────────


def parse_line(line: str) -> Any:
    """One line of model output as JSON, or None for anything else (fences, chatter, a list wrapper)."""
    text = line.strip().rstrip(",")
    if not text or text.startswith("```") or text in ("[", "]"):
        return None
    if text.startswith("data:"):
        text = text[5:].strip()
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        return json.loads(text[start : end + 1])
    except json.JSONDecodeError:
        return None


def _escape_stray_backslashes(text: str) -> str:
    """Models write LaTeX such as `\\sigma` with one backslash, which is not valid JSON."""
    return re.sub(
        r'\\(u[0-9a-fA-F]{4}|["\\/bfnrt]|)',
        lambda match: match.group(0) if match.group(1) else "\\\\",
        text,
    )


async def json_lines(chunks: AsyncIterator[str]) -> AsyncIterator[Any]:
    """Complete top-level JSON objects from a stream of model text, as soon as each one closes.

    Reads braces rather than lines, so a model that pretty-prints, wraps the objects in an
    array or a code fence, or writes several on one line still streams slide by slide.
    `<think>` blocks are skipped."""
    pending = ""   # text not yet scanned (kept short: only a possible partial "<think>" tag)
    depth = 0
    in_string = False
    escaped = False
    thinking = False
    current: list[str] = []
    async with aclosing(chunks) as stream:
        async for chunk in stream:
            pending += chunk
            out: list[str] = []
            index = 0
            while index < len(pending):
                if depth == 0 and not in_string:
                    if thinking:
                        end = pending.find("</think>", index)
                        if end < 0:
                            # Keep a tail: "</think>" may be split across chunks.
                            index = max(index, len(pending) - len("</think>") + 1)
                            break
                        thinking, index = False, end + len("</think>")
                        continue
                    if pending.startswith("<think>", index):
                        thinking, index = True, index + len("<think>")
                        continue
                    if "<think>".startswith(pending[index:]) and len(pending) - index < len("<think>"):
                        break  # maybe the start of a tag: wait for more text
                char = pending[index]
                index += 1
                if depth == 0:
                    if char == "{":
                        depth = 1
                        current = ["{"]
                    continue
                current.append(char)
                if in_string:
                    if escaped:
                        escaped = False
                    elif char == "\\":
                        escaped = True
                    elif char == '"':
                        in_string = False
                elif char == '"':
                    in_string = True
                elif char == "{":
                    depth += 1
                elif char == "}":
                    depth -= 1
                    if depth == 0:
                        out.append("".join(current))
                        current = []
            pending = pending[index:]
            for text in out:
                try:
                    yield json.loads(text)
                except json.JSONDecodeError:
                    try:
                        yield json.loads(_escape_stray_backslashes(text))
                    except json.JSONDecodeError:
                        continue


# ─────────────────────────── the prompt ───────────────────────────


def condensed_transcript(segments, *, tokens: int = SOURCE_TOKENS) -> tuple[str, float | None]:
    """The transcript as `[mm:ss] text` lines about every 25 seconds, within `tokens`, and its length in seconds."""
    lines: list[str] = []
    current: list[str] = []
    start: float | None = None
    last = 0.0
    for segment in segments:
        text = str(segment.text).strip()
        if not text:
            continue
        seconds = float(segment.start_seconds)
        last = max(last, seconds)
        if start is None:
            start = seconds
        if seconds - start >= LINE_SECONDS and current:
            lines.append(f"[{format_timestamp(start)}] {' '.join(current)}")
            current, start = [], seconds
        current.append(text)
    if current and start is not None:
        lines.append(f"[{format_timestamp(start)}] {' '.join(current)}")
    text = "\n".join(lines)
    if estimate_tokens(text) > tokens:
        # Keep the whole span of the video: drop every other line until it fits.
        step = 2
        while estimate_tokens(text) > tokens and step < 64:
            text = "\n".join(lines[::step])
            step *= 2
        text = truncate_to_tokens(text, tokens)
    duration = last + 30 if lines else None
    return text, duration


# What each kind of source is called in the prompt, and how a slide points back into it.
KIND_WORDS = {
    "youtube": {
        "noun": "video", "a": "a video", "material": "Transcript, with timestamps",
        "marks": 'Every slide may have "t": the second in the video it comes from (from the [mm:ss] marks; 1:05 is 65).',
    },
    "webpage": {"noun": "web page", "a": "a web page", "material": "The page text", "marks": ""},
    "pdf": {
        "noun": "document", "a": "a document", "material": "The document text",
        "marks": 'Every slide may have "p": the page it comes from (from the [Page N] marks).',
    },
}


# Latin-script words stay as written: "Rust" is never respelled as "روست" or "拉斯特".
KEEP_LATIN = (
    "Keep English and other Latin-script words exactly as written in their original spelling: product, brand, "
    "technology and programming terms (Rust, Python, React, API, GPU), names of people and places, acronyms, "
    "commands and file names. Never transliterate them into the slide language's script "
    "(not روست for Rust, not 拉斯特) and never translate them."
)


def schema_guide(noun: str = "source", marks: str = "") -> str:
    return f"""Layouts and their fields (keep to the length limits; a CJK character counts as two):
- cover: kicker (≤48), title (≤70), subtitle (≤160). Always the first slide.
- section: number ("01", "02"…), title (≤70), subtitle (≤160, optional). A divider before each major part.
- bullets: title (≤70), bullets: 2–5 of {{text (≤110), t?}}.
- stat: value (≤12, a real number from the {noun} such as "3×", "40%", "1M"), label (≤60), context (≤140).
- quote: quote (≤200, the speaker's or author's actual words from the {noun}), speaker (≤60).
- cards: title (≤70), cards: 3–4 of {{icon, heading (≤32), text (≤120), t?}}.
- code: title (≤70), steps: 2–4 short explanations (≤80), file (a file name), code: up to 12 lines (≤60 chars), terminal: up to 6 lines, commands start with "$ ". Only when the {noun} shows code.
- compare: title (≤70), left and right: {{heading (≤24), points: 2–4 (≤70)}}.
- timeline: title (≤70), steps: 3–5 of {{label (≤24), text (≤80), t?}}. For an ordered process or a history.
- closing: title (≤70), subtitle (≤160, optional: what comes next), takeaways: 3 (≤110). Always the last slide.{chr(10) + marks if marks else ""}"""


SCHEMA_GUIDE = schema_guide("source", 'A slide may carry "t" (a second in a video) or "p" (a page): keep any that exist, never invent one.')


def deck_messages(
    *,
    title: str,
    material: str,
    summary: str | None = None,
    output_language: str | None,
    source_language: str | None,
    length: str,
    kind: str = "youtube",
    anchored: bool = True,
    material_label: str | None = None,
    instructions: str | None = None,
) -> list[dict[str, str]]:
    """The deck prompt. `material` is the source (its text, or notes made from it); `summary`
    is an optional digest to take the structure from; `anchored` says `material` carries the
    [mm:ss] or [Page N] marks that slides point back to."""
    words = KIND_WORDS.get(kind, KIND_WORDS["youtube"])
    noun = words["noun"]
    language = output_language_name(output_language) or source_language_name(source_language)
    language_rule = (
        f"Write every slide's text in {language}, whatever the {noun}'s language. Keep code, commands, file names and product names as they are. {KEEP_LATIN}"
        if language
        else f"Write every slide's text in the {noun}'s own language. Keep code, commands, file names and product names as they are. {KEEP_LATIN}"
    )
    count = LENGTH_SLIDES.get(length, 10)
    marks = words["marks"] if anchored else ""
    system = (
        f"You turn {words['a']} into a clear, striking slide deck for a learner. You write the content only: "
        "each slide picks a layout and fills its fields; the design is applied later.\n\n"
        f"{schema_guide(noun, marks)}\n\n"
        f"Icons (cards only): {', '.join(ICON_NAMES)}.\n\n"
        "Rules:\n"
        f"- About {count} slides in total ({max(MIN_SLIDES + 1, count - 2)}–{count + 2}), following the {noun}'s order.\n"
        "- Start with cover, end with closing. Vary the layouts; never use the same layout three times in a row.\n"
        f"- Use only what the {noun} says. No invented numbers, quotes, names or claims.\n"
        f"- Slide text is short and concrete: no full sentences copied from the {noun}, no filler.\n"
        "- In any title you may mark the one key word or phrase with asterisks, like \"Getting started with *Rust*\". At most one per title.\n"
        f"- {language_rule}\n\n"
        "Output format: JSON Lines. One JSON object per line, nothing else (no Markdown, no code fences, no list).\n"
        'Line 1, the deck: {"type":"deck","title":"…","labels":{"part":"the word for Part","vs":"the word for versus"}} in the slides\' language.\n'
        'Then one line per slide, for example: {"layout":"cards","title":"…","cards":[{"icon":"terminal","heading":"…","text":"…"}]}'
    )
    parts = [f"{noun.capitalize()} title: {title}"]
    if summary:
        parts.append(f"A summary of the {noun} (use it for structure):\n{truncate_to_tokens(summary, SUMMARY_TOKENS)}")
    parts.append(f"{material_label or words['material']}:\n{material}")
    wishes = " ".join((instructions or "").split())[:600]
    if wishes:
        # The person's own wishes shape audience, focus, tone and order, within the rules: they
        # cannot change the output format or ask for facts the source doesn't have.
        parts.append(
            "The person making this deck asked for the following. Follow it as far as the rules and the "
            f"{noun} allow (audience, focus, tone, which parts to stress, extra slides drawn from the {noun}); "
            f"keep the output format, and never invent facts for it:\n<<<\n{wishes}\n>>>"
        )
    if language:
        # Said again after the material: a long English source can drown the rule at the top.
        parts.append(f"Reminder: write all slide text in {language}, not in the language of the {noun} above. {KEEP_LATIN}")
    return [{"role": "system", "content": system}, {"role": "user", "content": "\n\n".join(parts)}]


# ─────────────────────────── a source that is too big for one request ───────────────────────────

# A source up to this size goes into the deck request whole; a bigger one is read in parts first.
SHORT_SOURCE_TOKENS = 12_000
CHUNK_TOKENS = 5_000
MAX_CHUNK_TOKENS = 9_000
MAX_CHUNKS = 14
NOTES_CONCURRENCY = 3


def split_chunks(text: str, chunk_tokens: int) -> list[str]:
    """`text` cut at line breaks into parts of about `chunk_tokens` each."""
    chunks: list[str] = []
    current: list[str] = []
    used = 0
    for line in text.split("\n"):
        cost = estimate_tokens(line) + 1
        if current and used + cost > chunk_tokens:
            chunks.append("\n".join(current))
            current, used = [], 0
        current.append(line)
        used += cost
    if current:
        chunks.append("\n".join(current))
    return chunks


@dataclass(frozen=True)
class Prepared:
    """What goes into the deck request: the material, an optional summary beside it, and whether
    the material carries the [mm:ss] / [Page N] marks that slides point back to."""

    material: str
    summary: str | None = None
    anchored: bool = True
    label: str | None = None
    duration: float | None = None


SPARSE_TIMELINE_TOKENS = 4_000

# What the material is read for: (what the notes help build, "too long to turn into …", "read enough of this to make …").
PURPOSES = {
    "slides": ("slides", "slides", "slides"),
    "quiz": ("quiz questions", "a quiz", "a quiz"),
    "flashcards": ("flashcards", "flashcards", "flashcards"),
    "whiteboard": ("a lesson taught on a whiteboard", "a whiteboard lesson", "a whiteboard lesson"),
}


def material_tokens(*, kind: str, text: str, summary: str | None = None) -> int:
    """About how many tokens the model reads to make something from this source, mirroring
    `prepare_material`: its price is one block of credits per 30k of them, like a summary."""
    if kind == "pdf" and summary:
        return estimate_tokens(summary)
    total = estimate_tokens(text)
    if kind == "youtube" and summary and total > SHORT_SOURCE_TOKENS:
        return SPARSE_TIMELINE_TOKENS + estimate_tokens(summary)
    return total


async def prepare_material(
    llm: LLMClient,
    *,
    kind: str,
    title: str,
    text: str,
    summary: str | None = None,
    segments: list | None = None,
    on_stage: Callable[[str], None] | None = None,
    purpose: str = "slides",
) -> Prepared:
    """Chooses what the deck is made from.

    A short source goes in whole. A long video takes its saved summary plus a sparse timeline
    (so slides can still point at moments); a PDF takes its summary, as a PDF can be huge. With
    no summary, a long source is read in parts and the notes are used instead."""
    noun = KIND_WORDS.get(kind, KIND_WORDS["youtube"])["noun"]
    if kind == "pdf" and summary:
        return Prepared(summary, anchored=False, label=f"A summary of the {noun}")
    duration = None
    if kind == "youtube" and segments is not None:
        sparse, duration = condensed_transcript(segments, tokens=SPARSE_TIMELINE_TOKENS)
        if estimate_tokens(text) > SHORT_SOURCE_TOKENS and summary:
            return Prepared(sparse, summary=summary, duration=duration)
    if estimate_tokens(text) <= SHORT_SOURCE_TOKENS:
        return Prepared(text, anchored=kind != "webpage", duration=duration)
    notes = await digest_source(llm, kind=kind, title=title, text=text, on_stage=on_stage, purpose=purpose)
    return Prepared(notes, anchored=kind != "webpage", label=f"Notes on the {noun}, made part by part", duration=duration)


def notes_messages(*, kind: str, title: str, chunk: str, index: int, total: int, purpose: str = "slides") -> list[dict[str, str]]:
    words = KIND_WORDS.get(kind, KIND_WORDS["youtube"])
    marks = {"youtube": "[mm:ss] ", "pdf": "[Page N] "}.get(kind)
    keep = f" Keep the {marks.strip()} marks next to the points they anchor." if marks else ""
    system = (
        f"You read one part of {words['a']} and write study notes for it, to be used later to build {PURPOSES.get(purpose, PURPOSES['slides'])[0]}. "
        "Keep every concrete fact, number, name, definition, step, and any code or command that matters; drop filler and repetition."
        f"{keep} Plain lines starting with \"- \", at most 250 words, no introduction or conclusion. "
        f"Write in the same language as the {words['noun']}. {KEEP_LATIN}"
    )
    user = f"{words['noun'].capitalize()} title: {title}\nPart {index} of {total}:\n{chunk}"
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


async def digest_source(
    llm: LLMClient, *, kind: str, title: str, text: str, on_stage: Callable[[str], None] | None = None, purpose: str = "slides",
) -> str:
    """Notes for a source too big for one request, made part by part (a few at a time) and joined.

    Raises ValueError when the source is too long or too many parts could not be read."""
    total_tokens = estimate_tokens(text)
    if total_tokens > MAX_CHUNKS * MAX_CHUNK_TOKENS:
        raise ValueError(f"This is too long to turn into {PURPOSES.get(purpose, PURPOSES['slides'])[1]} in one go.")
    chunk_tokens = min(MAX_CHUNK_TOKENS, max(CHUNK_TOKENS, math.ceil(total_tokens / MAX_CHUNKS)))
    chunks = split_chunks(text, chunk_tokens)
    gate = asyncio.Semaphore(NOTES_CONCURRENCY)
    done = 0

    async def read(index: int, chunk: str) -> str | None:
        nonlocal done
        async with gate:
            messages = notes_messages(kind=kind, title=title, chunk=chunk, index=index + 1, total=len(chunks), purpose=purpose)
            notes = None
            for _ in range(2):
                try:
                    notes = await llm.complete(messages, temperature=0.2, max_tokens=1_400)
                    break
                except LLMProviderError as error:
                    logger.warning("decks.notes_failed", extra={"model": getattr(llm, "model_id", None), "status_code": error.status_code})
                    # A failing model is swapped for the next one, once, then this part is left out.
                    if not llm.switch_model():
                        break
            done += 1
            if on_stage:
                on_stage(f"Reading in parts… {done} of {len(chunks)}")
            notes = re.sub(r"<think>.*?</think>", "", notes or "", flags=re.DOTALL).strip()
            return notes or None

    if on_stage:
        on_stage(f"Reading in parts… 0 of {len(chunks)}")
    async with llm.multi_pass():
        results = await asyncio.gather(*(read(index, chunk) for index, chunk in enumerate(chunks)))
    ok = [(index, notes) for index, notes in enumerate(results) if notes]
    if len(ok) < max(1, len(chunks) // 2 + len(chunks) % 2):
        raise ValueError(f"Couldn't read enough of this to make {PURPOSES.get(purpose, PURPOSES['slides'])[2]}. Please try again.")
    return "\n\n".join(f"[Part {index + 1} of {len(chunks)}]\n{notes}" for index, notes in ok)


def rewrite_messages(*, deck_title: str, outline: list[str], slide: dict, instruction: str | None, language: str) -> list[dict[str, str]]:
    name = output_language_name(language) or source_language_name(language) or "the slide's current language"
    system = (
        "You rewrite one slide of a slide deck. Reply with one JSON object only: the slide, with the same "
        "\"layout\" unless the instruction asks for another, using the same fields and length limits.\n\n"
        f"{SCHEMA_GUIDE}\n\nIcons (cards only): {', '.join(ICON_NAMES)}.\n\n"
        f"Write in {name}. Keep the facts of the original slide; do not invent new ones. Keep any \"t\" values. {KEEP_LATIN}"
    )
    user = (
        f"Deck: {deck_title}\nSlides in the deck: {' | '.join(outline)}\n\n"
        f"The slide:\n{json.dumps(slide, ensure_ascii=False)}\n\n"
        + (f"Instruction: {instruction}" if instruction else "Instruction: make it clearer, tighter and more striking.")
    )
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


async def rewrite_slide(llm: LLMClient, messages: list[dict[str, str]]) -> Any:
    """The model's rewritten slide as parsed JSON, or None."""
    text = ""
    async with llm.multi_pass():
        try:
            text = await llm.complete(messages, temperature=0.5, max_tokens=900, response_format={"type": "json_object"})
        except LLMProviderError as exc:
            if exc.status_code not in (400, 422):
                raise
            # Some models do not take response_format=json_object; once more without it.
            text = await llm.complete(messages, temperature=0.5, max_tokens=900)
    text = re.sub(r"<think>.*?</think>", "", text, flags=re.DOTALL).strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text).strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        return parse_line(text.replace("\n", " "))


def outline_of(slides: list[dict]) -> list[str]:
    return [f"{slide.get('layout')}: {str(slide.get('title') or slide.get('quote') or slide.get('value') or '').replace('*', '')[:60]}" for slide in slides]
