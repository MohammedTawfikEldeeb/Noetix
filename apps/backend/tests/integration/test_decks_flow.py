"""Slide decks against the real database with only the model's network call faked: generation,
the slide-deck allowance, saving edits against a revision, and other users never seeing a deck."""

import json

import pytest
from sqlalchemy import text

from app.routes import decks as deck_routes
from app.services.llm.base import ChatStream
from tests.integration.conftest import scalar, use_credits

VIDEO = "dQw4w9WgXcQ"
URL = f"https://www.youtube.com/watch?v={VIDEO}"

GOOD_DECK = "\n".join(json.dumps(line) for line in [
    {"type": "deck", "title": "Getting started with Rust", "labels": {"part": "Part", "vs": "vs"}},
    {"layout": "cover", "kicker": "Chapter 1", "title": "Getting started with *Rust*", "subtitle": "Install, compile, run"},
    {"layout": "bullets", "title": "Why Rust", "t": 30, "bullets": [{"text": "Fast"}, {"text": "Safe", "t": 40}]},
    {"layout": "stat", "value": "3", "label": "tools to learn", "context": "rustup, rustc and cargo"},
    {"layout": "broken"},
    {"layout": "closing", "title": "Next", "takeaways": ["Install rustup", "Write hello world", "Use cargo"]},
])
BAD_DECK = '{"type":"deck","title":"x"}\n{"layout":"cover","title":"Only a cover"}\nnot json at all'
REWRITTEN = json.dumps({"layout": "stat", "value": "3", "label": "core tools", "context": "rustup, rustc, cargo"})


class FakeProvider:
    output = GOOD_DECK
    # Models that write something that is not a deck, and every model asked so far.
    broken_models: set[str] = set()
    seen: list[str] = []

    def stream_chat(self, messages, **kwargs):
        model = kwargs.get("model")
        type(self).seen.append(model)
        output = BAD_DECK if model in type(self).broken_models else self.output

        async def produce(_stream):
            for start in range(0, len(output), 37):
                yield output[start:start + 37]

        return ChatStream(produce)


@pytest.fixture
def fake_model(monkeypatch):
    real_authorize = deck_routes.authorize_ai_call
    monkeypatch.setattr(FakeProvider, "broken_models", set())
    monkeypatch.setattr(FakeProvider, "seen", [])

    async def authorize(*args, **kwargs):
        llm = await real_authorize(*args, **kwargs)  # real plan check and quota spend
        llm.provider_factory = FakeProvider
        return llm

    monkeypatch.setattr(deck_routes, "authorize_ai_call", authorize)
    return FakeProvider


def _video(admin_engine, user) -> str:
    with admin_engine.begin() as connection:
        content = connection.execute(text("""INSERT INTO content_items (id, user_id, source_type, source_id, source_url, title, author, processing_status)
            VALUES (gen_random_uuid(), :u, 'youtube', :v, :url, 'Rust Book chapter 1', 'Let''s Get Rusty', 'ready') RETURNING id"""),
            {"u": user.id, "v": VIDEO, "url": URL}).scalar()
        transcript = connection.execute(text("""INSERT INTO transcripts (id, user_id, content_id, language, provider)
            VALUES (gen_random_uuid(), :u, :c, 'en', 'test') RETURNING id"""), {"u": user.id, "c": content}).scalar()
        for index in range(40):
            connection.execute(text("""INSERT INTO transcript_segments (transcript_id, segment_index, user_id, text, start_seconds)
                VALUES (:t, :i, :u, :body, :s)"""),
                {"t": transcript, "i": index, "u": user.id, "body": f"In this part we install Rust with rustup, step {index}.", "s": index * 10})
    return str(content)


def _events(response) -> list[dict]:
    return [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]


def _make(user, **body):
    return user.post("/decks/youtube/stream", json={"source_url": URL, **body})


def test_a_deck_streams_slide_by_slide_is_saved_and_remembers_the_style(make_user, admin_engine, fake_model):
    user = make_user()
    content_id = _video(admin_engine, user)

    response = _make(user, theme="swiss", length="short")
    assert response.status_code == 200, response.text
    events = _events(response)
    types = [event["type"] for event in events]
    # The first event names the job (it outlives this response; see services/study_jobs).
    assert types[0] == "job" and types[1:4] == ["stage", "stage", "meta"] and types[-1] == "deck", events
    assert [event["index"] for event in events if event["type"] == "slide"] == [0, 1, 2, 3]

    saved = events[-1]
    assert saved["revision"] == 1 and saved["source_url"] == URL
    deck = saved["deck"]
    assert (deck["title"], deck["theme"], deck["language"], deck["dir"], deck["source"]) == (
        "Getting started with Rust", "swiss", "en", "ltr", "Rust Book chapter 1")
    assert [slide["layout"] for slide in deck["slides"]] == ["cover", "bullets", "stat", "closing"]
    assert deck["slides"][1]["bullets"][1]["src"] == {"t": 40}
    assert scalar(admin_engine, "select used from feature_usage where user_id=:u and key='credits'", u=user.id) == 3

    preferences = user.get("/auth/preferences").json()
    assert (preferences["slide_theme"], preferences["slide_length"]) == ("swiss", "short")
    listed = user.get(f"/decks?video_id={VIDEO}").json()["items"]
    assert [(item["id"], item["slide_count"], len(item["deck"]["slides"])) for item in listed] == [(saved["id"], 4, 1)]
    assert user.get(f"/decks?content_id={content_id}").json()["items"][0]["id"] == saved["id"]
    # With no filter the list is every deck the user has, with the item it was made from.
    everything = user.get("/decks").json()["items"]
    assert [(item["id"], item["deck"]["source"]) for item in everything] == [(saved["id"], saved["deck"]["source"])]
    library = user.get("/content/library").json()["items"]
    assert library[0]["decks_count"] == 1


def test_a_deck_with_too_few_usable_slides_is_not_charged(make_user, admin_engine, fake_model, monkeypatch):
    user = make_user()
    _video(admin_engine, user)
    monkeypatch.setattr(fake_model, "output", BAD_DECK)

    events = _events(_make(user))
    assert events[-1]["type"] == "error" and events[-1]["code"] == "DECK_FAILED", events
    assert scalar(admin_engine, "select used from feature_usage where user_id=:u and key='credits'", u=user.id) == 0
    assert scalar(admin_engine, "select count(*) from slide_decks where user_id=:u", u=user.id) == 0


def test_a_deck_costs_three_credits_and_is_refused_when_they_run_out(make_user, admin_engine, fake_model):
    user = make_user()
    _video(admin_engine, user)
    use_credits(admin_engine, user.id, 17)
    assert _events(_make(user))[-1]["type"] == "deck"
    refused = _make(user)
    assert refused.status_code == 402, refused.text
    assert (refused.json()["error"]["code"], refused.json()["error"]["amount"]) == ("not_enough_credits", 3)


def test_edits_save_against_a_revision_and_a_stale_save_gets_the_current_deck(make_user, admin_engine, fake_model):
    user = make_user(plan="pro")
    _video(admin_engine, user)
    saved = _events(_make(user))[-1]
    deck_id, slides = saved["id"], saved["deck"]["slides"]

    slides[0]["title"] = "Rust, *from zero*"
    first = user.patch(f"/decks/{deck_id}", json={"base_revision": 1, "title": "My  Rust deck", "slides": slides})
    assert first.status_code == 200, first.text
    assert (first.json()["revision"], first.json()["deck"]["title"]) == (2, "My Rust deck")
    assert first.json()["deck"]["slides"][0]["title"] == "Rust, *from zero*"

    stale = user.patch(f"/decks/{deck_id}", json={"base_revision": 1, "theme": "bold"})
    assert stale.status_code == 409
    assert stale.json()["error"]["code"] == "DECK_CONFLICT"
    assert (stale.json()["deck"]["revision"], stale.json()["deck"]["deck"]["theme"]) == (2, "aurora")

    themed = user.patch(f"/decks/{deck_id}", json={"base_revision": 2, "theme": "bold"})
    assert themed.json()["deck"]["theme"] == "bold"
    reasons = [row[0] for row in admin_engine.connect().execute(
        text("select reason from slide_deck_revisions where deck_id=:d order by revision"), {"d": deck_id})]
    assert reasons == ["generated", "edit"]

    invalid = user.patch(f"/decks/{deck_id}", json={"base_revision": 3, "slides": [{"id": "x", "layout": "quote"}]})
    assert invalid.status_code == 422


def test_another_user_cannot_see_edit_rewrite_or_delete_my_deck(make_user, admin_engine, fake_model):
    owner, stranger = make_user(plan="pro"), make_user(plan="pro")
    _video(admin_engine, owner)
    deck_id = _events(_make(owner))[-1]["id"]

    assert stranger.get(f"/decks/{deck_id}").status_code == 404
    assert stranger.patch(f"/decks/{deck_id}", json={"base_revision": 1, "title": "mine"}).status_code == 404
    assert stranger.post(f"/decks/{deck_id}/slides/s3/rewrite", json={}).status_code == 404
    assert stranger.delete(f"/decks/{deck_id}").status_code == 404
    assert stranger.get(f"/decks?video_id={VIDEO}").json()["items"] == []
    assert stranger.get("/decks").json()["items"] == []
    assert owner.get(f"/decks/{deck_id}").status_code == 200


def test_a_rewrite_returns_the_slide_without_saving_it_and_spends_no_allowance(make_user, admin_engine, fake_model, monkeypatch):
    user = make_user(plan="pro")
    _video(admin_engine, user)
    saved = _events(_make(user))[-1]
    stat = next(slide for slide in saved["deck"]["slides"] if slide["layout"] == "stat")
    monkeypatch.setattr(fake_model, "output", REWRITTEN)

    response = user.post(f"/decks/{saved['id']}/slides/{stat['id']}/rewrite", json={"instruction": "shorter"})
    assert response.status_code == 200, response.text
    assert response.json()["slide"] == {"id": stat["id"], "layout": "stat", "value": "3", "label": "core tools", "context": "rustup, rustc, cargo"}
    assert response.json()["rewrites_left"] == 19
    assert user.get(f"/decks/{saved['id']}").json()["revision"] == 1
    assert scalar(admin_engine, "select used from feature_usage where user_id=:u and key='credits'", u=user.id) == 3

    assert user.post(f"/decks/{saved['id']}/slides/nope/rewrite", json={}).status_code == 404


def test_deleting_a_deck_or_its_video_removes_it(make_user, admin_engine, fake_model):
    user = make_user(plan="pro")
    content_id = _video(admin_engine, user)
    first = _events(_make(user))[-1]["id"]
    _events(_make(user))
    assert user.delete(f"/decks/{first}").status_code == 204
    assert user.get(f"/decks/{first}").status_code == 404
    assert user.delete(f"/content/{content_id}").status_code in (200, 204)
    assert scalar(admin_engine, "select count(*) from slide_decks where user_id=:u", u=user.id) == 0
    assert scalar(admin_engine, "select count(*) from slide_deck_revisions where user_id=:u", u=user.id) == 0


def _page(admin_engine, user, kind: str, body: str, *, title: str = "A long read") -> str:
    source_id = uuid_hex()
    with admin_engine.begin() as connection:
        content = connection.execute(text("""INSERT INTO content_items (id, user_id, source_type, source_id, source_url, title, author, processing_status)
            VALUES (gen_random_uuid(), :u, :k, :i, :url, :title, 'Some Site', 'ready') RETURNING id"""),
            {"u": user.id, "k": kind, "i": source_id, "url": f"https://example.com/{source_id[:8]}", "title": title}).scalar()
        if kind == "webpage":
            connection.execute(text("""INSERT INTO webpage_contents (content_id, user_id, extracted_text, text_sha256)
                VALUES (:c, :u, :body, :h)"""), {"c": content, "u": user.id, "body": body, "h": source_id})
        else:
            connection.execute(text("""INSERT INTO pdf_contents (content_id, user_id, file_sha256, page_count, extracted_text, text_sha256, size_class)
                VALUES (:c, :u, :h, 3, :body, :h, 'small')"""), {"c": content, "u": user.id, "body": body, "h": source_id})
    return str(content)


def uuid_hex() -> str:
    import uuid
    return uuid.uuid4().hex + uuid.uuid4().hex


def test_slides_run_on_gpt_oss_20b_whatever_model_the_user_picked(make_user, admin_engine, fake_model):
    user = make_user(plan="pro")
    _video(admin_engine, user)
    response = user.client.post("/api/v1/decks/youtube/stream", json={"source_url": URL}, headers={**user.headers, "X-Noetix-Model": "gpt-oss-120b"})
    assert _events(response)[-1]["type"] == "deck"
    assert fake_model.seen == ["gpt-oss-20b"]
    assert scalar(admin_engine, "select model from slide_decks where user_id=:u", u=user.id) == "gpt-oss-20b"


def test_a_model_that_writes_no_deck_hands_over_to_the_next_one_without_a_second_charge(make_user, admin_engine, fake_model):
    user = make_user()
    _video(admin_engine, user)
    fake_model.broken_models = {"gpt-oss-20b"}
    events = _events(_make(user))
    types = [event["type"] for event in events]
    assert "reset" in types and types[-1] == "deck", events
    assert fake_model.seen == ["gpt-oss-20b", "gpt-oss-120b"]
    assert scalar(admin_engine, "select model from slide_decks where user_id=:u", u=user.id) == "gpt-oss-120b"
    assert scalar(admin_engine, "select used from feature_usage where user_id=:u and key='credits'", u=user.id) == 3


def test_a_web_page_becomes_a_deck_from_its_text_alone(make_user, admin_engine, fake_model):
    user = make_user()
    content_id = _page(admin_engine, user, "webpage", "Rust is a systems language. " * 60)
    response = user.post("/decks/stream", json={"content_id": content_id})
    events = _events(response)
    assert events[-1]["type"] == "deck", events
    assert events[-1]["source_type"] == "webpage"
    # A page has nothing to point back to, so a model's "t" is dropped.
    assert all("src" not in slide for slide in events[-1]["deck"]["slides"])


def test_a_page_too_big_for_one_request_is_read_in_parts_first(make_user, admin_engine, fake_model):
    user = make_user()
    big_page = chr(10).join(f"Paragraph {n}: " + "rust cargo crate trait lifetime " * 30 for n in range(300))
    content_id = _page(admin_engine, user, "webpage", big_page)
    events = _events(user.post("/decks/stream", json={"content_id": content_id}))
    stages = [event["message"] for event in events if event["type"] == "stage"]
    assert any(message.startswith("Reading in parts") for message in stages), stages
    assert events[-1]["type"] == "deck", events
    # Several note requests, then the deck request.
    assert len(fake_model.seen) > 3


def test_a_pdf_deck_points_at_pages_and_a_stranger_cannot_make_one(make_user, admin_engine, fake_model, monkeypatch):
    user, stranger = make_user(), make_user()
    body = chr(12).join(["Chapter one about ownership. " * 20, "Chapter two about borrowing. " * 20, "Chapter three about traits. " * 20])
    content_id = _page(admin_engine, user, "pdf", body, title="The Book")
    monkeypatch.setattr(fake_model, "output", GOOD_DECK.replace('"t": 30', '"p": 2').replace('"t": 40', '"p": 9'))
    events = _events(user.post("/decks/stream", json={"content_id": content_id}))
    assert events[-1]["type"] == "deck", events
    bullets = events[-1]["deck"]["slides"][1]
    # Page 2 exists; page 9 does not (the document has 3 pages).
    assert bullets["src"] == {"p": 2} and "src" not in bullets["bullets"][1]
    assert stranger.post("/decks/stream", json={"content_id": content_id}).status_code == 404
