@echo off
rem 이 파일이 있는 폴더 — chcp 로 글자판을 바꾸기 전에 먼저 잡아 둔다(바꾼 뒤에 읽으면 한글 경로가 꼬일 때가 있다)
set "HERE=%~dp0"
chcp 65001 > nul
title 상황판 서버 (이 PC + 다른 PC 접속)
cd /d "%HERE%"
if not exist "%HERE%tools\live_local.py" goto :nofolder
echo.
echo  상황판 서버 - 이 PC 가 직접 API 로 5분마다 데이터를 모읍니다. (.env 의 API 키 필요)
echo    이 PC 에서   : http://localhost:8000/종합.html
echo  이 창을 닫으면 서버가 멈춥니다.
echo.
rem 다른 PC 접속 — HTTPS(Caddy, tools\caddy\caddy.exe)가 있으면 바깥·행정망은 모두 Caddy(443)로 들어오고
rem   이 서버(8000)는 이 PC 안에서만 받는다(8000 을 밖에 열어 둘 이유가 없다 — 2026-11-18 보안 점검).
rem   Caddy 가 없을 때만 8000 을 다른 PC 에 연다(--lan).
rem   tools\caddy\https자동실행-설치.bat 으로 작업 스케줄러에 등록했으면 HTTPS 는 그쪽이 창 없이 켜 두므로 창을 띄우지 않는다.
set "NET_OPT=--lan"
set "CADDY_TASK=0"
schtasks /query /tn cbweather-caddy > nul 2> nul && set "CADDY_TASK=1"
if exist "%HERE%tools\caddy\caddy.exe" (
  if "%CADDY_TASK%"=="0" (
    tasklist /fi "imagename eq caddy.exe" 2> nul | find /i "caddy.exe" > nul || start "HTTPS (Caddy)" /min "%HERE%tools\caddy\https켜기.bat"
  )
  set "NET_OPT="
  if "%CADDY_TASK%"=="1" (echo  HTTPS 는 작업 스케줄러가 창 없이 켜 두고 있습니다 - 꺼져도 5분 안에 다시 켜집니다.) else (echo  HTTPS 도 같이 켜졌습니다 - 작업 표시줄의 "HTTPS (Caddy)" 창. 닫으면 HTTPS 만 꺼집니다.)
  echo  다른 PC 는 https 주소로 들어옵니다^(이 서버 8000 은 이 PC 안에서만^).
  echo.
) else (
  echo  다른 PC 에서 : http://이 PC IP:8000/종합.html  ^(실제 주소는 아래에 표시 · 처음 실행 때 방화벽 창이 뜨면 "허용"^)
  echo.
)
set PYTHONUTF8=1
python "%HERE%tools\live_local.py" --port 8000 --collect %NET_OPT%
pause
exit /b

:nofolder
echo.
echo  상황판 폴더를 찾지 못했습니다.
echo    이 파일 위치 : %HERE%
echo    지금 폴더    : %CD%
echo  서버.bat 은 상황판 소스 폴더(tools 폴더가 있는 곳) 안에서 실행해야 합니다.
echo  바탕화면에서 켜고 싶으면 서버.bat 을 복사하지 말고, 오른쪽 클릭 - "바로 가기 만들기" 로 만든 것을 옮기세요.
echo.
pause
