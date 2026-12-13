"""Подключение к базе данных через SQLAlchemy 2.0."""

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from app.config import settings

# engine — "пул соединений" с PostgreSQL. Само соединение открывается при первом запросе.
# Бесплатный Neon усыпляет базу после ~5 минут простоя и рвёт открытые соединения.
# pool_pre_ping проверяет соединение перед каждым запросом и, если оно умерло, открывает новое;
# pool_recycle заранее заменяет соединения старше 5 минут. Без этого первый запрос
# после простоя падал с ошибкой 500.
engine = create_engine(settings.database_url, pool_pre_ping=True, pool_recycle=300)

# Фабрика сессий: каждый HTTP-запрос получает свою сессию БД.
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


class Base(DeclarativeBase):
    """Базовый класс для всех таблиц (см. models.py)."""


def get_db():
    """FastAPI-зависимость: открывает сессию БД на время запроса и закрывает после."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
