@echo off
rem 작업 스케줄러에 등록한 HTTPS(Caddy)와 자동 복구를 지운다 - 다시 예전처럼 서버.bat 이 "HTTPS (Caddy)" 창으로 켠다.
rem   관리자 권한이 필요하다 - 아니면 스스로 관리자 권한으로 다시 연다("예" 누르기).
rem   실제 일은 caddy-task.ps1 이 한다.
set "HERE=%~dp0"
set "SELF=%~f0"
chcp 65001 > nul
title HTTPS 자동 실행 해제
cd /d "%HERE%"
net session > nul 2> nul
if errorlevel 1 (
  echo.
  echo  관리자 권한으로 다시 엽니다 - 뜨는 창에서 "예" 를 누르세요.
  powershell -NoProfile -Command "Start-Process -FilePath $env:SELF -Verb RunAs"
  exit /b
)
echo.
echo  HTTPS 자동 실행 해제
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%HERE%caddy-task.ps1" uninstall
echo.
pause
