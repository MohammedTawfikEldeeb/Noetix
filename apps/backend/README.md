# Noetix backend

FastAPI service for the extension. Run locally with `uv run uvicorn app.main:app --reload --port 8000` from this directory.

## Application layout

- `app/main.py`: FastAPI construction, middleware, and router registration.
- `app/routes/`: HTTP route handlers grouped by resource.
- `app/schemas/`: request, response, and error contracts.
- `app/services/`: provider and content-processing logic.
- `app/config/`: environment-backed application settings.
- `app/utils/`: shared validation and SSE helpers.
