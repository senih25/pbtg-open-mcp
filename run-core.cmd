@echo off
REM Shared PBT core for all local MCP clients: run-core.cmd [start|status|stop] (default: start).
REM One core on http://127.0.0.1:47800/mcp, attached to the dedicated Chrome on 127.0.0.1:9222; PBT-G loads automatically.
cd /d "%~dp0"
if not defined PBT_BROWSERBASE_API_KEY_FILE if exist "%LOCALAPPDATA%\PBT-G\secrets\browserbase-api-key.txt" set "PBT_BROWSERBASE_API_KEY_FILE=%LOCALAPPDATA%\PBT-G\secrets\browserbase-api-key.txt"
set PBT_CHROME_ARGS=["--browser-url=http://127.0.0.1:9222","--no-usage-statistics"]
set PBT_DESKTOP_COMMANDER_ARGS=["--no-onboarding"]
if "%~1"=="" (node dist\index.js start) else (node dist\index.js %*)
