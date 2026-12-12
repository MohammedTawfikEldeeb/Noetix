"""ElevenLabs Text-to-Speech, for the dialects Cartesia has no voice in (Egyptian Arabic), and for every
other language while Cartesia cannot speak.

It only speaks with a voice it is given (app/services/tts/catalog.py). The voices are from ElevenLabs'
Voice Library, which its API opens to paid plans only.
"""

from __future__ import annotations

import asyncio

import httpx

from app.config.settings import settings
from app.services.tts.base import TTSProvider, TTSProviderError, TTSRequest, TTSResult
from app.utils.http import shared_client

API = "https://api.elevenlabs.io/v1/text-to-speech"
# A page asks for a few sentences at once, more than a small plan speaks at a time. Waiting a moment is
# far better than another provider's voice in the middle of a lesson.
_turns = asyncio.Semaphore(settings.elevenlabs_concurrency)
# Another server process, or another user of the key, can still fill the plan's places.
BUSY_WAITS = (0.5, 1.0, 2.0)


class ElevenLabsTTSProvider(TTSProvider):
    name = "elevenlabs"

    def is_configured(self) -> bool:
        return bool((settings.elevenlabs_api_key or "").strip())

    async def synthesize(self, req: TTSRequest) -> TTSResult:
        api_key = (settings.elevenlabs_api_key or "").strip()
        if not api_key or not req.voice:
            raise TTSProviderError("ElevenLabs has no key, or no voice was chosen.", provider=self.name, retryable=False)

        payload: dict[str, object] = {
            "text": req.text,
            "model_id": settings.elevenlabs_model_id,
            "language_code": req.language.split("-")[0].lower(),
        }
        if req.rate != 1.0:
            payload["voice_settings"] = {"speed": max(0.7, min(1.2, float(req.rate)))}
        client = shared_client("tts_elevenlabs", timeout=httpx.Timeout(30.0, connect=5.0))
        try:
            for wait in (*BUSY_WAITS, None):
                async with _turns:
                    response = await client.post(
                        f"{API}/{req.voice}", params={"output_format": "mp3_44100_128"}, json=payload, headers={"xi-api-key": api_key}
                    )
                if response.status_code != 429 or wait is None:
                    break
                await asyncio.sleep(wait)
        except httpx.HTTPError as error:
            raise TTSProviderError(f"ElevenLabs request failed: {error}", provider=self.name, retryable=True) from error
        if response.status_code >= 400:
            raise TTSProviderError(
                f"ElevenLabs returned HTTP {response.status_code}: {_reason(response)}",
                provider=self.name,
                status_code=response.status_code,
                retryable=response.status_code == 429 or response.status_code >= 500,
            )
        if not response.content:
            raise TTSProviderError("ElevenLabs returned empty audio.", provider=self.name, retryable=True)
        return TTSResult(audio=response.content, media_type="audio/mpeg", provider=self.name, voice=req.voice)


def _reason(response: httpx.Response) -> str:
    """Its error code: a missing plan, voice or quota all look alike without it."""
    try:
        detail = response.json().get("detail")
    except (ValueError, AttributeError):
        return "unknown"
    return str(detail.get("code") or detail.get("status") or "unknown")[:80] if isinstance(detail, dict) else "unknown"
