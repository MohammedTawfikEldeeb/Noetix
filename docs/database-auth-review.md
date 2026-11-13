# Database and authentication review

## Findings

The initial written design in [`docs/plan.md`](plan.md) kept only user preferences and integration credentials in Postgres, and explicitly deferred transcripts, summaries, notes, and conversations. The [Figma architecture board](https://www.figma.com/board/sAWz0PMBj2Pv0gyzhgj4B9/AI-Knowledge-Assistant-%E2%80%94-Product-Architecture?node-id=0-1&p=f&t=xZLWNw0b720eR6qb-0) also shows a `USERS` table with password hashes and a permanent YouTube content library (`CONTENT_ITEMS`, `TRANSCRIPTS`, `SUMMARIES`, `NOTES`, `HIGHLIGHTS`, `CONVERSATIONS`, and `MESSAGES`).

The current implementation had outgrown both descriptions: it had no SQLAlchemy data models or Alembic migrations, the API accepted content without authentication, and Notion used one server-wide token and parent page. The extension's Notes and Chat tabs were placeholders. The user confirmed that content and chat history should persist, so the revised schema below stores user-owned YouTube records.

## Drift and recommended changes

| Area | Original/current drift | Change and reason |
| --- | --- | --- |
| Authentication | Figma `USERS` contains email/password hash; Supabase Auth is the selected identity provider. | Use Supabase `auth.users` as the identity source and a `profiles` row keyed by its UUID. Do not store passwords or duplicate provider identities. |
| Preferences | Original plan allowed optional preferences but did not define a stable owner key. | Use one `user_preferences` row per profile, keyed by `user_id`, with checks on summary and export choices. |
| Integrations | Original plan omitted `user_id`; current Notion code shared one global API token and destination. | Store one OAuth connection per user/provider, encrypt access/refresh tokens at rest, and store the user's selected Notion page. |
| Content library | Original plan explicitly deferred saved content while Figma included it. | Persist YouTube content, transcript segments, summary versions, notes, highlights, chat conversations/messages, and export history, all owner-scoped. |
| Source support | Figma includes webpage content, while the product direction is YouTube-only. | Constrain `content_items.source_type` to `youtube` and require an 11-character YouTube video ID. |
| Ownership | A plain child `content_id` FK allows a row to reference another user's content if authorization is missed. | Add composite owner FKs (`content_id`, `user_id`) and matching RLS policies; child writes must match their parent owner. |
| Lifecycle | Figma treats summaries and chat as single records, with no explicit version/history rules. | Keep summary versions and timestamped chat messages; account deletion cascades through profiles and all owned rows. |
| Query support | Original design has no access paths for per-user history or content views. | Add indexes for user/update time, user/content/time, conversation message order, session expiry, and rate-limit expiry. |
| Constraints/types | The Figma board is conceptual and does not specify database-level validation. | Use UUID keys, `timestamptz`, bounded `varchar` fields, JSON only for provider scopes/preferences, checks for enumerated values and numeric ranges, and unique constraints for identities/content versions. |
| Vector retrieval | Figma shows `CONTENT_CHUNKS`, but the current assistant has no embeddings or retrieval pipeline. | Defer chunk/embedding storage until retrieval is implemented; the transcript is currently the grounded context for chat. |

## Implemented schema

- `profiles`: primary key and cascading foreign key to `auth.users.id`; display name and avatar only.
- `user_preferences`: one-to-one profile preferences.
- `integration_connections`: one Notion connection per user/provider; encrypted credentials, workspace and selected destination page.
- `content_items`: a user's unique YouTube video, metadata, processing state, and canonical URL.
- `transcripts` and `transcript_segments`: one transcript per user/video, with ordered timestamped segments.
- `summaries`: versioned quick/detailed summary records per video.
- `notes` and `highlights`: private user annotations tied to an owned video.
- `conversations` and `messages`: per-video chat history with role and chronological ordering.
- `exports`: destination, content type, result, and external URL.
- `usage_events`: deduplicated, typed usage counters.
- `oauth_states`: single-use, expiring, hashed Notion OAuth state values.
- `revoked_auth_sessions`: HMAC-hashed Supabase session IDs for immediate backend logout enforcement.
- `auth_rate_limits`: HMAC-hashed phone/IP buckets for OTP send and verify limits.

Supabase retains ownership of `auth.users`, `auth.identities`, and `auth.sessions`. A database trigger provisions the matching profile on signup. Sign-in methods are Google OAuth, Sign in with Apple, and phone SMS OTP only. Multiple identities link to one Supabase user using Supabase Auth identity linking; no application identity table is needed.

## Auth and access model

1. The extension uses only the Supabase project URL and publishable key. Supabase issues/refreshes the user session.
2. The extension sends the access JWT to the Python API in `Authorization: Bearer ...` and refreshes once after an API 401.
3. The backend verifies the signature against Supabase JWKS (or the configured legacy HS256 key), issuer, audience, expiration, UUID subject/session, and authenticated role.
4. The backend opens a transaction as the restricted `noetix_runtime` Postgres role and sets transaction-local JWT subject claims. `auth.uid()` drives forced RLS on user tables.
5. API queries also filter by the authenticated user, and composite owner foreign keys protect child rows. The service-role/secret key is used only by backend account administration and is never bundled into the extension.
6. Logout revokes the hashed session in the application database before asking Supabase to end the session. Account deletion requires recent authentication; Apple identities also require provider token revocation, and deleting `auth.users` cascades through application data.

OTP sends are limited to 3 per phone and 20 per source IP per 15 minutes; verification is limited to 6 per phone and 40 per source IP. Supabase's native limits remain enabled. Raw phone numbers are normalized to E.164 before being sent to Supabase; raw OTPs and passwords are never stored.

## Known boundaries

- Supabase/Google/Apple/SMS provider credentials and callback URLs must be configured in the target Supabase project before sign-in can work.
- The backend's local migration tests use a minimal `auth.users`/`auth.uid()` fixture; deploy migrations against a real Supabase project only after reviewing its managed Auth schema and backup policy.
- CAPTCHA is supported as a backend requirement flag, but the extension does not yet render a CAPTCHA challenge. Leave `SUPABASE_CAPTCHA_REQUIRED=false` until a challenge UI/provider is configured; rely on the built-in and database OTP limits in the meantime.
- Production CORS should contain the exact Chrome extension origin, and production runtime traffic must use TLS.
