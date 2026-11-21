"""Pure cost and credit math. No I/O, no floats: provider prices are Decimal EGP per 1M tokens."""

from dataclasses import dataclass
from decimal import ROUND_CEILING, Decimal

from app.services.llm.base import TokenUsage

CREDIT_SCALE = 1_000_000  # credits are stored as integer micro-credits
TOKENS_PER_MILLION = Decimal(1_000_000)
# Deliberately pessimistic (real text is ~4 chars/token, CJK/Arabic fewer) so holds are not too small.
CHARS_PER_TOKEN_ESTIMATE = 3


@dataclass(frozen=True)
class ModelPricing:
    input_per_million: Decimal
    output_per_million: Decimal
    cache_read_per_million: Decimal = Decimal(0)
    cache_write_per_million: Decimal = Decimal(0)
    credit_multiplier: Decimal = Decimal(1)


@dataclass(frozen=True)
class CreditRates:
    egp_per_credit: Decimal
    safety_factor: Decimal = Decimal(1)


def provider_cost_egp(pricing: ModelPricing, usage: TokenUsage) -> Decimal:
    """What the gateway charges us. Cached tokens are a subset of input_tokens.

    A model with no cache price bills cached tokens at the normal input price, which is
    the safe direction if the gateway reports cache fields we have not priced.
    """
    cache_read = min(usage.cache_read_tokens, usage.input_tokens)
    cache_write = min(usage.cache_write_tokens, usage.input_tokens - cache_read)
    fresh = usage.input_tokens - cache_read - cache_write
    read_price = pricing.cache_read_per_million or pricing.input_per_million
    write_price = pricing.cache_write_per_million or pricing.input_per_million
    cost = (
        Decimal(fresh) * pricing.input_per_million
        + Decimal(cache_read) * read_price
        + Decimal(cache_write) * write_price
        + Decimal(usage.output_tokens) * pricing.output_per_million
    )
    return cost / TOKENS_PER_MILLION


def credits_for_cost(cost_egp: Decimal, pricing: ModelPricing, rates: CreditRates) -> int:
    """Micro-credits to charge for a provider cost. Rounds up so any real cost is never free."""
    if cost_egp <= 0:
        return 0
    credits = cost_egp * pricing.credit_multiplier * rates.safety_factor / rates.egp_per_credit
    return int((credits * CREDIT_SCALE).to_integral_value(rounding=ROUND_CEILING))


def credits_for_usage(pricing: ModelPricing, usage: TokenUsage, rates: CreditRates) -> int:
    return credits_for_cost(provider_cost_egp(pricing, usage), pricing, rates)


def estimate_input_tokens(characters: int) -> int:
    return -(-max(characters, 0) // CHARS_PER_TOKEN_ESTIMATE)


def estimate_hold(pricing: ModelPricing, rates: CreditRates, input_characters: int, max_output_tokens: int) -> int:
    """Worst case for one request: full output allowance and no cache discount."""
    usage = TokenUsage(input_tokens=estimate_input_tokens(input_characters), output_tokens=max_output_tokens)
    return credits_for_usage(pricing, usage, rates)
