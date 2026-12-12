@echo off
chcp 65001 >nul
if exist "%~dp0app\LocalAIDevSetup.exe" (
  start "" "%~dp0app\LocalAIDevSetup.exe"
  exit /b 0
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
pause
