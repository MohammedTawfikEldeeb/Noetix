"""Which models answer right away and which think first.

A thinking model sends its reasoning before the answer. Noetix shows only the answer, so the
whole of that time looks like a stalled request. Models listed here were timed against the
gateway (a ~3k token page question, 2026-11-26); one that has not been timed gets no label
rather than a guess.
"""

from typing import Literal

Speed = Literal["fast", "thinking"]

# The `reasoning_effort` that gets each of these answering quickly: the value is per model,
# because the gateway's models do not all accept the same ones.
# First answer word, before -> after: qwen3.7-flash ~10s -> 1.3s, qwen3.8-flash 5.7s -> 1.5s,
# gpt-oss-120b 8.2s -> 3.1s, gpt-oss-20b 3.8s -> 1.1s. gpt-5-nano spent its whole budget thinking.
REASONING_EFFORT: dict[str, str] = {
    "qwen3.7-flash": "none",
    "qwen3.8-flash": "none",
    "gpt-oss-20b": "low",
    "gpt-oss-120b": "low",
    "gpt-5-nano": "minimal",
}

# Started answering within about 2s with nothing to configure.
_NO_THINKING = frozenset({
    "meta-llama-3.1-8b-instruct-turbo",
    "mistral-nemo-instruct-2407",
    "gemma-3-12b-it",
    "mistral-small-3.2-24b-instruct-2506",
    "llama-4-scout-17b-16e-instruct",
    "llama-3.3-70b-instruct-turbo",
    "qwen3-235b-a22b-instruct-2507",
    "gpt-6-luna",
    "claude-haiku-5.5",
})

# Left to think, which is what picking them is for.
_THINKING = frozenset({"SovereignEG/Qwen3.8-27B-FP8"})


def model_speed(provider_model_id: str) -> Speed | None:
    if provider_model_id in REASONING_EFFORT or provider_model_id in _NO_THINKING:
        return "fast"
    return "thinking" if provider_model_id in _THINKING else None
