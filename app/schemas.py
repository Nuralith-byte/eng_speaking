"""Pydantic-схемы.

Часть 1 — формат, в котором Claude ОБЯЗАН ответить (structured outputs).
Часть 2 — то, что принимает и отдаёт наш API (как в обычном FastAPI-проекте).
"""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

Mode = Literal["general", "academic"]
Level = Literal["A2", "B1", "B2", "C1"]
Category = Literal["grammar", "vocabulary", "naturalness", "coherence"]


# ---------------------------------------------------------------------------
# 1. Ответы Claude
# ---------------------------------------------------------------------------


class CorrectionItem(BaseModel):
    category: Category
    original: str = Field(description="The exact fragment the student said, copied from their message")
    corrected: str = Field(description="The corrected fragment")
    explanation: str = Field(description="One short sentence explaining the rule, in the explanation language")


class TutorTurn(BaseModel):
    reply: str = Field(description="What the tutor says out loud next, in English")
    corrections: list[CorrectionItem] = Field(description="Most important mistakes in the student's LAST message")
    better_version: str | None = Field(
        description="The student's last answer rewritten the way a fluent speaker would say it; null if nothing to rewrite"
    )
    useful_phrases: list[str] = Field(description="0-3 English phrases the student could use on this topic")
    stage: str = Field(description='Current stage: "Small talk", "Part 1", "Part 2", "Part 3" or "Finished"')
    cue_card: str | None = Field(description="IELTS Part 2 task card text when it is given; otherwise null")


class CriterionScore(BaseModel):
    name: str
    score: float
    comment: str


class SessionReport(BaseModel):
    overall_score: float
    criteria: list[CriterionScore]
    summary: str
    strengths: list[str]
    weaknesses: list[str]
    top_mistakes: list[str] = Field(description="Recurring mistake patterns with an example each")
    vocabulary_to_learn: list[str] = Field(description="English words/phrases worth learning, with a short gloss")
    next_steps: list[str]


# ---------------------------------------------------------------------------
# 2. Наш API
# ---------------------------------------------------------------------------


class SessionCreate(BaseModel):
    mode: Mode
    level: Level = "B1"
    topic: str | None = Field(default=None, max_length=200)


class UserMessageIn(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    speech_seconds: float | None = Field(default=None, ge=0, le=900)


class CorrectionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    category: str
    original: str
    corrected: str
    explanation: str


class MessageOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    role: str
    text: str
    created_at: datetime | None
    speech_seconds: float | None = None
    better_version: str | None = None
    useful_phrases: list[str] | None = None
    stage: str | None = None
    cue_card: str | None = None
    corrections: list[CorrectionOut] = []


class SessionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    mode: str
    level: str
    topic: str | None
    status: str
    created_at: datetime | None
    finished_at: datetime | None
    overall_score: float | None


class SessionDetail(SessionOut):
    messages: list[MessageOut]
    report: dict | None


class StartOut(BaseModel):
    session: SessionOut
    tutor_message: MessageOut


class TurnOut(BaseModel):
    user_message: MessageOut
    tutor_message: MessageOut


class MistakeStats(BaseModel):
    by_category: dict[str, int]
    recent: list[CorrectionOut]
