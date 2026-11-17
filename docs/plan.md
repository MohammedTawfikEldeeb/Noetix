# Noetix — Product and Development Plan

**Version:** 1.1
**Brand:** Noetix
**Repository strategy:** Single monorepo with independently deployable extension and backend apps  
**Product:** AI-powered Chrome Extension  
**Primary interface:** Chrome Side Panel  
**Website:** Public intro page, Google sign-in, and placeholder billing/account page
**Backend:** FastAPI hosted on the product owner's VPS  
**Initial deployment:** Docker Compose + PostgreSQL  
**Queue strategy:** No Celery or Redis in the MVP

---

# 1. Product vision

Noetix turns YouTube videos into structured knowledge users can review and export to the tools they already use.

A user opens a YouTube video, launches the extension, retrieves its transcript, generates summaries and notes, asks questions, and exports the result to:

- Notion
- Obsidian-compatible Markdown
- Markdown (`.md`)
- Plain text (`.txt`)

**Core promise:** Understand content faster and move the useful result into the tools where you already work.

Noetix is not another note-taking platform or full knowledge-management dashboard. The website is a lightweight introduction, sign-in, and account entry point.

## Brand identity
- **Name:** Noetix
- **Tagline:** Understand More. Remember Better.
- **Brand concept:** an intelligent browser companion that connects information and turns content into useful understanding.
- **Logo direction:** Connected N ribbon mark; use standalone mark for extension/app icon and stacked or horizontal lockup for larger placements.
- **Palette:** Deep Indigo `#4338CA`, Electric Violet `#6366F1`, Warm Orange `#F97316`, deep navy text, and white/light neutral surfaces.
- **Visual style:** premium, minimal, clear, and intelligent. Preserve the current Stitch/Figma UI structure; apply the new name and brand assets without an unsolicited redesign.

# 2. Scope

## MVP features

### Website and account access
- Add a public Noetix intro page with an extension install link.
- Use website-based Google OAuth; do not sign in from the extension UI.
- Let guests process one video per extension installation. Keep guest transcript and summary locally until sign-in, then attach them to the authenticated account.
- Show plans with disabled checkout and “Pricing coming soon”; do not process payments or grant subscription entitlements.

### YouTube-first MVP
- Detect YouTube pages and capture URL/title/channel metadata.
- Show Highlights, Transcript, Summary, and Chat tabs in the side panel.
- Fetch existing YouTube transcripts through the FreeTranscriptAPI REST endpoint; keep its key on the backend and handle anonymous rate limits/free credits.
- Generate summaries from the produced transcript through the configured LLM provider.
- Display timestamped transcript segments.
- Generate quick and detailed summaries.
- Extract key takeaways and concepts.
- Generate chapter markers when supported.
- Ask questions about the current video.
- Create manual and AI-generated timestamped notes.

### Export
- Download Markdown.
- Download TXT.
- Export to Notion using official OAuth/API.
- Download Obsidian-compatible Markdown.
- Let users review/edit results before export.

## Explicitly out of scope
- Full web dashboard or permanent searchable personal knowledge library.
- Permanent personal knowledge library.
- Cross-source semantic search.
- Team collaboration.
- Live billing, payment processing, and subscription entitlements.
- Complex analytics.
- Mobile apps.
- Vector database.
- Self-hosted GPU inference.
- Celery and Redis.
- Silent unrestricted writing into local Obsidian vault folders.

# 3. User experience

## Main navigation
Keep the existing Stitch/Figma visual direction.

Suggested navigation:
1. Assistant
2. Summary
3. Transcript
4. Notes
5. Chat
6. Export action

Target side-panel width: 380–420px.

## Primary user flow

```text
User opens a YouTube video
                |
                v
       Chrome detects content
                |
                v
   Click injected YouTube Summarize
      or Noetix toolbar icon
                |
                v
       Chrome Side Panel opens
                |
                v
       Current video is detected
                |
                v
       Transcript supplied by an authorized source or user
                |
                v
      AI summary and key takeaways
                |
                v
        User reviews the result
                |
        +-------+--------+
        |       |        |
        v       v        v
      Ask AI  Add Note  Edit Result
        |       |        |
        +-------+--------+
                |
                v
           Export Dialog
                |
      +---------+----------+----------+
      |         |          |          |
      v         v          v          v
   Markdown    TXT       Notion    Obsidian
```

## Required UI states
- No YouTube video detected.
- Video detected.
- Retrieving captions.
- Transcribing audio.
- Generating summary.
- Generating notes.
- Completed.
- Transcript unavailable.
- Unsupported tab.
- Network/provider failure.
- Export in progress/success/failure.
- Notion not connected.
- Notion permission or rate-limit error.

Do not show fabricated progress percentages. Use stage-based progress if exact progress is unavailable.

The Side Panel should show a local indeterminate processing state while the synchronous request is in progress, then render the returned result. The extension service worker coordinates the YouTube content script, active tab, Side Panel, and API. Validate `chrome.sidePanel.open()` user-gesture requirements in the supported Chrome versions and provide a graceful fallback rather than assuming the panel can always be opened from any asynchronous context.

# 4. Technology stack

## Chrome Extension
- WXT
- React
- TypeScript
- Chrome Manifest V3
- Tailwind CSS
- Zustand
- TanStack Query
- Zod where useful


## Backend
- Python 3.12+
- FastAPI
- Pydantic v2
- SQLAlchemy 2
- Alembic
- PostgreSQL
- httpx
- Structured logging

## AI/content processing
- Configurable external LLM provider behind an interface.
- Configurable hosted Whisper-compatible transcription provider initially.
- Token-aware chunking for long inputs.
- Pydantic validation for structured output.

Select exact models/providers after evaluating quality, latency, cost, language support, and context length.

## VPS deployment
One Linux VPS initially, using Docker Compose:

```text
VPS
 |
 +--- Caddy or Nginx (HTTPS)
 |
 +--- FastAPI API container
 |
 +--- PostgreSQL container
 |
 +--- Backup process
```

The VPS runs the application and database. LLM and transcription inference initially use external APIs, so a GPU is not required.

# 5. Synchronous processing

For the MVP:
- Use normal FastAPI handlers and return each processing result in the request response.
- Keep processing logic independent of HTTP handlers.
- Add timeouts, validation, explicit error responses, and a clear retry action in the UI.
- Show an indeterminate processing state while the request is in progress; do not fabricate percentages or promise streaming progress.

# 6. API design

Base path: `/api/v1`

## Health
| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/health` | Liveness |
| GET | `/health/ready` | Dependency readiness |

## Extraction
| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/videos/process` | Process YouTube video content and return the result |

Request:

```json
{
  "source_type": "youtube",
  "url": "https://www.youtube.com/watch?v=example"
}
```

Supported source type: `youtube`.

## Transcript
| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/transcripts/search` | Search current transcript |

## AI
| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/summaries/generate` | Generate summary |
| POST | `/summaries/regenerate` | Regenerate summary |
| POST | `/insights/generate` | Generate takeaways/concepts |
| POST | `/chat` | Ask about current content |
| POST | `/notes/generate` | Generate note from the transcript |
| POST | `/notes/format` | Format note |

The chat should use the current source as context. Keep short conversation context in extension state; do not build a permanent conversation-history platform in the MVP.

## Export and Notion
| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/exports/markdown` | Generate Markdown |
| POST | `/exports/txt` | Generate plain text |
| GET | `/integrations/notion/connect` | Begin OAuth |
| GET | `/integrations/notion/callback` | Handle OAuth callback |
| POST | `/exports/notion` | Create Notion page |
| DELETE | `/integrations/notion` | Disconnect Notion |

Obsidian export reuses Markdown generation with optional YAML frontmatter and tags. For local files, the extension should download the `.md` file rather than promise unrestricted local vault access.

# 7. Export formats

## Markdown
Optional sections:
- Title and source URL.
- Processing date.
- Executive summary.
- Key takeaways.
- Concepts.
- Chapters/timestamps.
- Transcript.
- Notes.
- Tags/frontmatter.

Example:

```markdown
---
title: "Introduction to Large Language Models"
source: "https://example.com/video"
type: "video"
tags:
  - AI
  - LLM
---

# Executive Summary

...

# Key Takeaways

- ...

# Important Concepts

## Tokenization

...

# Chapters

- [00:15:30] Tokenization

# Notes

...
```

## TXT
Readable plain text without Markdown syntax.

## Obsidian
Markdown with optional YAML frontmatter, tags, source URL, and created date. MVP downloads a file. Do not promise direct filesystem writes.

## Notion
Use official OAuth, validate OAuth state, encrypt tokens at rest, let users choose a supported destination, create a page through the official API, and handle rate limits and errors.

# 8. Persistent data model

The persistence scope was expanded after the initial plan: save each user's YouTube library, transcripts, summary versions, notes, highlights, and video chat history. Supabase Auth remains the source of identity; application data is private to the corresponding `auth.users.id`. See [`database-auth-review.md`](database-auth-review.md) for the schema review and [`auth-and-database-setup.md`](auth-and-database-setup.md) for deployment configuration.

### Identity and integrations

- `profiles`: one-to-one with Supabase `auth.users`, using the same UUID.
- `user_preferences`: per-user summary/export preferences.
- `integration_connections`: per-user Notion OAuth credentials, encrypted at rest, plus the selected destination page.
- `oauth_states`, `revoked_auth_sessions`, and `auth_rate_limits`: short-lived or security metadata; OAuth state and rate-limit values are hashed.

### YouTube library

- `content_items`: one row for each video in a user's library; source type is constrained to `youtube`.
- `transcripts` and ordered `transcript_segments`.
- Versioned `summaries`, user `notes`, and timestamp-aware `highlights`.
- `conversations` and ordered `messages` per video.
- `exports` and `usage_events` for result history and accounting.

All user data tables use forced Row Level Security. Child records carry `user_id` and use composite foreign keys to ensure their parent video or conversation belongs to that same user. The schema uses UUID identifiers, timezone-aware timestamps, explicit checks/uniques, and indexes for library/history access. Vector chunks are deferred until the application adds embedding-based retrieval; chat currently uses the saved transcript as its context.

# 9. Processing pipelines

## YouTube

```text
Detect YouTube page
       |
Capture URL and metadata
       |
Process the content request
       |
Retrieve permitted captions
       |
Captions available?
    /       \
  Yes        No
   |          |
Normalize   Check permitted
captions    transcription source
   |          |
   +----+-----+
        |
Generate timestamped segments
        |
Generate summary and takeaways
        |
Return structured result
```

Never bypass DRM, access controls, or platform restrictions. If captions are unavailable and permitted audio is not available, explain the limitation.

## Chat

```text
User asks question
       |
Attach current source context
       |
Select relevant transcript chunks
       |
Build bounded prompt
       |
Call LLM
       |
Validate response
       |
Return answer with references
```

The assistant must distinguish source-supported information from general knowledge and admit when the source does not contain an answer.

# 10. Repository structure — single monorepo

Use one Git repository named `noetix` with separate applications. This keeps API contracts, extension behavior, and product documentation in sync while allowing independent builds and deployments.

```text
noetix/
├── apps/
│   ├── extension/             # WXT + React + TypeScript + Manifest V3
│   │   ├── entrypoints/
│   │   ├── components/
│   │   ├── features/
│   │   │   ├── assistant/
│   │   │   ├── video/
│   │   │   ├── summary/
│   │   │   ├── transcript/
│   │   │   ├── notes/
│   │   │   ├── chat/
│   │   │   └── export/
│   │   ├── services/
│   │   ├── stores/
│   │   └── wxt.config.ts
│   └── backend/               # FastAPI + Python
│       ├── app/
│       │   ├── main.py
│       │   ├── api/v1/
│       │   ├── core/
│       │   ├── db/
│       │   ├── schemas/
│       │   ├── services/
│       │   └── providers/
│       ├── alembic/
│       ├── tests/
│       ├── Dockerfile
│       └── pyproject.toml
├── packages/
│   └── api-contracts/         # Generated TS types from FastAPI OpenAPI
├── docs/
│   ├── Agent.md
│   ├── plan.md
│   ├── architecture.md
│   ├── api.md
│   └── deployment.md
├── infrastructure/
│   └── docker/
│       ├── compose.yaml
│       ├── Caddyfile
│       └── backup/
├── .github/workflows/        # Separate CI jobs for extension/backend
├── .env.example
├── .gitignore
└── README.md
```

Keep the frontend and backend independently runnable, tested, versioned at the app level if needed, and deployable. Use the extension's JS package manager (pnpm is a reasonable default if starting fresh) and `uv` or Poetry for Python. Generate TypeScript API types from FastAPI's OpenAPI schema; do not duplicate request/response shapes manually. Avoid adding Turborepo/Nx or another orchestration layer until parallel work or build times justify it.

## Why one monorepo
A single repository is the recommended MVP setup because the extension and backend are one product and their API contract changes together. Separate folders, dependencies, tests, CI workflows, and deployment pipelines preserve clear boundaries. Split into two repositories only if separate teams, access-control needs, or genuinely independent release processes emerge.

# 11. VPS deployment plan

1. Choose a Linux VPS with SSD storage and sufficient RAM for FastAPI and PostgreSQL.
2. Configure DNS for the API domain.
3. Configure SSH keys and restrict SSH access.
4. Configure firewall.
5. Install Docker and Docker Compose.
6. Configure environment secrets.
7. Deploy PostgreSQL with a persistent volume.
8. Deploy FastAPI.
9. Configure Caddy/Nginx and HTTPS.
10. Run Alembic migrations.
11. Configure automated database backups.
12. Configure log rotation and monitoring.
13. Test health/readiness endpoints.
14. Configure the extension's production API URL.

Do not expose PostgreSQL publicly. Expose only HTTPS and restricted administrative access. The exact VPS size/provider should be selected after estimating traffic and processing requirements.

# 12. Development roadmap

## Phase 0 — Audit and setup
- Inspect Stitch-exported UI and current repository.
- Confirm screens and reusable components.
- Agree API contracts.
- Create environment templates.
- Select initial LLM and transcription providers.

**Deliverable:** agreed project skeleton and interfaces.

## Phase 1 — Extension foundation
- Configure WXT, React, and Manifest V3.
- Implement side panel.
- Implement background/content-script messaging.
- Inject the YouTube **Summarize** action into the video action area.
- Open the Chrome Side Panel from the injected action and auto-start processing.
- Keep the toolbar icon as a manual Side Panel entry point.
- Detect YouTube videos.
- Add API client, configuration, and error handling.

**Deliverable:** extension detects YouTube videos and connects to backend.

## Phase 2 — YouTube transcription foundation
- Build the YouTube-focused side panel tabs.
- Retrieve existing YouTube transcripts through FreeTranscriptAPI and show timestamps in the panel.
- Stream stage and transcript results to the panel.
- Display timestamped transcript segments and unavailable/provider error states.
- Keep YouTube page interaction limited to the extension action and visible metadata; do not scrape transcript/audio data from YouTube.

**Deliverable:** timestamped transcript from user-provided media, ready for summaries.

## Phase 3 — AI summaries
- Implement LLM provider abstraction.
- Generate quick and detailed summaries.
- Generate takeaways and concepts.
- Validate structured outputs.
- Connect existing Summary UI.

**Deliverable:** YouTube video summaries.

## Phase 4 — Transcript and notes
- Retrieve transcript segments.
- Add permitted transcription fallback.
- Implement timestamp navigation.
- Implement manual and AI notes.
- Preserve notes in the current extension session.

**Deliverable:** transcript and notes workflows.

## Phase 5 — AI chat
- Build current-source context.
- Enforce token/context limits.
- Implement chat endpoint.
- Stream responses if useful.
- Attach timestamps to transcript references.
- Handle insufficient context.

**Deliverable:** grounded chat for current content.

## Phase 6 — Export
- Markdown generator.
- TXT generator.
- Obsidian-compatible Markdown options.
- Notion OAuth.
- Notion destination selection.
- Notion page creation.
- Export loading/success/error states.

**Deliverable:** all four export destinations.

## Phase 7 — VPS deployment
- Docker Compose.
- HTTPS reverse proxy.
- Environment secrets.
- PostgreSQL persistence.
- Backups.
- Logging and monitoring.
- Rate limits.
- Provider timeouts and error handling.

**Deliverable:** production backend on the product owner's VPS.

## Phase 8 — Release
- Test supported YouTube video types.
- Test unavailable captions.
- Test long videos.
- Test AI provider failures.
- Test export formats and Notion OAuth.
- Review extension permissions and privacy policy.
- Prepare Chrome Web Store listing.

**Deliverable:** controlled MVP release.

# 13. Acceptance criteria

The MVP must demonstrate that a user can:

1. Open a supported YouTube video.
2. Click the injected YouTube Summarize action (or toolbar icon), open the Side Panel, and detect the active content.
3. Load the video transcript.
4. Generate a useful summary and key takeaways.
5. Read a timestamped transcript when available.
6. Ask questions grounded in the current source.
7. Create/edit a note.
8. Export Markdown.
9. Export TXT.
10. Connect Notion and create a page.
11. Download Obsidian-compatible Markdown.
12. Use the extension at 380–420px width.

Also verify:
- Unavailable captions show a clear message.
- Provider failures do not leave the UI stuck.
- Export content is correctly formatted.
- No API secrets are bundled in the extension.
- OAuth tokens are encrypted at rest.
- VPS backups can be restored.

# 14. Decisions intentionally left open

Keep these configurable until tested:
- Exact LLM provider/model.
- Exact transcription provider.
- VPS provider and size.
- Whether user accounts are needed for the first beta.
- Whether to add a configurable retention period for saved library content; by default, user content remains until the account is deleted.
- Whether Obsidian URI handoff is worthwhile.
- Whether a separate processing service is needed for a future scale-up.

# 15. MVP definition of done

A user can open a YouTube video, retrieve its transcript, generate summaries and takeaways, read a transcript when available, ask questions, create notes, and export the result to Markdown, TXT, Notion, or Obsidian-compatible Markdown.

The product uses a static React/Vite website, a Chrome extension, and a FastAPI backend hosted on the product owner's VPS. The website covers introduction, sign-in, and placeholder billing; there is no full searchable web dashboard. The first release does not require Celery, Redis, a vector database, or dedicated GPU infrastructure.
