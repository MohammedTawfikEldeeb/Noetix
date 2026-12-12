"""What the whiteboard tutor may say out loud.

The voice costs far more than the model, and it is fetched sentence by sentence after the lesson was
paid for. So each sentence of a paid lesson is sent with a key, and only a text with its key is spoken:
the voice cannot be used for anything else, and not for a lesson nobody paid for.
"""

from __future__ import annotations

import hmac
from typing import Any
from uuid import UUID

from app.auth.security import session_hash

# Characters spoken per lesson. A usual lesson has about 3,000; at $0.04 per 1,000
# the most a lesson's voice can cost is $0.24, under what its credits bring in on every plan.
LESSON_CHARS = 6000


def voice_key(user_id: UUID, text: str, voice: str | None = None) -> str:
    """`voice` is the tutor voice the lesson was made with: its words are spoken in no other."""
    return session_hash(f"board-voice:{user_id}:{f'{voice}:' if voice else ''}{text.strip()}")[:32]


def is_voice_key(user_id: UUID, text: str, key: str, voice: str | None = None) -> bool:
    return hmac.compare_digest(voice_key(user_id, text, voice).encode(), key.encode())


def _spoken_texts(step: dict[str, Any]) -> dict[str, str]:
    """Every text the player may ask for, under the names it knows them by (board/voice.ts)."""
    texts = {"say": step["say"]}
    if step["kind"] == "ask":
        why = step["why"]
        texts |= {
            "right": " ".join(filter(None, (step["right"], why))),
            "wrong": " ".join(filter(None, (step["wrong"], why))),
            "why": why,
        }
    return texts


class VoiceBudget:
    """Gives the steps of one lesson their keys, until its characters are used up.
    Later steps are still drawn and shown, with subtitles instead of the tutor's voice."""

    def __init__(self, user_id: UUID, characters: int = LESSON_CHARS, voice: str | None = None):
        self.user_id = user_id
        self.voice = voice
        self.characters = characters
        self.left = characters

    def add_keys(self, step: dict[str, Any] | None, index: int) -> dict[str, Any] | None:
        if step is None:
            return None
        if index == 0:
            self.left = self.characters  # the first step, or the first again from another model
        texts = _spoken_texts(step)
        # One way of reacting is heard, not all three.
        cost = len(texts["say"]) + max(len(texts.get("right", "")), len(texts.get("wrong", "")))
        if cost > self.left:
            self.left = 0
            return step
        self.left -= cost
        return step | {"voice": {name: voice_key(self.user_id, text, self.voice) for name, text in texts.items()}}
