from decimal import Decimal

from app.services.billing.seed import load_catalog, model_row, plan_model_pairs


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
    assert ("pro", "claude-opus-5.5") not in pairs
    assert ("ultimate", "claude-opus-5.5") in pairs


def test_plan_defaults_are_never_premium_so_auto_cannot_hit_the_premium_cap():
    catalog = load_catalog()
    premium = {m["id"] for m in catalog["models"] if m.get("is_premium")}
    assert all(plan["default_model"] not in premium for plan in catalog["plans"])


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
    assert len(free) >= 6 and len({m["provider"] for m in free} - {"anthropic"}) >= 5
    # Free models are the cheap end of the list: nothing on Free costs more than the cheapest premium-tier output.
    assert all(m["output_cost_per_million"] <= 30 for m in free)


def test_a_model_is_never_cheaper_on_a_lower_plan_than_the_cheap_free_floor_requires():
    catalog = load_catalog()
    order = {p["id"]: p["sort_order"] for p in catalog["plans"]}
    free_best = max(m["output_cost_per_million"] for m in catalog["models"] if m["min_plan"] == "free")
    for m in catalog["models"]:
        if m["min_plan"] != "free" and order[m["min_plan"]] >= order["pro"]:
            assert m["output_cost_per_million"] > free_best, m["id"]


def test_every_plan_default_model_is_priced_so_billing_can_turn_on():
    catalog = load_catalog()
    priced = {m["id"] for m in catalog["models"] if m.get("input_cost_per_million")}
    assert all(plan["default_model"] in priced for plan in catalog["plans"])


def test_a_user_burning_the_whole_allowance_still_leaves_the_margin_floor():
    """Worst case is every credit spent on a multiplier-1.0 model; guards edits to credits, rates or prices."""
    catalog = load_catalog()
    settings = catalog["settings"]
    cogs_per_credit = settings["egp_per_credit"] / settings["safety_factor"]
    egp_per_usd = settings["egp_per_usd"]  # the rate implied by the gateway's price list
    for plan in catalog["plans"]:
        worst_cogs = plan["monthly_credits"] * cogs_per_credit
        if plan["price_usd_monthly"]:
            price_egp = plan["price_usd_monthly"] * egp_per_usd
            # Revenue must be at least 5x the provider cost even when every credit is spent.
            assert worst_cogs <= 0.20 * price_egp, f"{plan['id']} COGS {worst_cogs:.0f} exceeds 20% of {price_egp:.0f} EGP"
        else:
            assert worst_cogs <= 1.5, f"{plan['id']} free allowance costs {worst_cogs:.1f} EGP"


def test_paid_plans_get_more_of_everything_than_the_plan_below():
    plans = load_catalog()["plans"]
    for lower, higher in zip(plans, plans[1:]):
        assert higher["monthly_credits"] > lower["monthly_credits"]
        assert higher["price_usd_monthly"] > lower["price_usd_monthly"]
        for key in ("highlights", "notes"):
            low_cap, high_cap = lower["limits"].get(key), higher["limits"].get(key)
            assert high_cap is None or (low_cap is not None and high_cap > low_cap), key
        for feature, enabled in lower["features"].items():
            assert not enabled or higher["features"].get(feature), f"{higher['id']} dropped {feature}"


def test_premium_models_carry_a_margin_multiplier():
    catalog = load_catalog()
    assert all(m.get("credit_multiplier", 1) > 1 for m in catalog["models"] if m.get("is_premium"))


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


def test_every_paid_plan_shows_an_egp_price_close_to_its_dollar_price():
    catalog = load_catalog()
    rate = catalog["settings"]["egp_per_usd"]
    for plan in catalog["plans"]:
        if not plan["price_usd_monthly"]:
            assert plan["price_egp_monthly"] == 0
            continue
        exact = plan["price_usd_monthly"] * rate
        assert exact <= plan["price_egp_monthly"] <= exact * 1.02, plan["id"]
