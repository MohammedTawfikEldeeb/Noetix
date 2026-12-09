"""Every plan against every limit, on the real database with the seeded production catalog.

For each (plan, quota): the last unit is granted, the next one is refused with a 402 payload,
and nothing is over-counted. Usage is placed just below the limit rather than spent one by one.
Expected numbers are written out here on purpose: they are what the pricing page promises, so
an accidental catalog edit fails this file.
"""

import asyncio
import json
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import text

from app.db.session import get_system_session
from app.routes import chat as chat_routes
from app.routes import summaries as summary_routes
from app.services.billing import metering
from app.services.billing.errors import PlanFeatureError, QuotaExceededError
from app.services.billing.quotas import period_start_for, quotas_for
from app.services.billing.registry import load_catalog
from app.services.billing.seed import load_catalog as load_seed
from app.services.llm.base import ChatStream
from tests.integration.conftest import scalar, set_plan

PROMISED = {
    #                        free            starter           pro               ultimate
    "basic_summaries":      {"free": (5, "week"), "starter": (300, "month"), "pro": (1000, "month"), "ultimate": (4000, "month")},
    "premium_credits":      {"free": (0, "month"), "starter": (0, "month"), "pro": (300, "month"), "ultimate": (1000, "month")},
    "chat_messages":        {"free": (5, "week"), "starter": (200, "month"), "pro": (500, "month"), "ultimate": (4000, "month")},
    "note_drafts":          {"free": (5, "week"), "starter": (200, "month"), "pro": (500, "month"), "ultimate": (4000, "month")},
    "slide_decks":          {"free": (1, "week"), "starter": (20, "month"), "pro": (100, "month"), "ultimate": (300, "month")},
    "transcripts":          {"free": (20, "month"), "starter": (500, "month"), "pro": (1500, "month"), "ultimate": (4000, "month")},
    "highlights":           {"free": (None, "total"), "starter": (None, "total"), "pro": (None, "total"), "ultimate": (None, "total")},
    "notes":                {"free": (None, "total"), "starter": (None, "total"), "pro": (None, "total"), "ultimate": (None, "total")},
    "exports":              {"free": (None, "month"), "starter": (None, "month"), "pro": (None, "month"), "ultimate": (None, "month")},
    "ocr_pages": {"free": (0, "month"), "starter": (300, "month"), "pro": (1500, "month"), "ultimate": (5000, "month")},
    "pdf_cloud_storage_mb": {"free": (0, "total"), "starter": (500, "total"), "pro": (5000, "total"), "ultimate": (20000, "total")},
}
PLANS = ["free", "starter", "pro", "ultimate"]
COUNTED = ["basic_summaries", "premium_credits", "chat_messages", "note_drafts", "slide_decks", "transcripts", "exports"]
FEATURES = {
    "free": {"web_pdf_reader": True, "export_markdown": True, "long_pdfs": False, "priority_support": False},
    "starter": {"web_pdf_reader": True, "export_markdown": True, "long_pdfs": True, "priority_support": False},
    "pro": {"web_pdf_reader": True, "export_markdown": True, "long_pdfs": True, "priority_support": True},
    "ultimate": {"web_pdf_reader": True, "export_markdown": True, "long_pdfs": True, "priority_support": True},
}


def _user(make_user, plan):
    return make_user(plan=None if plan == "free" else plan)


async def _quotas(user, session):
    return await quotas_for(session, user.id)


def _put_usage(admin_engine, user_id, key, start, used):
    with admin_engine.begin() as connection:
        connection.execute(text("""
            INSERT INTO feature_usage (user_id, key, period_start, used) VALUES (:u, :k, :s, :n)
            ON CONFLICT (user_id, key, period_start) DO UPDATE SET used = :n
        """), {"u": user_id, "k": key, "s": start, "n": used})


def test_the_seeded_catalog_matches_what_is_promised():
    plans = {plan["id"]: plan for plan in load_seed()["plans"]}
    for key, per_plan in PROMISED.items():
        for plan, (limit, period) in per_plan.items():
            assert (plans[plan]["limits"][key]["limit"], plans[plan]["limits"][key]["period"]) == (limit, period), (plan, key)
    assert {p: plans[p]["price_usd_monthly"] for p in PLANS} == {"free": 0, "starter": 5, "pro": 15, "ultimate": 26}


@pytest.mark.asyncio
@pytest.mark.parametrize("plan", PLANS)
@pytest.mark.parametrize("key", COUNTED)
async def test_counted_quota_grants_the_last_unit_then_refuses(make_user, admin_engine, plan, key):
    limit, period = PROMISED[key][plan]
    user = _user(make_user, plan)

    async def consume():
        async with get_system_session(user.id) as session:
            await (await _quotas(user, session)).consume(key)

    if limit is None:
        for _ in range(3):
            await consume()
        return
    if limit == 0:
        with pytest.raises(QuotaExceededError) as refused:
            await consume()
        assert refused.value.status_code == 402
        assert refused.value.extra["required_plan"] == "pro"  # the cheapest plan that has any
        return

    async with get_system_session(user.id) as session:
        quotas = await _quotas(user, session)
        start = period_start_for(period, quotas.now, quotas.billing_start)
    _put_usage(admin_engine, user.id, key, start, limit - 1)

    await consume()
    with pytest.raises(QuotaExceededError) as refused:
        await consume()

    body = refused.value.payload()["error"]
    assert (body["code"], body["limit"], body["used"], body["period"], body["plan_id"]) == ("plan_limit_reached", limit, limit, period, plan)
    assert body["resets_at"]
    next_plans = [p for p in PLANS[PLANS.index(plan) + 1:] if PROMISED[key][p][0] is None or PROMISED[key][p][0] > limit]
    assert body["required_plan"] == (next_plans[0] if next_plans else None)
    assert scalar(admin_engine, "select used from feature_usage where user_id=:u and key=:k and period_start=:s", u=user.id, k=key, s=start) == limit


@pytest.mark.asyncio
@pytest.mark.parametrize("plan", PLANS)
@pytest.mark.parametrize("key", ["chat_messages", "basic_summaries", "exports"])
async def test_twenty_simultaneous_requests_cannot_pass_the_limit(make_user, admin_engine, plan, key):
    limit, period = PROMISED[key][plan]
    if limit is None:
        pytest.skip("unlimited on this plan")
    user = _user(make_user, plan)
    async with get_system_session(user.id) as session:
        quotas = await _quotas(user, session)
        start = period_start_for(period, quotas.now, quotas.billing_start)
    _put_usage(admin_engine, user.id, key, start, limit - 3)

    async def consume():
        async with get_system_session(user.id) as session:
            await (await _quotas(user, session)).consume(key)

    results = await asyncio.gather(*[consume() for _ in range(20)], return_exceptions=True)
    assert sum(r is None for r in results) == 3, results
    assert sum(isinstance(r, QuotaExceededError) for r in results) == 17, results


@pytest.mark.asyncio
@pytest.mark.parametrize("plan", PLANS)
@pytest.mark.parametrize("key", ["notes", "highlights"])
async def test_saved_row_limits(make_user, admin_engine, client, plan, key):
    limit, _ = PROMISED[key][plan]
    user = _user(make_user, plan)
    page = user.post("/content/webpage", json={"url": "https://example.com/p", "title": "P", "extracted_text": "Readable text. " * 20}).json()
    rows = 60 if limit is None else limit - 1
    columns, values = ("body", "'n' || g") if key == "notes" else ("selected_text, color", "'h' || g, 'yellow'")
    with admin_engine.begin() as connection:
        connection.execute(text(f"INSERT INTO {key} (id, user_id, content_id, {columns}) SELECT gen_random_uuid(), :u, :c, {values} FROM generate_series(1, {rows}) g"),
                           {"u": user.id, "c": page["id"]})
    path = f"/content/{page['id']}/{key}"
    body = lambda n: {"body": f"note {n}"} if key == "notes" else {"selected_text": f"unique passage {n}"}

    first = user.post(path, json=body(1))
    assert first.status_code == 201, first.text
    second = user.post(path, json=body(2))
    if limit is None:
        assert second.status_code == 201, second.text
    else:
        assert second.status_code == 402, second.text
        assert second.json()["error"]["limit"] == limit


@pytest.mark.asyncio
@pytest.mark.parametrize("plan", PLANS)
async def test_cloud_pdf_storage_limit(make_user, plan):
    limit, _ = PROMISED["pdf_cloud_storage_mb"][plan]
    user = _user(make_user, plan)
    megabyte = 1024 * 1024
    async with get_system_session(user.id) as session:
        quotas = await _quotas(user, session)
        if limit:
            await quotas.check_pdf_storage_bytes(limit * megabyte)  # exactly the cap fits
        with pytest.raises(QuotaExceededError):
            await quotas.check_pdf_storage_bytes(limit * megabyte + 1)


@pytest.mark.asyncio
@pytest.mark.parametrize("plan", PLANS)
async def test_plan_features(make_user, plan):
    user = _user(make_user, plan)
    async with get_system_session(user.id) as session:
        quotas = await _quotas(user, session)
        assert quotas.features() == FEATURES[plan]
        for feature, included in FEATURES[plan].items():
            if included:
                quotas.require_feature(feature, feature)
            else:
                with pytest.raises(PlanFeatureError) as refused:
                    quotas.require_feature(feature, feature)
                assert refused.value.status_code == 403 and refused.value.extra["required_plan"]


@pytest.mark.parametrize("plan", PLANS)
def test_the_entitlements_endpoint_reports_each_plans_limits(make_user, plan):
    body = _user(make_user, plan).get("/billing/entitlements").json()
    assert body["plan"]["id"] == plan
    assert {row["key"]: (row["limit"], row["period"]) for row in body["quotas"]} == {k: v[plan] for k, v in PROMISED.items()}
    assert {row["key"]: row["included"] for row in body["features"]} == FEATURES[plan]


@pytest.mark.asyncio
@pytest.mark.parametrize("plan", PLANS)
async def test_models_each_plan_may_use(make_user, plan):
    """A model outside the plan is a 403 and spends nothing; every model inside it is accepted."""
    user = _user(make_user, plan)
    async with get_system_session(user.id) as session:
        catalog = await load_catalog(session)
    allowed = set(catalog.plan_models[plan])
    active = {m.id for m in catalog.models.values() if m.is_active}
    for model_id in sorted(active - allowed):
        with pytest.raises(Exception) as refused:
            await metering.authorize_ai_call(user.id, "chat", requested_model=model_id)
        assert getattr(refused.value, "code", None) == "model_not_in_plan", (model_id, refused.value)
    for model_id in sorted(active & allowed):
        llm = await metering.authorize_ai_call(user.id, "chat", requested_model=model_id)
        assert llm.model_id == model_id
        await llm.release()
    async with get_system_session(user.id) as session:
        quotas = await _quotas(user, session)
        assert await quotas.used("chat_messages") == 0 and await quotas.used("premium_credits") == 0


@pytest.mark.asyncio
@pytest.mark.parametrize("plan", ["pro", "ultimate"])
async def test_premium_models_spend_their_credit_price_and_run_out(make_user, admin_engine, plan):
    limit = PROMISED["premium_credits"][plan][0]
    user = _user(make_user, plan)
    async with get_system_session(user.id) as session:
        catalog = await load_catalog(session)
        quotas = await _quotas(user, session)
        start = quotas.billing_start
    premium = [m for m in catalog.models.values() if m.is_active and m.id in catalog.plan_models[plan] and m.tier in ("advanced", "deep")]
    assert premium, "the plan sells premium credits but has no premium model"
    for model in premium:
        _put_usage(admin_engine, user.id, "premium_credits", start, 0)
        price = catalog.credits_for(model)
        assert price >= 1
        llm = await metering.authorize_ai_call(user.id, "chat", requested_model=model.id)
        assert scalar(admin_engine, "select used from feature_usage where user_id=:u and key='premium_credits'", u=user.id) == price
        await llm.release()  # nothing was produced: every credit comes back
        assert scalar(admin_engine, "select used from feature_usage where user_id=:u and key='premium_credits'", u=user.id) == 0

        _put_usage(admin_engine, user.id, "premium_credits", start, limit - price + 1)  # one credit short
        with pytest.raises(QuotaExceededError) as refused:
            await metering.authorize_ai_call(user.id, "chat", requested_model=model.id)
        assert refused.value.extra["limit"] == limit


@pytest.mark.asyncio
@pytest.mark.parametrize("plan", PLANS)
async def test_daily_fair_use_ceiling_stops_basic_ai_and_gives_the_unit_back(make_user, admin_engine, plan):
    user = _user(make_user, plan)
    day = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    _put_usage(admin_engine, user.id, "ai_actions", day, 150)
    with pytest.raises(QuotaExceededError) as refused:
        await metering.authorize_ai_call(user.id, "chat")
    assert (refused.value.extra["limit_key"], refused.value.extra["required_plan"]) == ("ai_actions", None)
    async with get_system_session(user.id) as session:
        assert await (await _quotas(user, session)).used("chat_messages") == 0


@pytest.mark.asyncio
async def test_weekly_free_allowance_returns_after_seven_days(make_user, admin_engine):
    user = make_user()
    async with get_system_session(user.id) as session:
        quotas = await _quotas(user, session)
        month_start = quotas.billing_start
    now = month_start + timedelta(days=2)
    week1 = period_start_for("week", now, month_start)
    _put_usage(admin_engine, user.id, "chat_messages", week1, 5)
    async with get_system_session(user.id) as session:
        with pytest.raises(QuotaExceededError):
            await (await quotas_for(session, user.id, now)).consume("chat_messages")
    async with get_system_session(user.id) as session:
        await (await quotas_for(session, user.id, month_start + timedelta(days=7, minutes=1))).consume("chat_messages")


def test_an_expired_subscription_falls_back_to_free_limits(make_user, admin_engine):
    user = make_user(plan="pro")
    assert user.get("/billing/me").json()["plan"]["id"] == "pro"
    with admin_engine.begin() as connection:
        connection.execute(text("UPDATE subscriptions SET current_period_start = now() - interval '40 days', current_period_end = now() - interval '1 minute' WHERE user_id = :u"), {"u": user.id})
    body = user.get("/billing/entitlements").json()
    assert body["plan"]["id"] == "free"
    assert next(r for r in body["quotas"] if r["key"] == "chat_messages")["limit"] == 5


# ---- every AI route over HTTP spends the right counter and refuses at the free limit ----

class _Provider:
    def stream_chat(self, messages, **_kwargs):
        async def produce(_stream):
            yield "## Overview\n\nAn answer."

        return ChatStream(produce)


@pytest.fixture
def fake_model(monkeypatch):
    async def authorize(*args, **kwargs):
        llm = await metering.authorize_ai_call(*args, **kwargs)
        llm.provider_factory = _Provider
        return llm

    for module in (chat_routes, summary_routes):
        monkeypatch.setattr(module, "authorize_ai_call", authorize)


@pytest.mark.parametrize("route", ["chat", "webpage_summary", "video_summary"])
def test_each_ai_route_allows_five_free_uses_then_returns_402(make_user, admin_engine, fake_model, route):
    user = make_user()
    pages = []
    for n in range(6):
        pages.append(user.post("/content/webpage", json={"url": f"https://example.com/{n}", "title": f"P{n}", "extracted_text": f"Page number {n} explains pricing in detail. " * 40}).json()["id"])
    if route == "video_summary":
        videos = []
        with admin_engine.begin() as connection:
            for n in range(6):
                video = f"vid{n:08d}"
                content = connection.execute(text("""INSERT INTO content_items (id, user_id, source_type, source_id, source_url, title, processing_status)
                    VALUES (gen_random_uuid(), :u, 'youtube', :v, :url, 'V', 'ready') RETURNING id"""),
                    {"u": user.id, "v": video, "url": f"https://www.youtube.com/watch?v={video}"}).scalar()
                transcript = connection.execute(text("""INSERT INTO transcripts (id, user_id, content_id, language, provider)
                    VALUES (gen_random_uuid(), :u, :c, 'en', 'test') RETURNING id"""), {"u": user.id, "c": content}).scalar()
                connection.execute(text("""INSERT INTO transcript_segments (transcript_id, segment_index, user_id, text, start_seconds)
                    VALUES (:t, 0, :u, 'The speaker explains pricing.', 0)"""), {"t": transcript, "u": user.id})
                videos.append(video)

    def call(n):
        if route == "chat":
            return user.post(f"/chat/{pages[n]}/messages", json={"body": "What is this?"})
        if route == "webpage_summary":
            return user.post("/summaries/webpage/stream", json={"content_id": pages[n]})
        return user.post("/summaries/stream", json={"source_url": f"https://www.youtube.com/watch?v={videos[n]}"})

    for n in range(5):
        response = call(n)
        assert response.status_code == 200, response.text
        events = [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]
        assert events[-1]["type"] == "done", events

    refused = call(5)
    assert refused.status_code == 402, refused.text
    key = "chat_messages" if route == "chat" else "basic_summaries"
    assert (refused.json()["error"]["code"], refused.json()["error"]["limit_key"], refused.json()["error"]["limit"]) == ("plan_limit_reached", key, 5)
    assert scalar(admin_engine, "select used from feature_usage where user_id=:u and key=:k", u=user.id, k=key) == 5

    set_plan(admin_engine, user.id, "starter")  # upgrading unblocks the very next request
    assert call(5).status_code == 200
