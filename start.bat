@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"
if errorlevel 1 goto path_error

title BarberShop - local server
cls
echo ================================================
echo        BARBERSHOP - LOCAL PROJECT START
echo ================================================
echo.
echo Project folder: %CD%
echo.

rem Detect Python launcher or python.exe
set "PYTHON_CMD="
set "PYTHON_ARGS="
where py >nul 2>&1
if not errorlevel 1 (
    set "PYTHON_CMD=py"
    set "PYTHON_ARGS=-3"
) else (
    where python >nul 2>&1
    if not errorlevel 1 set "PYTHON_CMD=python"
)

if not defined PYTHON_CMD goto python_missing

%PYTHON_CMD% %PYTHON_ARGS% --version
if errorlevel 1 goto python_missing
%PYTHON_CMD% %PYTHON_ARGS% -c "import sys; raise SystemExit(0 if sys.version_info >= (3,10) else 1)"
if errorlevel 1 goto python_old

echo.
if not exist ".venv\Scripts\python.exe" (
    echo [1/3] Creating virtual environment...
    %PYTHON_CMD% %PYTHON_ARGS% -m venv .venv
    if errorlevel 1 goto setup_error
) else (
    echo [1/3] Virtual environment already exists.
)

if not exist ".venv\Scripts\python.exe" goto setup_error

echo.
echo [2/3] Installing/checking Python packages...
".venv\Scripts\python.exe" -m pip --version
if errorlevel 1 (
    ".venv\Scripts\python.exe" -m ensurepip --upgrade
    if errorlevel 1 goto setup_error
)
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -r requirements.txt
if errorlevel 1 goto setup_error

if not exist ".env" (
    copy /Y ".env.example" ".env" >nul
    if errorlevel 1 goto setup_error
)

echo.
echo [3/3] Starting Flask server...
echo.
echo Website:      http://127.0.0.1:5000/
echo Booking:      http://127.0.0.1:5000/booking.html
echo Admin login:  http://127.0.0.1:5000/admin-login
echo Login:        admin
echo Password:     admin123
echo.
echo Keep this window open while using the website.
echo To stop the server, press CTRL+C.
echo.

rem Open the browser after the Flask server has had time to start.
start "" /min powershell.exe -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process 'http://127.0.0.1:5000/'"
".venv\Scripts\python.exe" app.py
if errorlevel 1 goto server_error

echo.
echo The server has stopped.
goto finish

:python_missing
echo [ERROR] Python was not found or could not be started.
echo Install Python 3.10 or newer from https://www.python.org/downloads/
echo During installation, enable the option to add Python to PATH.
goto finish

:python_old
echo [ERROR] Python 3.10 or newer is required.
goto finish

:setup_error
echo.
echo [ERROR] Could not create the virtual environment or install dependencies.
echo Check your internet connection and the error messages above.
goto finish

:server_error
echo.
echo [ERROR] The Flask server stopped because of an error.
echo Read the traceback shown above and send it to the developer for help.
goto finish

:path_error
echo [ERROR] Could not open the project folder.
goto finish

:finish
echo.
echo Press any key to close this window...
pause >nul
endlocal
