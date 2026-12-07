@echo off
setlocal
cd /d "%~dp0\..\.."
if not exist .venv\Scripts\activate.bat ( echo Run 1_setup_windows.bat first. & pause & exit /b 1 )
where npm >nul 2>&1 || ( echo [MISSING] Node.js 18+ - install from https://nodejs.org & pause & exit /b 1 )
call .venv\Scripts\activate.bat
cd src\builds\windows_exe
echo [1/3] Bundling backend with PyInstaller...
if exist backend-dist rmdir /s /q backend-dist
pyinstaller --noconfirm --onedir --name streamvault-backend --distpath backend-dist --workpath build-tmp --specpath build-tmp ^
  --add-data "%CD%\..\..\ui;ui" --add-data "%CD%\..\..\assets;assets" --collect-all yt_dlp --paths "%CD%\..\..\.." backend_entry.py || goto :err
echo [2/3] Installing Electron dependencies...
call npm install || goto :err
if not exist bin mkdir bin
echo (optional) Place ffmpeg.exe and deno.exe in src\builds\windows_exe\bin to bundle them.
echo [3/3] Building installer...
set CSC_IDENTITY_AUTO_DISCOVERY=false
call npm run dist || goto :err
echo Done. Output: src\builds\windows_exe\dist
pause & exit /b 0
:err
echo [FAILED] Build stopped. See messages above.
pause & exit /b 1
