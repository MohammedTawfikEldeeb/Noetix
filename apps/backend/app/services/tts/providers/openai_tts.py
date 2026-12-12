"""OpenAI Text-to-Speech (gpt-4o-mini-tts) provider."""

from __future__ import annotations

import httpx

from app.config.settings import settings
from app.services.tts.base import TTSProvider, TTSProviderError, TTSRequest, TTSResult
from app.utils.http import shared_client


def _tutor_instructions(req: TTSRequest) -> str:
    tone = {
        "simple": "warm, encouraging, and easy to follow with clear pauses",
        "exam": "crisp, focused, and emphasizing key terms and formulas",
    }.get(req.style or "", "engaging, clear, and conversational like a great teacher at a whiteboard")
    lang = (req.language or "").strip().lower()
    if lang == "ar-eg":
        return f"Speak naturally in Egyptian Arabic dialect with clear pronunciation, {tone}."
    return f"Speak naturally as a live whiteboard tutor, {tone}."


class OpenAITTSProvider(TTSProvider):
    name = "openai"

    def is_configured(self) -> bool:
        return bool((settings.openai_api_key or "").strip())

    async def synthesize(self, req: TTSRequest) -> TTSResult:
        api_key = (settings.openai_api_key or "").strip()
        if not api_key:
            raise TTSProviderError("OpenAI TTS is not configured.", provider=self.name, retryable=False)

        voice = (req.voice or settings.openai_tts_voice or "coral").strip()
        model = (settings.openai_tts_model or "gpt-4o-mini-tts").strip()
        base = (settings.openai_tts_base or "https://api.openai.com/v1").rstrip("/")
        url = f"{base}/audio/speech"

        payload: dict[str, object] = {
            "model": model,
            "voice": voice,
            "input": req.text,
            "response_format": "mp3",
            "speed": max(0.6, min(1.8, float(req.rate))),
        }
        if "gpt-4o" in model:
            payload["instructions"] = _tutor_instructions(req)

        client = shared_client("tts_openai", timeout=httpx.Timeout(20.0, connect=5.0))
        try:
            response = await client.post(
                url,
                json=payload,
                headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            )
        except httpx.HTTPError as error:
            raise TTSProviderError(f"OpenAI TTS request failed: {error}", provider=self.name, retryable=True) from error

        if response.status_code in (401, 403):
            raise TTSProviderError(
                "OpenAI TTS authentication failed.",
                provider=self.name,
                status_code=response.status_code,
                retryable=False,
            )
        if response.status_code >= 400:
            raise TTSProviderError(
                f"OpenAI TTS returned HTTP {response.status_code}.",
                provider=self.name,
                status_code=response.status_code,
                retryable=response.status_code == 429 or response.status_code >= 500,
            )
        if not response.content:
            raise TTSProviderError("OpenAI TTS returned empty audio.", provider=self.name, retryable=True)
        return TTSResult(audio=response.content, media_type="audio/mpeg", provider=self.name, voice=voice)
