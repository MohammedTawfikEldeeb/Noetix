# Supabase Auth and database setup

## 1. Configure Supabase Auth

Create a Supabase Cloud project. In **Authentication → Sign-in / Providers**, enable Google and disable providers not used by the website. The website is the primary sign-in surface; the extension receives the session only through Chrome external messaging. Supabase stores identities in `auth.users`/`auth.identities`; Noetix stores only the profile UUID and application data.

Set a short access-token lifetime (one hour is a reasonable starting point). The API verifies issuer, audience, signature, expiry, role, and session UUID on every request, and checks its session revocation table; after sign-out, a copied access token is rejected. Do not log or copy bearer tokens.

### Google

1. Create an OAuth client in Google Cloud for a web application.
2. In Supabase's Google provider settings, enter the Google client ID and client secret.
3. Add Supabase's callback URL (`https://<project-ref>.supabase.co/auth/v1/callback`) as an authorized redirect URI in Google Cloud.
4. Add the website sign-in callback (`https://<web-origin>/login`) to Supabase's **Additional Redirect URLs**. For local development, add `http://localhost:5173/login`.
5. Keep the extension callback (`https://<extension-id>.chromiumapp.org/`) allow-listed for the account-settings Google reauthentication flow. Configure production and development extension IDs separately.

Supabase provider setup reference: [Google](https://supabase.com/docs/guides/auth/social-login/auth-google).

## 2. Configure extension and backend environment

Copy `apps/extension/.env.example` to `apps/extension/.env` and set:

- `VITE_SUPABASE_URL`: project URL from Supabase.
- `VITE_SUPABASE_PUBLISHABLE_KEY`: `sb_publishable_...`. It is public and compiled into the extension by design.
- `VITE_NOETIX_API_BASE`: backend URL ending in `/api/v1`.
- `VITE_NOETIX_WEB_URL`: website origin used for sign-in handoff.
- `VITE_NOETIX_WEB_ORIGINS`: comma-separated website origins accepted for extension messaging.

Copy `apps/web/.env.example` to `apps/web/.env` and set the same Supabase URL and publishable key, plus:

- `VITE_CHROME_EXTENSION_ID`: the published extension ID (or the local development ID).
- `VITE_CHROME_WEB_STORE_URL`: the exact Chrome Web Store listing URL; keep unset until the listing exists.

The website host must serve the Vite single-page app fallback for `/login` and `/account/billing` routes.

At extension build time, set `NOETIX_WEB_ORIGINS` to the comma-separated origins allowed to message the extension. Keep this list limited to the development website origin and the production website origin.

Copy `apps/backend/.env.example` to `apps/backend/.env`. Set the same Supabase URL and publishable key, plus:

- `SUPABASE_SECRET_KEY`: `sb_secret_...`; backend-only, never put it in the extension. Supabase API keys are sent using `apikey`, not as bearer tokens.
- `SUPABASE_JWT_ISSUER=https://<project-ref>.supabase.co/auth/v1` and `SUPABASE_JWT_AUDIENCE=authenticated`.
- `AUTH_SESSION_HASH_SECRET`: a private random value used to HMAC session IDs and OTP rate-limit bucket keys.
- `NOTION_CLIENT_ID`, `NOTION_CLIENT_SECRET`, `NOTION_REDIRECT_URI`, and `NOTION_TOKEN_ENCRYPTION_KEY` if users should connect Notion.
- The existing LLM and transcript provider keys as required by your deployment.

Generate independent random values locally (do not commit them):

```powershell
python -c "import secrets; print(secrets.token_urlsafe(48))"
python -c "import base64,secrets; print(base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip('='))"
```

Use the first output for `AUTH_SESSION_HASH_SECRET` and the second for `NOTION_TOKEN_ENCRYPTION_KEY`. Back up the Notion encryption key securely; losing it makes saved Notion credentials unreadable. To rotate it, decrypt/re-encrypt stored tokens through a controlled maintenance procedure before replacing the key.

## 3. Apply database migrations

Use two database URLs:

- `MIGRATION_DATABASE_URL`: a Supabase database administrator connection used only by Alembic.
- `DATABASE_URL`: the restricted `noetix_runtime` role used by the API, with the runtime password set in the URL. Use TLS and the Supabase Cloud connection URL/pooler settings appropriate to your deployment.

Generate a password of at least 32 characters for `NOETIX_RUNTIME_DB_PASSWORD`. The migration creates or updates the `noetix_runtime` login with this password, grants only application table/function access, forces RLS, installs owner/system policies, and creates the profile trigger. Then run from `apps/backend`:

```powershell
$env:MIGRATION_DATABASE_URL = 'postgresql+psycopg://<admin-user>:<password>@<db-host>:5432/postgres?sslmode=require'
$env:NOETIX_RUNTIME_DB_PASSWORD = '<random-password-at-least-32-characters>'
uv run alembic upgrade head
```

Set `DATABASE_URL` to the same host/database using `postgresql+asyncpg://noetix_runtime:<runtime-password>@...`. Keep the admin URL out of the API process. The runtime role is `NOBYPASSRLS`, and the extension never receives the secret key or database credentials. Review [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security) and [API key handling](https://supabase.com/docs/guides/getting-started/api-keys).

The callback URL for Notion OAuth must exactly match `NOTION_REDIRECT_URI` in the Notion integration settings. In Notion, grant read/search and insert-content capabilities, then have each user share the desired destination page with the integration. Tokens are AES-GCM encrypted before storage.

## 4. Guest use, CORS, and deployment

Guests may fetch one video's transcript and generate its summary; those results remain in extension storage. The one-video marker is local to the extension installation. These guest API operations are intentionally public and must not return or persist user-owned account data. `POST /api/v1/content/import` requires a valid bearer token before attaching the saved transcript and optional summary to an account.

`CORS_ORIGIN_REGEX` must match the published extension origin and website origin, for example `^(chrome-extension://<extension-id>|https://<web-origin>)$`. Keep it anchored; do not allow `*`. The extension's `externally_connectable.matches` and message listener enforce the same website-origin allowlist. The extension requests host permissions for configured API and Supabase origins.

## 5. Tests

Run unit tests:

```powershell
cd apps/backend
uv run pytest -q
```

For PostgreSQL RLS/rate-limit tests, set `TEST_DATABASE_URL` to a migrated test database reached as `noetix_runtime`, and `TEST_ADMIN_DATABASE_URL` to the test database as an administrator. The migration round-trip test creates a temporary database using `TEST_ADMIN_DATABASE_URL`, installs only a minimal Supabase Auth fixture, upgrades to head, downgrades to base, upgrades again, and checks Alembic metadata.

Run extension and website checks:

```powershell
cd apps/extension
npm run test
npm run typecheck
npm run build
```

```powershell
cd apps/web
npm run typecheck
npm run build
```
