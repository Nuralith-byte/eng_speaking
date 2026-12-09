"""Тесты API. Запуск:  pytest

Настоящий PostgreSQL и настоящий Claude не нужны:
- база подменяется на SQLite в памяти (через dependency_overrides — стандартный приём FastAPI);
- вместо серверов Anthropic отвечает поддельный HTTP-обработчик. Сам SDK при этом настоящий,
  поэтому тесты проверяют и то, какой запрос реально уходит в Claude API.
"""

import json

import anthropic
import httpx2
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import tutor
from app.config import settings
from app.database import Base, get_db
from app.main import app
from app.prompts import KICKOFF_MESSAGE, build_system_prompt


class FakeClaude:
    """Притворяется Claude API: запоминает запросы и отдаёт заранее заготовленные ответы."""

    def __init__(self):
        self.requests: list[dict] = []
        self.replies: list[dict] = []
        self.status = 200
        self.stop_reason = "end_turn"

    def handler(self, request: httpx2.Request) -> httpx2.Response:
        body = json.loads(request.content)
        self.requests.append({"headers": dict(request.headers), "body": body})
        n = len(self.requests)
        if self.status != 200:
            return httpx2.Response(
                self.status, json={"type": "error", "error": {"type": "authentication_error", "message": "bad key"}}
            )
        return httpx2.Response(
            200,
            json={
                "id": f"msg_{n}",
                "type": "message",
                "role": "assistant",
                "model": body["model"],
                "content": [
                    {"type": "thinking", "thinking": "", "signature": f"sig-{n}"},
                    {"type": "text", "text": json.dumps(self.replies.pop(0))},
                ],
                "stop_reason": self.stop_reason,
                "stop_sequence": None,
                "usage": {"input_tokens": 100, "output_tokens": 50},
            },
        )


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
    yield TestClient(app)
    app.dependency_overrides.clear()


@pytest.fixture
def claude(monkeypatch):
    monkeypatch.setattr(settings, "llm_provider", "anthropic")
    fake = FakeClaude()
    sdk = anthropic.Anthropic(
        api_key="test-key",
        max_retries=0,
        http_client=anthropic.DefaultHttpxClient(transport=httpx2.MockTransport(fake.handler)),
    )
    monkeypatch.setattr(tutor, "get_client", lambda: sdk)
    return fake


def test_full_academic_session(client, claude):
    # 1. Старт: тьютор задаёт первый вопрос
    claude.replies.append(make_turn("Good morning. Do you work or study?"))
    r = client.post("/api/sessions", json={"mode": "academic", "level": "B2"})
    assert r.status_code == 201, r.text
    data = r.json()
    session_id = data["session"]["id"]
    assert data["tutor_message"]["text"] == "Good morning. Do you work or study?"
    assert data["tutor_message"]["stage"] == "Part 1"

    first = claude.requests[0]
    body = first["body"]
    assert body["model"] == settings.claude_model
    assert body["messages"] == [{"role": "user", "content": KICKOFF_MESSAGE}]
    assert "IELTS" in body["system"]
    assert body["output_config"]["effort"] == settings.chat_effort
    assert body["output_config"]["format"]["type"] == "json_schema"
    assert body["fallbacks"] == "default"
    assert body["cache_control"] == {"type": "ephemeral"}
    assert "server-side-fallback-2026-07-01" in first["headers"]["anthropic-beta"]

    # 2. Ответ ученика: тьютор исправляет ошибку
    claude.replies.append(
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

    # История уходит в Claude полностью; ответ тьютора — ровно теми блоками, что вернул API
    history = claude.requests[1]["body"]["messages"]
    assert [m["role"] for m in history] == ["user", "assistant", "user"]
    assistant_blocks = history[1]["content"]
    assert assistant_blocks[0] == {"type": "thinking", "thinking": "", "signature": "sig-1"}
    assert assistant_blocks[1]["type"] == "text"
    assert "parsed_output" not in assistant_blocks[1]
    assert history[2] == {"role": "user", "content": "I goes to university study economics"}

    # 3. Завершение: отчёт с оценками и статистикой речи
    claude.replies.append(REPORT)
    r = client.post(f"/api/sessions/{session_id}/finish")
    assert r.status_code == 200, r.text
    detail = r.json()
    assert detail["status"] == "finished"
    assert detail["overall_score"] == 6.0
    assert detail["report"]["stats"]["total_words"] == 6
    assert detail["report"]["stats"]["words_per_minute"] == 60  # 6 слов за 6 секунд
    report_request = claude.requests[2]["body"]
    assert report_request["output_config"]["effort"] == settings.report_effort
    assert "Lexical Resource" in report_request["messages"][-1]["content"]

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


def test_finish_without_answers_is_rejected(client, claude):
    claude.replies.append(make_turn("Hi! How was your weekend?", stage="Small talk"))
    session_id = client.post("/api/sessions", json={"mode": "general"}).json()["session"]["id"]
    r = client.post(f"/api/sessions/{session_id}/finish")
    assert r.status_code == 400
    assert len(claude.requests) == 1  # в Claude за отчётом не ходили


def test_claude_errors_become_readable_messages(client, claude):
    claude.status = 401
    r = client.post("/api/sessions", json={"mode": "general"})
    assert r.status_code == 502
    assert "ключ" in r.json()["detail"]
    assert client.get("/api/sessions").json() == []  # ничего не сохранилось


def test_refusal_is_reported(client, claude):
    claude.replies.append(make_turn("Hi!", stage="Small talk"))
    session_id = client.post("/api/sessions", json={"mode": "general"}).json()["session"]["id"]
    claude.stop_reason = "refusal"
    claude.replies.append(make_turn("...", stage="Small talk"))
    r = client.post(f"/api/sessions/{session_id}/messages", json={"text": "something"})
    assert r.status_code == 502
    # реплика ученика не сохранилась, можно отправить снова
    assert len(client.get(f"/api/sessions/{session_id}").json()["messages"]) == 1


def test_delete_session(client, claude):
    claude.replies.append(make_turn("Hi!", stage="Small talk"))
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
    # промпт детерминированный -> кэш Claude будет срабатывать на каждом ходу
    assert build_system_prompt("academic", "C1", None, "Russian") == build_system_prompt("academic", "C1", None, "Russian")


# ---------------------------------------------------------------------------
# Gemini
# ---------------------------------------------------------------------------

from types import SimpleNamespace  # noqa: E402

from app import gemini_client  # noqa: E402
from app.schemas import TutorTurn  # noqa: E402


class FakeGemini:
    """Притворяется клиентом google-genai: client.models.generate_content(...)."""

    def __init__(self):
        self.calls: list[dict] = []
        self.replies: list[dict] = []
        self.models = self

    def generate_content(self, model, contents, config):
        self.calls.append({"model": model, "contents": contents, "config": config})
        payload = self.replies.pop(0)
        schema = config.response_schema
        return SimpleNamespace(text=json.dumps(payload), parsed=schema.model_validate(payload))


@pytest.fixture
def gemini(monkeypatch):
    monkeypatch.setattr(settings, "llm_provider", "gemini")
    fake = FakeGemini()
    monkeypatch.setattr(gemini_client, "get_client", lambda: fake)
    return fake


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
    monkeypatch.setattr(settings, "llm_provider", "gemini")
    monkeypatch.setattr(settings, "gemini_api_key", None)
    gemini_client.get_client.cache_clear()
    r = client.post("/api/sessions", json={"mode": "general"})
    assert r.status_code == 502
    assert "GEMINI_API_KEY" in r.json()["detail"]


# ---------------------------------------------------------------------------
# Пароль на сайт и адрес базы
# ---------------------------------------------------------------------------

import base64  # noqa: E402

from app.config import Settings  # noqa: E402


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
