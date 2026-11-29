# Noetix

Noetix is an AI-powered Chrome extension for understanding YouTube videos.

## Applications

- `apps/web`: public intro page, Google sign-in, and placeholder billing/account page.
- `apps/extension`: WXT + React + TypeScript Chrome Manifest V3 extension.
- `apps/backend`: FastAPI service boundary. Content extraction is planned for Phase 2.

The extension supports one guest video per installation. Guest transcripts and summaries stay in extension storage; signing in through the website attaches them to the signed-in account before export. Subscription cards are informational and checkout is disabled.

## Environments

Each app keeps two configurations, one per environment. Copy the `*.example` templates and fill them in; the real files are git-ignored.

| App | Development | Production |
|---|---|---|
| `apps/backend` | `.env.development` (read when `NOETIX_ENV` is unset) | `.env.production` (`NOETIX_ENV=production`; on the server, set the same values as environment variables) |
| `apps/web` | `.env.development`: `npm run dev`, `npm run build:dev` | `.env.production`: `npm run build` |
| `apps/extension` | `.env.development`: `npm run dev`, `npm run build:dev` | `.env.production`: `npm run build`, `npm run zip` |

Production runs on `https://noetixhub.com` with the API at `https://api.noetixhub.com`. Development uses localhost, the Whop sandbox and its own Supabase project. Guards: the API refuses to start in production with a missing or development value, and `npm run zip` refuses a non-https release. Run production migrations with `$env:NOETIX_ENV="production"; uv run alembic upgrade head` from `apps/backend`.

Full guide (every variable, where to get it, daily workflow, new features, releases): [docs/environments.md](docs/environments.md).

See [the development plan](docs/plan.md), [Phase 0 audit](docs/phase-0-audit.md), and [API contract](docs/api/openapi.yaml).
