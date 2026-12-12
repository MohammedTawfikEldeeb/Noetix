"""A whiteboard lesson on the real database: what it costs, and that its voice speaks only what was
paid for, a limited number of times. Only the model and the voice provider are faked."""

import json

import pytest
from sqlalchemy import text

from app.auth.rate_limit import BOARD_VOICE_LIMIT
from app.config.settings import settings
from app.routes import whiteboard as whiteboard_routes
from app.services import r2_storage
from app.services.llm.base import ChatStream
from app.services.tts import TTSResult
from tests.integration.conftest import scalar
from tests.integration.test_decks_flow import _events, _video

LESSON = "\n".join(json.dumps(line) for line in [
    {"type": "board", "title": "Rust"},
    *({"say": f"Sentence number {n}.", "draw": [{"do": "write", "text": f"w{n}"}]} for n in range(6)),
    {"say": "Your turn.", "question": "Builder?", "options": ["cargo", "npm"], "answer": 0, "right": "Yes!", "wrong": "No.", "why": "It is cargo."},
])


class FakeProvider:
    def stream_chat(self, _messages, **_kwargs):
        async def produce(_stream):
            yield LESSON

        return ChatStream(produce)


@pytest.fixture
def spoken(monkeypatch):
    real_authorize = whiteboard_routes.authorize_ai_call
    texts: list[str] = []

    async def authorize(*args, **kwargs):
        llm = await real_authorize(*args, **kwargs)
        llm.provider_factory = FakeProvider
        return llm

    async def speak(request):
        texts.append(request.text)
        return TTSResult(audio=b"MP3", media_type="audio/mpeg", provider="fake", voice="v")

    monkeypatch.setattr(settings, "tts_provider", "none")  # no voice to choose, whatever keys are around
    monkeypatch.setattr(whiteboard_routes, "authorize_ai_call", authorize)
    monkeypatch.setattr(whiteboard_routes, "synthesize_speech", speak)
    return texts


def test_a_lesson_costs_its_price_and_only_its_words_are_spoken(make_user, admin_engine, spoken):
    user, other = make_user(plan="starter"), make_user()
    used = "select coalesce(sum(used), 0) from feature_usage where user_id=:u and key='credits'"
    content_id = _video(admin_engine, user)

    response = user.post("/whiteboard/stream", json={"content_id": content_id, "style": "simple", "language": "en"})
    assert response.status_code == 200, response.text
    steps = [event["step"] for event in _events(response) if event["type"] == "step"]
    assert len(steps) == 7
    assert scalar(admin_engine, used, u=user.id) == 50

    line = {"text": steps[0]["say"], "key": steps[0]["voice"]["say"], "language": "en"}
    assert other.post("/whiteboard/tts", json=line).status_code == 403
    assert user.post("/whiteboard/tts", json=line | {"text": "Read my essay."}).status_code == 403
    assert spoken == []
    statuses = [user.post("/whiteboard/tts", json=line).status_code for _ in range(BOARD_VOICE_LIMIT + 1)]
    assert statuses == [200] * BOARD_VOICE_LIMIT + [429]
    reaction = {"text": "Yes! It is cargo.", "key": steps[-1]["voice"]["right"], "language": "en"}
    assert user.post("/whiteboard/tts", json=reaction).status_code == 200


@pytest.fixture
def cloud(monkeypatch):
    """R2 as a dict."""
    files: dict[str, tuple[bytes, str]] = {}
    for name in ("r2_account_id", "r2_access_key_id", "r2_secret_access_key", "r2_bucket_name"):
        monkeypatch.setattr(settings, name, "test")

    async def get(key):
        return files.get(key)

    async def put(key, data, media_type):
        files[key] = (data, media_type)

    async def clear(prefix):
        for key in [key for key in files if key.startswith(prefix)]:
            del files[key]
        return True

    monkeypatch.setattr(r2_storage, "get_object", get)
    monkeypatch.setattr(r2_storage, "put_object", put)
    monkeypatch.setattr(r2_storage, "delete_prefix", clear)
    return files


def _draw(user, content_id):
    events = _events(user.post("/whiteboard/stream", json={"content_id": content_id, "style": "simple", "language": "en"}))
    return next(event for event in events if event["type"] == "meta"), [event["step"] for event in events if event["type"] == "step"]


def test_a_paid_lesson_is_kept_with_its_voice(make_user, admin_engine, spoken, cloud):
    user, other = make_user(plan="pro"), make_user(plan="pro")
    content_id = _video(admin_engine, user)
    meta, steps = _draw(user, content_id)
    board_id = meta["board_id"]

    listed = user.get("/whiteboard/lessons").json()
    assert listed["keeps_lessons"] is True
    assert [(item["id"], item["step_count"], item["complete"], item["drawing"]) for item in listed["items"]] == [(board_id, 7, True, False)]
    assert "steps" not in listed["items"][0]
    lesson = user.get(f"/whiteboard/lessons/{board_id}").json()
    assert lesson["steps"] == steps and lesson["title"] == "Rust" and lesson["style"] == "simple"

    # Spoken once, stored, and from then on as often as wanted without paying for it again.
    line = {"text": steps[0]["say"], "key": steps[0]["voice"]["say"], "language": "en", "board_id": board_id}
    played = [user.post("/whiteboard/tts", json=line) for _ in range(BOARD_VOICE_LIMIT + 3)]
    assert [(r.status_code, r.content, r.headers["content-type"]) for r in played] == [(200, b"MP3", "audio/mpeg")] * len(played)
    assert len(spoken) == 1
    assert list(cloud) == [f"whiteboards/{user.id}/{board_id}/{line['key']}"]

    # Nobody else's.
    assert other.get("/whiteboard/lessons").json()["items"] == []
    assert other.get(f"/whiteboard/lessons/{board_id}").status_code == 404
    assert other.delete(f"/whiteboard/lessons/{board_id}").status_code == 404
    assert other.post("/whiteboard/tts", json=line).status_code == 403

    assert user.delete(f"/whiteboard/lessons/{board_id}").status_code == 204
    assert user.get("/whiteboard/lessons").json()["items"] == [] and cloud == {}


def test_lessons_go_with_the_item_they_were_made_from(make_user, admin_engine, spoken, cloud):
    user = make_user(plan="starter")
    content_id = _video(admin_engine, user)
    meta, steps = _draw(user, content_id)
    line = {"text": steps[0]["say"], "key": steps[0]["voice"]["say"], "language": "en", "board_id": meta["board_id"]}
    assert user.post("/whiteboard/tts", json=line).status_code == 200 and len(cloud) == 1
    assert user.delete(f"/content/{content_id}").status_code == 204
    assert user.get("/whiteboard/lessons").json()["items"] == [] and cloud == {}


def test_a_free_lesson_is_not_kept(make_user, admin_engine, spoken, cloud):
    user = make_user()
    with admin_engine.begin() as connection:
        connection.execute(text(
            "INSERT INTO credit_lots (id, user_id, kind, credits, remaining, source) "
            "VALUES (gen_random_uuid(), :u, 'welcome', 100, 100, :s)"
        ), {"u": user.id, "s": f"welcome:{user.id}"})
    meta, steps = _draw(user, _video(admin_engine, user))
    assert len(steps) == 7 and meta["board_id"] is None
    assert user.get("/whiteboard/lessons").json() == {"items": [], "keeps_lessons": False}
    line = {"text": steps[0]["say"], "key": steps[0]["voice"]["say"], "language": "en"}
    assert user.post("/whiteboard/tts", json=line).status_code == 200 and cloud == {}


def test_a_lesson_keeps_the_voice_the_student_chose(make_user, admin_engine, spoken, cloud, monkeypatch):
    monkeypatch.setattr(settings, "tts_provider", "auto")
    monkeypatch.setattr(settings, "cartesia_api_key", "ct")
    user = make_user(plan="pro")
    assert "lauren" in {voice["id"] for voice in user.get("/whiteboard/voices").json()["voices"]}
    events = _events(user.post("/whiteboard/stream", json={
        "content_id": _video(admin_engine, user), "style": "simple", "language": "en", "voices": ["raed", "lauren"],
    }))
    meta = next(event for event in events if event["type"] == "meta")
    step = next(event["step"] for event in events if event["type"] == "step")
    assert meta["voice"] == "lauren"
    assert user.get(f"/whiteboard/lessons/{meta['board_id']}").json()["voice"] == "lauren"

    line = {"text": step["say"], "key": step["voice"]["say"], "language": "en", "board_id": meta["board_id"]}
    assert user.post("/whiteboard/tts", json=line | {"voice": "parker"}).status_code == 403
    assert user.post("/whiteboard/tts", json=line | {"voice": "lauren"}).status_code == 200
    # It came from another provider than the voice's own, so it is not what the lesson keeps.
    assert len(spoken) == 1 and cloud == {}


def _pasted(admin_engine, user, body: str) -> str:
    with admin_engine.begin() as connection:
        content = connection.execute(text("""INSERT INTO content_items (id, user_id, source_type, source_id, source_url, title, processing_status)
            VALUES (gen_random_uuid(), :u, 'webpage', :s, 'https://example.com/notes', 'Notes', 'ready') RETURNING id"""),
            {"u": user.id, "s": f"{len(body):064x}"}).scalar()
        connection.execute(text("""INSERT INTO webpage_contents (content_id, user_id, extracted_text, text_sha256)
            VALUES (:c, :u, :body, :h)"""), {"c": content, "u": user.id, "body": body, "h": "0" * 64})
    return str(content)


def test_without_a_choice_the_lesson_is_in_the_language_of_its_source(make_user, admin_engine, spoken):
    user = make_user(plan="pro")
    with admin_engine.begin() as connection:
        connection.execute(text("""INSERT INTO user_preferences (user_id, language) VALUES (:u, 'ar-EG')
            ON CONFLICT (user_id) DO UPDATE SET language = 'ar-EG'"""), {"u": user.id})
    english = "The sky is blue because the air scatters short waves of light much more than the long ones. " * 8
    arabic = "السماء زرقاء لأن الهواء يشتت الموجات القصيرة من الضوء أكثر بكثير من الموجات الطويلة. " * 8

    def taught(content_id, **body):
        events = _events(user.post("/whiteboard/stream", json={"content_id": content_id, "style": "simple", **body}))
        meta = next(event for event in events if event["type"] == "meta")
        return meta["language"].split("-")[0], meta["dir"]

    assert taught(_video(admin_engine, user)) == ("en", "ltr")
    assert taught(_pasted(admin_engine, user, english)) == ("en", "ltr")
    arabic_notes = _pasted(admin_engine, user, arabic)
    assert taught(arabic_notes) == ("ar", "rtl")
    assert taught(arabic_notes, language="en") == ("en", "ltr")
