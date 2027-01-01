@echo off
REM Local stdio launcher used by the ChatGPT/Codex connector: attaches to the dedicated Chrome on 127.0.0.1:9222.
REM PBT-G loads automatically (policy: %USERPROFILE%\.pbt-guard\policy.json); upstream telemetry is off by default.
cd /d "%~dp0"
set PBT_CHROME_ARGS=["--browserUrl","http://127.0.0.1:9222","--no-usage-statistics"]
set PBT_DESKTOP_COMMANDER_ARGS=["--no-onboarding"]
node dist\index.js
