@echo off
chcp 65001 >nul
cd /d "%~dp0"
title NOEL memory tree
echo.
echo   Starting NOEL local preview at http://127.0.0.1:4173/
echo   Keep this window open while using the page.
echo.
where py >nul 2>nul
if %errorlevel%==0 (
  start "" /b py -m http.server 4173 --bind 127.0.0.1
) else (
  start "" /b python -m http.server 4173 --bind 127.0.0.1
)
timeout /t 2 >nul
start "" http://127.0.0.1:4173/
