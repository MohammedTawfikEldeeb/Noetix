"""Record the voice of the example lesson on the whiteboard page (apps/web-v2/src/board/sample).

    NOETIX_ENV=development PYTHONPATH=. .venv/Scripts/python.exe scripts/make_board_sample.py [en] [ar]

Writes apps/web-v2/public/samples/board/<language>/<step>[-right|-wrong|-why].mp3. Run it again
whenever the words of the example change.
"""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path

from app.services.tts import TTSRequest, synthesize_speech
from app.services.tts.catalog import voice_by_id

WEB = Path(__file__).resolve().parents[2] / "web-v2"
VOICES = {"en": "parker", "ar": "sattar"}


def spoken(step: dict) -> dict[str, str]:
    """The texts a step can say, by file name; the same ways to react as reactionTo in film.ts."""
    texts = {step["id"]: step["say"]}
    if step["kind"] == "ask":
        why = step["why"]
        texts |= {f"{step['id']}-right": f"{step['right']} {why}", f"{step['id']}-wrong": f"{step['wrong']} {why}", f"{step['id']}-why": why}
    return texts


async def main() -> None:
    for language, voice_id in VOICES.items():
        if sys.argv[1:] and language not in sys.argv[1:]:
            continue
        voice = voice_by_id(voice_id)
        lesson = json.loads((WEB / "src/board/sample" / f"{language}.json").read_text(encoding="utf-8"))
        folder = WEB / "public/samples/board" / language
        folder.mkdir(parents=True, exist_ok=True)
        for step in lesson["steps"]:
            for name, text in spoken(step).items():
                result = await synthesize_speech(
                    TTSRequest(text=text, language=voice.language, voice=voice.provider_voice, provider=voice.provider)
                )
                if result.provider != voice.provider:
                    raise SystemExit(f"{voice_id} did not speak {name}; {result.provider} did.")
                (folder / f"{name}.mp3").write_bytes(result.audio)
                print(language, name, f"{len(result.audio) / 1024:.0f} KB")


asyncio.run(main())
