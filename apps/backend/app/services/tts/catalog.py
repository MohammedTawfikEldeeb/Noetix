"""The tutor's voices: what a student can choose from, per language. The first of a language is its default.

`id` is ours: it is stored with a lesson, and names the sample in apps/web-v2/public/voices/<id>.mp3.
An id that was used must keep meaning the same voice; a voice a provider takes away gets a new
`provider_voice` here. After a change, scripts/make_voice_samples.py speaks with every voice once.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from app.config.settings import settings
from app.services.tts.providers.elevenlabs import ElevenLabsTTSProvider


@dataclass(frozen=True)
class TutorVoice:
    id: str
    language: str
    name: str
    gender: Literal["woman", "man"]
    tone: Literal["warm", "calm", "lively", "clear", "british"]
    provider_voice: str
    # The closest voice of the other provider, which speaks while this one's cannot. The other provider
    # for an Egyptian voice has only Saudi ones.
    backup_voice: str
    provider: Literal["cartesia", "elevenlabs"] = "cartesia"

    @property
    def backup(self) -> tuple[str, str]:
        return ("elevenlabs" if self.provider == "cartesia" else "cartesia", self.backup_voice)


VOICES: tuple[TutorVoice, ...] = (
    TutorVoice("parker", "en", "Parker", "man", "warm", "30894953-bcce-41fe-892c-15ce19c843ff", "CwhRBWXzGAHq8TQ4Fs17"),
    TutorVoice("lauren", "en", "Lauren", "woman", "lively", "a33f7a4c-100f-41cf-a1fd-5822e8fc253f", "FGY2WhTYpPnrIDTdsKH5"),
    TutorVoice("nolan", "en", "Nolan", "man", "lively", "65209f8e-6140-4a20-b819-3cc2e21da19b", "iP95p4xoKVk53GoZ742B"),
    TutorVoice("marian", "en", "Marian", "woman", "calm", "26403c37-80c1-4a1a-8692-540551ca2ae5", "EXAVITQu4vr4xnSDxMaL"),
    TutorVoice("skylar", "en", "Skylar", "woman", "warm", "db6b0ed5-d5d3-463d-ae85-518a07d3c2b4", "hpp4J3VqNfWAUOO0d1Us"),
    TutorVoice("archie", "en", "Archie", "man", "british", "ef191366-f52f-447a-a398-ed8c0f2943a1", "JBFqnCBsd6RMkjVDRZzb"),
    # Cartesia's Arabic voices are all Saudi (checked 2026-12-12), so Egyptian comes from ElevenLabs.
    TutorVoice("raed", "ar-SA", "Raed", "man", "clear", "f9f9f472-6247-4403-9abe-616f7c407c63", "32VOws2aqnoZSe3MV44q"),
    TutorVoice("maryam", "ar-SA", "Maryam", "woman", "warm", "9825cf5f-6aff-412a-80c5-bc58a8d55bc4", "4vnBc21AifKbktKYIRdd"),
    TutorVoice("youssef", "ar-SA", "Youssef", "man", "calm", "9cbad5f7-fbf6-4416-a22f-1ecc75ad40a2", "jf2onDfbTNQCBhHG81Ks"),
    TutorVoice("omar", "ar-SA", "Omar", "man", "lively", "e3087ad8-7018-4154-9a87-11577f916cd4", "CoVi7EOBG2GmE7cv7x9c"),
    TutorVoice("sattar", "ar-EG", "Sattar", "man", "warm", "Y65Dz2XsznJl6gZHkXPi", "9cbad5f7-fbf6-4416-a22f-1ecc75ad40a2", "elevenlabs"),
    TutorVoice("laila", "ar-EG", "Laila", "woman", "calm", "oua9NqBQkGutJTPyaTFT", "9825cf5f-6aff-412a-80c5-bc58a8d55bc4", "elevenlabs"),
    TutorVoice("fares", "ar-EG", "Fares", "man", "clear", "oNpWrBOACorzlSJ9ENyf", "f9f9f472-6247-4403-9abe-616f7c407c63", "elevenlabs"),
    TutorVoice("hesham", "ar-EG", "Hesham", "man", "calm", "6mFLA8Z8vpQjsM8aPZsu", "9cbad5f7-fbf6-4416-a22f-1ecc75ad40a2", "elevenlabs"),
    TutorVoice("iria", "es", "Iria", "woman", "calm", "a7beff01-8f8b-4809-bfe6-e2166e57e0c2", "dubKHhgsG7CuDP2q9AE9"),
    TutorVoice("alonso", "es", "Alonso", "man", "clear", "4853bafa-52cc-48c8-86a1-1edf8c76e429", "s3TcjoYvRwWoKiEfzKp8"),
    TutorVoice("henri", "fr", "Henri", "man", "warm", "d9f4af15-c402-4f50-bbda-d8823d028d6a", "iMij959nvbX8f2SxyrvX"),
    TutorVoice("zoe", "fr", "Zoé", "woman", "clear", "b56a7171-86f0-42b6-b3fa-a316794aa4e0", "GMnbCorylw9pWfMRDndi"),
    TutorVoice("clemens", "de", "Clemens", "man", "clear", "57a3a9e0-a91c-4c94-a2bb-e6cbab3ae649", "vv3bG6FrcGtmeOdRSriS"),
    TutorVoice("lorelei", "de", "Lorelei", "woman", "calm", "0b66a153-548f-4f2c-b734-09a13b0bd163", "paJLeKT4SGdqKEMFGc6U"),
    TutorVoice("eloa", "pt", "Eloá", "woman", "warm", "cb2694c3-715f-4da9-99f3-1c974fff2928", "PznTnBc8X6pvixs9UkQm"),
    TutorVoice("felipe", "pt", "Felipe", "man", "clear", "616c64d7-f541-436b-9b8d-e79cfbe19ef9", "3ULAAai0IVN00DTWA6vF"),
    TutorVoice("rehan", "hi", "Rehan", "man", "warm", "205fc552-2cce-4307-baa1-598b9dc3dd01", "5dSM8gaeKtuUewMUJSYl"),
    TutorVoice("swati", "hi", "Swati", "woman", "clear", "126a0835-beea-4e77-a883-f66eabcf6dd4", "bbVWMUlw1NDnUfF7QeBO"),
    TutorVoice("ryota", "ja", "Ryota", "man", "clear", "14c639be-eccb-447c-949e-112bd6dd326a", "TXsDePbh6H6v51M7lbGN"),
    TutorVoice("yuzuki", "ja", "Yuzuki", "woman", "calm", "cb21b4af-0e46-44f7-9128-51be7f898311", "s7prwetHy5x18toE8vUK"),
    TutorVoice("yeji", "ko", "Yeji", "woman", "warm", "1a602be4-3b57-4bef-a270-dfa5efed0541", "hzoqAbKENihKyTGJfq3z"),
    TutorVoice("taehyun", "ko", "Taehyun", "man", "warm", "e1717dc3-b87b-4720-aa7f-b6db290e0609", "rCm09Tf1yMYbOyCRLDyB"),
    TutorVoice("tao", "zh", "Tao", "man", "warm", "c59c247b-6aa9-4ab6-91f9-9eabea7dc69e", "Ixmp8zKRajBp10jLtsrq"),
    TutorVoice("lan", "zh", "Lan", "woman", "clear", "bf32f849-7bc9-4b91-8c62-954588efcc30", "8RCmdqih4CKjJ7Bd3ZxT"),
)
# For a lesson in a language with no tutor of its own (Italian, Turkish…).
ANY_LANGUAGE_BACKUP = ("elevenlabs", "CwhRBWXzGAHq8TQ4Fs17")
_BY_ID = {voice.id: voice for voice in VOICES}


def available_voices() -> list[TutorVoice]:
    """The voices this server can speak with now."""
    choice = (settings.tts_provider or "auto").strip().lower()
    on = set()
    if choice in ("auto", "cartesia") and (settings.cartesia_api_key or "").strip():
        on.add("cartesia")
    if choice != "none" and ElevenLabsTTSProvider().is_configured():
        on.add("elevenlabs")
    return [voice for voice in VOICES if voice.provider in on]


def voice_by_id(voice_id: str | None) -> TutorVoice | None:
    return _BY_ID.get(voice_id or "")


def voice_for(language: str, wanted: list[str]) -> TutorVoice | None:
    """The student's choice for this language, or its default. None when there is no such voice.
    A source's language can have a region the voices do not ("pt-BR")."""
    voices = available_voices()
    speaking = [v for v in voices if v.language == language] or [v for v in voices if v.language == language.split("-")[0]]
    return next((voice for voice in speaking if voice.id in wanted), speaking[0] if speaking else None)
