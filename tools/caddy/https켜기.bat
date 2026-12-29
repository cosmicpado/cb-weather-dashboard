@echo off
set "HERE=%~dp0"
chcp 65001 > nul
title HTTPS (Caddy) - 서버.bat 과 같이 켜 두세요
cd /d "%HERE%"
if not exist "%HERE%caddy.exe" (
  echo.
  echo  caddy.exe 가 없습니다. https://caddyserver.com/download 에서 Windows amd64 를 받아
  echo  이 폴더^(%HERE%^)에 caddy.exe 이름으로 넣으세요.
  echo.
  pause
  exit /b
)
rem 작업 스케줄러로 돌고 있으면(https자동실행-설치.bat) 창으로 또 켜지 않는다 - 443 을 둘이 잡을 수 없다
schtasks /query /tn cbweather-caddy > nul 2> nul
if not errorlevel 1 (
  echo.
  echo  HTTPS 는 작업 스케줄러^(cbweather-caddy^)가 창 없이 켜 두고 있습니다 - 이 창은 필요 없습니다.
  echo  창으로 돌리려면 https자동실행-해제.bat 을 먼저 실행하세요.
  echo.
  pause
  exit /b
)
rem 인증서 보관 위치를 이 폴더 cert 로 옮겼다(Caddyfile 'storage') - 예전 위치에 있던 인증서를 한 번 옮겨 와 새로 받지 않게
if not exist "%HERE%cert\certificates" if exist "%APPDATA%\Caddy\certificates" robocopy "%APPDATA%\Caddy" "%HERE%cert" /E /NFL /NDL /NJH /NJS /NP > nul
echo.
echo  HTTPS 중계 - Caddyfile 설정대로 443 으로 받아 서버.bat^(8000^)으로 넘깁니다.
echo  서버.bat 이 먼저 켜져 있어야 합니다. 이 창을 닫으면 HTTPS 가 꺼집니다.
echo.
"%HERE%caddy.exe" run --config "%HERE%Caddyfile" --adapter caddyfile
pause
