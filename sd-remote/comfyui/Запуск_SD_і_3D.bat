@echo off
rem SD + 3D on ComfyUI, no Forge. Updates itself from GitHub, starts ComfyUI, opens the page. bat-version 3
title SD + 3D (ComfyUI)
set "ROOT=%~dp0"
set "COMFY=%ROOT%Packages\ComfyUI"
set "GIT=%ROOT%PortableGit\cmd\git.exe"
set "REPO=%ROOT%zbyrai"
set "URL=http://127.0.0.1:8188/sd/index.html"
cd /d "%COMFY%"

curl -s -f -m 3 -o nul %URL%
if not errorlevel 1 (
  start "" %URL%
  exit /b
)
curl -s -m 3 -o nul http://127.0.0.1:8188/system_stats
if not errorlevel 1 (
  echo ComfyUI is already running without these pages. Close it and run this file again.
  pause
  exit /b
)

rem Update the pages and the node from GitHub (skipped quietly when offline).
if exist "%GIT%" (
  if exist "%REPO%\.git" (
    "%GIT%" -C "%REPO%" pull -q --ff-only
  ) else (
    "%GIT%" clone -q --depth 1 https://github.com/foonyresso/zbyrai.git "%REPO%"
  )
  if exist "%REPO%\sd-remote\comfyui\install.py" "%COMFY%\venv\Scripts\python.exe" "%REPO%\sd-remote\comfyui\install.py" "%COMFY%"
)

rem 3D needs TRELLIS.2 model files (the nodes are built into ComfyUI). Offer to download the missing ones.
if exist "%REPO%\sd-remote\comfyui\install.py" (
  "%COMFY%\venv\Scripts\python.exe" "%REPO%\sd-remote\comfyui\install.py" "%COMFY%" --models >nul
  if errorlevel 2 (
    choice /c YN /t 20 /d N /m "Download the missing 3D models now (about 6 GB)? Default N after 20 s"
    if not errorlevel 2 "%COMFY%\venv\Scripts\python.exe" "%REPO%\sd-remote\comfyui\install.py" "%COMFY%" --download
  )
)

rem "Refine model" button (Direct3D-V3): nodes, own Python 3.13 environment with torch, INT8 models (about 12 GB). Create an empty no-refine.txt next to this file to stop asking.
if exist "%REPO%\sd-remote\comfyui\install.py" if not exist "%ROOT%no-refine.txt" (
  "%COMFY%\venv\Scripts\python.exe" "%REPO%\sd-remote\comfyui\install.py" "%COMFY%" --refine-check >nul
  if errorlevel 2 (
    choice /c YN /t 20 /d N /m "Install the Refine model feature (Direct3D-V3, about 12 GB)? Default N after 20 s"
    if not errorlevel 2 "%COMFY%\venv\Scripts\python.exe" "%REPO%\sd-remote\comfyui\install.py" "%COMFY%" --refine
  )
)

echo Starting ComfyUI. The browser opens by itself. Close this window to stop.
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "for($i=0;$i -lt 120;$i++){try{Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 %URL% | Out-Null; Start-Process %URL%; break}catch{Start-Sleep 2}}"
venv\Scripts\python.exe -u main.py --port 8188 --use-pytorch-cross-attention --preview-method auto --disable-auto-launch --disable-pinned-memory
pause
