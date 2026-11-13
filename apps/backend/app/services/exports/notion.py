import re
from collections.abc import Iterator

import httpx

from app.config.settings import settings
from app.schemas.exports import NotionExportRequest

NOTION_API_URL = "https://api.notion.com/v1"
NOTION_TEXT_LIMIT = 1_800
NOTION_CHILDREN_LIMIT = 100


class NotionExportError(Exception):
    pass


def _text_chunks(text: str) -> Iterator[str]:
    cleaned = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    cleaned = cleaned.replace("**", "").replace("__", "").strip()
    for offset in range(0, len(cleaned), NOTION_TEXT_LIMIT):
        yield cleaned[offset:offset + NOTION_TEXT_LIMIT]


def _block(block_type: str, text: str) -> list[dict[str, object]]:
    text_chunks = list(_text_chunks(text))
    if not text_chunks:
        return []
    return [
        {
            "object": "block",
            "type": block_type,
            block_type: {"rich_text": [{"type": "text", "text": {"content": chunk}} for chunk in text_chunks]},
        }
    ]


def _table_row(cells: list[str]) -> dict[str, object]:
    return {
        "object": "block",
        "type": "table_row",
        "table_row": {
            "cells": [
                [{"type": "text", "text": {"content": chunk}} for chunk in _text_chunks(cell)]
                for cell in cells
            ],
        },
    }


def markdown_to_notion_blocks(markdown: str) -> list[dict[str, object]]:
    lines = markdown.splitlines()
    blocks: list[dict[str, object]] = []
    index = 0
    while index < len(lines):
        line = lines[index].strip()
        next_line = lines[index + 1].strip() if index + 1 < len(lines) else ""
        if not line:
            index += 1
            continue

        callout = re.match(r"^>\s*\[!(abstract|tip|summary|info|example)\]\s*(.*)$", line, re.IGNORECASE)
        if callout:
            title = callout[2].strip()
            body_lines = []
            index += 1
            while index < len(lines) and lines[index].lstrip().startswith(">"):
                body_lines.append(re.sub(r"^\s*>\s?", "", lines[index]).strip())
                index += 1
            content = " ".join(part for part in [title, *body_lines] if part)
            chunks = list(_text_chunks(content))
            if chunks:
                blocks.append({
                    "object": "block",
                    "type": "callout",
                    "callout": {
                        "rich_text": [{"type": "text", "text": {"content": chunk}} for chunk in chunks],
                        "icon": {"type": "emoji", "emoji": "💡" if callout[1].lower() == "tip" else "📝"},
                    },
                })
            continue

        if "|" in line and next_line and all(re.fullmatch(r":?-{3,}:?", cell.strip()) for cell in next_line.strip("|").split("|")):
            header = [cell.strip() for cell in line.strip("|").split("|")]
            rows = []
            index += 2
            while index < len(lines) and "|" in lines[index]:
                cells = [cell.strip() for cell in lines[index].strip().strip("|").split("|")]
                if len(cells) == len(header):
                    rows.append(_table_row(cells))
                index += 1
            if header and rows:
                blocks.append({
                    "object": "block",
                    "type": "table",
                    "table": {
                        "table_width": len(header),
                        "has_column_header": True,
                        "has_row_header": False,
                        "children": [_table_row(header), *rows],
                    },
                })
            continue

        heading = re.match(r"^(#{1,3})\s+(.+)$", line)
        if heading:
            blocks.extend(_block(f"heading_{len(heading[1])}", heading[2]))
        elif re.fullmatch(r"[-*_]{3,}", line):
            blocks.append({"object": "block", "type": "divider", "divider": {}})
        elif line.startswith("> "):
            blocks.extend(_block("quote", line[2:]))
        elif re.match(r"^[-*+]\s+", line):
            blocks.extend(_block("bulleted_list_item", re.sub(r"^[-*+]\s+", "", line)))
        elif re.match(r"^\d+[.)]\s+", line):
            blocks.extend(_block("numbered_list_item", re.sub(r"^\d+[.)]\s+", "", line)))
        else:
            blocks.extend(_block("paragraph", line))
        index += 1
    return blocks


async def export_to_notion(request: NotionExportRequest) -> dict[str, str]:
    if not settings.notion_api_key or not settings.notion_parent_page_id:
        raise NotionExportError(
            "Configure NOTION_API_KEY and NOTION_PARENT_PAGE_ID in apps/backend/.env, then restart the API."
        )

    headers = {
        "Authorization": f"Bearer {settings.notion_api_key}",
        "Notion-Version": settings.notion_api_version,
        "Content-Type": "application/json",
    }
    content_blocks = [{
        "object": "block",
        "type": "bookmark",
        "bookmark": {"url": str(request.source_url)},
    }, *markdown_to_notion_blocks(request.content)]
    first_batch = content_blocks[:NOTION_CHILDREN_LIMIT]
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(60, connect=15)) as client:
            folder_id = await _get_noetix_folder(client, headers)
            page_payload = {
                "parent": {"page_id": folder_id},
                "properties": {"title": {"title": [{"type": "text", "text": {"content": request.title}}]}},
                "children": first_batch,
            }
            response = await client.post(f"{NOTION_API_URL}/pages", headers=headers, json=page_payload)
            if response.is_error:
                raise NotionExportError(_notion_error_message(response))
            page = response.json()
            page_id = page["id"]
            for offset in range(NOTION_CHILDREN_LIMIT, len(content_blocks), NOTION_CHILDREN_LIMIT):
                children = content_blocks[offset:offset + NOTION_CHILDREN_LIMIT]
                append_response = await client.patch(
                    f"{NOTION_API_URL}/blocks/{page_id}/children",
                    headers=headers,
                    json={"children": children},
                )
                if append_response.is_error:
                    raise NotionExportError(
                        f"The Notion page was created, but some content could not be added: {_notion_error_message(append_response)}"
                    )
            return {"page_id": page_id, "page_url": page["url"], "title": request.title}
    except httpx.HTTPError as error:
        raise NotionExportError(f"Could not connect to Notion: {error}") from error


def _notion_error_message(response: httpx.Response) -> str:
    try:
        detail = response.json().get("message")
    except ValueError:
        detail = None
    return str(detail or f"Notion returned HTTP {response.status_code}.")


def _title_from_page(page: dict[str, object]) -> str:
    properties = page.get("properties", {})
    if not isinstance(properties, dict):
        return ""
    for prop in properties.values():
        if isinstance(prop, dict) and prop.get("type") == "title":
            title_parts = prop.get("title", [])
            if isinstance(title_parts, list):
                return "".join(str(part.get("plain_text", "")) for part in title_parts if isinstance(part, dict))
    return ""


async def _get_noetix_folder(client: httpx.AsyncClient, headers: dict[str, str]) -> str:
    """Find or create a Noetix child page under the configured Notion page."""
    root_id = settings.notion_parent_page_id
    assert root_id is not None
    root_response = await client.get(f"{NOTION_API_URL}/pages/{root_id}", headers=headers)
    if root_response.is_error:
        raise NotionExportError(_notion_error_message(root_response))
    if _title_from_page(root_response.json()).strip().casefold() == "noetix":
        return root_id

    cursor: str | None = None
    while True:
        params = {"page_size": 100}
        if cursor:
            params["start_cursor"] = cursor
        children_response = await client.get(
            f"{NOTION_API_URL}/blocks/{root_id}/children", headers=headers, params=params
        )
        if children_response.is_error:
            raise NotionExportError(_notion_error_message(children_response))
        payload = children_response.json()
        for child in payload.get("results", []):
            if child.get("type") == "child_page" and str(child.get("child_page", {}).get("title", "")).strip().casefold() == "noetix":
                return str(child["id"])
        if not payload.get("has_more"):
            break
        cursor = payload.get("next_cursor")

    folder_response = await client.post(
        f"{NOTION_API_URL}/pages",
        headers=headers,
        json={
            "parent": {"page_id": root_id},
            "properties": {"title": {"title": [{"type": "text", "text": {"content": "Noetix"}}]}},
        },
    )
    if folder_response.is_error:
        raise NotionExportError(_notion_error_message(folder_response))
    return str(folder_response.json()["id"])
