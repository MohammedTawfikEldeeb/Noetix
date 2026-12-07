"""A user's library over HTTP against the real database: saving pages, notes and highlights,
never seeing or touching another user's, and deletion taking dependent rows with it."""

import pytest

from tests.integration.conftest import scalar

PAGE = {
    "url": "https://example.com/articles/pricing?utm_source=newsletter",
    "title": "How SaaS pricing works",
    "extracted_text": "Pricing tiers.\n\nThe Pro plan costs nine dollars a month.\n\nAnnual billing saves twenty percent.",
}


def _save_page(user, **overrides) -> dict:
    response = user.post("/content/webpage", json={**PAGE, **overrides})
    assert response.status_code == 200, response.text
    return response.json()


def test_a_saved_webpage_appears_in_the_library_and_can_be_reopened(make_user):
    user = make_user()
    page = _save_page(user)

    library = user.get("/content/library")
    assert library.status_code == 200, library.text
    assert [item["id"] for item in library.json()["items"]] == [page["id"]]

    reopened = user.get(f"/content/webpage/{page['page_id']}")
    assert reopened.status_code == 200
    assert reopened.json()["title"] == PAGE["title"]


def test_saving_the_same_page_twice_updates_one_item(make_user, admin_engine):
    user = make_user()
    first = _save_page(user)
    second = _save_page(user, title="Updated title", url="https://example.com/articles/pricing")
    assert second["id"] == first["id"]
    assert scalar(admin_engine, "select count(*) from content_items where user_id = :id", id=user.id) == 1


def test_another_user_cannot_see_open_or_delete_my_page(make_user, admin_engine):
    owner, stranger = make_user(), make_user()
    page = _save_page(owner)

    assert stranger.get("/content/library").json()["items"] == []
    assert stranger.get(f"/content/webpage/{page['page_id']}").status_code == 404
    assert stranger.delete(f"/content/{page['id']}").status_code == 404
    assert stranger.post(f"/content/{page['id']}/notes", json={"body": "sneaky"}).status_code == 404
    assert stranger.post(f"/content/{page['id']}/highlights", json={"selected_text": "Pricing tiers."}).status_code == 404
    assert scalar(admin_engine, "select count(*) from content_items where id = :id", id=page["id"]) == 1


def test_notes_can_be_created_edited_and_deleted_only_by_their_owner(make_user):
    owner, stranger = make_user(), make_user()
    page = _save_page(owner)

    created = owner.post(f"/content/{page['id']}/notes", json={"body": "Pro is **$9**.", "source_text": "nine dollars"})
    assert created.status_code == 201, created.text
    note_id = created.json()["id"]

    assert stranger.patch(f"/content/notes/{note_id}", json={"body": "hijacked"}).status_code == 404
    assert stranger.delete(f"/content/notes/{note_id}").status_code == 404

    edited = owner.patch(f"/content/notes/{note_id}", json={"body": "Pro is $9 a month."})
    assert edited.status_code == 200, edited.text
    assert owner.get(f"/content/webpage/{page['page_id']}").json()["notes"][0]["body"] == "Pro is $9 a month."

    assert owner.delete(f"/content/notes/{note_id}").status_code == 204
    assert owner.get(f"/content/webpage/{page['page_id']}").json()["notes"] == []


def test_highlights_are_saved_on_pages_and_on_videos_with_a_time_range(make_user, admin_engine):
    user = make_user()
    page = _save_page(user)
    created = user.post(f"/content/{page['id']}/highlights", json={"selected_text": "Annual billing saves twenty percent.", "color": "green"})
    assert created.status_code == 201, created.text
    assert user.get(f"/content/webpage/{page['page_id']}").json()["highlights"][0]["color"] == "green"
    assert user.delete(f"/content/highlights/{created.json()['id']}").status_code == 204

    with admin_engine.begin() as connection:
        from sqlalchemy import text

        video_id = connection.execute(text("""
            INSERT INTO content_items (id, user_id, source_type, source_id, source_url, title, processing_status)
            VALUES (gen_random_uuid(), :user_id, 'youtube', 'dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'Video', 'ready')
            RETURNING id
        """), {"user_id": user.id}).scalar()
    assert user.post(f"/content/{video_id}/highlights", json={"selected_text": "x"}).status_code == 400

    def highlight(text: str, start: str) -> None:
        anchor = {"exact": text, "prefix": "", "suffix": "", "start_seconds": start, "end_seconds": "130"}
        saved = user.post(f"/content/{video_id}/highlights", json={"selected_text": text, "anchor_data": anchor})
        assert saved.status_code == 201, saved.text

    highlight("later", "120")
    highlight("earlier", "9")
    assert [row["selected_text"] for row in user.get("/content/youtube/dQw4w9WgXcQ").json()["highlights"]] == ["earlier", "later"]


def test_deleting_an_item_removes_its_notes_and_highlights(make_user, admin_engine):
    user = make_user()
    page = _save_page(user)
    user.post(f"/content/{page['id']}/notes", json={"body": "note"})
    user.post(f"/content/{page['id']}/highlights", json={"selected_text": "Pricing tiers."})

    assert user.delete(f"/content/{page['id']}").status_code == 204
    assert user.get("/content/library").json()["items"] == []
    for table in ("notes", "highlights", "content_items"):
        assert scalar(admin_engine, f"select count(*) from {table} where user_id = :id", id=user.id) == 0, table


def test_deleting_the_account_deletes_everything_it_owns(make_user, admin_engine):
    user = make_user()
    page = _save_page(user)
    user.post(f"/content/{page['id']}/notes", json={"body": "note"})
    user.post(f"/content/{page['id']}/highlights", json={"selected_text": "Pricing tiers."})
    user.put("/auth/preferences", json={"language": "ar"})
    assert user.post("/exports/obsidian", json={"content_id": page["id"], "scope": "notes"}).status_code == 204

    from sqlalchemy import text

    with admin_engine.begin() as connection:
        connection.execute(text("DELETE FROM auth.users WHERE id = :id"), {"id": user.id})
        tables = [row[0] for row in connection.execute(text(
            "select table_name from information_schema.columns where table_schema = 'public' and column_name = 'user_id'"
        ))]
        leftovers = {table: connection.execute(text(f'select count(*) from public."{table}" where user_id = :id'), {"id": user.id}).scalar() for table in tables}
    assert {table: count for table, count in leftovers.items() if count} == {}
    assert scalar(admin_engine, "select count(*) from profiles where id = :id", id=user.id) == 0


@pytest.mark.parametrize("payload", [
    {**PAGE, "extracted_text": "   "},
    {**PAGE, "url": "ftp://example.com/file"},
    {**PAGE, "title": ""},
])
def test_invalid_pages_are_refused_without_storing_anything(make_user, admin_engine, payload):
    user = make_user()
    assert user.post("/content/webpage", json=payload).status_code == 422
    assert scalar(admin_engine, "select count(*) from content_items where user_id = :id", id=user.id) == 0
