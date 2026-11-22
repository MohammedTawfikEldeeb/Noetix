"""Pure provider-cost math. No I/O, no floats: gateway prices are Decimal EGP per 1M tokens.

Users are never charged from these numbers — plans meter plain counts of each feature. The
cost is recorded on every usage event so we can watch what a plan actually costs to serve,
and it ranks models so a plan card can name its most capable ones.
"""

from dataclasses import dataclass
from decimal import Decimal

from app.services.llm.base import TokenUsage

TOKENS_PER_MILLION = Decimal(1_000_000)
# Deliberately pessimistic (real text is ~4 chars/token, CJK/Arabic fewer).
CHARS_PER_TOKEN_ESTIMATE = 3


@dataclass(frozen=True)
class ModelPricing:
    input_per_million: Decimal
    output_per_million: Decimal
    cache_read_per_million: Decimal = Decimal(0)
    cache_write_per_million: Decimal = Decimal(0)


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


def estimate_input_tokens(characters: int) -> int:
    return -(-max(characters, 0) // CHARS_PER_TOKEN_ESTIMATE)
