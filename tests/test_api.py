"""Тесты API. Запуск:  pytest

Настоящий PostgreSQL и настоящий Gemini не нужны:
- база подменяется на SQLite в памяти (через dependency_overrides — стандартный приём FastAPI);
- вместо клиента google-genai подставляется FakeGemini: он запоминает запросы
  и отдаёт заранее заготовленные ответы.
"""

import base64
import json
from types import SimpleNamespace

import pytest
from google.genai import errors
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import gemini_client
from app.config import Settings, settings
from app.database import Base, get_db
from app.main import app
from app.prompts import KICKOFF_MESSAGE, build_system_prompt
from app.schemas import SessionReport, TutorTurn


def make_turn(reply, stage="Part 1", corrections=(), better=None, phrases=(), cue_card=None):
    return {
        "reply": reply,
        "corrections": list(corrections),
        "better_version": better,
        "useful_phrases": list(phrases),
        "stage": stage,
        "cue_card": cue_card,
    }


REPORT = {
    "overall_score": 6.0,
    "criteria": [
        {"name": "Fluency and Coherence", "score": 6.0, "comment": "Говоришь связно, но с паузами."},
        {"name": "Lexical Resource", "score": 6.0, "comment": "Словарь базовый."},
        {"name": "Grammatical Range and Accuracy", "score": 6.0, "comment": "Ошибки в Present Simple."},
    ],
    "summary": "Неплохо для начала.",
    "strengths": ["Отвечаешь по теме"],
    "weaknesses": ["Короткие ответы"],
    "top_mistakes": ["I goes -> I go"],
    "vocabulary_to_learn": ["to commute — ездить на работу/учёбу"],
    "next_steps": ["Отвечай 3-4 предложениями"],
}


@pytest.fixture(autouse=True)
def reset_rate_limit():
    from app import main

    main._ai_calls.clear()
    yield
    main._ai_calls.clear()


@pytest.fixture
def client():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    TestSession = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)

    def override_get_db():
        db = TestSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    yield TestClient(app, headers={"X-Client-Id": "browser-aaaa-1111"})
    app.dependency_overrides.clear()


class FakeGemini:
    """Притворяется клиентом google-genai: client.models.generate_content(...)."""

    def __init__(self):
        self.calls: list[dict] = []
        self.replies: list[dict] = []
        self.error: Exception | None = None
        self.empty = False  # True = модель ничего не вернула (например, сработал фильтр)
        self.models = self

    def generate_content(self, model, contents, config):
        self.calls.append({"model": model, "contents": contents, "config": config})
        if self.error:
            raise self.error
        payload = self.replies.pop(0)
        if self.empty:
            return SimpleNamespace(text="", parsed=None)
        return SimpleNamespace(text=json.dumps(payload), parsed=config.response_schema.model_validate(payload))


@pytest.fixture
def gemini(monkeypatch):
    fake = FakeGemini()
    monkeypatch.setattr(gemini_client, "get_client", lambda: fake)
    return fake


def test_full_academic_session(client, gemini):
    # 1. Старт: тьютор задаёт первый вопрос
    gemini.replies.append(make_turn("Good morning. Do you work or study?"))
    r = client.post("/api/sessions", json={"mode": "academic", "level": "B2"})
    assert r.status_code == 201, r.text
    data = r.json()
    session_id = data["session"]["id"]
    assert data["tutor_message"]["text"] == "Good morning. Do you work or study?"
    assert data["tutor_message"]["stage"] == "Part 1"

    first = gemini.calls[0]
    assert first["model"] == settings.gemini_model
    assert first["contents"] == [{"role": "user", "parts": [{"text": KICKOFF_MESSAGE}]}]
    assert "IELTS" in first["config"].system_instruction
    assert first["config"].response_mime_type == "application/json"
    assert first["config"].response_schema is TutorTurn

    # 2. Ответ ученика: тьютор исправляет ошибку
    gemini.replies.append(
        make_turn(
            "Why did you choose that subject?",
            corrections=[
                {
                    "category": "grammar",
                    "original": "I goes",
                    "corrected": "I go",
                    "explanation": "С I глагол без -s.",
                }
            ],
            better="I go to university, where I study economics.",
            phrases=["I'm majoring in..."],
        )
    )
    r = client.post(
        f"/api/sessions/{session_id}/messages",
        json={"text": "I goes to university study economics", "speech_seconds": 6},
    )
    assert r.status_code == 200, r.text
    turn = r.json()
    assert turn["user_message"]["corrections"][0]["corrected"] == "I go"
    assert turn["user_message"]["better_version"].startswith("I go to university")
    assert turn["user_message"]["useful_phrases"] == ["I'm majoring in..."]
    assert turn["tutor_message"]["text"] == "Why did you choose that subject?"

    # История уходит в Gemini полностью: ответ тьютора идёт с ролью "model"
    history = gemini.calls[1]["contents"]
    assert [m["role"] for m in history] == ["user", "model", "user"]
    assert "Do you work or study?" in history[1]["parts"][0]["text"]
    assert history[2] == {"role": "user", "parts": [{"text": "I goes to university study economics"}]}

    # 3. Завершение: отчёт с оценками и статистикой речи
    gemini.replies.append(REPORT)
    r = client.post(f"/api/sessions/{session_id}/finish")
    assert r.status_code == 200, r.text
    detail = r.json()
    assert detail["status"] == "finished"
    assert detail["overall_score"] == 6.0
    assert detail["report"]["stats"]["total_words"] == 6
    assert detail["report"]["stats"]["words_per_minute"] == 60  # 6 слов за 6 секунд
    report_request = gemini.calls[2]
    assert report_request["config"].response_schema is SessionReport
    assert "Lexical Resource" in report_request["contents"][-1]["parts"][0]["text"]

    # 4. Завершённая сессия не принимает новых реплик
    r = client.post(f"/api/sessions/{session_id}/messages", json={"text": "hello"})
    assert r.status_code == 400

    # 5. История и статистика ошибок
    sessions = client.get("/api/sessions").json()
    assert sessions[0]["id"] == session_id and sessions[0]["overall_score"] == 6.0
    stats = client.get("/api/stats/mistakes").json()
    assert stats["by_category"] == {"grammar": 1}
    assert stats["recent"][0]["original"] == "I goes"

    full = client.get(f"/api/sessions/{session_id}").json()
    assert [m["role"] for m in full["messages"]] == ["assistant", "user", "assistant"]
    assert "raw_content" not in full["messages"][0]


def test_finish_without_answers_is_rejected(client, gemini):
    gemini.replies.append(make_turn("Hi! How was your weekend?", stage="Small talk"))
    session_id = client.post("/api/sessions", json={"mode": "general"}).json()["session"]["id"]
    r = client.post(f"/api/sessions/{session_id}/finish")
    assert r.status_code == 400
    assert len(gemini.calls) == 1  # в Gemini за отчётом не ходили


def test_gemini_errors_become_readable_messages(client, gemini):
    gemini.error = errors.ClientError(
        403, {"error": {"code": 403, "message": "API key not valid", "status": "PERMISSION_DENIED"}}
    )
    r = client.post("/api/sessions", json={"mode": "general"})
    assert r.status_code == 502
    assert "ключ" in r.json()["detail"]
    assert client.get("/api/sessions").json() == []  # ничего не сохранилось


def test_empty_answer_is_reported(client, gemini):
    gemini.replies.append(make_turn("Hi!", stage="Small talk"))
    session_id = client.post("/api/sessions", json={"mode": "general"}).json()["session"]["id"]
    gemini.empty = True
    gemini.replies.append(make_turn("...", stage="Small talk"))
    r = client.post(f"/api/sessions/{session_id}/messages", json={"text": "something"})
    assert r.status_code == 502
    # реплика ученика не сохранилась, можно отправить снова
    assert len(client.get(f"/api/sessions/{session_id}").json()["messages"]) == 1


def test_delete_session(client, gemini):
    gemini.replies.append(make_turn("Hi!", stage="Small talk"))
    session_id = client.post("/api/sessions", json={"mode": "general"}).json()["session"]["id"]
    assert client.delete(f"/api/sessions/{session_id}").status_code == 204
    assert client.get(f"/api/sessions/{session_id}").status_code == 404


def test_validation(client):
    assert client.post("/api/sessions", json={"mode": "business"}).status_code == 422
    assert client.post("/api/sessions/999/messages", json={"text": ""}).status_code == 422


def test_system_prompts():
    general = build_system_prompt("general", "B1", "football", "Russian")
    assert "small talk" in general and "football" in general and "B1" in general
    academic = build_system_prompt("academic", "C1", "technology", "Russian")
    assert "Part 2" in academic and "technology" in academic
    # промпт детерминированный: одинаковый на каждом ходу сессии
    assert build_system_prompt("academic", "C1", None, "Russian") == build_system_prompt("academic", "C1", None, "Russian")


def test_gemini_session(client, gemini):
    gemini.replies.append(make_turn("Hi! What did you do last weekend?", stage="Small talk"))
    r = client.post("/api/sessions", json={"mode": "general", "level": "B1"})
    assert r.status_code == 201, r.text
    session_id = r.json()["session"]["id"]
    assert gemini.calls[0]["config"].response_schema is TutorTurn
    assert gemini.calls[0]["contents"] == [{"role": "user", "parts": [{"text": KICKOFF_MESSAGE}]}]

    gemini.replies.append(
        make_turn(
            "Nice! Who did you go with?",
            stage="Small talk",
            corrections=[{"category": "grammar", "original": "I go", "corrected": "I went", "explanation": "Прошедшее время."}],
        )
    )
    r = client.post(f"/api/sessions/{session_id}/messages", json={"text": "I go to cinema"})
    assert r.status_code == 200, r.text
    assert r.json()["user_message"]["corrections"][0]["corrected"] == "I went"

    contents = gemini.calls[1]["contents"]
    assert [c["role"] for c in contents] == ["user", "model", "user"]
    assert "What did you do last weekend?" in contents[1]["parts"][0]["text"]

    gemini.replies.append(REPORT)
    r = client.post(f"/api/sessions/{session_id}/finish")
    assert r.status_code == 200 and r.json()["overall_score"] == 6.0


def test_gemini_without_key(client, monkeypatch):
    monkeypatch.setattr(settings, "gemini_api_key", None)
    gemini_client.get_client.cache_clear()
    r = client.post("/api/sessions", json={"mode": "general"})
    assert r.status_code == 502
    assert "GEMINI_API_KEY" in r.json()["detail"]


# ---------------------------------------------------------------------------
# Пароль на сайт и адрес базы
# ---------------------------------------------------------------------------

def basic(password: str) -> dict:
    token = base64.b64encode(f"sister:{password}".encode()).decode()
    return {"Authorization": f"Basic {token}"}


def test_password_protection(client, monkeypatch):
    monkeypatch.setattr(settings, "app_password", "secret123")
    r = client.get("/api/sessions")
    assert r.status_code == 401 and r.headers["www-authenticate"].startswith("Basic")
    assert client.get("/", headers=basic("wrong")).status_code == 401
    assert client.get("/api/sessions", headers=basic("secret123")).status_code == 200
    assert client.get("/", headers=basic("secret123")).status_code == 200


def test_no_password_means_open(client, monkeypatch):
    monkeypatch.setattr(settings, "app_password", None)
    assert client.get("/api/sessions").status_code == 200


def test_database_url_gets_psycopg_driver():
    neon = '"postgresql://u:p@ep-x.eu-central-1.aws.neon.tech/neondb?sslmode=require"'
    assert Settings(database_url=neon).database_url == (
        "postgresql+psycopg://u:p@ep-x.eu-central-1.aws.neon.tech/neondb?sslmode=require"
    )
    assert Settings(database_url="postgres://u:p@h/db").database_url == "postgresql+psycopg://u:p@h/db"
    local = "postgresql+psycopg://postgres:x@localhost:5432/english_tutor"
    assert Settings(database_url=local).database_url == local


def test_health_is_open_even_with_password(client, monkeypatch):
    monkeypatch.setattr(settings, "app_password", "secret123")
    r = client.get("/health")
    assert r.status_code == 200 and r.json() == {"status": "ok"}


def test_explanation_language_follows_interface(client, gemini):
    gemini.replies.append(make_turn("Hi!", stage="Small talk"))
    assert client.post("/api/sessions?lang=en", json={"mode": "general"}).status_code == 201
    assert "explanation\" in English" in gemini.calls[0]["config"].system_instruction
    gemini.replies.append(make_turn("Hi!", stage="Small talk"))
    client.post("/api/sessions?lang=ru", json={"mode": "general"})
    assert "explanation\" in Russian" in gemini.calls[1]["config"].system_instruction
    assert client.post("/api/sessions?lang=de", json={"mode": "general"}).status_code == 422


def test_ai_requests_are_rate_limited(client, gemini, monkeypatch):
    monkeypatch.setattr(settings, "ai_requests_per_minute", 2)
    for _ in range(2):
        gemini.replies.append(make_turn("Hi!", stage="Small talk"))
        assert client.post("/api/sessions", json={"mode": "general"}).status_code == 201
    r = client.post("/api/sessions", json={"mode": "general"})
    assert r.status_code == 429 and "Подожди" in r.json()["detail"]
    assert len(gemini.calls) == 2  # третий запрос в Gemini не ушёл
    # другой адрес лимитом не задет
    gemini.replies.append(make_turn("Hi!", stage="Small talk"))
    r = client.post("/api/sessions", json={"mode": "general"}, headers={"x-forwarded-for": "1.2.3.4"})
    assert r.status_code == 201


OTHER = {"X-Client-Id": "browser-bbbb-2222"}


def test_each_browser_sees_only_its_own_history(client, gemini):
    gemini.replies.append(make_turn("Hi!", stage="Small talk"))
    session_id = client.post("/api/sessions", json={"mode": "general"}).json()["session"]["id"]
    gemini.replies.append(
        make_turn(
            "Nice!",
            stage="Small talk",
            corrections=[{"category": "grammar", "original": "I go", "corrected": "I went", "explanation": "Past."}],
        )
    )
    client.post(f"/api/sessions/{session_id}/messages", json={"text": "I go to cinema"})

    # владелец видит свою тренировку и свои ошибки
    assert [s["id"] for s in client.get("/api/sessions").json()] == [session_id]
    assert client.get("/api/stats/mistakes").json()["by_category"] == {"grammar": 1}

    # другой браузер не видит ни тренировку, ни ошибки, и не может её тронуть
    assert client.get("/api/sessions", headers=OTHER).json() == []
    assert client.get("/api/stats/mistakes", headers=OTHER).json()["by_category"] == {}
    assert client.get(f"/api/sessions/{session_id}", headers=OTHER).status_code == 404
    assert client.delete(f"/api/sessions/{session_id}", headers=OTHER).status_code == 404
    r = client.post(f"/api/sessions/{session_id}/messages", json={"text": "hello"}, headers=OTHER)
    assert r.status_code == 404
    assert client.post(f"/api/sessions/{session_id}/finish", headers=OTHER).status_code == 404
    assert len(gemini.calls) == 2  # чужие запросы в Gemini не ушли

    # у владельца всё на месте
    assert client.get(f"/api/sessions/{session_id}").status_code == 200


def test_api_requires_client_id(client):
    assert client.get("/api/sessions", headers={"X-Client-Id": ""}).status_code == 422
    assert client.get("/api/sessions", headers={"X-Client-Id": "short"}).status_code == 422
    assert client.get("/api/sessions", headers={"X-Client-Id": "bad id with spaces!!"}).status_code == 422


def test_frontend_is_revalidated_by_browser(client):
    assert client.get("/").headers["cache-control"] == "no-cache"
    assert client.get("/static/app.js").headers["cache-control"] == "no-cache"
