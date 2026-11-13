# Noetix backend

FastAPI service for the extension. Run locally with `uv run uvicorn app.main:app --reload --port 8000` from this directory.

## Application layout

- `app/main.py`: FastAPI construction, middleware, and router registration.
- `app/routes/`: HTTP route handlers grouped by resource.
- `app/schemas/`: request, response, and error contracts.
- `app/services/`: provider and content-processing logic.
- `app/config/`: environment-backed application settings.
- `app/utils/`: shared validation and SSE helpers.

## Streaming video summaries

The extension posts its already-loaded YouTube transcript to `POST /api/v1/summaries/stream`. The API streams Markdown text deltas as server-sent events; provider credentials stay in the backend environment.

Copy `.env.example` to `.env`, set `GROQ_API_KEY`, and keep `LLM_PROVIDER=groq` to use Groq. `GROQ_MODEL` selects the Groq model. To switch the same summary service to OpenRouter, set `LLM_PROVIDER=openrouter`, `OPENROUTER_API_KEY`, and `OPENROUTER_MODEL`, then restart the API. The shared streaming implementation lives in `app/services/llm/base.py`, provider adapters are in `app/services/llm/providers/`, and `app/services/llm/factory.py` selects the configured provider.

## Exporting to Obsidian and Notion

Obsidian export hands a readable Markdown note to the installed app and saves it at `Noetix/<YouTube video title>.md` in the active/default vault. Notion export finds or creates a `Noetix` child page beneath `NOTION_PARENT_PAGE_ID`, then creates the video-titled page inside it with a source bookmark and formatted content. If `NOTION_PARENT_PAGE_ID` itself is named `Noetix`, video pages are created directly inside it. To enable Notion, create an internal integration with read-content and insert-content access, share the destination parent page with the integration, and set `NOTION_API_KEY` and `NOTION_PARENT_PAGE_ID` in `.env`. Restart the backend after changing these settings. Export requests use the Notion API from the backend so the integration token is not exposed to the extension. On desktop, Notion opens in its app when the user's Notion link preference is set to open links in the desktop app; otherwise the page opens in the browser.
