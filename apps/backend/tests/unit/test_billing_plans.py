from decimal import Decimal
from contextlib import asynccontextmanager
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services.billing.errors import PlanFeatureError, QuotaExceededError
from app.services.billing.presentation import build_plan_cards, quota_text
from app.services.billing.quotas import Quotas
from app.services.billing.registry import Quota
from tests.billing_factories import catalog as make_catalog, model, plan, pricing

NOW = datetime(2026, 3, 10, tzinfo=timezone.utc)
PERIOD_START = datetime(2026, 3, 1, tzinfo=timezone.utc)
PERIOD_END = datetime(2026, 4, 1, tzinfo=timezone.utc)

CATALOG = make_catalog(
    models={
        "cheap": model("cheap", order=1, price=pricing(10, 2)),
        "mid": model("mid", tier="advanced", provider="google", order=2, price=pricing(592, 118)),
        "big": model("big", tier="deep", provider="anthropic", order=3, price=pricing(2367, 473)),
    },
    plans={
        "free": plan("free", 0, "cheap", price_usd=0, highlights=25, basic_summaries=(3, "day"),
                     premium_credits=0, exports=0,
                     features={"export_markdown": True, "priority_support": False}),
        "pro": plan("pro", 1, "mid", price_usd=15, badge="Most popular", highlights=2000,
                    basic_summaries=800, premium_credits=300, exports=300,
                    features={"export_markdown": True, "priority_support": True}),
        "ultimate": plan("ultimate", 2, "mid", price_usd=26, highlights=None,
                         basic_summaries=None, premium_credits=1000, exports=None,
                         features={"export_markdown": True, "priority_support": True}),
    },
    plan_models={"free": {"cheap"}, "pro": {"cheap", "mid", "big"}, "ultimate": {"cheap", "mid", "big"}},
)


def quotas_for_plan(plan_id: str, catalog=CATALOG) -> Quotas:
    """A Quotas with no session: enough for the checks that are pure catalog logic."""
    return Quotas(None, None, catalog, plan_id, NOW, PERIOD_START, PERIOD_END)


def test_a_stored_row_cap_blocks_the_next_item_and_names_the_plan_with_room():
    with pytest.raises(QuotaExceededError) as error:
        quotas_for_plan("free")._refuse("highlights", Quota("highlights", 25, "total"), 25)
    body = error.value.payload()["error"]
    assert error.value.status_code == 402
    assert body["code"] == "plan_limit_reached"
    assert body["limit"] == 25 and body["limit_key"] == "highlights"
    assert body["required_plan"] == "pro" and "25" in body["message"]


@pytest.mark.asyncio
async def test_row_counted_cap_allows_up_to_the_limit_then_refuses():
    await quotas_for_plan("free").check_rows("highlights", 24)
    with pytest.raises(QuotaExceededError):
        await quotas_for_plan("free").check_rows("highlights", 25)


@pytest.mark.asyncio
async def test_an_unlimited_cap_never_refuses_and_the_top_plan_has_nowhere_to_upgrade():
    await quotas_for_plan("ultimate").check_rows("highlights", 10_000_000)
    capped = make_catalog(
        models=CATALOG.models,
        plans={**CATALOG.plans, "ultimate": plan("ultimate", 2, "mid", highlights=5)},
        plan_models={k: set(v) for k, v in CATALOG.plan_models.items()},
    )
    with pytest.raises(QuotaExceededError) as error:
        await quotas_for_plan("ultimate", capped).check_rows("highlights", 5)
    assert error.value.extra["required_plan"] is None


@pytest.mark.asyncio
async def test_an_upgrade_is_only_offered_to_a_plan_that_actually_has_room():
    capped = make_catalog(
        models=CATALOG.models,
        plans={**CATALOG.plans, "pro": plan("pro", 1, "mid", highlights=30)},
        plan_models={k: set(v) for k, v in CATALOG.plan_models.items()},
    )
    with pytest.raises(QuotaExceededError) as error:
        # pro's 30 is already exceeded, so only ultimate is worth offering.
        await quotas_for_plan("free", capped).check_rows("highlights", 40)
    assert error.value.extra["required_plan"] == "ultimate"


def test_a_tier_the_plan_does_not_include_reads_as_not_included():
    with pytest.raises(QuotaExceededError) as error:
        quotas_for_plan("free")._refuse("premium_credits", Quota("premium_credits", 0, "month"), 0)
    assert "not included in your plan" in error.value.message
    assert error.value.extra["required_plan"] == "pro"


def test_a_feature_the_plan_does_not_include_reads_as_not_included():
    with pytest.raises(QuotaExceededError) as error:
        quotas_for_plan("free")._refuse("exports", Quota("exports", 0, "month"), 0)
    assert "not included in your plan" in error.value.message
    assert error.value.extra["required_plan"] == "pro"


def test_the_refusal_message_names_the_period_the_cap_applies_to():
    free = quotas_for_plan("free")
    with pytest.raises(QuotaExceededError) as daily:
        free._refuse("basic_summaries", free.quota("basic_summaries"), 3)
    with pytest.raises(QuotaExceededError) as weekly:
        free._refuse("chat_messages", Quota("chat_messages", 5, "week"), 5)
    assert "3 summaries a day" in daily.value.message
    assert "every 7 days" in weekly.value.message


def test_a_weighted_use_that_does_not_fit_says_what_it_needs_and_what_is_left():
    pro = quotas_for_plan("pro")
    with pytest.raises(QuotaExceededError) as short:
        pro._refuse("premium_credits", pro.quota("premium_credits"), 290, amount=20)
    assert short.value.message.startswith("This needs 20 premium credits and you have 10 left.")
    assert short.value.extra["amount"] == 20


def test_premium_credits_fail_closed_until_the_catalog_is_seeded():
    """A database still holding the old limits must not read as unlimited premium use."""
    stale = plan("pro", 1, "mid", basic_summaries=800)
    assert stale.quota("premium_credits").included is False
    assert stale.quota("chat_messages").unlimited is True


def test_features_are_on_off_and_name_the_cheapest_plan_that_has_them():
    gated = make_catalog(
        models=CATALOG.models,
        plans={
            "free": plan("free", 0, "cheap", features={"priority_support": False}),
            "pro": plan("pro", 1, "mid", features={"priority_support": True}),
            "ultimate": plan("ultimate", 2, "mid", features={"priority_support": True}),
        },
        plan_models={k: set(v) for k, v in CATALOG.plan_models.items()},
    )
    quotas_for_plan("pro", gated).require_feature("priority_support", "Priority support")
    with pytest.raises(PlanFeatureError) as error:
        quotas_for_plan("free", gated).require_feature("priority_support", "Priority support")
    body = error.value.payload()["error"]
    assert (body["code"], body["feature"], body["required_plan"]) == ("feature_not_in_plan", "priority_support", "pro")
    # A feature a plan never declared is off, not on.
    with pytest.raises(PlanFeatureError):
        quotas_for_plan("free", gated).require_feature("something_unknown", "That")


def test_quota_text_is_the_wording_a_plan_card_shows():
    assert quota_text(Quota("k", None, "month")) == "Unlimited"
    assert quota_text(Quota("k", 0, "month")) == "Not included"
    assert quota_text(Quota("k", 3, "day")) == "3 / day"
    assert quota_text(Quota("k", 1, "week")) == "1 per 7 days"
    assert quota_text(Quota("k", 1200, "month")) == "1,200 / month"
    assert quota_text(Quota("k", 30, "total")) == "30"


def test_cards_are_ordered_and_carry_price_badge_and_every_quota():
    cards = build_plan_cards(CATALOG)
    assert [c["id"] for c in cards] == ["free", "pro", "ultimate"]
    pro = cards[1]
    assert pro["price_usd_monthly"] == 15.0 and pro["badge"] == "Most popular"
    rows = {row["key"]: row for row in pro["quotas"]}
    assert rows["basic_summaries"]["text"] == "800 / month"
    assert rows["highlights"]["text"] == "2,000"
    assert rows["premium_credits"]["limit"] == 300 and rows["premium_credits"]["period"] == "month"
    assert rows["exports"]["limit"] == 300 and rows["exports"]["period"] == "month"
    free_rows = {row["key"]: row for row in cards[0]["quotas"]}
    assert free_rows["basic_summaries"]["text"] == "3 / day"
    assert free_rows["exports"]["text"] == "Not included"
    assert free_rows["premium_credits"]["included"] is False and cards[0]["credit_costs"] == []
    assert {row["key"] for row in cards[2]["quotas"] if row["unlimited"]} >= {"basic_summaries", "highlights"}


def test_an_allowance_names_the_models_it_buys_rather_than_calling_them_premium():
    free, pro, _ = build_plan_cards(CATALOG)
    rows = {row["key"]: row for row in pro["quotas"]}
    assert rows["basic_summaries"]["models"] == ["Cheap"]
    assert rows["premium_credits"]["models"] == ["Big", "Mid"]
    # With the credits one use of each costs, so a card never implies they cost the same.
    assert rows["premium_credits"]["models_text"] == "Credits per use: Big = 20 · Mid = 5"
    assert pro["credit_costs"] == [
        {"model": "Big", "tier": "deep", "credits": 20},
        {"model": "Mid", "tier": "advanced", "credits": 5},
    ]
    # Free names its standard models and reaches no advanced/deep model.
    free_rows = {row["key"]: row for row in free["quotas"]}
    assert free_rows["basic_summaries"]["models"] == ["Cheap"]
    assert free_rows["premium_credits"]["models"] == []


def test_cards_report_which_features_each_plan_includes():
    free, pro, _ = build_plan_cards(CATALOG)
    assert {f["key"]: f["included"] for f in free["features"]}["priority_support"] is False
    assert {f["key"]: f["included"] for f in pro["features"]}["priority_support"] is True
    assert {f["label"] for f in pro["features"]} >= {
        "Web Library & PDF Reader",
        "Long PDFs (up to 2,000 pages) & deep Q&A",
        "Markdown & TXT export",
        "Priority support",
    }


def test_cards_group_the_models_a_plan_reaches_by_tier():
    free, pro, _ = build_plan_cards(CATALOG)
    tiers = {t["tier"]: t for t in pro["models"]["tiers"]}
    assert tiers["basic"]["count"] == 1 and tiers["advanced"]["names"] == ["Mid"] and tiers["deep"]["count"] == 1
    assert pro["models"]["total"] == 3
    assert pro["models"]["providers"] == ["Anthropic", "Google", "Qwen"]
    assert pro["default_model"] == {"id": "mid", "display_name": "Mid"}
    assert {t["tier"]: t["count"] for t in free["models"]["tiers"]} == {"basic": 1, "advanced": 0, "deep": 0}


def test_inactive_plans_are_not_offered():
    retired = make_catalog(
        models=CATALOG.models,
        plans={**CATALOG.plans, "max": plan("max", 3, "mid", price_usd=15, active=False)},
        plan_models={k: set(v) for k, v in CATALOG.plan_models.items()},
    )
    assert [c["id"] for c in build_plan_cards(retired)] == ["free", "pro", "ultimate"]


def test_plans_endpoint_is_public_and_returns_the_cards(monkeypatch):
    @asynccontextmanager
    async def system_session(acting_for=None):
        yield object()

    async def cached(_session):
        return CATALOG

    monkeypatch.setattr("app.routes.billing.get_system_session", system_session)
    async def rate():
        return Decimal("60")

    monkeypatch.setattr("app.routes.billing.catalog_cache.get", cached)
    monkeypatch.setattr("app.routes.billing.egp_per_usd", rate)
    response = TestClient(app).get("/api/v1/plans")
    assert response.status_code == 200
    plans = response.json()["plans"]
    assert [p["id"] for p in plans] == ["free", "pro", "ultimate"]
    assert plans[1]["price_usd_monthly"] == 15.0
    assert plans[1]["price_egp_monthly"] == 909.0
    assert all("text" in row for row in plans[0]["quotas"])


def test_an_unseeded_catalog_is_reported_so_production_refuses_to_start():
    from app.services.billing.registry import catalog_problems

    assert catalog_problems(make_catalog()) == ["plan 'free' is missing", "no active priced AI model"]
    unseeded = make_catalog(models={"m": model("m", active=False)}, plans={"free": plan("free")})
    assert catalog_problems(unseeded) == ["active plans with no limits: free", "no active priced AI model"]
    seeded = make_catalog(models={"m": model("m")}, plans={"free": plan("free", chat_messages=20)})
    assert catalog_problems(seeded) == []
