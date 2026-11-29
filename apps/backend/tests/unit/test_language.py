import pytest
from app.routes.auth import OutputLanguagePreference
from app.services.language import OUTPUT_LANGUAGES, output_language_instruction
from app.schemas.summaries import CreateSummaryRequest
from app.services.summaries import stream_video_summary


def test_regional_arabic_variants_are_accepted_and_have_distinct_instructions() -> None:
    for code in ("ar-SA", "ar-EG"):
        assert OutputLanguagePreference(language=code).language == code
        assert code in OUTPUT_LANGUAGES
    assert "Saudi" in output_language_instruction("ar-SA")
    assert "Egyptian" in output_language_instruction("ar-EG")
    assert output_language_instruction("ar-SA") != output_language_instruction("ar")


def test_every_accepted_language_has_an_instruction() -> None:
    accepted = set(OutputLanguagePreference.model_fields["language"].annotation.__args__[0].__args__) - {"auto"}
    assert accepted == set(OUTPUT_LANGUAGES)


def test_source_kind_customizes_language_instruction() -> None:
    assert "transcript's" in output_language_instruction(None)
    assert "page's" in output_language_instruction(None, source_kind="webpage")
    assert "regardless of the page's language" in output_language_instruction("ar", source_kind="webpage")


def test_the_headings_in_the_prompts_are_translated_too():
    for language in ("ar-EG", None):
        instruction = output_language_instruction(language, source_kind="webpage")
        assert "heading" in instruction and "translat" in instruction


@pytest.mark.parametrize(("code", "name"), [
    ("en", "English"), ("en-US", "English"), ("EN_gb", "English"), ("de", "German"),
    ("ar", "Arabic"), ("ar-EG", "Arabic"), ("iw", "Hebrew"), ("tr", "Turkish"),
])
def test_on_auto_the_transcript_language_is_named_to_the_model(code, name):
    instruction = output_language_instruction(None, source_language=code)
    assert f"The transcript is in {name}. Respond entirely in {name}." in instruction
    assert "heading" in instruction
    assert "dominant language" not in instruction


@pytest.mark.parametrize("code", [None, "", "zz", "unknown"])
def test_an_unknown_transcript_language_keeps_the_general_rule(code):
    assert output_language_instruction(None, source_language=code) == output_language_instruction(None)


def test_the_users_chosen_language_beats_the_transcript_language():
    instruction = output_language_instruction("ar", source_language="en")
    assert "Respond entirely in Arabic" in instruction
    assert "English" not in instruction


class _RecordingLLM:
    context_window = 8_000
    model_id = "test"

    def __init__(self):
        self.system_prompts: list[str] = []

    async def stream_chat(self, messages, **_kwargs):
        self.system_prompts.append(messages[0]["content"])
        yield "## Overview"


@pytest.mark.asyncio
@pytest.mark.parametrize("summary_type", ["detailed", "quick", "transcript"])
async def test_every_video_summary_style_names_the_language(summary_type):
    request = CreateSummaryRequest(
        source_url="https://www.youtube.com/watch?v=dQw4w9WgXcQ", summary_type=summary_type,
        transcript=[{"text": "We're no strangers to love", "start_seconds": 1}],
    )
    llm = _RecordingLLM()
    _ = [part async for part in stream_video_summary(request, None, llm=llm, source_language="en")]
    assert "Respond entirely in English." in llm.system_prompts[-1]
