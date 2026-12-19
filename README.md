<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/logo-dark.png">
  <img src="assets/readme/logo-light.png" alt="Noetix" width="340">
</picture>

### Watch less. Learn more.

Summaries, chat, notes, slides, quizzes, flashcards and narrated whiteboard lessons<br>
from YouTube videos, PDFs and web pages.<br>
<b>A full web app</b> at <a href="https://noetixhub.com">noetixhub.com</a> and <b>a browser extension</b> for Chrome, Edge and Firefox.

[Website](https://noetixhub.com) · [Screenshots](#screenshots) · [Run it locally](docs/getting-started.md) · [Architecture](#architecture) · [Diagram](https://viewer.diagrams.net/?lightbox=1&nav=1#Uhttps%3A%2F%2Fraw.githubusercontent.com%2FMohammedTawfikEldeeb%2FNoetix%2Fmain%2Fdocs%2Farchitecture%2Fnoetix-architecture.drawio) · [Code tour](#code-tour)

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-4c7dff)](LICENSE)

<br>

<img src="assets/store/web/02-video-summary-dark.png" alt="Noetix web app: a YouTube video beside its live summary" width="900">

</div>

---

## What it does

| Feature | What you get |
|---|---|
| **Summaries** | Streamed live from any YouTube video, PDF (scanned pages included, via OCR) or article. Several styles and lengths, written in the language you pick. |
| **Chat** | Ask questions about the source. Long sources are cut down to the passages that matter, and large PDFs are searched with vector embeddings. |
| **Notes & highlights** | Timestamped notes that jump the video, AI-drafted notes, and highlights that find their place again in the page. |
| **Slides** | A full deck from the source, 10 themes, per-slide AI rewrite, and export to PDF and PowerPoint. |
| **Quizzes & flashcards** | Generated from the source; flashcards use spaced repetition. |
| **Whiteboard tutor** | A drawn, narrated lesson with a choice of voices, exportable as an MP4 made right in the browser. |
| **Export** | One click to Notion or Obsidian, or download as Word / PDF. |
| **Web + extension** | A full web app at noetixhub.com and a Chrome, Edge and Firefox extension, sharing one account and library, in 10 languages (right-to-left included). |

---

## Screenshots

### Web app · [noetixhub.com](https://noetixhub.com)

Your whole study space: a library of everything you saved, the source on one side and the study tools on the other.

<table>
  <tr>
    <td width="50%"><img src="assets/store/web/extra-landing-dark.png" alt="Home page"><p align="center"><sub><b>Home</b>: paste a link to start</sub></p></td>
    <td width="50%"><img src="assets/store/web/06-library-dark.png" alt="Library"><p align="center"><sub><b>Library</b>: videos, PDFs, pages and decks in one place</sub></p></td>
  </tr>
  <tr>
    <td><img src="assets/store/web/03-pdf-reader-light.png" alt="PDF reader"><p align="center"><sub><b>PDF reader</b>: the document beside its summary</sub></p></td>
    <td><img src="assets/store/web/04-slides-editor-dark.png" alt="Slides editor"><p align="center"><sub><b>Slides editor</b>: themes, AI rewrite, PDF / PPTX export</sub></p></td>
  </tr>
  <tr>
    <td><img src="assets/store/web/05-quiz-light.png" alt="Quiz"><p align="center"><sub><b>Quizzes</b>, generated from the source</sub></p></td>
    <td><img src="assets/store/web/extra-flashcards-dark.png" alt="Flashcards"><p align="center"><sub><b>Flashcards</b> with spaced repetition</sub></p></td>
  </tr>
</table>

### Whiteboard tutor

Any video, PDF or topic becomes a step-by-step lesson that is drawn and narrated live, then exported as a video or a PDF.

<p align="center"><img src="assets/readme/whiteboard-tutor.png" alt="Whiteboard tutor: a lesson being drawn and narrated, with a vertical video export" width="860"></p>

### Browser extension · Chrome, Edge, Firefox

The same tools in a side panel, right next to the YouTube video, PDF or article you are on.

<table>
  <tr>
    <td width="33%"><img src="assets/store/screenshots/01-youtube-summary.png" alt="Summary beside a YouTube video"><p align="center"><sub><b>Summary</b> beside the video</sub></p></td>
    <td width="33%"><img src="assets/store/screenshots/02-quiz.png" alt="Quiz"><p align="center"><sub><b>Quiz</b> in the side panel</sub></p></td>
    <td width="33%"><img src="assets/store/screenshots/04-slides.png" alt="Slides"><p align="center"><sub><b>Slides</b> from the video</sub></p></td>
  </tr>
</table>

---

## Built with

<table>
  <tr>
    <th align="left">Area</th>
    <th align="left">Technology</th>
  </tr>
  <tr>
    <td><b>Backend</b></td>
    <td>
      <img src="https://cdn.simpleicons.org/python" height="22" alt=""> Python 3.12 &nbsp;
      <img src="https://cdn.simpleicons.org/fastapi" height="22" alt=""> FastAPI &nbsp;
      <img src="https://cdn.simpleicons.org/sqlalchemy" height="22" alt=""> SQLAlchemy + Alembic &nbsp;
      <img src="https://cdn.simpleicons.org/uv" height="22" alt=""> uv
    </td>
  </tr>
  <tr>
    <td><b>Database & auth</b></td>
    <td>
      <img src="https://cdn.simpleicons.org/supabase" height="22" alt=""> Supabase Auth &nbsp;
      <img src="https://cdn.simpleicons.org/postgresql" height="22" alt=""> PostgreSQL 17 + pgvector, row-level security &nbsp;
      <img src="https://cdn.simpleicons.org/google" height="22" alt=""> Google sign-in
    </td>
  </tr>
  <tr>
    <td><b>Web app</b></td>
    <td>
      <img src="https://cdn.simpleicons.org/react" height="22" alt=""> React 19 &nbsp;
      <img src="https://cdn.simpleicons.org/typescript" height="22" alt=""> TypeScript &nbsp;
      <img src="https://cdn.simpleicons.org/vite" height="22" alt=""> Vite
    </td>
  </tr>
  <tr>
    <td><b>Hosting</b></td>
    <td>
      <img src="https://cdn.simpleicons.org/railway/0B0D0E/ffffff" height="22" alt=""> Railway (API) &nbsp;
      <img src="https://cdn.simpleicons.org/cloudflareworkers" height="22" alt=""> Cloudflare Workers (website)
    </td>
  </tr>
  <tr>
    <td><b>Extension</b></td>
    <td>
      <img src="https://cdn.simpleicons.org/wxt" height="22" alt=""> WXT (Manifest V3) &nbsp;
      <img src="https://cdn.simpleicons.org/googlechrome" height="22" alt=""> Chrome &nbsp;
      <img src="https://cdn.simpleicons.org/firefoxbrowser" height="22" alt=""> Firefox &nbsp;
      Edge
    </td>
  </tr>
  <tr>
    <td><b>AI</b></td>
    <td>
      SovereignEG, an OpenAI-compatible gateway (gpt-oss, Qwen, Llama, Mistral, e5 embeddings, vision OCR)
    </td>
  </tr>
  <tr>
    <td><b>Sources</b></td>
    <td>
      <img src="https://cdn.simpleicons.org/youtube" height="22" alt=""> YouTube &nbsp; FreeTranscriptAPI → Supadata (transcripts) &nbsp; pdf.js
    </td>
  </tr>
  <tr>
    <td><b>Voice</b></td>
    <td>
      Cartesia &nbsp;
      <img src="https://cdn.simpleicons.org/elevenlabs/000000/ffffff" height="22" alt=""> ElevenLabs &nbsp;
      OpenAI TTS &nbsp; edge-tts (free fallback)
    </td>
  </tr>
  <tr>
    <td><b>Payments</b></td>
    <td>Whop (checkout, memberships, signed webhooks; sandbox in development)</td>
  </tr>
  <tr>
    <td><b>Integrations</b></td>
    <td>
      <img src="https://cdn.simpleicons.org/notion/000000/ffffff" height="22" alt=""> Notion &nbsp;
      <img src="https://cdn.simpleicons.org/obsidian" height="22" alt=""> Obsidian
    </td>
  </tr>
  <tr>
    <td><b>Storage & email</b></td>
    <td>
      <img src="https://cdn.simpleicons.org/cloudflare" height="22" alt=""> Cloudflare R2 &nbsp;
      <img src="https://cdn.simpleicons.org/resend/000000/ffffff" height="22" alt=""> Resend
    </td>
  </tr>
  <tr>
    <td><b>Observability</b></td>
    <td>
      <img src="https://cdn.simpleicons.org/sentry/362D59/ffffff" height="22" alt=""> Sentry &nbsp;
      <img src="https://cdn.simpleicons.org/posthog/000000/ffffff" height="22" alt=""> PostHog
    </td>
  </tr>
  <tr>
    <td><b>Tooling</b></td>
    <td>
      <img src="https://cdn.simpleicons.org/docker" height="22" alt=""> Docker (integration tests) &nbsp;
      <img src="https://cdn.simpleicons.org/githubactions" height="22" alt=""> GitHub Actions
    </td>
  </tr>
</table>

Only Supabase and the LLM key are needed to run it. Every other service switches off cleanly when its key is empty.

---

## Architecture

```mermaid
flowchart LR
    U([Learner])

    subgraph Clients
        EXT["Browser extension<br/>apps/extension"]
        WEB["Website + web app<br/>apps/web"]
        SL["packages/slides<br/>shared renderer"]
    end

    subgraph API["Noetix API · apps/backend · Railway"]
        PIPE["CORS · rate limit<br/>JWT verify · RLS session"]
        R["17 routers"]
        S["Services: metered LLM, study jobs,<br/>retrieval, billing, voice, payments"]
    end

    subgraph SB[Supabase]
        AUTH[Auth + Google]
        PG[("Postgres 17<br/>pgvector · forced RLS")]
    end

    subgraph EXTSVC[Providers]
        LLM[SovereignEG LLM]
        TR[Transcripts]
        TTS[Voices]
        PAY[Whop]
        OTHER[Notion · R2 · Resend<br/>Sentry · PostHog]
    end

    U --> EXT & WEB
    SL -.-> EXT & WEB
    WEB -- "Google OAuth" --> AUTH
    WEB -. "session hand-off" .-> EXT
    EXT & WEB -- "HTTPS · Bearer JWT · SSE" --> PIPE --> R --> S
    PIPE -- "JWKS" --> AUTH
    S -- "noetix_runtime role" --> PG
    S --> LLM & TR & TTS & PAY & OTHER
    PAY -. "signed webhooks" .-> R
```

**[Open the full architecture diagram in your browser →](https://viewer.diagrams.net/?lightbox=1&nav=1#Uhttps%3A%2F%2Fraw.githubusercontent.com%2FMohammedTawfikEldeeb%2FNoetix%2Fmain%2Fdocs%2Farchitecture%2Fnoetix-architecture.drawio)**

The source is [`docs/architecture/noetix-architecture.drawio`](docs/architecture/noetix-architecture.drawio); edit it at [app.diagrams.net](https://app.diagrams.net) or with the draw.io VS Code extension. It has five pages:

1. **System overview:** every app, service and connection.
2. **Backend internals:** the request pipeline, all routers and service modules.
3. **Data model:** all 38 tables, their columns and relationships.
4. **Sign-in flow:** Google sign-in and the hand-off from the website to the extension, step by step.
5. **AI generation flow:** streamed summaries, credits and refunds, background study jobs.

### Three ideas that shape the code

- **The database protects users, not just the code.** The API never connects as an admin. It connects as a restricted `noetix_runtime` role, opens one transaction per request and sets the verified user as the row-level-security subject. Policies are forced, and composite foreign keys keep `user_id` on every child row. A buggy query cannot read someone else's data.
- **Secrets live only on the server.** The extension and the website hold only public values (URLs and the Supabase publishable key). Every AI, voice, payment and storage call goes through the API.
- **Pay only for results.** Each AI action is priced in credits before the first byte is sent (route price × model multiplier). If the provider returns nothing, the credits are refunded once. Long generations (quizzes, slides, lessons) run as jobs that survive a closed tab: the client re-attaches and replays the events.

---

## Code tour

```
noetix/
├── apps/
│   ├── backend/                 FastAPI API
│   │   ├── app/main.py          app, middleware, lifespan (startup checks, maintenance loop)
│   │   ├── app/config/          settings.py: every env variable + production guards
│   │   ├── app/auth/            Supabase JWT verification (JWKS), rate limits
│   │   ├── app/routes/          17 routers, thin: validate → call a service → respond
│   │   ├── app/services/        the real logic
│   │   │   ├── llm/             provider factory, SovereignEG client, token budgets
│   │   │   ├── billing/         catalog.json, credits (FIFO lots), metering, quotas
│   │   │   ├── payments/        provider registry, Whop, webhooks, daily reconcile
│   │   │   ├── tts/             Cartesia, ElevenLabs, OpenAI, edge-tts + voice catalog
│   │   │   ├── study_jobs.py    long generations that outlive the request
│   │   │   ├── retrieval.py     picks the relevant passages of long sources
│   │   │   └── …                summaries, decks, quizzes, flashcards, whiteboard, ocr
│   │   ├── app/db/              models (38 tables), async session with RLS
│   │   ├── alembic/versions/    migrations (roles, RLS policies, schema)
│   │   └── tests/               unit/ (no I/O) and integration/ (real Postgres in Docker)
│   │
│   ├── web/                     website + web app (noetixhub.com)
│   │   └── src/
│   │       ├── pages/           Home, Library, YouTube, PDF, WebPage, Slides, Quizzes, Board, …
│   │       ├── components/      study panel, split view, tools, dialogs
│   │       ├── board/           whiteboard canvas player, voice sync, MP4 export
│   │       ├── lib/             api client, auth, extension hand-off, PDF store
│   │       └── i18n/            10 languages
│   │
│   └── extension/               browser extension (WXT)
│       ├── entrypoints/         background worker, side panel, YouTube content script,
│       │                        PDF reader, Firefox website bridge
│       ├── features/            one folder per feature: summaries, chat, notes, highlights,
│       │                        slides, quizzes, flashcards, exports, pdf, webpage, auth, …
│       ├── infrastructure/      API client + SSE, runtime messaging, chrome.storage
│       └── shared/              UI kit, theme, i18n, utilities
│
├── packages/slides/             deck schema, themes, renderer, PDF + PPTX writers
└── docs/                        getting started, environments, API contract, architecture
```

**Where to start reading**

| To understand… | Read |
|---|---|
| How a summary is made | `apps/backend/app/routes/summaries.py` → `services/summaries.py` → `services/billing/metering.py` |
| How sign-in works | `apps/web/src/lib/auth.tsx` → `apps/extension/entrypoints/background.ts` → `apps/backend/app/auth/security.py` |
| How users are isolated | `apps/backend/app/db/session.py` and the RLS migrations in `alembic/versions/` |
| How credits work | `apps/backend/app/services/billing/` (start with `catalog.json` and `credits.py`) |
| The extension UI | `apps/extension/entrypoints/sidepanel/` and `apps/extension/features/` |
| The API surface | [`docs/api/openapi.yaml`](docs/api/openapi.yaml), or `http://127.0.0.1:8000/docs` when running |

---

## Run it locally

You need Python 3.12+, [uv](https://docs.astral.sh/uv/), Node.js 20+ and a free Supabase project.

```powershell
# 1. API
cd apps/backend
Copy-Item .env.development.example .env.development   # fill in Supabase + LLM keys
uv sync --extra dev
uv run alembic upgrade head
uv run python -m app.services.billing.seed
uv run uvicorn app.main:app --reload --port 8000

# 2. Website (new terminal)  → http://localhost:5174
cd apps/web; Copy-Item .env.development.example .env.development; npm install; npm run dev

# 3. Extension (new terminal) → opens Chrome with it loaded
cd apps/extension; Copy-Item .env.development.example .env.development; npm install; npm run dev
```

The full step-by-step guide covers the Supabase and Google sign-in setup, every env value, optional features, tests and troubleshooting: **[docs/getting-started.md](docs/getting-started.md)**.

### Tests

```powershell
cd apps/backend; uv run pytest tests/unit -q                       # fast, no I/O
cd apps/backend; uv run python scripts/test_integration.py --down  # real Postgres in Docker
cd apps/extension; npm test; npm run typecheck
cd apps/web; npm run typecheck
```

---

## Documentation

| Doc | What's in it |
|---|---|
| [getting-started.md](docs/getting-started.md) | Run everything locally |
| [environments.md](docs/environments.md) | Every variable, development vs production, deploys |
| [architecture/](docs/architecture/) | The draw.io diagram, extension architecture, payments |
| [api/openapi.yaml](docs/api/openapi.yaml) | API contract |

## Contributing

Issues and pull requests are welcome. Please:

- keep secrets out of commits: only `*.example` env files are tracked;
- run the unit tests and type checks before opening a PR;
- point development at your own Supabase project and the Whop sandbox, never production.

## License

Noetix is free software, released under the [GNU Affero General Public License v3.0](LICENSE).

You can use, study, change and share the code. If you run a modified version as a service that other people use over a network, you must publish your changes under the same license.
