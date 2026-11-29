from contextlib import asynccontextmanager
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.auth.security import AuthenticatedUser, get_current_user
from app.main import app
from app.routes import exports as export_routes
from app.schemas.exports import NotionExportRequest
from app.services.exports import notion
from app.services.exports.notion import export_to_notion, find_or_create_child_page

ROOT = "root-page"


class FakeNotion:
    """In-memory Notion page tree served through httpx.MockTransport."""

    def __init__(self) -> None:
        self.pages: dict[str, dict[str, object]] = {ROOT: {"title": "Root", "parent": None, "archived": False, "children": []}}
        self.calls: list[tuple[str, str]] = []
        self.counter = 0

    def add_page(self, parent: str, title: str) -> str:
        self.counter += 1
        page_id = f"page-{self.counter}"
        self.pages[page_id] = {"title": title, "parent": parent, "archived": False, "children": []}
        return page_id

    def children(self, parent: str) -> list[str]:
        return [pid for pid, page in self.pages.items() if page["parent"] == parent and not page["archived"]]

    def find(self, parent: str, title: str) -> str | None:
        return next((pid for pid in self.children(parent) if self.pages[pid]["title"] == title), None)

    def handler(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path.removeprefix("/v1")
        self.calls.append((request.method, path))
        if request.method == "GET" and path.startswith("/blocks/") and path.endswith("/children"):
            parent = path.split("/")[2]
            ids = self.children(parent)
            start = int(request.url.params.get("start_cursor") or 0)
            size = int(request.url.params["page_size"])
            # Force pagination with a page size of 2 so the cursor loop is exercised.
            size = min(size, 2)
            window = ids[start:start + size]
            has_more = start + size < len(ids)
            results = [{"id": pid, "type": "child_page", "child_page": {"title": self.pages[pid]["title"]}} for pid in window]
            return httpx.Response(200, json={"results": results, "has_more": has_more, "next_cursor": str(start + size) if has_more else None})
        if request.method == "POST" and path == "/search":
            # Mirrors an internal integration shared with ROOT: search sees ROOT and its subtree.
            query = (_json(request).get("query") or "").strip().lower()
            results = [
                {
                    "id": pid,
                    "archived": page["archived"],
                    "parent": {"type": "workspace"} if page["parent"] is None else {"type": "page_id", "page_id": page["parent"]},
                    "properties": {"title": {"title": [{"plain_text": page["title"]}]}},
                }
                for pid, page in self.pages.items()
                if not query or query in str(page["title"]).lower()
            ]
            return httpx.Response(200, json={"results": results, "has_more": False})
        if request.method == "POST" and path == "/pages":
            body = _json(request)
            if body["parent"].get("type") == "workspace":
                # Internal integrations cannot create workspace-level pages.
                return httpx.Response(400, json={"message": "Can't create workspace pages."})
            title = body["properties"]["title"]["title"][0]["text"]["content"]
            page_id = self.add_page(body["parent"]["page_id"], title)
            self.pages[page_id]["children"] = list(body.get("children", []))
            return httpx.Response(200, json={"id": page_id, "url": f"https://notion.so/{page_id}"})
        if request.method == "DELETE" and path.startswith("/blocks/"):
            page_id = path.split("/")[2]
            self.pages[page_id]["archived"] = True
            return httpx.Response(200, json={"id": page_id})
        if request.method == "PATCH" and path.endswith("/children"):
            page_id = path.split("/")[2]
            self.pages[page_id]["children"].extend(_json(request)["children"])
            return httpx.Response(200, json={})
        return httpx.Response(404, json={"message": f"Unhandled {request.method} {path}"})

    @property
    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self.handler)


def _json(request: httpx.Request) -> dict:
    import json

    return json.loads(request.content)


async def _export(fake: FakeNotion, documents, *, source_type="youtube", name="My Video"):
    return await export_to_notion(
        name=name,
        source_type=source_type,
        source_url="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        documents=documents,
        token="secret",
        parent_page_id=ROOT,
        transport=fake.transport,
    )


@pytest.mark.asyncio
async def test_find_or_create_child_page_matches_case_insensitively_across_pages():
    fake = FakeNotion()
    for title in ["A", "B", "C"]:
        fake.add_page(ROOT, title)
    existing = fake.add_page(ROOT, "Noetix")
    headers = {"Authorization": "Bearer secret"}
    async with httpx.AsyncClient(transport=fake.transport) as client:
        found = await find_or_create_child_page(client, headers, ROOT, "  noetix ")
        assert found["id"] == existing
        created = await find_or_create_child_page(client, headers, ROOT, "YouTube")
    assert fake.pages[created["id"]]["parent"] == ROOT
    assert fake.pages[created["id"]]["title"] == "YouTube"
    # Pagination: four children with page size 2 means a second request with a cursor.
    assert fake.calls.count(("GET", f"/blocks/{ROOT}/children")) >= 3


@pytest.mark.asyncio
async def test_folder_chain_reuses_existing_pages_and_creates_missing_ones():
    fake = FakeNotion()
    noetix = fake.add_page(ROOT, "Noetix")
    youtube = fake.add_page(noetix, "YouTube")
    fake.add_page(noetix, "Web Pages")

    result = await _export(fake, [("summary", "# Hello\n\nWorld")])

    item = fake.find(youtube, "My Video")
    assert item is not None and result["page_id"] == item
    assert len([pid for pid in fake.children(ROOT) if fake.pages[pid]["title"] == "Noetix"]) == 1
    summary = fake.find(item, "Summary")
    assert summary is not None
    assert fake.pages[summary]["children"][0] == {"object": "block", "type": "bookmark", "bookmark": {"url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"}}
    assert result["documents"] == [{"kind": "summary", "page_url": f"https://notion.so/{summary}"}]
    assert result["title"] == "My Video"


@pytest.mark.asyncio
async def test_webpage_exports_go_under_web_pages_section():
    fake = FakeNotion()
    await _export(fake, [("highlights", "- one")], source_type="webpage", name="Article")
    noetix = fake.find(ROOT, "Noetix")
    section = fake.find(noetix, "Web Pages")
    assert fake.find(fake.find(section, "Article"), "Highlights") is not None


@pytest.mark.asyncio
async def test_reexport_archives_old_document_page_before_creating_new_one():
    fake = FakeNotion()
    await _export(fake, [("summary", "old")])
    item = fake.find(fake.find(fake.find(ROOT, "Noetix"), "YouTube"), "My Video")
    old_summary = fake.find(item, "Summary")
    fake.calls.clear()

    await _export(fake, [("summary", "new")])

    new_summary = fake.find(item, "Summary")
    assert new_summary != old_summary
    assert fake.pages[old_summary]["archived"] is True
    archive_index = fake.calls.index(("DELETE", f"/blocks/{old_summary}"))
    create_index = max(i for i, call in enumerate(fake.calls) if call == ("POST", "/pages"))
    assert archive_index < create_index
    assert len(fake.children(item)) == 1


@pytest.mark.asyncio
async def test_scope_all_creates_one_child_page_per_document():
    fake = FakeNotion()
    documents = [("summary", "s"), ("transcript", "t"), ("notes", "n")]
    result = await _export(fake, documents)
    item = result["page_id"]
    assert sorted(fake.pages[pid]["title"] for pid in fake.children(item)) == ["Notes", "Summary", "Transcript"]
    assert [doc["kind"] for doc in result["documents"]] == ["summary", "transcript", "notes"]


@pytest.mark.asyncio
async def test_long_documents_are_appended_in_batches():
    fake = FakeNotion()
    markdown = "\n".join(f"- item {i}" for i in range(250))
    result = await _export(fake, [("transcript", markdown)])
    transcript = fake.find(result["page_id"], "Transcript")
    assert len(fake.pages[transcript]["children"]) == 251
    assert fake.calls.count(("PATCH", f"/blocks/{transcript}/children")) == 2


@pytest.mark.asyncio
async def test_notion_errors_raise_export_error():
    def handler(_request):
        return httpx.Response(401, json={"message": "API token is invalid."})

    with pytest.raises(notion.NotionExportError, match="Re-connect Notion"):
        await export_to_notion(
            name="x", source_type="youtube", source_url="https://example.com", documents=[("summary", "s")],
            token="bad", parent_page_id=ROOT, transport=httpx.MockTransport(handler),
        )


def _request(**overrides):
    payload = {"content_id": str(uuid4()), "name": "  My Video  ", "scope": "summary", "documents": [{"kind": "summary", "markdown": "x"}]}
    payload.update(overrides)
    return payload


def test_schema_accepts_valid_request_and_strips_name():
    assert NotionExportRequest.model_validate(_request()).name == "My Video"
    NotionExportRequest.model_validate(_request(scope="all", documents=[
        {"kind": "summary", "markdown": "a"}, {"kind": "transcript", "markdown": "b"},
        {"kind": "notes", "markdown": "c"}, {"kind": "highlights", "markdown": "d"},
    ]))


@pytest.mark.parametrize("overrides", [
    {"scope": "all", "documents": [{"kind": "summary", "markdown": "a"}, {"kind": "summary", "markdown": "b"}]},
    {"documents": [{"kind": "summary", "markdown": "x" * 400_001}]},
    {"documents": [{"kind": "summary", "markdown": ""}]},
    {"scope": "summary", "documents": [{"kind": "transcript", "markdown": "a"}]},
    {"scope": "summary", "documents": [{"kind": "summary", "markdown": "a"}, {"kind": "notes", "markdown": "b"}]},
    {"documents": []},
    {"name": "   "},
    {"name": "x" * 201},
    {"scope": "chat"},
])
def test_schema_rejects_invalid_requests(overrides):
    with pytest.raises(ValidationError):
        NotionExportRequest.model_validate(_request(**overrides))


class FakeSession:
    def __init__(self, rows):
        self.rows = list(rows)
        self.added = []
        self.executed = []

    async def scalar(self, _statement):
        return self.rows.pop(0)

    def add(self, row):
        row.id = uuid4()
        self.added.append(row)

    async def flush(self):
        return None

    async def execute(self, statement):
        self.executed.append(statement)


class FakeQuotas:
    """Stands in for `Quotas`: `.consume("exports")` either succeeds or refuses."""

    def __init__(self, refuse_with: Exception | None = None):
        self.refuse_with = refuse_with
        self.now = __import__("datetime").datetime.now(__import__("datetime").timezone.utc)
        self.consumed: list[str] = []
        self.refunded: list[str] = []

    async def consume(self, key, amount=1):
        if self.refuse_with is not None:
            raise self.refuse_with
        self.consumed.append(key)

    async def refund(self, key, amount=1):
        self.refunded.append(key)


def _client_with_session(monkeypatch, rows, quotas: "FakeQuotas | None" = None):
    session = FakeSession(rows)
    session.quotas = quotas or FakeQuotas()

    session.kind = None
    session.quota_session_kinds = []

    def _session_of(kind):
        @asynccontextmanager
        async def opened(_user_id):
            session.kind = kind
            yield session
        return opened

    async def fake_quotas_for(_session, _user_id, _now=None):
        session.quota_session_kinds.append(session.kind)
        return session.quotas

    user_id = uuid4()
    monkeypatch.setattr(export_routes, "get_user_session", _session_of("user"))
    monkeypatch.setattr(export_routes, "get_system_session", _session_of("system"))
    monkeypatch.setattr(export_routes, "quotas_for", fake_quotas_for)
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(id=user_id, claims={"sub": str(user_id)}, access_token="t")
    return TestClient(app), session


@pytest.fixture(autouse=True)
def _clear_overrides():
    yield
    app.dependency_overrides.pop(get_current_user, None)


def test_notion_export_is_refused_when_the_plan_has_no_room_left(monkeypatch):
    from app.services.billing.errors import QuotaExceededError

    content = SimpleNamespace(id=uuid4(), source_type="youtube", source_url="https://example.com")
    connection = SimpleNamespace(target_page_id=ROOT, encrypted_access_token="enc")
    refusal = QuotaExceededError("exports", "Notion and Obsidian exports", 0, "month", 0, "pro", "Pro")
    client, session = _client_with_session(monkeypatch, [content, connection], FakeQuotas(refuse_with=refusal))
    response = client.post("/api/v1/exports/notion", json=_request())

    assert response.status_code == 402
    error = response.json()["error"]
    assert (error["code"], error["required_plan"]) == ("plan_limit_reached", "pro")
    assert session.added == []  # nothing is recorded or sent to Notion


def test_quota_is_spent_through_the_system_session(monkeypatch):
    """Users may only read their usage rows (RLS), so a user session would fail the write."""
    client, session = _client_with_session(monkeypatch, [])
    assert client.post("/api/v1/exports/obsidian").status_code == 204
    assert session.quotas.consumed == ["exports"]
    assert session.quota_session_kinds == ["system"]


def test_route_returns_404_when_content_is_not_owned(monkeypatch):
    client, _ = _client_with_session(monkeypatch, [None])
    response = client.post("/api/v1/exports/notion", json=_request())
    assert response.status_code == 404


@pytest.mark.parametrize("connection", [None])
def test_route_returns_409_without_connection(monkeypatch, connection):
    content = SimpleNamespace(id=uuid4(), source_type="youtube", source_url="https://example.com")
    client, _ = _client_with_session(monkeypatch, [content, connection])
    response = client.post("/api/v1/exports/notion", json=_request())
    assert response.status_code == 409


def test_route_records_scope_and_passes_client_markdown(monkeypatch):
    content = SimpleNamespace(id=uuid4(), source_type="youtube", source_url="https://example.com")
    connection = SimpleNamespace(target_page_id=ROOT, encrypted_access_token="enc")
    client, session = _client_with_session(monkeypatch, [content, connection])
    captured = {}

    async def fake_export(**kwargs):
        captured.update(kwargs)
        return {"page_id": "item", "page_url": "https://notion.so/item", "title": kwargs["name"],
                "documents": [{"kind": "summary", "page_url": "https://notion.so/summary"}]}

    monkeypatch.setattr(export_routes, "decrypt_token", lambda _value: "token")
    monkeypatch.setattr(export_routes, "export_to_notion", fake_export)
    response = client.post("/api/v1/exports/notion", json=_request())

    assert response.status_code == 200
    assert response.json() == {"page_id": "item", "page_url": "https://notion.so/item", "title": "My Video",
                               "documents": [{"kind": "summary", "page_url": "https://notion.so/summary"}]}
    assert session.added[0].content_type == "summary"
    assert captured["documents"] == [("summary", "x")]
    assert captured["source_type"] == "youtube"
    assert session.quotas.consumed == ["exports"]


def test_obsidian_export_spends_the_shared_allowance_and_is_recorded(monkeypatch):
    content_id = uuid4()
    client, session = _client_with_session(monkeypatch, [content_id])
    response = client.post("/api/v1/exports/obsidian", json={"content_id": str(content_id), "scope": "notes"})
    assert response.status_code == 204
    assert session.quotas.consumed == ["exports"]
    [row] = session.added
    assert (row.destination, row.content_id, row.content_type, row.status) == ("obsidian", content_id, "notes", "succeeded")


def test_an_obsidian_export_from_an_older_extension_without_a_body_is_still_recorded(monkeypatch):
    client, session = _client_with_session(monkeypatch, [])
    assert client.post("/api/v1/exports/obsidian").status_code == 204
    [row] = session.added
    assert (row.destination, row.content_id, row.content_type) == ("obsidian", None, "all")


def test_an_obsidian_export_of_someone_elses_item_is_refused_and_not_charged(monkeypatch):
    client, session = _client_with_session(monkeypatch, [None])
    response = client.post("/api/v1/exports/obsidian", json={"content_id": str(uuid4()), "scope": "all"})
    assert response.status_code == 404
    assert session.quotas.consumed == [] and session.added == []


def test_obsidian_export_is_refused_when_the_plan_has_no_room_left(monkeypatch):
    from app.services.billing.errors import QuotaExceededError

    refusal = QuotaExceededError("exports", "Notion and Obsidian exports", 0, "month", 0, "pro", "Pro")
    client, session = _client_with_session(monkeypatch, [], FakeQuotas(refuse_with=refusal))
    response = client.post("/api/v1/exports/obsidian")
    assert response.status_code == 402
    assert response.json()["error"]["code"] == "plan_limit_reached"
    assert session.added == []  # a refused export leaves no history row

