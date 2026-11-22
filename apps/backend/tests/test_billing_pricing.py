from decimal import Decimal

from app.services.billing.pricing import ModelPricing, estimate_input_tokens, provider_cost_egp
from app.services.llm.base import TokenUsage

PRICING = ModelPricing(
    input_per_million=Decimal("2"),
    output_per_million=Decimal("8"),
    cache_read_per_million=Decimal("0.5"),
    cache_write_per_million=Decimal("2.5"),
)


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


def test_zero_usage_costs_nothing():
    assert provider_cost_egp(PRICING, TokenUsage()) == 0


def test_an_expensive_model_costs_proportionally_more_to_serve():
    cheap = ModelPricing(input_per_million=Decimal("0.2"), output_per_million=Decimal("0.8"))
    usage = TokenUsage(input_tokens=20_000, output_tokens=1_000)
    assert provider_cost_egp(PRICING, usage) == 10 * provider_cost_egp(cheap, usage)


def test_input_tokens_are_estimated_pessimistically_from_characters():
    assert estimate_input_tokens(30_000) == 10_000
    assert estimate_input_tokens(0) == 0
