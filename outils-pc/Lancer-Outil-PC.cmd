@echo off
setlocal
cd /d "%~dp0"

if not exist "%~dp0OutilMemoireReseau.ps1" (
    echo OutilMemoireReseau.ps1 est introuvable a cote de ce lanceur.
    pause
    exit /b 1
)

start "" powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0OutilMemoireReseau.ps1"
exit /b 0
