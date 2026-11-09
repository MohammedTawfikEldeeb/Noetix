from __future__ import annotations

import asyncio
import ipaddress
import socket
from urllib.parse import urlsplit

import httpx
import trafilatura


class ContentError(Exception):
    def __init__(self, code: str, message: str, status_code: int = 400, retryable: bool = False):
        self.code = code
        self.message = message
        self.status_code = status_code
        self.retryable = retryable


def validate_public_url(url: str) -> None:
    parsed = urlsplit(url)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ContentError("INVALID_URL", "Only public HTTP and HTTPS URLs are supported.")
    if parsed.username or parsed.password:
        raise ContentError("INVALID_URL", "URLs containing credentials are not allowed.")
    host = parsed.hostname.lower().rstrip(".")
    if host == "localhost" or host.endswith((".localhost", ".local", ".internal")):
        raise ContentError("UNSAFE_URL", "Private and local network addresses are not allowed.")
    try:
        addresses = {ipaddress.ip_address(host)}
    except ValueError:
        try:
            addresses = {ipaddress.ip_address(item[4][0]) for item in socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80), type=socket.SOCK_STREAM)}
        except socket.gaierror as exc:
            raise ContentError("HOST_NOT_FOUND", "The source host could not be resolved.") from exc
    if not addresses or any(not address.is_global for address in addresses):
        raise ContentError("UNSAFE_URL", "Private and local network addresses are not allowed.")


async def extract_webpage(url: str) -> dict[str, str | None]:
    validate_public_url(url)
    timeout = httpx.Timeout(15.0, connect=5.0)
    try:
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=False, headers={"User-Agent": "Noetix/0.1 (+https://noetix.app)"}) as client:
            response = await client.get(url)
    except httpx.TimeoutException as exc:
        raise ContentError("UPSTREAM_TIMEOUT", "The webpage took too long to respond.", 504, True) from exc
    except httpx.HTTPError as exc:
        raise ContentError("FETCH_FAILED", "Could not retrieve the webpage.", 502, True) from exc
    if response.is_redirect:
        raise ContentError("REDIRECT_NOT_ALLOWED", "The page redirected. Open the final URL and try again.")
    if response.status_code >= 400:
        raise ContentError("FETCH_FAILED", f"The webpage returned HTTP {response.status_code}.", 502, response.status_code >= 500)
    if "text/html" not in response.headers.get("content-type", "").lower():
        raise ContentError("UNSUPPORTED_CONTENT_TYPE", "The URL did not return an HTML webpage.")
    if len(response.content) > 5_000_000:
        raise ContentError("PAGE_TOO_LARGE", "The webpage is larger than the 5 MB limit.")
    html = response.text
    text = await asyncio.to_thread(trafilatura.extract, html, include_comments=False, include_tables=True, favor_precision=True)
    if not text or not text.strip():
        raise ContentError("NO_CONTENT", "No readable main content was found on this page.")
    title = trafilatura.extract_metadata(html)
    metadata_title = getattr(title, "title", None)
    author = getattr(title, "author", None)
    return {"title": metadata_title, "author": author, "content": text.strip()}
