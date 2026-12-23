@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

set "NODE_EXE=node"
if exist "runtime\node\node.exe" set "NODE_EXE=%~dp0runtime\node\node.exe"

if "%NODE_EXE%"=="node" (
  where node >nul 2>nul
  if errorlevel 1 (
    echo [ERROR] Node.js 22+ is required.
    echo Install Node.js LTS from https://nodejs.org or use HwpAiSidebar-Setup.exe from GitHub Releases.
    pause
    exit /b 1
  )
)

if not exist "node_modules" (
  echo [INFO] Installing npm packages...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
)

echo [START] Starting HWP AI Sidebar...
"%NODE_EXE%" src\launcher.mjs --background
if errorlevel 1 pause
endlocal
