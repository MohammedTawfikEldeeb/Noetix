from decimal import Decimal

from app.services.billing.pricing import (
    CREDIT_SCALE,
    CreditRates,
    ModelPricing,
    credits_for_usage,
    estimate_hold,
    estimate_input_tokens,
    provider_cost_egp,
)
from app.services.llm.base import TokenUsage

PRICING = ModelPricing(
    input_per_million=Decimal("2"),
    output_per_million=Decimal("8"),
    cache_read_per_million=Decimal("0.5"),
    cache_write_per_million=Decimal("2.5"),
    credit_multiplier=Decimal("1.5"),
)
RATES = CreditRates(egp_per_credit=Decimal("0.01"), safety_factor=Decimal("1.2"))


def test_cost_separates_fresh_cached_and_output_tokens():
    usage = TokenUsage(input_tokens=10_000, output_tokens=1_000, cache_read_tokens=8_000)
    # 2000*2 + 8000*0.5 + 1000*8 = 16000 per-million units
    assert provider_cost_egp(PRICING, usage) == Decimal("0.016")


def test_cache_write_tokens_use_the_cache_write_price():
    usage = TokenUsage(input_tokens=1_000, cache_write_tokens=1_000)
    assert provider_cost_egp(PRICING, usage) == Decimal("0.0025")


def test_unpriced_cache_falls_back_to_input_price():
    flat = ModelPricing(input_per_million=Decimal("2"), output_per_million=Decimal("8"))
    usage = TokenUsage(input_tokens=1_000, cache_read_tokens=1_000)
    assert provider_cost_egp(flat, usage) == Decimal("0.002")


def test_cached_tokens_cannot_exceed_input_tokens():
    usage = TokenUsage(input_tokens=100, cache_read_tokens=500)
    assert provider_cost_egp(PRICING, usage) == Decimal(100) * Decimal("0.5") / Decimal(1_000_000)


def test_credits_apply_multiplier_safety_factor_and_conversion():
    usage = TokenUsage(input_tokens=10_000, output_tokens=1_000, cache_read_tokens=8_000)
    # 0.016 EGP * 1.5 * 1.2 / 0.01 = 2.88 credits
    assert credits_for_usage(PRICING, usage, RATES) == 2_880_000


def test_expensive_model_costs_proportionally_more_credits():
    cheap = ModelPricing(input_per_million=Decimal("0.2"), output_per_million=Decimal("0.8"))
    usage = TokenUsage(input_tokens=20_000, output_tokens=1_000)
    ratio = credits_for_usage(PRICING, usage, RATES) / credits_for_usage(cheap, usage, RATES)
    assert ratio > 10


def test_any_real_cost_rounds_up_and_zero_usage_is_free():
    tiny = TokenUsage(output_tokens=1)
    assert credits_for_usage(PRICING, tiny, RATES) >= 1
    assert credits_for_usage(PRICING, TokenUsage(), RATES) == 0


def test_changing_rates_changes_credits_without_code_changes():
    usage = TokenUsage(input_tokens=1_000, output_tokens=100)
    base = credits_for_usage(PRICING, usage, RATES)
    doubled = credits_for_usage(PRICING, usage, CreditRates(egp_per_credit=Decimal("0.005"), safety_factor=Decimal("1.2")))
    assert abs(doubled - 2 * base) <= 1


def test_hold_covers_full_output_allowance_with_no_cache_discount():
    hold = estimate_hold(PRICING, RATES, input_characters=30_000, max_output_tokens=4_096)
    realistic = credits_for_usage(
        PRICING, TokenUsage(input_tokens=7_000, output_tokens=1_000, cache_read_tokens=6_000), RATES
    )
    assert hold > realistic
    assert estimate_input_tokens(30_000) == 10_000
    assert hold >= CREDIT_SCALE // 100
