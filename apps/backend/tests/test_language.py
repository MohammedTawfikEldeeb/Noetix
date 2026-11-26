from app.routes.auth import OutputLanguagePreference
from app.services.language import OUTPUT_LANGUAGES, output_language_instruction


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
