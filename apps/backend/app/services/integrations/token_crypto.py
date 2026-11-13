from __future__ import annotations

import base64
import os

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException

from app.config.settings import settings


def _cipher() -> AESGCM:
    encoded_key = settings.notion_token_encryption_key
    if not encoded_key:
        raise HTTPException(status_code=503, detail="Notion token encryption is not configured.")
    try:
        key = base64.urlsafe_b64decode(encoded_key + "=" * (-len(encoded_key) % 4))
    except ValueError as error:
        raise HTTPException(status_code=503, detail="Notion token encryption is not configured correctly.") from error
    if len(key) != 32:
        raise HTTPException(status_code=503, detail="NOTION_TOKEN_ENCRYPTION_KEY must encode 32 random bytes.")
    return AESGCM(key)


def encrypt_token(value: str) -> str:
    nonce = os.urandom(12)
    ciphertext = _cipher().encrypt(nonce, value.encode("utf-8"), b"noetix:notion:v1")
    packed = base64.urlsafe_b64encode(nonce + ciphertext).decode("ascii").rstrip("=")
    return f"v1:{packed}"


def decrypt_token(value: str) -> str:
    version, separator, packed = value.partition(":")
    if version != "v1" or not separator:
        raise HTTPException(status_code=503, detail="Stored Notion credentials use an unsupported encryption format.")
    raw = base64.urlsafe_b64decode(packed + "=" * (-len(packed) % 4))
    try:
        return _cipher().decrypt(raw[:12], raw[12:], b"noetix:notion:v1").decode("utf-8")
    except Exception as error:
        raise HTTPException(status_code=503, detail="Could not decrypt the stored Notion connection.") from error
