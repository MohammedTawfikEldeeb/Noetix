"""Speaks with every tutor voice once: checks that each still exists, and writes the samples the
whiteboard page plays. Costs a few cents. Providers without a key are skipped.

    NOETIX_ENV=development uv run python scripts/make_voice_samples.py [voice id ...]
"""

import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.services.tts import TTSProviderError, TTSRequest  # noqa: E402
from app.services.tts.catalog import available_voices  # noqa: E402
from app.services.tts.factory import PROVIDERS  # noqa: E402

OUT = Path(__file__).resolve().parents[2] / "web-v2" / "public" / "voices"
LINES = {
    "en": "So why does ice float? Let's draw it, and you'll see it for yourself.",
    "ar-SA": "طيب، ليش الثلج يطفو فوق الموية؟ خلنا نرسمها، وبتشوفها بنفسك.",
    "ar-EG": "طيب، ليه التلج بيعوم على وش المية؟ تعالى نرسمها، وهتشوفها بنفسك.",
    "es": "¿Por qué flota el hielo? Vamos a dibujarlo y lo verás tú mismo.",
    "fr": "Alors, pourquoi la glace flotte ? Dessinons-la, et tu vas comprendre.",
    "de": "Warum schwimmt Eis eigentlich? Lass es uns zeichnen, dann siehst du es selbst.",
    "pt": "Então, por que o gelo flutua? Vamos desenhar, e você vai ver.",
    "hi": "तो बर्फ़ पानी पर क्यों तैरती है? चलिए इसे बनाकर देखते हैं।",
    "ja": "では、なぜ氷は水に浮くのでしょう？一緒に描いてみましょう。",
    "ko": "그럼 얼음은 왜 물에 뜰까요? 같이 그려 보면 바로 보일 거예요.",
    "zh": "那么，冰为什么会浮在水上呢？我们一起画出来看看。",
}


async def main(only: list[str]) -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    failed = 0
    for voice in available_voices():
        if only and voice.id not in only:
            continue
        request = TTSRequest(text=LINES[voice.language], language=voice.language, voice=voice.provider_voice, provider=voice.provider)
        try:
            result = await PROVIDERS[voice.provider]().synthesize(request)
        except TTSProviderError as error:
            failed += 1
            print(f"FAILED  {voice.language:6} {voice.id}: {error}")
            continue
        (OUT / f"{voice.id}.mp3").write_bytes(result.audio)
        print(f"ok      {voice.language:6} {voice.id} ({len(result.audio) // 1024} KB)")
    return failed


if __name__ == "__main__":
    sys.exit(1 if asyncio.run(main(sys.argv[1:])) else 0)
