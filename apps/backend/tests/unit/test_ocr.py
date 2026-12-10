import asyncio
from contextlib import asynccontextmanager
from uuid import uuid4

import pytest

from app.services import ocr
from app.services.llm.base import LLMProviderError


class FakeStream:
    usage = None

    def __init__(self, result):
        self.result = result

    async def __aiter__(self):
        if isinstance(self.result, Exception):
            raise self.result
        if self.result:
            yield self.result

    async def aclose(self):
        pass


def run(monkeypatch, results):
    calls = []

    class Provider:
        def stream_chat(self, messages, *, model, reasoning_effort, **_):
            calls.append((model, reasoning_effort))
            return FakeStream(results[len(calls) - 1])

    monkeypatch.setattr(ocr, "get_llm_provider", lambda: Provider())
    return calls, lambda: asyncio.run(ocr.ocr_page(b"jpeg"))


def test_the_first_model_reads_the_page_without_reasoning(monkeypatch):
    calls, read = run(monkeypatch, ["hello"])
    page = read()
    assert (page.text, page.model) == ("hello", "qwen3.7-flash")
    assert calls == [("qwen3.7-flash", "none")]


def test_a_failed_or_silent_model_falls_back_to_the_next(monkeypatch):
    calls, read = run(monkeypatch, [LLMProviderError("down"), "", "text"])
    assert read().model == ocr.OCR_MODELS[2]
    assert [model for model, _ in calls] == list(ocr.OCR_MODELS)


def test_a_blank_page_is_empty_and_does_not_fall_back(monkeypatch):
    calls, read = run(monkeypatch, [ocr.BLANK_PAGE])
    assert read().text == ""
    assert len(calls) == 1


def test_the_error_is_raised_when_every_model_fails(monkeypatch):
    _, read = run(monkeypatch, [LLMProviderError("a"), LLMProviderError("b"), LLMProviderError("last")])
    with pytest.raises(LLMProviderError, match="last"):
        read()


@pytest.mark.parametrize("fails", [False, True])
def test_a_page_costs_one_unit_and_a_failed_read_is_given_back(monkeypatch, fails):
    spent = []

    class Credits:
        @staticmethod
        async def spend(_quotas, amount, **_):
            spent.append(amount)
            return ocr.CreditSpend(plan=amount)

        @staticmethod
        async def refund(_quotas, taken):
            spent.append(-taken.total)

    async def quotas_for(*_):
        return None

    @asynccontextmanager
    async def session(_):
        yield None

    async def read(_image):
        if fails:
            raise LLMProviderError("down")
        return ocr.OcrPage("words", "qwen3.7-flash", None)

    async def record(*_):
        pass

    for name, value in {"credits": Credits, "quotas_for": quotas_for, "get_system_session": session, "ocr_page": read, "_record": record}.items():
        monkeypatch.setattr(ocr, name, value)
    if fails:
        with pytest.raises(LLMProviderError):
            asyncio.run(ocr.read_page_for_user(uuid4(), b"x"))
    else:
        assert asyncio.run(ocr.read_page_for_user(uuid4(), b"x")) == "words"
    assert sum(spent) == (0 if fails else 1)
