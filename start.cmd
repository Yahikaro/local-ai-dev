@echo off
cd /d "%~dp0"
if not exist "app\LocalAIDev.exe" powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0build-desktop.ps1"
if exist "app\LocalAIDev.exe" (start "" "app\LocalAIDev.exe") else (node src\server.mjs --open)
