from typing import Literal

OUTPUT_LANGUAGES: dict[str, str] = {
    "en": "English",
    "ar": "Arabic",
    # Regional variants. The name is spliced into "Respond entirely in {name}", so it
    # states the dialect and script explicitly instead of relying on the model to guess.
    "ar-SA": "Saudi Arabic (the Saudi colloquial dialect, written in Arabic script)",
    "ar-EG": "Egyptian Arabic (the Egyptian colloquial dialect, written in Arabic script)",
    "es": "Spanish",
    "fr": "French",
    "de": "German",
    "pt": "Portuguese",
    "hi": "Hindi",
    "ja": "Japanese",
    "ko": "Korean",
    "zh": "Chinese",
}


def output_language_name(language: str | None) -> str | None:
    if language is None:
        return None
    return OUTPUT_LANGUAGES.get(language)


def output_language_instruction(
    language: str | None,
    *,
    source_kind: Literal["transcript", "webpage"] = "transcript",
) -> str:
    name = output_language_name(language)
    source_noun = "page" if source_kind == "webpage" else "transcript"
    if name is None:
        return f" Respond in the {source_noun}'s dominant language."
    return (
        f" Respond entirely in {name}, regardless of the {source_noun}'s language. "
        "Preserve proper names and quoted wording as needed."
    )
