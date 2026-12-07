@echo off
cd /d "%~dp0\..\.."
if not exist .venv\Scripts\activate.bat ( echo Run 1_setup_windows.bat first. & pause & exit /b 1 )
call .venv\Scripts\activate.bat
for /f "tokens=1,2 delims==" %%a in ('findstr /b "APP_PORT" .env') do set PORT=%%b
if "%PORT%"=="" set PORT=8000
echo StreamVault is starting at http://localhost:%PORT%
echo On other devices use one of these addresses with port %PORT%:
ipconfig | findstr /c:"IPv4"
start "" http://localhost:%PORT%
python -m src.backend.main
pause
