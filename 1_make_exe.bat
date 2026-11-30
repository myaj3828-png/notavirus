@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 정말바이러스아닙니다 - exe 만들기
where npm >nul 2>nul
if errorlevel 1 goto nonode
echo.
echo [1/2] 필요한 부품을 내려받는 중이에요. 처음엔 몇 분 걸려요...
echo.
call npm install
if errorlevel 1 goto fail
echo.
echo [2/2] exe 만드는 중이에요...
echo.
call npm run dist
if errorlevel 1 goto fail
echo.
echo 완료! dist 폴더를 열게요.
start "" "%~dp0dist"
pause
exit /b

:nonode
echo.
echo [!] Node.js 가 설치되어 있지 않아요.
echo     열리는 사이트에서 LTS 버전을 설치한 뒤, 이 파일을 다시 실행해 주세요.
start "" https://nodejs.org
pause
exit /b

:fail
echo.
echo [!] 문제가 생겼어요. 위에 나온 오류 글씨를 캡처해서 보내 주세요.
echo     "Cannot create symbolic link" 오류라면, 이 파일을 마우스 오른쪽 버튼으로 눌러
echo     "관리자 권한으로 실행" 으로 다시 실행해 보세요.
pause
