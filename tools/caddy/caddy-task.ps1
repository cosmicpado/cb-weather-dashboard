# 충북소방 기상정보 통합플랫폼 — Caddy(HTTPS)를 작업 스케줄러에 등록/해제한다.
#   https자동실행-설치.bat · https자동실행-해제.bat 이 관리자 권한으로 이 파일을 부른다(직접 실행할 일은 없다).
#
# 왜 — 인증서가 6일짜리라 Caddy 가 2일 남짓만 꺼져 있어도 만료된다(2026-12 두 주 동안 되풀이).
#   창(https켜기.bat)으로 돌리면 재부팅·창 닫기·창 안 클릭(빠른 편집으로 멈춤)에 약하다.
#   작업 스케줄러(SYSTEM 계정)로 돌리면
#     · 부팅하면 로그인하지 않아도 켜진다
#     · 창이 없어 닫히거나 클릭으로 멈추지 않는다
#     · 5분마다 살아 있는지 보고, 꺼져 있으면 다시 켠다(이미 돌고 있으면 그대로 둔다)
#     · --watch : Caddyfile 이 바뀌면 끄지 않고 스스로 다시 읽는다(업데이트.bat 이 껐다 켤 필요가 없다)
#   자동 복구(cbweather-caddy-watch, caddy-watch.ps1, 2026-12-27)도 함께 등록한다 — 켜진 채 갱신이 멈춘 Caddy 를 5분마다 보고 다시 켠다
#     (2026-12-24 갱신 잠금 파일이 지워지지 않고 남아, Caddy 가 켜진 채 사흘 가까이 갱신을 못 했다).
#   이 파일은 UTF-8(BOM) 으로 저장한다 — Windows PowerShell 5.1 은 BOM 이 없으면 한글을 깨뜨려 읽는다.
param([ValidateSet('install', 'uninstall')][string]$Mode = 'install')

$TaskName = 'cbweather-caddy'
$WatchName = 'cbweather-caddy-watch'
$Dir = $PSScriptRoot
$Exe = Join-Path $Dir 'caddy.exe'
$Cfg = Join-Path $Dir 'Caddyfile'
$Watch = Join-Path $Dir 'caddy-watch.ps1'
Set-Location $Dir

function Stop-Caddy {
    Get-Process caddy -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 2
    # 껐으니 잠금을 쥔 쪽이 없다 — 남은 갱신 잠금 파일을 지워, 새로 켠 Caddy 가 기다리지 않고 바로 갱신하게
    Get-ChildItem -LiteralPath (Join-Path $Dir 'cert\locks') -Filter '*.lock' -File -ErrorAction SilentlyContinue |
        Remove-Item -Force -ErrorAction SilentlyContinue
}

if ($Mode -eq 'uninstall') {
    if (Get-ScheduledTask -TaskName $WatchName -ErrorAction SilentlyContinue) {
        Unregister-ScheduledTask -TaskName $WatchName -Confirm:$false
    }
    if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
        Write-Host '  작업 스케줄러에서 지웠습니다(자동 실행, 자동 복구).'
    } else {
        Write-Host '  등록되어 있지 않습니다.'
    }
    Stop-Caddy
    Write-Host '  Caddy 를 껐습니다. 이제 서버.bat 을 켜면 예전처럼 "HTTPS (Caddy)" 창으로 돕니다.'
    exit 0
}

if (-not (Test-Path $Exe)) {
    Write-Host "  caddy.exe 가 없습니다: $Exe"
    Write-Host '  https://caddyserver.com/download 에서 Windows amd64 를 받아 이 폴더에 caddy.exe 이름으로 넣으세요.'
    exit 1
}

# 인증서 보관 위치 — 예전에는 이 사용자의 %AppData%\Caddy 였고 SYSTEM 계정은 그곳을 보지 못한다.
#   Caddyfile 의 'storage file_system cert' (= 이 폴더의 cert) 로 옮겨 두어 인증서를 새로 받지 않게 한다.
$old = Join-Path $env:APPDATA 'Caddy'
$new = Join-Path $Dir 'cert'
if ((Test-Path (Join-Path $old 'certificates')) -and -not (Test-Path (Join-Path $new 'certificates'))) {
    New-Item -ItemType Directory -Force -Path $new | Out-Null
    Copy-Item -Path (Join-Path $old '*') -Destination $new -Recurse -Force
    Write-Host "  예전 인증서를 옮겼습니다: $old -> $new"
}

Write-Host '  Caddyfile 을 검사합니다'
& $Exe validate --config $Cfg --adapter caddyfile *> $null
if ($LASTEXITCODE -ne 0) {
    Write-Host '  Caddyfile 에 문제가 있어 등록하지 않았습니다. 아래 명령으로 내용을 보세요:'
    Write-Host "    `"$Exe`" validate --config `"$Cfg`" --adapter caddyfile"
    exit 1
}

# 창으로 돌던 Caddy 를 끈다(같은 443 포트를 두 개가 잡을 수 없다)
Stop-Caddy

$action = New-ScheduledTaskAction -Execute $Exe -Argument "run --config `"$Cfg`" --adapter caddyfile --watch" -WorkingDirectory $Dir
$boot = New-ScheduledTaskTrigger -AtStartup
$check = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
# 실행 시간 제한 없음(기본 72시간이면 사흘마다 강제로 꺼진다) · 이미 돌고 있으면 새로 켜지 않음 · 배터리여도 계속 · 보통 우선순위
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -Priority 4
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger @($boot, $check) -Settings $settings `
    -Principal $principal -Description '충북소방 기상정보 통합플랫폼 HTTPS(Caddy) - tools\caddy\https자동실행-설치.bat 으로 등록' -Force | Out-Null
Write-Host "  작업 스케줄러에 등록했습니다: $TaskName"

# 자동 복구 — 5분마다 caddy-watch.ps1 이 켜진 채 갱신이 멈춘 Caddy 를 찾아 다시 켠다. 한 번에 3분 넘게 돌면 끊는다
if (Test-Path $Watch) {
    $wAction = New-ScheduledTaskAction -Execute 'powershell.exe' `
        -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$Watch`"" -WorkingDirectory $Dir
    $wTrigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(3) -RepetitionInterval (New-TimeSpan -Minutes 5)
    $wSettings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 3) -MultipleInstances IgnoreNew `
        -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -Priority 4
    Register-ScheduledTask -TaskName $WatchName -Action $wAction -Trigger $wTrigger -Settings $wSettings `
        -Principal $principal -Description '충북소방 기상정보 통합플랫폼 HTTPS 자동 복구 - 켜진 채 인증서 갱신이 멈춘 Caddy 를 다시 켠다(tools\caddy\caddy-watch.ps1)' -Force | Out-Null
    Write-Host "  자동 복구를 등록했습니다: $WatchName (5분마다 점검, 기록은 logs\caddy-watch.log)"
} else {
    Write-Host "  caddy-watch.ps1 이 없어 자동 복구는 등록하지 않았습니다. 업데이트.bat 으로 새 코드를 받은 뒤 다시 실행하세요."
}

Start-ScheduledTask -TaskName $TaskName
Start-Sleep -Seconds 8
if (Get-Process caddy -ErrorAction SilentlyContinue) {
    Write-Host '  Caddy 가 창 없이 켜졌습니다.'
} else {
    Write-Host '  Caddy 가 켜지지 않았습니다 - 아래 기록(logs\caddy.log)을 확인하세요.'
}
$log = Join-Path $Dir 'logs\caddy.log'
if (Test-Path $log) {
    Write-Host ''
    Write-Host '  ── logs\caddy.log 마지막 15줄 ──'
    Get-Content $log -Tail 15 -Encoding UTF8 | ForEach-Object { Write-Host "  $_" }
}
