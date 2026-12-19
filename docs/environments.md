# Environments: setup, variables and workflow

Noetix runs in two environments that share **nothing**: separate databases, keys, payment
accounts and URLs. Development is where you build and break things; production is what users
touch.

| | Development | Production |
|---|---|---|
| Website | `http://localhost:5174` | `https://noetixhub.com` |
| API | `http://127.0.0.1:8000` | `https://api.noetixhub.com` |
| Database + Auth | Supabase project **noetix-dev** | Supabase project **noetix** (`snjojddjiobqnsxfkgoq`) |
| Payments | Whop **sandbox**, Paymob **test** keys | Whop **live**, Paymob **live** keys |
| Extension | unpacked from `.output/chrome-mv3-dev` | Chrome Web Store (`.output/*.zip`) |

## Golden rules

1. **One file per app per environment.** `.env.development` and `.env.production`. There is no
   plain `.env` (Vite would load it into both modes). Real files are git-ignored; the
   `*.example` templates next to them are committed and contain no secrets.
2. **Never copy a secret from one environment to the other.** Each environment gets its own
   generated secrets, its own Supabase keys, its own Whop/Paymob keys.
3. **Never paste a secret in chat, an issue, a commit or a screenshot.** If one leaks, rotate it
   (see [Rotating a secret](#rotating-a-secret)).
4. **The guards are your friends.** The API refuses to start in production with a missing or
   development value, and `npm run zip` refuses to package a release that points anywhere but
   public https URLs. If one of them stops you, fix the value; never bypass it.

Which file is read:

| App | Development | Production |
|---|---|---|
| `apps/backend` | `.env.development` (when `NOETIX_ENV` is unset) | `.env.production` when `NOETIX_ENV=production`. On the server, the same values are set as environment variables instead. |
| `apps/web` | `.env.development`: `npm run dev`, `npm run build:dev` | `.env.production`: `npm run build` |
| `apps/extension` | `.env.development`: `npm run dev`, `npm run build:dev` | `.env.production`: `npm run build`, `npm run zip` |

---

## 1. One-time setup

### 1.1 Create the development Supabase project

Until this exists, the development files still point at the production project.

1. [supabase.com/dashboard](https://supabase.com/dashboard) → **New project**. Name it
   `noetix-dev`, region **West EU (London)** like production, a strong database password (save it
   in your password manager; this is the `postgres` password).
2. **Authentication → Sign In / Providers → Google**: enable it with a Google OAuth client
   (see [Google sign-in](#google-sign-in)).
3. **Authentication → URL Configuration**:
   - Site URL: `http://localhost:5174`
   - Redirect URLs: `http://localhost:5174/**`, `http://127.0.0.1:5174/**` and
     `https://<dev-extension-id>.chromiumapp.org/**` (the ID from `chrome://extensions` once the
     dev build is loaded).
4. Fill the Supabase rows of `apps/backend/.env.development`, `apps/web/.env.development` and
   `apps/extension/.env.development` from the [variable reference](#2-variable-reference).
   Generate a new `NOETIX_RUNTIME_DB_PASSWORD` and `AUTH_SESSION_HASH_SECRET` (never reuse
   production's).
5. Create the schema and the restricted runtime role, then the billing plans:

   ```powershell
   cd apps/backend
   uv run alembic upgrade head
   uv run python -m app.services.billing.seed
   ```

6. Start everything ([Daily development](#3-daily-development)) and sign in once.

### 1.2 Production project checklist

The production project already exists and is migrated. Before launch, check:

- **Authentication → URL Configuration**: Site URL `https://noetixhub.com`; Redirect URLs
  `https://noetixhub.com/**`, `https://www.noetixhub.com/**` and
  `https://<store-extension-id>.chromiumapp.org/**`.
- **Authentication → Sign In / Providers → Google** uses the production OAuth client.
- **Authentication → Attack Protection**: turn on leaked password protection.
- The database is at the latest migration: `$env:NOETIX_ENV="production"; uv run alembic current`
  shows `(head)`.

---

## 2. Variable reference

Legend: **R** = required for the app to work, **O** = optional (the feature turns itself off
when empty). "Same in both" means the value has the same *shape* in both files, but each
environment still gets its own value.

### 2.1 Backend (`apps/backend/.env.development` / `.env.production`)

#### Core

| Variable | | Development | Production | Where it comes from |
|---|---|---|---|---|
| `NOETIX_ENV` | R | `development` | `production` | Fixed. Production hides `/docs`, removes localhost from CORS and runs the startup checks. |
| `NOETIX_API_HOST`, `NOETIX_API_PORT` | O | `127.0.0.1`, `8000` | not used | Local convenience only; uvicorn's `--host/--port` decide. |
| `NOETIX_LOG_LEVEL` | O | `INFO` (or `DEBUG`) | `INFO` | |
| `WEB_APP_BASE_URL` | R | `http://localhost:5174` | `https://noetixhub.com` | Where checkout returns and emails link to. Must be allowed by CORS. |
| `API_PUBLIC_BASE_URL` | R for Paymob | `http://127.0.0.1:8000` | `https://api.noetixhub.com` | The public address of the API; Paymob calls `…/api/v1/billing/webhooks/paymob` on it. |
| `CORS_ORIGIN_REGEX` | O | leave unset | leave unset | Only to override the built-in list (extension + noetixhub.com, plus localhost in development). |

#### Supabase (Project Settings in the Supabase dashboard of *that* environment's project)

| Variable | | Where it comes from |
|---|---|---|
| `SUPABASE_URL` | R | **Project Settings → Data API → Project URL**, e.g. `https://<ref>.supabase.co`. |
| `SUPABASE_PUBLISHABLE_KEY` | R | **Project Settings → API Keys → Publishable key** (`sb_publishable_…`). Public by design. |
| `SUPABASE_SECRET_KEY` | R | **Project Settings → API Keys → Secret keys** (`sb_secret_…`). Server only: account deletion, emails. Never in a frontend file. |
| `SUPABASE_JWT_ISSUER` | O | `https://<ref>.supabase.co/auth/v1`. Derived from `SUPABASE_URL` when empty. |
| `SUPABASE_JWT_AUDIENCE` | R | `authenticated` (fixed). |
| `SUPABASE_JWT_SECRET` | O | **Leave empty.** The API verifies tokens with the project's public signing keys (JWKS). Only set it for a project still on the legacy shared HS256 secret. |
| `SUPABASE_CAPTCHA_REQUIRED` | O | `false`. Not used by the code yet. |

#### Database

Both URLs use Supabase's **session pooler**: **Connect** (top bar) → **Session pooler**. The
user name is `<role>.<project-ref>`.

| Variable | | Value |
|---|---|---|
| `MIGRATION_DATABASE_URL` | R | `postgresql+psycopg://postgres.<ref>:<postgres-password>@aws-1-eu-west-2.pooler.supabase.com:5432/postgres?sslmode=require`. The admin role; used **only** by Alembic, never by the running API. The password is the one chosen when creating the project (**Project Settings → Database → Reset database password** if lost). |
| `NOETIX_RUNTIME_DB_PASSWORD` | R | One you generate ([Generating secrets](#generating-secrets)), at least 32 characters. The first migration creates the `noetix_runtime` role with it. |
| `DATABASE_URL` | R | `postgresql+asyncpg://noetix_runtime.<ref>:<runtime-password>@aws-1-eu-west-2.pooler.supabase.com:5432/postgres?ssl=require`. The restricted role the API runs as, with row-level security. Note `ssl=require` here and `sslmode=require` above (different drivers). |
| `DATABASE_POOL_SIZE`, `DATABASE_MAX_OVERFLOW` | O | Defaults `5` and `5` per process. Keep `(pool + overflow) × workers` under the pooler's limit (**Project Settings → Database → Connection pooling**). |

#### Security secrets (generate, never copy between environments)

| Variable | | How |
|---|---|---|
| `AUTH_SESSION_HASH_SECRET` | R | `uv run python -c "import secrets; print(secrets.token_urlsafe(48))"`. Hashes revoked session ids. Changing it un-revokes signed-out sessions until they expire (about an hour). |
| `NOTION_TOKEN_ENCRYPTION_KEY` | R if Notion is on | `uv run python -c "import base64,os; print(base64.urlsafe_b64encode(os.urandom(32)).decode())"`. Encrypts users' Notion tokens. **Changing it in production disconnects every user's Notion** (they must reconnect). |

#### AI and transcripts

| Variable | | Where it comes from |
|---|---|---|
| `SOVEREIGNEG_API_KEY` | R | Your SovereignEG account (`https://backend.sovereigneg.com`) → API keys. Use a separate key per environment so usage and spend are visible apart. |
| `SOVEREIGNEG_MODEL` | O | `gpt-oss-20b`. Fallback only; the real model list comes from the billing catalog. |
| `SOVEREIGNEG_EMBEDDING_MODEL` | O | `multilingual-e5-large`. Must produce 1024-dimension vectors. |
| `SUPADATA_API_KEY` | Optional | [supadata.ai](https://supadata.ai) dashboard → API key. Fallback when FreeTranscriptAPI fails. |
| `FREETRANSCRIPT_API_KEY` | R for videos | [freetranscriptapi.com](https://api.freetranscriptapi.com) dashboard → API key. |

#### Notion export

Create the integration at [notion.so/profile/integrations](https://www.notion.so/profile/integrations)
→ **New integration** → type **Public**. Use one integration per environment, or one with both
redirect URIs.

| Variable | | Value |
|---|---|---|
| `NOTION_CLIENT_ID`, `NOTION_CLIENT_SECRET` | O | The integration's **OAuth client ID / secret**. Empty = Notion export is hidden. |
| `NOTION_REDIRECT_URI` | R if Notion is on | Dev `http://localhost:8000/api/v1/integrations/notion/callback`; prod `https://api.noetixhub.com/api/v1/integrations/notion/callback`. Must also be listed in the integration's **Redirect URIs**. |
| `NOTION_API_VERSION` | R | `2026-03-11` (fixed by the code). |

#### Payments

Routing: `PAYMENTS_PROVIDER_USD` handles US dollar checkouts, `PAYMENTS_PROVIDER_EGP` Egyptian
pound ones (`whop` or `paymob`), `PAYMENTS_PROVIDER` is the default. Today all three are `whop`.

**Whop.** Development uses [sandbox.whop.com](https://sandbox.whop.com), production
[whop.com](https://whop.com). They share no keys, products, plans or webhooks.

| Variable | Development (sandbox) | Production (live) |
|---|---|---|
| `WHOP_API_BASE` | `https://sandbox-api.whop.com/api/v1` | `https://api.whop.com/api/v1` |
| `WHOP_API_KEY` | Sandbox dashboard → **Developer → API keys** → company API key. It must be allowed to create checkout configurations, read memberships **and cancel memberships (`membership:cancel`)**; without the last, upgrades and paid account deletion fail. | Same page on the live dashboard |
| `WHOP_ACCOUNT_ID` | `biz_…` of the sandbox business (dashboard URL / settings) | `biz_…` of the live business |
| `WHOP_PLAN_VARIANTS` | JSON: Noetix plan id → Whop `plan_…` id, e.g. `{"starter":"plan_…","pro":"plan_…","ultimate":"plan_…"}`. Plan ids are in `app/services/billing/catalog.json`. Copy each Whop plan id from **Products → the plan → ID**. Keep the plans **Hidden** on Whop: a purchase made outside the Noetix checkout carries no user and activates nothing. | Same, with the live plan ids |
| `WHOP_WEBHOOK_SECRET` | **Developer → Webhooks → Create**: URL = a public tunnel to your local API + `/api/v1/billing/webhooks/whop` (e.g. `cloudflared tunnel --url http://127.0.0.1:8000`). The `ws_…` secret is shown **once**. | URL `https://api.noetixhub.com/api/v1/billing/webhooks/whop`; copy its `ws_…` secret |

**Paymob** (only if `PAYMENTS_PROVIDER_EGP=paymob`). [accept.paymob.com](https://accept.paymob.com)
→ **Settings → Account info**.

| Variable | Development | Production |
|---|---|---|
| `PAYMOB_SECRET_KEY` / `PAYMOB_PUBLIC_KEY` | `egy_sk_test_…` / `egy_pk_test_…` | `egy_sk_live_…` / `egy_pk_live_…` |
| `PAYMOB_HMAC_SECRET` | Test HMAC | Live HMAC |
| `PAYMOB_INTEGRATION_IDS` | JSON list of **test** integration ids, e.g. `[123456, 123457]` (**Developers → Payment integrations**) | JSON list of **live** ids |
| `PAYMOB_API_BASE` | `https://accept.paymob.com` | `https://accept.paymob.com` (test and live share it; the keys decide) |
| `PAYMOB_PASS_DAYS` | `30` | `30` |

#### Monitoring, analytics, email, storage (all optional)

| Variable | Where it comes from | Notes |
|---|---|---|
| `SENTRY_DSN` | [sentry.io](https://sentry.io) → project (Python/FastAPI) → **Settings → Client Keys (DSN)** | One project can serve both environments: events are tagged with `NOETIX_ENV`. Empty in development is fine. |
| `SENTRY_TRACES_SAMPLE_RATE` | `0.1` | Share of requests traced. |
| `SENTRY_RELEASE` | e.g. the git commit or `0.1.0` | Defaults to the app version. |
| `POSTHOG_API_KEY`, `POSTHOG_HOST` | [eu.posthog.com](https://eu.posthog.com) → **Project settings → Project API key** (`phc_…`); host `https://eu.i.posthog.com` | Use a separate PostHog project for development, or leave it empty there, so test clicks don't pollute real numbers. |
| `RESEND_API_KEY` | [resend.com](https://resend.com) → **API Keys** | Verify `noetixhub.com` under **Domains** first (DNS records). Empty = no emails. |
| `EMAIL_FROM_ADDRESS`, `EMAIL_REPLY_TO` | `Noetix <hello@noetixhub.com>`, `support@noetixhub.com` | Must be on the verified domain. |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME` | Cloudflare dashboard → **R2** → create a bucket per environment (`noetix-pdfs-dev`, `noetix-pdfs`) → **Manage API tokens** → token with Object Read & Write on that bucket | Empty = PDFs stay on the user's device only. |
| `R2_ENDPOINT_URL`, `R2_PRESIGN_TTL_SECONDS` | Leave unset / `600` | |

### 2.2 Website (`apps/web/.env.development` / `.env.production`)

Everything here ends up in the public JavaScript bundle. **Never put a secret key here.**

| Variable | Development | Production |
|---|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` | The dev project's URL and publishable key | The production project's |
| `VITE_NOETIX_API_BASE` | `http://127.0.0.1:8000/api/v1` | `https://api.noetixhub.com/api/v1` |
| `VITE_CHROME_EXTENSION_ID` | The unpacked extension's ID from `chrome://extensions` | The **Chrome Web Store** item ID (Developer Dashboard → the item). The site talks to the extension through it: a wrong ID breaks sign-in handoff. |
| `VITE_EDGE_EXTENSION_ID` | empty | The Edge Add-ons **CRX ID** (Partner Center → Extension overview). Needed for sign-in handoff to the Edge store copy. |
| `VITE_CHROME_WEB_STORE_URL` | empty | The store listing URL |
| `VITE_POSTHOG_KEY`, `VITE_POSTHOG_HOST` | dev PostHog project or empty | production `phc_…`, `https://eu.i.posthog.com` |
| `VITE_SENTRY_DSN` | empty | A Sentry **Browser/React** project DSN (only sent from production builds) |
| `VITE_SUPPORT_EMAIL`, `VITE_SUPPORT_PHONE` | `support@noetixhub.com` | same |

### 2.3 Extension (`apps/extension/.env.development` / `.env.production`)

Also public. **Never put a secret key here.**

| Variable | Development | Production |
|---|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` | dev project | production project |
| `VITE_NOETIX_API_BASE` | `http://127.0.0.1:8000/api/v1` | `https://api.noetixhub.com/api/v1` |
| `VITE_NOETIX_WEB_URL` | `http://localhost:5174` | `https://noetixhub.com` |
| `VITE_NOETIX_WEB_ORIGINS` | `http://localhost:5174,http://127.0.0.1:5174` | `https://noetixhub.com,https://www.noetixhub.com` (the only pages allowed to message the extension) |
| `VITE_SENTRY_DSN` | empty | A Sentry Browser project DSN |

The API and Supabase allow the extension through CORS, so they need no `host_permissions` and users
never see an "allow access" prompt for them. The only entry there is `https://www.youtube.com/*`.

### Google sign-in

[Google Cloud Console](https://console.cloud.google.com) → **APIs & Services → Credentials →
Create credentials → OAuth client ID → Web application**, one client per environment:

- Authorized JavaScript origins: dev `http://localhost:5174`; prod `https://noetixhub.com`.
- Authorized redirect URI: `https://<that-project-ref>.supabase.co/auth/v1/callback`.

Paste the client ID and secret into **Supabase → Authentication → Sign In / Providers → Google**
of the matching project. The OAuth consent screen must be **published** for production.

### Generating secrets

From `apps/backend`:

```powershell
# AUTH_SESSION_HASH_SECRET and NOETIX_RUNTIME_DB_PASSWORD
uv run python -c "import secrets; print(secrets.token_urlsafe(48))"
```

```powershell
# NOTION_TOKEN_ENCRYPTION_KEY (32 random bytes)
uv run python -c "import base64,os; print(base64.urlsafe_b64encode(os.urandom(32)).decode())"
```

Run each once per environment and store the result in your password manager as well.

---

## 3. Daily development

Three terminals, from the repository root:

```powershell
cd apps/backend; uv run uvicorn app.main:app --reload --port 8000
```

```powershell
cd apps/web; npm run dev
```

```powershell
cd apps/extension; npm run dev
```

`npm run dev` in the extension opens a Chrome window with the dev extension loaded and reloads
it on save. To use your normal Chrome instead: `npm run build:dev` and **Load unpacked** →
`apps/extension/.output/chrome-mv3-dev`.

Tests:

| What | Command (from the app folder) |
|---|---|
| Backend unit tests | `uv run pytest tests/unit -q` |
| Backend integration tests (Docker Desktop running) | `uv run python scripts/test_integration.py --down` |
| Extension | `npm test` and `npm run typecheck` |
| Website | `npm test` and `npx tsc -b` |

The integration tests use a throwaway local copy of the Supabase database
(`docker-compose.test.yml`), never your dev or production project.

---

## 4. Building a new feature

1. **Branch** from an up-to-date `main`: `git switch main; git pull; git switch -c feature/<name>`.
2. **Build it** against development (section 3).
3. **Database change?**
   1. Edit `apps/backend/app/db/models.py`.
   2. `uv run alembic revision --autogenerate -m "<what changes>"`, then read the generated file
      in `alembic/versions/` and fix what autogenerate missed.
   3. A new table holding user data needs `ENABLE` and `FORCE ROW LEVEL SECURITY`, a policy for
      `noetix_runtime` like the existing ones, grants to `noetix_runtime`, and
      `user_id … REFERENCES profiles(id) ON DELETE CASCADE`. The integration test
      `test_schema_security.py` fails if any of this is missing.
   4. Keep it **additive** (new tables/nullable columns). Removing or renaming a column takes two
      releases: first stop using it, then drop it, because the old code keeps running for a
      few minutes during a deploy.
   5. Apply to development: `uv run alembic upgrade head`.
4. **New setting?** Add it to `Settings` in `app/config/settings.py`, to both real env files and
   both `*.example` templates. If production cannot work without it, add a check to
   `production_config_problems` (and a test in `tests/unit/test_production_config.py`).
   A frontend setting must start with `VITE_` and goes in that app's two files and two templates.
5. **Plan or price change?** Edit `app/services/billing/catalog.json`, then
   `uv run python -m app.services.billing.seed` (development).
6. **Tests**: add unit tests next to the code you touched; add an integration test when the
   feature reads or writes the database. Run everything in section 3.
7. **Commit and open a pull request**; merge when tests pass.

---

## 5. Releasing to production

Order matters: database first, then the API, then the website, then the extension.

1. **Migrate production** (only if the release has migrations), from `apps/backend`:

   ```powershell
   $env:NOETIX_ENV="production"; uv run alembic upgrade head; Remove-Item Env:NOETIX_ENV
   ```

2. **Catalog changes**, if any:

   ```powershell
   $env:NOETIX_ENV="production"; uv run python -m app.services.billing.seed; Remove-Item Env:NOETIX_ENV
   ```

3. **Deploy the API.** On the host, set every variable from `.env.production` as an environment
   variable (`NOETIX_ENV=production` included) and run:

   ```
   uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 2 --proxy-headers
   ```

   It refuses to start, listing every problem, if a value is missing or still a development one.
   Check `https://api.noetixhub.com/api/v1/health` afterwards.
4. **Deploy the website**: `npm run build` in `apps/web`, then upload `dist/`. Configure the host
   to serve `index.html` for unknown paths (single-page app).
5. **Release the extension** (only if it changed):
   1. Raise `version` in `apps/extension/wxt.config.ts` (the store rejects a repeated version).
   2. `npm run zip` → `apps/extension/.output/noetixextension-<version>-chrome.zip`.
   3. Upload it in the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole).
      Review takes from hours to days, and users update gradually, so **the API must keep working
      with the previous extension version**.

If something goes wrong: redeploy the previous API/website build. Migrations are not rolled back
in production; ship a new, fixing migration instead.

---

## 6. Common tasks

### Rotating a secret
1. Create the new value at the provider (or generate it).
2. Replace it in that environment's file / host variables and redeploy.
3. Revoke the old value at the provider.

Special cases: the **runtime DB password** also needs
`ALTER ROLE noetix_runtime PASSWORD '<new>'` in the Supabase SQL editor before step 2;
`NOTION_TOKEN_ENCRYPTION_KEY` disconnects every Notion user; the **Whop webhook secret** is
replaced by creating a new webhook.

### "Which environment am I talking to?"
- Backend: `uv run python -c "from app.config.settings import settings, env_file_for; print(env_file_for().name, settings.environment)"`.
- Alembic: `uv run alembic current` uses the same file; prefix with `$env:NOETIX_ENV="production";` for production.
- Extension: the dev build lives in `.output/chrome-mv3-dev`, production in `.output/chrome-mv3`.

### Troubleshooting

| Symptom | Likely cause |
|---|---|
| API won't start: "Production configuration is incomplete: …" | A value listed there is missing or still a development one. |
| API won't start: "Billing catalog is not seeded" | Run the seed for that environment. |
| Website: CORS error calling the API | `WEB_APP_BASE_URL`/the site's origin isn't allowed; production allows only `https://(www.)noetixhub.com`. |
| Sign-in from the website doesn't reach the extension | `VITE_CHROME_EXTENSION_ID` doesn't match the installed extension, or the site's origin isn't in `VITE_NOETIX_WEB_ORIGINS`. |
| Google sign-in "redirect_uri_mismatch" | The Supabase callback URL is missing from the Google OAuth client. |
| Supabase "redirect URL not allowed" | Add the URL to **Authentication → URL Configuration → Redirect URLs**. |
| Payments succeed but the plan doesn't change | Wrong or missing `WHOP_WEBHOOK_SECRET`, or the webhook URL points at the wrong environment. Check `provider_events` in the database. |
| `npm run zip` refuses | `.env.production` has a local or non-https URL. |
