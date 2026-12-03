@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

if not "%~1"=="" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Open-OutlookDraft.ps1" -PackagePath "%~1"
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Open-OutlookDraft.ps1"
)

exit /b %ERRORLEVEL%
