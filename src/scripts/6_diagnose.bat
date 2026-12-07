@echo off
cd /d "%~dp0\..\.."
if not exist .venv\Scripts\python.exe goto :nosetup
call .venv\Scripts\activate.bat
echo Running system checks plus a real test download (about 20 seconds)...
echo.
python -m src.backend.diagnose --download
echo.
pause
exit /b 0
:nosetup
echo Run 1_setup_windows.bat first.
pause & exit /b 1
