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


DOCUMENT_TITLES = {
    "summary": "Summary",
    "transcript": "Transcript",
    "notes": "Notes",
    "highlights": "Highlights",
}
SECTION_TITLES = {"youtube": "YouTube", "webpage": "Web Pages", "pdf": "PDFs"}
ROOT_FOLDER_TITLE = "Noetix"


def _headers(token: str) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {token}",
        "Notion-Version": settings.notion_api_version,
        "Content-Type": "application/json",
    }


def _normalized(title: str) -> str:
    return title.strip().casefold()


def _title_property(title: str) -> dict[str, object]:
    return {"title": {"title": [{"type": "text", "text": {"content": title}}]}}


async def _list_child_pages(client: httpx.AsyncClient, headers: dict[str, str], parent_id: str) -> list[dict[str, str]]:
    pages: list[dict[str, str]] = []
    cursor: str | None = None
    while True:
        params: dict[str, str | int] = {"page_size": NOTION_CHILDREN_LIMIT}
        if cursor:
            params["start_cursor"] = cursor
        response = await client.get(f"{NOTION_API_URL}/blocks/{parent_id}/children", headers=headers, params=params)
        if response.is_error:
            msg = _notion_error_message(response)
            if response.status_code == 404:
                raise NotionExportError("A parent page is no longer accessible in your Notion workspace.")
            raise NotionExportError(msg)
        body = response.json()
        for block in body.get("results", []):
            if block.get("type") == "child_page" and not block.get("archived") and not block.get("in_trash"):
                pages.append({"id": block["id"], "title": block.get("child_page", {}).get("title", "")})
        cursor = body.get("next_cursor")
        if not body.get("has_more") or not cursor:
            return pages


async def _create_page(
    client: httpx.AsyncClient,
    headers: dict[str, str],
    parent_id: str,
    title: str,
    children: list[dict[str, object]] | None = None,
) -> dict[str, object]:
    payload: dict[str, object] = {"parent": {"page_id": parent_id}, "properties": _title_property(title)}
    blocks = children or []
    if blocks:
        payload["children"] = blocks[:NOTION_CHILDREN_LIMIT]
    response = await client.post(f"{NOTION_API_URL}/pages", headers=headers, json=payload)
    if response.is_error:
        msg = _notion_error_message(response)
        if response.status_code == 404:
            raise NotionExportError("A parent page is no longer accessible in your Notion workspace.")
        raise NotionExportError(msg)
    page = response.json()
    for offset in range(NOTION_CHILDREN_LIMIT, len(blocks), NOTION_CHILDREN_LIMIT):
        append_response = await client.patch(
            f"{NOTION_API_URL}/blocks/{page['id']}/children",
            headers=headers,
            json={"children": blocks[offset:offset + NOTION_CHILDREN_LIMIT]},
        )
        if append_response.is_error:
            raise NotionExportError(
                f"The Notion page was created, but some content could not be added: {_notion_error_message(append_response)}"
            )
    return page


async def _archive_page(client: httpx.AsyncClient, headers: dict[str, str], page_id: str) -> None:
    response = await client.delete(f"{NOTION_API_URL}/blocks/{page_id}", headers=headers)
    if response.is_error:
        raise NotionExportError(f"Could not replace the previous Notion page: {_notion_error_message(response)}")


async def find_or_create_child_page(client: httpx.AsyncClient, headers: dict[str, str], parent_id: str, title: str) -> dict[str, str]:
    wanted = _normalized(title)
    for page in await _list_child_pages(client, headers, parent_id):
        if _normalized(page["title"]) == wanted:
            return {"id": page["id"], "url": _page_url(page["id"])}
    created = await _create_page(client, headers, parent_id, title.strip())
    return {"id": str(created["id"]), "url": str(created.get("url") or _page_url(str(created["id"])))}


def _page_url(page_id: str) -> str:
    return f"https://www.notion.so/{page_id.replace('-', '')}"


async def _find_noetix_root(client: httpx.AsyncClient, headers: dict[str, str]) -> dict[str, str] | None:
    """Search the workspace for an existing 'Noetix' page."""
    response = await client.post(
        f"{NOTION_API_URL}/search",
        headers=headers,
        json={"query": ROOT_FOLDER_TITLE, "filter": {"property": "object", "value": "page"}, "page_size": 20},
    )
    if response.status_code in (401, 403):
        # Revoked or expired access: every later call would fail the same way.
        raise NotionExportError("Noetix no longer has access to your Notion workspace. Re-connect Notion from Settings.")
    if response.is_error:
        return None
    for result in response.json().get("results", []):
        if result.get("archived") or result.get("in_trash"):
            continue
        title_parts = result.get("properties", {}).get("title", {}).get("title", [])
        title = "".join(part.get("plain_text", "") for part in title_parts)
        if _normalized(title) == _normalized(ROOT_FOLDER_TITLE):
            return {"id": result["id"], "url": str(result.get("url") or _page_url(result["id"]))}
    return None


async def _create_workspace_page(client: httpx.AsyncClient, headers: dict[str, str], title: str) -> dict[str, str]:
    """Create a top-level page directly in the workspace."""
    response = await client.post(
        f"{NOTION_API_URL}/pages",
        headers=headers,
        json={"parent": {"type": "workspace", "workspace": True}, "properties": _title_property(title)},
    )
    if response.is_error:
        return {}
    page = response.json()
    return {"id": str(page["id"]), "url": str(page.get("url") or _page_url(str(page["id"])))}


async def _find_any_accessible_page(client: httpx.AsyncClient, headers: dict[str, str]) -> str | None:
    """Find any accessible page to create Noetix under as a fallback."""
    response = await client.post(
        f"{NOTION_API_URL}/search",
        headers=headers,
        json={"filter": {"property": "object", "value": "page"}, "page_size": 50},
    )
    if response.is_error:
        return None
    for result in response.json().get("results", []):
        if result.get("archived") or result.get("in_trash"):
            continue
        parent = result.get("parent", {})
        if parent.get("type") == "workspace":
            return str(result["id"])
    for result in response.json().get("results", []):
        if result.get("archived") or result.get("in_trash"):
            continue
        return str(result["id"])
    return None


async def export_to_notion(
    *,
    name: str,
    source_type: str,
    source_url: str,
    documents: list[tuple[str, str]],
    token: str,
    parent_page_id: str | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
) -> dict[str, object]:
    """Export documents into Noetix/<section>/<name>/<Document>.

    The Noetix root page is auto-discovered via search, or created under any
    accessible workspace page. `parent_page_id` is ignored.

    `documents` is a list of (kind, markdown). Existing document pages with the
    same title are trashed (restorable in Notion) and replaced by a fresh page.
    """
    section = SECTION_TITLES.get(source_type)
    if section is None:
        raise NotionExportError(f"Unsupported source type: {source_type}")
    headers = _headers(token)
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(60, connect=15), transport=transport) as client:
            noetix = await _find_noetix_root(client, headers)
            if noetix is None:
                noetix = await _create_workspace_page(client, headers, ROOT_FOLDER_TITLE)
            if not noetix:
                parent_id = await _find_any_accessible_page(client, headers)
                if parent_id is None:
                    raise NotionExportError(
                        "Could not create a page in your Notion workspace. "
                        "Re-connect Notion from Settings and make sure to select at least one page."
                    )
                noetix = await find_or_create_child_page(client, headers, parent_id, ROOT_FOLDER_TITLE)

            parent_id = noetix["id"]
            item_page: dict[str, str] = {}
            for folder_title in (section, name):
                item_page = await find_or_create_child_page(client, headers, parent_id, folder_title)
                parent_id = item_page["id"]

            existing = await _list_child_pages(client, headers, item_page["id"])
            exported: list[dict[str, str]] = []
            for kind, markdown in documents:
                title = DOCUMENT_TITLES[kind]
                for page in existing:
                    if _normalized(page["title"]) == _normalized(title):
                        await _archive_page(client, headers, page["id"])
                # A local PDF has no public URL to bookmark.
                bookmark = [{"object": "block", "type": "bookmark", "bookmark": {"url": source_url}}] if source_url.startswith(("http://", "https://")) else []
                blocks = [*bookmark, *markdown_to_notion_blocks(markdown)]
                page = await _create_page(client, headers, item_page["id"], title, blocks)
                exported.append({"kind": kind, "page_url": str(page.get("url") or _page_url(str(page["id"])))})
            return {"page_id": item_page["id"], "page_url": item_page["url"], "title": name, "documents": exported}
    except httpx.HTTPError as error:
        raise NotionExportError(f"Could not connect to Notion: {error}") from error


def _notion_error_message(response: httpx.Response) -> str:
    try:
        detail = response.json().get("message")
    except ValueError:
        detail = None
    return str(detail or f"Notion returned HTTP {response.status_code}.")
