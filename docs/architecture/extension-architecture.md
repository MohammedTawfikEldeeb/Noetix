# Noetix Extension — Architecture & Data Management

> Status: implemented on branch `new_chach_arch` (November 2026). Supersedes Section 4 ("Video Cache System") of `docs/Agent.md`.

## 1. Final architecture

```text
apps/extension/
├── entrypoints/                      # WXT entrypoints (locations unchanged)
│   ├── background.ts                 # Service worker: messaging hub, single writer for shared local data
│   ├── sidepanel/{index.html,main.tsx,sidepanel.tsx}   # sidepanel.tsx = 9-line root (auth gate → VideoPanel)
│   └── youtube.content/index.ts      # YouTube toolbar + player bridge (unchanged)
├── features/
│   ├── auth/
│   │   ├── components/               # AccountSettings (persists language), AuthPanel (unused, pre-existing)
│   │   ├── hooks/useAuthSession.ts   # session restore, website hand-off, sign-out cleanup
│   │   ├── services/auth.service.ts  # Supabase client, authenticatedFetch/apiFetch (the one HTTP client)
│   │   ├── services/web-app.ts       # web-app links (sign-in hand-off)
│   │   └── session/auth-handoff.ts   # pending website session (chrome.storage.session)
│   ├── content/                      # Unified ContentItem identity + shared cache
│   │   ├── types/content.types.ts    # ContentSource, ResourceKey (`youtube:<id>` / `webpage:<pageId>`)
│   │   ├── services/content.api.ts   # /content endpoints (youtube, webpage, import, process)
│   │   ├── hooks/useActivePage.ts    # active-tab page tracking
│   │   └── cache/                    # types, patches, guards, messages, coordinator, migration, client, selectors
│   ├── video/                        # YouTube-specific: VideoPanel, video-cache policy, player client, guest video, panel actions
│   ├── webpage/                      # Webpage-specific: WebPagePanel, webpage-cache policy, page-agent client, guest page store, events
│   ├── transcripts/                  # Segment types, transcript stream API, fingerprint/context utils
│   ├── summaries/                    # summary UI, summary API, summary-cache (keys + validity)
│   ├── notes/                        # Note type + notes API (shared by YouTube and webpages)
│   ├── highlights/                   # Highlight type + API + anchor utils (shared)
│   ├── chat/                         # chat UI, chat API, suggestion validation, suggestion/asked-question store
│   ├── preferences/                  # typed preferences, snapshot storage, backend sync
│   └── exports/                      # Markdown builders, Notion/Obsidian export, ExportMenu, pending export
├── infrastructure/
│   ├── api/{api-errors.ts,sse.ts}    # backend error parsing, one SSE reader
│   ├── messaging/runtime-messaging.ts# typed request/response + background router
│   └── storage/
│       ├── chrome-storage.ts         # KeyValueStorage adapter, quota errors
│       └── cache/{cache-store.ts,cache-policy.ts,cache.types.ts,json-size.ts}   # generic index-backed cache
├── shared/utils/{guards,serial-queue,tabs,text,url}.ts
├── styles/                           # unchanged
└── tests/                            # 9 files, 92 tests (+ helpers/memory-storage.ts)
```

Dependency direction: `entrypoints → features → infrastructure/shared`. Infrastructure never imports features. Background-only modules (`*.coordinator.ts`, `guest-page.store.ts`, `cache-store.ts`) are never imported by UI code; UI uses the matching `*.client.ts`.

## 2. Backend integration audit

All endpoints are under `/api/v1` and authenticated with `Authorization: Bearer <Supabase access token>` unless noted. Ownership is enforced server-side (`user_id` from the token; every query filters by it).

| Resource | Method & path | Request | Response | Auth | Frontend service |
|---|---|---|---|---|---|
| Content item (YouTube) | GET `/content/youtube/{video_id}` | — | `{id, video_id, url, title, author, processing_status, transcript{language,segments}, summary{id,type,text,output_language}, notes[], highlights:[], conversations[]}` | required | `content.api.getYoutubeContent` |
| Content item (webpage) | POST `/content/webpage` | `{url, title, extracted_text≤160k}` | the full saved page (same shape as GET, plus `content_id`) — no follow-up GET needed | required | `content.api.saveAndLoadWebpage` |
| | GET `/content/webpage/{page_id}` | — | `{id, page_id, url, title, extracted_text, text_sha256, summary, selection_summaries[], notes[], highlights[], conversations[]}` | required | `content.api.getWebpage` |
| Guest import | POST `/content/import` | `{source_url, title, author, language, transcript[], summary}` | `{content_id}` | required | `content.api.importGuestVideo` |
| Library | GET `/content/library` | — | items | required | *not used by the extension* |
| Transcript + segments | GET `/transcripts/youtube/{video_id}/stream` (SSE) | — | `stage`, one `chunk{segments}`, `result{content_id,language,title}`; served from a shared server cache, guest provider fetches rate limited per IP | optional | `transcript.api.streamYoutubeTranscript` |
| Summary (video) | POST `/summaries/stream` (SSE) | `{video_title, source_url, summary_type, force_regenerate}` — the transcript is read server-side | `delta`/`error` | optional | `summary.api.streamVideoSummary` |
| Summary (page/selection) | POST `/summaries/webpage/stream` (SSE) | `{content_id, selection_text?, summary_type, force_regenerate}` | `delta`/`error`; result saved in `summaries` | required | `summary.api.streamWebpageSummary` |
| Suggested questions | POST `/summaries/questions` | `{video_title, source_url}` — transcript read server-side; requested only when the Chat tab opens | `{questions[{question,context}]}` | optional | `summary.api.fetchQuestionSuggestions` |
| Notes | POST `/content/{content_id}/notes` | `{body, start_seconds?, source_text?, instruction?}` | note | required | `notes.api.createNote` |
| | PATCH `/content/notes/{note_id}` | `{body}` | note | required | `notes.api.updateNote` |
| | DELETE `/content/notes/{note_id}` | — | 204 | required | `notes.api.deleteNote` |
| | POST `/content/{content_id}/notes/draft` | `{start_seconds, instruction}` | `{body, source_text}` | required | `notes.api.draftVideoNote` |
| | POST `/content/webpage-note-draft` | `{content_id, selected_text?, instruction}` | `{body, source_text}` | required | `notes.api.draftWebpageNote` |
| Highlights | POST `/content/{content_id}/highlights` (upsert by text+anchor) | `{selected_text, color, anchor_data{exact,prefix,suffix}}` | highlight | required | `highlights.api.saveHighlight` |
| | DELETE `/content/highlights/{highlight_id}` | — | 204 | required | `highlights.api.deleteHighlight` |
| Conversations | GET `/chat/conversations?content_id=` | — | `{items[{id,title,updated_at}]}` (≤50) | required | `chat.api.listConversations` |
| Messages | GET `/chat/conversations/{id}` | — | `{id, title, messages[{id,role,body,created_at}]}` | required | `chat.api.getConversationMessages` |
| | POST `/chat/{content_id}/messages` (SSE) | `{conversation_id?, body}` | `delta`, `done{conversation_id}`, `error` | required | `chat.api.sendChatMessage` |
| Profile | GET `/auth/me` | — | `{id, display_name, created_at}` — identity only | required | — |
| Preferences | GET `/auth/preferences` | — | the 7 preference fields (the AI model is not one of them) | required | `preferences.service.fetchPreferences` |
| | PUT `/auth/preferences` | any subset of the 7 preference fields | saved preferences (same shape as GET) | required | `preferences.service.updatePreferences` |
| AI models | GET `/models` | — | `{plan, default, models[{id, display_name, provider, description, context_window, capabilities, is_premium, is_default, locked, required_plan, credits_per_typical_request}]}`; `locked` is display-only | optional (guests see the free plan) | `models.service.fetchModelCatalog` |
| Credits | GET `/billing/me` | — | `{plan, status, period_end, credits{balance, monthly_allowance}, premium{used, cap}?}` | required | `models.service.fetchBillingOverview` |
| | GET `/billing/usage` | `?limit&before` | `{items[{created_at, route, model, status, input_tokens, output_tokens, credits}], has_more}` | required | — |
| Notion | GET `/integrations/notion` | — | `{connected, workspace_name, target_page_id, target_page_name}` | required | `preferences.service.fetchNotionConnection` |
| | GET `/integrations/notion/pages`, PUT `/integrations/notion/target` | `{target_page_id, target_page_name}` | pages / ok | required | `AccountSettings`, web preferences page |
| Exports | POST `/exports/notion` | `{content_id, content_type}` | `{page_url}` | required | `export.service.exportToNotion` |
| Auth | Supabase Auth (Google OAuth PKCE via `chrome.identity`); POST `/auth/session`, `/auth/logout`, phone OTP routes | | | | `auth.service` (session), web app (logout/phone) |

**Gaps (documented, not faked in the frontend):**

- No message pagination on `GET /chat/conversations/{id}`; the client fetches history lazily and keeps only the last 50 messages locally.
- Highlights are rejected for YouTube content (`400 Highlights are only supported for web pages`); there is no YouTube highlight UI.
- No PATCH for highlights; color changes reuse the POST upsert.
- No endpoint to delete or hide a saved selection summary; "remove" hides it in the panel only.
- No endpoint lists summaries per type/language; `GET /content/*` returns the summary for the user's *saved* preferences only.
- `summaries.model` is now recorded for every generated summary, but it is not returned and cached summaries are not keyed by model. Switching model does not regenerate an existing summary; the user regenerates explicitly. The client keys summaries by `SUMMARY_GENERATION_VERSION`.
- The `exports` table has no extension-facing endpoint.
- Guest webpage highlights/notes have no bulk import endpoint; they are uploaded one by one through the normal highlight/note endpoints (guest *videos* use `/content/import`).

## 3. Data ownership

| Data | Owner | Local copy | Evictable? |
|---|---|---|---|
| Notes, highlights, conversations, messages, saved summaries | **Backend** | `userData` mirror (notes, highlights, conversation list, last 50 messages/conversation) | Mirror only — eviction never touches backend data |
| User preferences | **Backend** (`user_preferences`) | `noetix.preferences.v2.<user>` snapshot | No (removed on sign-out) |
| Profile + Notion status | **Backend** | `noetix.authMeProfile.v1.<user>` (15-min TTL) | No (removed on sign-out) |
| Transcripts/segments, generated summaries, page text, selection summaries, suggested questions, content metadata | Regenerable / backend | `artifacts` entry | **Yes** — TTL 30 d, stale after 7 d, LRU, 5 MB / 150 entries extension-wide |
| Guest webpage notes & highlights | **This device** until sign-in, then **Backend** | `noetix.webpageGuest.v1.<pageId>`; each item is uploaded when the page next opens signed in, and deleted locally only after the backend accepts it | **Never** |
| Guest-processed video content (transcript, summary, suggestions) | regenerable | `artifacts` entries under the `guest` owner; moved into the account at sign-in (`adoptGuest`) | Yes (same TTL/LRU as other artifacts) |
| Guest video | This device until sign-in import | `guestVideoId`, `pendingGuestResult` | Never (cleared only after a successful import) |
| Supabase session | Supabase Auth | `chrome.storage.local` via the Supabase client (persistent sessions require it) | n/a |
| Extension's own new session, between the website's one-time code and the Supabase client | transient | `chrome.storage.session.pendingAuthSession` (memory-only, not readable by content scripts) | consumed once |

Mirrors are written **only after a backend write succeeds**, and are always revalidated against the backend when content opens (`staleAfterMs: 0`). There are no offline mutations, so no pending-operation queue was added (the product never had offline editing).

## 4. Data flows

### YouTube video loading
```text
Side panel opens on youtube.com/watch
  └─ readContentCache(user, youtube:<id>) ──msg──▶ background coordinator ─▶ CacheStore
       ├─ hit: paint title, transcript, summary (if valid for type+language+transcript fingerprint),
       │       notes, last conversation's recent messages
       └─ revalidate once per open: GET /content/youtube/{id}
             └─ update UI ─▶ cacheYoutubeContent(): patchArtifacts + patchUserData(replace)
  Transcript/Notes/Chat tab without transcript ─▶ GET /transcripts/youtube/{id}/stream
             └─ chunks stream into UI ─▶ patchArtifacts(setTranscript)
  Chat tab opened ─▶ GET /chat/conversations/{id} (lazy) ─▶ patchUserData(setMessages)
```

### Webpage loading
```text
Site access granted ─▶ inject page-agent ─▶ extract readable text (no HTML)
  └─ canonicalUrl ─▶ pageId = sha256(url); contentHash = sha256(text)
  ├─ signed out: read guest store (device-only) ─▶ repaint highlights
  └─ signed in: readContentCache(user, webpage:<pageId>) ─▶ instant paint
       ├─ cached text hash == contentHash and contentId known ─▶ GET /content/webpage/{pageId}
       └─ new or changed page ─▶ POST /content/webpage + GET (backend stores new text)
       └─ cacheWebpageContent(): setWebpage (invalidates page summaries on hash change) + mirror replace
```

### Summary retrieval and generation
```text
Requested (type, language)
  ├─ selectCachedSummary(key = page:<type>:<lang>, sourceVersion = transcript fingerprint | page hash,
  │                      generationVersion) ─▶ show if all match
  ├─ else backend saved summary (GET /content/*) when it matches the user's preferences
  └─ else stream POST /summaries/stream | /summaries/webpage/stream ─▶ patchArtifacts(putSummary)
Language/type change (settings, another panel, web app) ─▶ PUT /auth/preferences ─▶ snapshot ─▶
  subscribeToPreferences in every panel ─▶ clear summary ─▶ the flow above re-runs
```

### Notes and highlights
```text
User action ─▶ notes.api / highlights.api (backend) ──success──▶ update UI ─▶ patchUserData(upsert/remove)
                                                └─failure──▶ error shown; UI and mirror unchanged
Signed out (webpages) ─▶ mutateGuestPage ──msg──▶ background GuestPageStore (serialized) ─▶ repaint page
Page load ─▶ page-agent asks NOETIX_GET_PAGE_HIGHLIGHTS ─▶ guest store, then the user's mirror
```

### Chat history retrieval
```text
Open content ─▶ conversation list from GET /content/* (metadata only) + cached recent messages
Open Chat tab ─▶ GET /chat/conversations/{latest} ─▶ replace messages ─▶ mirror keeps the last 50
Send ─▶ POST /chat/{content_id}/messages (SSE) ─▶ done{conversation_id} ─▶ patchUserData(appendMessages)
```

### Cache synchronization
```text
Side panel / any context                      Background service worker
  readContentCache / patch* / removeUser ──▶  createRuntimeRouter → validate payload (guards)
                                              → ContentCacheCoordinator.enqueue (one serial queue)
                                                 → first op per worker: legacy migration (idempotent)
                                                 → CacheStore.get → apply patches → CacheStore.put
                                                    (entry + index in one storage.set; TTL/LRU; quota relief)
                                              ◀── RuntimeResponse { ok, data | error }
```

## 5. The four cache problems

1. **Multiple execution contexts.** All shared-cache mutations go through the background `ContentCacheCoordinator` via typed messages (`NOETIX_CACHE_READ_CONTENT`, `…_PATCH_ARTIFACTS`, `…_PATCH_USER_DATA`, `…_REMOVE_USER`). Payloads are validated structurally. The UI sends *patches*, not whole snapshots, so the read-modify-write happens inside the background queue. Previously the UI read a snapshot and wrote it back in a second message, and concurrent flows overwrote each other — the in-background queue could not prevent that. Guest webpage data is coordinated the same way (`GuestPageStore`). MV3 lifecycle: the queue is in memory. Every task leaves storage consistent on its own (entry and index are written in one `storage.set`; removals update the index first, and orphans are swept on install/update). The migration retries on the next worker start. This is single-writer coordination inside one extension on one device — not a cross-device or cross-process lock.
2. **Unnecessary writes.** `lastAccessedAt` lives only in the index and is written at most once per `accessThrottleMs` (default 5 min, configurable) per entry. Reads never rewrite entry data.
3. **Whole-cache read/write.** Each content item has its own key per kind (`noetix.contentCache.v3.{artifacts|userData}.<user>.<resourceKey>`) plus one small index (`noetix.contentCache.v3.index`) holding only lookup/eviction metadata. Writing one item rewrites that item and the index, never other items.
4. **Budget.** Budgets are extension-wide per kind (all users combined): artifacts 5 MB/150 entries, mirrors 1.5 MB/300 entries. That is ~6.5 MB of Chrome's 10 MB `storage.local` quota, leaving room for never-evicted data. Size estimates add the storage key plus a 256-byte index overhead per entry. TTL runs first, then LRU. An entry larger than the whole budget is refused (and any outdated copy removed) instead of being stored unindexed — the old code leaked such entries. On a quota error the store frees the oldest 25% of evictable entries (artifacts first) and retries once, otherwise it throws `StorageError`. Eviction only ever deletes cache keys. It cannot reach guest data, preferences, the auth session, or anything on the backend.

## 6. Migration

`ContentCacheMigration` runs on the first cache operation of each worker and on install/update:

1. Detects `noetix.videoCache.v1` (monolithic) and `noetix.videoCache.v2.index` + per-video keys.
2. Converts each snapshot. Transcript, summaries, page text, selection summaries and suggestions become `artifacts`. Summaries are re-keyed to `page:<type>:<lang>`, stamped with the transcript fingerprint or page hash, and marked generation 1 so they stay usable. Notes, highlights, conversations and chat histories (trimmed to 50) become the `userData` mirror. Webpage snapshots get a computed content hash.
3. Newest copy wins: an existing v3 entry newer than the legacy copy is kept (idempotent re-runs).
4. Verifies every written entry by reading it back (schema and source).
5. Removes legacy keys only after verification, including unindexed v2 snapshots leaked by the old eviction bug.
6. Any failure keeps all legacy data. Reads keep working, and the next worker start retries.
7. A storage lock (`noetix.contentCache.migrationLock`, 2-minute staleness) prevents interleaved runs. It is released in `finally`.

Other formats:
- Guest page data keeps its key (`noetix.webpageGuest.v1.*`), so no migration is needed.
- `pendingAuthSession` is read once from its legacy `storage.local` location and then removed.
- The old preference keys (`noetix.outputLanguage.v1.*`, `noetix.preferences.v1.*`) mirrored backend data only. They are no longer written and are removed on sign-out.
- Sign-out cleanup still runs only on sign-out, as before. It removes the user's cache entries and per-user UI keys and leaves other users intact.

## 7. Behavior changes worth knowing

- Signed-out use is cached on the device too. Opening a video you already processed makes no transcript, summary or suggestion request; signing in moves that cache into the account and imports the guest video once, so nothing is regenerated.
- A fresh cached transcript is used without a network request (the Reload button still forces one).
- Summary generation is single-flight, and the guest import cannot start twice.
- Changing language in the extension now persists through `PUT /auth/preferences`. Before, it only updated a local snapshot, which `/auth/me` overwrote within 15 minutes. The webpage panel's language change was never saved at all.
- The shared preference snapshot is written only after the backend confirms, so no panel fetches content under a language the backend has not stored. The settings dropdown still updates optimistically and reverts on failure.
- Opening cached content makes one backend revalidation request, so notes and highlights edited elsewhere appear. Before, a fresh webpage cache made zero requests and could show outdated user data for up to 30 days.
- A webpage whose text changed is re-uploaded, and its cached page summary is invalidated.
- Chat history is fetched when the Chat tab opens, not on every content load.
- A transcript stream that ends without a result no longer triggers an endless reload loop.
- A failed webpage note delete restores the note in the UI.

### AI models, plans and credits

The backend is the only authority. The extension displays what `GET /models` and `GET /billing/me` return and never decides entitlement.

- **Registry.** Models, per-1M-token prices, credit multipliers, plans and plan access live in the database (`ai_models`, `plans`, `plan_models`, `billing_settings`), seeded from `apps/backend/app/services/billing/catalog.json` by `python -m app.services.billing.seed`. Changing a price, multiplier, plan access or default is a data edit and a re-seed; the catalog cache refreshes within 60 seconds and no frontend change is needed. A model with no prices stays inactive (a DB constraint refuses to activate it). While no model is active, AI calls fall back to the legacy env-configured provider, unmetered.
- **Request path.** Every AI route calls `authorize_ai_call` before streaming: it resolves the model (the `X-Noetix-Model` request header, else the plan default; a header naming a model outside the plan is refused), grants the period's allowance lazily, and refuses with `402 insufficient_credits` / `402 premium_cap_reached` / `403 model_not_in_plan`. `MeteredLLM.stream_chat` then reserves a worst-case hold, streams, and settles at the provider-reported usage in a `finally`, so a disconnect or provider failure still settles: unused credits are refunded and a failed request that produced nothing is free. Ledger writes use a system session; users can read but never write `credit_grants`, `credit_ledger` or `usage_events`.
- **Credits.** Stored as integer micro-credits. `provider cost (input, cache read/write, output at their own prices) x model multiplier x safety factor / EGP per credit`. Buckets are spent soonest-expiry first. The ledger is append-only and per-user advisory-locked, so concurrent requests cannot double-spend.
- **Subscriptions.** `apply_event` (`subscriptions.py`) takes provider-agnostic lifecycle events (created, upgraded, downgraded, renewed, cancelled, expired, payment failed). No payment provider is integrated; a future adapter only maps its webhooks to these events. No subscription row means the free plan on a calendar month.
- **The chosen model is per request, not a preference.** The extension keeps the choice on the device (`chrome.storage.local`) and sends it as `X-Noetix-Model` on every AI request (`withSelectedModel`); nothing is stored server-side, so switching costs no network call and what is selected is exactly what runs. A refused model (plan change) resets the choice to Auto and refreshes the list.
- **No polling for plan data.** `model-store` keeps one shared copy of the catalog (10 minute TTL, also in `chrome.storage` so a reopened panel paints instantly) and the balance (5 minute TTL), with a single in-flight request per user. Every AI response returns the remaining balance (`credits.balance` on the SSE `done` event or JSON body), which the API layer publishes through `credit-events` and the store applies with no request.
- **Client errors.** `ApiRequestError` carries `code` and `requiredPlan`. In-stream SSE error events with a billing code keep their status and code, and `UpgradeNotice` shows a plan or credits link next to the ordinary error text.
- **Plan features and limits.** Each plan carries numeric caps (`limits`: saved highlights, saved notes; null means unlimited) and on/off `features` (`export_obsidian`, `export_notion`), exposed by the public `GET /plans` and, for the signed-in user, `GET /billing/me`. Highlight and note creation are refused with `402 plan_limit_reached`, and Notion export with `403 feature_not_in_plan`, both naming the cheapest plan that fixes it. Obsidian, Markdown and TXT files are generated inside the extension, so the Obsidian lock is enforced in the export dialog only; it protects the user's own data, not a server resource.
- **Plan sizing rule.** The worst case (every credit spent at multiplier 1.0) must cost at most 20% of the plan price, so revenue is at least 5x provider cost; a test fails the build if a catalog edit breaks this. Free is capped at 1.5 EGP of provider cost per user per month.
- **Known gaps.** A crash between reserve and settle leaves that request's hold charged (a stale-hold sweeper is not built). Guests use the free default model with a per-IP limit and no ledger. Rollover is supported (`plans.rollover_max`) but set to 0 for every plan.

## 8. Remaining issues

- No ESLint configuration exists in the repository, so lint was not run.
- The two panel components are still large (≈1,000 / 880 lines), mostly JSX. Further splitting them into tab subcomponents and hooks is UI work that was out of scope.
- `features/auth/components/AuthPanel.tsx` (email/password) is exported but not rendered anywhere. It predates this refactor and was left in place.
- No browser-level E2E test of the side panel. Verification is unit/integration tests, typecheck and production build.
- `docs/Agent.md` lists Tailwind/Zustand/TanStack Query, but the extension uses none of them.
