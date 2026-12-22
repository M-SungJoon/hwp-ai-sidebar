@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

set "NODE_EXE=node"
if exist "runtime\node\node.exe" (
  set "NODE_EXE=%~dp0runtime\node\node.exe"
) else (
  where node >nul 2>nul
  if errorlevel 1 (
    echo [ERROR] Node.js 22 이상이 설치되어 있지 않습니다.
    echo https://nodejs.org 에서 LTS 버전을 설치하거나 GitHub Releases의 설치파일^(Setup.exe^)을 사용해 주세요.
    pause
    exit /b 1
  )
)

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
"%NODE_EXE%" src\launcher.mjs
if errorlevel 1 pause
endlocal
