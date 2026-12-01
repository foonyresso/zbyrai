@echo off
rem bat-version: 2
rem SD worker: downloads and updates itself, then starts. Put ONLY this file into the Forge Neo folder and run it.
cd /d "%~dp0"
title SD worker

rem The worker puts a newer start-worker.bat next to us as start-worker.bat.new: swap it in and run it (whole block is parsed before the swap).
if exist "%~dp0start-worker.bat.new" (
  move /y "%~dp0start-worker.bat.new" "%~f0" >nul
  call "%~f0"
  exit /b
)

echo [1/3] Checking worker ...
set "NEED="
if not exist sd_worker.py set "NEED=1"
if not defined NEED (
  findstr /b /c:"WORKER_VERSION" sd_worker.py >nul
  if errorlevel 1 set "NEED=1"
)
if not defined NEED (
  echo       Worker updates itself ^(on start and every 30 min^).
  goto :worker_ok
)
echo       Downloading worker ^(first run or old version without self-update^) ...
rem GitHub main first (always fresh), pages.dev is the fallback. Existing newer worker is never overwritten: we get here only if the file is missing or old.
powershell -NoProfile -Command "$ErrorActionPreference='Stop'; $u=@('https://raw.githubusercontent.com/foonyresso/zbyrai/main/sd-remote/worker/sd_worker.py','https://zbyrai.pages.dev/sd-remote/worker/sd_worker.py'); foreach($x in $u){ try { Invoke-WebRequest -UseBasicParsing $x -OutFile 'sd_worker.new'; if ((Get-Content 'sd_worker.new' -Raw) -match '(?m)^WORKER_VERSION') { exit 0 } } catch {} }; exit 1"
if errorlevel 1 (
  echo       Download failed ^(no internet or file unavailable^).
  if exist sd_worker.new del sd_worker.new
  if not exist sd_worker.py (
    echo ERROR: sd_worker.py is missing and could not be downloaded. Check internet and try again.
    pause
    exit /b 1
  )
) else (
  move /y sd_worker.new sd_worker.py >nul
  echo       Worker downloaded.
)
:worker_ok

echo [2/3] Checking worker.json ...
if not exist worker.json (
  echo       worker.json not found, downloading a template ...
  powershell -NoProfile -Command "$ErrorActionPreference='Stop'; foreach($x in @('https://zbyrai.pages.dev/sd-remote/worker/worker.example.json','https://raw.githubusercontent.com/foonyresso/zbyrai/main/sd-remote/worker/worker.example.json')){ try { Invoke-WebRequest -UseBasicParsing $x -OutFile 'worker.json'; exit 0 } catch {} }; exit 1"
  if errorlevel 1 (
    echo ERROR: could not download worker.json template.
    pause
    exit /b 1
  )
  echo       Put your WORKER_TOKEN into worker.json ^(the line with "token"^), save it and close Notepad.
  notepad worker.json
)

echo [3/3] Starting worker ...
rem psutil is optional (CPU/RAM in the site's PC status panel): install it quietly if missing
if exist "venv\Scripts\python.exe" (
  "venv\Scripts\python.exe" -c "import psutil" 2>nul || "venv\Scripts\python.exe" -m pip install psutil -q --disable-pip-version-check 2>nul
) else (
  python -c "import psutil" 2>nul || python -m pip install psutil -q --disable-pip-version-check 2>nul
)
if exist "venv\Scripts\python.exe" (
  "venv\Scripts\python.exe" sd_worker.py
) else (
  python sd_worker.py
)
echo.
echo Worker stopped. Press any key to close.
pause >nul
exit /b 0
