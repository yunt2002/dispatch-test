@echo off
chcp 65001 >nul
setlocal
set "DEST=%LOCALAPPDATA%\DispatchOutlookHelper"
for /f "delims=" %%P in ('where pythonw.exe 2^>nul') do if not defined PYTHONW set "PYTHONW=%%P"
if not defined PYTHONW for /d %%D in ("%LOCALAPPDATA%\Programs\Python\Python3*") do if exist "%%~fD\pythonw.exe" if not defined PYTHONW set "PYTHONW=%%~fD\pythonw.exe"
if not defined PYTHONW (
  echo Python 3을 찾지 못했습니다. Python 설치 후 다시 실행하세요.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-Helper.ps1" || goto error
echo 설치 완료. 이후 Windows 로그인 시 자동 실행됩니다.
echo 배차 웹에서 Outlook 초안 열기를 눌러 확인하세요.
pause
exit /b 0
:error
echo 설치하지 못했습니다. 회사 PC의 설치 제한과 Python 경로를 확인하세요.
pause
exit /b 1
