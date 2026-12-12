"""Zero-key local development Neural TTS using Microsoft Edge's read-aloud service (`edge-tts`)."""

from __future__ import annotations

import asyncio
import importlib.util

from app.services.tts.base import TTSProvider, TTSProviderError, TTSRequest, TTSResult
from app.services.tts.voices import microsoft_voice_for, rate_to_percent


class EdgeTTSProvider(TTSProvider):
    name = "edge"

    def is_configured(self) -> bool:
        return bool(importlib.util.find_spec("edge_tts"))

    async def synthesize(self, req: TTSRequest) -> TTSResult:
        try:
            import edge_tts
        except ImportError as error:
            raise TTSProviderError("edge-tts is not installed.", provider=self.name, retryable=False) from error

        voice, _ = microsoft_voice_for(req.language, req.voice)
        rate_str = rate_to_percent(req.rate)
        last_error: Exception | None = None

        for attempt in range(2):
            communicate = edge_tts.Communicate(req.text, voice=voice, rate=rate_str)
            buf = bytearray()
            try:
                async for chunk in communicate.stream():
                    if chunk.get("type") == "audio" and chunk.get("data"):
                        buf.extend(chunk["data"])
                if buf:
                    return TTSResult(audio=bytes(buf), media_type="audio/mpeg", provider=self.name, voice=voice)
            except Exception as error:
                last_error = error
            if attempt == 0:
                await asyncio.sleep(0.35)

        if last_error is not None:
            raise TTSProviderError(f"edge-tts failed: {last_error}", provider=self.name, retryable=True) from last_error
        raise TTSProviderError("edge-tts returned empty audio.", provider=self.name, retryable=True)
