"""Abstract interface and shared types for Neural Text-to-Speech providers."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass


@dataclass(frozen=True)
class TTSRequest:
    text: str
    language: str = "en"
    rate: float = 1.0
    # A voice of `provider`; other providers then speak with their own.
    voice: str | None = None
    provider: str | None = None
    # Who speaks, and with which voice, when that provider cannot: (provider, voice).
    backup: tuple[str, str] | None = None
    style: str | None = None


@dataclass(frozen=True)
class TTSResult:
    audio: bytes
    media_type: str = "audio/mpeg"
    provider: str = ""
    voice: str = ""


class TTSProviderError(RuntimeError):
    def __init__(self, message: str, *, provider: str, status_code: int | None = None, retryable: bool = True):
        super().__init__(message)
        self.provider = provider
        self.status_code = status_code
        self.retryable = retryable


class TTSNotConfiguredError(RuntimeError):
    """Raised when no TTS provider is configured or enabled."""


class TTSProvider(ABC):
    name: str = ""

    @abstractmethod
    def is_configured(self) -> bool:
        """Whether this provider can serve requests in the current environment."""

    @abstractmethod
    async def synthesize(self, req: TTSRequest) -> TTSResult:
        """Synthesize speech audio bytes for `req`."""
