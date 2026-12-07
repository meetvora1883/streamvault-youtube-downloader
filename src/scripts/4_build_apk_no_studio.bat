@echo off
setlocal EnableExtensions
title StreamVault - Android APK build
cd /d "%~dp0\..\builds\android_apk" || goto :err
echo ============================================================
echo  StreamVault - Android APK build (standalone app)
echo  First run downloads about 1 GB (Android SDK + Gradle). Be patient.
echo ============================================================

rem ---------------- Node.js ----------------
where npm >nul 2>&1
if errorlevel 1 goto :no_node

rem ---------------- JDK 17 ----------------
call :check_jdk17
if "%JDK_OK%"=="1" goto :jdk_ready
call :find_jdk17
if defined JAVA_HOME goto :jdk_ready
echo [1/5] JDK 17 not found. Installing Temurin 17 with winget...
where winget >nul 2>&1
if errorlevel 1 goto :no_winget
winget install --id EclipseAdoptium.Temurin.17.JDK -e --accept-source-agreements --accept-package-agreements
call :find_jdk17
if not defined JAVA_HOME goto :jdk_restart
:jdk_ready
set "PATH=%JAVA_HOME%\bin;%PATH%"
echo [1/5] JDK 17 OK: %JAVA_HOME%

rem ---------------- Android SDK ----------------
set "SDK=%LOCALAPPDATA%\Android\Sdk"
if defined ANDROID_HOME set "SDK=%ANDROID_HOME%"
set "SM=%SDK%\cmdline-tools\latest\bin\sdkmanager.bat"
if exist "%SM%" goto :have_cmdtools
echo [2/5] Downloading Android command-line tools...
if not exist "%SDK%" mkdir "%SDK%"
set "ZIP=%TEMP%\android-cmdline-tools.zip"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -Uri 'https://dl.google.com/android/repository/commandlinetools-win-11076708_latest.zip' -OutFile '%ZIP%'"
if errorlevel 1 goto :dl_fail
if exist "%SDK%\_tmp" rmdir /s /q "%SDK%\_tmp"
powershell -NoProfile -ExecutionPolicy Bypass -Command "Expand-Archive -Force -Path '%ZIP%' -DestinationPath '%SDK%\_tmp'"
if errorlevel 1 goto :dl_fail
if not exist "%SDK%\cmdline-tools" mkdir "%SDK%\cmdline-tools"
move "%SDK%\_tmp\cmdline-tools" "%SDK%\cmdline-tools\latest" >nul
rmdir /s /q "%SDK%\_tmp" 2>nul
del "%ZIP%" 2>nul
if not exist "%SM%" goto :dl_fail
:have_cmdtools
set "ANDROID_HOME=%SDK%"
set "ANDROID_SDK_ROOT=%SDK%"
if exist "%SDK%\platforms\android-34" if exist "%SDK%\build-tools\34.0.0" if exist "%SDK%\platform-tools" goto :sdk_ready
echo [3/5] Installing Android SDK packages (accepting licenses)...
> "%TEMP%\yes.txt" (for /l %%i in (1,1,60) do @echo y)
call "%SM%" --sdk_root="%SDK%" --licenses < "%TEMP%\yes.txt" >nul
call "%SM%" --sdk_root="%SDK%" "platform-tools" "platforms;android-34" "build-tools;34.0.0"
if errorlevel 1 goto :sdk_fail
:sdk_ready
echo [3/5] Android SDK OK: %SDK%

rem ---------------- Web assets + Capacitor + on-phone engine ----------------
echo [4/5] Preparing the app (adds the on-phone yt-dlp + FFmpeg engine)...
call npm install --no-audit --no-fund
if errorlevel 1 goto :err
call npx cap telemetry off >nul 2>&1
call node prepare-android.js web
if errorlevel 1 goto :err
if not exist android\gradlew.bat (
  call npx cap add android
  if errorlevel 1 goto :err
)
call node prepare-android.js native
if errorlevel 1 goto :err
call npx cap sync android
if errorlevel 1 goto :err
call node patch_android.js
if errorlevel 1 goto :err

rem Tell Gradle where the SDK is
set "SDKF=%SDK:\=/%"
>"android\local.properties" echo sdk.dir=%SDKF%

rem ---------------- Build ----------------
echo [5/5] Building the APK with Gradle (first time takes several minutes)...
cd android
call gradlew.bat clean assembleDebug
if errorlevel 1 goto :err
cd ..
set "APK=android\app\build\outputs\apk\debug\app-debug.apk"
if not exist "%APK%" goto :err
copy /y "%APK%" "StreamVault-debug.apk" >nul
echo.
echo ============================================================
echo  SUCCESS. Your APK is here:
echo  %CD%\StreamVault-debug.apk
echo ============================================================
explorer /select,"%CD%\StreamVault-debug.apk"
pause
exit /b 0

rem ======================= subroutines =======================
:check_jdk17
set "JDK_OK=0"
if not defined JAVA_HOME goto :eof
if not exist "%JAVA_HOME%\bin\java.exe" goto :eof
"%JAVA_HOME%\bin\java.exe" -version 2>&1 | findstr /r /c:"version.17\." >nul
if not errorlevel 1 set "JDK_OK=1"
goto :eof

:find_jdk17
set "JAVA_HOME="
for /d %%D in ("%ProgramFiles%\Eclipse Adoptium\jdk-17*") do if exist "%%~fD\bin\java.exe" set "JAVA_HOME=%%~fD"
if defined JAVA_HOME goto :eof
for /d %%D in ("%LOCALAPPDATA%\Programs\Eclipse Adoptium\jdk-17*") do if exist "%%~fD\bin\java.exe" set "JAVA_HOME=%%~fD"
if defined JAVA_HOME goto :eof
for /d %%D in ("%ProgramFiles%\Java\jdk-17*") do if exist "%%~fD\bin\java.exe" set "JAVA_HOME=%%~fD"
if defined JAVA_HOME goto :eof
for /d %%D in ("%ProgramFiles%\Microsoft\jdk-17*") do if exist "%%~fD\bin\java.exe" set "JAVA_HOME=%%~fD"
if defined JAVA_HOME goto :eof
for /d %%D in ("%ProgramFiles%\Zulu\zulu-17*") do if exist "%%~fD\bin\java.exe" set "JAVA_HOME=%%~fD"
goto :eof

rem ======================= error exits =======================
:no_node
echo [MISSING] Node.js. Install the LTS version from https://nodejs.org then run this script again.
pause & exit /b 1
:no_winget
echo [MISSING] JDK 17 and winget is not available to install it.
echo Install "Temurin 17 (LTS)" from https://adoptium.net/temurin/releases/?version=17 then run this script again.
pause & exit /b 1
:jdk_restart
echo JDK 17 was installed, but this window can't see it yet.
echo Close this window, open a NEW one, and run this script again.
pause & exit /b 1
:dl_fail
echo [FAILED] Could not download or unpack the Android command-line tools.
echo Check your internet connection / proxy, or download them manually from
echo https://developer.android.com/studio#command-line-tools-only
echo and unzip so that this file exists:  %SM%
pause & exit /b 1
:sdk_fail
echo [FAILED] Android SDK package install failed. Check your internet connection and run this script again.
pause & exit /b 1
:err
echo.
echo [FAILED] The build stopped. Read the messages above the line that says FAILED.
echo Alternatives: use Android Studio (see README) or the GitHub Actions workflow.
pause & exit /b 1
