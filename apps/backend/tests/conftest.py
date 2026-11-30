import os

# Settings read apps/backend/.env at import time. Blank the third-party keys first so a test run
# never sends real Sentry events, PostHog captures or Resend emails (env vars beat .env).
for _key in ("SENTRY_DSN", "POSTHOG_API_KEY", "RESEND_API_KEY"):
    os.environ[_key] = ""

import pytest


@pytest.fixture(autouse=True)
def _clear_overrides():
    yield
    from app.main import app

    app.dependency_overrides.clear()
