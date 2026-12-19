# Run Noetix locally

Noetix is three apps that talk to one Supabase project:

| App | Folder | Stack | Runs at |
|---|---|---|---|
| API | `apps/backend` | Python 3.12+, FastAPI, SQLAlchemy, Alembic | `http://127.0.0.1:8000` (docs at `/docs`) |
| Website + web app | `apps/web` | React 19, Vite, TypeScript | `http://localhost:5174` |
| Browser extension | `apps/extension` | WXT, React, Manifest V3 | loaded unpacked in Chrome / Edge / Firefox |
| Slide renderer | `packages/slides` | plain TypeScript, bundled into both front ends | — |


The architecture diagram ([open it in your browser](https://viewer.diagrams.net/?lightbox=1&nav=1#Uhttps%3A%2F%2Fraw.githubusercontent.com%2FMohammedTawfikEldeeb%2FNoetix%2Fmain%2Fdocs%2Farchitecture%2Fnoetix-architecture.drawio)) is in [`docs/architecture/noetix-architecture.drawio`](architecture/noetix-architecture.drawio)
(open it at [app.diagrams.net](https://app.diagrams.net) or with the draw.io VS Code extension).

---

## 1. Install the tools

- **Python 3.12+** and **[uv](https://docs.astral.sh/uv/)** (`pip install uv` or `winget install astral-sh.uv`)
- **Node.js 20+** and npm
- **Git**
- **Docker Desktop**: only to run the integration tests

## 2. Create the accounts (all have free tiers)

| Service | Needed for | Required? |
|---|---|---|
| [Supabase](https://supabase.com) | sign-in and the Postgres database | **Yes** |
| Google Cloud OAuth client | "Continue with Google", the only sign-in method | **Yes** |
| SovereignEG (OpenAI-compatible LLM gateway) | every AI feature | for AI features |
| [FreeTranscriptAPI](https://freetranscriptapi.com) / [Supadata](https://supadata.ai) | YouTube transcripts | for YouTube |
| Whop sandbox, Notion, Cartesia, ElevenLabs, OpenAI, Cloudflare R2, Resend, PostHog, Sentry | payments, export, voices, PDF sync, email, analytics | No, each switches off when empty |

Use a **separate Supabase project for development**. Never point a dev machine at production data.

### Supabase setup

1. **New project.** Keep the database password: it goes into `MIGRATION_DATABASE_URL`.
2. **Authentication → Sign In / Providers → Google**: turn it on and paste the Google OAuth client ID and secret.
   In Google Cloud Console → APIs & Services → Credentials → OAuth client (Web application):
   - Authorized JavaScript origins: `http://localhost:5174`
   - Authorized redirect URI: `https://YOUR_PROJECT_REF.supabase.co/auth/v1/callback`
3. **Authentication → URL Configuration**:
   - Site URL: `http://localhost:5174`
   - Redirect URLs: `http://localhost:5174/**` and `http://127.0.0.1:5174/**`
4. **Project Settings → API**: copy the URL, the publishable key (`sb_publishable_…`) and the secret key (`sb_secret_…`).

## 3. Fill the env files

Each app has a template. Copy it, then fill it in; the comments in each file say where every value comes from.

```powershell
Copy-Item apps/backend/.env.development.example   apps/backend/.env.development
```

```powershell
Copy-Item apps/web/.env.development.example    apps/web/.env.development
```

```powershell
Copy-Item apps/extension/.env.development.example apps/extension/.env.development
```

The minimum to get a signed-in app running:

| File | Values |
|---|---|
| `apps/backend/.env.development` | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_JWT_ISSUER`, `AUTH_SESSION_HASH_SECRET`, `MIGRATION_DATABASE_URL`, `NOETIX_RUNTIME_DB_PASSWORD`, `DATABASE_URL` |
| `apps/web/.env.development` | `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` |
| `apps/extension/.env.development` | `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` |

Add `SOVEREIGNEG_API_KEY` for AI, and `FREETRANSCRIPT_API_KEY` for YouTube videos.

Generate the two random secrets:

```powershell
python -c "import secrets;print(secrets.token_urlsafe(48))"
```

The real `.env.*` files are git-ignored. Only `*.example` files are committed.

## 4. Start the API

```powershell
cd apps/backend
```

```powershell
uv sync --extra dev
```

Create the tables, the restricted `noetix_runtime` role and the row-level-security policies (uses `MIGRATION_DATABASE_URL`):

```powershell
uv run alembic upgrade head
```

Seed the plans, AI models and prices from `app/services/billing/catalog.json` (the API refuses to start without them):

```powershell
uv run python -m app.services.billing.seed
```

Run it:

```powershell
uv run uvicorn app.main:app --reload --port 8000
```

Check `http://127.0.0.1:8000/api/v1/health` and the interactive docs at `http://127.0.0.1:8000/docs`.

> The API connects as `noetix_runtime` (`DATABASE_URL`), never as `postgres`. Every request runs
> inside a transaction with the signed-in user as the RLS subject, so a bug cannot read another user's rows.

## 5. Start the website

In a second terminal:

```powershell
cd apps/web; npm install; npm run dev
```

Open `http://localhost:5174` and sign in with Google. You can already summarize PDFs, web pages and
YouTube videos, and make slides, quizzes, flashcards and whiteboard lessons from the web app.

## 6. Load the extension

In a third terminal:

```powershell
cd apps/extension; npm install; npm run dev
```

`npm run dev` opens a fresh Chrome with the extension loaded and reloads it on every change.
To use your own Chrome instead:

```powershell
cd apps/extension; npm run build:dev
```

then `chrome://extensions` → Developer mode → **Load unpacked** → `apps/extension/.output/chrome-mv3-dev`.
For Firefox: `npm run build:firefox`.

**Connect the extension to your local site.** An unpacked extension gets its own random ID, and the
site only hands sign-in sessions to IDs it knows. Copy the ID from `chrome://extensions`, then in the
site's DevTools console (on `http://localhost:5174`):

```js
localStorage.setItem('noetix_extension_id', 'paste-the-32-letter-id-here')
```

Reload, open the extension's side panel and sign in: it hands off to the website and back.

## 7. Tests

```powershell
cd apps/backend; uv run pytest tests/unit -q
```

Integration tests run the real app against a throw-away local copy of Supabase's Postgres (Docker Desktop must be running). They never touch a cloud project:

```powershell
cd apps/backend; uv run python scripts/test_integration.py --down
```

```powershell
cd apps/extension; npm test; npm run typecheck
```

```powershell
cd apps/web; npm run typecheck
```

## Optional features

| Feature | Set in `apps/backend/.env.development` |
|---|---|
| Buying plans and credits | `WHOP_*` from a **Whop sandbox** company; never live keys in development. Webhooks need a public URL: run `cloudflared tunnel --url http://127.0.0.1:8000` and point the sandbox webhook at `<tunnel>/api/v1/billing/webhooks/whop`. |
| Export to Notion | `NOTION_*` from a public Notion integration with redirect URI `http://localhost:8000/api/v1/integrations/notion/callback` |
| Whiteboard tutor voices | `CARTESIA_API_KEY`, `ELEVENLABS_API_KEY` or `OPENAI_API_KEY`. With none, `TTS_PROVIDER=auto` falls back to free local edge-tts. |
| PDF cloud sync | `R2_*` (Cloudflare R2, or any S3-compatible store via `R2_ENDPOINT_URL`) |
| Emails | `RESEND_API_KEY` |
| Analytics / errors | `POSTHOG_API_KEY`, `SENTRY_DSN` |

## Troubleshooting

| Symptom | Cause |
|---|---|
| API exits with `Billing catalog is not seeded` | Run `uv run python -m app.services.billing.seed`. |
| `password authentication failed for user "noetix_runtime"` | `DATABASE_URL` and `NOETIX_RUNTIME_DB_PASSWORD` disagree. Fix the password, re-run `alembic upgrade head`. |
| Google sign-in returns to the wrong place | Supabase **Site URL** / **Redirect URLs** must list `http://localhost:5174`. |
| 401 on every API call | `SUPABASE_URL` / `SUPABASE_JWT_ISSUER` in the backend point at a different project than the front ends. |
| CORS error in the browser | Open the site on `localhost` or `127.0.0.1`, not a LAN IP, or set `CORS_ORIGIN_REGEX`. |
| Extension says "sign in on the website" forever | Set `noetix_extension_id` in localStorage (step 6). |
| Summaries never start | `SOVEREIGNEG_API_KEY` is empty, or (YouTube) `FREETRANSCRIPT_API_KEY` is. |

Production setup, deploys and every variable in depth: [environments.md](environments.md).
