from decimal import Decimal

from app.services.payments.whop.mapper import RETIRED_PLAN_SUCCESSORS
from app.services.billing.seed import load_catalog, model_row, plan_model_pairs
from app.services.billing.pricing import ModelPricing
from app.services.billing.credits import ACTION_CREDITS, CREDIT_PACKS
from app.services.billing.registry import INPUT_TOKENS_PER_ACTION, MODEL_MULTIPLIERS, Catalog, ModelSpec

# One long-video summary, the reference request used to size the plans.
SUMMARY_INPUT, SUMMARY_OUTPUT = 25_000, 2_000
# Per-fetch cost on FreeTranscriptAPI (~€1.29 per 1,000 credits ≈ $0.0014 USD/fetch).
# Update this if the transcript provider or tier changes.
TRANSCRIPT_FETCH_COST_USD = 0.0014


def summary_cost_egp(model: dict) -> float:
    return (
        SUMMARY_INPUT * model["input_cost_per_million"] + SUMMARY_OUTPUT * model["output_cost_per_million"]
    ) / 1e6


def active_plans(catalog: dict) -> list[dict]:
    """Retired plans stay in the catalog so existing subscriptions resolve, but nothing is sold."""
    return [p for p in catalog["plans"] if p.get("is_active", True)]


def reachable(catalog: dict, plan: dict) -> list[dict]:
    order = {p["id"]: p["sort_order"] for p in catalog["plans"]}
    rank = order[plan.get("models_from", plan["id"])]
    return [m for m in catalog["models"] if order[m["min_plan"]] <= rank]


def cap(limits: dict, key: str) -> int | None:
    return limits[key]["limit"]


def monthly_cap(limits: dict, key: str) -> float | None:
    """A cap expressed per month, so periods can be compared with each other."""
    value, period = limits[key]["limit"], limits[key]["period"]
    if value is None:
        return None
    return value * {"day": 30, "week": 30 / 7, "month": 1, "total": 1}[period]


def test_catalog_models_are_unique_and_reference_real_plans():
    catalog = load_catalog()
    plan_ids = {p["id"] for p in catalog["plans"]}
    model_ids = [m["id"] for m in catalog["models"]]
    assert len(model_ids) == len(set(model_ids))
    assert all(m["min_plan"] in plan_ids for m in catalog["models"])
    assert all(p["default_model"] in model_ids for p in catalog["plans"])


def test_every_plan_default_model_is_entitled_to_that_plan():
    catalog = load_catalog()
    pairs = plan_model_pairs(catalog)
    for plan in catalog["plans"]:
        assert (plan["id"], plan["default_model"]) in pairs


def test_higher_plans_inherit_lower_plan_models():
    pairs = plan_model_pairs(load_catalog())
    assert ("free", "gpt-oss-20b") in pairs
    assert ("ultimate", "gpt-oss-20b") in pairs
    assert ("free", "claude-opus-5.5") not in pairs
    assert ("starter", "claude-opus-5.5") not in pairs
    # Deep models are Ultimate-only now — Pro reaches basic + advanced, not deep.
    assert ("pro", "claude-opus-5.5") not in pairs
    assert ("ultimate", "claude-opus-5.5") in pairs


def test_plan_defaults_are_always_basic_so_auto_never_spends_a_scarce_allowance():
    catalog = load_catalog()
    basic = {m["id"] for m in catalog["models"] if m["tier"] == "basic"}
    assert all(plan["default_model"] in basic for plan in catalog["plans"])


def test_every_model_is_in_one_of_the_three_metered_tiers():
    assert {m["tier"] for m in load_catalog()["models"]} <= {"basic", "advanced", "deep"}


def test_the_tiers_are_ordered_by_what_a_summary_costs_us():
    """A tier is only meaningful if everything in it is cheaper than everything above it."""
    catalog = load_catalog()
    by_tier = {
        tier: [summary_cost_egp(m) for m in catalog["models"] if m["tier"] == tier]
        for tier in ("basic", "advanced", "deep")
    }
    assert max(by_tier["basic"]) < min(by_tier["advanced"]) < max(by_tier["advanced"]) < min(by_tier["deep"])


def test_priced_models_activate_and_unpriced_ones_stay_off():
    catalog = load_catalog()
    for entry in catalog["models"]:
        priced = bool(entry.get("input_cost_per_million") and entry.get("output_cost_per_million"))
        assert model_row(entry)["is_active"] is priced, entry["id"]
    assert all("output_cost_per_million" in m for m in catalog["models"]), "every catalog model has a price, so none is inactive"


def test_every_model_can_hold_a_long_transcript():
    """Summaries send up to ~120k characters; a smaller window would fail on long videos."""
    for entry in load_catalog()["models"]:
        assert entry["context_window"] >= 128_000, entry["id"]


def test_catalog_spans_the_requested_providers_and_free_offers_a_real_choice():
    catalog = load_catalog()
    providers = {m["provider"] for m in catalog["models"]}
    assert {"openai", "anthropic", "google", "qwen", "meta", "mistral", "glm"} <= providers
    free = [m for m in catalog["models"] if m["min_plan"] == "free"]
    # Free is fast-models-only: a small, cheap taste of the catalog with no advanced or deep
    # access at all — that starts at Starter.
    assert 2 <= len(free) <= 4
    assert len({m["provider"] for m in free}) >= 2
    assert all(m["tier"] == "basic" for m in free)
    assert all(m["output_cost_per_million"] <= 30 for m in free)
    free_plan = next(p for p in catalog["plans"] if p["id"] == "free")
    assert 0 < free_plan["limits"]["credits"]["limit"] <= 50


def test_an_everyday_model_is_never_cheaper_on_a_higher_plan_than_on_free():
    """Upgrading must widen what you can reach, so a paid-only basic model has to beat Free's best."""
    catalog = load_catalog()
    order = {p["id"]: p["sort_order"] for p in catalog["plans"]}
    free_best = max(
        m["output_cost_per_million"] for m in catalog["models"] if m["min_plan"] == "free" and m["tier"] == "basic"
    )
    for m in catalog["models"]:
        if order[m["min_plan"]] >= order["pro"]:
            assert m["output_cost_per_million"] > free_best, m["id"]


def test_every_plan_default_model_is_priced_so_billing_can_turn_on():
    catalog = load_catalog()
    priced = {m["id"] for m in catalog["models"] if m.get("input_cost_per_million")}
    assert all(plan["default_model"] in priced for plan in catalog["plans"])


def credits_of(catalog: dict, entry: dict) -> int:
    pricing_only = Catalog(models={}, plans={}, plan_models={}, egp_per_credit=Decimal(str(catalog["settings"]["egp_per_credit"])))
    row = model_row(entry)
    spec = ModelSpec(
        id=row["id"], display_name=row["display_name"], provider=row["provider"],
        provider_model_id=row["provider_model_id"], description=None, context_window=None, max_output_tokens=None,
        pricing=ModelPricing(row["input_cost_per_million"], row["output_cost_per_million"]),
        capabilities=(), is_active=True, tier=row["tier"], sort_order=0,
    )
    return pricing_only.credits_for(spec)


def test_no_model_costs_more_per_credit_than_a_credit_is_worth():
    """The guarantee behind the balance: whichever model gets picked, a credit buys at most
    `egp_per_credit` of provider cost on the reference request."""
    catalog = load_catalog()
    unit = catalog["settings"]["egp_per_credit"]
    for entry in catalog["models"]:
        assert summary_cost_egp(entry) <= credits_of(catalog, entry) * unit, entry["id"]
        assert credits_of(catalog, entry) in MODEL_MULTIPLIERS, entry["id"]


def test_a_credit_is_worth_two_tenths_of_a_us_cent():
    catalog = load_catalog()
    unit_usd = catalog["settings"]["egp_per_credit"] / catalog["settings"]["egp_per_usd"]
    assert abs(unit_usd - 0.002) < 0.00001


def test_the_published_credit_costs_do_not_move_by_accident():
    """These multipliers show in the model picker and on the pricing page: update both with them."""
    catalog = load_catalog()
    by_id = {m["id"]: credits_of(catalog, m) for m in catalog["models"]}
    assert {k: by_id[k] for k in ("gpt-oss-20b", "claude-haiku-5.5", "claude-sonnet-5.5", "gpt-5.4", "claude-opus-5.5", "claude-fable-5.2", "gpt-6.2-astra")} == {
        "gpt-oss-20b": 1, "claude-haiku-5.5": 2, "claude-sonnet-5.5": 40, "gpt-5.4": 50,
        "claude-opus-5.5": 75, "claude-fable-5.2": 150, "gpt-6.2-astra": 150,
    }
    # Every plan's default model is a x1 model, so "auto" costs the listed price.
    models = {m["id"]: m for m in catalog["models"]}
    assert all(credits_of(catalog, models[p["default_model"]]) == 1 for p in catalog["plans"])


def test_the_action_prices_do_not_move_by_accident():
    """Quoted on the pricing page and next to every button."""
    assert ACTION_CREDITS["video_summary"] == ACTION_CREDITS["pdf_summary"] == ACTION_CREDITS["webpage_summary"] == 1
    assert ACTION_CREDITS["chat"] == ACTION_CREDITS["pdf_chat"] == ACTION_CREDITS["note_draft"] == 1
    assert ACTION_CREDITS["quiz"] == ACTION_CREDITS["flashcards"] == 2
    assert ACTION_CREDITS["slide_deck"] == 3
    assert ACTION_CREDITS["pdf_ocr"] == 1


def test_a_block_covers_the_reference_request():
    assert SUMMARY_INPUT <= INPUT_TOKENS_PER_ACTION


def worst_case_cogs_egp(catalog: dict, plan: dict) -> float:
    """What a plan costs to serve if one user spends every credit on the dearest model it can
    reach, plus every transcript. A credit never buys more than `egp_per_credit` of provider cost
    on the reference request, whichever model runs (the test above), so the credits part is the
    monthly credits times that."""
    limits = plan["limits"]
    total = monthly_cap(limits, "credits") * catalog["settings"]["egp_per_credit"]
    transcripts_monthly = monthly_cap(limits, "transcripts")
    assert transcripts_monthly is not None, f"{plan['id']} has unlimited transcripts (unbounded provider cost)"
    total += transcripts_monthly * TRANSCRIPT_FETCH_COST_USD * catalog["settings"]["egp_per_usd"]
    return total


def test_the_worst_case_cost_of_each_plan_stays_within_its_agreed_ceiling():
    """Pins the cost of the limit table so an edit cannot quietly make a plan lose money.

    Spending every credit on the dearest model and fetching every transcript must still leave
    most of the price: payment fees take about 8%, and expected usage is a fraction of this.
    """
    catalog = load_catalog()
    rate = catalog["settings"]["egp_per_usd"]
    ceilings = {"free": 5.0, "starter": 0.45, "pro": 0.45, "ultimate": 0.45}
    for plan in active_plans(catalog):
        worst = worst_case_cogs_egp(catalog, plan)
        if plan["price_usd_monthly"]:
            allowed = ceilings[plan["id"]] * plan["price_usd_monthly"] * rate
            assert worst <= allowed, (
                f"{plan['id']} worst case {worst / rate:.2f} USD is over its "
                f"{ceilings[plan['id']]:.1f}x ceiling of {allowed / rate:.2f} USD"
            )
        else:
            assert worst <= ceilings["free"], f"free costs {worst:.1f} EGP a month at its ceiling"


def test_every_metered_feature_is_priced_on_every_plan():
    """A missing key would silently read as unlimited, so the catalog must spell each one out."""
    from app.services.billing.quotas import QUOTA_KEYS

    for plan in load_catalog()["plans"]:
        assert set(plan["limits"]) == set(QUOTA_KEYS), plan["id"]
        for key, quota in plan["limits"].items():
            assert set(quota) == {"limit", "period"}, (plan["id"], key)
            assert quota["period"] in ("day", "week", "month", "total"), (plan["id"], key)
            assert quota["limit"] is None or quota["limit"] >= 0, (plan["id"], key)


def test_stored_things_are_capped_for_the_life_of_the_account_and_actions_by_period():
    for plan in load_catalog()["plans"]:
        assert plan["limits"]["highlights"]["period"] == "total"
        assert plan["limits"]["notes"]["period"] == "total"
        assert plan["limits"]["credits"]["period"] == "month"


def test_paid_plans_get_more_of_everything_than_the_plan_below():
    from app.services.billing.quotas import QUOTA_KEYS

    # Every key only grows, transcripts included: Ultimate once capped transcripts at 4,000
    # while Starter and Pro were unlimited, so the dearest plan read as the most limited.
    monotonic_keys = list(QUOTA_KEYS)
    plans = active_plans(load_catalog())
    for lower, higher in zip(plans, plans[1:]):
        assert higher["price_usd_monthly"] > lower["price_usd_monthly"]
        for key in monotonic_keys:
            low, high = monthly_cap(lower["limits"], key), monthly_cap(higher["limits"], key)
            assert high is None or (low is not None and high >= low), f"{higher['id']} shrank {key}"
        for feature, enabled in lower["features"].items():
            assert not enabled or higher["features"].get(feature), f"{higher['id']} dropped {feature}"


def test_a_removed_plan_is_gone_and_its_members_have_somewhere_to_go():
    plans = {plan["id"]: plan for plan in load_catalog()["plans"]}
    assert list(plans) == ["free", "starter", "pro", "ultimate", "trial"]
    for removed, successor in RETIRED_PLAN_SUCCESSORS.items():
        assert removed not in plans
        assert plans[successor]["is_active"]


def test_the_deep_tier_is_the_handful_of_models_that_need_their_own_allowance():
    catalog = load_catalog()
    deep = [m for m in catalog["models"] if m["tier"] == "deep"]
    assert 1 <= len(deep) <= 5
    # Each one costs several times a basic summary, which is why it is metered separately.
    dearest_basic = max(summary_cost_egp(m) for m in catalog["models"] if m["tier"] == "basic")
    assert all(summary_cost_egp(m) > 10 * dearest_basic for m in deep)


def test_unpriced_models_are_seeded_inactive():
    entry = {"id": "m", "display_name": "M", "provider": "qwen", "provider_model_id": "m"}
    assert model_row(entry)["is_active"] is False
    only_input = {**entry, "input_cost_per_million": 1}
    assert model_row(only_input)["is_active"] is False


def test_priced_models_activate_and_prices_are_decimals():
    entry = {
        "id": "m", "display_name": "M", "provider": "qwen", "provider_model_id": "m",
        "input_cost_per_million": 2.5, "output_cost_per_million": 10,
    }
    row = model_row(entry)
    assert row["is_active"] is True
    assert row["input_cost_per_million"] == Decimal("2.5")
    assert row["cache_read_cost_per_million"] == Decimal(0)
    assert model_row({**entry, "is_active": False})["is_active"] is False


def test_the_catalog_no_longer_freezes_an_egp_plan_price():
    """EGP prices follow the live rate (app.services.billing.fx), so the catalog holds USD only."""
    for plan in load_catalog()["plans"]:
        assert "price_egp_monthly" not in plan, plan["id"]


def test_the_old_trial_is_pro_with_a_small_allowance_and_is_never_sold():
    catalog = load_catalog()
    plans = {plan["id"]: plan for plan in catalog["plans"]}
    trial, pro = plans["trial"], plans["pro"]
    assert trial["is_active"] is False and not trial["price_usd_monthly"]
    pairs = plan_model_pairs(catalog)
    assert {m for p, m in pairs if p == "trial"} == {m for p, m in pairs if p == "pro"}
    # Ranked below Pro, so an upgrade prompt on the trial points to Pro.
    assert trial["sort_order"] < pro["sort_order"]
    assert trial["limits"]["credits"] == {"limit": 100, "period": "month"}
    for key, quota in trial["limits"].items():
        assert quota["period"] == pro["limits"][key]["period"], key
        high = pro["limits"][key]["limit"]
        assert high is None or (quota["limit"] is not None and quota["limit"] <= high), key


def test_a_trial_or_a_welcome_gift_costs_at_most_a_few_pounds_even_when_drained():
    catalog = load_catalog()
    unit = catalog["settings"]["egp_per_credit"]
    trial = next(plan for plan in catalog["plans"] if plan["id"] == "trial")
    assert trial["limits"]["credits"]["limit"] * unit <= 15
    assert catalog["settings"]["welcome_credits"] * unit <= 15
    assert 7 <= catalog["settings"]["welcome_credit_days"] <= 90


def test_credit_packs_cost_more_per_credit_than_any_plan_and_always_leave_a_margin():
    catalog = load_catalog()
    rate = catalog["settings"]["egp_per_usd"]
    unit = catalog["settings"]["egp_per_credit"]
    plans = [p for p in active_plans(catalog) if p["price_usd_monthly"]]
    cheapest_plan_credit = min(p["price_usd_monthly"] / p["limits"]["credits"]["limit"] for p in plans)
    assert [pack.credits for pack in CREDIT_PACKS] == sorted(pack.credits for pack in CREDIT_PACKS)
    for pack in CREDIT_PACKS:
        assert pack.price_usd / pack.credits > cheapest_plan_credit, pack.id
        assert pack.credits * unit <= 0.4 * pack.price_usd * rate, pack.id
    # A bigger pack is never dearer per credit than a smaller one.
    per_credit = [pack.price_usd / pack.credits for pack in CREDIT_PACKS]
    assert per_credit == sorted(per_credit, reverse=True)
