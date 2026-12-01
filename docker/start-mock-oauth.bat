@echo off
REM Start the local mock OAuth provider on port 9997.
REM Usage: double-click, or: docker\start-mock-oauth.bat
setlocal
set NODE=D:\app\node\node.exe
if not exist "%NODE%" set NODE=node
echo Starting local mock OAuth provider on http://localhost:9997 ...
"%NODE%" "%~dp0mock-oauth.js" 9997
