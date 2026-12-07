@echo off
setlocal EnableExtensions
title StreamVault - Application Tester (No Android Studio)
cd /d "%~dp0\..\.."

echo ============================================================
echo  StreamVault - Application Tester (No Android Studio)
echo ============================================================

echo.
echo [1/3] Running Python backend tests...
if exist .venv\Scripts\pytest.exe (
    call .venv\Scripts\pytest.exe src\tests
) else (
    call pytest src\tests
)
if errorlevel 1 goto :fail

echo.
echo [2/3] Running Android native JVM unit tests (gradlew testDebugUnitTest)...
if not defined JAVA_HOME (
    for /d %%D in ("%ProgramFiles%\Eclipse Adoptium\jdk-17*") do if exist "%%~fD\bin\java.exe" set "JAVA_HOME=%%~fD"
)
if not defined ANDROID_HOME set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
cd /d "%~dp0\..\builds\android_apk"
call node patch_android.js
if errorlevel 1 goto :fail
cd android
call gradlew.bat testDebugUnitTest
if errorlevel 1 goto :fail
cd ..

echo.
echo [3/3] Inspecting StreamVault-debug.apk with aapt2...
set "APK=StreamVault-debug.apk"
if not exist "%APK%" (
    echo [MISSING] %APK% not found. Run 4_build_apk_no_studio.bat first.
    goto :fail
)
set "AAPT2=%ANDROID_HOME%\build-tools\34.0.0\aapt2.exe"
if not exist "%AAPT2%" (
    echo [WARN] aapt2.exe not found at %AAPT2% - skipping manifest dump.
) else (
    "%AAPT2%" dump badging "%APK%" | findstr /i "package: application-label: sdkVersion: targetSdkVersion: uses-permission: native-code:"
)

echo.
echo ============================================================
echo  ALL APPLICATION TESTS PASSED!
echo  APK ready: %CD%\%APK%
echo ============================================================
pause
exit /b 0

:fail
echo.
echo [FAILED] One or more tests failed. See output above.
pause
exit /b 1
