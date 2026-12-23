# Architecture

```
Browser / Android WebView (React)
   |  HTTPS + bearer token
   v
FastAPI on Render -- SQLAlchemy --> PostgreSQL on Aiven
   |-- Groq (replies)   |-- Gemini (voice)   |-- Resend or SMTP (email)
   '-- scheduler thread (notifications)

Android home-screen widgets (Kotlin) -- limited token --> /api/v1/widgets/*
```

## Backend
`endpoints/` handle HTTP, `services/` hold the rules, `models/` the tables. Every query is scoped by `user_id`.

- **Time.** Stored in UTC. A calendar day always comes from `core/timeutils.py`, using the profile's timezone, which the app reports after sign-in.
- **Sessions.** `auth_sessions` has one row per signed-in device. Access tokens (30 min) name their session, and every request checks it is still live. Refresh tokens work once. A replaced token used again within 30 seconds gets the same answer (lost response, two tabs); later, the session is revoked as stolen.
- **RAM Core.** `ai/ram_core.py`: save the user's message, load memories labelled KNOWN or INFERRED, ask the provider, save the reply, store proposed memories as inferred. If Groq fails, the reply is marked as a fallback and left out of later context.

## Notifications
`notification_service.py` alone decides what exists and when it fires.

1. Saving a countdown writes its future reminders as `pending` rows. Editing, pausing or deleting cancels the ones that haven't fired.
2. Habit nudges and smoking patterns are generated when they become true, by the scheduler (every 5 minutes) or when the app opens.
3. The app copies pending rows into Android's alarm scheduler, so countdown reminders fire offline with the app closed.

The scheduler keeps no state. Each tick takes `pg_try_advisory_xact_lock`, so one worker runs it; a unique `dedupe_key` per event prevents repeats; downtime is caught up on the next tick; rows nobody saw within 24 hours expire.

## Voice calls
Whole turns over HTTPS. **Nothing streams and there is no WebSocket.**

microphone → on-device recognition (Android `SpeechRecognizer`, or Web Speech in browsers) → `POST /conversations/{id}/messages` → RAM Core → `POST /voice/tts` (Gemini; falls back to the device's voice) → speaker → listen again.

## Widgets
One request, `GET /api/v1/widgets/summary`, feeds all five. They use their own token because refresh tokens are single-use: a second reader racing the app would look like theft. The widget token opens only `/widgets/summary`, "complete habit" and "add water", and dies with the session.

| File in `android/.../widget/` | Job |
|---|---|
| `WidgetSession` | Reads the token the web layer stored |
| `WidgetApiClient`, `WidgetModels` | The request, and its data |
| `WidgetCache` | Last good answer and queued taps, per account |
| `WidgetRenderer` | Cache to screen, all states |
| `WidgetScheduler`, `WidgetWorkers` | WorkManager jobs |
| `WidgetKind` | The five providers |
| `CountdownWidgetConfigureActivity`, `CountdownWidgetPrefs` | Choosing a countdown |

The staged `CountdownApiClient` and `CountdownWidgetUpdateWorker` became the shared `WidgetApiClient` and `WidgetUpdateWorker`.

## Contracts checked by machine
- `tests/test_widget_contract.py` compares the live API with the JSON the Kotlin tests parse.
- `npm run check:android` compares storage names, plugin methods, routes and translations across TypeScript and Kotlin.

## Voice command
"Hey Ram" (on the phone) → same recording goes to the voice check → words (phone's recogniser, or Groq Whisper if chosen) → rules on the phone, else `POST /voice/interpret` → schema check on server and phone → who may do this, what's missing, confirmation → action (`PhoneActionsPlugin`, or the existing APIs) → what really happened → spoken reply and one history line.

| Piece | Where |
|---|---|
| Wake word, recording, voice check | `android/.../voice/`, `HeyRamPlugin.kt` |
| Phone actions, a fixed list | `PhoneActionsPlugin.kt` |
| Understanding on the phone | `src/assistant/parser.ts`, `matching.ts` |
| Rules: trust, questions, confirmation, truthfulness | `src/assistant/engine.ts`, reaches everything through `Ports`, so tests need no phone |
| Screens | `AssistantScreen.tsx`, `VoiceSettingsScreen.tsx`, `VoiceEnrolment.tsx` |
| Server | `app/ai/intents.py`, `tts_service.py`, `stt_service.py`, `weather_service.py`, `voice_service.py` |

Contacts and the voice profile deliberately have no API: they stay on the phone. Nicknames do too, unless the user turns on a copy.

**Who may do what:** `protectionOf` in `intents.ts` gives each action none, voice, or voice and phone unlock. **Saving once:** the app sends `Idempotency-Key`; `app/core/idempotency.py` turns it into the row's id, so a repeat finds the first row. **Learning:** `insight_service.py` picks one insight a day, records whether it was followed or rated, and drops kinds that don't help.
