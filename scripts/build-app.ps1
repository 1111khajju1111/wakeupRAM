<#
.SYNOPSIS
  Checks this PC, then builds the Wake Up Ram Android app.
.EXAMPLE
  .\scripts\build-app.ps1 -Server https://your-server.onrender.com -Install
.PARAMETER Server
  Address of your backend. Needed once; it is remembered in frontend\.env.local.
.PARAMETER Install
  Also installs the app on the connected phone, over the old version, keeping its data.
.PARAMETER PhoneTests
  Also runs the tests that need a phone: widgets, speech models, encrypted storage.
.PARAMETER Release
  Also builds the signed bundle for Google Play. Needs frontend\android\keystore.properties.
#>
param([string]$Server, [switch]$Install, [switch]$PhoneTests, [switch]$Release)

$root = Split-Path $PSScriptRoot
$frontend = Join-Path $root 'frontend'
$android = Join-Path $frontend 'android'
$windows = $env:OS -eq 'Windows_NT'
$gradle = if ($windows) { '.\gradlew.bat' } else { './gradlew' }
$npm = if ($windows) { 'npm.cmd' } else { 'npm' }   # npm.ps1 may be blocked by policy
$log = Join-Path $root 'build-app.log'
Set-Content $log "Wake Up Ram build, $(Get-Date)"

function Stop-Build([string]$why, [string]$fix) {
    Write-Host "`nSTOPPED: $why" -ForegroundColor Red
    if ($fix) { Write-Host $fix }
    exit 1
}

# Runs one command, keeps all its output in build-app.log, and on failure
# shows only the lines that matter.
function Invoke-Step([string]$name, [string]$folder, [string]$command, [string[]]$arguments) {
    Write-Host ("{0,-46}" -f $name) -NoNewline
    $started = Get-Date
    Push-Location $folder
    $output = & $command @arguments 2>&1 | ForEach-Object { "$_" }
    $code = $LASTEXITCODE
    Pop-Location
    Add-Content $log "`n=== $name`n$($output -join "`n")"
    if ($code -ne 0) {
        Write-Host 'FAILED' -ForegroundColor Red
        $output | Select-String '^e: |error[: ]|FAILURE|went wrong|FAILED|INSTALL_|not found|Could not|ERR!' |
            Select-Object -First 15 | ForEach-Object { Write-Host "  $_" }
        Stop-Build "$name failed." "Everything it said is in $log. Send me that file's last 60 lines if the cause isn't clear."
    }
    Write-Host ("ok  {0:n0} s" -f ((Get-Date) - $started).TotalSeconds) -ForegroundColor Green
}

# ---- Is everything here? ----
foreach ($tool in 'java', 'node', 'npm') {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { Stop-Build "$tool isn't installed, or PowerShell hasn't been reopened since." 'See docs\WINDOWS.md, step 1.' }
}
$java = (& java -version 2>&1 | ForEach-Object { "$_" }) -join ' '
if ($java -notmatch 'version "21') { Stop-Build "Java 21 is needed. Found: $java" 'winget install --id EclipseAdoptium.Temurin.21.JDK -e' }
if ([int]((& node -v) -replace '^v(\d+).*', '$1') -lt 22) { Stop-Build "Node 22 or later is needed. Found: $(& node -v)" 'winget install --id OpenJS.NodeJS.LTS -e' }

$sdk = $env:ANDROID_HOME
if (-not $sdk -and $env:LOCALAPPDATA) { $sdk = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
if (-not $sdk -or -not (Test-Path $sdk)) { Stop-Build 'The Android SDK is missing.' 'Install Android Studio and open it once, then set ANDROID_HOME: docs\WINDOWS.md, step 1.' }
$env:ANDROID_HOME = $sdk
$adb = Join-Path (Join-Path $sdk 'platform-tools') $(if ($windows) { 'adb.exe' } else { 'adb' })

$settings = Join-Path $frontend '.env.local'
$kept = @(if (Test-Path $settings) { Get-Content $settings })
if ($Server) {
    if ($Server -notmatch '^https://[^/\s]+/?$') { Stop-Build "The server address must look like https://your-server.onrender.com. Got: $Server" }
    $kept = @($kept | Where-Object { $_ -notmatch '^VITE_API_BASE_URL=' }) + "VITE_API_BASE_URL=$($Server.TrimEnd('/'))"
    Set-Content $settings $kept -Encoding ascii
} elseif (-not ($kept -match '^VITE_API_BASE_URL=https://')) {
    Stop-Build 'Which server should the app use?' '.\scripts\build-app.ps1 -Server https://your-server.onrender.com'
}

if ($Install -or $PhoneTests) {
    if (-not (Test-Path $adb)) { Stop-Build 'adb is missing.' 'Android Studio > SDK Manager > SDK Tools > Android SDK Platform-Tools.' }
    $phones = @(& $adb devices | Select-Object -Skip 1 | Where-Object { $_ -match '\S' })
    if ($phones.Count -eq 0) { Stop-Build 'No phone is connected.' 'Connect the cable and turn on USB debugging: docs\WINDOWS.md, step 5.' }
    if ($phones -match 'unauthorized') { Stop-Build 'The phone is waiting for you.' 'Accept "Allow USB debugging?" on its screen, then run this again.' }
    if ($phones.Count -gt 1) { Stop-Build 'More than one phone or emulator is connected.' ($phones -join "`n") }
}
if ($Release -and -not (Test-Path (Join-Path $android 'keystore.properties')) -and -not $env:ANDROID_KEYSTORE_PATH) {
    Stop-Build 'There is no signing key, so Google Play would refuse the bundle.' 'Make one first: docs\ANDROID.md, Signing.'
}

# ---- Build ----
Invoke-Step 'Installing packages' $frontend $npm @('ci')
Invoke-Step 'Downloading speech models (74 MB, first time)' $frontend $npm @('run', 'voice:models')
Invoke-Step 'Testing the web part' $frontend $npm @('test')
Invoke-Step 'Building the web part into the app' $frontend $npm @('run', 'android:sync')
Invoke-Step 'Checking that both parts fit' $frontend $npm @('run', 'check:android')
Invoke-Step 'Testing the Android part' $android $gradle @('testDebugUnitTest', '--console=plain')
Invoke-Step 'Building the app' $android $gradle @('assembleDebug', '--console=plain')
$apk = Join-Path $android 'app/build/outputs/apk/debug/app-debug.apk'
if (-not (Test-Path $apk)) { Stop-Build "Gradle reported success, but there is no app at $apk" }

if ($PhoneTests) { Invoke-Step 'Testing on the phone' $android $gradle @(':app:connectedDebugAndroidTest', '--console=plain') }
if ($Install) { Invoke-Step 'Installing on the phone' $android $adb @('install', '-r', $apk) }
if ($Release) {
    Invoke-Step 'Building the bundle for Google Play' $android $gradle @('lintRelease', 'bundleRelease', '--console=plain')
    Write-Host "Bundle: $(Join-Path $android 'app/build/outputs/bundle/release/app-release.aab')"
}
Write-Host ("`nApp: {0}  ({1:n0} MB)" -f $apk, ((Get-Item $apk).Length / 1MB))
