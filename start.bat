@echo off
cd /d "%~dp0"
where node >nul 2>nul
if not errorlevel 1 goto node
where python >nul 2>nul
if not errorlevel 1 goto python
echo Install Node.js from https://nodejs.org to run YEETER locally.
pause
exit /b

:node
start "" http://localhost:8080
node serve.js 8080
exit /b

:python
start "" http://localhost:8080
python -m http.server 8080
