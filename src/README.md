# StreamVault 3.1.0

See the root [README.md](../README.md) for the full visual overview, architecture diagrams, and API reference.

## Quick Start (Windows)
1. `src\scripts\1_setup_windows.bat` — checks Python 3.10+, creates `.venv`, installs packages, FFmpeg and Deno.
2. `src\scripts\2_run_web.bat` — starts FastAPI and opens `http://localhost:8000`.
3. `src\scripts\3_build_windows_exe.bat` — bundles backend with PyInstaller and builds the Electron `.exe` installer.
4. `src\scripts\4_build_apk_no_studio.bat` — zero-Android-Studio APK build (`patch_android.js` + `gradlew clean assembleDebug`). Output: `src\builds\android_apk\StreamVault-debug.apk`.
5. `src\scripts\5_test_apk_adb.bat` — installs `StreamVault-debug.apk` to a connected phone via ADB.
6. `src\scripts\6_diagnose.bat` — verifies `yt-dlp`, `FFmpeg`, `Deno`, and runs a test download.
7. `src\scripts\7_test_apk_suite.bat` — runs `pytest`, `gradlew testDebugUnitTest`, and `aapt2` APK inspection.
