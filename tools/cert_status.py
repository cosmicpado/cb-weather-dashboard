"""HTTPS 인증서 상태 — 관리자 화면 맨 위 '인증서' 줄(/api/cert).

Caddy 가 받아 둔 인증서 파일(tools/caddy/cert/certificates/…/*.crt, 예전 위치 %AppData%\\Caddy 도 본다)을 직접 읽어
만료 시각을 알려 준다. 6일짜리(shortlived) 인증서는 Caddy 가 2일 남짓만 갱신을 못 해도 만료되므로(2026-12 두 주 동안 되풀이)
만료 전에 관리자가 알아챌 수 있게 한다.

  경고 기준 — 남은 시간이 인증서 수명의 30% 아래: Caddy 는 보통 수명의 절반(늦어도 1/3)이 남았을 때 갱신하므로,
             여기까지 내려왔으면 갱신이 늦어지고 있는 것. 6일짜리는 약 48시간, 90일짜리는 약 27일 남았을 때.
  자동 복구 — 자동 실행이면 caddy-watch.ps1(작업 cbweather-caddy-watch)이 5분마다 점검해 logs/caddy-watch.json 에
             마지막 점검·다시 켠 시각을 남긴다. 켜져 있는지, 최근 일주일 안에 다시 켠 적이 있는지 함께 알려 준다.
  패키지 없이 — 인증서(DER)에서 유효 기간만 읽는다.
"""
import base64
import json
import os
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CADDY = ROOT / 'tools' / 'caddy'
TASK = 'cbweather-caddy'                   # https자동실행-설치.bat 이 등록하는 작업 이름(caddy-task.ps1)
WATCH_TASK = 'cbweather-caddy-watch'       # 같은 설치가 함께 등록하는 자동 복구(caddy-watch.ps1, 2026-12-27)
WARN_RATIO = 0.3                           # caddy-watch.ps1 의 $CertRatio 와 같게(경고가 뜨면 자동 복구가 다시 켠다)


def _tlv(b, i):
    """DER 한 칸: (태그, 내용 시작, 내용 끝)."""
    tag, n = b[i], b[i + 1]
    i += 2
    if n & 0x80:
        k = n & 0x7f
        n = int.from_bytes(b[i:i + k], 'big')
        i += k
    return tag, i, i + n


def _time(b, tag, s, e):
    t = b[s:e].decode('ascii').rstrip('Z')
    if tag == 0x17:                            # UTCTime YYMMDDHHMMSS
        t = ('19' if int(t[:2]) >= 50 else '20') + t
    return datetime.strptime(t[:14], '%Y%m%d%H%M%S').replace(tzinfo=timezone.utc)


def validity(der):
    """X.509 인증서(DER) → (발급 시각, 만료 시각) UTC."""
    _, s, _ = _tlv(der, 0)                     # Certificate
    _, i, _ = _tlv(der, s)                     # tbsCertificate
    tag, _, e = _tlv(der, i)
    if tag == 0xa0:                            # [0] version
        i = e
    for _ in range(3):                         # serialNumber · signature · issuer
        i = _tlv(der, i)[2]
    _, i, _ = _tlv(der, i)                     # validity
    t1, s1, e1 = _tlv(der, i)
    t2, s2, e2 = _tlv(der, e1)
    return _time(der, t1, s1, e1), _time(der, t2, s2, e2)


def read_pem(path):
    m = re.search(r'-----BEGIN CERTIFICATE-----(.+?)-----END CERTIFICATE-----',
                  path.read_text(encoding='ascii', errors='ignore'), re.S)
    return base64.b64decode(''.join(m.group(1).split())) if m else None


def _cert_dirs():
    yield CADDY / 'cert' / 'certificates'
    if os.environ.get('APPDATA'):
        yield Path(os.environ['APPDATA']) / 'Caddy' / 'certificates'


def certs():
    """사이트별(폴더 이름 = 주소) 가장 늦게 만료되는 인증서 하나씩. 처음 찾은 보관 위치만 쓴다."""
    for d in _cert_dirs():
        best = {}
        for p in d.glob('*/*/*.crt'):          # certificates/<발급처>/<주소>/<주소>.crt
            try:
                der = read_pem(p)
                if not der:
                    continue
                nb, na = validity(der)
            except (OSError, ValueError, IndexError, UnicodeDecodeError):
                continue
            name = p.parent.name
            if name not in best or na > best[name][1]:
                best[name] = (nb, na)
        if best:
            return best
    return {}


def _run(cmd):
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=10,
                              creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    except (OSError, subprocess.SubprocessError):
        return None


def caddy_running():
    if sys.platform == 'win32':
        r = _run(['tasklist', '/fi', 'imagename eq caddy.exe', '/nh'])
        return None if r is None else 'caddy.exe' in r.stdout.lower()
    r = _run(['pgrep', '-x', 'caddy'])
    return None if r is None else r.returncode == 0


def task_installed(name=TASK):
    if sys.platform != 'win32':
        return None
    r = _run(['schtasks', '/query', '/tn', name])
    return None if r is None else r.returncode == 0


def watch_state():
    """자동 복구가 남긴 기록(logs/caddy-watch.json) — checked(마지막 점검), restarted(마지막으로 다시 켠 시각), reason."""
    try:
        j = json.loads((CADDY / 'logs' / 'caddy-watch.json').read_text(encoding='utf-8-sig'))
    except (OSError, ValueError):
        return {}
    return j if isinstance(j, dict) else {}


def _when(s):
    """'2026-12-27T10:05:00+09:00' → 시간대 있는 시각. 없거나 못 읽으면 None."""
    try:
        t = datetime.fromisoformat(str(s))
    except (TypeError, ValueError):
        return None
    return t if t.tzinfo else t.astimezone()


def status(host=''):
    """관리자 화면에 줄 내용. Caddy 를 쓰지 않는 서버(caddy.exe·Caddyfile 없음)면 used=False — 화면은 아무것도 띄우지 않는다."""
    used = (CADDY / 'caddy.exe').exists() or (CADDY / 'caddy').exists()
    if not used:
        return {'ok': True, 'used': False}
    now = datetime.now(timezone.utc)
    found = certs()
    name = host if host in found else (sorted(found, key=lambda k: found[k][1])[0] if found else '')
    out = {'ok': True, 'used': True, 'host': host, 'running': caddy_running(), 'task': task_installed(),
           'watch': task_installed(WATCH_TASK)}
    if out['watch']:
        st = watch_state()
        checked, restarted = _when(st.get('checked')), _when(st.get('restarted'))
        # 5분마다 남기는 점검 기록이 20분 넘게 없으면 멈춘 것. 기록이 아예 없으면 None(등록하고 첫 점검 전, 3분)
        out['watch_ok'] = None if checked is None else now - checked < timedelta(minutes=20)
        if restarted and now - restarted < timedelta(days=7):
            out['watch_restarted'] = restarted.astimezone().strftime('%m-%d %H:%M')
            out['watch_reason'] = str(st.get('reason') or '')
    if not name:
        out['level'] = 'err'
        out['cert'] = None
        return out
    nb, na = found[name]
    life = max((na - nb).total_seconds(), 1)
    left = (na - now).total_seconds()
    loc = lambda t: t.astimezone().strftime('%Y-%m-%d %H:%M')
    out['cert'] = {'name': name, 'issued': loc(nb), 'expires': loc(na), 'left_s': int(left), 'life_s': int(life)}
    out['level'] = 'err' if left <= 0 else 'warn' if left < life * WARN_RATIO or out['running'] is False else 'ok'
    return out
