from contextlib import asynccontextmanager
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services.billing.errors import PlanLimitError
from app.services.billing.limits import check_limit
from app.services.billing.presentation import build_plan_cards, round_down_nice
from app.services.billing.pricing import CREDIT_SCALE, CreditRates, ModelPricing
from app.services.billing.registry import Catalog, ModelSpec, PlanSpec

RATES = CreditRates(egp_per_credit=Decimal("0.05"), safety_factor=Decimal("1.2"))


def model(model_id, in_price, out_price, premium=False, provider="openai", order=0):
    pricing = ModelPricing(Decimal(str(in_price)), Decimal(str(out_price)), credit_multiplier=Decimal("1.25") if premium else Decimal(1))
    return ModelSpec(model_id, model_id.title(), provider, model_id, None, None, None, pricing, (), True, premium, order)


def plan(plan_id, order, credits, default, cap=None, usd=None, highlights=None, badge=None, notes=None, features=None):
    return PlanSpec(plan_id, plan_id.title(), "desc", credits * CREDIT_SCALE, None if cap is None else cap * CREDIT_SCALE, 0, None,
                    default, order, True, Decimal(str(usd)) if usd is not None else None,
                    {"highlights": highlights, "notes": notes}, badge, features or {})


CATALOG = Catalog(
    models={
        "cheap": model("cheap", 2, 10, order=1),
        "mid": model("mid", 15, 120, provider="google", order=2),
        "big": model("big", 118, 592, premium=True, provider="anthropic", order=3),
    },
    plans={
        "free": plan("free", 0, 100, "cheap", usd=0, highlights=25),
        "pro": plan("pro", 1, 3300, "mid", cap=2000, usd=7, highlights=2000, badge="Most popular"),
        "max": plan("max", 2, 8500, "mid", cap=5000, usd=15, highlights=None),
    },
    plan_models={"free": frozenset({"cheap"}), "pro": frozenset({"cheap", "mid", "big"}), "max": frozenset({"cheap", "mid", "big"})},
    rates=RATES,
)


def test_notes_have_their_own_cap_separate_from_highlights():
    capped = Catalog(CATALOG.models, {**CATALOG.plans, "free": plan("free", 0, 100, "cheap", highlights=25, notes=3)}, CATALOG.plan_models, RATES)
    check_limit(capped, "free", "highlights", 3)
    with pytest.raises(PlanLimitError) as error:
        check_limit(capped, "free", "notes", 3)
    assert error.value.extra["limit_key"] == "notes" and "notes" in error.value.message


def test_features_are_on_off_and_name_the_cheapest_plan_that_has_them():
    from app.services.billing.errors import PlanFeatureError
    from app.services.billing.limits import check_feature

    gated = Catalog(
        CATALOG.models,
        {
            "free": plan("free", 0, 100, "cheap", features={"export_notion": False}),
            "pro": plan("pro", 1, 3300, "mid", features={"export_notion": True}),
            "max": plan("max", 2, 8500, "mid", features={"export_notion": True}),
        },
        CATALOG.plan_models,
        RATES,
    )
    check_feature(gated, "pro", "export_notion", "Notion export")
    with pytest.raises(PlanFeatureError) as error:
        check_feature(gated, "free", "export_notion", "Notion export")
    assert error.value.status_code == 403
    body = error.value.payload()["error"]
    assert (body["code"], body["feature"], body["required_plan"]) == ("feature_not_in_plan", "export_notion", "pro")
    # A feature a plan never declared is off, not on.
    with pytest.raises(PlanFeatureError):
        check_feature(gated, "free", "something_unknown", "That")


def test_cards_report_which_features_each_plan_includes():
    cards = build_plan_cards(Catalog(
        CATALOG.models,
        {"free": plan("free", 0, 100, "cheap", features={"export_obsidian": False, "export_notion": False}),
         "pro": plan("pro", 1, 3300, "mid", features={"export_obsidian": True, "export_notion": True})},
        CATALOG.plan_models, RATES))
    assert cards[0]["features"] == {"export_obsidian": False, "export_notion": False}
    assert cards[1]["features"] == {"export_obsidian": True, "export_notion": True}


def test_round_down_nice_reads_as_an_estimate_and_never_overpromises():
    assert [round_down_nice(n) for n in (694, 68, 7, 0, 1234.9, 99.9)] == [690, 65, 7, 0, 1230, 95]


def test_cards_are_ordered_and_carry_price_credits_and_limits():
    cards = build_plan_cards(CATALOG)
    assert [c["id"] for c in cards] == ["free", "pro", "max"]
    pro = cards[1]
    assert pro["price_usd_monthly"] == 7.0 and pro["badge"] == "Most popular"
    assert pro["monthly_credits"] == 3300 and pro["premium_credit_cap"] == 2000
    assert pro["limits"] == {"highlights": 2000, "notes": None}
    assert cards[2]["limits"] == {"highlights": None, "notes": None}
    assert cards[0]["price_usd_monthly"] == 0.0 and cards[0]["premium_credit_cap"] is None


def test_estimates_translate_credits_into_summaries_and_stay_below_the_allowance():
    free, pro, top = build_plan_cards(CATALOG)
    estimates = free["estimates"]
    assert estimates["summaries"] > 0 and estimates["chat_messages"] > estimates["summaries"]
    assert estimates["premium_summaries"] is None  # no premium model on free
    assert pro["estimates"]["premium_summaries"] > 0
    assert top["estimates"]["premium_summaries"] > pro["estimates"]["premium_summaries"]


def test_premium_estimate_is_bounded_by_the_cap_not_the_whole_allowance():
    pro = build_plan_cards(CATALOG)[1]
    per_summary = 118 * 25_000 / 1e6 + 592 * 2_000 / 1e6  # EGP
    credits_each = per_summary * 1.25 * 1.2 / 0.05
    assert pro["estimates"]["premium_summaries"] <= 2000 / credits_each


def test_each_plan_lists_only_the_models_it_adds():
    free, pro, top = build_plan_cards(CATALOG)
    assert free["models"]["new_in_this_plan"] == ["Cheap"]
    assert pro["models"]["new_in_this_plan"] == ["Big", "Mid"]  # most capable first
    assert top["models"]["new_in_this_plan"] == []
    assert pro["models"]["total"] == 3 and pro["models"]["premium"] == 1
    assert pro["models"]["providers"] == ["Anthropic", "Google", "OpenAI"]
    assert pro["default_model"] == {"id": "mid", "display_name": "Mid"}


def test_highlight_cap_blocks_the_next_item_and_names_the_plan_with_room():
    check_limit(CATALOG, "free", "highlights", 24)
    with pytest.raises(PlanLimitError) as error:
        check_limit(CATALOG, "free", "highlights", 25)
    body = error.value.payload()["error"]
    assert error.value.status_code == 402
    assert body["code"] == "plan_limit_reached"
    assert body["limit"] == 25 and body["limit_key"] == "highlights" and body["required_plan"] == "pro"
    assert "25" in body["message"]


def test_a_plan_without_a_cap_is_unlimited_and_the_top_plan_has_nowhere_to_upgrade():
    check_limit(CATALOG, "max", "highlights", 10_000_000)
    capped_top = Catalog(CATALOG.models, {**CATALOG.plans, "max": plan("max", 2, 8500, "mid", highlights=5)}, CATALOG.plan_models, RATES)
    with pytest.raises(PlanLimitError) as error:
        check_limit(capped_top, "max", "highlights", 5)
    assert error.value.extra["required_plan"] is None


def test_a_cap_is_only_offered_a_plan_that_actually_has_room():
    capped = Catalog(CATALOG.models, {**CATALOG.plans, "pro": plan("pro", 1, 3300, "mid", highlights=30)}, CATALOG.plan_models, RATES)
    with pytest.raises(PlanLimitError) as error:
        check_limit(capped, "free", "highlights", 40)  # pro's 30 is already exceeded; only "max" has room
    assert error.value.extra["required_plan"] == "max"


def test_plans_endpoint_is_public_and_returns_the_cards(monkeypatch):
    @asynccontextmanager
    async def system_session(acting_for=None):
        yield object()

    async def cached(_session):
        return CATALOG

    monkeypatch.setattr("app.routes.billing.get_system_session", system_session)
    monkeypatch.setattr("app.routes.billing.catalog_cache.get", cached)
    response = TestClient(app).get("/api/v1/plans")
    assert response.status_code == 200
    plans = response.json()["plans"]
    assert [p["id"] for p in plans] == ["free", "pro", "max"]
    assert plans[1]["price_usd_monthly"] == 7.0
