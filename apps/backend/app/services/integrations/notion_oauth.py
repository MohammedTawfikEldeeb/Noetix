from __future__ import annotations

import httpx
from fastapi import HTTPException

from app.config.settings import settings
from app.utils.http import shared_client

NOTION_API = "https://api.notion.com/v1"


def build_authorize_url(state: str) -> str:
    if not settings.notion_client_id or not settings.notion_redirect_uri:
        raise HTTPException(status_code=503, detail="Notion OAuth is not configured.")
    from urllib.parse import urlencode

    return "https://api.notion.com/v1/oauth/authorize?" + urlencode({
        "client_id": settings.notion_client_id,
        "response_type": "code",
        "owner": "user",
        "redirect_uri": settings.notion_redirect_uri,
        "state": state,
    })


async def exchange_code(code: str) -> dict[str, object]:
    if not settings.notion_client_id or not settings.notion_client_secret or not settings.notion_redirect_uri:
        raise HTTPException(status_code=503, detail="Notion OAuth is not configured.")
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(15, connect=4)) as client:
            response = await client.post(
                f"{NOTION_API}/oauth/token",
                auth=(settings.notion_client_id, settings.notion_client_secret),
                headers={"Content-Type": "application/json"},
                json={"grant_type": "authorization_code", "code": code, "redirect_uri": settings.notion_redirect_uri},
            )
        if response.is_error:
            raise HTTPException(status_code=400, detail="Notion authorization could not be completed.")
        result = response.json()
        if not result.get("access_token") or not result.get("workspace_id"):
            raise HTTPException(status_code=502, detail="Notion returned an incomplete connection response.")
        return result
    except httpx.HTTPError as error:
        raise HTTPException(status_code=503, detail="Notion is temporarily unavailable.") from error


async def notion_request(token: str, method: str, path: str, *, payload: dict[str, object] | None = None, params: dict[str, str] | None = None) -> dict[str, object]:
    headers = {
        "Authorization": f"Bearer {token}",
        "Notion-Version": settings.notion_api_version,
        "Content-Type": "application/json",
    }
    try:
        client = shared_client("notion", timeout=httpx.Timeout(20, connect=5))
        response = await client.request(method, f"{NOTION_API}/{path.lstrip('/')}", headers=headers, json=payload, params=params)
        if response.is_error:
            message = "Notion rejected the request. Check that the destination is shared with the Noetix integration."
            raise HTTPException(status_code=502, detail=message)
        return response.json() if response.content else {}
    except httpx.HTTPError as error:
        raise HTTPException(status_code=503, detail="Notion is temporarily unavailable.") from error


def page_title(page: dict[str, object]) -> str:
    properties = page.get("properties")
    if not isinstance(properties, dict):
        return str(page.get("title", "Untitled"))
    for property_value in properties.values():
        if not isinstance(property_value, dict):
            continue
        title_items = property_value.get("title")
        if isinstance(title_items, list):
            return "".join(str(item.get("plain_text", "")) for item in title_items if isinstance(item, dict)) or "Untitled"
    return "Untitled"
