<div align="center">

<img src="src/assets/logos/hero-banner.svg" alt="StreamVault Banner" width="100%" />

<br/><br/>

[![Version](https://img.shields.io/badge/Version-3.1.0-22D3EE?style=for-the-badge&logo=semanticrelease&logoColor=04121A)](https://github.com/meetvora1883/streamvault-youtube-downloader/releases/latest)
[![Android](https://img.shields.io/badge/Android-10--16%20Standalone%20APK-3DDC97?style=for-the-badge&logo=android&logoColor=04121A)](#android-apk)
[![Windows](https://img.shields.io/badge/Windows-Electron%20x64%20.exe-8B5CF6?style=for-the-badge&logo=windows&logoColor=white)](#windows-exe)
[![Engine](https://img.shields.io/badge/Engine-FastAPI%20%2B%20yt--dlp%20%2B%20FFmpeg-009688?style=for-the-badge&logo=fastapi&logoColor=white)](#quick-start)
[![Build](https://img.shields.io/github/actions/workflow/status/meetvora1883/streamvault-youtube-downloader/android-apk.yml?style=for-the-badge&label=Build%20Status)](https://github.com/meetvora1883/streamvault-youtube-downloader/actions)
[![Stars](https://img.shields.io/github/stars/meetvora1883/streamvault-youtube-downloader?style=for-the-badge&color=F5B94A)](https://github.com/meetvora1883/streamvault-youtube-downloader/stargazers)

<br/>

[Visual Overview](#visual-overview) • [Features](#features) • [Architecture](#architecture) • [Quick Start](#quick-start) • [Android APK](#android-apk) • [Windows .exe](#windows-exe) • [Self-Hosting](#self-hosting) • [API & Testing](#api--testing)

<br/>

[![Download Latest APK & EXE](https://img.shields.io/badge/Download%20Latest%20APK%20%26%20EXE-StreamVault%20Releases-22D3EE?style=for-the-badge&logo=github&logoColor=04121A)](https://github.com/meetvora1883/streamvault-youtube-downloader/releases/latest)

</div>

---

> [!TIP]
> **Zero-Server Android Mode:** The StreamVault `.apk` executes `yt-dlp`, `FFmpeg`, `QuickJS`, and `Aria2c` **100% on-device**—no PC, IP address, or external server is required.

---

## Visual Overview

<img src="src/assets/illustrations/platform-showcase.svg" alt="StreamVault Platform Preview" width="100%" />

| Mode | Where Processing Runs | Native OS Integrations | Output Artifact |
| :--- | :--- | :--- | :--- |
| 🌐 **Web App** | FastAPI + Python (`uvicorn`) | Multi-session isolation, WebSocket live progress, Theme Studio | `http://localhost:8000` |
| 🖥️ **Windows `.exe`** | Private local engine (`127.0.0.1`) | Windows 10/11 Toast XML, Taskbar progress bar, System Tray, `streamvault://` protocol | `StreamVault Setup.exe` |
| 📱 **Android `.apk`** | 100% On-Device (`youtubedl-android 0.18.1`) | Foreground Service notifications, Quick Settings Tile, YouTube Share Intent, MediaScanner | `StreamVault-debug.apk` |

---

## Features

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>🎯 Exact 1-to-1 Stream &amp; Codec Sizing</h3>
      <ul>
        <li><b>Per-Codec Byte Matrix:</b> Displays exact <code>Content-Length</code> sizes for <b>AV1</b>, <b>VP9</b>, and <b>H.264</b> across <code>8K</code>–<code>144p</code>.</li>
        <li><b>Exact <code>format_id</code> Matching:</b> Switching codecs or containers updates the exact MB/GB live and downloads that exact stream.</li>
        <li><b>Combined Video + Audio Progress:</b> Tracks total expected bytes across both streams so the progress bar matches the dropdown 1-to-1.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>📱 Zero-Server Android APK</h3>
      <ul>
        <li><b>Modern Engine Stack:</b> Bundles <code>youtubedl-android 0.18.1</code> with <b>QuickJS</b> (<code>libqjs.so</code>), <b>FFmpeg</b>, and <b>Aria2c</b>.</li>
        <li><b>Resilient Extraction:</b> Smart client fallback, thread-safe <code>ReentrantReadWriteLock</code> nightly updates, and automatic <code>new_player_ytcfg</code> recovery.</li>
        <li><b>Direct Public Save:</b> Auto-saves finished media into <code>Downloads/StreamVault</code> via <code>MediaStore</code> + <code>MediaScannerConnection</code>.</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🔔 Per-Download Native Android Notifications</h3>
      <ul>
        <li><b>Split OEM-Safe Layouts:</b> Independent collapsed (<code>48dp</code>) and expanded <code>RemoteViews</code> with Material vector buttons (<code>Pause</code>, <code>Resume</code>, <code>Cancel</code>, <code>Retry</code>, <code>Open</code>, <code>Share</code>).</li>
        <li><b><code>ThumbnailProcessor</code>:</b> Center-cropped rounded artwork, blurred backdrop, quality pill, progress overlay, and auto-cleanup.</li>
        <li><b>Android Exclusives:</b> Quick Settings Tile, Lock Screen Privacy Mode, YouTube <code>ACTION_SEND</code>, and In-App YouTube Sign-In.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>🖥️ Windows 10/11 Desktop Integration</h3>
      <ul>
        <li><b>Rich Toast XML (<code>notifier.js</code>):</b> Action Center toasts with cached video thumbnails, silent start, completion sound, and batch summary.</li>
        <li><b>Interactive Protocol:</b> Click <code>Open Media</code>, <code>Show in Folder</code>, <code>Pause</code>, or <code>Retry</code> directly from Windows notifications via <code>streamvault://</code>.</li>
        <li><b>Taskbar &amp; Tray:</b> Live Taskbar icon progress bar (<code>normal</code>, <code>indeterminate</code>, <code>paused</code>, <code>error</code>) and Tray quick controls.</li>
      </ul>
    </td>
  </tr>
</table>

---

## Architecture

### Cross-Platform Routing

```mermaid
flowchart LR
    U["User Input / Share Intent / Clipboard"] --> UI["Adaptive UI (Browser / Desktop / Mobile)"]
    UI -->|Web & Electron| API["FastAPI + WebSocket (/api/info, /api/download)"]
    UI -->|Android APK| CAP["Capacitor Bridge (native-backend.js)"]
    API --> PY["Python Engine (engine.py + queue_manager.py)"]
    CAP --> JAVA["StudioEngine.java (0.18.1 + QuickJS + Aria2c)"]
    JAVA --> FGS["DownloadForegroundService + ThumbnailProcessor"]
    API --> WIN["WindowsNotifier (Toast XML + Taskbar)"]
    PY --> OUT["Downloads/StreamVault"]
    JAVA --> OUT
```

### Exact Extraction & Notification Lifecycle

```mermaid
sequenceDiagram
    participant UI as UI Client
    participant ENG as Engine (engine.py / StudioEngine)
    participant YTD as yt-dlp + FFmpeg
    participant OS as Native OS (Android FGS / Win Toast)

    UI->>ENG: POST /api/info (URL)
    ENG->>YTD: Skip HLS & translated_subs (5m TTL cache)
    YTD-->>ENG: Per-codec format_id + exact filesize
    ENG-->>UI: AV1 / VP9 / H.264 exact MB/GB matrix
    UI->>ENG: POST /api/download (format_id + expected_bytes)
    ENG->>OS: Start silent ongoing notification / Taskbar progress
    YTD-->>ENG: Combined stream progress updates
    ENG->>OS: Update progress + Smart ETA + Thumbnail
    YTD-->>ENG: Merged file + embedded thumbnail
    ENG->>OS: Save to Downloads/StreamVault + Completion Alert (Open / Share)
```

---

## Quick Start

### Windows (Web App)
```bat
src\scripts\1_setup_windows.bat
src\scripts\2_run_web.bat
```
Or run directly from the project root:
```bash
pip install -r requirements.txt
python -m src.backend.main
```
Open `http://localhost:8000` (interactive API docs at `http://localhost:8000/docs`).

---

## Android APK

Build `StreamVault-debug.apk` **with zero Android Studio dependency**:
```bat
src\scripts\4_build_apk_no_studio.bat
```
This automatically installs JDK 17 + Android SDK CLI tools (if missing), syncs Capacitor, runs `node patch_android.js` (injecting all native Java classes, XML layouts, vector drawables, and permissions), and runs `gradlew.bat clean assembleDebug`.

> [!IMPORTANT]
> Output APK is written to `src\builds\android_apk\StreamVault-debug.apk` (`minSdkVersion 29`, `targetSdkVersion 34`, `arm64-v8a` + `armeabi-v7a`).

---

## Windows .exe

Build the standalone Windows NSIS installer and portable `.exe`:
```bat
src\scripts\3_build_windows_exe.bat
```
Outputs to `src\builds\windows_exe\dist\`.

---

## Self-Hosting

Deploy StreamVault on a Linux/Ubuntu VPS behind a reverse proxy (Caddy/Nginx with HTTPS):

```bash
git clone https://github.com/meetvora1883/streamvault-youtube-downloader.git
cd streamvault-youtube-downloader
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt

# Optional: route datacenter IPs through a residential/SOCKS5 proxy
export YT_PROXY="socks5://user:pass@host:1080"
python -m src.backend.main
```

---

## API & Testing

```bash
# 1. Run backend unit & API test suite
pytest src/tests

# 2. Verify mobile UI contains zero desktop/server string leakage
python src/scripts/check_mobile_independence.py

# 3. Full Android + Backend + aapt2 APK verification suite
src\scripts\7_test_apk_suite.bat
```

<details>
<summary><b>📦 Complete Windows Utility & Diagnostic Scripts</b></summary>

| Script | Purpose |
| :--- | :--- |
| `src\scripts\1_setup_windows.bat` | Checks Python 3.10+, creates `.venv`, installs dependencies, FFmpeg & Deno |
| `src\scripts\2_run_web.bat` | Starts FastAPI server (`use_colors=False`) and opens `http://localhost:8000` |
| `src\scripts\3_build_windows_exe.bat` | Bundles backend with PyInstaller and builds Electron `.exe` installer |
| `src\scripts\4_build_apk_no_studio.bat` | Zero-Android-Studio APK build (`patch_android.js` + `gradlew clean assembleDebug`) |
| `src\scripts\5_test_apk_adb.bat` | Installs `StreamVault-debug.apk` onto a connected phone via ADB |
| `src\scripts\6_diagnose.bat` | Checks `yt-dlp`, `FFmpeg`, `Deno`, folders, and runs a real test download |
| `src\scripts\7_test_apk_suite.bat` | Runs `pytest`, `gradlew testDebugUnitTest`, and `aapt2` APK inspection |
| `make_zip.bat` | Creates a clean source-only `StreamVault-source.zip` without build artifacts or `.venv` |

</details>

<details>
<summary><b>🔌 FastAPI REST & WebSocket Endpoints</b></summary>

| Method & Path | Description |
| :--- | :--- |
| `POST /api/session` | Creates an isolated anonymous session (`X-Session-Id`) |
| `POST /api/info` | Fast metadata & per-codec exact size matrix (5-minute TTL cache) |
| `POST /api/download` | Enqueues a download with exact `format_id` and `expected_bytes` |
| `POST /api/task/{id}/{action}` | Controls an active task (`pause`, `resume`, `stop`, `retry`) |
| `GET /api/queue` & `GET /api/library` | Lists active queue tasks and downloaded media library |
| `WS /ws/progress` | Real-time progress stream (combined bytes, speed, ETA, stage) |

</details>

<details>
<summary><b>🛠️ Troubleshooting & FAQ</b></summary>

- **YouTube anti-bot / "Sign in required" on mobile carrier IP:** Open **Settings → YouTube & Cookies** and tap **Sign in to YouTube** (uses in-app `YouTubeLoginActivity`) or upload a Netscape `cookies.txt` file.
- **Extraction error (`new_player_ytcfg` or outdated `yt-dlp`):** StreamVault automatically runs `updateYoutubeDL(NIGHTLY)` inside `engineLock` and retries; you can also trigger it manually in **Settings → About → Check for Engine Updates**.
- **FFmpeg merging fails on Windows:** Run `src\scripts\6_diagnose.bat` to verify `ffmpeg` and `deno` are on `PATH` or inside `src\builds\windows_exe\bin\`.

</details>

---

## Project Structure

```text
.
├── .env                         # Server host, port, download directory & concurrency limits
├── requirements.txt             # Python dependencies (FastAPI, yt-dlp, uvicorn, pytest)
├── make_zip.bat                 # Clean source archive generator
├── README.md                    # Project documentation
└── src/
    ├── assets/                  # StreamVault SVG icons, hero banner & showcase graphics
    ├── backend/                 # FastAPI app, yt-dlp engine, queue manager, WebSockets
    ├── builds/
    │   ├── android_apk/         # Capacitor config, patch_android.js, native Java + XML
    │   └── windows_exe/         # Electron main, notifier.js (Toast XML), preload, builder config
    ├── scripts/                 # Windows setup, build, ADB install & test suite scripts
    ├── tests/                   # Pytest backend test suite
    └── ui/                      # Adaptive UI (shared/, mobile/, desktop/, laptop/, tablet/, browser/)
```

---

## Roadmap

- [x] Exact per-codec (`AV1` / `VP9` / `H.264`) size matrix & `format_id` matching
- [x] Standalone Android APK (`youtubedl-android 0.18.1` + `QuickJS` + `Aria2c`)
- [x] Per-download Android Foreground Service notifications + `ThumbnailProcessor`
- [x] Windows 10/11 Toast XML notifications + Taskbar progress bar
- [x] Automated GitHub Releases on `v*` tags
- [ ] Multi-language UI localization packs
- [ ] Optional Android release keystore signing in CI

---

> [!NOTE]
> **Legal & Compliance:** Use StreamVault only for content you are authorized to download. It does not bypass DRM, paywalls, or access controls.
