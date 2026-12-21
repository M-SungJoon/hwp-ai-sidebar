@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

if not exist "node_modules" (
  echo [INFO] Installing npm packages...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo [ERROR] npm install failed
    pause
    exit /b 1
  )
)

echo [START] Starting HWP AI Sidebar...
node src\launcher.mjs
if errorlevel 1 pause
endlocal
