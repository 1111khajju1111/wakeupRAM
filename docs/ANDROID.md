# Android

Voice commands have their own page: [VOICE.md](VOICE.md). Step by step on Windows: [WINDOWS.md](WINDOWS.md).

Capacitor 8.7, minimum Android 7 (API 24), target and compile API 36, Gradle 8.14.3, Android Gradle Plugin 8.13, Kotlin 2.2.20, Java 21. Why 8 and not 9: you asked for 8, it meets Google Play's API 36 rule, and 9 needs Node 24.

## Build
```bash
cd frontend
npm ci
npm run voice:models          # once: speech library and models, 74 MB, checksummed
npm run android:sync          # needs VITE_API_BASE_URL, https
cd android
./gradlew assembleDebug       # app/build/outputs/apk/debug/app-debug.apk
./gradlew installDebug        # onto a connected phone
./gradlew bundleRelease       # app/build/outputs/bundle/release/app-release.aab
```
Needs JDK 21 and the Android SDK (Android Studio installs both). Run `npm run android:sync` after every web change.

The APK talks to `VITE_API_BASE_URL`, and that server's `CORS_ALLOWED_ORIGINS` must contain `https://localhost`.

## Signing
```bash
keytool -genkeypair -v -keystore upload.jks -alias upload -keyalg RSA -keysize 4096 -validity 10000
```
Keep `upload.jks` and its password outside the repository. Then either create `frontend/android/keystore.properties` (ignored by Git):
```
storeFile=/full/path/upload.jks
storePassword=...
keyAlias=upload
keyPassword=...
```
or add the GitHub secrets in [ENVIRONMENT.md](ENVIRONMENT.md) (`base64 -w0 upload.jks`) and run **Actions > Android release**. Without a key, release builds are unsigned.

## The five widgets
![All five widgets, light in English and dark in Telugu, and four other states](widgets-rendered.png)

*Drawn from the real layout files by `brand/build-widget-previews.mjs`. These are not phone screenshots: replace them with real ones after testing.*

| Widget | Shows | Tap |
|---|---|---|
| Daily Mission | Date, mission, tasks done, progress, streak | Today |
| Countdown | Title, days left (a live clock on the last day), date, priority | That countdown |
| Habit Tracker | Today's habits, percent, streaks | Tick completes it; elsewhere opens Habits |
| Health & Discipline | Water, workout, sleep, goals met | +250 ml logs water; elsewhere opens Health |
| Ram's Insight | One observation a day, whether it's counted or guessed, a suggestion | Insights |

**Add one:** in the app, Settings > Add a widget; or long-press the home screen > Widgets > Wake Up Ram. Long-press a Countdown widget to follow a particular countdown. Goals and what may be shown are under Settings.

**Refresh:** about 2 seconds after a change in the app; every 30 minutes; at midnight; when a countdown ends; from the widget's refresh button. One request covers all widgets. No AI is called. Without widgets on the home screen nothing runs.

**Other states:** loading, empty, signed out, session ended, offline (keeps the last data and says since when), server error, new day (yesterday's tasks are never shown as today's).

**Taps** show at once, are queued, survive being offline, and count once however often they're sent.

**Sign-out, deletion or another account** removes the token, then erases the cache, then redraws.

**Storage:** `CapacitorStorage` was confirmed in the source of `@capacitor/preferences` 8.0.1 (`PreferencesConfiguration.java`), and CI fails if that changes.

## Limits set by Android
- Background work is approximate. Doze, battery saver and some manufacturers (Xiaomi, Oppo, Vivo, Realme, Samsung) delay refreshes and reminders. Setting the app's battery use to Unrestricted helps.
- Countdown reminders fire with the app closed and return after a reboot. **Habit and pattern nudges reach the phone only when the app is opened,** because there is no push messaging (it needs a Firebase project).
- Reminders can be some minutes late unless the user allows "Alarms & reminders".
- **Recording during a voice call:** Android may give the microphone to only one listener, so the recording can be silent while Ram listens. The app says this before recording. Only the user's side is recorded. A file that can't be played is never reported as saved, but a silent one still plays.
- Speech recognition uses the phone's service, normally Google's. Telugu quality depends on it; mid-sentence switching needs Android 14.
- A phone call interrupts Ram automatically on Android 12 and later.

## Phone checklist
Nothing here has been run yet. Test on a real phone, ideally with the app's language set to each option.

**Install and icon**
- [ ] Installs and opens. Om icon looks right, also round and themed. Splash shows it
- [ ] Content isn't under the status or navigation bar

**Sign-in**
- [ ] Register, sign out, sign in, forgot password, close and reopen: still signed in
- [ ] Airplane mode, reopen: "Can't reach the server", not signed out

**Voice**
- [ ] Start Call explains first, then Android asks. Allow: English, Telugu, Mixed
- [ ] Deny twice: Settings and typing are offered. Turn it off in Android Settings: same
- [ ] Mute, speaker off, End Call. The green microphone dot goes away each time
- [ ] Phone call during a call; home button during a call
- [ ] Record a call, play it in Settings, delete it. **Is it silent while Ram listens?**

**Reminders**
- [ ] Turn on, create a countdown 65 minutes ahead, close the app: arrives about 5 minutes later. Tap opens it
- [ ] Edit, delete: old reminders don't arrive. Reboot: the remaining one does

**Widgets**
- [ ] All five in the picker, with preview. Add all, resize each, switch dark mode
- [ ] Finish a task, log water in the app: widgets follow
- [ ] Tick a habit and add water on the widget, also in airplane mode, then reconnect: logged once
- [ ] Each opens the right screen
- [ ] Sign out: all five say so. Another account: only its data. Reboot, reinstall
- [ ] Next morning: the new day is shown
- [ ] After a day: battery use in Android Settings
