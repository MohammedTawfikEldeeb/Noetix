from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

_EXTENSION_ORIGIN = r"chrome-extension://[a-p]{32}"
_DEV_ORIGINS = r"http://localhost(:\d+)?|http://127\.0\.0\.1(:\d+)?"
_PROD_ORIGINS = r"https://noetix\.app"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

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
    paymob_api_base: str = "https://accept.paymob.com"
    paymob_secret_key: str | None = None
    paymob_public_key: str | None = None
    paymob_hmac_secret: str | None = None
    paymob_integration_ids: list[int] = []
    paymob_pass_days: int = Field(default=30, ge=1, le=366)
    web_app_base_url: str = "https://noetix.app"
    # How many reverse proxies (load balancer, CDN) sit in front of the API and append to
    # X-Forwarded-For. 0 trusts only the socket address; never set it higher than the real
    # number of proxies, or clients can forge their IP and dodge per-IP limits.
    trusted_proxy_hops: int = Field(default=0, ge=0, le=5)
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


settings = Settings()
