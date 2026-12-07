<div align="center">

<img src="src/assets/logos/logo.svg" alt="StreamVault Logo" width="110" height="110" />

# StreamVault

**Fast, private, cross-platform media archiver for Web, Windows Desktop (`.exe`), and Standalone Android (`.apk`).**

[![Version](https://img.shields.io/badge/version-3.0.0-3DD9EB?style=for-the-badge&logo=semanticrelease&logoColor=04121A)](https://github.com/meetvora1883/streamvault-youtube-downloader)
[![Android](https://img.shields.io/badge/Android-10--16%20(APK)-3DDC97?style=for-the-badge&logo=android&logoColor=04121A)](#standalone-android-apk)
[![Windows](https://img.shields.io/badge/Windows-Electron%20.exe-8B7CFF?style=for-the-badge&logo=windows&logoColor=white)](#windows-desktop-app)
[![FastAPI](https://img.shields.io/badge/Backend-FastAPI%20%2B%20yt--dlp-009688?style=for-the-badge&logo=fastapi&logoColor=white)](#quick-start)
[![Tests](https://img.shields.io/badge/Tests-23%20Passed-10B981?style=for-the-badge&logo=pytest&logoColor=white)](#testing--verification)

[Features](#-flagship-features) • [Architecture](#-architecture) • [Quick Start](#-quick-start) • [Android APK](#-standalone-android-apk) • [Windows .exe](#-windows-desktop-app) • [Testing](#-testing--verification)

</div>

---

> [!TIP]
> **Zero-Server Android Mode:** The StreamVault `.apk` runs **100% on-device** using bundled `yt-dlp`, `FFmpeg`, `QuickJS`, and `Aria2c`—no PC, IP address, or external server required.

---

## ✨ Platform Modes

| Mode | Where Processing Runs | Key Highlights | Output / Entry |
| :--- | :--- | :--- | :--- |
| 🌐 **Web App** | FastAPI + Python (`uvicorn`) | Multi-session isolation, WebSocket live progress, Theme Studio | `http://localhost:8000` |
| 🖥️ **Windows `.exe`** | Private local engine (`127.0.0.1`) | Windows 10/11 Toast XML notifications, Taskbar progress bar, System Tray | `src/builds/windows_exe/` |
| 📱 **Android `.apk`** | 100% On-Device (`youtubedl-android 0.18.1`) | Foreground Service notifications, Quick Settings Tile, YouTube Share Intent | `StreamVault-debug.apk` |

---

## 🚀 Flagship Features

### 🎯 Exact 1-to-1 File Sizes & Ultra-Fast Fetch
- **Per-Codec Size Matrix:** Displays exact `Content-Length` byte sizes for **AV1 (`av01`)**, **VP9 (`vp09`)**, and **H.264 (`avc1`)** across every resolution (`8K`, `4K`, `2K`, `1080p`, `720p`, `480p`, `360p`, `240p`, `144p`).
- **Exact `format_id` Matching:** Switching codecs (`Any`, `H.264`, `VP9`, `AV1`) or containers (`MP4`, `MKV`, `WebM`) updates the exact size live and downloads that exact stream.
- **Combined Video + Audio Progress:** Progress bars track combined stream bytes so `downloaded / total` matches the preview size 1-to-1.
- **Fast Info Extraction:** Skips slow HLS `.m3u8` manifests and translated subtitles during fetch, backed by a 5-minute in-memory TTL cache.

### 📱 Android Exclusive Capabilities
- **Per-Download Native Notifications (`DownloadForegroundService`):**
  - Separate **collapsed** and **expanded** `RemoteViews` layouts with Material vector action buttons (`Pause`, `Resume`, `Cancel`, `Retry`, `Open`, `Share`).
  - **`ThumbnailProcessor`:** Smart center-cropped rounded thumbnails, blurred background, quality badge pill, progress overlay, and emerald completion checkmark—with automatic `cacheDir` cleanup.
- **Smart Notification Intelligence:** Rolling-average Smart ETA, live + average speed, `StatFs` storage pre-check (+10% buffer), duplicate detection, `ConnectivityManager` auto-resume on network restore, and `START_STICKY` recovery.
- **Android Integration:**
  - **Quick Settings Tile** (`TileService`) to pause/resume downloads from the shade.
  - **Lock Screen Privacy Mode** (`VISIBILITY_PRIVATE` with redacted `publicVersion`).
  - **YouTube Share Intent** (`ACTION_SEND`) & **Smart Clipboard Pill** (*"YouTube link detected — Tap to Fetch"*).
  - **In-App YouTube Sign-In** (`YouTubeLoginActivity` WebView) + automatic `yt-dlp` nightly update guard (`ReentrantReadWriteLock`).
  - **Direct Public Save:** Automatically copies completed media to `Downloads/StreamVault` and runs `MediaScannerConnection` so files appear in Gallery & Music apps immediately.

### 🖥️ Windows Desktop `.exe` Capabilities
- **Windows 10/11 Toast XML (`notifier.js`):** Native Action Center notifications with cached video thumbnails, silent start toasts, completion toasts (`Open Media` / `Show in Folder`), failure `Retry` / `Open Logs`, and `streamvault://` protocol handling.
- **Windows Taskbar & System Tray:** Live Taskbar icon progress (`normal`, `indeterminate`, `paused`, `error`), live speed tooltip, and Tray quick controls (**Open StreamVault**, **Pause All**, **Resume All**, **Open Downloads Folder**).

### 🎨 Adaptive UI & Theme Studio
- **Built-in & Custom Themes:** Live CSS variable editor (colors, corner radius, glassmorphism, blur, shadows, animation speed, fonts, density) with JSON Import/Export.
- **Layout-Matched Shimmer Skeletons:** Zero-CLS skeletons for Video Preview, Recent Downloads, and History, with tactile press micro-animations and zero WebView tap-highlight artifacts.

---

## 🏗️ Architecture

```mermaid
flowchart LR
    U["User Input / Share Intent / Clipboard"] --> UI["Adaptive UI (Browser / Desktop / Mobile)"]
    UI -->|Web & Electron| API["FastAPI + WebSocket (/api/info, /api/download)"]
    UI -->|Android APK| CAP["Capacitor Bridge (native-backend.js)"]
    API --> PY["Python Engine (engine.py + queue_manager.py)"]
    CAP --> JAVA["StudioEngine.java (youtubedl-android 0.18.1 + QuickJS + Aria2c)"]
    JAVA --> FGS["DownloadForegroundService + ThumbnailProcessor"]
    PY --> OUT["Downloads/StreamVault"]
    JAVA --> OUT
```

---

## ⚡ Quick Start

### 1. Run as Web App (Windows)
```bat
src\scripts\1_setup_windows.bat
src\scripts\2_run_web.bat
```
Or run directly from the project root:
```bash
pip install -r requirements.txt
python -m src.backend.main
```
Open `http://localhost:8000` (API docs at `http://localhost:8000/docs`).

<details>
<summary><b>📦 All Included Utility Scripts (Windows)</b></summary>

| Script | Purpose |
| :--- | :--- |
| `src\scripts\1_setup_windows.bat` | Checks Python 3.10+, creates `.venv`, installs dependencies, FFmpeg & Deno |
| `src\scripts\2_run_web.bat` | Starts FastAPI server and opens `http://localhost:8000` |
| `src\scripts\3_build_windows_exe.bat` | Bundles backend with PyInstaller and builds Electron `.exe` installer |
| `src\scripts\4_build_apk_no_studio.bat` | Zero-Android-Studio APK build (`JDK 17` + `Android SDK` + `patch_android.js` + `gradlew clean assembleDebug`) |
| `src\scripts\5_test_apk_adb.bat` | Installs `StreamVault-debug.apk` to a connected Android phone via ADB |
| `src\scripts\6_diagnose.bat` | Runs system checks (`yt-dlp`, `FFmpeg`, `Deno`, test download) |
| `src\scripts\7_test_apk_suite.bat` | Runs `pytest`, `gradlew testDebugUnitTest`, and `aapt2` APK manifest/ABI checks |
| `make_zip.bat` | Creates a clean source-only `StreamVault-source.zip` without build outputs or `.venv` |

</details>

---

## 📱 Standalone Android APK

Build `StreamVault-debug.apk` **without Android Studio**:
```bat
src\scripts\4_build_apk_no_studio.bat
```
Or via GitHub Actions using [src/builds/android_apk/github-actions-apk.yml](src/builds/android_apk/github-actions-apk.yml).

> [!IMPORTANT]
> Output APK is written to `src\builds\android_apk\StreamVault-debug.apk` with `minSdkVersion 29` (Android 10+) and `targetSdkVersion 34`, bundling `arm64-v8a` and `armeabi-v7a` native libraries (`libpython.so`, `libffmpeg.so`, `libqjs.so`, `libaria2c.so`).

---

## 🖥️ Windows Desktop App

```bat
src\scripts\3_build_windows_exe.bat
```
Outputs NSIS installer and portable `.exe` inside `src\builds\windows_exe\dist\`.

---

## 🧪 Testing & Verification

```bash
# 1. Backend unit & API tests
pytest src/tests

# 2. Mobile UI independence check (ensures zero desktop/server string leakage)
python src/scripts/check_mobile_independence.py

# 3. Full Android + Backend + APK verification suite (no Android Studio required)
src\scripts\7_test_apk_suite.bat
```

---

## 📂 Project Structure

```text
.
├── .env                         # Server host, port, download directory & concurrency limits
├── requirements.txt             # Python dependencies (FastAPI, yt-dlp, uvicorn, pytest)
├── make_zip.bat                 # Clean source archive generator
└── src/
    ├── assets/                  # StreamVault SVG icons & logos
    ├── backend/                 # FastAPI app, yt-dlp engine, queue manager, WebSockets
    ├── builds/
    │   ├── android_apk/         # Capacitor config, patch_android.js, native Java + XML
    │   └── windows_exe/         # Electron main, notifier.js (Toast XML), preload, builder config
    ├── scripts/                 # Windows setup, build, ADB install & test suite scripts
    ├── tests/                   # Pytest backend test suite
    └── ui/                      # Adaptive UI (shared/, mobile/, desktop/, laptop/, tablet/, browser/)
```

---

<div align="center">

> [!NOTE]
> **Legal & Compliance:** Use StreamVault only for content you are authorized to download. It does not bypass DRM, paywalls, or access controls.

</div>
