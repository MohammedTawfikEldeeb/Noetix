import os

# Settings read apps/backend/.env at import time. Blank the third-party keys first so a test run
# never sends real Sentry events, PostHog captures or Resend emails (env vars beat .env).
for _key in ("SENTRY_DSN", "POSTHOG_API_KEY", "RESEND_API_KEY"):
    os.environ[_key] = ""

import pytest


@pytest.fixture(autouse=True)
def _guest_trial_open(monkeypatch, request):
    """Route tests run without a database, so the guest one-video trial check (a database read)
    is let through by default. Tests of the trial itself are marked `guest_trial` and exercise
    the real functions in app.auth.rate_limit."""
    if request.node.get_closest_marker("guest_trial"):
        return

    async def allow(*_args, **_kwargs):
        return None

    monkeypatch.setattr("app.routes.summaries.require_guest_video", allow)
    monkeypatch.setattr("app.routes.transcripts.claim_guest_video", allow)
