OUTPUT_LANGUAGES: dict[str, str] = {
    "en": "English",
    "ar": "Arabic",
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


def output_language_instruction(language: str | None) -> str:
    name = output_language_name(language)
    if name is None:
        return " Respond in the transcript's dominant language."
    return f" Respond entirely in {name}, regardless of the transcript's language. Preserve proper names and quoted wording as needed."
