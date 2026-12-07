@echo off
setlocal
cd /d "%~dp0\..\builds\android_apk"
set ADB=adb
if not defined ANDROID_HOME set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
where adb >nul 2>&1 || ( if exist "%ANDROID_HOME%\platform-tools\adb.exe" ( set ADB="%ANDROID_HOME%\platform-tools\adb.exe" ) else ( echo [MISSING] adb. Install Android platform-tools and add it to PATH. & pause & exit /b 1 ) )
%ADB% devices
for /f "skip=1 tokens=1,2" %%a in ('%ADB% devices') do if "%%b"=="device" set FOUND=1
if not defined FOUND ( echo [NO DEVICE] Enable USB debugging, connect the phone, accept the prompt, and run again. & pause & exit /b 1 )
set APK=StreamVault-debug.apk
if not exist %APK% ( echo [MISSING] %APK% - run 4_build_apk_no_studio.bat first. & pause & exit /b 1 )
%ADB% install -r %APK% && ( echo [OK] Installed. Open "StreamVault" on the phone. It runs by itself; no server is needed. ) || echo [FAILED] Install failed. See message above.
pause
