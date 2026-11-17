# Noetix

Noetix is an AI-powered Chrome extension for understanding YouTube videos.

## Applications

- `apps/web`: public intro page, Google sign-in, and placeholder billing/account page.
- `apps/extension`: WXT + React + TypeScript Chrome Manifest V3 extension.
- `apps/backend`: FastAPI service boundary. Content extraction is planned for Phase 2.

The extension supports one guest video per installation. Guest transcripts and summaries stay in extension storage; signing in through the website attaches them to the signed-in account before export. Subscription cards are informational and checkout is disabled.

For local website development, copy `apps/web/.env.example` to `apps/web/.env`, copy the extension and backend examples as needed, and configure the exact website origin in Supabase redirects, extension external messaging, and backend CORS. Start the web app with `npm run dev` from `apps/web`.

See [the development plan](docs/plan.md), [Phase 0 audit](docs/phase-0-audit.md), and [API contract](docs/api/openapi.yaml).
