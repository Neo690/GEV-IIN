@echo off
setlocal
cd /d "%~dp0"

if not exist "%~dp0Desinstaller-Outil-PC.ps1" (
    echo Desinstaller-Outil-PC.ps1 est introuvable a cote de ce fichier.
    pause
    exit /b 1
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Desinstaller-Outil-PC.ps1"
exit /b 0
