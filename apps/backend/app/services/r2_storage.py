"""Cloudflare R2 (S3-compatible) presigned URLs and object lifecycle helpers.

Uses pure-Python AWS Signature Version 4 with `httpx.AsyncClient` so FastAPI routes stay
fully non-blocking with zero extra SDK dependencies. PDF bytes travel directly between the
browser and R2 — never through the API server's RAM or bandwidth.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import html
import logging
import re
from datetime import datetime, timezone
from urllib.parse import quote, urlencode, urlparse
from uuid import UUID

import httpx

from app.config.settings import settings
from app.utils.http import shared_client

logger = logging.getLogger(__name__)

MAX_PDF_CLOUD_FILE_BYTES = 150 * 1024 * 1024  # 150 MB
_R2_REGION = "auto"
_R2_SERVICE = "s3"
_UNSIGNED_PAYLOAD = "UNSIGNED-PAYLOAD"
_EMPTY_SHA256 = hashlib.sha256(b"").hexdigest()


class R2StorageError(RuntimeError):
    """Raised when R2 is unconfigured or rejects a server-side request."""


def is_r2_configured() -> bool:
    return settings.r2_configured


def pdf_storage_key(user_id: UUID, file_sha256: str) -> str:
    """Deterministic per-user object key for a PDF's SHA-256 content hash."""
    return f"pdfs/{user_id}/{file_sha256.lower()}.pdf"


def _endpoint() -> tuple[str, str, str]:
    """Return `(scheme, netloc, base_path)` for the configured R2 endpoint."""
    raw = (settings.r2_endpoint_url or "").strip().rstrip("/")
    if not raw:
        if not settings.r2_account_id:
            raise R2StorageError("Cloudflare R2 is not configured.")
        raw = f"https://{settings.r2_account_id}.r2.cloudflarestorage.com"
    parsed = urlparse(raw)
    if not parsed.scheme or not parsed.netloc:
        raise R2StorageError("Invalid R2 endpoint URL.")
    return parsed.scheme, parsed.netloc, parsed.path.rstrip("/")


def _hmac_sha256(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()


def _signing_key(secret_key: str, date_stamp: str) -> bytes:
    k_date = _hmac_sha256(f"AWS4{secret_key}".encode("utf-8"), date_stamp)
    k_region = _hmac_sha256(k_date, _R2_REGION)
    k_service = _hmac_sha256(k_region, _R2_SERVICE)
    return _hmac_sha256(k_service, "aws4_request")


def _canonical_uri(base_path: str, bucket: str, key: str) -> str:
    encoded_bucket = quote(bucket, safe="")
    encoded_key = quote(key.lstrip("/"), safe="/-_.~")
    prefix = f"{base_path}/" if base_path else "/"
    return f"{prefix}{encoded_bucket}/{encoded_key}"


def presign_url(
    method: str,
    key: str,
    *,
    ttl_seconds: int | None = None,
    now: datetime | None = None,
) -> tuple[str, int]:
    """Generate an AWS SigV4 presigned URL for `PUT` or `GET` against Cloudflare R2."""
    if not is_r2_configured():
        raise R2StorageError("Cloudflare R2 is not configured.")

    scheme, netloc, base_path = _endpoint()
    bucket = settings.r2_bucket_name or ""
    access_key = settings.r2_access_key_id or ""
    secret_key = settings.r2_secret_access_key or ""
    expires = int(ttl_seconds or settings.r2_presign_ttl_seconds)
    expires = max(60, min(expires, 3600))

    ts = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    amz_date = ts.strftime("%Y%m%dT%H%M%SZ")
    date_stamp = ts.strftime("%Y%m%d")
    credential_scope = f"{date_stamp}/{_R2_REGION}/{_R2_SERVICE}/aws4_request"

    canonical_uri = _canonical_uri(base_path, bucket, key)
    query_params = [
        ("X-Amz-Algorithm", "AWS4-HMAC-SHA256"),
        ("X-Amz-Credential", f"{access_key}/{credential_scope}"),
        ("X-Amz-Date", amz_date),
        ("X-Amz-Expires", str(expires)),
        ("X-Amz-SignedHeaders", "host"),
    ]
    canonical_query = urlencode(sorted(query_params), quote_via=quote)
    canonical_headers = f"host:{netloc}\n"
    canonical_request = "\n".join([
        method.upper(),
        canonical_uri,
        canonical_query,
        canonical_headers,
        "host",
        _UNSIGNED_PAYLOAD,
    ])
    string_to_sign = "\n".join([
        "AWS4-HMAC-SHA256",
        amz_date,
        credential_scope,
        hashlib.sha256(canonical_request.encode("utf-8")).hexdigest(),
    ])
    signature = hmac.new(
        _signing_key(secret_key, date_stamp),
        string_to_sign.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()

    url = f"{scheme}://{netloc}{canonical_uri}?{canonical_query}&X-Amz-Signature={signature}"
    return url, expires


def presign_put_pdf(key: str, *, ttl_seconds: int | None = None) -> tuple[str, int]:
    return presign_url("PUT", key, ttl_seconds=ttl_seconds)


def presign_get_pdf(key: str, *, ttl_seconds: int | None = None) -> tuple[str, int]:
    return presign_url("GET", key, ttl_seconds=ttl_seconds)


def _signed_headers(
    method: str,
    key: str,
    *,
    now: datetime | None = None,
    payload: bytes = b"",
    query: dict[str, str] | None = None,
) -> tuple[str, dict[str, str]]:
    """Build URL and SigV4 Authorization headers for a server-side request. An empty `key` is the
    bucket itself."""
    payload_sha256 = hashlib.sha256(payload).hexdigest() if payload else _EMPTY_SHA256
    canonical_query = urlencode(sorted((query or {}).items()), quote_via=quote, safe="-_.~")
    if not is_r2_configured():
        raise R2StorageError("Cloudflare R2 is not configured.")

    scheme, netloc, base_path = _endpoint()
    bucket = settings.r2_bucket_name or ""
    access_key = settings.r2_access_key_id or ""
    secret_key = settings.r2_secret_access_key or ""

    ts = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    amz_date = ts.strftime("%Y%m%dT%H%M%SZ")
    date_stamp = ts.strftime("%Y%m%d")
    credential_scope = f"{date_stamp}/{_R2_REGION}/{_R2_SERVICE}/aws4_request"

    canonical_uri = _canonical_uri(base_path, bucket, key)
    signed_headers = "host;x-amz-content-sha256;x-amz-date"
    canonical_headers = (
        f"host:{netloc}\n"
        f"x-amz-content-sha256:{payload_sha256}\n"
        f"x-amz-date:{amz_date}\n"
    )
    canonical_request = "\n".join([
        method.upper(),
        canonical_uri,
        canonical_query,
        canonical_headers,
        signed_headers,
        payload_sha256,
    ])
    string_to_sign = "\n".join([
        "AWS4-HMAC-SHA256",
        amz_date,
        credential_scope,
        hashlib.sha256(canonical_request.encode("utf-8")).hexdigest(),
    ])
    signature = hmac.new(
        _signing_key(secret_key, date_stamp),
        string_to_sign.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    authorization = (
        f"AWS4-HMAC-SHA256 Credential={access_key}/{credential_scope}, "
        f"SignedHeaders={signed_headers}, Signature={signature}"
    )
    url = f"{scheme}://{netloc}{canonical_uri}" + (f"?{canonical_query}" if canonical_query else "")
    headers = {
        "x-amz-content-sha256": payload_sha256,
        "x-amz-date": amz_date,
        "Authorization": authorization,
    }
    return url, headers


async def head_object(key: str) -> int | None:
    """Return the stored object's size in bytes, or None if it does not exist in R2."""
    url, headers = _signed_headers("HEAD", key)
    async with httpx.AsyncClient(timeout=15.0) as client:
        response = await client.head(url, headers=headers)
    if response.status_code == 404:
        return None
    if response.status_code >= 400:
        raise R2StorageError(f"R2 HEAD failed with HTTP {response.status_code}.")
    length = response.headers.get("content-length")
    try:
        return int(length) if length is not None else 0
    except ValueError as error:
        raise R2StorageError("R2 returned an invalid Content-Length header.") from error


# Small files (a sentence of the whiteboard tutor's voice) do go through the API server.
_SMALL_FILE_TIMEOUT = httpx.Timeout(10.0, connect=3.0)
_DELETE_CONCURRENCY = 16


async def get_object(key: str) -> tuple[bytes, str] | None:
    """A small object and its media type, or None if it is not in R2."""
    url, headers = _signed_headers("GET", key)
    response = await shared_client("r2", timeout=_SMALL_FILE_TIMEOUT).get(url, headers=headers)
    if response.status_code == 404:
        return None
    if response.status_code != 200:
        raise R2StorageError(f"R2 GET failed with HTTP {response.status_code}.")
    return response.content, response.headers.get("content-type") or "application/octet-stream"


async def put_object(key: str, data: bytes, media_type: str) -> None:
    url, headers = _signed_headers("PUT", key, payload=data)
    response = await shared_client("r2", timeout=_SMALL_FILE_TIMEOUT).put(
        url, headers=headers | {"Content-Type": media_type}, content=data
    )
    if response.status_code not in (200, 201):
        raise R2StorageError(f"R2 PUT failed with HTTP {response.status_code}.")


async def delete_prefix(prefix: str) -> bool:
    """Delete every object under `prefix`. True when nothing is left, also when R2 is not in use."""
    if not is_r2_configured():
        return True
    limit = asyncio.Semaphore(_DELETE_CONCURRENCY)

    async def remove(key: str) -> bool:
        async with limit:
            return await delete_object(key)

    try:
        for _ in range(100):
            # Always the first page: what was on it before is deleted by now.
            url, headers = _signed_headers("GET", "", query={"list-type": "2", "prefix": prefix})
            response = await shared_client("r2", timeout=_SMALL_FILE_TIMEOUT).get(url, headers=headers)
            if response.status_code != 200:
                logger.warning("R2 LIST %s returned HTTP %s", prefix, response.status_code)
                return False
            keys = [html.unescape(key) for key in re.findall(r"<Key>(.*?)</Key>", response.text)]
            if not keys:
                return True
            if not all(await asyncio.gather(*(remove(key) for key in keys))):
                return False
        return False
    except (httpx.HTTPError, R2StorageError) as error:
        logger.warning("R2 LIST %s failed: %s", prefix, error)
        return False


async def delete_object(key: str) -> bool:
    """Best-effort delete of an object from R2. Returns True on 2xx/404, False on error."""
    if not is_r2_configured():
        return False
    try:
        url, headers = _signed_headers("DELETE", key)
        async with httpx.AsyncClient(timeout=15.0) as client:
            response = await client.delete(url, headers=headers)
        if response.status_code in (200, 204, 404):
            return True
        logger.warning("R2 DELETE %s returned HTTP %s", key, response.status_code)
        return False
    except Exception as error:
        logger.warning("R2 DELETE %s failed: %s", key, error)
        return False
