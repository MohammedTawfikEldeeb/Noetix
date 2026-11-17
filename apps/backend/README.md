# Noetix backend

FastAPI API for the Noetix web app and YouTube assistant extension. Google sign-in is handled by the web app through Supabase Auth. Guest transcript and summary requests are not persisted; authenticated content is scoped to a Supabase user in Postgres.

## Local setup

1. Copy `.env.example` to `.env` and fill the Supabase, Postgres, LLM, and transcript provider values described in [the setup guide](../../docs/auth-and-database-setup.md).
2. Apply Alembic migrations using the administrator-only `MIGRATION_DATABASE_URL` and `NOETIX_RUNTIME_DB_PASSWORD`.
3. Set the API's `DATABASE_URL` to the restricted `noetix_runtime` database user.
4. Start the API from this directory:

```powershell
uv run uvicorn app.main:app --reload --port 8000
```

The initial migration provisions profiles from `auth.users`, creates application tables and the restricted role, and installs forced RLS policies. Do not run the API with the migration/admin database role.

## Data and auth

Supabase owns auth users, identities, and sessions. The web app sends the short-lived session to the extension only through Chrome's external messaging API, restricted to configured website origins. The extension sends Supabase access JWTs to authenticated API routes; the backend verifies the signature, issuer, audience, expiry, role, and session, then opens a transaction with the verified user as its RLS subject. Account deletion removes the Supabase user and cascades through the profile and saved content.

Guest transcript and summary endpoints accept requests without a bearer token and never persist guest results. `POST /api/v1/content/import` accepts a validated guest transcript and optional summary only from an authenticated user and saves it under that account.

Persistent data includes YouTube videos, transcripts/segments, versioned summaries, notes, highlights, conversations/messages, per-user Notion connections, export history, and usage events. There is no password table, raw OTP storage, or client-visible service/secret key. Notion uses OAuth and AES-GCM-encrypted user tokens; each user selects the destination page from settings.

## Streaming summaries

The extension posts the current video URL and transcript to `POST /api/v1/summaries/stream`. The API checks the video belongs to the caller, uses the saved transcript as source material, streams Markdown deltas as SSE, and stores a new summary version when generation succeeds. Provider credentials remain in the backend environment.

Set `LLM_PROVIDER=groq` and `GROQ_API_KEY` to use Groq. `GROQ_MODEL` selects its model. To use OpenRouter, set `LLM_PROVIDER=openrouter`, `OPENROUTER_API_KEY`, and `OPENROUTER_MODEL`.

## Tests and implementation notes

Run `uv run pytest -q` from this directory. PostgreSQL integration tests use `TEST_DATABASE_URL` and `TEST_ADMIN_DATABASE_URL`; setup details are in the [auth and database guide](../../docs/auth-and-database-setup.md). Schema findings and decisions are recorded in the [database/auth review](../../docs/database-auth-review.md).
