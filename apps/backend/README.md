# Noetix backend

FastAPI API for the Noetix web app and YouTube assistant extension. Google sign-in is handled by the web app through Supabase Auth. Guest transcript and summary requests are not persisted; authenticated content is scoped to a Supabase user in Postgres.

## Local setup

1. Copy `.env.development.example` to `.env.development` and fill the Supabase, Postgres, LLM, and transcript provider values described in [the setup guide](../../docs/auth-and-database-setup.md). The API reads `.env.<NOETIX_ENV>` only (development by default); production values go in `.env.production` locally or in the host's environment variables (template: `.env.production.example`).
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

Set `SOVEREIGNEG_API_KEY` to connect to SovereignEG. `SOVEREIGNEG_MODEL` selects the fallback model when the catalog has no active priced models.

## Tests and implementation notes

Tests live in two folders:

- `tests/unit`: no database or network. `uv run pytest tests/unit -q`.
- `tests/integration`: the real app against a migrated local copy of the Supabase database
  (`supabase/postgres` 17, the image Supabase Cloud runs, with pgvector, the `auth` schema and the
  `anon`/`authenticated` roles). Requests go through real token checks, RLS as `noetix_runtime`,
  the seeded billing catalog and the quota ledger. With Docker Desktop running:
  `uv run python scripts/test_integration.py` (add `--down` to stop the container afterwards).
  It only targets `127.0.0.1:54329`, never the cloud project. Without the database, `uv run pytest`
  runs everything and skips this folder.

More setup detail is in the [auth and database guide](../../docs/auth-and-database-setup.md). Schema findings and decisions are recorded in the [database/auth review](../../docs/database-auth-review.md).
