"""Настройки приложения. Читаются из файла .env (или переменных окружения)."""

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # Строка подключения к PostgreSQL. Драйвер psycopg (версия 3).
    database_url: str = "postgresql+psycopg://postgres:postgres@localhost:5432/english_tutor"

    # Какой ИИ использовать: "gemini" (Google AI Studio, есть бесплатный лимит) или "anthropic" (Claude).
    llm_provider: str = "gemini"

    # --- Gemini ---
    gemini_api_key: str | None = None
    # Быстрая модель с бесплатным лимитом. Список моделей: https://aistudio.google.com
    gemini_model: str = "gemini-3.5-flash-lite"

    # --- Claude ---
    # Если пусто, SDK сам найдёт ключ в переменной окружения или профиль `ant auth login`.
    anthropic_api_key: str | None = None

    claude_model: str = "claude-opus-5-5"
    # effort = насколько глубоко модель думает. Для живого диалога важнее скорость -> low.
    chat_effort: str = "low"
    # Итоговый разбор сессии делается один раз, тут можно подумать подольше.
    report_effort: str = "medium"

    explanation_language: str = "Russian"


settings = Settings()
