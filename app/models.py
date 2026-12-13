"""Таблицы базы данных (SQLAlchemy ORM).

practice_sessions  — одна тренировка (режим, уровень, итоговый отчёт)
messages           — реплики в тренировке (твои и тьютора)
corrections        — исправленные ошибки в твоих репликах
"""

from datetime import datetime

from sqlalchemy import JSON, DateTime, Float, ForeignKey, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


class PracticeSession(Base):
    __tablename__ = "practice_sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    # Чья это тренировка: случайный ключ, который браузер создаёт один раз и хранит у себя.
    # Каждый видит и может удалить только свои тренировки.
    owner_id: Mapped[str | None] = mapped_column(String(64), index=True)
    mode: Mapped[str] = mapped_column(String(20))  # "general" или "academic"
    level: Mapped[str] = mapped_column(String(5))  # A2 / B1 / B2 / C1
    topic: Mapped[str | None] = mapped_column(String(200))
    status: Mapped[str] = mapped_column(String(20), default="active")  # active / finished
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Итоговый отчёт целиком хранится как JSON (в PostgreSQL это тип json).
    report: Mapped[dict | None] = mapped_column(JSON)
    overall_score: Mapped[float | None] = mapped_column(Float)

    messages: Mapped[list["Message"]] = relationship(
        back_populates="session", order_by="Message.id", cascade="all, delete-orphan"
    )


class Message(Base):
    __tablename__ = "messages"

    id: Mapped[int] = mapped_column(primary_key=True)
    session_id: Mapped[int] = mapped_column(ForeignKey("practice_sessions.id", ondelete="CASCADE"), index=True)
    role: Mapped[str] = mapped_column(String(10))  # "user" или "assistant"
    text: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    # --- поля для твоих реплик (role="user") ---
    speech_seconds: Mapped[float | None] = mapped_column(Float)  # сколько секунд ты говорил
    better_version: Mapped[str | None] = mapped_column(Text)  # как сказать естественнее
    useful_phrases: Mapped[list | None] = mapped_column(JSON)

    # --- поля для реплик тьютора (role="assistant") ---
    stage: Mapped[str | None] = mapped_column(String(30))  # "Small talk", "Part 1", "Part 2"...
    cue_card: Mapped[str | None] = mapped_column(Text)  # карточка задания для IELTS Part 2
    # Ответ ИИ "как есть" (список блоков). Его нужно отправлять обратно без изменений,
    # когда мы передаём историю диалога в следующем запросе.
    raw_content: Mapped[list | None] = mapped_column(JSON)

    session: Mapped[PracticeSession] = relationship(back_populates="messages")
    corrections: Mapped[list["Correction"]] = relationship(
        back_populates="message", order_by="Correction.id", cascade="all, delete-orphan"
    )


class Correction(Base):
    __tablename__ = "corrections"

    id: Mapped[int] = mapped_column(primary_key=True)
    message_id: Mapped[int] = mapped_column(ForeignKey("messages.id", ondelete="CASCADE"), index=True)
    # Дублируем session_id, чтобы было проще делать статистику SQL-запросами.
    session_id: Mapped[int] = mapped_column(ForeignKey("practice_sessions.id", ondelete="CASCADE"), index=True)
    category: Mapped[str] = mapped_column(String(20))  # grammar / vocabulary / naturalness / coherence
    original: Mapped[str] = mapped_column(Text)
    corrected: Mapped[str] = mapped_column(Text)
    explanation: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    message: Mapped[Message] = relationship(back_populates="corrections")
