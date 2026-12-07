# StreamVault 3.0

Premium media downloader workstation. It runs three ways:

| Mode | Where the work happens | Needs a server, IP or port? |
|---|---|---|
| **Windows .exe** | A private engine started by the app on your own PC (listens on 127.0.0.1 only) | No |
| **Android .apk** | On the phone itself: bundled yt-dlp + FFmpeg, the phone's own storage and network | No |
| **Hosted web app** | On a server you run; phones and PCs open its address in a browser | Yes: this is the only mode that uses `APP_HOST` / `APP_PORT` in `.env` |
 **yt-dlp** downloads, **FFmpeg** merges and embeds, **FastAPI** serves the API, and one adaptive UI runs in a browser, in Electron (Windows) and in Capacitor (Android).

## Quick start (Windows)
1. `src\scripts\1_setup_windows.bat` — checks Python 3.10+, creates `.venv`, installs packages, installs FFmpeg and Deno through winget.
2. `src\scripts\2_run_web.bat` — starts the server and opens http://localhost:8000.
3. `src\scripts\3_build_windows_exe.bat` — PyInstaller backend bundle, then an Electron installer and portable exe in `src\builds\windows_exe\dist`.
4. `src\scripts\4_build_apk_no_studio.bat` — builds the standalone Android app. It installs JDK 17 (winget) and the Android SDK command-line tools itself, accepts licenses, adds the on-phone engine and native notification service (`patch_android.js`), writes `android\local.properties`, then runs Gradle. Needs only Node.js and internet; the first run downloads about 1 GB. Output: `src\builds\android_apk\StreamVault-debug.apk`. Alternatives: the GitHub Actions workflow `src/builds/android_apk/github-actions-apk.yml`, or Android Studio (run `node prepare-android.js web`, `npx cap add android`, `node patch_android.js`, `npx cap sync android` in that folder, then open `android`).
6. `src\scripts\6_diagnose.bat` — checks yt-dlp, FFmpeg, Deno, folders and internet, and runs a real test download. It prints the exact reason if downloads fail. The same checks are in the app under Settings → Advanced → Run checks / Test download.
5. `src\scripts\5_test_apk_adb.bat` — lists connected phones and installs the APK.

Run as a server directly: `python -m src.backend.main` from the project root (host/port come from `.env`). API docs: http://localhost:8000/docs.

## Layout
- `.env` — host, port, default folder (`auto` = `%USERPROFILE%\Downloads\StreamVault`), concurrency.
- `src/backend` — config, yt-dlp engine, queue manager, WebSocket manager, history, cookies, media helpers, FastAPI app.
- `src/ui` — `index.html`, `shared/` design system and app logic; `desktop/ laptop/ tablet/ mobile/` hold each breakpoint's layout CSS; `browser/` holds the Save Copy flow.
- `src/builds` — Electron project and Capacitor project.
- `src/tests` — automated tests (`pytest src/tests`).
- `src/data` — runtime settings, queue, history, cookies, token (created on first run; keep private).

## Hosted mode (phones and tablets, no PC needed)
Run the backend on any server that has Python, yt-dlp and FFmpeg (`python -m src.backend.main`, or `uvicorn src.backend.main:app`). Visitors open the server's URL in Android Chrome or iOS Safari, paste a link, pick Video or Audio, and tap **Save to device** when it finishes. There is no pairing, QR code or computer connection; all downloading, conversion and FFmpeg work happens on the server.

- **Sessions:** each browser gets an anonymous session (`POST /api/session`, token kept in the browser's storage and sent as `X-Session-Id`). Queue, history, files, cookies.txt, preferences and custom themes are private to that session. Clearing site data or waiting longer than `SESSION_TTL_DAYS` starts a fresh session, and the old one's files are deleted.
- **Reconnects:** WebSocket progress reconnects with backoff, and the app re-syncs the queue when a phone wakes the tab or the network returns. Downloads keep running on the server meanwhile.
- **Availability:** on load the app checks `/api/health`. If the server can't be reached it shows "Server temporarily unavailable" and retries every 10 seconds.
- **Limits (`.env`):** `FILE_TTL_HOURS` (files deleted after this long), `MAX_ACTIVE_PER_SESSION`, `MAX_QUEUE_PER_SESSION`, `MAX_PLAYLIST_ITEMS`, `MAX_FILESIZE_MB` (0 = off). Requests are rate-limited per session and per IP. Links to private/loopback addresses are refused for remote users.
- **Admin:** server-wide settings (download folder, proxy, concurrency, retries, timeouts, browser-cookie source) can only be changed from the server machine itself, or by an API caller sending `Authorization: Bearer <admin token>` (token is in `src/data/auth_token.txt`). Remote users can't read server paths or the server owner's browser cookies.
- **Deploy behind HTTPS.** Mobile browsers only allow the Paste button (clipboard) on HTTPS pages, and your reverse proxy should set `X-Forwarded-For`. Requests that carry proxy headers are never treated as local, so a proxy can't accidentally grant admin rights. Put the proxy's idle timeout above 60 s for WebSockets. The server needs enough disk for `FILE_TTL_HOURS` of downloads from all users.
- **Legal:** a public download server is your responsibility. Only offer it for content your users are allowed to download.

## Standalone Android app
The APK contains the web UI, a small native plugin (`builds/android_apk/native/StudioEngine.java`) and the `youtubedl-android` library, which bundles Python, yt-dlp and FFmpeg. The UI's queue, history, settings and themes run inside the app (`ui/shared/native-backend.js`) and are stored in the app's own storage; downloads use the phone's own internet connection. There is no server, address, token or pairing.

- **Files:** downloads are saved in the app's private storage. **Save to device** copies a finished file into `Downloads/StreamVault` (Android 10+, no storage permission needed) and runs MediaScanner; library items can be previewed in the app.
- **Requirements:** Android 10 or newer (minSdk 29), 64-bit or 32-bit ARM phones (emulators without ARM translation won't work). The APK is large (about 100 MB) because it carries Python and FFmpeg.
- **Pause:** pausing stops the transfer and resuming continues from the partial file.
- **Background:** downloads run while the app is open. Android may stop them if the app is closed or the phone aggressively restricts background apps, so keep the app open for long downloads. Anything interrupted goes back to the queue next time the app opens.
- **yt-dlp updates:** yt-dlp is bundled; to ship a newer one, rebuild with a newer library version (`set YTDLP_ANDROID_VERSION=<version>` before running the build script).
- **Not tested here:** the Java plugin and the Gradle build could not be compiled or run in the environment this project was written in. The first build on your machine is the real test; if Gradle reports an error, send it back so the plugin can be adjusted to your library version.

## Windows app
The `.exe` starts its own engine on `127.0.0.1` (a free local port, nothing exposed to the network) and opens it in its own window. Downloads go to `%USERPROFILE%\Downloads\StreamVault` by default; change the folder in Settings → Storage. Nothing needs to be configured, and no firewall prompt is needed.

## Behaviour you should know about
- **Pause/resume:** pausing blocks the yt-dlp progress hook, so the HTTP stream idles. Some servers drop idle connections; if that happens the download fails and Retry resumes from the `.part` file. Stop keeps partial files too.
- **Sizes:** exact when the source reports them; otherwise estimated from `filesize_approx` or bitrate × duration and shown with `~`. Formats with no size information are still listed, without a size.
- **Saving files:** browsers can't write to arbitrary folders, so files are kept on the server and **Save to device** hands them to the browser's normal download flow through a 10-minute signed link. Library items can also be previewed in the browser.
- **Cookies:** `cookies.txt` is validated, stored in `src/data` with restricted permissions, never returned by the API or logged. Use only for content you're authorized to access; DRM and paywalls are not bypassed.
- **Language:** only English is shipped; other languages are disabled in the selector.
- **Electron:** the tray icon keeps StreamVault running when the window is closed; Quit from the tray exits and stops the backend.

## If downloads fail
1. Run `src\scripts\6_diagnose.bat` (or Settings → Advanced → Test download). Every line marked FAIL says what to fix.
2. Open the failed item in the queue and tap **Details**: it shows yt-dlp's own error and warnings.
3. Most common causes, in order: yt-dlp is out of date (Settings → Advanced → Update yt-dlp, then restart); no JavaScript runtime for YouTube (install Deno: `winget install DenoLand.Deno`); FFmpeg missing (`winget install Gyan.FFmpeg`, or put `ffmpeg.exe` and `ffprobe.exe` in a `bin` folder next to `src`); the site wants a login (upload cookies.txt).
4. Studio looks for FFmpeg, Deno and Node in PATH and in the usual Windows install folders, so a freshly installed tool works without restarting Windows. Restart Studio after installing.
5. If cover-art embedding fails, Studio automatically redoes the file without cover art instead of failing.

## Tests
`pip install -r requirements.txt && pytest src/tests`. The API test needs `fastapi` and `httpx`; the rest run without them.
