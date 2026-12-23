# Testing report, 19 December 2026

| Suite | Result for 1.2.0 |
|---|---|
| Backend, SQLite | 258 passed, 10 skipped (need PostgreSQL) |
| Backend, PostgreSQL 16 | 268 passed |
| Frontend unit and screen tests | 238 passed |
| End to end: built app, real API, PostgreSQL, Chrome | 15 passed |
| Kotlin unit tests on the JVM | 34 passed |
| Wake word and voice check, real models, synthetic voices, on a computer | Passed; numbers in [VOICE.md](VOICE.md#measurements) |
| `build-app.ps1` | Every path ran in PowerShell 7.4 on Linux with stand-in tools. Not on Windows |
| Lint, type check, Android contract check | clean |
| `pip-audit`, `npm audit` | nothing known |
| **Gradle build (APK, AAB), Android lint** | **NOT RUN**: Google's servers weren't reachable. CI or [your PC](WINDOWS.md) runs it |
| **Device tests (`WidgetsOnDeviceTest`, `VoiceOnDeviceTest`)** | **NOT RUN**: no emulator. CI runs them |
| **Anything on a physical phone, any human voice** | **NOT RUN**: checklists in [VOICE.md](VOICE.md#phone-checklist) and [ANDROID.md](ANDROID.md) |
| **Real Groq, Gemini, Sarvam, ElevenLabs, Open-Meteo, Resend, Render, Vercel, Aiven** | **NOT RUN**: no credentials used |
| **GitHub Actions workflows** | **NOT RUN**: valid YAML, never executed |

Before 1.0.0: 125 backend tests and 7 frontend tests passed; lint had 14 errors.

## How far the Android code was checked without Google's tools
Resources and manifest were linked with `aapt2`, and Kotlin 2.2.20 type-checked all native code, but against Android 6 (API 23) plus hand-written stand-ins for newer Android, AndroidX and Capacitor APIs. That catches typos, missing resources and wrong types. It does **not** prove that the Gradle build works, and it can't show runtime behaviour.

## What "end to end" simulates
The AI provider (its labelled placeholder), speech recognition, the microphone and the speaker. Emails go to a log file. Everything else is real, including reminders, deletion and offline start.

## Commands
```bash
cd backend
pytest
TEST_DATABASE_URL=postgresql+psycopg2://USER:PASS@localhost/throwaway pytest   # wipes that database

cd frontend
npm test
E2E_DATABASE_URL=postgresql+psycopg2://USER:PASS@localhost/throwaway2 npm run test:e2e

cd frontend && npm run voice:models && npm run android:sync && cd android
./gradlew testDebugUnitTest lintDebug
./gradlew :app:connectedDebugAndroidTest   # phone or emulator attached; only the app has such tests
```
