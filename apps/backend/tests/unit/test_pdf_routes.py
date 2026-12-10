from contextlib import asynccontextmanager
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.auth.security import AuthenticatedUser, get_current_user
from app.db.models import ContentItem, PdfContent
from app.main import app
from app.routes import chat as chat_routes
from app.routes import content as content_routes
from app.routes import summaries as summary_routes
from app.services.billing import metering
from app.services.billing.credits import CreditSpend
from app.services.billing.errors import PlanFeatureError
from app.services.retrieval import PassageSelection
from tests.billing_factories import model

USER_ID = uuid4()
USER = AuthenticatedUser(id=USER_ID, claims={"sub": str(USER_ID)}, access_token="t")
CONTENT_ID = uuid4()


def _pdf_body(size_class: str, pages: list[str], index_status: str = "ready") -> PdfContent:
    return PdfContent(
        content_id=CONTENT_ID, user_id=USER_ID, file_sha256="a" * 64, page_count=len(pages),
        extracted_text="\f".join(pages), text_sha256="b" * 64, outline=[], size_class=size_class,
        index_status=index_status,
    )


def _content() -> ContentItem:
    return ContentItem(
        id=CONTENT_ID, user_id=USER_ID, source_type="pdf", source_id="a" * 64,
        source_url="https://example.com/book.pdf", title="AI Engineering",
    )


class FakeSession:
    def __init__(self, body: PdfContent):
        self.body = body
        self.added: list[object] = []

    async def scalar(self, statement):
        sql = str(statement)
        if "FROM content_items" in sql:
            return CONTENT_ID if "content_items.id \nFROM" in sql or sql.startswith("SELECT content_items.id \n") else _content()
        if "FROM pdf_contents" in sql:
            return self.body
        if "max(summaries.version)" in sql:
            return 0
        return None

    async def scalars(self, _statement):
        return SimpleNamespace(all=lambda: [])

    async def get(self, _model, _key):
        return SimpleNamespace(language=None, webpage_summary_type="detailed")

    def add(self, row):
        self.added.append(row)

    async def flush(self):
        return None

    async def execute(self, *_args, **_kwargs):
        return None


class FakeLLM:
    model_id = "fake"

    def __init__(self, context_window=8_000):
        self.context_window = context_window
        self.streamed: list[list[dict[str, str]]] = []
        self.extra_charged: list[int] = []
        self.released = 0

    @asynccontextmanager
    async def multi_pass(self):
        yield

    def usage_snapshot(self):
        return {}

    async def release(self):
        self.released += 1

    async def charge_extra(self, units):
        self.extra_charged.append(units)

    async def charge_for_input(self, input_tokens, *, basic_units=1):
        # As a basic model charges it: only the units past the one already taken.
        if basic_units > 1:
            self.extra_charged.append(basic_units - 1)

    async def complete(self, messages, **_kwargs):
        return "section notes (p. 3)"

    async def stream_chat(self, messages, **_kwargs):
        self.streamed.append(messages)
        yield "Answer (p. 2)"


@pytest.fixture
def client():
    app.dependency_overrides[get_current_user] = lambda: USER
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.pop(get_current_user, None)


def _install(monkeypatch, module, session: FakeSession, llm: FakeLLM, routes_seen: list[str]):
    @asynccontextmanager
    async def fake_user_session(_user_id):
        yield session

    async def fake_authorize(_user_id, route, **_kwargs):
        routes_seen.append(route)
        return llm

    monkeypatch.setattr(module, "get_user_session", fake_user_session)
    monkeypatch.setattr(module, "authorize_ai_call", fake_authorize)


def test_large_pdf_chat_retrieves_passages_and_bills_as_pdf_chat(monkeypatch, client):
    pages = [f"Page {n} " + "content " * 400 for n in range(1, 30)]
    session, llm, routes = FakeSession(_pdf_body("large", pages)), FakeLLM(), []
    _install(monkeypatch, chat_routes, session, llm, routes)
    seen_queries: list[str] = []

    async def fake_retrieve(_session, **kwargs):
        seen_queries.append(kwargs["query"])
        assert kwargs["index_ready"] is True
        return PassageSelection("[p. 2]\nThe retriever finds passages.", truncated=True, matched=True)

    monkeypatch.setattr(chat_routes, "retrieve_pdf_passages", fake_retrieve)
    response = client.post(f"/api/v1/chat/{CONTENT_ID}/messages", json={"body": "How does retrieval work in this book?"})
    assert response.status_code == 200
    assert '"type": "done"' in response.text or '"type":"done"' in response.text
    assert routes == ["pdf_chat"]
    assert seen_queries == ["How does retrieval work in this book?"]
    system, user_turn = llm.streamed[0][0]["content"], llm.streamed[0][-1]["content"]
    assert "(p. N)" in system
    assert "The retriever finds passages." in user_turn
    # The whole book is never put in the prompt.
    assert "content content content" not in system + user_turn


def test_small_talk_on_a_large_pdf_skips_retrieval(monkeypatch, client):
    session, llm, routes = FakeSession(_pdf_body("large", ["x " * 4000] * 10)), FakeLLM(), []
    _install(monkeypatch, chat_routes, session, llm, routes)

    async def must_not_retrieve(*_args, **_kwargs):
        raise AssertionError("small talk must not retrieve")

    monkeypatch.setattr(chat_routes, "retrieve_pdf_passages", must_not_retrieve)
    response = client.post(f"/api/v1/chat/{CONTENT_ID}/messages", json={"body": "thanks!"})
    assert response.status_code == 200
    # No passages are retrieved for small talk: the turn is the message plus the language rule.
    last = llm.streamed[0][-1]
    assert last["role"] == "user" and last["content"].startswith("thanks!\n\n(Reply in the language")
    assert "[Page" not in last["content"]


def test_small_pdf_chat_reads_the_whole_text_with_page_marks(monkeypatch, client):
    session, llm, routes = FakeSession(_pdf_body("small", ["First page text.", "Second page text."])), FakeLLM(), []
    _install(monkeypatch, chat_routes, session, llm, routes)

    async def must_not_retrieve(*_args, **_kwargs):
        raise AssertionError("small PDFs are read whole")

    monkeypatch.setattr(chat_routes, "retrieve_pdf_passages", must_not_retrieve)
    response = client.post(f"/api/v1/chat/{CONTENT_ID}/messages", json={"body": "What is on page two?"})
    assert response.status_code == 200
    system = llm.streamed[0][0]["content"]
    assert "[Page 2]" in system and "Second page text." in system


def test_long_pdf_summary_charges_extra_units_for_its_length(monkeypatch, client):
    pages = [f"Page {n}. " + " ".join(f"w{n}_{i}" for i in range(700)) for n in range(1, 121)]
    session, llm, routes = FakeSession(_pdf_body("large", pages)), FakeLLM(context_window=8_000), []
    _install(monkeypatch, summary_routes, session, llm, routes)

    async def fake_save(*_args):
        return None

    monkeypatch.setattr(summary_routes, "_save_part_notes", fake_save)
    response = client.post("/api/v1/summaries/pdf/stream", json={"content_id": str(CONTENT_ID)})
    assert response.status_code == 200
    assert "Reading part" in response.text
    assert routes == ["pdf_summary"]
    parts = len(summary_routes.summary_parts(pages, [], llm))
    assert llm.extra_charged == [summary_routes.summary_units(parts) - 1]
    assert llm.extra_charged[0] >= 1
    assert any(isinstance(row, summary_routes.Summary) for row in session.added)


def test_mid_size_pdf_summary_is_one_unit_and_one_call(monkeypatch, client):
    pages = [f"Page {n} " + "text " * 300 for n in range(1, 16)]
    session, llm, routes = FakeSession(_pdf_body("large", pages)), FakeLLM(context_window=64_000), []
    _install(monkeypatch, summary_routes, session, llm, routes)
    response = client.post("/api/v1/summaries/pdf/stream", json={"content_id": str(CONTENT_ID)})
    assert response.status_code == 200
    assert llm.extra_charged == []
    assert len(llm.streamed) == 1 and "[Page 15]" in llm.streamed[0][-1]["content"]


def test_scanned_pdf_upload_is_rejected(client):
    response = client.post("/api/v1/content/pdf", json={
        "title": "Scan", "file_sha256": "c" * 64, "pages": ["", " "], "url": "https://example.com/scan.pdf",
    })
    assert response.status_code == 422
    assert "scanned" in response.json()["detail"]


def test_long_pdf_upload_requires_starter_when_new_on_free_plan(monkeypatch, client):
    long_pages = [f"Page {n} body text for testing length gating." * 2 for n in range(1, 52)]

    class UploadDb:
        async def scalar(self, _statement):
            return None

    @asynccontextmanager
    async def user_session(_user_id):
        yield UploadDb()

    class FreeQuotas:
        def require_feature(self, feature, label):
            raise PlanFeatureError(feature, label, "starter", required_plan_name="Starter", plan_id="free", plan_name="Free")

    async def fake_quotas(_db, _user_id):
        return FreeQuotas()

    monkeypatch.setattr(content_routes, "get_user_session", user_session)
    monkeypatch.setattr(content_routes, "quotas_for", fake_quotas)

    response = client.post("/api/v1/content/pdf", json={
        "title": "Long Book", "file_sha256": "d" * 64, "pages": long_pages,
    })
    assert response.status_code == 403
    err = response.json()["error"]
    assert err["code"] == "feature_not_in_plan"
    assert err["feature"] == "long_pdfs"
    assert err["required_plan"] == "starter"
    assert err["required_plan_name"] == "Starter"


def test_fifty_page_pdf_and_starter_long_pdf_uploads_succeed(monkeypatch, client):
    fifty_pages = [f"Page {n} body text for testing free limit." * 2 for n in range(1, 51)]
    sixty_pages = [f"Page {n} body text for starter limit." * 2 for n in range(1, 61)]

    class UploadDb:
        async def scalar(self, _statement):
            return None

    @asynccontextmanager
    async def user_session(_user_id):
        yield UploadDb()

    class StarterQuotas:
        def require_feature(self, _feature, _label):
            return None

    async def fake_quotas(_db, _user_id):
        return StarterQuotas()

    async def fake_upsert(*_args, **_kwargs):
        return _content(), _pdf_body("large", sixty_pages), False

    async def fake_payload(*_args, **_kwargs):
        return {
            "id": str(CONTENT_ID), "content_id": str(CONTENT_ID), "pdf_id": "a" * 64,
            "url": "file:///Book.pdf", "title": "Book", "text_sha256": "b" * 64,
            "page_count": 50, "size_class": "large", "index_status": "none",
            "outline": [], "summary": None, "selection_summaries": [], "notes": [], "highlights": [], "conversations": [],
        }

    monkeypatch.setattr(content_routes, "get_user_session", user_session)
    monkeypatch.setattr(content_routes, "quotas_for", fake_quotas)
    monkeypatch.setattr(content_routes, "upsert_pdf_content", fake_upsert)
    monkeypatch.setattr(content_routes, "_pdf_payload", fake_payload)

    free_ok = client.post("/api/v1/content/pdf", json={
        "title": "50 Pages", "file_sha256": "e" * 64, "pages": fifty_pages,
    })
    assert free_ok.status_code == 200

    starter_ok = client.post("/api/v1/content/pdf", json={
        "title": "60 Pages", "file_sha256": "f" * 64, "pages": sixty_pages,
    })
    assert starter_ok.status_code == 200


def test_existing_long_pdf_still_opens_when_downgraded_to_free(monkeypatch, client):
    sixty_pages = [f"Page {n} body text." * 2 for n in range(1, 61)]

    class ExistingDb:
        async def scalar(self, _statement):
            return CONTENT_ID

    @asynccontextmanager
    async def user_session(_user_id):
        yield ExistingDb()

    async def fake_upsert(*_args, **_kwargs):
        return _content(), _pdf_body("large", sixty_pages), False

    async def fake_payload(*_args, **_kwargs):
        return {
            "id": str(CONTENT_ID), "content_id": str(CONTENT_ID), "pdf_id": "a" * 64,
            "url": "file:///Book.pdf", "title": "Book", "text_sha256": "b" * 64,
            "page_count": 60, "size_class": "large", "index_status": "ready",
            "outline": [], "summary": None, "selection_summaries": [], "notes": [], "highlights": [], "conversations": [],
        }

    monkeypatch.setattr(content_routes, "get_user_session", user_session)
    monkeypatch.setattr(content_routes, "upsert_pdf_content", fake_upsert)
    monkeypatch.setattr(content_routes, "_pdf_payload", fake_payload)

    res = client.post("/api/v1/content/pdf", json={
        "title": "Saved Book", "file_sha256": "a" * 64, "pages": sixty_pages,
    })
    assert res.status_code == 200


@pytest.mark.asyncio
async def test_extra_units_are_refunded_with_the_first_when_nothing_is_produced(monkeypatch):
    refunded: list[tuple[str, int]] = []
    consumed: list[tuple[str, int]] = []

    class Credits:
        @staticmethod
        async def spend(_quotas, amount, *, route, model_id, into=None):
            consumed.append(("credits", amount))
            into.plan += amount
            return into

        @staticmethod
        async def refund(_quotas, spent):
            refunded.append(("credits", spent.total))
            spent.plan = 0

    @asynccontextmanager
    async def fake_system_session(acting_for=None):
        yield SimpleNamespace(add=lambda _row: None)

    async def fake_quotas_for(*_args, **_kwargs):
        return None

    monkeypatch.setattr(metering, "credits", Credits)
    monkeypatch.setattr(metering, "get_system_session", fake_system_session)
    monkeypatch.setattr(metering, "quotas_for", fake_quotas_for)
    llm = metering.MeteredLLM(model("basic"), "pro", "pdf_summary", USER_ID, 1000, spent=CreditSpend(plan=1))
    await llm.charge_extra(3)
    await llm.release()
    assert consumed == [("credits", 3)]
    assert refunded == [("credits", 4)]
