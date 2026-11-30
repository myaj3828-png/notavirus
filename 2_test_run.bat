@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 정말바이러스아닙니다 - 미리 실행
where npm >nul 2>nul
if errorlevel 1 goto nonode
if not exist node_modules call npm install
call npm start
exit /b

:nonode
echo [!] Node.js 가 설치되어 있지 않아요. https://nodejs.org 에서 LTS 버전을 설치해 주세요.
start "" https://nodejs.org
pause
