import pytest

from app.config.settings import Settings, production_config_problems

READY = {
    "NOETIX_ENV": "production",
    "DATABASE_URL": "postgresql+asyncpg://u:p@db.example.com:5432/postgres",
    "SUPABASE_URL": "https://ref.supabase.co",
    "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_x",
    "SUPABASE_SECRET_KEY": "sb_secret_x",
    "AUTH_SESSION_HASH_SECRET": "s" * 32,
    "SOVEREIGNEG_API_KEY": "key",
    "WEB_APP_BASE_URL": "https://noetixhub.com",
    "PAYMENTS_PROVIDER": "whop",
    "PAYMENTS_PROVIDER_USD": "whop",
    "PAYMENTS_PROVIDER_EGP": "whop",
    "WHOP_API_BASE": "https://api.whop.com/api/v1",
    "WHOP_API_KEY": "whop_key",
    "WHOP_WEBHOOK_SECRET": "whsec",
}


def _settings(**overrides) -> Settings:
    values = {**READY, **overrides}
    # _env_file=None: the developer's .env must not leak into these cases.
    return Settings(_env_file=None, **{k: v for k, v in values.items() if v is not None})


def test_the_www_site_is_allowed_too():
    assert production_config_problems(_settings(WEB_APP_BASE_URL="https://www.noetixhub.com")) == []


def test_a_complete_production_config_has_no_problems():
    assert production_config_problems(_settings()) == []


@pytest.mark.parametrize(("overrides", "expected"), [
    ({"DATABASE_URL": None}, "DATABASE_URL is not set"),
    ({"SUPABASE_SECRET_KEY": None}, "SUPABASE_SECRET_KEY is not set"),
    ({"AUTH_SESSION_HASH_SECRET": None}, "AUTH_SESSION_HASH_SECRET is not set"),
    ({"WEB_APP_BASE_URL": "http://localhost:5173"}, "WEB_APP_BASE_URL must be the public https site"),
    ({"WHOP_API_BASE": "https://sandbox-api.whop.com/api/v1"}, "WHOP_API_BASE points at the sandbox"),
    ({"WHOP_WEBHOOK_SECRET": None}, "WHOP_WEBHOOK_SECRET is not set"),
])
def test_each_leftover_or_missing_value_is_reported(overrides, expected):
    problems = production_config_problems(_settings(**overrides))
    assert any(problem.startswith(expected) for problem in problems), problems


def test_a_website_on_a_domain_cors_does_not_allow_is_caught():
    problems = production_config_problems(_settings(WEB_APP_BASE_URL="https://noetix.app"))
    assert problems == ["CORS does not allow the website origin https://noetix.app; set CORS_ORIGIN_REGEX"]
    fixed = _settings(WEB_APP_BASE_URL="https://noetix.app", CORS_ORIGIN_REGEX=r"^(chrome-extension://[a-p]{32}|https://noetix\.app)$")
    assert production_config_problems(fixed) == []


def test_paymob_needs_its_secrets_and_a_public_callback_url():
    problems = production_config_problems(_settings(PAYMENTS_PROVIDER_EGP="paymob"))
    assert "PAYMOB_SECRET_KEY is not set" in problems
    assert "PAYMOB_HMAC_SECRET is not set" in problems
    assert any(problem.startswith("API_PUBLIC_BASE_URL") for problem in problems)


def test_notion_is_only_checked_when_it_is_configured():
    assert production_config_problems(_settings()) == []
    problems = production_config_problems(_settings(NOTION_CLIENT_ID="id", NOTION_REDIRECT_URI="http://localhost:8000/cb"))
    assert "NOTION_TOKEN_ENCRYPTION_KEY is not set" in problems
    assert any(problem.startswith("NOTION_REDIRECT_URI must be a public https URL") for problem in problems)


def test_cors_allows_chrome_and_firefox_extensions_but_not_lookalikes():
    import re

    pattern = re.compile(_settings().cors_origins)
    assert pattern.match("chrome-extension://abcdefghijklmnopabcdefghijklmnop")
    assert pattern.match("moz-extension://0f8e1c2a-3b4d-4e5f-8a9b-0c1d2e3f4a5b")
    assert not pattern.match("moz-extension://0f8e1c2a-3b4d-4e5f-8a9b-0c1d2e3f4a5b.evil.com")
    assert not pattern.match("moz-extension://not-a-uuid")
