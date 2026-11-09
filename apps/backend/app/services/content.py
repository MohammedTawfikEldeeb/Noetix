from __future__ import annotations

import asyncio
import httpx
import trafilatura

from app.utils.errors import ContentError
from app.utils.url_validation import validate_public_url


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
