from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_name: str = "Noetix API"
    app_version: str = "0.1.0"
    api_prefix: str = "/api/v1"
    cors_origin_regex: str = r"chrome-extension://.*"
    freetranscript_api_key: str | None = None


settings = Settings()
