"""Slide decks: reading the model's JSON Lines and turning each line into a valid slide."""

import re
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.schemas.decks import ICON_NAMES, LAYOUTS, THEMES, DeckUpdate, RewriteSlideRequest
from app.services import decks

SLIDES_SCHEMA = Path(__file__).resolve().parents[4] / "packages" / "slides" / "src" / "schema.ts"


async def _chunks(*parts):
    for part in parts:
        yield part


async def _collect(iterator):
    return [item async for item in iterator]


# ─────────────────────────── the shared schema ───────────────────────────


def _ts_list(name: str) -> list[str]:
    source = SLIDES_SCHEMA.read_text(encoding="utf-8")
    block = re.search(rf"export const {name}\s*=\s*\[(.*?)\]\s*as const", source, re.DOTALL)
    assert block, f"{name} not found in packages/slides/src/schema.ts"
    return re.findall(r"'([^']+)'", block.group(1))


def test_the_backend_and_the_renderer_agree_on_icons_layouts_and_themes():
    assert _ts_list("ICON_NAMES") == list(ICON_NAMES)
    assert _ts_list("LAYOUTS") == list(LAYOUTS)
    assert _ts_list("THEMES") == list(THEMES)


# ─────────────────────────── reading the stream ───────────────────────────


@pytest.mark.asyncio
async def test_lines_are_read_whole_across_chunk_boundaries_and_chatter_is_skipped():
    stream = _chunks(
        "<think>plan the deck\n{\"not\": \"this\"}\n</think>",
        '```json\n{"type":"deck","title":"Ru',
        'st"}\n{"layout":"cover","title":"A"}\nHere you go!\n',
        '{"layout":"quote","quote":"Hi"}',
    )
    assert await _collect(decks.json_lines(stream)) == [
        {"type": "deck", "title": "Rust"},
        {"layout": "cover", "title": "A"},
        {"layout": "quote", "quote": "Hi"},
    ]


@pytest.mark.asyncio
async def test_pretty_printed_arrays_fences_and_split_think_tags_still_stream_slide_by_slide():
    text = (
        '<think>planning {not json}</think>\n```json\n[\n  {\n    "type": "deck",\n    "title": "A } b"\n  },\n'
        '  {"layout": "cover", "title": "Say \\"hi\\" {"}, {"layout": "quote", "quote": "Q"}\n]\n```'
    )
    # Cut into 7-character chunks so tags, strings and escapes straddle chunk boundaries.
    stream = _chunks(*[text[n:n + 7] for n in range(0, len(text), 7)])
    assert await _collect(decks.json_lines(stream)) == [
        {"type": "deck", "title": "A } b"},
        {"layout": "cover", "title": 'Say "hi" {'},
        {"layout": "quote", "quote": "Q"},
    ]


def test_a_line_wrapped_in_a_list_or_sse_framing_still_parses():
    assert decks.parse_line('  {"a": 1},') == {"a": 1}
    assert decks.parse_line('data: {"a": 2}') == {"a": 2}
    assert decks.parse_line("[") is None
    assert decks.parse_line('{"broken": ') is None


# ─────────────────────────── text limits ───────────────────────────


def test_long_text_is_cut_at_a_word_and_wide_characters_count_double():
    assert decks.trim("short", 20) == "short"
    cut = decks.trim("The quick brown fox jumps over the lazy dog", 20)
    assert cut.endswith("…") and decks.display_units(cut) <= 20 and " jum" not in cut
    assert decks.display_units("漢字ab") == 6
    assert decks.display_units(decks.trim("漢" * 40, 20)) <= 20


def test_highlight_marks_survive_only_when_they_pair_up_and_only_once():
    assert decks.balance_marks("Getting started with *Rust*") == "Getting started with *Rust*"
    assert decks.balance_marks("*One* and *two*") == "*One* and two"
    assert decks.balance_marks("Odd *mark") == "Odd mark"


# ─────────────────────────── one slide ───────────────────────────


def test_a_bullets_slide_keeps_its_items_and_their_timestamps():
    slide = decks.normalize_slide(
        {"layout": "bullets", "title": "Why *Rust*", "t": "1:05", "bullets": [{"text": "Fast", "t": 70}, "Safe", {"text": ""}]},
        slide_id="s2", duration=600,
    )
    assert slide == {
        "id": "s2", "layout": "bullets", "title": "Why *Rust*", "src": {"t": 65},
        "bullets": [{"text": "Fast", "src": {"t": 70}}, {"text": "Safe"}],
    }


def test_slides_with_too_little_in_them_are_dropped():
    assert decks.normalize_slide({"layout": "bullets", "title": "T", "bullets": ["only one"]}, slide_id="a", duration=None) is None
    assert decks.normalize_slide({"layout": "stat", "value": "", "label": "x"}, slide_id="a", duration=None) is None
    assert decks.normalize_slide({"layout": "cards", "title": "T", "cards": [{"heading": "a", "text": "b"}]}, slide_id="a", duration=None) is None
    assert decks.normalize_slide({"layout": "nope", "title": "T"}, slide_id="a", duration=None) is None
    assert decks.normalize_slide("not a dict", slide_id="a", duration=None) is None


def test_unknown_icons_become_sparkles_and_timestamps_past_the_end_are_dropped():
    slide = decks.normalize_slide({
        "layout": "cards", "title": "Tools", "t": 9999,
        "cards": [{"icon": "unicorn", "heading": "Cargo", "text": "Builds"}, {"icon": "terminal", "heading": "rustc", "text": "Compiles", "t": 30},
                  {"icon": "book", "heading": "Docs", "text": "Offline"}],
    }, slide_id="s3", duration=300)
    assert [card["icon"] for card in slide["cards"]] == ["sparkles", "terminal", "book"]
    assert "src" not in slide
    assert slide["cards"][1]["src"] == {"t": 30}


def test_every_layout_normalizes_to_the_shared_schema():
    samples = [
        {"layout": "cover", "kicker": "Ch 1", "title": "Getting started", "subtitle": "Install"},
        {"layout": "section", "number": "1", "title": "Install"},
        {"layout": "stat", "value": "3×", "label": "faster", "context": "than before"},
        {"layout": "quote", "quote": "“Ship it”", "speaker": "Ferris"},
        {"layout": "code", "title": "Hello", "steps": ["Write", "Run"], "file": "main.rs", "code": ["fn main() {", "\tprintln!(\"hi\");", "}", ""], "terminal": ["$ cargo run", ""]},
        {"layout": "compare", "title": "A vs B", "left": {"heading": "A", "points": ["x", "y"]}, "right": {"heading": "B", "points": ["z", "w"]}},
        {"layout": "timeline", "title": "Steps", "steps": [{"label": "1", "text": "a"}, {"label": "2", "text": "b"}, {"label": "3", "text": "c"}]},
        {"layout": "closing", "title": "Done", "takeaways": ["one", "two", "three"]},
    ]
    results = [decks.normalize_slide(raw, slide_id=f"s{n}", duration=None) for n, raw in enumerate(samples)]
    assert all(results), results
    assert results[1]["number"] == "01"
    assert results[3]["quote"] == "Ship it"
    assert results[4]["code"] == ["fn main() {", '    println!("hi");', "}"] and results[4]["terminal"] == ["$ cargo run"]


def test_the_deck_line_gives_a_title_and_labels_with_fallbacks():
    assert decks.normalize_meta({"title": "Rust", "labels": {"part": "الجزء"}}, "Video") == {"title": "Rust", "labels": {"part": "الجزء", "vs": "vs"}}
    assert decks.normalize_meta(None, "Video title")["title"] == "Video title"


# ─────────────────────────── the prompt ───────────────────────────


def test_the_transcript_is_condensed_to_timestamped_steps_with_its_length():
    segments = [SimpleNamespace(text=f"line {n}", start_seconds=n * 10) for n in range(9)]
    text, duration = decks.condensed_transcript(segments)
    assert text.splitlines()[0] == "[00:00] line 0 line 1 line 2"
    assert text.splitlines()[1].startswith("[00:30] line 3")
    assert duration == 80 + 30


def test_a_long_transcript_keeps_its_whole_span_within_the_budget():
    segments = [SimpleNamespace(text="word " * 40, start_seconds=n * 30) for n in range(400)]
    text, _ = decks.condensed_transcript(segments, tokens=2_000)
    assert decks.estimate_tokens(text) <= 2_000
    assert text.splitlines()[0].startswith("[00:00]")


def test_the_prompt_asks_for_the_output_language_and_the_length():
    messages = decks.deck_messages(title="Rust", material="[00:00] hi", summary=None, output_language="ar", source_language="en", length="short")
    system = messages[0]["content"]
    assert "Arabic" in system and "About 6 slides" in system
    assert "Video title: Rust" in messages[1]["content"]


# ─────────────────────────── editing requests ───────────────────────────


def test_a_save_with_duplicate_slide_ids_is_refused():
    slide = {"id": "a", "layout": "quote", "quote": "x"}
    with pytest.raises(ValueError):
        DeckUpdate(base_revision=1, slides=[slide, slide])
    assert DeckUpdate(base_revision=1, slides=[slide]).slides[0].id == "a"
    with pytest.raises(ValueError):
        DeckUpdate(base_revision=1, slides=[{**slide, "script": "<x>"}])


def test_a_rewrite_may_carry_the_slide_as_the_editor_shows_it():
    request = RewriteSlideRequest(instruction="shorter", slide={"id": "s1", "layout": "stat", "value": "3×", "label": "faster"})
    assert request.slide.layout == "stat"


# ─────────────────────────── billing ───────────────────────────


def test_a_deck_costs_three_credits_and_a_rewrite_costs_nothing():
    from app.services.billing.credits import action_credits

    assert action_credits("slide_deck", 1) == 3
    assert action_credits("slide_rewrite", 1) == 0


def test_every_slide_prompt_keeps_latin_words_as_written():
    from app.services.decks import KEEP_LATIN, deck_messages, notes_messages, rewrite_messages

    built = deck_messages(title="Rust", material="x", output_language="ar", source_language="en", length="short")
    notes = notes_messages(kind="youtube", title="Rust", chunk="x", index=1, total=2)
    rewrite = rewrite_messages(deck_title="Rust", outline=["a"], slide={"layout": "cover"}, instruction=None, language="ar")
    for messages in (built, notes, rewrite):
        assert KEEP_LATIN in messages[0]["content"]


# ─────────────────────────── the person's brand and instructions ───────────────────────────

def test_labels_accept_a_logo_and_brand_color():
    from app.schemas.decks import DeckLabels

    labels = DeckLabels(brand="Cairo University", logo="data:image/png;base64,iVBORw0KGgo=", accent="#1A2b3C")
    assert labels.logo.startswith("data:image/png;base64,")
    assert labels.accent == "#1A2b3C"


@pytest.mark.parametrize("logo", [
    "https://example.com/logo.png",
    "data:text/html;base64,PGgxPg==",
    "data:image/png;base64,not base64!",
    "data:image/png;base64," + "A" * 200_000,
], ids=["remote-url", "not-an-image", "not-base64", "too-big"])
def test_labels_refuse_a_logo_that_is_not_a_small_inline_image(logo):
    from pydantic import ValidationError

    from app.schemas.decks import DeckLabels

    with pytest.raises(ValidationError):
        DeckLabels(logo=logo)


def test_labels_refuse_a_color_that_is_not_hex():
    from pydantic import ValidationError

    from app.schemas.decks import DeckLabels

    with pytest.raises(ValidationError):
        DeckLabels(accent="red; background:url(x)")


def test_deck_prompt_carries_the_persons_instructions():
    from app.services.decks import deck_messages

    built = deck_messages(
        title="Rust", material="x", output_language=None, source_language="en", length="short",
        instructions="  For first-year students,\n add exam tips ",
    )
    user = built[1]["content"]
    assert "For first-year students, add exam tips" in user
    assert "never invent facts" in user


def test_deck_prompt_without_instructions_has_no_wishes_block():
    from app.services.decks import deck_messages

    built = deck_messages(title="Rust", material="x", output_language=None, source_language="en", length="short")
    assert "<<<" not in built[1]["content"]


def test_create_request_caps_instructions():
    from pydantic import ValidationError

    from app.schemas.decks import CreateDeckRequest

    CreateDeckRequest(source_url="https://www.youtube.com/watch?v=abcdefghijk", instructions="a" * 600)
    with pytest.raises(ValidationError):
        CreateDeckRequest(source_url="https://www.youtube.com/watch?v=abcdefghijk", instructions="a" * 601)
