@echo off
rem HTTPS(Caddy)를 작업 스케줄러에 등록한다 - 부팅하면 로그인 없이 켜지고, 창이 없어 닫히지 않으며, 꺼지면 5분 안에 다시 켜진다.
rem   자동 복구(caddy-watch.ps1)도 함께 등록한다 - 켜진 채 인증서 갱신이 멈추면 다시 켠다. 이미 설치했어도 다시 실행하면 Caddy 를 껐다 켠다.
rem   관리자 권한이 필요하다 - 아니면 스스로 관리자 권한으로 다시 연다("예" 누르기).
rem   실제 일은 caddy-task.ps1 이 한다.
set "HERE=%~dp0"
set "SELF=%~f0"
chcp 65001 > nul
title HTTPS 자동 실행 설치
cd /d "%HERE%"
net session > nul 2> nul
if errorlevel 1 (
  echo.
  echo  관리자 권한으로 다시 엽니다 - 뜨는 창에서 "예" 를 누르세요.
  powershell -NoProfile -Command "Start-Process -FilePath $env:SELF -Verb RunAs"
  exit /b
)
echo.
echo  HTTPS 자동 실행 설치
echo.
rem 창으로 돌던 Caddy 는 창째 닫는다(빈 창이 남지 않게)
taskkill /f /fi "WINDOWTITLE eq HTTPS (Caddy)*" > nul 2> nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%HERE%caddy-task.ps1" install
echo.
echo  끝났습니다. 앞으로 서버.bat 은 HTTPS 창을 따로 띄우지 않습니다.
echo  절전 모드에 들어가면 이것도 멈춥니다 - 서버 PC 는 "절전 안 함" 으로 두세요.
echo  되돌리려면 https자동실행-해제.bat
echo.
pause
