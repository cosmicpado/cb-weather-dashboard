# 충북소방 기상정보 통합플랫폼 — HTTPS(Caddy) 자동 복구.
#   작업 스케줄러 cbweather-caddy-watch(SYSTEM)가 5분마다 부른다. https자동실행-설치.bat(caddy-task.ps1)이 함께 등록한다.
#   판단만 보려면(아무것도 바꾸지 않음):  powershell -ExecutionPolicy Bypass -File tools\caddy\caddy-watch.ps1 -DryRun
#
# 왜 — 2026-12-24 Caddy 가 켜진 채 인증서 갱신을 멈췄다(만료 27시간 전에 관리자 화면 경고로 알아챔).
#   갱신을 마치고 잠금 파일(cert\locks\*.lock)을 지우는 순간이 Caddy 자신의 잠금 고쳐 쓰기(5초마다)나 백신 검사와 겹쳐
#   Windows 가 삭제를 거부했다. 남은 잠금을 Caddy 가 계속 고쳐 쓰며 자기 자신을 기다려, 다시 켜기 전에는 갱신을 못 했다.
#   cbweather-caddy 작업의 5분 점검은 Caddy 가 꺼졌을 때만 켜므로, 켜진 채 멈춘 것은 못 잡는다.
#
# 보는 것 — Caddy 가 켜져 있고 켠 지 10분이 지났을 때만(꺼져 있으면 cbweather-caddy 작업이 5분 안에 켠다)
#   ① 잠금: 만든 지 30분이 넘었는데 아직 고쳐 쓰이는 잠금 파일이 있으면 다시 켠다. 보통 갱신은 몇 초 만에 잠금을 푼다.
#   ② 인증서: 남은 시간이 수명의 30%(6일짜리는 약 48시간) 아래면 다시 켠다. 원인을 모르는 멈춤까지 받치는 그물이다.
#      Caddy 는 보통 수명의 절반(늦어도 1/3)이 남았을 때 갱신한다. 관리자 화면 경고와 같은 기준이다.
#   다시 켜기 — Caddy 를 끄고, 남은 잠금 파일을 지우고(끈 뒤라 안전), cbweather-caddy 작업으로 켠다. 켜지면 Caddy 가 바로 갱신한다.
#   자주 켜지 않는다 — 다시 켠 지 30분 안에는 ①로, 3시간 안에는 ②로 또 켜지 않는다.
#   다시 켠 일은 logs\caddy-watch.log 에, 마지막 점검과 다시 켠 시각은 logs\caddy-watch.json 에 남긴다(관리자 화면이 읽는다).
#   이 파일은 UTF-8(BOM) 으로 저장한다 — Windows PowerShell 5.1 은 BOM 이 없으면 한글을 깨뜨려 읽는다.
param([switch]$DryRun)

$Task      = 'cbweather-caddy'
$Dir       = $PSScriptRoot
$LockDir   = Join-Path $Dir 'cert\locks'
$CertDir   = Join-Path $Dir 'cert\certificates'
$LogDir    = Join-Path $Dir 'logs'
$LogFile   = Join-Path $LogDir 'caddy-watch.log'
$StateFile = Join-Path $LogDir 'caddy-watch.json'
$Grace     = [TimeSpan]::FromMinutes(10)   # 켠 지 이만큼은 건드리지 않는다(켜자마자 하는 갱신을 기다린다)
$LockAge   = [TimeSpan]::FromMinutes(30)   # 잠금을 이보다 오래 쥐고 있으면 멈춘 것
$LockLive  = [TimeSpan]::FromMinutes(2)    # 이 안에 고쳐 쓰였으면 아직 누가 쥐고 있는 잠금(Caddy 는 5초마다 고쳐 쓴다)
$CertRatio = 0.3                           # 남은 시간이 수명의 이 비율 아래면 갱신이 늦은 것(tools\cert_status.py WARN_RATIO 와 같게)
$CoolLock  = [TimeSpan]::FromMinutes(30)
$CoolCert  = [TimeSpan]::FromHours(3)      # Let's Encrypt 가 멈춘 날에도 몇 분마다 껐다 켜지 않게
$Inv       = [Globalization.CultureInfo]::InvariantCulture
$Utf8      = New-Object System.Text.UTF8Encoding($false)

function Format-Span([TimeSpan]$Span) {
    $m = [int][Math]::Floor([Math]::Abs($Span.TotalMinutes))
    $h = [int][Math]::Floor($m / 60)
    $d = [int][Math]::Floor($h / 24)
    if ($d) { return "$($d)일 $($h % 24)시간" }
    if ($h) { return "$($h)시간 $($m % 60)분" }
    return "$($m)분"
}

function Format-Local([DateTime]$Utc) {
    return $Utc.ToLocalTime().ToString("yyyy-MM-dd'T'HH':'mm':'sszzz", $Inv)
}

# Caddy 가 쓰거나 지우는 것을 막지 않게 열어 읽는다 — 읽는 동안 Caddy 가 지우려 해도 그대로 지워진다(FileShare.Delete)
function Read-Shared([string]$Path) {
    try {
        $fs = [IO.File]::Open($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]'ReadWrite, Delete')
    } catch { return $null }
    try { return (New-Object IO.StreamReader($fs, $Utf8)).ReadToEnd() } catch { return $null } finally { $fs.Dispose() }
}

# Go 가 쓴 시각(예: 2026-12-24T21:47:38.123456789+09:00) → UTC. .NET 은 소수점 아래 7자리까지만 읽는다
function ConvertFrom-IsoTime([string]$Text) {
    if (-not $Text) { return $null }
    $t = $Text -replace '(\.\d{7})\d+', '$1'
    $d = [DateTimeOffset]::MinValue
    if ([DateTimeOffset]::TryParse($t, $Inv, [Globalization.DateTimeStyles]::None, [ref]$d)) { return $d.UtcDateTime }
    return $null
}

# 잠금 파일 — 이름, 만든 시각(파일 안의 created), 마지막으로 고쳐 쓴 시각(updated, 없으면 파일 시각)
#   만든 시각을 파일의 '만든 날짜'로 보지 않는다: Windows 는 같은 이름 파일을 15초 안에 지웠다 다시 만들면 예전 날짜를 물려준다
function Get-Locks {
    foreach ($f in @(Get-ChildItem -LiteralPath $LockDir -Filter '*.lock' -File -ErrorAction SilentlyContinue)) {
        $txt = $null
        for ($i = 0; $i -lt 4; $i++) {             # Caddy 가 고쳐 쓰는 순간(비우고 다시 씀)에 읽으면 비어 있다
            $txt = Read-Shared $f.FullName
            if ($txt -and $txt -match '"created"') { break }
            Start-Sleep -Milliseconds 300
        }
        $created = $null
        $updated = $null
        if ($txt -match '"created"\s*:\s*"([^"]+)"') { $created = ConvertFrom-IsoTime $Matches[1] }
        if ($txt -match '"updated"\s*:\s*"([^"]+)"') { $updated = ConvertFrom-IsoTime $Matches[1] }
        if (-not $updated) { $updated = $f.LastWriteTimeUtc }
        [pscustomobject]@{ Name = $f.Name; Created = $created; Updated = $updated }
    }
}

# Caddyfile 에서 # 로 막지 않은 첫 사이트 주소 — tools\live_local.py 의 caddy_host() 와 같은 규칙
function Get-SiteHost {
    $cfg = Join-Path $Dir 'Caddyfile'
    if (-not (Test-Path -LiteralPath $cfg)) { return '' }
    foreach ($ln in [IO.File]::ReadAllLines($cfg, $Utf8)) {
        $t = ($ln -split '#', 2)[0].Trim()
        if ($t.EndsWith('{') -and $t -ne '{' -and -not $t.StartsWith('(') -and $ln.Length -and -not [char]::IsWhiteSpace($ln[0])) {
            $h = ($t.Substring(0, $t.Length - 1).Trim() -split ',')[0].Trim()
            return ($h -replace '^https?://', '').TrimEnd('/')
        }
    }
    return ''
}

# 그 주소의 인증서(cert\certificates\<발급처>\<주소>\<주소>.crt) 중 가장 늦게 끝나는 것 — 발급, 만료 시각(UTC)
function Get-Cert([string]$SiteHost) {
    if (-not $SiteHost) { return $null }
    $best = $null
    foreach ($p in @(Get-ChildItem -LiteralPath $CertDir -Directory -ErrorAction SilentlyContinue)) {
        $crt = Join-Path (Join-Path $p.FullName $SiteHost) "$SiteHost.crt"
        if (-not (Test-Path -LiteralPath $crt)) { continue }
        try {
            $pem = [IO.File]::ReadAllText($crt)
            if (-not ($pem -match '-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----')) { continue }
            $x =[Security.Cryptography.X509Certificates.X509Certificate2]::new([Convert]::FromBase64String(($Matches[1] -replace '\s', '')))
            $c = [pscustomobject]@{ NotBefore = $x.NotBefore.ToUniversalTime(); NotAfter = $x.NotAfter.ToUniversalTime() }
            if (-not $best -or $c.NotAfter -gt $best.NotAfter) { $best = $c }
        } catch { }
    }
    return $best
}

# 켜져 있는 Caddy 중 가장 먼저 켠 시각(UTC). 꺼져 있으면 $null
function Get-CaddyStart {
    $first = $null
    foreach ($p in @(Get-Process -Name caddy -ErrorAction SilentlyContinue)) {
        $t = [DateTime]::MinValue                    # 시작 시각을 못 읽으면(관리자 권한 없이 -DryRun) 오래전에 켠 것으로 본다
        try { $t = $p.StartTime.ToUniversalTime() } catch { }
        if ($null -eq $first -or $t -lt $first) { $first = $t }
    }
    return $first
}

# 판단 — 아무것도 바꾸지 않고 무엇을 할지만 돌려준다(시험하기 쉽게 따로 둔다). 시각은 모두 UTC
function Get-WatchDecision {
    param([DateTime]$Now, $CaddyStart, $Locks, $Cert, $LastRestart)
    $r = @{ Act = $false; Kind = ''; Reason = '정상' }
    if ($null -eq $CaddyStart) { $r.Reason = 'Caddy 꺼짐(cbweather-caddy 작업이 켠다)'; return $r }
    if (($Now - $CaddyStart) -lt $Grace) { $r.Reason = 'Caddy 를 켠 지 10분이 안 됨'; return $r }
    $since = [TimeSpan]::MaxValue
    if ($LastRestart) { $since = $Now - $LastRestart }

    $held = @($Locks | Where-Object { $_ -and $_.Created -and ($Now - $_.Created) -gt $LockAge -and ($Now - $_.Updated) -lt $LockLive } | Sort-Object Created)
    if ($held.Count) {
        $r.Kind = 'lock'
        $r.Reason = "잠금 파일 $($held[0].Name) 이 $(Format-Span ($Now - $held[0].Created)) 동안 풀리지 않음"
        if ($since -lt $CoolLock) { $r.Reason += ' - 다시 켠 지 30분이 안 돼 기다림'; return $r }
        $r.Act = $true
        return $r
    }

    if ($Cert) {
        $life = ($Cert.NotAfter - $Cert.NotBefore).TotalSeconds
        $left = ($Cert.NotAfter - $Now).TotalSeconds
        if ($life -gt 0 -and $left -lt $life * $CertRatio) {
            $r.Kind = 'cert'
            if ($left -le 0) { $r.Reason = "인증서가 만료됨($(Format-Span ([TimeSpan]::FromSeconds(-$left))) 지남)" }
            else { $r.Reason = "인증서가 $(Format-Span ([TimeSpan]::FromSeconds($left))) 남음(수명의 $([int][Math]::Round(100 * $left / $life))%) - 갱신이 늦어짐" }
            if ($since -lt $CoolCert) { $r.Reason += ' - 다시 켠 지 3시간이 안 돼 기다림'; return $r }
            $r.Act = $true
            return $r
        }
    }
    return $r
}

function Write-WatchLog([string]$Msg) {
    $line = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss', $Inv) + '  ' + $Msg
    if ($DryRun) { Write-Host "  (기록 안 함) $line"; return }
    try {
        New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
        if ((Test-Path -LiteralPath $LogFile) -and (Get-Item -LiteralPath $LogFile).Length -gt 512KB) {
            [IO.File]::WriteAllLines($LogFile, [string[]](Get-Content -LiteralPath $LogFile -Tail 300 -Encoding UTF8), $Utf8)
        }
        [IO.File]::AppendAllText($LogFile, $line + "`r`n", $Utf8)
    } catch { }
}

function Restart-Caddy([string]$Reason) {
    Write-WatchLog "Caddy 를 다시 켭니다 - $Reason"
    Stop-ScheduledTask -TaskName $Task -ErrorAction SilentlyContinue
    Get-Process -Name caddy -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    for ($i = 0; $i -lt 20 -and @(Get-Process -Name caddy -ErrorAction SilentlyContinue).Count; $i++) { Start-Sleep -Milliseconds 500 }

    # 껐으니 잠금을 쥔 쪽이 없다 → 남은 잠금 파일을 지운다(백신이 잠깐 붙잡고 있으면 몇 번 더 해 본다)
    $stuck = @()
    foreach ($f in @(Get-ChildItem -LiteralPath $LockDir -Filter '*.lock' -File -ErrorAction SilentlyContinue)) {
        $gone = $false
        for ($i = 0; $i -lt 10 -and -not $gone; $i++) {
            try { Remove-Item -LiteralPath $f.FullName -Force -ErrorAction Stop; $gone = $true } catch { Start-Sleep -Milliseconds 500 }
        }
        if (-not $gone) { $stuck += $f.Name }
    }
    if ($stuck.Count) { Write-WatchLog "  잠금 파일을 지우지 못했습니다($($stuck -join ', ')). 새 Caddy 가 오래된 잠금으로 보고 10초 뒤 지웁니다." }

    # 방금 끈 작업이 아직 '실행 중'으로 남아 있으면 켜기 요청이 무시되므로, 켜졌는지 보며 몇 번 더
    for ($i = 0; $i -lt 3 -and -not @(Get-Process -Name caddy -ErrorAction SilentlyContinue).Count; $i++) {
        Start-ScheduledTask -TaskName $Task -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 5
    }
    if (@(Get-Process -Name caddy -ErrorAction SilentlyContinue).Count) { Write-WatchLog '  다시 켜졌습니다. 갱신 결과는 caddy.log 에 남습니다.' }
    else { Write-WatchLog '  아직 꺼져 있습니다. cbweather-caddy 작업이 5분 안에 다시 켭니다.' }
}

function Invoke-Watch {
    $now = [DateTime]::UtcNow
    if (-not (Get-ScheduledTask -TaskName $Task -ErrorAction SilentlyContinue)) {
        # 창(https켜기.bat)으로 돌릴 때는 다시 켤 방법이 없으니 아무것도 하지 않는다
        if ($DryRun) { Write-Host "  $Task 작업이 없습니다. 자동 실행이 아니면 자동 복구도 하지 않습니다." }
        return
    }
    $state = $null
    try { $state = Read-Shared $StateFile | ConvertFrom-Json } catch { }
    $last = $null
    if ($state -and $state.restarted) { $last = ConvertFrom-IsoTime ([string]$state.restarted) }
    $site  = Get-SiteHost
    $cert  = Get-Cert $site
    $locks = @(Get-Locks)
    $start = Get-CaddyStart
    $d = Get-WatchDecision -Now $now -CaddyStart $start -Locks $locks -Cert $cert -LastRestart $last

    if ($DryRun) {
        $lt = { param($u) if ($u) { $u.ToLocalTime().ToString('yyyy-MM-dd HH:mm:ss', $Inv) } else { '-' } }
        Write-Host ''
        Write-Host "  사이트 주소   $(if ($site) { $site } else { '(Caddyfile 에서 못 찾음)' })"
        if ($cert) { Write-Host "  인증서        $(& $lt $cert.NotAfter) 만료, $(Format-Span ($cert.NotAfter - $now)) 남음(수명 $(Format-Span ($cert.NotAfter - $cert.NotBefore)))" }
        else { Write-Host '  인증서        (못 찾음)' }
        Write-Host "  Caddy         $(if ($null -eq $start) { '꺼짐' } elseif ($start -eq [DateTime]::MinValue) { '켜짐(켠 시각은 관리자 권한이 있어야 보임)' } else { "켜짐, $(& $lt $start) 부터" })"
        if ($locks.Count) { foreach ($l in $locks) { Write-Host "  잠금 파일     $($l.Name), $(& $lt $l.Created) 에 만듦, $(Format-Span ($now - $l.Updated)) 전에 고쳐 씀" } }
        else { Write-Host '  잠금 파일     없음' }
        Write-Host "  마지막 자동 복구  $(& $lt $last)"
        Write-Host ''
        Write-Host "  판단: $(if ($d.Act) { '다시 켭니다' } else { '그대로 둡니다' }) - $($d.Reason)"
        return
    }

    $out = [ordered]@{ checked = (Format-Local $now); note = $d.Reason; restarted = $null; reason = $null }
    if ($state) { $out.restarted = $state.restarted; $out.reason = $state.reason }
    if ($d.Act) {
        Restart-Caddy $d.Reason
        $out.restarted = Format-Local ([DateTime]::UtcNow)
        $out.reason = $d.Reason
    }
    try {
        New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
        [IO.File]::WriteAllText($StateFile, ($out | ConvertTo-Json -Compress), $Utf8)
    } catch { }
}

# 점(.)으로 불러들이면(시험할 때) 함수만 만들고 실제 점검은 하지 않는다
if ($MyInvocation.InvocationName -ne '.') {
    try { Invoke-Watch } catch { Write-WatchLog "점검 중 오류: $($_.Exception.Message)" }
}
