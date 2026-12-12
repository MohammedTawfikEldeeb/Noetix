"""Provider registry, auto-selection, fallback, and bounded in-memory audio cache."""

from __future__ import annotations

import logging
import time
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import replace

from app.config.settings import settings
from app.services.tts.base import (
    TTSNotConfiguredError,
    TTSProvider,
    TTSProviderError,
    TTSRequest,
    TTSResult,
)
from app.services.tts.pronunciation import spoken
from app.services.tts.providers.cartesia import CartesiaTTSProvider
from app.services.tts.providers.edge import EdgeTTSProvider
from app.services.tts.providers.elevenlabs import ElevenLabsTTSProvider
from app.services.tts.providers.openai_tts import OpenAITTSProvider

logger = logging.getLogger("noetix.tts")

PROVIDERS: dict[str, Callable[[], TTSProvider]] = {
    "cartesia": CartesiaTTSProvider,
    "elevenlabs": ElevenLabsTTSProvider,
    "openai": OpenAITTSProvider,
    "edge": EdgeTTSProvider,
}

# A provider that fails is asked last for a while: a lesson then keeps one voice, and no sentence waits
# for an answer that will not come. Out of credit or a refused key lasts until someone acts.
_OUT_OF_CREDIT = (401, 402)
_REST_OUT_OF_CREDIT = 600.0
_REST_DOWN = 120.0
_resting: dict[str, float] = {}

_MAX_CACHE_ITEMS = 120
_audio_cache: OrderedDict[tuple[str, str, str, float, str, str], TTSResult] = OrderedDict()


def register_provider(name: str, builder: Callable[[], TTSProvider]) -> None:
    """Register a custom TTS provider by name."""
    PROVIDERS[name.strip().lower()] = builder


def _build(name: str) -> TTSProvider | None:
    builder = PROVIDERS.get(name.strip().lower())
    if builder is None:
        return None
    instance = builder()
    return instance if instance.is_configured() else None


def resolve_providers(preferred: str | None = None) -> list[TTSProvider]:
    """Return ordered configured providers (`cartesia -> openai -> edge` in dev auto; never `edge` in prod auto)."""
    choice = (preferred if preferred is not None else settings.tts_provider or "auto").strip().lower()
    if choice == "none":
        return []

    resolved: list[TTSProvider] = []
    seen: set[str] = set()

    def add(name: str | None) -> None:
        if not name:
            return
        norm = name.strip().lower()
        if norm in seen:
            return
        provider = _build(norm)
        if provider is not None:
            resolved.append(provider)
            seen.add(norm)

    if choice == "auto":
        order = ("cartesia", "openai") if settings.is_production else ("cartesia", "openai", "edge")
        for candidate in order:
            add(candidate)
        add(settings.tts_fallback_provider)
        return resolved

    add(choice)
    add(settings.tts_fallback_provider)
    return resolved


def clear_tts_cache() -> None:
    _audio_cache.clear()
    _resting.clear()


def _rest(provider: str, error: TTSProviderError) -> None:
    was_resting = _resting.get(provider, 0) > time.monotonic()
    if error.status_code in _OUT_OF_CREDIT:
        _resting[provider] = time.monotonic() + _REST_OUT_OF_CREDIT
        if not was_resting:
            logger.error("tts.provider_out_of_credit", extra={"provider": provider, "status_code": error.status_code, "error": str(error)})
    elif error.retryable and error.status_code != 429:
        _resting[provider] = time.monotonic() + _REST_DOWN


def _chain(req: TTSRequest, preferred: str | None) -> list[TTSProvider]:
    """Who to ask, in order: the voice's own provider, its backup, then the rest. One that just failed goes last."""
    if (settings.tts_provider or "auto").strip().lower() == "none":
        return []
    first = [req.provider] if req.provider else [p.name for p in resolve_providers(preferred)[:1]]
    names = [*first, *([req.backup[0]] if req.backup else [])]
    providers = [provider for provider in (_build(name) for name in names) if provider]
    known = {provider.name for provider in providers}
    providers += [provider for provider in resolve_providers(preferred) if provider.name not in known]
    now = time.monotonic()
    return sorted(providers, key=lambda provider: _resting.get(provider.name, 0) > now)


def _voice_at(provider: str, req: TTSRequest) -> str | None:
    """The voice to ask this provider for; None is its own for the language."""
    if req.provider in (None, provider) and req.voice:
        return req.voice
    return req.backup[1] if req.backup and req.backup[0] == provider else None


def _cache_key(provider_name: str, req: TTSRequest) -> tuple[str, str, str, float, str, str]:
    return (
        provider_name,
        (req.voice or "").strip(),
        (req.language or "en").strip().lower(),
        round(float(req.rate), 2),
        (req.style or "").strip().lower(),
        req.text.strip(),
    )


async def synthesize_speech(req: TTSRequest, *, preferred: str | None = None) -> TTSResult:
    """Synthesize speech using the resolved provider chain with LRU caching and fallback."""
    providers = _chain(req, preferred)
    if not providers:
        raise TTSNotConfiguredError("No TTS provider is configured.")

    last_error: TTSProviderError | None = None
    asked = replace(req, text=spoken(req.text))
    for provider in providers:
        req = replace(asked, voice=_voice_at(provider.name, asked))
        key = _cache_key(provider.name, req)
        cached = _audio_cache.get(key)
        if cached is not None:
            _audio_cache.move_to_end(key)
            return cached

        try:
            result = await provider.synthesize(req)
        except TTSProviderError as error:
            last_error = error
            _rest(provider.name, error)
            logger.warning(
                "tts.provider_failed",
                extra={"provider": provider.name, "status_code": error.status_code, "error": str(error)},
            )
            continue

        _audio_cache[key] = result
        _audio_cache.move_to_end(key)
        while len(_audio_cache) > _MAX_CACHE_ITEMS:
            _audio_cache.popitem(last=False)
        return result

    assert last_error is not None
    raise last_error
