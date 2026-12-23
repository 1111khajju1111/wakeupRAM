# Google Play checklist

Policy points checked against Google's pages on 18 December 2026. They change; check again before submitting. Approval is Google's decision.

## Requirements that shape this app
- New apps must [target Android 16, API 36](https://support.google.com/googleplay/android-developer/answer/11926878). The project does.
- Apps with accounts need [deletion inside the app and at a web address](https://support.google.com/googleplay/android-developer/answer/13327111). Both exist.
- A personal developer account created after 13 November 2023 must [run a closed test with at least 12 testers opted in for 14 days in a row](https://support.google.com/googleplay/android-developer/answer/14151465) before production.

## Ready in the repository
- [x] Application id `com.wakeupram.app` (permanent after the first upload), version 1.2.0
- [x] Icon 512 px and feature graphic in `frontend/brand/play-store/`
- [x] Privacy Policy `/privacy`, Terms `/terms`, deletion page `/delete-account`
- [x] Reporting of AI replies from the conversation
- [x] Workflow that builds the signed bundle

## You need to do
- [ ] Read the Privacy Policy and Terms, correct them, ideally have them checked. They are drafts
- [ ] Set `VITE_CONTACT_EMAIL`, and email delivery, or the public deletion page can't work
- [ ] Create the upload key and keep a copy somewhere safe ([ANDROID.md](ANDROID.md))
- [ ] Pass the phone checklist in [ANDROID.md](ANDROID.md)
- [ ] Take phone screenshots for the listing
- [ ] Complete Data safety, content rating, health apps and target audience forms
- [ ] Give reviewers a test account
- [ ] Check how to describe the smoking, health and money features. Claim no medical or financial benefit

## Data safety form: what the code does
| Data | Collected | Shared with processors | Purpose |
|---|---|---|---|
| Email, name | Yes | Email provider | Account |
| Health and fitness | Yes | Groq, if it's in a message or memory | App features |
| Financial info (typed in by the user) | Yes | Same | App features |
| Messages to Ram | Yes | Groq; Gemini gets the reply text | App features |
| Voice | Only with online recognition on: each command, not stored | Groq | App features |
| Voice profile (biometric-like) | No, encrypted on the phone | | |
| What you call people and apps | Only if the copy is turned on: names, never numbers | No | App features |
| Contacts | No, read on the phone only | | |
| Call recordings | No, never leave the phone | | |
| IP address | Yes, security log | Hosting | Security |

Encrypted in transit: yes. Users can request deletion: yes. No ads, no analytics SDK.

## Permissions to explain
| Permission | Why |
|---|---|
| `RECORD_AUDIO` | Voice calls and commands; "Hey Ram" if turned on; optional recording |
| `FOREGROUND_SERVICE_MICROPHONE` | "Hey Ram". **Play asks for a declaration and a video** of turning it on, the notification and Stop |
| `SYSTEM_ALERT_WINDOW` | Lets Ram open on "Hey Ram" over another app. Off until the user allows it in Settings |
| `READ_CONTACTS` | Finding the person named in a command, on the phone |
| `CALL_PHONE` | Optional: call directly after a yes. Without it the dialler opens |
| `SET_ALARM` | Alarms and timers by voice |
| `POST_NOTIFICATIONS` | Reminders |
| `RECEIVE_BOOT_COMPLETED`, `WAKE_LOCK` | Restore and deliver reminders, refresh widgets |
| `SCHEDULE_EXACT_ALARM` | Added by the notifications plugin. Android 14+ denies it by default and reminders then arrive approximately |
| `INTERNET`, `ACCESS_NETWORK_STATE` | API, offline detection |

## Release notes, first version
> Wake Up Ram 1.0: plan your day, keep habits, track health, money and triggers, count down to what matters, and talk it through with Ram in English or Telugu. Five home-screen widgets included.
