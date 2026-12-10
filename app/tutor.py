"""Слой между сайтом и ИИ. main.py вызывает только эти функции и не знает деталей Gemini.

Главная идея: мы просим ИИ отвечать не просто текстом, а JSON строго по схеме
(TutorTurn или SessionReport из schemas.py). Сам запрос к Gemini — в gemini_client.py.
"""

from app import gemini_client
from app.errors import TutorError
from app.models import Message
from app.prompts import KICKOFF_MESSAGE
from app.schemas import SessionReport, TutorTurn

__all__ = ["TutorError", "build_history", "get_tutor_turn", "get_report"]


def build_history(messages: list[Message]) -> list[dict]:
    """Превращает сообщения из БД в историю диалога.

    ИИ не помнит прошлые запросы: на каждом ходу мы отправляем всю историю заново.
    Ответы тьютора берём из raw_content — там JSON, который ИИ вернул в прошлый раз.
    """
    history: list[dict] = [{"role": "user", "content": KICKOFF_MESSAGE}]
    for m in messages:
        if m.role == "user":
            history.append({"role": "user", "content": m.text})
        else:
            history.append({"role": "assistant", "content": m.raw_content})
    return history


def get_tutor_turn(system: str, history: list[dict]) -> tuple[TutorTurn, list[dict]]:
    """Следующая реплика тьютора + разбор ошибок."""
    return gemini_client.ask_gemini(system, history, TutorTurn)


def get_report(system: str, history: list[dict]) -> SessionReport:
    """Итоговый отчёт по всей тренировке."""
    report, _ = gemini_client.ask_gemini(system, history, SessionReport)
    return report
