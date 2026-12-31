@echo off
title Gomoku Online Server
rem ===== Pure ASCII to avoid GBK/UTF-8 code-page crash on double-click =====

echo.
echo   ============================================
echo     Gomoku Online Server - One-Click Start
echo   ============================================
echo.

rem ===== Check Node.js =====
where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js not found.
    echo         Install from: https://nodejs.org/
    echo.
    pause
    exit /b 1
)
for /f "tokens=*" %%v in ('node --version') do set NODE_VER=%%v
echo [OK] Node.js %NODE_VER%
echo.

rem ===== Install dependency (only if missing) =====
if not exist "node_modules\ws" (
    echo [INFO] First run - installing ws dependency...
    call npm install ws
    if not exist "node_modules\ws" (
        echo [INFO] Direct registry failed, retry with China mirror...
        call npm install ws --registry=https://registry.npmmirror.com
    )
    if not exist "node_modules\ws" (
        echo [ERROR] Dependency install failed. Check network and rerun.
        pause
        exit /b 1
    )
    echo [OK] Dependency installed.
    echo.
)

rem ===== Get local LAN IP (via Node helper, avoid findstr encoding issue) =====
for /f "tokens=*" %%i in ('node "%~dp0start_helper.js"') do set LOCAL_IP=%%i
if "%LOCAL_IP%"=="" set LOCAL_IP=127.0.0.1
echo [OK] Local LAN IP: %LOCAL_IP%
echo.

rem ===== Free port 8888 if occupied by a stale server =====
echo [INFO] Checking port 8888 ...
node "%~dp0kill_port.js" 8888
if errorlevel 1 (
    echo [ERROR] Port 8888 is occupied and cannot be freed.
    echo         Close the program using it, then rerun.
    pause
    exit /b 1
)
echo.

rem ===== Start =====
echo   ============================================
echo     Server : ws://0.0.0.0:8888
echo     LAN IP : %LOCAL_IP%
echo     Game   : index.html (browser opens)
echo     Press Ctrl+C to stop the server.
echo   ============================================
echo.

start "" "%~dp0index.html"

node "%~dp0server.js" 8888
echo.
echo [ERROR] Server exited. Check messages above.
echo         Common cause: port 8888 already in use.
pause
