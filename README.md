# Wake Up Ram

**Build the man. One day at a time.**

A personal AI companion and discipline system: goals, tasks, habits, health, smoking triggers, money, countdowns, and Ram, who you can type or talk to in English, Telugu or both. On Android, say "Hey Ram" to open apps, play music, prepare WhatsApp messages, set alarms and ask about your day. Web app (installable), Android app, five Android home-screen widgets.

| Part | Built with |
|---|---|
| `frontend/` | React, TypeScript, Vite; Capacitor 8 for Android |
| `frontend/android/` | The native project: Kotlin widgets, voice, call recorder |
| `backend/` | FastAPI, SQLAlchemy, Alembic, PostgreSQL |
| AI | Groq for replies and understanding commands; Gemini, Sarvam, ElevenLabs or Groq for Ram's voice; wake word and voice matching on the phone |
| Hosting | Vercel (web), Render (API), Aiven (database) |

**What works and what hasn't been checked: [docs/STATUS.md](docs/STATUS.md).** Read it before releasing.

## Run it locally

You need Python 3.12+, Node 22+ and PostgreSQL (or Docker).

```bash
# API with Docker: database, migrations and server on :8000
docker compose up --build

# or without Docker
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env          # set DATABASE_URL and JWT_SECRET_KEY
alembic upgrade head
uvicorn app.main:app --reload

# Web app on :5173
cd frontend
npm ci
cp .env.example .env
npm run dev
```

Without `GROQ_API_KEY` Ram answers with a clearly labelled placeholder.

## Test it

```bash
cd backend  && pytest                       # add TEST_DATABASE_URL=... for PostgreSQL
cd frontend && npm run lint && npm test && npm run check:android
cd frontend && E2E_DATABASE_URL=... npm run test:e2e
```

## Get the Android app on your phone

Easiest, no computer needed: push to GitHub, open **Actions > CI > android**, download `wake-up-ram-debug-apk`, unzip, install. Set the repository variable `VITE_API_BASE_URL` first, or the app has no server to talk to.

**On Windows, every step with its PowerShell command: [docs/WINDOWS.md](docs/WINDOWS.md).**

Otherwise: `cd frontend && npm run voice:models && npm run android:sync && cd android && ./gradlew installDebug`.

## Documentation

- [AUDIT](docs/AUDIT.md): what 1.2.0 found, changed and couldn't verify
- [STATUS](docs/STATUS.md): every feature with evidence, and known limitations
- [ARCHITECTURE](docs/ARCHITECTURE.md) · [ENVIRONMENT](docs/ENVIRONMENT.md) · [DATABASE](docs/DATABASE.md)
- [ANDROID](docs/ANDROID.md): build, signing, widgets, permissions, phone checklist
- [VOICE](docs/VOICE.md): how "Hey Ram" works, measurements, limits, phone checklist
- [WINDOWS](docs/WINDOWS.md): build, install and deploy from PowerShell
- [DEPLOYMENT](docs/DEPLOYMENT.md): **read before deploying this version**
- [TESTING](docs/TESTING.md) · [SECURITY](docs/SECURITY.md) · [PLAY_STORE](docs/PLAY_STORE.md)
- [CHANGELOG](CHANGELOG.md) · [HISTORY](docs/HISTORY.md) (older development notes)
