"""FastAPI-приложение: HTTP-маршруты (эндпоинты).

Запуск:  uvicorn app.main:app --reload
Документация API (Swagger): http://localhost:8000/docs
"""

import base64
import secrets
import time
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import FileResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app import tutor
from app.config import settings
from app.database import Base, engine, get_db
from app.models import Correction, Message, PracticeSession
from app.prompts import build_report_request, build_system_prompt
from app.schemas import (
    MistakeStats,
    SessionCreate,
    SessionDetail,
    SessionOut,
    StartOut,
    TurnOut,
    TutorTurn,
    UserMessageIn,
)

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"


def add_missing_columns():
    """Мини-миграция. create_all создаёт только новые таблицы и не добавляет колонки
    в уже существующие, поэтому колонку owner_id в старую таблицу добавляем сами.
    IF NOT EXISTS — повторный запуск ничего не сломает."""
    if engine.dialect.name != "postgresql":
        return  # в тестах (SQLite) таблицы всегда создаются заново, уже с колонкой
    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE practice_sessions ADD COLUMN IF NOT EXISTS owner_id VARCHAR(64)"))
        conn.execute(
            text("CREATE INDEX IF NOT EXISTS ix_practice_sessions_owner_id ON practice_sessions (owner_id)")
        )


@asynccontextmanager
async def lifespan(app: FastAPI):
    # При старте создаём таблицы, если их ещё нет (для учебного проекта этого достаточно;
    # в "боевом" проекте для этого используют миграции Alembic).
    Base.metadata.create_all(bind=engine)
    add_missing_columns()
    yield


app = FastAPI(title="English Speaking Tutor", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


def password_is_correct(auth_header: str) -> bool:
    """Проверяет заголовок HTTP Basic Auth: "Basic base64(имя:пароль)". Имя может быть любым."""
    if not auth_header.startswith("Basic "):
        return False
    try:
        decoded = base64.b64decode(auth_header[6:]).decode("utf-8")
    except ValueError:
        return False
    _, _, password = decoded.partition(":")
    # compare_digest сравнивает за одинаковое время — так пароль нельзя подобрать по скорости ответа
    return secrets.compare_digest(password.encode(), settings.app_password.encode())


@app.middleware("http")
async def require_password(request: Request, call_next):
    """Middleware срабатывает на КАЖДЫЙ запрос. Если в .env задан APP_PASSWORD,
    без правильного пароля сайт не откроется: браузер сам покажет окно входа."""
    if (
        settings.app_password
        and request.url.path != "/health"  # проверку «жив ли сайт» пускаем без пароля
        and not password_is_correct(request.headers.get("authorization", ""))
    ):
        return PlainTextResponse(
            "Нужен пароль",
            status_code=401,
            headers={"WWW-Authenticate": 'Basic realm="Speaking Coach", charset="UTF-8"'},
        )
    return await call_next(request)


@app.middleware("http")
async def always_fresh_frontend(request: Request, call_next):
    """Без заголовка Cache-Control браузер сам решает, сколько хранить app.js, и после
    обновления сайта может часами работать со старой версией. "no-cache" значит:
    копию хранить можно, но перед использованием спросить сервер, не изменилась ли она
    (если нет — сервер отвечает коротким 304, это быстро)."""
    response = await call_next(request)
    if request.url.path == "/" or request.url.path.startswith("/static/"):
        response.headers["Cache-Control"] = "no-cache"
    return response


# ---------------------------------------------------------------------------
# Ограничение частоты запросов к ИИ
# ---------------------------------------------------------------------------

# адрес клиента -> времена его последних запросов к ИИ (хранится в памяти сервера)
_ai_calls: dict[str, deque] = defaultdict(deque)


def client_address(request: Request) -> str:
    """IP-адрес посетителя. На Render запрос проходит через прокси Cloudflare,
    поэтому настоящий адрес лежит в заголовке, а не в request.client."""
    for header in ("cf-connecting-ip", "true-client-ip"):
        if request.headers.get(header):
            return request.headers[header]
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def ai_rate_limit(request: Request):
    """Зависимость FastAPI: не больше N запросов к ИИ в минуту с одного адреса.
    Так один человек (или бот) не сможет за минуту израсходовать бесплатный лимит Gemini."""
    now = time.monotonic()
    calls = _ai_calls[client_address(request)]
    while calls and now - calls[0] > 60:
        calls.popleft()
    if len(calls) >= settings.ai_requests_per_minute:
        raise HTTPException(status_code=429, detail="Слишком много запросов. Подожди минуту и попробуй снова.")
    calls.append(now)


@app.get("/health", include_in_schema=False)
def health():
    """Лёгкая проверка «сайт жив». Её дёргает UptimeRobot каждые 5 минут,
    чтобы бесплатный Render не усыплял сервер. Не трогает ни базу, ни Gemini."""
    return {"status": "ok"}


@app.get("/", include_in_schema=False)
def index():
    return FileResponse(STATIC_DIR / "index.html")


# ---------------------------------------------------------------------------
# Вспомогательные функции
# ---------------------------------------------------------------------------


def client_id(
    x_client_id: str = Header(min_length=16, max_length=64, pattern=r"^[A-Za-z0-9-]+$"),
) -> str:
    """Ключ браузера из заголовка X-Client-Id. Сайт создаёт его один раз (случайный UUID)
    и отправляет с каждым запросом. По нему сервер понимает, чьи это тренировки."""
    return x_client_id


def get_session_or_404(db: Session, session_id: int, owner: str) -> PracticeSession:
    session = db.get(PracticeSession, session_id)
    # Чужую тренировку показываем как несуществующую, чтобы не выдавать, что она есть.
    if session is None or session.owner_id != owner:
        raise HTTPException(status_code=404, detail="Сессия не найдена")
    return session


LANGUAGES = {"ru": "Russian", "en": "English"}


def explanation_language(lang: Literal["ru", "en"] | None = Query(None)) -> str:
    """Язык объяснений ошибок. Сайт передаёт ?lang=ru или ?lang=en — по языку интерфейса.
    Без параметра берётся EXPLANATION_LANGUAGE из настроек."""
    return LANGUAGES[lang] if lang else settings.explanation_language


def system_prompt_for(session: PracticeSession, lang: str) -> str:
    return build_system_prompt(session.mode, session.level, session.topic, lang)


def tutor_message_from(turn: TutorTurn, raw_content: list[dict]) -> Message:
    return Message(
        role="assistant",
        text=turn.reply,
        stage=turn.stage,
        cue_card=turn.cue_card,
        raw_content=raw_content,
    )


def speaking_stats(session: PracticeSession) -> dict:
    """Считаем статистику речи: сколько слов сказано и с какой скоростью."""
    user_messages = [m for m in session.messages if m.role == "user"]
    total_words = sum(len(m.text.split()) for m in user_messages)
    timed = [m for m in user_messages if m.speech_seconds]
    timed_words = sum(len(m.text.split()) for m in timed)
    timed_seconds = sum(m.speech_seconds for m in timed)
    wpm = round(timed_words / (timed_seconds / 60)) if timed_seconds >= 5 else None
    return {
        "answers": len(user_messages),
        "total_words": total_words,
        "avg_words_per_answer": round(total_words / len(user_messages), 1) if user_messages else 0,
        "speaking_seconds": round(timed_seconds),
        "words_per_minute": wpm,
    }


# ---------------------------------------------------------------------------
# Эндпоинты
# ---------------------------------------------------------------------------


@app.post("/api/sessions", response_model=StartOut, status_code=201, dependencies=[Depends(ai_rate_limit)])
def start_session(
    data: SessionCreate,
    db: Session = Depends(get_db),
    lang: str = Depends(explanation_language),
    owner: str = Depends(client_id),
):
    """Начать тренировку: тьютор сразу говорит первую фразу."""
    session = PracticeSession(owner_id=owner, mode=data.mode, level=data.level, topic=data.topic)
    try:
        turn, raw = tutor.get_tutor_turn(system_prompt_for(session, lang), tutor.build_history([]))
    except tutor.TutorError as e:
        raise HTTPException(status_code=502, detail=str(e))

    tutor_msg = tutor_message_from(turn, raw)
    session.messages.append(tutor_msg)
    db.add(session)
    db.commit()
    return StartOut(session=session, tutor_message=tutor_msg)


@app.post("/api/sessions/{session_id}/messages", response_model=TurnOut, dependencies=[Depends(ai_rate_limit)])
def send_message(
    session_id: int,
    data: UserMessageIn,
    db: Session = Depends(get_db),
    lang: str = Depends(explanation_language),
    owner: str = Depends(client_id),
):
    """Твоя реплика -> ответ тьютора + разбор ошибок."""
    session = get_session_or_404(db, session_id, owner)
    if session.status != "active":
        raise HTTPException(status_code=400, detail="Сессия уже завершена")

    text = data.text.strip()
    history = tutor.build_history(session.messages) + [{"role": "user", "content": text}]
    try:
        turn, raw = tutor.get_tutor_turn(system_prompt_for(session, lang), history)
    except tutor.TutorError as e:
        raise HTTPException(status_code=502, detail=str(e))

    # Сохраняем в БД только после успешного ответа ИИ, чтобы история не "ломалась".
    user_msg = Message(
        role="user",
        text=text,
        speech_seconds=data.speech_seconds,
        better_version=turn.better_version,
        useful_phrases=turn.useful_phrases,
    )
    user_msg.corrections = [
        Correction(
            session_id=session.id,
            category=c.category,
            original=c.original,
            corrected=c.corrected,
            explanation=c.explanation,
        )
        for c in turn.corrections
    ]
    tutor_msg = tutor_message_from(turn, raw)
    session.messages.extend([user_msg, tutor_msg])
    db.commit()
    return TurnOut(user_message=user_msg, tutor_message=tutor_msg)


@app.post("/api/sessions/{session_id}/finish", response_model=SessionDetail, dependencies=[Depends(ai_rate_limit)])
def finish_session(
    session_id: int,
    db: Session = Depends(get_db),
    lang: str = Depends(explanation_language),
    owner: str = Depends(client_id),
):
    """Завершить тренировку и получить итоговый отчёт с оценками."""
    session = get_session_or_404(db, session_id, owner)
    if session.status == "finished":
        return session

    stats = speaking_stats(session)
    if stats["answers"] == 0:
        raise HTTPException(status_code=400, detail="Скажи хотя бы одну фразу, чтобы было что оценивать")

    stats_text = ", ".join(f"{k}={v}" for k, v in stats.items() if v is not None)
    history = tutor.build_history(session.messages) + [
        {"role": "user", "content": build_report_request(session.mode, stats_text, lang)}
    ]
    try:
        report = tutor.get_report(system_prompt_for(session, lang), history)
    except tutor.TutorError as e:
        raise HTTPException(status_code=502, detail=str(e))

    session.report = report.model_dump() | {"stats": stats}
    session.overall_score = report.overall_score
    session.status = "finished"
    session.finished_at = datetime.now(timezone.utc)
    db.commit()
    return session


@app.get("/api/sessions", response_model=list[SessionOut])
def list_sessions(db: Session = Depends(get_db), owner: str = Depends(client_id)):
    """История твоих тренировок, новые сверху."""
    query = (
        select(PracticeSession)
        .where(PracticeSession.owner_id == owner)
        .order_by(PracticeSession.id.desc())
        .limit(50)
    )
    return db.scalars(query).all()


@app.get("/api/sessions/{session_id}", response_model=SessionDetail)
def get_session(session_id: int, db: Session = Depends(get_db), owner: str = Depends(client_id)):
    return get_session_or_404(db, session_id, owner)


@app.delete("/api/sessions/{session_id}", status_code=204)
def delete_session(session_id: int, db: Session = Depends(get_db), owner: str = Depends(client_id)):
    db.delete(get_session_or_404(db, session_id, owner))
    db.commit()


@app.get("/api/stats/mistakes", response_model=MistakeStats)
def mistake_stats(db: Session = Depends(get_db), owner: str = Depends(client_id)):
    """Какие типы ошибок ты делаешь чаще всего + последние исправления."""
    # SELECT category, count(*) FROM corrections
    # WHERE session_id IN (SELECT id FROM practice_sessions WHERE owner_id = :owner)
    # GROUP BY category
    mine = select(PracticeSession.id).where(PracticeSession.owner_id == owner)
    rows = db.execute(
        select(Correction.category, func.count())
        .where(Correction.session_id.in_(mine))
        .group_by(Correction.category)
    ).all()
    recent = db.scalars(
        select(Correction).where(Correction.session_id.in_(mine)).order_by(Correction.id.desc()).limit(15)
    ).all()
    return MistakeStats(by_category={category: count for category, count in rows}, recent=recent)
