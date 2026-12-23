# Changelog

## 1.2.0 - 2026-12-19

### Added
- **Phone unlock as well as your voice** for money, health and phone numbers, once in five minutes.
- **Recordings of you are noticed** when Ram has heard the original.
- **"I heard … Is that right?"** when the words weren't clear.
- Spoken reminders, your favourite playlist, your own names for apps, "Tell Mummy I'll be home by 7".
- Home: days to your countdown, Ram's insight with "Helpful / Not helpful", voice and Hey Ram status.
- Ram learns which insights help. Memories are chosen by subject.
- Speed measured on your own phone, in Voice settings.
- `scripts/build-app.ps1` builds and installs the app; `python -m scripts.voice_check` lets you hear every voice.
- Migration 0014 (two tables, two columns).

### Changed
- Ram starts speaking after the first sentence is ready, not the whole reply.
- Sign-in tokens on Android are encrypted. You stay signed in.
- A save that's retried over a bad connection is stored once.

### Fixed
- The 1.1.0 ZIP contained only the frontend. That was a packaging mistake; the backend was always part of the project.
- One sentence could wake Ram twice.
- Home showed "01" instead of the days left.

### Removed
- An unused AI provider and `ANTHROPIC_API_KEY`.

## 1.1.0 - 2026-12-18

### Added
- **"Hey Ram"** on Android: hands-free listening you turn on, with a permanent notification and Stop button, plus tap to talk.
- **Voice profile** on the phone. Private commands need your voice or the phone's unlock.
- **Commands** in English, Telugu and mixed: apps, music, WhatsApp messages, calls, alarms, timers, volume, weather, directions, camera, settings pages, and your tasks, habits, health, money and countdowns.
- **A deeper original voice for Ram**, with Gemini, Sarvam, ElevenLabs or Groq, fallbacks, speed and volume.
- Assistant screen, voice settings, a history of actions without your words, correcting a memory.
- Migration 0013 (two new tables).

### Changed
- The Ram button opens the assistant. Long calls are one tap further.
- Ram no longer keeps private facts from a conversation unless you told him to remember them.
- Building the Android app needs `npm run voice:models` once.

## 1.0.0 - 2026-12-18

### Act on these first
- `backend/.env.example` contained live-looking Groq and Google API keys and the Aiven host name. They are removed, but **Git history still has them: revoke both keys.**
- CORS is no longer `*`. Set `CORS_ALLOWED_ORIGINS` before deploying or the web and Android apps stop working.
- Everyone signs in again once: tokens from earlier versions carry no session.

### Fixed
- **Wrong day in India.** "Today" was the server's UTC day, so anything logged from midnight to 05:30 IST counted for the day before. Tasks, habits, health, money, predictions, quiet hours, evening nudges and smoking time-of-day patterns now use the user's timezone.
- **Signed out by bad signal.** Losing the connection while a token refreshed, or opening the app offline, signed the user out.
- **Voice calls couldn't listen on Android.** Android's WebView has no speech recognition. Calls now use Android's recognizer.
- **Same notification every time the list opened,** and no tray icon existed for it.
- **Streaks showed 0 every morning** until the habit was logged.
- A task could be attached to another user's goal by id.
- Two quick taps could log a habit twice; the database now forbids it.
- The saved theme never applied after sign-in. The profile button signed out without asking.
- The rate limit counted every user behind Render's proxy as one.
- Malformed memory suggestions from the AI could turn a good reply into an error.
- A null in a required field returned a 500. Failed saves were silent.
- Lint: 14 errors, now none.

### Added
- Sessions with refresh-token rotation, reuse detection, sign out, sign out everywhere.
- Email verification, forgot/reset password, change password.
- Account deletion in the app (with password) and on a public page (by emailed link).
- Memory screen, message reporting, conversation history, settings, first-run permission explanation, countdown editing, deleting tasks and habits.
- Background notification scheduler with a PostgreSQL lock. Countdown reminders created, moved and cancelled with the countdown.
- Android project on Capacitor 8 (API 36) with five home-screen widgets, native speech, `.m4a` call recording, deep links.
- Om app icon for Android (adaptive and themed), web, splash and store listing.
- Installable web app that opens offline. Privacy Policy and Terms drafts.
- CI: SQLite and PostgreSQL tests, end-to-end, Android build, emulator tests, signed release workflow.

### Changed
- Capacitor 6 to 8; React Router 7; Vite 7; FastAPI and dependencies with known vulnerabilities updated; `python-jose` and `passlib` replaced by `PyJWT` and `bcrypt` (existing passwords keep working).
- `frontend/android/` is committed. The two `android-native-*-staging` folders and `generate-android.sh` are gone: their code was corrected and moved into it.
- A countdown reminder that quiet hours would push past the event now fires just before quiet hours begin. One existing test was rewritten for this.
- Production builds stop if `VITE_API_BASE_URL` is missing. Source maps are no longer published.
