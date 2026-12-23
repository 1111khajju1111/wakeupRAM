# Windows, step by step (PowerShell)

## 1. Install the tools, once
```powershell
winget install --id Git.Git -e
winget install --id OpenJS.NodeJS.LTS -e
winget install --id Python.Python.3.12 -e
winget install --id EclipseAdoptium.Temurin.21.JDK -e
winget install --id Google.AndroidStudio -e
```
Open Android Studio once and let its wizard install the Android SDK. In **More Actions > SDK Manager** tick **Android 16 (API 36)**. Close and reopen PowerShell, then:
```powershell
$sdk = "$env:LOCALAPPDATA\Android\Sdk"
[Environment]::SetEnvironmentVariable("ANDROID_HOME", $sdk, "User")
[Environment]::SetEnvironmentVariable("Path", [Environment]::GetEnvironmentVariable("Path","User") + ";$sdk\platform-tools", "User")
```
Reopen PowerShell again. `java -version` must say 21 and `node -v` 22 or later.

## 2. Unpack and check
```powershell
Expand-Archive "$HOME\Downloads\wakeupRAM-1.2.0.zip" "$HOME\dev"
cd "$HOME\dev\wakeupRAM"
```
To put this over your existing repository, copy everything except `.git` into it, look at the changes in VS Code, then commit.

## 3. Server
**Back up the database first** (Aiven console > Backups). Run this against a local or test database before production:
```powershell
cd backend
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1          # blocked? Set-ExecutionPolicy -Scope Process Bypass
pip install -r requirements-dev.txt
Copy-Item .env.example .env           # then fill in DATABASE_URL, JWT_SECRET_KEY, GROQ_API_KEY, GOOGLE_API_KEY
alembic upgrade head                  # only adds tables and columns
pytest
uvicorn app.main:app --reload
```
On Render add the new variables you use from [ENVIRONMENT.md](ENVIRONMENT.md), then deploy as in [DEPLOYMENT.md](DEPLOYMENT.md). **Deploy the server before installing the new app.**

## 4. Connect the phone, the Nothing Phone (2a) Plus
**Settings > About phone**, tap the build number 7 times. Then **System > Developer options > USB debugging**. Connect the cable and accept the question on the phone.

## 5. Build and install
In the `wakeupRAM` folder, with your real server address:
```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\build-app.ps1 -Server https://YOUR-SERVER.onrender.com -Install
```
It checks the tools, downloads the speech models, runs the tests, builds the app and installs it over the old one, keeping your data. The first time takes a while: Gradle downloads its parts. Later just `.\scripts\build-app.ps1 -Install`.

This is the first real Gradle build of the project, so it may stop. Then it shows the lines that matter. Send me those, or:
```powershell
Get-Content build-app.log -Tail 60
```
The server's `CORS_ALLOWED_ORIGINS` must contain `https://localhost`.

Tests on the phone itself (widgets, speech models, encrypted storage):
```powershell
.\scripts\build-app.ps1 -PhoneTests -Install
```

**"INSTALL_FAILED_UPDATE_INCOMPATIBLE"** means the installed app was built on another computer. `adb uninstall com.wakeupram.app`, then install again; you enrol your voice again.

For Google Play: make the key as in [ANDROID.md](ANDROID.md#signing), then `.\scripts\build-app.ps1 -Release`.

Now follow the [phone checklist](VOICE.md#phone-checklist). If something goes wrong, this shows why:
```powershell
adb logcat -c
adb logcat *:E | Select-String "wakeupram|AndroidRuntime|sherpa"
```

## 6. Without Android Studio
Push to GitHub. **Settings > Secrets and variables > Actions > Variables**: add `VITE_API_BASE_URL`. Then **Actions > CI > android > wake-up-ram-debug-apk**. Download it on the phone, unzip, install.
