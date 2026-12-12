"""Unit tests for the extensible Neural TTS system and /whiteboard/tts endpoint."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.auth.security import AuthenticatedUser, get_current_user
from app.config.settings import settings
from app.main import app
from app.services.board_voice import voice_key
from app.services.tts import (
    TTSNotConfiguredError,
    TTSProvider,
    TTSProviderError,
    TTSRequest,
    TTSResult,
    clear_tts_cache,
    register_provider,
    resolve_providers,
    synthesize_speech,
)
from app.services.tts.catalog import VOICES, available_voices, voice_for
from app.services.tts import factory as factory_mod
from app.services.tts.factory import PROVIDERS
from app.services.tts.pronunciation import recording_name, spoken
from app.services.tts.providers import cartesia as cartesia_mod
from app.services.tts.providers import edge as edge_mod
from app.services.tts.providers import elevenlabs as elevenlabs_mod
from app.services.tts.providers import openai_tts as openai_mod
from app.services.tts.voices import build_ssml, microsoft_voice_for, rate_to_percent


@pytest.fixture(autouse=True)
def _reset_tts_state():
    clear_tts_cache()
    cartesia_mod.clear_discovered_voices()
    orig_providers = dict(PROVIDERS)
    yield
    clear_tts_cache()
    cartesia_mod.clear_discovered_voices()
    PROVIDERS.clear()
    PROVIDERS.update(orig_providers)


# ─────────────────────────── voices & SSML ───────────────────────────


@pytest.mark.parametrize(
    ("lang", "expected_voice"),
    [
        ("ar-EG", "ar-EG-ShakirNeural"),
        ("ar-SA", "ar-SA-HamedNeural"),
        ("ar", "ar-SA-HamedNeural"),
        ("en", "en-US-AndrewMultilingualNeural"),
        ("es", "es-ES-AlvaroNeural"),
        ("fr", "fr-FR-HenriNeural"),
        ("de", "de-DE-ConradNeural"),
        ("pt", "pt-BR-AntonioNeural"),
        ("hi", "hi-IN-MadhurNeural"),
        ("ja", "ja-JP-KeitaNeural"),
        ("ko", "ko-KR-InJoonNeural"),
        ("zh", "zh-CN-YunxiNeural"),
        ("unknown-xx", "en-US-AndrewMultilingualNeural"),
    ],
)
def test_microsoft_voice_for_covers_all_supported_languages(lang, expected_voice):
    voice, xml_lang = microsoft_voice_for(lang)
    assert voice == expected_voice
    assert "-" in xml_lang


def test_rate_to_percent_and_ssml_escape():
    assert rate_to_percent(1.0) == "+0%"
    assert rate_to_percent(1.25) == "+25%"
    assert rate_to_percent(0.75) == "-25%"
    assert rate_to_percent(5.0) == "+80%"

    ssml = build_ssml('1 < 2 & "x" > 0', voice="ar-EG-ShakirNeural", xml_lang="ar-EG", rate=1.1)
    assert 'xml:lang="ar-EG"' in ssml
    assert 'name="ar-EG-ShakirNeural"' in ssml
    assert 'rate="+10%"' in ssml
    assert "1 &lt; 2 &amp;" in ssml


# ─────────────────────────── provider resolution ───────────────────────────


def test_resolve_providers_respects_environment_and_priority(monkeypatch):
    class CustomTTS(TTSProvider):
        name = "custom"

        def is_configured(self) -> bool:
            return True

        async def synthesize(self, req: TTSRequest) -> TTSResult:
            return TTSResult(audio=b"CUSTOM", provider=self.name, voice="c1")

    register_provider("custom", CustomTTS)
    monkeypatch.setattr(settings, "tts_provider", "auto")
    monkeypatch.setattr(settings, "tts_fallback_provider", None)
    monkeypatch.setattr(settings, "cartesia_api_key", "ct-key")
    monkeypatch.setattr(settings, "openai_api_key", "oa-key")
    monkeypatch.setattr(edge_mod.EdgeTTSProvider, "is_configured", lambda _self: True)

    monkeypatch.setattr(settings, "environment", "development")
    assert [p.name for p in resolve_providers()] == ["cartesia", "openai", "edge"]

    monkeypatch.setattr(settings, "environment", "production")
    assert [p.name for p in resolve_providers()] == ["cartesia", "openai"]

    monkeypatch.setattr(settings, "tts_provider", "none")
    assert resolve_providers() == []

    monkeypatch.setattr(settings, "tts_provider", "custom")
    monkeypatch.setattr(settings, "tts_fallback_provider", "openai")
    assert [p.name for p in resolve_providers()] == ["custom", "openai"]


def test_register_custom_provider(monkeypatch):
    class CustomTTS(TTSProvider):
        name = "elevenlabs"

        def is_configured(self) -> bool:
            return True

        async def synthesize(self, req: TTSRequest) -> TTSResult:
            return TTSResult(audio=b"MP3-CUSTOM", provider=self.name, voice="custom-v1")

    register_provider("elevenlabs", CustomTTS)
    monkeypatch.setattr(settings, "tts_provider", "elevenlabs")
    monkeypatch.setattr(settings, "tts_fallback_provider", None)
    assert [p.name for p in resolve_providers()] == ["elevenlabs"]


# ─────────────────────────── Cartesia & OpenAI HTTP ───────────────────────────


@pytest.mark.asyncio
async def test_cartesia_provider_sends_sonic_payload_and_returns_mp3(monkeypatch):
    captured = {}

    class FakeClient:
        async def post(self, url, *, json, headers):
            captured["url"] = url
            captured["json"] = json
            captured["headers"] = headers
            return SimpleNamespace(status_code=200, content=b"ID3-CARTESIA-MP3")

    monkeypatch.setattr(settings, "cartesia_api_key", "ct-secret")
    monkeypatch.setattr(settings, "cartesia_api_base", "https://api.cartesia.ai")
    monkeypatch.setattr(settings, "cartesia_api_version", "2026-08-14")
    monkeypatch.setattr(settings, "cartesia_model_id", "sonic-3")
    monkeypatch.setattr(settings, "cartesia_voices", {"ar-eg": "voice-ar-eg-uuid"})
    monkeypatch.setattr(cartesia_mod, "shared_client", lambda *_args, **_kwargs: FakeClient())

    provider = cartesia_mod.CartesiaTTSProvider()
    res = await provider.synthesize(TTSRequest(text="أهلاً بيك", language="ar-EG", rate=1.8))
    assert res.audio == b"ID3-CARTESIA-MP3"
    assert res.provider == "cartesia"
    assert res.voice == "voice-ar-eg-uuid"
    assert captured["url"] == "https://api.cartesia.ai/tts/bytes"
    assert captured["headers"]["Authorization"] == "Bearer ct-secret"
    assert captured["headers"]["Cartesia-Version"] == "2026-08-14"
    assert captured["json"]["model_id"] == "sonic-3"
    assert captured["json"]["language"] == "ar"
    assert captured["json"]["voice"] == {"mode": "id", "id": "voice-ar-eg-uuid"}
    assert captured["json"]["output_format"]["container"] == "mp3"
    assert captured["json"]["generation_config"]["speed"] == 1.5


@pytest.mark.asyncio
async def test_cartesia_live_discovery_and_curated_voices(monkeypatch):
    get_calls: list[str] = []
    post_voices: list[str] = []

    class FakeClient:
        async def get(self, url, *, headers):
            get_calls.append(url)
            if "language=ar" in url:
                return SimpleNamespace(
                    status_code=200,
                    json=lambda: {
                        "data": [
                            {"id": "other-uuid", "name": "Omar"},
                            {"id": "saudi-uuid", "name": "Hamed Saudi"},
                        ]
                    },
                )
            return SimpleNamespace(status_code=200, json=lambda: {"data": []})

        async def post(self, url, *, json, headers):
            post_voices.append(json["voice"]["id"])
            return SimpleNamespace(status_code=200, content=b"ID3-CARTESIA-MP3")

    monkeypatch.setattr(settings, "cartesia_api_key", "ct-secret")
    monkeypatch.setattr(settings, "cartesia_api_base", "https://api.cartesia.ai")
    monkeypatch.setattr(settings, "cartesia_voices", {})
    monkeypatch.setattr(cartesia_mod, "shared_client", lambda *_args, **_kwargs: FakeClient())

    provider = cartesia_mod.CartesiaTTSProvider()
    # Curated languages resolve directly without calling /voices
    for lang, expected in (
        ("ar", "f9f9f472-6247-4403-9abe-616f7c407c63"),
        ("ar-EG", "f9f9f472-6247-4403-9abe-616f7c407c63"),
        ("ar-SA", "f9f9f472-6247-4403-9abe-616f7c407c63"),
        ("en", "30894953-bcce-41fe-892c-15ce19c843ff"),
        ("es", "a7beff01-8f8b-4809-bfe6-e2166e57e0c2"),
        ("fr", "d9f4af15-c402-4f50-bbda-d8823d028d6a"),
        ("de", "57a3a9e0-a91c-4c94-a2bb-e6cbab3ae649"),
        ("pt", "cb2694c3-715f-4da9-99f3-1c974fff2928"),
        ("hi", "cb9c954d-bcaa-43ed-82bf-aeb5e88a3cb5"),
        ("ja", "14c639be-eccb-447c-949e-112bd6dd326a"),
        ("ko", "1a602be4-3b57-4bef-a270-dfa5efed0541"),
        ("zh", "c59c247b-6aa9-4ab6-91f9-9eabea7dc69e"),
    ):
        res = await provider.synthesize(TTSRequest(text="hi", language=lang))
        assert res.voice == expected
    assert get_calls == []

    # When curated map is cleared, Saudi Arabic discovers & caches a Saudi voice, and unknown falls back
    monkeypatch.setattr(cartesia_mod, "CURATED_NATIVE_VOICES", {})
    r1 = await provider.synthesize(TTSRequest(text="أهلاً", language="ar-SA"))
    r2 = await provider.synthesize(TTSRequest(text="هلا", language="ar-SA"))
    assert r1.voice == "saudi-uuid"
    assert r2.voice == "saudi-uuid"
    assert len(get_calls) == 1

    # Language with empty /voices list falls back to DEFAULT_CARTESIA_VOICES or DEFAULT_CARTESIA_VOICE_ID
    r_ja = await provider.synthesize(TTSRequest(text="こんにちは", language="ja"))
    assert r_ja.voice == "14c639be-eccb-447c-949e-112bd6dd326a"
    r_unknown = await provider.synthesize(TTSRequest(text="hello", language="xx"))
    assert r_unknown.voice == cartesia_mod.DEFAULT_CARTESIA_VOICE_ID


@pytest.mark.asyncio
async def test_openai_provider_sends_gpt4o_mini_tts_payload(monkeypatch):
    captured = {}

    class FakeClient:
        async def post(self, url, *, json, headers):
            captured["url"] = url
            captured["json"] = json
            captured["headers"] = headers
            return SimpleNamespace(status_code=200, content=b"ID3-OPENAI-MP3")

    monkeypatch.setattr(settings, "openai_api_key", "sk-test")
    monkeypatch.setattr(settings, "openai_tts_base", "https://api.openai.com/v1")
    monkeypatch.setattr(settings, "openai_tts_model", "gpt-4o-mini-tts")
    monkeypatch.setattr(settings, "openai_tts_voice", "coral")
    monkeypatch.setattr(openai_mod, "shared_client", lambda *_args, **_kwargs: FakeClient())

    provider = openai_mod.OpenAITTSProvider()
    res = await provider.synthesize(TTSRequest(text="أهلاً بيك", language="ar-EG", rate=1.0, style="simple"))
    assert res.audio == b"ID3-OPENAI-MP3"
    assert res.provider == "openai"
    assert captured["url"] == "https://api.openai.com/v1/audio/speech"
    assert captured["json"]["model"] == "gpt-4o-mini-tts"
    assert captured["json"]["voice"] == "coral"
    assert "Egyptian Arabic" in captured["json"]["instructions"]


# ─────────────────────────── cache & fallback ───────────────────────────


@pytest.mark.asyncio
async def test_synthesize_speech_caches_results_and_falls_back_on_error(monkeypatch):
    calls = {"primary": 0, "fallback": 0}

    class BrokenPrimary(TTSProvider):
        name = "primary"

        def is_configured(self) -> bool:
            return True

        async def synthesize(self, req: TTSRequest) -> TTSResult:
            calls["primary"] += 1
            raise TTSProviderError("rate limited", provider=self.name, status_code=429, retryable=True)

    class WorkingFallback(TTSProvider):
        name = "backup"

        def is_configured(self) -> bool:
            return True

        async def synthesize(self, req: TTSRequest) -> TTSResult:
            calls["fallback"] += 1
            return TTSResult(audio=b"BACKUP-MP3", provider=self.name, voice="v1")

    register_provider("primary", BrokenPrimary)
    register_provider("backup", WorkingFallback)
    monkeypatch.setattr(settings, "tts_provider", "primary")
    monkeypatch.setattr(settings, "tts_fallback_provider", "backup")

    req = TTSRequest(text="Hello board", language="en", rate=1.0)
    first = await synthesize_speech(req)
    second = await synthesize_speech(req)
    assert first.audio == b"BACKUP-MP3"
    assert second.audio == b"BACKUP-MP3"
    assert calls["primary"] == 2
    assert calls["fallback"] == 1


# ─────────────────────────── route ───────────────────────────


def test_whiteboard_tts_route_returns_audio_and_503_when_unconfigured(monkeypatch):
    from app.routes import whiteboard as wb_route

    user_id = uuid4()
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
        id=user_id, claims={"email": "t@noetixhub.com"}, access_token="tok"
    )

    async def ok_tts(_req: TTSRequest):
        return TTSResult(audio=b"MP3DATA", media_type="audio/mpeg", provider="openai", voice="coral")

    played: list[str] = []

    async def count(key: str):
        played.append(key)

    monkeypatch.setattr(wb_route, "synthesize_speech", ok_tts)
    monkeypatch.setattr(wb_route, "limit_board_voice", count)
    client = TestClient(app)
    key = voice_key(user_id, "أهلاً")
    refused = client.post("/api/v1/whiteboard/tts", json={"text": "anything I like", "key": key, "language": "en"})
    assert refused.status_code == 403
    assert played == []
    resp = client.post("/api/v1/whiteboard/tts", json={"text": "أهلاً", "key": key, "language": "ar-EG", "rate": 1.0})
    assert played == [key]
    assert resp.status_code == 200
    assert resp.content == b"MP3DATA"
    assert resp.headers["content-type"].startswith("audio/mpeg")
    assert resp.headers["x-noetix-tts-provider"] == "openai"
    assert resp.headers["x-noetix-tts-voice"] == "coral"

    async def missing_tts(_req: TTSRequest):
        raise TTSNotConfiguredError("none")

    monkeypatch.setattr(wb_route, "synthesize_speech", missing_tts)
    resp_503 = client.post("/api/v1/whiteboard/tts", json={"text": "Hello", "key": voice_key(user_id, "Hello"), "language": "en"})
    assert resp_503.status_code == 503


# ─────────────────────────── the tutor's voices ───────────────────────────


@pytest.fixture
def voices_on(monkeypatch):
    monkeypatch.setattr(settings, "tts_provider", "auto")
    monkeypatch.setattr(settings, "tts_fallback_provider", None)
    monkeypatch.setattr(settings, "environment", "production")
    monkeypatch.setattr(settings, "cartesia_api_key", "ct")
    monkeypatch.setattr(settings, "elevenlabs_api_key", "el")
    monkeypatch.setattr(settings, "openai_api_key", None)
    clear_tts_cache()


def test_every_voice_has_its_own_id_and_every_language_a_default(voices_on):
    assert len({v.id for v in VOICES}) == len(VOICES)
    for language in {v.language for v in VOICES}:
        assert voice_for(language, []).language == language
    assert voice_for("ar-EG", []).id == "sattar"
    assert voice_for("en", ["sattar", "lauren"]).id == "lauren"  # the choice for this language
    assert voice_for("en", ["gone"]).id == "parker"
    assert voice_for("pt-BR", []).language == "pt"
    assert voice_for("it", []) is None


def test_egyptian_needs_elevenlabs_and_no_voices_when_speech_is_off(voices_on, monkeypatch):
    monkeypatch.setattr(settings, "elevenlabs_api_key", "")
    assert voice_for("ar-EG", []) is None and voice_for("ar-SA", []).id == "raed"
    monkeypatch.setattr(settings, "elevenlabs_api_key", "el")
    monkeypatch.setattr(settings, "tts_provider", "none")
    assert available_voices() == []


@pytest.mark.asyncio
async def test_elevenlabs_speaks_egyptian_and_another_provider_steps_in_with_its_own_voice(voices_on, monkeypatch):
    calls: list[tuple[str, dict, dict]] = []
    status = 200

    class ElevenClient:
        async def post(self, url, *, params, json, headers):
            calls.append((url, json, headers))
            return SimpleNamespace(status_code=status, content=b"EGYPT", json=lambda: {"detail": {"code": "quota_exceeded"}})

    class CartesiaClient:
        async def post(self, url, *, json, headers):
            calls.append((url, json, headers))
            return SimpleNamespace(status_code=200, content=b"SAUDI")

    monkeypatch.setattr(elevenlabs_mod, "shared_client", lambda *_a, **_k: ElevenClient())
    monkeypatch.setattr(cartesia_mod, "shared_client", lambda *_a, **_k: CartesiaClient())
    sattar = voice_for("ar-EG", [])

    def ask(text):
        return TTSRequest(text=text, language="ar-EG", voice=sattar.provider_voice, provider=sattar.provider)

    result = await synthesize_speech(ask("إزيك"))
    url, body, headers = calls[-1]
    assert (result.audio, result.provider) == (b"EGYPT", "elevenlabs")
    assert url.endswith(sattar.provider_voice) and headers["xi-api-key"] == "el"
    assert body == {"text": "إزيك", "model_id": settings.elevenlabs_model_id, "language_code": "ar"}

    status = 401
    result = await synthesize_speech(ask("عامل إيه"))
    assert (result.audio, result.provider) == (b"SAUDI", "cartesia")
    assert calls[-1][1]["voice"]["id"] != sattar.provider_voice


@pytest.mark.asyncio
async def test_elevenlabs_waits_for_a_place_instead_of_changing_the_voice(voices_on, monkeypatch):
    running = most = 0
    answers = [429, 200]

    class BusyClient:
        async def post(self, _url, **_kwargs):
            nonlocal running, most
            running += 1
            most = max(most, running)
            await asyncio.sleep(0.01)
            running -= 1
            return SimpleNamespace(status_code=answers.pop(0) if answers else 200, content=b"EGYPT")

    monkeypatch.setattr(elevenlabs_mod, "shared_client", lambda *_a, **_k: BusyClient())
    monkeypatch.setattr(elevenlabs_mod, "_turns", asyncio.Semaphore(3))
    monkeypatch.setattr(elevenlabs_mod, "BUSY_WAITS", (0, 0))
    sattar = voice_for("ar-EG", [])
    results = await asyncio.gather(*(
        synthesize_speech(TTSRequest(text=f"جملة {n}", language="ar-EG", voice=sattar.provider_voice, provider="elevenlabs"))
        for n in range(8)
    ))
    assert {result.provider for result in results} == {"elevenlabs"} and most == 3


@pytest.mark.parametrize(
    ("written", "said"),
    [
        ("الـ RAG بيجيب مرجع، وRAG بيرد", "الـ rag بيجيب مرجع، وrag بيرد"),
        ("RAG-based GANs, and LoRA.", "rag-based gans, and lora."),
        ("The API runs SQL on a GPU", "The API runs SQL on a GPU"),
        ("DRAM, STORAGE and Rest", "DRAM, STORAGE and Rest"),
    ],
)
def test_names_said_as_words_are_not_spelled_out(written, said):
    assert spoken(written) == said


@pytest.mark.asyncio
async def test_every_voice_is_given_the_spoken_form(voices_on, monkeypatch):
    sent = []

    class Client:
        async def post(self, _url, *, json, **_kwargs):
            sent.append(json["text"])
            return SimpleNamespace(status_code=200, content=b"EGYPT")

    monkeypatch.setattr(elevenlabs_mod, "shared_client", lambda *_a, **_k: Client())
    sattar = voice_for("ar-EG", [])
    await synthesize_speech(TTSRequest(text="يعني RAG بيدور", language="ar-EG", voice=sattar.provider_voice, provider="elevenlabs"))
    assert sent == ["يعني rag بيدور"]


def test_a_recording_that_spelled_a_word_out_is_made_again():
    assert recording_name("k", "So this is RAG") != "k"
    assert recording_name("k", "So this is an API") == "k"


# ─────────────────────────── when a provider cannot speak ───────────────────────────


@pytest.fixture
def two_providers(voices_on, monkeypatch):
    """Both providers, answering with what `answers` holds; `asked` is who was asked for which voice."""
    answers = {"cartesia": 200, "elevenlabs": 200}
    asked: list[tuple[str, str]] = []

    class Cartesia:
        async def post(self, _url, *, json, **_kwargs):
            asked.append(("cartesia", json["voice"]["id"]))
            return SimpleNamespace(status_code=answers["cartesia"], content=b"C")

    class Eleven:
        async def post(self, url, **_kwargs):
            asked.append(("elevenlabs", url.rsplit("/", 1)[1]))
            return SimpleNamespace(status_code=answers["elevenlabs"], content=b"E", json=lambda: {"detail": {"code": "quota_exceeded"}})

    monkeypatch.setattr(cartesia_mod, "shared_client", lambda *_a, **_k: Cartesia())
    monkeypatch.setattr(elevenlabs_mod, "shared_client", lambda *_a, **_k: Eleven())
    monkeypatch.setattr(cartesia_mod, "BUSY_WAITS", (0, 0))
    monkeypatch.setattr(elevenlabs_mod, "BUSY_WAITS", (0,))
    return answers, asked


def _say(voice, text):
    return synthesize_speech(TTSRequest(
        text=text, language=voice.language, voice=voice.provider_voice, provider=voice.provider, backup=voice.backup))


@pytest.mark.asyncio
@pytest.mark.parametrize("voice", VOICES, ids=lambda v: v.id)
async def test_every_voice_has_a_stand_in_at_the_other_provider(two_providers, voice):
    answers, asked = two_providers
    other = "elevenlabs" if voice.provider == "cartesia" else "cartesia"
    answers[voice.provider] = 402 if voice.provider == "cartesia" else 401  # how each says it has no credit
    assert (await _say(voice, "one")).provider == other
    assert (await _say(voice, "two")).provider == other
    # The empty one is asked once, not before every sentence.
    assert asked == [(voice.provider, voice.provider_voice), (other, voice.backup_voice), (other, voice.backup_voice)]


def test_a_stand_in_is_never_another_gender():
    by_voice = {v.provider_voice: v for v in VOICES}
    for voice in VOICES:
        if voice.backup_voice in by_voice:
            assert by_voice[voice.backup_voice].gender == voice.gender


@pytest.mark.asyncio
async def test_the_own_voice_is_back_after_the_rest_and_busy_is_not_down(two_providers, monkeypatch):
    answers, asked = two_providers
    parker = voice_for("en", [])
    answers["cartesia"] = 429
    assert (await _say(parker, "busy")).provider == "elevenlabs"
    answers["cartesia"] = 200
    assert (await _say(parker, "free again")).provider == "cartesia"
    answers["cartesia"] = 402
    assert (await _say(parker, "empty")).provider == "elevenlabs"
    answers["cartesia"] = 200
    assert (await _say(parker, "resting")).provider == "elevenlabs"
    now = factory_mod.time.monotonic()
    monkeypatch.setattr(factory_mod, "time", SimpleNamespace(monotonic=lambda: now + 601))
    assert (await _say(parker, "topped up")).provider == "cartesia"


@pytest.mark.asyncio
async def test_a_resting_provider_is_still_asked_when_the_other_fails(two_providers):
    answers, _ = two_providers
    parker = voice_for("en", [])
    answers["cartesia"] = 500
    assert (await _say(parker, "one")).provider == "elevenlabs"
    answers.update(cartesia=200, elevenlabs=500)
    assert (await _say(parker, "two")).provider == "cartesia"
