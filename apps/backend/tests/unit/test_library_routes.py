from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.dialects import postgresql

from app.auth.security import AuthenticatedUser, get_authenticated_db, get_current_user
from app.db.models import ContentItem
from app.main import app

USER_ID = uuid4()
USER = AuthenticatedUser(id=USER_ID, claims={"sub": str(USER_ID)}, access_token="t")
NOW = datetime(2026, 11, 28, 10, 0, tzinfo=UTC)


@pytest.fixture(autouse=True)
def _clear_overrides():
    yield
    app.dependency_overrides.clear()


def test_list_library_returns_counts_and_pagination():
    item_pdf = ContentItem(
        id=uuid4(),
        user_id=USER_ID,
        source_type="pdf",
        source_id="a" * 64,
        source_url="file:///AI-Engineering.pdf",
        title="AI Engineering",
        author=None,
        processing_status="ready",
    )
    item_pdf.updated_at = NOW
    item_yt = ContentItem(
        id=uuid4(),
        user_id=USER_ID,
        source_type="youtube",
        source_id="dQw4w9WgXcQ",
        source_url="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        title="Systems Talk",
        author="Channel",
        processing_status="ready",
    )
    item_yt.updated_at = NOW
    statements: list[str] = []

    class FakeDb:
        async def scalar(self, statement):
            statements.append(str(statement))
            return 5

        async def scalars(self, statement):
            sql = str(statement)
            statements.append(sql)
            if "FROM content_items" in sql:
                return SimpleNamespace(all=lambda: [item_pdf, item_yt])
            if "FROM summaries" in sql:
                return SimpleNamespace(all=lambda: [item_pdf.id])
            return SimpleNamespace(all=lambda: [])

        async def execute(self, statement):
            sql = str(statement)
            statements.append(sql)
            if "FROM notes" in sql:
                return SimpleNamespace(all=lambda: [(item_pdf.id, 3), (item_yt.id, 1)])
            if "FROM highlights" in sql:
                return SimpleNamespace(all=lambda: [(item_pdf.id, 7)])
            if "FROM conversations" in sql:
                return SimpleNamespace(all=lambda: [(item_yt.id, 2)])
            return SimpleNamespace(all=lambda: [])

    app.dependency_overrides[get_current_user] = lambda: USER
    app.dependency_overrides[get_authenticated_db] = lambda: FakeDb()

    response = TestClient(app).get("/api/v1/content/library?limit=2&offset=0")
    assert response.status_code == 200
    body = response.json()
    assert body["total"] == 5
    assert body["has_more"] is True
    assert len(body["items"]) == 2
    assert body["items"][0]["has_summary"] is True
    assert body["items"][0]["notes_count"] == 3
    assert body["items"][0]["highlights_count"] == 7
    assert body["items"][0]["conversations_count"] == 0
    assert body["items"][1]["has_summary"] is False
    assert body["items"][1]["notes_count"] == 1
    assert body["items"][1]["conversations_count"] == 2


def test_list_library_filters_by_source_type_and_search_without_empty_in_queries():
    recorded: list[tuple[str, dict[str, object]]] = []

    class FakeDb:
        async def scalar(self, statement):
            compiled = statement.compile(dialect=postgresql.dialect())
            recorded.append((str(compiled), dict(compiled.params)))
            return 0

        async def scalars(self, statement):
            compiled = statement.compile(dialect=postgresql.dialect())
            recorded.append((str(compiled), dict(compiled.params)))
            return SimpleNamespace(all=lambda: [])

        async def execute(self, statement):
            raise AssertionError(f"Should not run group queries when items list is empty: {statement}")

    app.dependency_overrides[get_current_user] = lambda: USER
    app.dependency_overrides[get_authenticated_db] = lambda: FakeDb()

    response = TestClient(app).get("/api/v1/content/library?source_type=pdf&q=100%25_test&limit=10&offset=10")
    assert response.status_code == 200
    assert response.json() == {"items": [], "total": 0, "has_more": False}
    assert len(recorded) == 2
    sql, params = recorded[0]
    assert "content_items.source_type =" in sql
    assert "ILIKE" in sql
    assert "pdf" in params.values()
    assert "%100\\%\\_test%" in params.values()


def test_delete_content_removes_owned_item_and_returns_404_when_missing():
    owned_id = uuid4()
    missing_id = uuid4()
    item = ContentItem(
        id=owned_id,
        user_id=USER_ID,
        source_type="webpage",
        source_id="b" * 64,
        source_url="https://example.com/article",
        title="Article",
    )
    deleted: list[ContentItem] = []

    class FakeDb:
        async def scalar(self, statement):
            compiled = statement.compile()
            if owned_id in compiled.params.values():
                return item
            return None

        async def scalars(self, _statement):
            return []  # no whiteboard lessons were made from it

        async def delete(self, row):
            deleted.append(row)

    app.dependency_overrides[get_current_user] = lambda: USER
    app.dependency_overrides[get_authenticated_db] = lambda: FakeDb()
    client = TestClient(app)

    ok = client.delete(f"/api/v1/content/{owned_id}")
    assert ok.status_code == 204
    assert deleted == [item]

    not_found = client.delete(f"/api/v1/content/{missing_id}")
    assert not_found.status_code == 404
