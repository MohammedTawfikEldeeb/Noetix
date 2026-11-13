# Supabase Auth and database setup

## 1. Configure Supabase Auth

Create a Supabase Cloud project. In **Authentication → Sign-in / Providers**, enable Google, Apple, and Phone; disable password/email and every provider that Noetix does not support. Configure manual identity linking so a signed-in user can connect Google, Apple, or a verified phone to the same account. Supabase stores the identities in `auth.users`/`auth.identities`; Noetix stores only the profile UUID and application data.

Set a short access-token lifetime (one hour is a reasonable starting point). The API verifies issuer, audience, signature, expiry, role, and session UUID on every request, and checks its session revocation table; after sign-out, a copied access token is rejected. Do not log or copy bearer tokens.

### Google

1. Create an OAuth client in Google Cloud for a web application.
2. In Supabase's Google provider settings, enter the Google client ID and client secret.
3. Add Supabase's callback URL (`https://<project-ref>.supabase.co/auth/v1/callback`) as an authorized redirect URI in Google Cloud.
4. Add the Chrome extension callback to Supabase's **Additional Redirect URLs**. The extension obtains its exact value from `chrome.identity.getRedirectURL()`; it looks like `https://<extension-id>.chromiumapp.org/`. Configure separate development and production extension IDs.

### Apple

1. In Apple Developer, create a Sign in with Apple Services ID and enable it for your app.
2. Set Supabase's callback URL (`https://<project-ref>.supabase.co/auth/v1/callback`) as the Services ID return URL and configure the required domain.
3. Add the Services ID, Apple Team ID, Key ID, and private key to Supabase's Apple provider settings.
4. Add the extension's `chrome.identity.getRedirectURL()` value to Supabase's allowed redirect URLs.
5. Set `APPLE_CLIENT_ID` to the Services ID and `APPLE_CLIENT_SECRET` to a current Apple client secret in the backend environment. The backend uses these only to revoke Apple authorization during account deletion. Rotate the Apple client secret before it expires.

### Phone OTP

Enable Phone in Supabase Auth, configure an SMS provider and its credentials, and set its OTP message template. Keep Supabase's built-in phone OTP limits enabled. The backend also limits each normalized phone to 3 sends and 6 verifications per 15 minutes, and each source IP to 20 sends and 40 verifications per 15 minutes. If you enable Supabase CAPTCHA, first add a CAPTCHA challenge to the extension; the current extension does not render one, so keep `SUPABASE_CAPTCHA_REQUIRED=false` until that UI exists.

Supabase provider setup references: [Google](https://supabase.com/docs/guides/auth/social-login/auth-google), [Apple](https://supabase.com/docs/guides/auth/social-login/auth-apple), [Phone OTP](https://supabase.com/docs/guides/auth/phone-login), and [identity linking](https://supabase.com/docs/guides/auth/auth-identity-linking).

## 2. Configure extension and backend environment

Copy `apps/extension/.env.example` to `apps/extension/.env` and set:

- `VITE_SUPABASE_URL`: project URL from Supabase.
- `VITE_SUPABASE_PUBLISHABLE_KEY`: `sb_publishable_...`. It is public and compiled into the extension by design.
- `VITE_NOETIX_API_BASE`: backend URL ending in `/api/v1`.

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

## 4. CORS and deployment

`CORS_ORIGIN_REGEX` defaults to a Chrome extension origin pattern. In production, set it to an anchored regex for the published extension ID, for example `^chrome-extension://abcdefghijklmnopabcdefghijklmnop$`. Do not allow `*`. The extension requests host permissions for the configured HTTPS API and Supabase origins.

For the Supabase dashboard, OAuth callback URIs are the Supabase callback URL, while the post-auth redirect allow-list also includes the Chrome extension `chromiumapp.org` callback. Configure both correctly; they serve different redirects.

## 5. Tests

Run unit tests:

```powershell
cd apps/backend
uv run pytest -q
```

For PostgreSQL RLS/rate-limit tests, set `TEST_DATABASE_URL` to a migrated test database reached as `noetix_runtime`, and `TEST_ADMIN_DATABASE_URL` to the test database as an administrator. The migration round-trip test creates a temporary database using `TEST_ADMIN_DATABASE_URL`, installs only a minimal Supabase Auth fixture, upgrades to head, downgrades to base, upgrades again, and checks Alembic metadata.

Run extension checks:

```powershell
cd apps/extension
npm run test
npm run typecheck
npm run build
```
