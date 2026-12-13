"""Unit tests for AI Whiteboard Tutor normalization, prompts, billing, and SSE streaming."""

from __future__ import annotations

import asyncio
import json
from contextlib import asynccontextmanager
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.auth.security import AuthenticatedUser, get_current_user
from app.main import app
from app.routes import study_common, whiteboard as whiteboard_routes
from app.routes.study_common import StudySource
from app.services.billing.credits import action_credits
from app.services.board_voice import LESSON_CHARS, VoiceBudget, is_voice_key
from app.services.decks import Prepared, SourceInfo
from app.schemas.whiteboard import MAX_DRAWS
from app.services.whiteboard import (
    REASONING_EFFORT,
    SAY_LIMIT,
    normalize_draw,
    lesson_language,
    normalize_meta,
    normalize_step,
    whiteboard_messages,
)

VIDEO = SourceInfo("youtube", duration=600)
PDF = SourceInfo("pdf", pages=15)


# ─────────────────────────── normalization ───────────────────────────


def test_beat_keeps_what_is_said_with_what_is_drawn():
    step = normalize_step(
        {
            "page": "Rolling downhill",
            "say": "Imagine a ball on a hill.",
            "draw": [
                {"do": "icon", "name": "ball", "text": "Our guess", "id": "Ball 1", "at": [30, 40], "color": "blue"},
                {"do": "arrow", "from": "ball 1", "to": "low", "text": "downhill"},
                {"do": "mark", "on": "ball 1", "how": "scribble"},
                {"do": "erase", "on": "ball 1"},
            ],
            "t": "1:05",
        },
        step_id="s1",
        source=VIDEO,
    )
    assert step == {
        "id": "s1",
        "kind": "beat",
        "say": "Imagine a ball on a hill.",
        "page": "Rolling downhill",
        "draw": [
            {"do": "icon", "name": "ball", "text": "Our guess", "id": "ball-1", "at": [30.0, 40.0], "color": "blue"},
            {"do": "arrow", "from": "ball-1", "to": "low", "text": "downhill"},
            {"do": "mark", "on": "ball-1", "how": "circle"},
            {"do": "erase", "on": "ball-1"},
        ],
        "src": {"t": 65},
    }


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ({"do": "write", "text": "2 * 3", "size": "huge"}, {"do": "write", "text": "2 * 3", "size": "m"}),
        ({"do": "write", "text": "x", "at": [140, -5], "color": "pink"}, {"do": "write", "text": "x", "size": "m", "at": [100.0, 0.0]}),
        ({"do": "box", "text": "Input", "shape": "circle"}, {"do": "box", "text": "Input", "shape": "circle"}),
        ({"do": "icon", "name": "unicorn", "text": "Magic"}, {"do": "write", "text": "Magic", "size": "m"}),
        ({"do": "formula", "latex": "$\\frac{a}{b}$"}, {"do": "formula", "latex": "\\frac{a}{b}"}),
        ({"do": "formula", "latex": "\x0crac{a}{b}"}, {"do": "formula", "latex": "\\frac{a}{b}"}),
        ({"do": "plot", "points": [[0, 0], ["1", 2], [True, 1]], "x": "time"}, {"do": "plot", "points": [[0.0, 0.0], [1.0, 2.0]], "x": "time"}),
        ({"do": "sketch", "path": "M10 10 L90 90"}, {"do": "sketch", "path": "M10 10 L90 90"}),
    ],
)
def test_draw_moves_are_cleaned(raw, expected):
    assert normalize_draw(raw) == expected


@pytest.mark.parametrize(
    "raw",
    [
        None,
        "write",
        {"do": "dance"},
        {"do": "write"},
        {"do": "icon", "name": "unicorn"},
        {"do": "arrow", "from": "a", "to": "a"},
        {"do": "mark", "how": "circle"},
        {"do": "plot", "points": [[0, 1]]},
        {"do": "sketch", "path": "<script>alert(1)</script>"},
        {"do": "formula", "latex": "x+" * 200},
    ],
)
def test_draw_moves_that_cannot_be_drawn_are_dropped(raw):
    assert normalize_draw(raw) is None


def test_beat_draws_only_so_much():
    moves = [{"do": "write", "text": f"w{i}"} for i in range(20)]
    step = normalize_step({"say": "A lot.", "draw": moves}, step_id="s1")
    assert len(step["draw"]) == MAX_DRAWS


def test_question_for_the_student():
    raw = {
        "say": "Your turn.",
        "question": "Which way does the ball roll?",
        "options": ["Up", "Down"],
        "answer": "Down",
        "right": "Yes!",
        "wrong": "Look at the slope again.",
        "why": "It follows the slope.",
    }
    step = normalize_step(raw, step_id="s4")
    assert step == {"id": "s4", "kind": "ask", **raw, "answer": 1}


@pytest.mark.parametrize("change", [{"answer": 2}, {"answer": True}, {"answer": "Left"}, {"options": ["Up"]}, {"options": ["Up", ""]}])
def test_question_without_a_usable_answer_is_dropped(change):
    raw = {"say": "Your turn.", "question": "Which way?", "options": ["Up", "Down"], "answer": 0} | change
    assert normalize_step(raw, step_id="s1") is None


@pytest.mark.parametrize("raw", [None, [], {"type": "board", "title": "T"}, {"draw": [{"do": "write", "text": "silent"}]}])
def test_lines_without_anything_to_say_are_dropped(raw):
    assert normalize_step(raw, step_id="s1") is None


def test_speech_is_free_of_timestamps_and_fits_the_voice():
    step = normalize_step({"say": "The slope [01:23] is **steep** (6-22)."}, step_id="s1")
    assert step["say"] == "The slope is steep."
    long = normalize_step({"say": "word " * 400}, step_id="s2")
    assert len(long["say"]) <= SAY_LIMIT


def test_source_outside_the_material_is_dropped_or_clamped():
    step = normalize_step({"say": "Hi.", "t": 99999}, step_id="s1", source=VIDEO)
    assert step.get("src", {"t": 0})["t"] <= 600


def test_normalize_meta_falls_back_to_source_title():
    assert normalize_meta({}, "Source title") == {"title": "Source title", "subtitle": ""}


# ─────────────────────────── prompts & billing ───────────────────────────


@pytest.mark.parametrize("style", ["simple", "structured", "exam"])
def test_whiteboard_prompts_include_style_language_and_context(style):
    msgs = whiteboard_messages(
        title="Neural Nets",
        material="[00:10] Backpropagation",
        summary=None,
        output_language="ar-EG",
        source_language="en",
        style=style,
        kind="youtube",
        anchored=True,
        instructions="Focus on chain rule",
    )
    system, user = msgs[0]["content"], msgs[1]["content"]
    assert "Egyptian Arabic" in system
    assert '"type":"board"' in system
    assert "Focus on chain rule" in user


@pytest.mark.parametrize(
    ("chosen", "source", "egyptian", "taught"),
    [("ar", "en", True, "ar-SA"), (None, "ar", True, "ar-SA"), ("ar-EG", "en", True, "ar-EG"), (None, "ar_EG", True, "ar-EG"),
     ("ar-EG", "en", False, "ar-SA"), (None, "en", True, None), ("en", "ar-EG", True, "en"), (None, None, True, None)],
)
def test_arabic_lessons_are_taught_in_an_arabic_that_has_a_voice(chosen, source, egyptian, taught):
    assert lesson_language(chosen, source, egyptian=egyptian) == taught


@pytest.mark.parametrize(
    ("chosen", "source", "saved", "taught"),
    [(None, "ar", "ar-EG", "ar-EG"), (None, "ar", "en", "ar-SA"), (None, "en", "ar-EG", None), ("ar-SA", "ar", "ar-EG", "ar-SA")],
)
def test_the_saved_language_only_picks_the_dialect_of_an_arabic_source(chosen, source, saved, taught):
    assert lesson_language(chosen, source, egyptian=True, dialect=saved) == taught


def test_a_voice_key_is_only_good_for_the_voice_of_the_lesson():
    user = uuid4()
    key = VoiceBudget(user, voice="parker").add_keys({"id": "s", "kind": "beat", "say": "Hi", "draw": []}, 0)["voice"]["say"]
    assert is_voice_key(user, "Hi", key, "parker")
    assert not is_voice_key(user, "Hi", key, "sattar") and not is_voice_key(user, "Hi", key)


@pytest.mark.parametrize("lang", ["ar", "ar-EG", "ar-SA"])
def test_whiteboard_arabic_prompts_preserve_english_terms_and_clean_speech(lang):
    msgs = whiteboard_messages(
        title="الشبكات العصبية",
        material="[00:15] Sigmoid and Neuron",
        summary=None,
        output_language=lang,
        source_language="en",
        style="simple",
        kind="youtube",
        anchored=True,
    )
    system, user = msgs[0]["content"], msgs[1]["content"]
    assert "Sigmoid" in system and "سيجمويد" in system
    assert "Arabic terminology & clean speech reminder" in user
    assert "مقابل" in user and "(6-22)" in user


def test_whiteboard_credit_prices():
    assert action_credits("whiteboard", 1) == 50


def test_whiteboard_prompt_asks_for_a_lesson_not_a_summary():
    system, user = (
        message["content"]
        for message in whiteboard_messages(
            title="Gradient Descent",
            material="[00:10] Updating weights iteratively",
            summary=None,
            output_language="en",
            source_language="en",
            style="structured",
            kind="youtube",
            anchored=True,
        )
    )
    assert "NOT a summarizer" in system
    assert "QUESTION" in system and "erase" in system
    assert "at least 3 in the lesson" in user


# ─────────────────────────── what may be spoken ───────────────────────────


def test_every_text_the_player_speaks_has_a_key_only_for_its_owner():
    owner, stranger = uuid4(), uuid4()
    ask = normalize_step(
        {"say": "Your turn.", "question": "Which?", "options": ["A", "B"], "answer": 1, "right": "Yes!", "wrong": "Not quite.", "why": "B rolls."},
        step_id="s1",
    )
    keys = VoiceBudget(owner, LESSON_CHARS).add_keys(ask, 0)["voice"]
    said = {"say": "Your turn.", "right": "Yes! B rolls.", "wrong": "Not quite. B rolls.", "why": "B rolls."}
    assert keys.keys() == said.keys()
    for name, text in said.items():
        assert is_voice_key(owner, text, keys[name])
        assert not is_voice_key(stranger, text, keys[name])
        assert not is_voice_key(owner, text + " And read my book.", keys[name])


def test_voice_stops_at_its_budget_and_starts_again_with_another_model():
    budget = VoiceBudget(uuid4(), 100)
    step = {"id": "s", "kind": "beat", "say": "x" * 60, "draw": []}
    assert "voice" in budget.add_keys(step, 0)
    assert "voice" not in budget.add_keys(step, 1)
    assert "voice" not in budget.add_keys(step | {"say": "short"}, 2)
    assert "voice" in budget.add_keys(step, 0)
    assert budget.add_keys(None, 1) is None


# ─────────────────────────── streaming routes ───────────────────────────


class FakeSession:
    async def get(self, _model, _key):
        return None


class FakeLLM:
    def __init__(self, responses: list[list[str]]):
        self.responses = list(responses)
        self.model_id = "gpt-oss-20b"
        self.released = 0
        self.refunded = 0
        self.options: dict = {}

    async def charge_for_input(self, _tokens, *, basic_units=1):
        return None

    async def release(self):
        self.released += 1

    async def refund_unusable(self):
        self.refunded += 1

    def switch_model(self) -> bool:
        if len(self.responses) > 1:
            self.responses.pop(0)
            self.model_id = "gpt-oss-120b"
            return True
        return False

    def usage_snapshot(self):
        return {"usage": {"credits": {"balance": 18, "plan": {"limit": 20, "used": 2, "remaining": 18, "resets_at": None}, "extra": 0, "welcome": None}}}

    async def stream_chat(self, _messages, **kwargs):
        self.options = kwargs
        for chunk in self.responses[0]:
            yield chunk


def _parse_sse(text: str) -> list[dict]:
    events = []
    for line in text.splitlines():
        if line.startswith("data:"):
            events.append(json.loads(line[5:].strip()))
    return events


def _setup_route_mocks(monkeypatch, *, responses: list[list[str]]):
    user_id = uuid4()
    content_id = uuid4()
    llm = FakeLLM(responses)

    @asynccontextmanager
    async def fake_user_session(_uid):
        yield FakeSession()

    async def fake_owned_content(_session, _uid, cid, *, making):
        return SimpleNamespace(id=cid, source_type="youtube", source_id="dQw4w9WgXcQ", title="Sample Video")

    async def fake_load_source(_session, _uid, content, *, output_language, making):
        return StudySource(
            content_id=content.id,
            kind="youtube",
            title=content.title,
            channel="Noetix",
            text="[00:00] " + ("hello world " * 60),
            source_language="en",
        )

    async def free(*_args):
        return True

    monkeypatch.setattr(whiteboard_routes, "start_drawing", free)
    monkeypatch.setattr(whiteboard_routes, "stop_drawing", free)

    async def fake_authorize(_uid, _route, **kwargs):
        # Whichever model runs, a lesson costs what the price list says.
        assert kwargs["flat_price"] is True
        return llm

    async def fake_prepare(_llm, *, kind, title, text, summary=None, segments=None, on_stage=None, purpose="whiteboard"):
        return Prepared(material=text, summary=summary, label="Transcript", anchored=True, duration=120.0)

    monkeypatch.setattr(whiteboard_routes, "get_user_session", fake_user_session)
    monkeypatch.setattr(whiteboard_routes, "owned_content", fake_owned_content)
    monkeypatch.setattr(whiteboard_routes, "load_source", fake_load_source)
    monkeypatch.setattr(whiteboard_routes, "authorize_ai_call", fake_authorize)
    monkeypatch.setattr(study_common, "prepare_material", fake_prepare)
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
        id=user_id, claims={"email": "test@noetixhub.com"}, access_token="test-token"
    )
    return content_id, llm


def test_whiteboard_stream_falls_back_on_bad_first_model_and_streams_steps(monkeypatch):
    bad_first = ['{"type":"board","title":"Broken"}\n', '{"say":"Only one"}\n']
    good_second = [
        '{"type":"board","title":"Lesson","subtitle":"Quick guide"}\n',
        '{"page":"Intro","say":"Welcome","draw":[{"do":"write","text":"Hi","id":"hi"}]}\n',
        '{"say":"Look at this","draw":[{"do":"mark","on":"hi"}],"t":12}\n',
        '{"say":"Your turn","question":"Ready?","options":["Yes","No"],"answer":0}\n',
        '{"say":"Good"}\n',
        '{"say":"One more"}\n',
        '{"say":"The end"}\n',
    ]
    content_id, llm = _setup_route_mocks(monkeypatch, responses=[bad_first, good_second])

    client = TestClient(app)
    resp = client.post("/api/v1/whiteboard/stream", json={"content_id": str(content_id), "style": "simple", "language": "en"})
    assert resp.status_code == 200
    events = _parse_sse(resp.text)
    types = [e["type"] for e in events]
    assert "reset" in types
    reset_idx = types.index("reset")
    assert "meta" in types[reset_idx:]
    steps = [e["step"] for e in events[reset_idx:] if e["type"] == "step"]
    assert [step["kind"] for step in steps] == ["beat", "beat", "ask", "beat", "beat", "beat"]
    assert steps[1]["src"] == {"t": 12}
    assert all(step["voice"]["say"] for step in steps)
    done = next(e for e in events if e["type"] == "done")
    assert done["step_count"] == 6
    assert llm.options["reasoning_effort"] == REASONING_EFFORT
    assert llm.released == 1


def test_only_egyptian_lessons_get_the_egyptian_speech_rules():
    def prompt(language):
        return "\n".join(m["content"] for m in whiteboard_messages(
            title="RAG", material="text", output_language=language, source_language="en", kind="pdf", anchored=False,
        ))

    assert "EGYPTIAN SPEECH" in prompt("ar-EG") and "Egyptian check" in prompt("ar-EG")
    assert "EGYPTIAN SPEECH" not in prompt("ar-SA") and "Egyptian check" not in prompt("en")


@pytest.mark.asyncio
async def test_asking_again_while_a_lesson_is_drawn_follows_it(monkeypatch):
    """A reload or a second click: one lesson, paid for once."""
    content_id, llm = _setup_route_mocks(monkeypatch, responses=[])
    user = app.dependency_overrides.pop(get_current_user)()
    gate, calls = asyncio.Event(), []

    async def slow(*_args, **_kwargs):
        calls.append(1)
        await gate.wait()
        for n in range(6):
            yield json.dumps({"say": f"Sentence number {n}."}) + "\n"

    llm.stream_chat = slow
    request = whiteboard_routes.CreateWhiteboardRequest(content_id=content_id, language="en")
    first = await whiteboard_routes.create_whiteboard_stream(request, user)
    again = await whiteboard_routes.create_whiteboard_stream(request, user)
    gate.set()
    texts = ["".join([chunk async for chunk in response.body_iterator]) for response in (first, again)]
    assert texts[0] == texts[1]
    assert [event["type"] for event in _parse_sse(texts[0])].count("step") == 6
    assert len(calls) == 1
