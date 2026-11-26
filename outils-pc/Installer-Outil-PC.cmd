@echo off
setlocal
cd /d "%~dp0"

if not exist "%~dp0Installer-Outil-PC.ps1" (
    echo Installer-Outil-PC.ps1 est introuvable a cote de ce fichier.
    pause
    exit /b 1
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Installer-Outil-PC.ps1"
if errorlevel 1 (
    echo.
    echo L'installation a echoue. Consultez %%TEMP%%\outil-install.log
    pause
)
exit /b 0
