@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 책갈피 OCR 웹 앱을 시작합니다...
start "" http://localhost:4173
node server.mjs
pause
