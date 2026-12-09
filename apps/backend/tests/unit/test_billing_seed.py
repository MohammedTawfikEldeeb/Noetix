from decimal import Decimal

from app.services.payments.whop.mapper import RETIRED_PLAN_SUCCESSORS
from app.services.billing.seed import load_catalog, model_row, plan_model_pairs
from app.services.billing.pricing import ModelPricing
from app.services.billing.registry import PREMIUM_INPUT_TOKENS_PER_ACTION, Catalog, ModelSpec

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
    assert free_plan["limits"]["premium_credits"]["limit"] == 0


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


def test_no_premium_model_costs_more_per_credit_than_a_credit_is_worth():
    """The guarantee behind the pool: whichever models get picked, a credit buys at most
    `egp_per_credit` of provider cost on the reference request."""
    catalog = load_catalog()
    unit = catalog["settings"]["egp_per_credit"]
    for entry in (m for m in catalog["models"] if m["tier"] != "basic"):
        assert summary_cost_egp(entry) <= credits_of(catalog, entry) * unit, entry["id"]


def test_the_published_credit_costs_do_not_move_by_accident():
    """These numbers are quoted on the pricing page and the Whop listing: update both with them."""
    catalog = load_catalog()
    by_id = {m["id"]: credits_of(catalog, m) for m in catalog["models"] if m["tier"] != "basic"}
    assert {k: by_id[k] for k in ("claude-sonnet-5.5", "gpt-5.4", "claude-opus-5.5", "claude-fable-5.2", "gpt-6.2-astra")} == {
        "claude-sonnet-5.5": 5, "gpt-5.4": 7, "claude-opus-5.5": 10, "claude-fable-5.2": 20, "gpt-6.2-astra": 20,
    }
    assert min(by_id.values()) == 1


def test_a_premium_block_covers_the_reference_request():
    assert SUMMARY_INPUT <= PREMIUM_INPUT_TOKENS_PER_ACTION


def worst_case_cogs_egp(catalog: dict, plan: dict) -> float:
    """What a plan costs to serve if one user drains every allowance on its priciest model.

    A ceiling, not an expectation: real usage runs at a small fraction of it. The shared daily
    fair-use ceiling is a hard cap on basic-tier actions regardless of the per-bucket monthly
    numbers, not just a fallback for a literally-unlimited bucket, so it clamps the monthly
    total here too. Premium models are counted as every credit spent on whichever one costs the
    most per credit.
    """
    models = reachable(catalog, plan)
    dearest = {
        tier: max((summary_cost_egp(m) for m in models if m["tier"] == tier), default=0.0)
        for tier in ("basic", "advanced", "deep")
    }
    limits = plan["limits"]
    fair_use_monthly = catalog["settings"]["fair_use_daily_ai_actions"] * 30
    monthly_sum, any_unlimited = 0.0, False
    for key in ("basic_summaries", "chat_messages", "note_drafts", "slide_decks"):
        monthly = monthly_cap(limits, key)
        if monthly is None:
            any_unlimited = True
        else:
            monthly_sum += monthly
    basic_actions = fair_use_monthly if any_unlimited else min(monthly_sum, fair_use_monthly)
    total = basic_actions * dearest["basic"]
    dearest_credit = max(
        (summary_cost_egp(m) / credits_of(catalog, m) for m in models if m["tier"] != "basic"), default=0.0
    )
    total += monthly_cap(limits, "premium_credits") * dearest_credit
    transcripts_monthly = monthly_cap(limits, "transcripts")
    assert transcripts_monthly is not None, f"{plan['id']} has unlimited transcripts (unbounded provider cost)"
    total += transcripts_monthly * TRANSCRIPT_FETCH_COST_USD * catalog["settings"]["egp_per_usd"]
    return total


def test_the_worst_case_cost_of_each_plan_stays_within_its_agreed_ceiling():
    """Pins the cost of the limit table so an edit cannot quietly make a plan ruinous.

    These are drain-every-bucket ceilings that essentially nobody reaches; expected usage is
    roughly a tenth of them. The ceiling is deliberately above the plan price on the top tiers,
    because "Unlimited" and access to the deep models cannot be promised otherwise.
    """
    catalog = load_catalog()
    rate = catalog["settings"]["egp_per_usd"]
    ceilings = {"free": 35.0, "starter": 1.0, "pro": 1.0, "ultimate": 1.5}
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
        assert plan["limits"]["chat_messages"]["period"] in ("day", "week", "month")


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


def test_the_trial_is_pro_with_a_small_premium_allowance_and_is_never_sold():
    catalog = load_catalog()
    plans = {plan["id"]: plan for plan in catalog["plans"]}
    trial, pro = plans["trial"], plans["pro"]
    assert trial["is_active"] is False and not trial["price_usd_monthly"]
    pairs = plan_model_pairs(catalog)
    assert {m for p, m in pairs if p == "trial"} == {m for p, m in pairs if p == "pro"}
    # Ranked below Pro, so an upgrade prompt on the trial points to Pro.
    assert trial["sort_order"] < pro["sort_order"]
    assert trial["limits"]["premium_credits"] == {"limit": 20, "period": "month"}
    for key, quota in trial["limits"].items():
        assert quota["period"] == pro["limits"][key]["period"], key
        high = pro["limits"][key]["limit"]
        assert high is None or (quota["limit"] is not None and quota["limit"] <= high), key


def test_a_trial_costs_at_most_a_few_dozen_pounds_even_when_drained():
    """The trial lasts 7 days: the daily fair-use ceiling bounds basic actions over that week,
    and its premium allowance is spent at no more than a credit's worth each."""
    catalog = load_catalog()
    trial = next(plan for plan in catalog["plans"] if plan["id"] == "trial")
    models = reachable(catalog, trial)
    dearest_basic = max(summary_cost_egp(m) for m in models if m["tier"] == "basic")
    dearest_credit = max(summary_cost_egp(m) / credits_of(catalog, m) for m in models if m["tier"] != "basic")
    capped = sum(trial["limits"][key]["limit"] for key in ("basic_summaries", "chat_messages", "note_drafts", "slide_decks"))
    basic = min(capped, catalog["settings"]["fair_use_daily_ai_actions"] * 7) * dearest_basic
    premium = trial["limits"]["premium_credits"]["limit"] * dearest_credit
    assert premium <= 20 * catalog["settings"]["egp_per_credit"]
    assert basic + premium <= 50, f"a drained trial costs {basic + premium:.0f} EGP"
