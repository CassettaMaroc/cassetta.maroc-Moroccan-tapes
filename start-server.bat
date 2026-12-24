@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  py -3 -m venv .venv
  if errorlevel 1 goto error
)
call ".venv\Scripts\activate.bat"
py -m pip install -r server\requirements.txt
if errorlevel 1 goto error
py -m uvicorn server.app.main:app --host 127.0.0.1 --port 8000
goto end
:error
echo.
echo Setup failed. Check that Python 3.11+ is installed and available as "py".
pause
:end
endlocal
