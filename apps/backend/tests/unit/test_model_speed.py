"""Fast models are told to answer without thinking at length; the rest are left alone."""

import json
from pathlib import Path

import pytest

from app.services.llm import base
from app.services.llm.speed import _NO_THINKING, _THINKING, REASONING_EFFORT, model_speed

CATALOG = json.loads((Path(__file__).parent.parent / "app/services/billing/catalog.json").read_text(encoding="utf-8"))


def test_every_labelled_model_is_one_the_catalog_sells():
    sold = {model["provider_model_id"] for model in CATALOG["models"]}
    assert (set(REASONING_EFFORT) | _NO_THINKING | _THINKING) <= sold


def test_speed_is_only_claimed_for_models_that_were_timed():
    assert model_speed("qwen3.7-flash") == "fast"
    assert model_speed("SovereignEG/Qwen3.8-27B-FP8") == "thinking"
    assert model_speed("claude-opus-5.5") is None


class _Stream:
    is_error = False

    async def aiter_lines(self):
        yield 'data: {"choices":[{"delta":{"content":"hi"}}]}'
        yield "data: [DONE]"


class _Client:
    def __init__(self, sent: list[dict]):
        self.sent = sent

    def stream(self, _method, _url, *, headers, json):
        self.sent.append(json)

        class _Context:
            async def __aenter__(self):
                return _Stream()

            async def __aexit__(self, *_):
                return False

        return _Context()


@pytest.mark.asyncio
@pytest.mark.parametrize(("model", "effort"), [("qwen3.7-flash", "none"), ("gpt-oss-20b", "low"), ("claude-opus-5.5", None)])
async def test_the_request_carries_the_effort_that_model_accepts(monkeypatch, model, effort):
    sent: list[dict] = []
    monkeypatch.setattr(base, "shared_client", lambda *_args, **_kwargs: _Client(sent))
    provider = base.OpenAICompatibleProvider(base_url="https://llm.test/v1", api_key="key", model="m", provider_name="test")
    assert await provider.complete([{"role": "user", "content": "hello"}], model=model) == "hi"
    assert sent[0].get("reasoning_effort") == effort
