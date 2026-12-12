import os
import re
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

# Chrome/Edge IDs, and Firefox's per-install moz-extension UUIDs.
_EXTENSION_ORIGIN = r"chrome-extension://[a-p]{32}|moz-extension://[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
_DEV_ORIGINS = r"http://localhost(:\d+)?|http://127\.0\.0\.1(:\d+)?"
_PROD_ORIGINS = r"https://(www\.)?noetixhub\.com"


BACKEND_DIR = Path(__file__).resolve().parents[2]


def env_file_for(mode: str | None = None) -> Path:
    """The one file a mode reads: apps/backend/.env.development or .env.production.

    The mode comes from NOETIX_ENV in the process environment (default development). Only that
    file is read, so production can never inherit a development value. Real environment
    variables always win over the file, which is how a hosting platform configures production.
    """
    return BACKEND_DIR / f".env.{mode or os.environ.get('NOETIX_ENV') or 'development'}"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=env_file_for(), env_file_encoding="utf-8", extra="ignore")

    app_name: str = "Noetix API"
    app_version: str = "0.1.0"
    api_prefix: str = "/api/v1"
    environment: Literal["development", "production"] = Field(default="development", validation_alias="NOETIX_ENV")
    cors_origin_regex: str | None = None
    database_url: str | None = None
    migration_database_url: str | None = None
    # Per-process pool. Keep (pool_size + max_overflow) x workers under the database's
    # connection ceiling, which on Supabase is shared with Auth, Storage and PostgREST.
    database_pool_size: int = Field(default=5, ge=1, le=50)
    database_max_overflow: int = Field(default=5, ge=0, le=50)
    database_pool_timeout_seconds: float = Field(default=10.0, gt=0)
    database_pool_recycle_seconds: int = Field(default=1800, ge=60)
    database_statement_timeout_ms: int = Field(default=30_000, ge=1000)
    database_idle_in_transaction_timeout_ms: int = Field(default=60_000, ge=1000)
    supabase_url: str | None = None
    supabase_publishable_key: str | None = None
    supabase_secret_key: str | None = None
    supabase_jwt_issuer: str | None = None
    supabase_jwt_audience: str = "authenticated"
    supabase_jwt_secret: str | None = None
    supabase_captcha_required: bool = False
    auth_session_hash_secret: str | None = None
    notion_client_id: str | None = None
    notion_client_secret: str | None = None
    notion_redirect_uri: str | None = None
    notion_token_encryption_key: str | None = None
    freetranscript_api_key: str | None = None
    # Optional second transcript source, used when the first one fails.
    supadata_api_key: str | None = None
    sovereigneg_api_key: str | None = None
    sovereigneg_model: str = "gpt-oss-20b"
    # Must produce app.db.models.EMBEDDING_DIMENSIONS-long vectors (1024 for e5-large).
    sovereigneg_embedding_model: str = "multilingual-e5-large"
    notion_api_version: str = "2026-03-11"
    payments_provider: str = "whop"
    payments_provider_egp: str = "paymob"
    payments_provider_usd: str = "whop"
    api_public_base_url: str | None = None
    whop_api_base: str = "https://api.whop.com/api/v1"
    whop_api_version_date: str = "2026-11-20"
    whop_api_key: str | None = None
    whop_webhook_secret: str | None = None
    whop_account_id: str | None = None
    whop_plan_variants: dict[str, str] = {}
    # Credit packs (services/billing/credits.CREDIT_PACKS) -> their one-time Whop plan ids.
    whop_credit_packs: dict[str, str] = {}
    paymob_api_base: str = "https://accept.paymob.com"
    paymob_secret_key: str | None = None
    paymob_public_key: str | None = None
    paymob_hmac_secret: str | None = None
    paymob_integration_ids: list[int] = []
    paymob_pass_days: int = Field(default=30, ge=1, le=366)
    web_app_base_url: str = "https://noetixhub.com"
    # Hourly rate-limit cleanup and daily subscription reconciliation (app.services.maintenance).
    # Unset means on in production and off elsewhere.
    run_maintenance_jobs: bool | None = None
    posthog_api_key: str | None = None
    posthog_host: str = "https://eu.i.posthog.com"
    sentry_dsn: str | None = None
    sentry_traces_sample_rate: float = Field(default=0.1, ge=0.0, le=1.0)
    sentry_release: str | None = None
    resend_api_key: str | None = None
    email_from_address: str = "Noetix <hello@noetixhub.com>"
    email_reply_to: str | None = "support@noetixhub.com"

    # Cloudflare R2 (S3-compatible) for optional cloud PDF sync across devices.
    # Disabled cleanly when credentials are unset (PDFs stay local-only in IndexedDB).
    r2_account_id: str | None = None
    r2_access_key_id: str | None = None
    r2_secret_access_key: str | None = None
    r2_bucket_name: str | None = None
    r2_endpoint_url: str | None = None
    r2_presign_ttl_seconds: int = Field(default=600, ge=60, le=3600)

    # Neural Text-to-Speech for Whiteboard Tutor ("auto" prefers Cartesia -> OpenAI -> local edge in dev).
    tts_provider: str = "auto"
    tts_fallback_provider: str | None = None
    cartesia_api_key: str | None = None
    cartesia_api_base: str = "https://api.cartesia.ai"
    cartesia_api_version: str = "2026-08-14"
    cartesia_model_id: str = "sonic-3.6"
    cartesia_voice_id: str = "30894953-bcce-41fe-892c-15ce19c843ff"
    cartesia_voices: dict[str, str] = {}
    # The Egyptian voices of the tutor; without a key Egyptian is not offered.
    elevenlabs_api_key: str | None = None
    elevenlabs_model_id: str = "eleven_v4_turbo"
    # Requests at once, as the plan allows (Starter: 3); the rest wait their turn.
    elevenlabs_concurrency: int = Field(default=3, ge=1, le=100)
    openai_api_key: str | None = None
    openai_tts_base: str = "https://api.openai.com/v1"
    openai_tts_model: str = "gpt-4o-mini-tts"
    openai_tts_voice: str = "coral"

    @property
    def r2_configured(self) -> bool:
        return bool(
            (self.r2_endpoint_url or self.r2_account_id)
            and self.r2_access_key_id
            and self.r2_secret_access_key
            and self.r2_bucket_name
        )

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    @property
    def cors_origins(self) -> str:
        if self.cors_origin_regex:
            return self.cors_origin_regex
        origins = [_EXTENSION_ORIGIN, _PROD_ORIGINS] if self.is_production else [_EXTENSION_ORIGIN, _DEV_ORIGINS, _PROD_ORIGINS]
        return f"^({'|'.join(origins)})$"


def _is_public_https(url: str | None) -> bool:
    if not url:
        return False
    parts = urlsplit(url)
    return parts.scheme == "https" and parts.hostname not in {None, "localhost", "127.0.0.1", "::1"}


def production_config_problems(config: Settings) -> list[str]:
    """Settings that would let a production deploy boot and then fail on real users.

    Checked once at startup in production, so a missing secret or a leftover development value
    fails the deploy with every problem listed, instead of surfacing as 500s, refused webhooks
    or CORS errors after launch.
    """
    problems: list[str] = []

    def require(name: str, value: object) -> None:
        if not value:
            problems.append(f"{name.upper()} is not set")

    require("database_url", config.database_url)
    require("supabase_url", config.supabase_url)
    require("supabase_publishable_key", config.supabase_publishable_key)
    require("supabase_secret_key", config.supabase_secret_key)
    require("auth_session_hash_secret", config.auth_session_hash_secret)
    require("sovereigneg_api_key", config.sovereigneg_api_key)

    if not _is_public_https(config.web_app_base_url):
        problems.append(f"WEB_APP_BASE_URL must be the public https site, not {config.web_app_base_url!r}")
    else:
        web_origin = "{0.scheme}://{0.netloc}".format(urlsplit(config.web_app_base_url))
        if not re.fullmatch(config.cors_origins, web_origin):
            problems.append(f"CORS does not allow the website origin {web_origin}; set CORS_ORIGIN_REGEX")

    providers = {config.payments_provider, config.payments_provider_usd, config.payments_provider_egp}
    if "whop" in providers:
        require("whop_api_key", config.whop_api_key)
        require("whop_webhook_secret", config.whop_webhook_secret)
        if "sandbox" in config.whop_api_base:
            problems.append(f"WHOP_API_BASE points at the sandbox ({config.whop_api_base})")
    if "paymob" in providers:
        require("paymob_secret_key", config.paymob_secret_key)
        require("paymob_hmac_secret", config.paymob_hmac_secret)
        require("paymob_integration_ids", config.paymob_integration_ids)
        if not _is_public_https(config.api_public_base_url):
            problems.append("API_PUBLIC_BASE_URL must be the public https API (Paymob calls back to it)")

    if config.notion_client_id:
        require("notion_client_secret", config.notion_client_secret)
        require("notion_token_encryption_key", config.notion_token_encryption_key)
        if not _is_public_https(config.notion_redirect_uri):
            problems.append(f"NOTION_REDIRECT_URI must be a public https URL, not {config.notion_redirect_uri!r}")

    return problems


settings = Settings()
