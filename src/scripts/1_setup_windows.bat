@echo off
setlocal EnableExtensions
cd /d "%~dp0\..\.."
echo ============================================================
echo  StreamVault - setup
echo ============================================================

python --version >nul 2>&1
if errorlevel 1 goto :no_python
python -c "import sys; sys.exit(0 if sys.version_info>=(3,10) else 1)"
if errorlevel 1 goto :old_python
echo [OK] Python found

if exist .venv\Scripts\python.exe goto :venv_ready
echo Creating virtual environment...
python -m venv .venv
if errorlevel 1 goto :fail
:venv_ready
call .venv\Scripts\activate.bat

echo.
echo [1/3] Installing Python packages (yt-dlp is always updated to the newest version)...
python -m pip install --upgrade pip
pip install --upgrade -r requirements.txt
if errorlevel 1 goto :fail

echo.
echo [2/3] Checking FFmpeg and a JavaScript runtime (Deno)...
where winget >nul 2>&1
if errorlevel 1 echo [NOTE] winget not found - install FFmpeg and Deno yourself if the checks below fail.
python -c "import sys; from src.backend import tools; sys.exit(0 if tools.find_tool('ffmpeg') and tools.find_tool('ffprobe') else 1)"
if errorlevel 1 winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements
python -c "import sys; from src.backend import tools; sys.exit(0 if tools.js_runtimes() else 1)"
if errorlevel 1 winget install --id DenoLand.Deno -e --accept-source-agreements --accept-package-agreements

echo.
echo [3/3] System check
python -m src.backend.diagnose
echo.
echo Setup finished. If something above says FAIL, fix it and run this script again.
echo To test a real download any time, run 6_diagnose.bat
echo Next: 2_run_web.bat
pause
exit /b 0

:no_python
echo [MISSING] Python 3.10 or newer. Install it from https://www.python.org/downloads/ and tick "Add python.exe to PATH".
pause & exit /b 1
:old_python
echo [TOO OLD] Python 3.10 or newer is required.
pause & exit /b 1
:fail
echo [FAILED] A step failed. Read the messages above, fix them and run this script again.
pause & exit /b 1
