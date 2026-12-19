@echo off
setlocal
cd /d "%~dp0..\app"

tasklist /FI "IMAGENAME eq bilimusic-next.exe" /NH 2>nul | find /I "bilimusic-next.exe" >nul
if not errorlevel 1 (
  start "" "%~dp0..\app\src-tauri\target\debug\bilimusic-next.exe"
  exit /b 0
)

title BiliMusic Next Dev
call npx tauri dev
