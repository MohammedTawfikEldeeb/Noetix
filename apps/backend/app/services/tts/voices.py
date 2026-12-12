"""Microsoft Neural voice mapping and SSML helpers."""

from __future__ import annotations

from xml.sax.saxutils import escape

MICROSOFT_VOICES: dict[str, str] = {
    "ar-eg": "ar-EG-ShakirNeural",
    "ar-sa": "ar-SA-HamedNeural",
    "ar": "ar-SA-HamedNeural",
    "en": "en-US-AndrewMultilingualNeural",
    "es": "es-ES-AlvaroNeural",
    "fr": "fr-FR-HenriNeural",
    "de": "de-DE-ConradNeural",
    "pt": "pt-BR-AntonioNeural",
    "hi": "hi-IN-MadhurNeural",
    "ja": "ja-JP-KeitaNeural",
    "ko": "ko-KR-InJoonNeural",
    "zh": "zh-CN-YunxiNeural",
}

DEFAULT_VOICE = "en-US-AndrewMultilingualNeural"


def _xml_lang_of(voice: str) -> str:
    parts = voice.split("-")
    return f"{parts[0]}-{parts[1]}" if len(parts) >= 2 else "en-US"


def microsoft_voice_for(language: str | None, override: str | None = None) -> tuple[str, str]:
    """Return `(voice_name, xml_lang)` for `language` (exact regional match, then base prefix)."""
    if override and override.strip():
        voice = override.strip()
        return voice, _xml_lang_of(voice)
    norm = (language or "").strip().lower().replace("_", "-")
    if norm in MICROSOFT_VOICES:
        voice = MICROSOFT_VOICES[norm]
        return voice, _xml_lang_of(voice)
    base = norm.split("-")[0] if norm else ""
    voice = MICROSOFT_VOICES.get(base, DEFAULT_VOICE)
    return voice, _xml_lang_of(voice)


def rate_to_percent(rate: float) -> str:
    clamped = max(0.6, min(1.8, float(rate)))
    pct = round((clamped - 1.0) * 100)
    return f"{pct:+d}%"


def build_ssml(text: str, *, voice: str, xml_lang: str, rate: float = 1.0) -> str:
    safe_text = escape(text.strip())
    safe_voice = escape(voice)
    safe_lang = escape(xml_lang)
    pct = rate_to_percent(rate)
    return (
        f'<speak version="1.0" xml:lang="{safe_lang}">'
        f'<voice name="{safe_voice}">'
        f'<prosody rate="{pct}">{safe_text}</prosody>'
        "</voice></speak>"
    )
