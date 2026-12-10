"""Quizzes and flashcards against the real database with only the model's network call faked:
generation, the allowances, grading, spaced review, hand-made cards and other users never
seeing any of it."""

import json

import pytest

from app.routes import flashcards as flashcard_routes
from app.routes import quizzes as quiz_routes
from app.services.llm.base import ChatStream
from tests.integration.conftest import scalar, use_credits
from tests.integration.test_decks_flow import _events, _video

GOOD_QUIZ = "\n".join(json.dumps(line) for line in [
    {"type": "quiz", "title": "Rust basics"},
    {"type": "mcq", "question": "What installs Rust?", "options": ["rustup", "npm", "pip", "brew"], "answer": 0, "explanation": "The video uses rustup.", "t": 30},
    {"type": "true_false", "question": "cargo builds Rust projects.", "options": ["True", "False"], "answer": 0, "explanation": "It does."},
    {"type": "mcq", "question": "Broken", "options": ["a", "a", "b", "c"], "answer": 0},
    {"type": "mcq", "question": "What compiles Rust code?", "options": ["rustc", "gcc", "javac", "go"], "answer": "A", "explanation": "rustc is the compiler."},
    {"type": "mcq", "question": "Which file lists dependencies?", "options": ["Cargo.toml", "package.json", "setup.py", "go.mod"], "answer": 0, "explanation": "Cargo.toml."},
])
GOOD_CARDS = "\n".join(json.dumps(line) for line in [
    {"type": "set", "title": "Rust tools"},
    {"front": "What is rustup?", "back": "The Rust installer and version manager.", "t": 20},
    {"front": "What is cargo?", "back": "Rust's build tool and package manager."},
    {"front": "What is cargo?", "back": "A repeat that is dropped."},
    {"front": "What is rustc?", "back": "The Rust compiler."},
    {"front": "Where are dependencies listed?", "back": "In Cargo.toml."},
    {"front": "Only a front"},
])
BROKEN = '{"type":"quiz","title":"x"}\nnot json\n{"front":"lonely"}'


class FakeProvider:
    output = GOOD_QUIZ
    broken_models: set[str] = set()
    seen: list[str] = []

    def stream_chat(self, messages, **kwargs):
        model = kwargs.get("model")
        type(self).seen.append(model)
        output = BROKEN if model in type(self).broken_models else self.output

        async def produce(_stream):
            for start in range(0, len(output), 41):
                yield output[start:start + 41]

        return ChatStream(produce)


@pytest.fixture
def fake_model(monkeypatch):
    monkeypatch.setattr(FakeProvider, "broken_models", set())
    monkeypatch.setattr(FakeProvider, "seen", [])
    for module in (quiz_routes, flashcard_routes):
        real_authorize = module.authorize_ai_call

        async def authorize(*args, _real=real_authorize, **kwargs):
            llm = await _real(*args, **kwargs)  # real plan check and quota spend
            llm.provider_factory = FakeProvider
            return llm

        monkeypatch.setattr(module, "authorize_ai_call", authorize)
    return FakeProvider


def _used(admin_engine, user, key: str) -> int:
    return scalar(admin_engine, "select coalesce(sum(used), 0) from feature_usage where user_id=:u and key=:k", u=user.id, k=key)


# ─────────────────────────── quizzes ───────────────────────────


def test_a_quiz_streams_question_by_question_is_saved_and_graded(make_user, admin_engine, fake_model):
    user = make_user()
    content_id = _video(admin_engine, user)

    response = user.post("/quizzes/stream", json={"content_id": content_id, "count": 5, "difficulty": "easy", "language": "en"})
    assert response.status_code == 200, response.text
    events = _events(response)
    types = [event["type"] for event in events]
    assert types[-1] == "quiz" and "meta" in types, events
    assert types.index("meta") < types.index("question")
    assert [event["index"] for event in events if event["type"] == "question"] == [0, 1, 2, 3]
    meta = next(event for event in events if event["type"] == "meta")
    assert (meta["title"], meta["difficulty"], meta["count"], meta["dir"]) == ("Rust basics", "easy", 5, "ltr")

    saved = events[-1]
    assert (saved["title"], saved["question_count"], saved["difficulty"], saved["attempts"]) == ("Rust basics", 4, "easy", [])
    first = saved["questions"][0]
    assert first["options"][first["answer"]] == "rustup" and first["src"] == {"t": 30}
    assert _used(admin_engine, user, "credits") == 2

    # Answer the first two right, the third wrong, the fourth not at all.
    questions = saved["questions"]
    wrong = (questions[2]["answer"] + 1) % len(questions[2]["options"])
    answers = [
        {"question_id": questions[0]["id"], "choice": questions[0]["answer"]},
        {"question_id": questions[1]["id"], "choice": questions[1]["answer"]},
        {"question_id": questions[2]["id"], "choice": wrong},
    ]
    graded = user.post(f"/quizzes/{saved['id']}/attempts", json={"answers": answers})
    assert graded.status_code == 201, graded.text
    assert (graded.json()["score"], graded.json()["total"]) == (2, 4)
    assert [result["correct"] for result in graded.json()["answers"]] == [True, True, False, False]
    perfect = [{"question_id": q["id"], "choice": q["answer"]} for q in questions]
    assert user.post(f"/quizzes/{saved['id']}/attempts", json={"answers": perfect}).json()["score"] == 4
    # Taking a quiz spends nothing.
    assert _used(admin_engine, user, "credits") == 2

    listed = user.get(f"/quizzes?content_id={content_id}").json()["items"]
    assert [(q["id"], q["attempts_count"], q["best_score"], q["last_score"]) for q in listed] == [(saved["id"], 2, 4, 4)]
    assert "questions" not in listed[0]
    assert [q["id"] for q in user.get("/quizzes").json()["items"]] == [saved["id"]]
    detail = user.get(f"/quizzes/{saved['id']}").json()
    assert [attempt["score"] for attempt in detail["attempts"]] == [4, 2]
    assert user.get("/content/library").json()["items"][0]["quizzes_count"] == 1

    renamed = user.patch(f"/quizzes/{saved['id']}", json={"title": "  My   quiz "})
    assert renamed.json()["title"] == "My quiz"


def test_a_quiz_with_too_few_usable_questions_is_not_charged(make_user, admin_engine, fake_model, monkeypatch):
    user = make_user()
    content_id = _video(admin_engine, user)
    monkeypatch.setattr(fake_model, "output", BROKEN)
    events = _events(user.post("/quizzes/stream", json={"content_id": content_id}))
    assert events[-1]["type"] == "error" and events[-1]["code"] == "QUIZ_FAILED", events
    assert _used(admin_engine, user, "credits") == 0
    assert scalar(admin_engine, "select count(*) from quizzes where user_id=:u", u=user.id) == 0


def test_a_broken_model_hands_the_quiz_to_the_next_one(make_user, admin_engine, fake_model):
    user = make_user()
    content_id = _video(admin_engine, user)
    fake_model.broken_models = {"gpt-oss-20b"}
    events = _events(user.post("/quizzes/stream", json={"content_id": content_id}))
    types = [event["type"] for event in events]
    assert "reset" in types and types[-1] == "quiz", events
    assert fake_model.seen == ["gpt-oss-20b", "gpt-oss-120b"]
    assert _used(admin_engine, user, "credits") == 2


def test_a_quiz_costs_two_credits_and_is_refused_when_they_run_out(make_user, admin_engine, fake_model):
    user = make_user()
    content_id = _video(admin_engine, user)
    use_credits(admin_engine, user.id, 16)
    for _ in range(2):
        assert _events(user.post("/quizzes/stream", json={"content_id": content_id}))[-1]["type"] == "quiz"
    refused = user.post("/quizzes/stream", json={"content_id": content_id})
    assert refused.status_code == 402, refused.text
    assert (refused.json()["error"]["code"], refused.json()["error"]["amount"]) == ("not_enough_credits", 2)


def test_a_quiz_needs_an_item_in_my_library(make_user, admin_engine, fake_model):
    owner, stranger = make_user(), make_user()
    content_id = _video(admin_engine, owner)
    assert stranger.post("/quizzes/stream", json={"content_id": content_id}).status_code == 404
    assert owner.post("/quizzes/stream", json={"content_id": content_id, "count": 7}).status_code == 422


def test_a_quiz_is_a_job_that_can_be_followed_again_and_is_saved_once(make_user, admin_engine, fake_model):
    """A refresh mid-way no longer loses the quiz: the job runs on, and its events can be followed again."""
    user, stranger = make_user(), make_user()
    content_id = _video(admin_engine, user)
    events = _events(user.post("/quizzes/stream", json={"content_id": content_id, "count": 5}))
    assert events[0]["type"] == "job" and events[0]["kind"] == "quiz" and events[0]["total"] == 5, events[0]
    job_id = events[0]["id"]

    # Following it again replays every event, ending with the saved quiz.
    again = _events(user.get(f"/study-jobs/{job_id}/events"))
    assert [e["type"] for e in again] == [e["type"] for e in events]
    assert again[-1]["id"] == events[-1]["id"]
    # It finished, so nothing is listed as running; it is not anyone else's to follow or stop.
    assert user.get(f"/study-jobs?content_id={content_id}&kind=quiz").json() == {"items": []}
    assert stranger.get(f"/study-jobs/{job_id}/events").status_code == 404
    assert stranger.delete(f"/study-jobs/{job_id}").status_code == 204
    assert scalar(admin_engine, "select count(*) from quizzes where user_id=:u", u=user.id) == 1
    assert _used(admin_engine, user, "credits") == 2


# ─────────────────────────── flashcards ───────────────────────────


def test_flashcards_stream_card_by_card_and_are_saved_due_now(make_user, admin_engine, fake_model, monkeypatch):
    monkeypatch.setattr(fake_model, "output", GOOD_CARDS)
    user = make_user()
    content_id = _video(admin_engine, user)

    events = _events(user.post("/flashcards/stream", json={"content_id": content_id, "count": 10}))
    types = [event["type"] for event in events]
    assert types[-1] == "set" and types.index("meta") < types.index("card"), events
    assert [event["card"]["front"] for event in events if event["type"] == "card"] == [
        "What is rustup?", "What is cargo?", "What is rustc?", "Where are dependencies listed?",
    ]
    saved = events[-1]
    assert (saved["title"], saved["card_count"], saved["due_count"], saved["new_count"]) == ("Rust tools", 4, 4, 4)
    assert saved["cards"][0]["src"] == {"t": 20} and saved["cards"][0]["next"]["good"] == 86400
    assert _used(admin_engine, user, "credits") == 2

    listed = user.get(f"/flashcards?content_id={content_id}").json()["items"]
    assert [(s["id"], s["card_count"], s["due_count"]) for s in listed] == [(saved["id"], 4, 4)]
    assert user.get("/content/library").json()["items"][0]["flashcard_sets_count"] == 1


def test_reviewing_moves_a_card_out_of_the_queue_and_again_brings_it_back_soon(make_user, admin_engine, fake_model, monkeypatch):
    monkeypatch.setattr(fake_model, "output", GOOD_CARDS)
    user = make_user()
    content_id = _video(admin_engine, user)
    saved = _events(user.post("/flashcards/stream", json={"content_id": content_id}))[-1]
    set_id = saved["id"]

    queue = user.get("/flashcards/review").json()
    assert queue["due_count"] == 4 and [card["front"] for card in queue["items"]][0] == "What is rustup?"
    first, second = queue["items"][0], queue["items"][1]

    good = user.post(f"/flashcards/{set_id}/cards/{first['id']}/review", json={"rating": "good"})
    assert good.status_code == 200, good.text
    assert (good.json()["reps"], good.json()["interval_days"]) == (1, 1.0)
    again = user.post(f"/flashcards/{set_id}/cards/{second['id']}/review", json={"rating": "again"})
    assert again.json()["interval_days"] == pytest.approx(1 / 1440, abs=1e-4)

    after = user.get(f"/flashcards/review?deck_id={set_id}").json()
    assert after["due_count"] == 2
    assert {card["id"] for card in after["items"]} == {c["id"] for c in saved["cards"]} - {first["id"], second["id"]}
    detail = user.get(f"/flashcards/{set_id}").json()
    assert (detail["due_count"], detail["new_count"]) == (2, 2)
    assert user.post(f"/flashcards/{set_id}/cards/{first['id']}/review", json={"rating": "meh"}).status_code == 422


def test_cards_can_be_written_edited_and_removed_by_hand(make_user, admin_engine, fake_model, monkeypatch):
    monkeypatch.setattr(fake_model, "output", GOOD_CARDS)
    user = make_user()
    content_id = _video(admin_engine, user)
    set_id = _events(user.post("/flashcards/stream", json={"content_id": content_id}))[-1]["id"]

    added = user.post(f"/flashcards/{set_id}/cards", json={"front": " What does `cargo run` do? ", "back": "Builds and runs the project."})
    assert added.status_code == 201, added.text
    assert (added.json()["front"], added.json()["position"]) == ("What does `cargo run` do?", 4)
    card_id = added.json()["id"]
    edited = user.patch(f"/flashcards/{set_id}/cards/{card_id}", json={"back": "Compiles, then runs it."})
    assert edited.json()["back"] == "Compiles, then runs it."
    assert user.patch(f"/flashcards/{set_id}/cards/{card_id}", json={}).status_code == 422
    assert user.delete(f"/flashcards/{set_id}/cards/{card_id}").status_code == 204
    assert user.get(f"/flashcards/{set_id}").json()["card_count"] == 4
    # Writing cards by hand spends nothing.
    assert _used(admin_engine, user, "credits") == 2


def test_another_user_cannot_see_or_touch_my_quizzes_and_cards(make_user, admin_engine, fake_model, monkeypatch):
    owner, stranger = make_user(plan="pro"), make_user(plan="pro")
    content_id = _video(admin_engine, owner)
    quiz = _events(owner.post("/quizzes/stream", json={"content_id": content_id}))[-1]
    monkeypatch.setattr(fake_model, "output", GOOD_CARDS)
    cards = _events(owner.post("/flashcards/stream", json={"content_id": content_id}))[-1]
    card_id = cards["cards"][0]["id"]

    assert stranger.get(f"/quizzes/{quiz['id']}").status_code == 404
    assert stranger.post(f"/quizzes/{quiz['id']}/attempts", json={"answers": []}).status_code == 404
    assert stranger.delete(f"/quizzes/{quiz['id']}").status_code == 404
    assert stranger.get("/quizzes").json()["items"] == []
    assert stranger.get(f"/flashcards/{cards['id']}").status_code == 404
    assert stranger.post(f"/flashcards/{cards['id']}/cards/{card_id}/review", json={"rating": "easy"}).status_code == 404
    assert stranger.post(f"/flashcards/{cards['id']}/cards", json={"front": "x", "back": "y"}).status_code == 404
    assert stranger.get("/flashcards").json()["items"] == []
    assert stranger.get("/flashcards/review").json() == {"items": [], "due_count": 0}


def test_deleting_the_item_removes_its_quizzes_attempts_and_cards(make_user, admin_engine, fake_model, monkeypatch):
    user = make_user(plan="pro")
    content_id = _video(admin_engine, user)
    quiz = _events(user.post("/quizzes/stream", json={"content_id": content_id}))[-1]
    user.post(f"/quizzes/{quiz['id']}/attempts", json={"answers": []})
    monkeypatch.setattr(fake_model, "output", GOOD_CARDS)
    first = _events(user.post("/flashcards/stream", json={"content_id": content_id}))[-1]["id"]
    _events(user.post("/flashcards/stream", json={"content_id": content_id}))

    assert user.delete(f"/flashcards/{first}").status_code == 204
    assert scalar(admin_engine, "select count(*) from flashcards where user_id=:u", u=user.id) == 4
    assert user.delete(f"/content/{content_id}").status_code in (200, 204)
    for table in ("quizzes", "quiz_attempts", "flashcard_decks", "flashcards"):
        assert scalar(admin_engine, f"select count(*) from {table} where user_id=:u", u=user.id) == 0, table
