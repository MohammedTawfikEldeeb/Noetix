"""Token budgets for what we send a model.

Context windows are measured in tokens, and a character is not a fixed fraction of one:
English runs about four characters per token, while Arabic and other non-Latin scripts take
far fewer. Budgets are therefore counted in estimated tokens, and turned into a character
count only at the point where text is cut, using the ratio of the text being cut.
"""

import math

LATIN_CHARS_PER_TOKEN = 4.0
# Arabic, CJK, Cyrillic, etc. Deliberately pessimistic: tokenizers vary widely here.
OTHER_CHARS_PER_TOKEN = 2.0


def estimate_tokens(text: str) -> int:
    ascii_chars = len(text.encode("ascii", "ignore"))
    other_chars = len(text) - ascii_chars
    return math.ceil(ascii_chars / LATIN_CHARS_PER_TOKEN + other_chars / OTHER_CHARS_PER_TOKEN)


def chars_for_tokens(tokens: int, sample: str) -> int:
    """How many characters of text written like `sample` fit in `tokens`."""
    sample_tokens = estimate_tokens(sample)
    if sample_tokens == 0:
        return int(tokens * LATIN_CHARS_PER_TOKEN)
    return int(tokens * len(sample) / sample_tokens)


def truncate_to_tokens(text: str, tokens: int) -> str:
    if estimate_tokens(text) <= tokens:
        return text
    return text[: chars_for_tokens(tokens, text)]


def context_budget(window: int | None, *, share: float, default: int, floor: int, ceiling: int) -> int:
    """Tokens of source text to send: a share of the model's window, within [floor, ceiling].

    The ceiling is about answer quality and cost, not capacity: a 1M-token window does not
    mean a summary improves by reading 1M tokens in one go.
    """
    if not isinstance(window, int) or window <= 0:
        return default
    return max(floor, min(ceiling, int(window * share)))
