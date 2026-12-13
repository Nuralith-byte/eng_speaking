"""Настройки приложения. Читаются из файла .env (или переменных окружения)."""

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")
    database_url: str = "postgresql+psycopg://postgres:postgres@localhost:5432/english_tutor"
    app_password: str | None = None

    @field_validator("database_url")
    @classmethod
    def use_psycopg_driver(cls, url: str) -> str:
        url = url.strip().strip('"')
        for prefix in ("postgres://", "postgresql://"):
            if url.startswith(prefix):
                return "postgresql+psycopg://" + url[len(prefix):]
        return url

    # --- Gemini (Google AI Studio, есть бесплатный лимит) ---
    gemini_api_key: str | None = None
    gemini_model: str = "gemini-3.5-flash-lite"

    explanation_language: str = "Russian"

    # Защита бесплатного лимита Gemini: сколько запросов к ИИ в минуту можно с одного адреса.
    ai_requests_per_minute: int = 15


settings = Settings()
