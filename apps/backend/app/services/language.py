from typing import Literal

from app.services.language_detect import detect_language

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


# Caption tracks come in far more languages than the output preference offers.
SOURCE_LANGUAGES: dict[str, str] = {
    **{code: name for code, name in OUTPUT_LANGUAGES.items() if "-" not in code},
    "bn": "Bengali", "cs": "Czech", "da": "Danish", "el": "Greek", "fa": "Persian",
    "fi": "Finnish", "he": "Hebrew", "iw": "Hebrew", "hu": "Hungarian", "id": "Indonesian",
    "it": "Italian", "ms": "Malay", "nl": "Dutch", "no": "Norwegian", "pl": "Polish",
    "ro": "Romanian", "ru": "Russian", "sv": "Swedish", "ta": "Tamil", "th": "Thai",
    "tr": "Turkish", "uk": "Ukrainian", "ur": "Urdu", "vi": "Vietnamese",
}


def source_language_name(language: str | None) -> str | None:
    """The English name of a caption track's language code ("en-US", "pt_BR"), if we know it."""
    if not language:
        return None
    return SOURCE_LANGUAGES.get(language.strip().replace("_", "-").split("-")[0].lower())


def output_language_name(language: str | None) -> str | None:
    if language is None:
        return None
    return OUTPUT_LANGUAGES.get(language)


def output_language_instruction(
    language: str | None,
    *,
    source_kind: Literal["transcript", "webpage"] = "transcript",
    source_language: str | None = None,
) -> str:
    name = output_language_name(language)
    source_noun = "page" if source_kind == "webpage" else "transcript"
    # The prompts spell their Markdown headings in English, so the model has to be told that
    # those are part of the response too, or it copies them as written.
    if name is None:
        # "The transcript's language" leaves a small model to guess it, and it can guess wrong
        # (an English transcript summarised in German), so name the language whenever it is known.
        source_name = source_language_name(source_language)
        if source_name is not None:
            return (
                f" The {source_noun} is in {source_name}. Respond entirely in {source_name}. "
                "This includes every Markdown heading and table column name: translate the ones given "
                "in these instructions if they are in another language."
            )
        return (
            f" Respond in the {source_noun}'s dominant language. Write every Markdown heading and table "
            "column name in that language too, translating the ones given in these instructions."
        )
    return (
        f" Respond entirely in {name}, regardless of the {source_noun}'s language. "
        "This includes every Markdown heading and table column name: translate the ones given in these instructions. "
        "Preserve proper names and quoted wording as needed."
    )


def chat_language_instruction(
    language: str | None,
    question: str,
    *,
    source_kind: str,
    source_text: str,
    earlier_questions: tuple[str, ...] = (),
) -> str:
    """A chat answers the person asking: on "auto" it follows the question, not the source.

    A language the user chose in settings still wins, as everywhere else.
    """
    noun = {"webpage": "page", "pdf": "document"}.get(source_kind, "transcript")
    if output_language_name(language) is not None:
        return output_language_instruction(language, source_kind="webpage" if noun == "page" else "transcript")
    asked_in = source_language_name(detect_language(question, short=True))
    # "thanks!" or "ok" says little on its own: the user's earlier questions say who is asking.
    if asked_in is None and len(question.split()) <= 3:
        for earlier in reversed(earlier_questions):
            previous = source_language_name(detect_language(earlier, short=True))
            if previous is not None:
                return (
                    f" Reply in the language of the user's latest message, even when the {noun} is in another "
                    f"language. If it is too short to tell, reply in {previous}, the language they have been using."
                )
    if asked_in is not None:
        return (
            f" The user's latest message is in {asked_in}. Reply entirely in {asked_in}, "
            f"even when the {noun} is in another language."
        )
    fallback = source_language_name(detect_language(source_text))
    otherwise = f"reply in {fallback}, the {noun}'s language" if fallback else f"reply in the {noun}'s language"
    return (
        f" Reply in the language of the user's latest message, even when the {noun} is in another language. "
        f"If the message is too short to tell its language, {otherwise}."
    )

