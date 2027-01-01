@echo off
setlocal
set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if not exist "%NODE_EXE%" exit /b 9009
set "HOST_DIR=%~dp0"
"%NODE_EXE%" "%HOST_DIR%pbt-g-native-host.mjs" %*
