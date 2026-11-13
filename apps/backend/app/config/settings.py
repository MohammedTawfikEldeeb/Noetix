from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_name: str = "Noetix API"
    app_version: str = "0.1.0"
    api_prefix: str = "/api/v1"
    cors_origin_regex: str = r"chrome-extension://.*"
    freetranscript_api_key: str | None = None
    llm_provider: str = "groq"
    groq_api_key: str | None = None
    groq_model: str = "openai/gpt-oss-120b"
    openrouter_api_key: str | None = None
    openrouter_model: str = "openai/gpt-oss-20b"
    notion_api_key: str | None = None
    notion_parent_page_id: str | None = None
    notion_api_version: str = "2026-03-11"


settings = Settings()
