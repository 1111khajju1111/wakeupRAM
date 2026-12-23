# Security review, 19 December 2026

| Area | Before | Now |
|---|---|---|
| Secrets | API keys in a committed example file | Removed. **Keys still need revoking.** CI doesn't scan history |
| CORS | Any website, with credentials | Only listed origins, no credentials |
| Sessions | Refresh tokens valid 30 days, reusable, not revocable | Single use, reuse detected, revocable at once |
| Passwords | bcrypt via an abandoned library | bcrypt directly; unknown emails take as long as wrong passwords |
| Rate limits | One shared bucket behind the proxy | Per address; stricter for sign-in (10/min) and email (5/hour) |
| Ownership | Task could reference another user's goal | Fixed; a test asserts every non-public route refuses anonymous calls, and another checks cross-account access |
| Errors | TTS provider text returned to clients | Generic message; detail in logs |
| Logs | Secrets redacted by name | Same, plus tokens and email credentials. No message, health or money content is logged |
| Dependencies | Six backend packages with known issues, several frontend | `pip-audit` and `npm audit` report none today; both run in CI |
| Deletion | Not possible | In app and by emailed link. Every owned table cascades, tested row by row |
| Web headers | Basic | CSP, HSTS, Permissions-Policy added |
| Android | Template defaults | No backup of tokens or recordings, no cleartext, widget actions not exported, deep links limited to a list of routes |

SQL injection: all queries go through SQLAlchemy with bound parameters.

## Changed in 1.2.0
- **Two levels of protection.** Voice is enough for tasks, messages (with a yes) and conversation. Money, health and phone numbers also need the phone's fingerprint, face or PIN, valid for 5 minutes and ended at once by an unknown voice. Typed commands don't ask, because the unlocked app already shows the same screens.
- **Sign-in tokens on Android are encrypted** with a key in the phone's keystore. If a phone's keystore is broken, the app falls back to its private storage rather than locking you out.
- **Retries can't save twice**: each save carries a key, and the server keeps one row per key and user.
- **An unclear "yes" isn't a yes.**

## Voice commands, added in 1.1.0
| Risk | What stops it |
|---|---|
| Someone else speaks | Messages, calls, contacts, tasks, habits, health, money, countdowns and conversation need a matching voice, or the phone's own unlock. After 5 refusals in 10 minutes even a match needs the unlock. The owner is never locked out |
| Someone else says "yes" | The yes to a message or call is checked the same way |
| A recording of the owner | A command Ram already heard is recognised when played back (66 of 72 in simulation). **A recording made elsewhere can pass.** Optional: say four random digits |
| A computer copy of the owner's voice | **Would probably pass the voice check.** The phone's unlock protects money, health and phone numbers. Messages are read back, and you tap Send in WhatsApp |
| "Hey Ram" without a voice profile | Personal commands then need the phone's unlock every time |
| A similar voice | Possible. Voice is one factor, never proof |
| The language model misbehaves | It can only choose from a fixed list with checked fields. Server and phone both check. It can't name a package, address, number or Android intent |
| Wrong person | Equal matches are always asked about. Name, last digits and message are read back before anything opens |
| Voice profile stolen | Encrypted with a key in the phone's keystore, separate per account, not in backups, never uploaded |
| Nickname copy on the server | Off unless you turn it on. Names only, never numbers; turning it off or deleting the account erases it |
| Secret recording | Audio is kept in memory only until the command is done. Android's microphone dot and our notification show whenever it listens |
| Running up the bill | Paid endpoints need sign-in and allow 40 requests a minute per address |
| History reveals something | It stores the kind of action and result only; the API refuses any other field |

## Retention
Deleting an account removes every row that belongs to it immediately. Audit log entries stay with user id, IP and metadata cleared. Aiven backups keep older copies until they expire. Recordings and the voice profile live only on the phone; both are deleted with the account when that is done in the app. Voice history expires after the number of days in the settings (30).

## Accepted for now
- On the web the sign-in token is in `localStorage`. Script injection could read it; the CSP is the guard.
- Rate limits are counted per process.
- Anyone who picks up an unlocked phone can read the widgets. Insight is off by default, and smoking or chat patterns need a second opt-in.
- Reports of AI replies are stored in `message_reports`. Nobody is notified: look at them with SQL.
- There is no penetration test behind this table.
