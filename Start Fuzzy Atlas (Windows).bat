@echo off
REM Double-click to start Fuzzy Atlas on Windows.
cd /d "%~dp0"
where npm >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Opening the download page...
  start https://nodejs.org/en/download
  echo Install Node.js ^(the LTS version^), then double-click this file again.
  pause
  exit /b 1
)
if not exist node_modules (
  echo First start: downloading what Fuzzy Atlas needs ^(this takes a minute^)...
  call npm install
  if errorlevel 1 ( pause & exit /b 1 )
)
call npm start
