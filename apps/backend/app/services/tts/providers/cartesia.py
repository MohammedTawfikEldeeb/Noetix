"""Cartesia Sonic Text-to-Speech provider with built-in multilingual voices and live voice discovery."""

from __future__ import annotations

import asyncio

import httpx

from app.config.settings import settings
from app.services.tts.base import TTSProvider, TTSProviderError, TTSRequest, TTSResult
from app.utils.http import shared_client

SUPPORTED_LANGUAGES = {"ar", "en", "es", "fr", "de", "pt", "hi", "ja", "ko", "zh"}

# The English tutor (Parker) & universal multilingual voice (Katie).
DEFAULT_CARTESIA_VOICE_ID = "30894953-bcce-41fe-892c-15ce19c843ff"
MULTILINGUAL_FALLBACK_VOICE_ID = "f786b574-daa5-4673-aa0c-cbe3e8534c02"

# Its plan speaks a few sentences at a time; a moment later there is room again.
BUSY_WAITS = (0.5, 1.0)

# Verified public Cartesia voice UUIDs with native cadence per language.
# Every Arabic voice Cartesia has is Saudi (checked 2026-12-12), so there is one for all Arabic.
CURATED_NATIVE_VOICES: dict[str, str] = {
    "ar": "f9f9f472-6247-4403-9abe-616f7c407c63",
    "en": DEFAULT_CARTESIA_VOICE_ID,
    "es": "a7beff01-8f8b-4809-bfe6-e2166e57e0c2",
    "fr": "d9f4af15-c402-4f50-bbda-d8823d028d6a",
    "de": "57a3a9e0-a91c-4c94-a2bb-e6cbab3ae649",
    "pt": "cb2694c3-715f-4da9-99f3-1c974fff2928",
    "hi": "cb9c954d-bcaa-43ed-82bf-aeb5e88a3cb5",
    "ja": "14c639be-eccb-447c-949e-112bd6dd326a",
    "ko": "1a602be4-3b57-4bef-a270-dfa5efed0541",
    "zh": "c59c247b-6aa9-4ab6-91f9-9eabea7dc69e",
}

DEFAULT_CARTESIA_VOICES: dict[str, str] = {**CURATED_NATIVE_VOICES}

_DIALECT_HINTS: dict[str, tuple[str, ...]] = {
    "ar-sa": ("saudi", "khaleeji", "gulf", "emirati", "riyadh", "سعودي"),
}

_discovered_voices: dict[str, str] = {}


def clear_discovered_voices() -> None:
    _discovered_voices.clear()


def _normalize_lang(language: str | None) -> tuple[str, str]:
    norm = (language or "").strip().lower().replace("_", "-")
    base = norm.split("-")[0] if norm else ""
    return norm, base


def _cartesia_language(language: str | None) -> str:
    _, base = _normalize_lang(language)
    return base if base in SUPPORTED_LANGUAGES else "en"


def _configured_override(norm: str, base: str) -> str | None:
    voices = {
        k.strip().lower().replace("_", "-"): v.strip()
        for k, v in settings.cartesia_voices.items()
        if v and v.strip()
    }
    if norm in voices:
        return voices[norm]
    if base in voices:
        return voices[base]
    return None


def _rank_discovered_voice(items: list[dict], norm_lang: str) -> str | None:
    hints = _DIALECT_HINTS.get(norm_lang, ())
    if hints:
        for item in items:
            vid = item.get("id")
            if not isinstance(vid, str) or not vid.strip():
                continue
            blob = " ".join(
                str(item.get(field) or "") for field in ("name", "description", "accent", "locale")
            ).lower()
            if any(hint in blob for hint in hints):
                return vid.strip()
    for item in items:
        vid = item.get("id")
        if isinstance(vid, str) and vid.strip():
            return vid.strip()
    return None


async def _discover_voice(
    norm_lang: str,
    base_lang: str,
    *,
    api_key: str,
    base_url: str,
    version: str,
) -> str | None:
    cache_key = norm_lang or base_lang or "en"
    if cache_key in _discovered_voices:
        return _discovered_voices[cache_key] or None

    query_lang = base_lang if base_lang in SUPPORTED_LANGUAGES else "en"
    url = f"{base_url}/voices?language={query_lang}&limit=20"
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Cartesia-Version": version,
    }
    client = shared_client("tts_cartesia", timeout=httpx.Timeout(20.0, connect=5.0))
    try:
        response = await client.get(url, headers=headers)
        if response.status_code != 200:
            return None
        data = response.json()
    except (httpx.HTTPError, ValueError):
        return None

    if isinstance(data, list):
        items = [x for x in data if isinstance(x, dict)]
    elif isinstance(data, dict):
        raw = data.get("data") if isinstance(data.get("data"), list) else data.get("voices")
        items = [x for x in raw if isinstance(x, dict)] if isinstance(raw, list) else []
    else:
        items = []

    picked = _rank_discovered_voice(items, norm_lang)
    _discovered_voices[cache_key] = picked or ""
    return picked


async def _resolve_voice(
    language: str | None,
    override: str | None,
    *,
    api_key: str,
    base_url: str,
    version: str,
) -> str:
    if override and override.strip():
        return override.strip()

    norm, base = _normalize_lang(language)
    configured = _configured_override(norm, base)
    if configured:
        return configured

    curated = CURATED_NATIVE_VOICES.get(norm) or CURATED_NATIVE_VOICES.get(base)
    if curated:
        return curated

    if base in SUPPORTED_LANGUAGES:
        discovered = await _discover_voice(norm, base, api_key=api_key, base_url=base_url, version=version)
        if discovered:
            return discovered

    fallback = (settings.cartesia_voice_id or "").strip()
    if fallback and fallback != DEFAULT_CARTESIA_VOICE_ID:
        return fallback
    return DEFAULT_CARTESIA_VOICES.get(norm) or DEFAULT_CARTESIA_VOICES.get(base) or DEFAULT_CARTESIA_VOICE_ID


class CartesiaTTSProvider(TTSProvider):
    name = "cartesia"

    def is_configured(self) -> bool:
        return bool((settings.cartesia_api_key or "").strip())

    async def synthesize(self, req: TTSRequest) -> TTSResult:
        api_key = (settings.cartesia_api_key or "").strip()
        if not api_key:
            raise TTSProviderError("Cartesia TTS is not configured.", provider=self.name, retryable=False)

        base = (settings.cartesia_api_base or "https://api.cartesia.ai").rstrip("/")
        version = (settings.cartesia_api_version or "2026-08-14").strip()
        voice_id = await _resolve_voice(
            req.language, req.voice, api_key=api_key, base_url=base, version=version
        )
        lang = _cartesia_language(req.language)
        model_id = (settings.cartesia_model_id or "sonic-3.6").strip()
        url = f"{base}/tts/bytes"

        payload: dict[str, object] = {
            "model_id": model_id,
            "transcript": req.text,
            "voice": {"mode": "id", "id": voice_id},
            "language": lang,
            "output_format": {
                "container": "mp3",
                "bit_rate": 128000,
                "sample_rate": 44100,
            },
            "generation_config": {
                "speed": max(0.6, min(1.5, float(req.rate))),
            },
        }
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Cartesia-Version": version,
            "Content-Type": "application/json",
        }

        client = shared_client("tts_cartesia", timeout=httpx.Timeout(20.0, connect=5.0))
        try:
            for wait in (*BUSY_WAITS, None):
                response = await client.post(url, json=payload, headers=headers)
                if response.status_code != 429 or wait is None:
                    break
                await asyncio.sleep(wait)
        except httpx.HTTPError as error:
            raise TTSProviderError(f"Cartesia TTS request failed: {error}", provider=self.name, retryable=True) from error

        if response.status_code in (401, 403):
            raise TTSProviderError(
                "Cartesia TTS authentication failed.",
                provider=self.name,
                status_code=response.status_code,
                retryable=False,
            )
        if response.status_code >= 400:
            raise TTSProviderError(
                f"Cartesia TTS returned HTTP {response.status_code}.",
                provider=self.name,
                status_code=response.status_code,
                retryable=response.status_code == 429 or response.status_code >= 500,
            )
        if not response.content:
            raise TTSProviderError("Cartesia TTS returned empty audio.", provider=self.name, retryable=True)
        return TTSResult(audio=response.content, media_type="audio/mpeg", provider=self.name, voice=voice_id)
