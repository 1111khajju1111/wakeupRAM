# Status, 19 December 2026

**Not a finished release yet.** The web app and backend are tested. The Android app has never been built with Gradle or run on a phone.

**What 1.2.0 found and changed: [AUDIT.md](AUDIT.md). Voice assistant: [VOICE.md](VOICE.md).**

Evidence: BE = backend tests, FE = frontend tests, E2E = end-to-end, KT = Kotlin unit tests, TC = native code type-checked against stand-ins ([details](TESTING.md)).

| Feature | Status | Evidence |
|---|---|---|
| Registration, sign-in, sign-out | IMPLEMENTED AND TESTED | BE `test_sessions`, E2E 1-2 |
| Refresh rotation, revocation | IMPLEMENTED AND TESTED | BE, including 8 simultaneous refreshes on PostgreSQL |
| Email verification, forgot/reset password | IMPLEMENTED AND TESTED | BE, E2E 1, 3. Sending through Resend or SMTP: NOT RUN |
| Change password, rate limits | IMPLEMENTED AND TESTED | BE |
| Account deletion, in app and public page | IMPLEMENTED AND TESTED | BE `test_account_deletion`, E2E 13 |
| Conversations, memory, personality, fallback | IMPLEMENTED AND TESTED | BE with mocked Groq, E2E 4. Real Groq: NOT RUN |
| Telugu and mixed replies | IMPLEMENTED BUT NOT TESTED | The instruction is tested, the model's Telugu isn't |
| Message reporting | IMPLEMENTED AND TESTED | BE, FE, E2E 5 |
| Memory screen | IMPLEMENTED AND TESTED | FE, E2E |
| Goals, tasks, habits | IMPLEMENTED AND TESTED | BE, E2E 6-7 |
| Health, smoking, finance, predictions: API | IMPLEMENTED AND TESTED | BE |
| Health, smoking, finance: screens | PARTIALLY IMPLEMENTED | E2E 8-9 cover adding. No edit or delete buttons, though the API has them |
| Countdowns and reminder records | IMPLEMENTED AND TESTED | BE, E2E 10-11 |
| Notification scheduler | IMPLEMENTED AND TESTED | BE on PostgreSQL: lock, 8 workers, restart |
| Web voice calls | IMPLEMENTED AND TESTED | FE, E2E 12 with simulated audio. Gemini voice: NOT RUN |
| WebSocket streaming | NOT IMPLEMENTED | Calls work turn by turn |
| Installable web app, offline start | IMPLEMENTED AND TESTED | E2E |
| First-run permission explanation | IMPLEMENTED AND TESTED | FE, E2E |
| Om icon | IMPLEMENTED BUT NOT TESTED | Web: E2E. Android: rendered and linked, not seen on a phone |
| Android project, Capacitor 8 | BLOCKED | Generated and synced; Gradle needs Google's servers. CI builds it |
| Native microphone and speech | IMPLEMENTED BUT NOT TESTED | TC; FE with the plugin mocked |
| Native `.m4a` recorder | IMPLEMENTED BUT NOT TESTED | TC |
| Native notifications | IMPLEMENTED BUT NOT TESTED | FE with the plugin mocked |
| Five widgets: server side | IMPLEMENTED AND TESTED | BE `test_widgets`, `test_widget_contract` |
| Five widgets: Android side | IMPLEMENTED BUT NOT TESTED | TC, KT, layouts rendered |
| Push notifications (FCM) | NOT IMPLEMENTED | Needs a Firebase project |
| CI and release workflows | IMPLEMENTED BUT NOT TESTED | Valid YAML, never executed |
| Signed AAB | BLOCKED | Needs your upload key and a working build |
| One-command Windows build | IMPLEMENTED BUT NOT TESTED | Ran with stand-in tools, not on Windows |
| Deployment of this version | BLOCKED | Needs your accounts |
| Play Store material | PARTIALLY IMPLEMENTED | Drafts and checklist ready; forms, screenshots and test track are yours |

## Known limitations
- Habit and pattern nudges reach the phone only when the app is opened.
- Recordings can be silent while Ram listens, and contain only the user's side.
- A repeating monthly countdown set on the 31st moves to the 28th after February and stays there.
- Only the next occurrence of a repeating countdown has reminders. The server adds the following ones once it has passed, and the phone picks them up when the app opens.
- Water added on a widget while offline is logged at the time it reaches the server.
- Legal texts are English only, and drafts.
- Accuracy of the Telugu texts written for this version needs a native reader.
