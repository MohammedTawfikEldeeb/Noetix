import asyncio
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy.dialects import postgresql
from sqlalchemy.sql.dml import Delete, Insert, Update

from app.auth.security import AuthenticatedUser, get_authenticated_db, get_current_user
from app.db.models import ContentItem, Highlight, Note, Transcript, TranscriptSegment, WebPageContent, YoutubeTranscriptCache
from app.main import app
from app.routes import highlights as highlight_routes
from app.routes import notes as note_routes
from app.routes import transcripts as transcript_routes
from app.schemas.library import (
    ChatMessageCreate,
    HighlightCreate,
    NoteCreate,
    NoteDraftCreate,
    NoteUpdate,
    WebPageCreate,
    WebPageNoteDraftCreate,
    WebPageSummaryCreate,
)
from app.services import content_store
from app.services import transcripts as transcript_service

USER = AuthenticatedUser(id=uuid4(), claims={"sub": str(uuid4())}, access_token="token")
NOW = datetime(2026, 11, 25, 12, 0, tzinfo=UTC)


@pytest.fixture(autouse=True)
def _clear_overrides():
    yield
    app.dependency_overrides.clear()


# --- Schemas: blank rejection and whitespace trimming ---------------------------------------


@pytest.mark.parametrize(
    ("factory", "kwargs"),
    [
        (NoteCreate, {"body": "   \t\n  "}),
        (NoteUpdate, {"body": "   "}),
        (HighlightCreate, {"selected_text": "  \n  "}),
        (WebPageCreate, {"url": "https://example.com", "title": "   ", "extracted_text": "body"}),
        (WebPageCreate, {"url": "https://example.com", "title": "Title", "extracted_text": "   \n "}),
        (WebPageSummaryCreate, {"content_id": uuid4(), "selection_text": "   "}),
        (ChatMessageCreate, {"body": "  \t "}),
    ],
)
def test_schemas_reject_whitespace_only_required_text(factory, kwargs):
    with pytest.raises(ValidationError):
        factory(**kwargs)


def test_schemas_trim_text_while_preserving_anchor_whitespace_and_optional_blanks():
    note = NoteCreate(body="  my note  ")
    assert note.body == "my note"
    assert NoteUpdate(body="  edited  ").body == "edited"

    anchor = {"exact": " quoted ", "prefix": " before ", "suffix": " after "}
    highlight = HighlightCreate(selected_text="  quoted  ", anchor_data=anchor)
    assert highlight.selected_text == "quoted"
    assert highlight.anchor_data == anchor

    page = WebPageCreate(url="https://example.com", title="  Page  ", extracted_text="  Content  ")
    assert page.title == "Page"
    assert page.extracted_text == "Content"

    summary_req = WebPageSummaryCreate(content_id=uuid4(), selection_text="  selected  ")
    assert summary_req.selection_text == "selected"
    assert WebPageSummaryCreate(content_id=uuid4(), selection_text=None).selection_text is None

    chat_msg = ChatMessageCreate(body="  question  ")
    assert chat_msg.body == "question"

    assert NoteDraftCreate(start_seconds=5, instruction="").instruction == ""
    assert WebPageNoteDraftCreate(content_id=uuid4(), selected_text="   ", instruction="").selected_text == "   "


# --- Highlights deduplication & whitespace handling -----------------------------------------


def test_highlights_trim_selected_text_and_deduplicate_without_creating_duplicates(monkeypatch):
    content_id = uuid4()
    stored_highlights: list[Highlight] = []

    class FakeDb:
        async def scalar(self, statement):
            sql = str(statement)
            if "FROM content_items" in sql:
                return ContentItem(
                    id=content_id,
                    user_id=USER.id,
                    source_type="webpage",
                    source_id="a" * 64,
                    source_url="https://example.com/article",
                    title="Article",
                )
            return None

        async def scalars(self, _statement):
            return SimpleNamespace(all=lambda: list(reversed(stored_highlights)))

        def add(self, row):
            if row.id is None:
                row.id = uuid4()
            if row.created_at is None:
                row.created_at = NOW
            stored_highlights.append(row)

        async def flush(self):
            return None

        async def refresh(self, _row):
            return None

    async def allow_rows(_db, _user_id, _key):
        return None

    monkeypatch.setattr(highlight_routes, "enforce_rows", allow_rows)
    app.dependency_overrides[get_current_user] = lambda: USER
    app.dependency_overrides[get_authenticated_db] = lambda: FakeDb()

    client = TestClient(app)

    blank_res = client.post(f"/api/v1/content/{content_id}/highlights", json={"selected_text": "   "})
    assert blank_res.status_code == 422

    first = client.post(
        f"/api/v1/content/{content_id}/highlights",
        json={"selected_text": "  key phrase  ", "color": "yellow", "anchor_data": {"exact": "key phrase"}},
    )
    assert first.status_code == 201
    assert first.json()["selected_text"] == "key phrase"
    assert first.json()["color"] == "yellow"
    assert len(stored_highlights) == 1
    assert stored_highlights[0].selected_text == "key phrase"

    second = client.post(
        f"/api/v1/content/{content_id}/highlights",
        json={"selected_text": " key phrase ", "color": "blue", "anchor_data": {"exact": "key phrase"}},
    )
    assert second.status_code == 201
    assert second.json()["id"] == first.json()["id"]
    assert second.json()["color"] == "blue"
    assert len(stored_highlights) == 1


@pytest.mark.parametrize(
    ("anchor", "expected"),
    [
        ({"start_seconds": "12.5", "end_seconds": "20"}, 201),
        (None, 400),
        ({"start_seconds": "20", "end_seconds": "12"}, 400),
        ({"start_seconds": "-1", "end_seconds": "12"}, 400),
        ({"start_seconds": "nan", "end_seconds": "12"}, 400),
        ({"start_seconds": "1", "end_seconds": "2", "blob": "x"}, 422),
    ],
)
def test_video_highlights_require_a_valid_time_range(monkeypatch, anchor, expected):
    content_id = uuid4()

    class FakeDb:
        async def scalar(self, _statement):
            return ContentItem(
                id=content_id, user_id=USER.id, source_type="youtube", source_id="dQw4w9WgXcQ",
                source_url="https://www.youtube.com/watch?v=dQw4w9WgXcQ", title="Video",
            )

        async def scalars(self, _statement):
            return SimpleNamespace(all=lambda: [])

        def add(self, row):
            row.id, row.created_at = uuid4(), NOW

        async def flush(self):
            return None

        async def refresh(self, _row):
            return None

    async def allow_rows(_db, _user_id, _key):
        return None

    monkeypatch.setattr(highlight_routes, "enforce_rows", allow_rows)
    app.dependency_overrides[get_current_user] = lambda: USER
    app.dependency_overrides[get_authenticated_db] = lambda: FakeDb()

    response = TestClient(app).post(
        f"/api/v1/content/{content_id}/highlights", json={"selected_text": "key phrase", "anchor_data": anchor},
    )
    assert response.status_code == expected, response.text


# --- Notes CRUD & webpage-note-draft routes after split -------------------------------------


def test_notes_routes_preserve_endpoints_and_draft_fallback(monkeypatch):
    content_id = uuid4()
    note_id = uuid4()
    stored_note = Note(
        id=note_id,
        user_id=USER.id,
        content_id=content_id,
        body="initial",
        start_seconds=12.0,
        created_at=NOW,
    )
    deleted: list[UUID] = []

    class FakeDb:
        async def scalar(self, statement):
            sql = str(statement)
            if "FROM content_items" in sql:
                return content_id
            if "FROM notes" in sql:
                return stored_note
            return None

        def add(self, row):
            row.id = uuid4()
            row.created_at = NOW

        async def flush(self):
            return None

        async def refresh(self, _row):
            return None

        async def delete(self, row):
            deleted.append(row.id)

    async def allow_rows(_db, _user_id, _key):
        return None

    monkeypatch.setattr(note_routes, "enforce_rows", allow_rows)
    app.dependency_overrides[get_current_user] = lambda: USER
    app.dependency_overrides[get_authenticated_db] = lambda: FakeDb()

    client = TestClient(app)

    created = client.post(
        f"/api/v1/content/{content_id}/notes",
        json={"body": "  remember this  ", "source_text": "   ", "instruction": "  clarify  "},
    )
    assert created.status_code == 201
    assert created.json()["body"] == "remember this"
    assert created.json()["source_text"] is None
    assert created.json()["instruction"] == "clarify"

    updated = client.patch(f"/api/v1/content/notes/{note_id}", json={"body": "  edited note  "})
    assert updated.status_code == 200
    assert updated.json()["body"] == "edited note"
    assert stored_note.body == "edited note"

    removed = client.delete(f"/api/v1/content/notes/{note_id}")
    assert removed.status_code == 204
    assert deleted == [note_id]

    # Webpage note draft falls back to extracted_text when selected_text is whitespace-only.
    drafted_sources: list[str] = []

    class DraftSession:
        async def scalar(self, statement):
            sql = str(statement)
            if "FROM content_items" in sql:
                return ContentItem(
                    id=content_id,
                    user_id=USER.id,
                    source_type="webpage",
                    source_id="b" * 64,
                    source_url="https://example.com",
                    title="Page Title",
                )
            return None

        async def get(self, _model, _key):
            return SimpleNamespace(language="en")

    @asynccontextmanager
    async def user_session(_user_id):
        yield DraftSession()

    async def fake_webpage(_db, _content_id, _user_id):
        return WebPageContent(content_id=content_id, user_id=USER.id, extracted_text="Full page body", text_sha256="h")

    async def fake_authorize(_user_id, _route, requested_model=None):
        return SimpleNamespace(usage_snapshot=lambda: {"model": requested_model or "default"})

    async def fake_draft(_title, source_text, _instruction, _lang, *, llm=None):
        drafted_sources.append(source_text)
        return "Draft body"

    monkeypatch.setattr(note_routes, "get_user_session", user_session)
    monkeypatch.setattr(note_routes, "webpage_for_content", fake_webpage)
    monkeypatch.setattr(note_routes, "authorize_ai_call", fake_authorize)
    monkeypatch.setattr(note_routes, "draft_webpage_note", fake_draft)

    draft_res = client.post(
        "/api/v1/content/webpage-note-draft",
        json={"content_id": str(content_id), "selected_text": "   ", "instruction": "summarize"},
    )
    assert draft_res.status_code == 200
    assert draft_res.json()["body"] == "Draft body"
    assert draft_res.json()["source_text"] == "Full page body"
    assert drafted_sources == ["Full page body"]


# --- /content/library & webpage canonicalization --------------------------------------------


def test_library_returns_source_type_and_source_specific_ids():
    yt_id = uuid4()
    page_id = uuid4()
    page_hash = "c" * 64
    items = [
        ContentItem(
            id=yt_id,
            user_id=USER.id,
            source_type="youtube",
            source_id="dQw4w9WgXcQ",
            source_url="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            title="Video",
            author="Author",
            processing_status="ready",
            updated_at=NOW,
        ),
        ContentItem(
            id=page_id,
            user_id=USER.id,
            source_type="webpage",
            source_id=page_hash,
            source_url="https://example.com/post",
            title="Post",
            author=None,
            processing_status="ready",
            updated_at=NOW,
        ),
    ]

    class FakeDb:
        async def scalars(self, _statement):
            return SimpleNamespace(all=lambda: items)

    app.dependency_overrides[get_current_user] = lambda: USER
    app.dependency_overrides[get_authenticated_db] = lambda: FakeDb()

    response = TestClient(app).get("/api/v1/content/library")
    assert response.status_code == 200
    body = response.json()["items"]
    assert body[0]["source_type"] == "youtube"
    assert body[0]["source_id"] == "dQw4w9WgXcQ"
    assert body[0]["video_id"] == "dQw4w9WgXcQ"
    assert body[0]["page_id"] is None

    assert body[1]["source_type"] == "webpage"
    assert body[1]["source_id"] == page_hash
    assert body[1]["video_id"] is None
    assert body[1]["page_id"] == page_hash


@pytest.mark.parametrize(
    "bad_url",
    [
        "ftp://example.com/file",
        "chrome://extensions",
        "https://user:pass@example.com/secret",
        "http://localhost:8000/admin",
        "https://app.localhost/login",
        "http://printer.local/status",
        "http://metadata.internal/latest",
        "http://127.0.0.1/secret",
        "http://10.0.0.5/internal",
        "http://192.168.1.10/router",
        "http://[::1]/loopback",
        "http://intranet/docs",
    ],
)
def test_canonical_webpage_url_rejects_private_or_invalid_urls(bad_url):
    with pytest.raises(ValueError):
        content_store.canonical_webpage_url(bad_url)


def test_canonical_webpage_url_strips_tracking_and_webpage_route_returns_422():
    cleaned = content_store.canonical_webpage_url("HTTPS://Example.COM/a//b?utm_source=x&fbclid=1&ref=top&page=2")
    assert cleaned == "https://example.com/a/b?page=2"

    app.dependency_overrides[get_current_user] = lambda: USER
    app.dependency_overrides[get_authenticated_db] = lambda: object()

    response = TestClient(app).post(
        "/api/v1/content/webpage",
        json={"url": "http://127.0.0.1/secret", "title": "Local", "extracted_text": "Some text"},
    )
    assert response.status_code == 422


# --- content_store.save_transcript chunked bulk insert --------------------------------------


@pytest.mark.asyncio
async def test_save_transcript_uses_chunked_bulk_insert_and_user_scoped_update():
    transcript_id = uuid4()
    content_id = uuid4()

    class RecordingSession:
        def __init__(self):
            self.statements: list[object] = []

        async def scalar(self, statement):
            self.statements.append(statement)
            return transcript_id

        async def execute(self, statement):
            self.statements.append(statement)

    session = RecordingSession()
    segments = [{"text": f"seg {i}", "start_seconds": float(i), "duration_seconds": 1.0} for i in range(1_200)]
    returned_id = await content_store.save_transcript(
        session,
        user_id=USER.id,
        content_id=content_id,
        language="en",
        provider="freetranscript",
        segments=segments,
    )
    assert returned_id == transcript_id

    deletes = [stmt for stmt in session.statements if isinstance(stmt, Delete)]
    inserts = [stmt for stmt in session.statements if isinstance(stmt, Insert) and stmt.table == TranscriptSegment.__table__]
    updates = [stmt for stmt in session.statements if isinstance(stmt, Update) and stmt.table == ContentItem.__table__]

    assert len(deletes) == 1
    assert len(inserts) == 3  # 500 + 500 + 200
    assert [len(stmt.compile(dialect=postgresql.dialect()).params) for stmt in inserts] == [
        500 * 6,
        500 * 6,
        200 * 6,
    ]
    assert len(updates) == 1
    update_sql = str(updates[0].compile(dialect=postgresql.dialect()))
    assert "content_items.id =" in update_sql
    assert "content_items.user_id =" in update_sql

    # Zero segments performs zero TranscriptSegment inserts.
    empty_session = RecordingSession()
    await content_store.save_transcript(
        empty_session,
        user_id=USER.id,
        content_id=content_id,
        language="en",
        provider="freetranscript",
        segments=[],
    )
    assert not [stmt for stmt in empty_session.statements if isinstance(stmt, Insert) and stmt.table == TranscriptSegment.__table__]


# --- services/transcripts.py cache normalization & default fallback -------------------------


@pytest.mark.asyncio
async def test_cache_normalizes_language_keys_and_reuses_matching_default_entry(monkeypatch):
    rows: dict[tuple[str, str], YoutubeTranscriptCache] = {
        ("vid12345678", ""): YoutubeTranscriptCache(
            video_id="vid12345678",
            language_key="",
            title="Default Video",
            language="en",
            segments=[{"text": "hello", "start_seconds": 0.0}],
            source_hash="hash-en",
            fetched_at=NOW,
        ),
        ("vid12345678", "en-us"): YoutubeTranscriptCache(
            video_id="vid12345678",
            language_key="en-us",
            title="US Video",
            language="en-US",
            segments=[{"text": "howdy", "start_seconds": 0.0}],
            source_hash="hash-en-us",
            fetched_at=NOW,
        ),
    }

    class CacheSession:
        async def scalars(self, statement):
            compiled = statement.compile(dialect=postgresql.dialect())
            params = compiled.params
            vid = params["video_id_1"]
            key_list = next(value for key, value in params.items() if key.startswith("language_key"))
            matched = [row for (row_vid, row_key), row in rows.items() if row_vid == vid and row_key in key_list]
            return SimpleNamespace(all=lambda: matched)

    @asynccontextmanager
    async def system_session(_user_id=None):
        yield CacheSession()

    monkeypatch.setattr(transcript_service, "get_system_session", system_session)
    monkeypatch.setattr(transcript_service, "datetime", SimpleNamespace(now=lambda _tz=None: NOW + timedelta(days=1)))

    # Case & separator normalization hit exact 'en-us' row.
    us_hit = await transcript_service.read_cached_transcript("vid12345678", "en_US")
    assert us_hit is not None and us_hit["source_hash"] == "hash-en-us"

    # Requesting 'EN' falls back to the fresh default ('') row because its detected language is 'en'.
    en_hit = await transcript_service.read_cached_transcript("vid12345678", "EN")
    assert en_hit is not None and en_hit["source_hash"] == "hash-en"

    # Requesting 'ar' does NOT falsely reuse the English default row.
    assert await transcript_service.read_cached_transcript("vid12345678", "ar") is None

    # Expired default row is ignored unless allow_stale=True.
    rows[("vid12345678", "")].fetched_at = NOW - timedelta(days=31)
    assert await transcript_service.read_cached_transcript("vid12345678", "en") is None
    stale_hit = await transcript_service.read_cached_transcript("vid12345678", "en", allow_stale=True)
    assert stale_hit is not None and stale_hit["source_hash"] == "hash-en"


@pytest.mark.asyncio
async def test_concurrent_requests_with_different_lang_casing_share_provider_call(monkeypatch):
    calls: list[tuple[str, str | None]] = []
    stored: list[str] = []

    async def nothing_cached(*_args, **_kwargs):
        return None

    async def store(video_id, language, _data):
        stored.append(transcript_service.normalize_language_code(language))

    async def provider(video_id, language=None):
        calls.append((video_id, language))
        await asyncio.sleep(0.01)
        return {"title": "t", "language": "en", "segments": [{"text": "x", "start_seconds": 0}]}

    monkeypatch.setattr(transcript_service, "read_cached_transcript", nothing_cached)
    monkeypatch.setattr(transcript_service, "_store_cached_transcript", store)
    monkeypatch.setattr(transcript_service, "_known_unavailable", nothing_cached)
    monkeypatch.setattr(transcript_service, "get_youtube_transcript", provider)

    res_a, res_b = await asyncio.gather(
        transcript_service.load_youtube_transcript("dQw4w9WgXcQ", "EN"),
        transcript_service.load_youtube_transcript("dQw4w9WgXcQ", "en"),
    )
    assert len(calls) == 1
    assert stored == ["en"]
    assert res_a["segments"] == res_b["segments"]


# --- routes/transcripts.py language switching & SSE error headers ---------------------------


def test_transcript_stream_error_includes_all_sse_headers(monkeypatch):
    async def fail_load(*_args, **_kwargs):
        raise transcript_service.TranscriptProviderError("TRANSCRIPT_UNAVAILABLE", "No captions.", False)

    async def nothing_stored(*_args, **_kwargs):
        return None, None

    monkeypatch.setattr(transcript_routes, "load_youtube_transcript", fail_load)
    monkeypatch.setattr(transcript_routes, "_check_user_transcript", nothing_stored)
    app.dependency_overrides[get_current_user] = lambda: USER
    response = TestClient(app).get("/api/v1/transcripts/youtube/dQw4w9WgXcQ/stream")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-cache"
    assert response.headers["x-accel-buffering"] == "no"
    assert "TRANSCRIPT_UNAVAILABLE" in response.text


def test_transcript_stream_serves_matching_lang_and_switches_lang_without_recharging(monkeypatch):
    content_id = uuid4()
    stored_state = {
        "language": "en",
        "segments": [TranscriptSegment(transcript_id=uuid4(), segment_index=0, user_id=USER.id, text="English line", start_seconds=0.0, duration_seconds=1.0)],
    }
    quota_checks: list[str] = []
    quota_consumes: list[str] = []
    provider_calls: list[str | None] = []

    class FakeQuotas:
        async def check(self, key):
            quota_checks.append(key)

        async def consume(self, key):
            quota_consumes.append(key)

    class FakeSession:
        async def execute(self, *_args, **_kwargs):
            return None

        async def scalar(self, statement):
            sql = str(statement)
            if "FROM content_items" in sql:
                return ContentItem(
                    id=content_id,
                    user_id=USER.id,
                    source_type="youtube",
                    source_id="dQw4w9WgXcQ",
                    source_url="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                    title="Demo Video",
                )
            return None

    @asynccontextmanager
    async def user_session(_user_id):
        yield FakeSession()

    @asynccontextmanager
    async def system_session(_user_id=None):
        yield FakeSession()

    async def fake_transcript_for_content(_db, _content_id, _user_id):
        return Transcript(id=uuid4(), content_id=content_id, user_id=USER.id, language=stored_state["language"], provider="freetranscript"), stored_state["segments"]

    async def fake_quotas_for(_db, _user_id):
        return FakeQuotas()

    async def fake_upsert(_db, _user_id, _video_id, **_kwargs):
        return content_id

    async def fake_save(_db, *, user_id, content_id, language, provider, segments):
        stored_state["language"] = language
        stored_state["segments"] = [
            TranscriptSegment(
                transcript_id=uuid4(),
                segment_index=i,
                user_id=user_id,
                text=str(seg["text"]),
                start_seconds=float(seg["start_seconds"]),
                duration_seconds=seg.get("duration_seconds"),
            )
            for i, seg in enumerate(segments)
        ]
        return uuid4()

    async def fake_load(video_id, lang=None):
        provider_calls.append(lang)
        return {
            "title": "Demo Video",
            "language": lang or "en",
            "segments": [{"text": "Arabic line", "start_seconds": 0.0, "duration_seconds": 1.0}],
        }

    monkeypatch.setattr(transcript_routes, "get_user_session", user_session)
    monkeypatch.setattr(transcript_routes, "get_system_session", system_session)
    monkeypatch.setattr(transcript_routes, "transcript_for_content", fake_transcript_for_content)
    monkeypatch.setattr(transcript_routes, "quotas_for", fake_quotas_for)
    monkeypatch.setattr(transcript_routes, "upsert_youtube_content", fake_upsert)
    monkeypatch.setattr(transcript_routes, "save_transcript", fake_save)
    monkeypatch.setattr(transcript_routes, "load_youtube_transcript", fake_load)
    app.dependency_overrides[get_current_user] = lambda: USER

    client = TestClient(app)

    for query in ("", "?lang=en", "?lang=EN"):
        res = client.get(f"/api/v1/transcripts/youtube/dQw4w9WgXcQ/stream{query}")
        assert res.status_code == 200
        assert "English line" in res.text

    assert provider_calls == []
    assert quota_checks == []
    assert quota_consumes == []

    # Switching to ?lang=ar fetches Arabic without spending another quota unit.
    switched = client.get("/api/v1/transcripts/youtube/dQw4w9WgXcQ/stream?lang=ar")
    assert switched.status_code == 200
    assert "Arabic line" in switched.text
    assert provider_calls == ["ar"]
    assert quota_checks == []
    assert quota_consumes == []
    assert stored_state["language"] == "ar"


@pytest.mark.parametrize("color", ["blue", "yellow", "green", "pink", "purple", "orange", "red"])
def test_highlight_create_accepts_all_seven_colors(color):
    assert HighlightCreate(selected_text="important line", color=color).color == color


def test_highlight_create_rejects_unknown_color():
    with pytest.raises(ValidationError):
        HighlightCreate(selected_text="important line", color="black")


@pytest.mark.parametrize(
    ("pref", "expected"),
    [
        (None, None),
        ("auto", None),
        ("AUTO", None),
        ("ar", "ar"),
        ("ar-EG", "ar"),
        ("ar-SA", "ar"),
        ("fr", "fr"),
        ("EN", "en"),
    ],
)
def test_caption_language_for_preference_maps_regional_arabic_and_auto(pref, expected):
    assert transcript_service.caption_language_for_preference(pref) == expected


def test_transcript_stream_uses_preference_language_and_falls_back_when_unavailable(monkeypatch):
    content_id = uuid4()
    requested_langs: list[str | None] = []
    saved_langs: list[str | None] = []

    class FakeQuotas:
        async def check(self, _key):
            return None

        async def consume(self, _key):
            return None

    class FakeSession:
        async def execute(self, *_args, **_kwargs):
            return None

        async def scalar(self, _statement):
            return None

        async def get(self, _model, _key):
            return SimpleNamespace(language="ar-EG")

    @asynccontextmanager
    async def user_session(_user_id):
        yield FakeSession()

    @asynccontextmanager
    async def system_session(_user_id=None):
        yield FakeSession()

    async def fake_quotas_for(_db, _user_id):
        return FakeQuotas()

    async def fake_upsert(_db, _user_id, _video_id, **_kwargs):
        return content_id

    async def fake_save(_db, *, user_id, content_id, language, provider, segments):
        saved_langs.append(language)
        return uuid4()

    async def fake_load(video_id, lang=None):
        requested_langs.append(lang)
        if lang == "ar":
            raise transcript_service.TranscriptProviderError("TRANSCRIPT_UNAVAILABLE", "No Arabic captions.", False)
        return {
            "title": "English Tutorial",
            "language": "en",
            "segments": [{"text": "Fallback English line", "start_seconds": 0.0, "duration_seconds": 1.0}],
        }

    monkeypatch.setattr(transcript_routes, "get_user_session", user_session)
    monkeypatch.setattr(transcript_routes, "get_system_session", system_session)
    monkeypatch.setattr(transcript_routes, "quotas_for", fake_quotas_for)
    monkeypatch.setattr(transcript_routes, "upsert_youtube_content", fake_upsert)
    monkeypatch.setattr(transcript_routes, "save_transcript", fake_save)
    monkeypatch.setattr(transcript_routes, "load_youtube_transcript", fake_load)
    app.dependency_overrides[get_current_user] = lambda: USER

    res = TestClient(app).get("/api/v1/transcripts/youtube/dQw4w9WgXcQ/stream")
    assert res.status_code == 200
    assert "Fallback English line" in res.text
    assert requested_langs == ["ar", None]
    assert saved_langs == ["en"]


@pytest.mark.asyncio
async def test_transcript_stream_emits_initial_stage_before_provider_and_surfaces_save_billing_error(monkeypatch):
    from app.services.billing.errors import QuotaExceededError

    class FakeQuotas:
        async def check(self, _key):
            return None

    class FakeSession:
        async def scalar(self, _statement):
            return None

        async def get(self, _model, _key):
            return None

    @asynccontextmanager
    async def user_session(_user_id):
        yield FakeSession()

    async def fake_quotas_for(_db, _user_id):
        return FakeQuotas()

    provider_started = asyncio.Event()
    release_provider = asyncio.Event()

    async def slow_load(_video_id, _lang=None):
        provider_started.set()
        await release_provider.wait()
        return {
            "title": "Demo Video",
            "language": "en",
            "segments": [{"text": "Line 1", "start_seconds": 0.0, "duration_seconds": 1.0}],
        }

    async def fail_save(*_args, **_kwargs):
        raise QuotaExceededError("transcripts", "YouTube transcripts", 5, "month", 5, "pro", "Pro")

    monkeypatch.setattr(transcript_routes, "get_user_session", user_session)
    monkeypatch.setattr(transcript_routes, "quotas_for", fake_quotas_for)
    monkeypatch.setattr(transcript_routes, "load_youtube_transcript", slow_load)
    monkeypatch.setattr(transcript_routes, "_save_for_user", fail_save)

    scope = {
        "type": "http",
        "method": "GET",
        "path": "/api/v1/transcripts/youtube/dQw4w9WgXcQ/stream",
        "headers": [],
        "query_string": b"",
    }
    response = await transcript_routes.get_youtube_transcript_stream(
        video_id="dQw4w9WgXcQ",
        lang=None,
        user=USER,
    )
    iterator = response.body_iterator
    first_chunk = await asyncio.wait_for(iterator.__anext__(), timeout=1.0)
    assert '"type": "stage"' in first_chunk
    assert not provider_started.is_set()

    next_task = asyncio.create_task(iterator.__anext__())
    await asyncio.wait_for(provider_started.wait(), timeout=1.0)
    release_provider.set()
    error_chunk = await asyncio.wait_for(next_task, timeout=1.0)
    assert '"code": "plan_limit_reached"' in error_chunk
