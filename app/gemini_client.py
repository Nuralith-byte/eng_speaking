"""Общение с Google Gemini (ключ из Google AI Studio: https://aistudio.google.com/apikey).

Идея та же, что в tutor.py для Claude: просим модель отвечать JSON строго по
Pydantic-схеме (TutorTurn или SessionReport), а SDK сам превращает ответ
в Pydantic-объект (response.parsed).
"""

from functools import lru_cache

from google import genai
from google.genai import errors, types
from pydantic import BaseModel, ValidationError

from app.config import settings
from app.errors import TutorError


@lru_cache
def get_client() -> genai.Client:
    if not settings.gemini_api_key:
        raise TutorError("Не задан GEMINI_API_KEY в .env. Ключ берётся на https://aistudio.google.com/apikey")
    # timeout в миллисекундах: не ждём ответа дольше минуты
    return genai.Client(api_key=settings.gemini_api_key, http_options=types.HttpOptions(timeout=60_000))


def to_gemini_contents(history: list[dict]) -> list[dict]:
    """Переводит историю из нашего формата в формат Gemini.

    У нас:   {"role": "user" | "assistant", "content": строка или список блоков}
    У Gemini: {"role": "user" | "model",    "parts": [{"text": "..."}]}
    """
    contents = []
    for message in history:
        content = message["content"]
        if isinstance(content, str):
            text = content
        else:
            # Ответ тьютора хранится списком блоков — берём только текстовые.
            text = "".join(block.get("text", "") for block in content if block.get("type") == "text")
        role = "model" if message["role"] == "assistant" else "user"
        contents.append({"role": role, "parts": [{"text": text}]})
    return contents


def ask_gemini(system: str, history: list[dict], output_format: type[BaseModel]):
    """Один запрос к Gemini. Возвращает (распарсенный ответ, сырые блоки ответа)."""
    try:
        response = get_client().models.generate_content(
            model=settings.gemini_model,
            contents=to_gemini_contents(history),
            config=types.GenerateContentConfig(
                system_instruction=system,
                response_mime_type="application/json",  # отвечать только JSON...
                response_schema=output_format,  # ...строго по этой схеме
            ),
        )
    except errors.ClientError as e:  # ошибки 4xx — что-то не так с нашим запросом или ключом
        if e.code == 429:
            raise TutorError("Исчерпан бесплатный лимит запросов Gemini. Подожди минуту и попробуй снова.")
        if e.code == 404:
            raise TutorError(f"Модель {settings.gemini_model} не найдена. Поменяй GEMINI_MODEL в .env.")
        if e.code in (400, 401, 403) and "key" in str(e.message).lower():
            raise TutorError("Gemini не принял ключ. Проверь GEMINI_API_KEY в .env.")
        raise TutorError(f"Gemini отклонил запрос ({e.code}): {e.message}")
    except errors.ServerError as e:  # ошибки 5xx — проблемы на стороне Google
        raise TutorError(
            f"Gemini сейчас перегружен или не успел ответить ({e.code}). "
            "Попробуй ещё раз через минуту или поменяй GEMINI_MODEL в .env."
        )
    except errors.APIError as e:
        raise TutorError(f"Ошибка Gemini API: {e.message}")
    except TutorError:
        raise
    except Exception as e:  # например, нет интернета
        raise TutorError(f"Не удалось связаться с Gemini: {e}")

    parsed = response.parsed
    text = response.text or ""
    if parsed is None and text:
        try:
            parsed = output_format.model_validate_json(text)
        except ValidationError:
            parsed = None
    if parsed is None:
        raise TutorError("Gemini не вернул ответ (возможно, сработал фильтр). Попробуй сформулировать иначе.")

    # Храним ответ в том же виде, что и для Claude, чтобы база и история работали одинаково.
    return parsed, [{"type": "text", "text": text or parsed.model_dump_json()}]
