from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_name: str = "Noetix API"
    app_version: str = "0.1.0"
    api_prefix: str = "/api/v1"
    cors_origin_regex: str = r"^(chrome-extension://[a-p]{32}|http://localhost(:\d+)?|http://127\.0\.0\.1(:\d+)?|https://noetix\.app)$"
    database_url: str | None = None
    migration_database_url: str | None = None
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
    llm_provider: str = "groq"
    groq_api_key: str | None = None
    groq_model: str = "openai/gpt-oss-120b"
    openrouter_api_key: str | None = None
    openrouter_model: str = "openai/gpt-oss-20b"
    sovereigneg_api_key: str | None = None
    sovereigneg_model: str = "gpt-oss-20b"
    notion_api_version: str = "2026-03-11"


settings = Settings()
