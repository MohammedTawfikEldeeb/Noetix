"""Plan limits end to end: the quota ledger in PostgreSQL and the 402 the extension turns into
the upgrade dialog.

Exports and notes are unlimited on every plan now, but they are the metered actions a test can
take with no outside call, so Free's caps for them are pinned here (20 exports a month, 50
notes) on top of the seeded catalog. What each plan really promises is test_quota_matrix."""

from dataclasses import replace

import pytest
from sqlalchemy import text

from app.services.billing.registry import Quota, catalog_cache
from tests.integration.conftest import scalar, set_plan


@pytest.fixture(autouse=True)
def free_caps_pinned(monkeypatch):
    real_get = catalog_cache.get

    async def pinned(session):
        catalog = await real_get(session)
        free = catalog.plans["free"]
        limits = {**free.limits, "exports": Quota("exports", 20, "month"), "notes": Quota("notes", 50, "total")}
        return replace(catalog, plans={**catalog.plans, "free": replace(free, limits=limits)})

    monkeypatch.setattr(catalog_cache, "get", pinned)

PAGE = {"url": "https://example.com/a", "title": "A page", "extracted_text": "Some readable text on the page."}


def _page_id(user) -> str:
    response = user.post("/content/webpage", json=PAGE)
    assert response.status_code == 200, response.text
    return response.json()["id"]


def test_free_exports_stop_at_twenty_a_month_with_an_upgrade_offer(make_user):
    user = make_user()
    for _ in range(20):
        assert user.post("/exports/obsidian").status_code == 204

    refused = user.post("/exports/obsidian")

    assert refused.status_code == 402, refused.text
    error = refused.json()["error"]
    assert error["code"] == "plan_limit_reached"
    assert (error["limit"], error["used"], error["period"]) == (20, 20, "month")
    assert error["plan_id"] == "free"
    assert error["required_plan"] and error["required_plan"] != "free"
    assert error["message"].startswith("You have used your 20 ")


def test_a_refused_export_records_nothing(make_user, admin_engine):
    user = make_user()
    for _ in range(21):
        user.post("/exports/obsidian")
    assert scalar(admin_engine, "select count(*) from exports where user_id = :id", id=user.id) == 20


def test_entitlements_report_what_the_ledger_holds(make_user):
    """What the account page and the extension's usage meter read."""
    user = make_user()
    for _ in range(3):
        user.post("/exports/obsidian")
    body = user.get("/billing/entitlements").json()
    exports = next(row for row in body["quotas"] if row["key"] == "exports")
    assert body["plan"]["id"] == "free"
    assert (exports["used"], exports["limit"], exports["remaining"]) == (3, 20, 17)
    assert exports["required_plan"] is None


def test_entitlements_name_the_upgrade_once_an_allowance_is_used_up(make_user):
    user = make_user()
    for _ in range(20):
        user.post("/exports/obsidian")
    exports = next(row for row in user.get("/billing/entitlements").json()["quotas"] if row["key"] == "exports")
    assert exports["remaining"] == 0
    assert exports["required_plan"]["id"] != "free"


def test_a_paid_plan_lifts_the_free_limit(make_user, admin_engine):
    user = make_user()
    for _ in range(20):
        user.post("/exports/obsidian")
    assert user.post("/exports/obsidian").status_code == 402
    set_plan(admin_engine, user.id, "pro")
    assert user.post("/exports/obsidian").status_code == 204
    me = user.get("/billing/me")
    assert me.status_code == 200 and "pro" in me.text


def test_note_rows_are_capped_at_fifty_and_deleting_one_frees_a_slot(make_user, admin_engine):
    user = make_user()
    content_id = _page_id(user)
    with admin_engine.begin() as connection:
        connection.execute(text("""
            INSERT INTO notes (id, user_id, content_id, body)
            SELECT gen_random_uuid(), :user_id, :content_id, 'note ' || n FROM generate_series(1, 50) AS n
        """), {"user_id": user.id, "content_id": content_id})

    refused = user.post(f"/content/{content_id}/notes", json={"body": "one more"})
    assert refused.status_code == 402, refused.text
    assert refused.json()["error"]["limit"] == 50

    note_id = scalar(admin_engine, "select id from notes where user_id = :id limit 1", id=user.id)
    assert user.delete(f"/content/notes/{note_id}").status_code == 204
    assert user.post(f"/content/{content_id}/notes", json={"body": "one more"}).status_code == 201


def test_one_users_usage_never_counts_against_another(make_user):
    heavy, light = make_user(), make_user()
    for _ in range(20):
        heavy.post("/exports/obsidian")
    assert heavy.post("/exports/obsidian").status_code == 402
    assert light.post("/exports/obsidian").status_code == 204
