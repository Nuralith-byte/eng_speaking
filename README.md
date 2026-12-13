# Speaking Coach

An AI tutor for practising spoken English. You talk into the microphone, the tutor answers out loud and keeps the conversation going, and every reply you give gets feedback: mistakes, a more natural way to say it, and useful phrases. At the end of a session you get scores and a written report.

**Live demo:** [eng-speaking-z7p0.onrender.com](https://eng-speaking-z7p0.onrender.com/) (free hosting, so the first load can take up to a minute) · [Русская версия](README.ru.md)

**Stack:** Python, FastAPI, PostgreSQL, SQLAlchemy 2.0, Pydantic, Google Gemini API, vanilla HTML/CSS/JavaScript (Web Speech API), pytest. Deployed on Render with a Neon PostgreSQL database.

## Features

| Mode | What happens | Scoring |
|---|---|---|
| **General Speaking** (small talk) | A relaxed conversation with a partner called Alex about everyday topics. He shares opinions, asks follow-up questions and helps you keep the conversation going. | Fluency, Vocabulary, Grammar, Interaction, out of 10 |
| **Academic Speaking** (IELTS-like) | An exam simulation: Part 1 (short questions), Part 2 (a cue card with 1 minute to prepare and a 2-minute talk timer), Part 3 (discussion). | IELTS band 0–9 on three criteria |

- Speech recognition in the browser, or typed answers
- Feedback under every reply: corrections by category (grammar, vocabulary, naturalness, coherence), a better version, useful phrases
- Text-to-speech for the tutor with adjustable speed, plus playback of your own recorded voice
- Levels A2–C1 and an optional topic for each session
- Private session history per browser, resumable conversations and statistics of recurring mistakes
- Final report with scores per criterion, words per minute, strengths, weaknesses and next steps
- English and Russian interface (feedback follows the interface language), light and dark themes

## How it works

```
 Browser (static/)                     FastAPI (app/)                          External services
 ─────────────────                     ──────────────                          ─────────────────
 microphone → text                     main.py   — endpoints
 (Web Speech API)    ── POST /api/... ─▶ tutor.py + gemini_client.py ───────────▶ Gemini API
                                         prompts.py — tutor instructions
 spoken reply        ◀─── JSON ───────  models.py — tables ──────────────────────▶ PostgreSQL
 (speechSynthesis)                       schemas.py — Pydantic schemas
```

1. The browser turns speech into text with the built-in Web Speech API and sends the text to the server.
2. The server loads the conversation history from PostgreSQL and sends it to Gemini together with the instructions for the selected mode.
3. Gemini replies with **structured output**: JSON that must match the Pydantic schema `TutorTurn` (tutor reply, list of corrections, better version, phrases). The schema is passed as `response_schema`, and the SDK returns a validated object in `response.parsed`.
4. The server saves the turn and the corrections, then returns them to the browser, which speaks the tutor's reply.

When a session ends, the server computes speaking statistics (answers, words, words per minute from speech timing) and asks Gemini for a `SessionReport` with scores per criterion.

### Project structure

| File | Contents |
|---|---|
| `app/main.py` | FastAPI app: endpoints, optional password middleware, `/health` |
| `app/tutor.py` | Builds the conversation history and calls the AI layer |
| `app/gemini_client.py` | Gemini API requests and readable error messages (rate limit, invalid key, overload) |
| `app/prompts.py` | System prompts for both modes and the report request |
| `app/schemas.py` | Pydantic schemas for the AI output and for the API |
| `app/models.py` | Database tables (SQLAlchemy 2.0) |
| `app/database.py` | PostgreSQL connection and the `get_db` dependency |
| `app/config.py` | Settings loaded from `.env` |
| `static/` | Frontend: `index.html`, `style.css`, `app.js` (microphone, voice recording, TTS, Part 2 timer, i18n) |
| `tests/test_api.py` | API tests with in-memory SQLite and a fake Gemini client |

### Database

- `practice_sessions`: owner (browser key), mode, level, topic, status, final report (JSON), overall score
- `messages`: conversation turns. Student turns store speaking time and the better version; tutor turns store the stage (Part 1/2/3) and the raw AI answer (`raw_content`), which is sent back as history on the next turn
- `corrections`: one row per mistake, so mistake statistics are a plain SQL `GROUP BY`

### API

Interactive docs: `http://localhost:8000/docs`. Every `/api` request sends an `X-Client-Id` header: a random key the browser creates once and keeps in `localStorage`. The server returns, changes and deletes only the sessions that belong to that key. POST endpoints accept `?lang=en` or `?lang=ru` to choose the language of the feedback, and calls to the AI are limited per client address to protect the free Gemini quota.

| Method | Path | Description |
|---|---|---|
| POST | `/api/sessions` | Start a session (the tutor speaks first) |
| POST | `/api/sessions/{id}/messages` | Student reply → tutor reply and feedback |
| POST | `/api/sessions/{id}/finish` | Finish and get the report with scores |
| GET | `/api/sessions` | Session history |
| GET | `/api/sessions/{id}` | One session with all messages |
| DELETE | `/api/sessions/{id}` | Delete a session |
| GET | `/api/stats/mistakes` | Mistake statistics by category |
| GET | `/health` | Health check for uptime monitoring |

## Running locally

Requirements: Python 3.12, PostgreSQL, a free Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey). Commands are for PowerShell on Windows.

```powershell
psql -U postgres -c "CREATE DATABASE english_tutor;"
```
```powershell
python -m venv .venv
```
```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```
```powershell
Copy-Item .env.example .env
```

Fill in `DATABASE_URL` and `GEMINI_API_KEY` in `.env`, then start the server:

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload
```

Open http://localhost:8000 in Chrome or Edge (speech recognition works there) and allow microphone access. Tables are created automatically on startup.

### Tests

```powershell
.\.venv\Scripts\python.exe -m pytest
```

The tests need neither PostgreSQL nor a Gemini key: the database is replaced with in-memory SQLite through FastAPI's `dependency_overrides`, and the Gemini client with a fake that records requests.

### Configuration (`.env`)

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | local PostgreSQL | `postgresql://` URLs from hosting providers are converted to the psycopg driver automatically |
| `GEMINI_API_KEY` | none | Google AI Studio key |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Gemini model |
| `EXPLANATION_LANGUAGE` | `Russian` | Default feedback language when the request has no `lang` |
| `APP_PASSWORD` | empty | Optional HTTP Basic password for the whole site; empty means open |

## Deployment

The live demo runs on Render (web service) with a Neon PostgreSQL database:

- Build command: `pip install -r requirements.txt`
- Start command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
- Environment variables: `DATABASE_URL`, `GEMINI_API_KEY`, optional `APP_PASSWORD`
- UptimeRobot pings `/health` every 5 minutes so the free instance does not sleep

## Limitations

- Pronunciation is not assessed: the AI receives recognised text, not audio.
- Browser speech recognition needs internet and works best in Chrome and Edge.
- IELTS scores are estimates for practice, not official results.
- Recordings of your own voice stay in the browser tab and are not saved on the server.

## Roadmap

- Alembic migrations instead of `create_all`
- User accounts (JWT), so history and statistics are personal
- Exercises generated from past mistakes stored in `corrections`
- Progress chart by week
- Server-side speech recognition with pronunciation feedback
