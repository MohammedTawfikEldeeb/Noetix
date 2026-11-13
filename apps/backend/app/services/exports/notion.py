import re
from collections.abc import Iterator

import httpx

from app.config.settings import settings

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


async def export_to_notion(*, title: str, source_url: str, content: str, token: str, parent_page_id: str) -> dict[str, str]:
    headers = {
        "Authorization": f"Bearer {token}",
        "Notion-Version": settings.notion_api_version,
        "Content-Type": "application/json",
    }
    content_blocks = [{
        "object": "block",
        "type": "bookmark",
        "bookmark": {"url": source_url},
    }, *markdown_to_notion_blocks(content)]
    first_batch = content_blocks[:NOTION_CHILDREN_LIMIT]
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(60, connect=15)) as client:
            page_payload = {
                "parent": {"page_id": parent_page_id},
                "properties": {"title": {"title": [{"type": "text", "text": {"content": title}}]}},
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
            return {"page_id": page_id, "page_url": page["url"], "title": title}
    except httpx.HTTPError as error:
        raise NotionExportError(f"Could not connect to Notion: {error}") from error


def _notion_error_message(response: httpx.Response) -> str:
    try:
        detail = response.json().get("message")
    except ValueError:
        detail = None
    return str(detail or f"Notion returned HTTP {response.status_code}.")
