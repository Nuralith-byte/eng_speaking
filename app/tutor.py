"""Общение с ИИ. Провайдер выбирается в .env (LLM_PROVIDER): Claude — здесь,
Gemini — в gemini_client.py. Остальной код (main.py) не знает, какой ИИ работает.

Главная идея: мы просим Claude отвечать не просто текстом, а JSON строго по схеме
(TutorTurn или SessionReport из schemas.py). SDK сам превращает Pydantic-модель
в JSON Schema, а ответ — обратно в Pydantic-объект (response.parsed_output).
"""

from functools import lru_cache

import anthropic
from pydantic import BaseModel

from app import gemini_client
from app.config import settings
from app.errors import TutorError
from app.models import Message
from app.prompts import KICKOFF_MESSAGE
from app.schemas import SessionReport, TutorTurn

__all__ = ["TutorError", "build_history", "get_tutor_turn", "get_report"]


@lru_cache
def get_client() -> anthropic.Anthropic:
    # Клиент создаётся один раз. Без api_key SDK ищет ANTHROPIC_API_KEY или профиль `ant auth login`.
    if settings.anthropic_api_key:
        return anthropic.Anthropic(api_key=settings.anthropic_api_key)
    return anthropic.Anthropic()


def build_history(messages: list[Message]) -> list[dict]:
    """Превращает сообщения из БД в формат messages для Claude API.

    API не хранит диалог: на каждом ходу мы отправляем всю историю заново.
    Ответы тьютора отправляем ровно в том виде, в каком их вернул Claude (raw_content).
    """
    history: list[dict] = [{"role": "user", "content": KICKOFF_MESSAGE}]
    for m in messages:
        if m.role == "user":
            history.append({"role": "user", "content": m.text})
        else:
            history.append({"role": "assistant", "content": m.raw_content})
    return history


def _ask_claude(system: str, history: list[dict], output_format: type[BaseModel], effort: str):
    """Один запрос к Claude. Возвращает (распарсенный ответ, сырые блоки ответа)."""
    try:
        response = get_client().beta.messages.parse(
            model=settings.claude_model,
            max_tokens=16000,
            system=system,
            messages=history,
            output_format=output_format,  # ответ строго по схеме Pydantic
            output_config={"effort": effort},
            # Кэширование: повторяющееся начало запроса (промпт + история) стоит в ~10 раз дешевле.
            cache_control={"type": "ephemeral"},
            # Если модель откажется отвечать (сработал фильтр безопасности),
            # API сам повторит запрос на запасной модели.
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
        )
    except anthropic.AuthenticationError:
        raise TutorError("Claude API не принял ключ. Проверь ANTHROPIC_API_KEY в .env или войди через `ant auth login`.")
    except anthropic.PermissionDeniedError:
        raise TutorError("У ключа нет доступа к этой модели. Проверь CLAUDE_MODEL в .env.")
    except anthropic.RateLimitError:
        raise TutorError("Слишком много запросов к Claude API. Подожди немного и попробуй снова.")
    except anthropic.BadRequestError as e:
        raise TutorError(f"Claude API отклонил запрос: {e.message}")
    except anthropic.APIStatusError as e:
        raise TutorError(f"Ошибка Claude API ({e.status_code}). Попробуй ещё раз.")
    except anthropic.APIConnectionError:
        raise TutorError("Нет связи с Claude API. Проверь интернет.")
    except anthropic.CredentialsError:
        # SDK не нашёл ни ключа, ни профиля входа.
        raise TutorError("Не настроен доступ к Claude API: впиши ANTHROPIC_API_KEY в .env или войди через `ant auth login`.")

    if response.stop_reason == "refusal":
        raise TutorError("Claude отказался отвечать на это сообщение. Попробуй сформулировать иначе.")
    if response.stop_reason == "max_tokens" or response.parsed_output is None:
        raise TutorError("Ответ Claude оборвался. Попробуй ещё раз.")

    # Сохраняем блоки ответа как обычные dict, чтобы положить их в JSON-колонку.
    raw_blocks = []
    for block in response.content:
        data = block.to_dict(exclude_none=True)
        data.pop("parsed_output", None)  # это поле добавляет SDK, в API его отправлять нельзя
        raw_blocks.append(data)
    return response.parsed_output, raw_blocks


def get_tutor_turn(system: str, history: list[dict]) -> tuple[TutorTurn, list[dict]]:
    if settings.llm_provider == "gemini":
        return gemini_client.ask_gemini(system, history, TutorTurn)
    return _ask_claude(system, history, TutorTurn, settings.chat_effort)


def get_report(system: str, history: list[dict]) -> SessionReport:
    if settings.llm_provider == "gemini":
        report, _ = gemini_client.ask_gemini(system, history, SessionReport)
    else:
        report, _ = _ask_claude(system, history, SessionReport, settings.report_effort)
    return report
