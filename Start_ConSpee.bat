@echo off
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
 py -3.12 -m venv .venv
 if errorlevel 1 goto setup
)
.venv\Scripts\python.exe -m pip install -q -r backend\requirements.txt
if errorlevel 1 goto setup
echo Open http://127.0.0.1:8181 in your browser. Press Ctrl+C to stop.
.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8181 --no-access-log
exit /b
:setup
echo Install Python 3.12 and check your internet connection, then try again.
pause
