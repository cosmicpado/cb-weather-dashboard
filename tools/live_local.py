"""로컬에서 운영 데이터를 계속 받아 보기 — API 를 부르지 않고, 운영 서버가 5분마다 main 에 올리는 데이터를 가져온다.

    python tools/live_local.py              # 데이터 받기 + 웹서버 http://localhost:8765/종합.html
    python tools/live_local.py --port 8000  # 웹서버 포트 바꾸기
    python tools/live_local.py --no-serve   # 데이터만 받기(화면은 이미 띄운 다른 서버로 볼 때)
    python tools/live_local.py --lan        # 다른 PC 에서도 접속(내부망 배포) — http://<이 PC IP>:8000/
    python tools/live_local.py --collect    # 운영 서버를 거치지 않고 이 PC 가 직접 API 로 수집(5분마다)

- 1분마다 git fetch 로 origin/main 의 data.js · data-cctv.js · images/*.png 를 작업 폴더에 덮어쓴다
  (지금 브랜치·커밋·스테이지는 건드리지 않는다. 바뀐 데이터 파일은 커밋하지 말 것).
- --collect 면 대신 update_data.py --no-push 를 돌린다(.env 의 API 키 필요, GitHub 에는 올리지 않는다).
- 같은 프로세스가 작업 폴더를 웹서버로 띄운다. 화면은 60초마다 data.js 를 다시 읽어 자동 갱신된다.
- 내 코드(종합.html 등)는 그대로라, 고치는 중인 화면을 실시간 운영 데이터로 볼 수 있다.
"""
import argparse
import functools
import http.server
import json
import os
import subprocess
import sys
import threading
import time
from datetime import datetime
from pathlib import Path
from urllib.parse import unquote, quote

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
import feedback  # noqa: E402  — 의견 받기(/api/feedback)
import access_log  # noqa: E402  — 접속 기록(.data/access) · 관리자 화면 접속 통계(/api/access)
import cert_status  # noqa: E402  — HTTPS 인증서 만료 경고(/api/cert) · 관리자 화면 맨 위
FILES = ['data.js', 'data-cctv.js']

# 특보 통보문 한 장(PDF) — 기상청 사이트는 다른 주소의 화면이 PDF 를 읽어 가는 것(CORS)을 막아, 화면이 이미지로 그리려면
# 이 서버가 대신 받아 같은 주소로 내준다. 받을 수 있는 것은 기상청 통보문 PDF 이름 꼴 하나뿐(아무 주소나 대신 받지 않게)
import re as _re  # noqa: E402
_WRN_PDF_RE = _re.compile(r'^KTKO50_\d{12}_\d{2,3}_\d{1,3}$')
_WRN_PDF_CACHE = {}                            # 이름 → PDF 바이트(한 번 나온 통보문은 바뀌지 않는다) · 최근 30건만


def wrn_pdf(name):
    """기상청 특보 통보문 PDF 를 받아 돌려준다. 이름이 꼴에 안 맞거나 PDF 가 아직 없으면 None."""
    if not _WRN_PDF_RE.match(name or ''):
        return None
    if name in _WRN_PDF_CACHE:
        return _WRN_PDF_CACHE[name]
    import requests
    try:                                       # 사내망 HTTPS 검사(중간 인증서) — update_data.py 와 같게 Windows 인증서 저장소를 쓴다
        import truststore
        truststore.inject_into_ssl()
    except ImportError:
        pass
    url = f'https://www.weather.go.kr/w/repositary/xml/wrn/pdf/{name}.pdf'
    try:
        r = requests.get(url, headers={'User-Agent': 'Mozilla/5.0'}, timeout=15)
    except Exception:
        return None
    if r.status_code != 200 or not r.content.startswith(b'%PDF') or len(r.content) > 5_000_000:
        return None                            # 없으면 기상청은 200 + 안내 화면(HTML)을 준다 → 저장하지 않고 다음에 다시
    if len(_WRN_PDF_CACHE) >= 30:
        _WRN_PDF_CACHE.pop(next(iter(_WRN_PDF_CACHE)))
    _WRN_PDF_CACHE[name] = r.content
    return r.content
SERVE_EXT = {'.html', '.js', '.css', '.json', '.svg', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.woff', '.woff2'}
# Cloudflare _headers 와 같게 둔다. CSP 를 스크립트 출처까지 조이지 않는 이유는 _headers 주석 참고.
SECURITY_HEADERS = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Content-Security-Policy': "frame-ancestors 'self'; object-src 'none'; base-uri 'self'",
}


def git(*args):
    return subprocess.run(['git', *args], cwd=ROOT, capture_output=True)


def sync():
    if git('fetch', '-q', 'origin', 'main').returncode != 0:
        return '가져오기 실패(네트워크?) — 다음 회차에 다시'
    names = FILES + [n for n in git('ls-tree', '--name-only', 'origin/main', 'images/').stdout.decode().split() if n.endswith('.png')]
    changed = []
    for name in names:
        blob = git('show', f'origin/main:{name}')
        if blob.returncode != 0:
            continue
        path = ROOT / name
        if not path.exists() or path.read_bytes() != blob.stdout:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(blob.stdout)
            changed.append(name)
    stamp = git('log', '-1', '--format=%s', 'origin/main').stdout.decode('utf-8', 'replace').strip()
    return (f'갱신 {len(changed)}개' if changed else '변화 없음') + f' · 서버 최신 커밋: {stamp}'


def collect():
    t0 = time.time()
    r = subprocess.run([sys.executable, str(ROOT / 'tools' / 'update_data.py'), '--no-push'], cwd=ROOT,
                       capture_output=True, text=True, encoding='utf-8', errors='replace')
    if r.returncode != 0:
        tail = (r.stderr or r.stdout).strip().splitlines()[-3:]
        return '수집 실패 — ' + ' / '.join(tail)
    return f'직접 수집 완료 ({time.time() - t0:.0f}초)'


def radar():
    r = subprocess.run([sys.executable, str(ROOT / 'tools' / 'update_data.py'), '--radar-only'], cwd=ROOT,
                       capture_output=True, text=True, encoding='utf-8', errors='replace')
    out = (r.stdout or r.stderr).strip().splitlines()
    return (out[-1] if out else '레이더 결과 없음') if r.returncode == 0 else '레이더 실패 — ' + ' / '.join(out[-2:])


def loop(every, job=sync):
    """every 초 간격으로 job — 시작 시각 기준으로 맞춘다(2026-11-20). '끝나고 every 초 쉬기'였을 땐
    수집에 걸린 시간만큼 간격이 늘어 자료 시각이 조금씩 밀렸다. 수집이 every 보다 오래 걸리면 바로 다음 회차."""
    nxt = time.monotonic()
    while True:
        print(f'[{datetime.now():%H:%M:%S}] {job()}', flush=True)
        nxt += every
        now = time.monotonic()
        if nxt < now:
            nxt = now
        time.sleep(nxt - now)


# 짧은 주소(2026-11-12) — 주소창에 한글 파일 이름 대신. 화면의 short-url.js · Rocky nginx(setup-rocky.sh)와 같은 표
# 첫 화면(/)은 종합 현황(2026-11-18), 실시간 상황판은 /wall(예전 주소 /room 도 열린다). 대소문자는 가리지 않는다
SHORT = {'/': '/종합.html', '/map': '/종합.html', '/wall': '/상황실.html', '/room': '/상황실.html', '/watch': '/재해.html',
         '/admin': '/관리자.html', '/help': '/도움말.html'}


def short_to_file(raw):
    """짧은 주소면 실제 파일 주소(물음표 뒤는 그대로), 아니면 그대로."""
    base, q = (raw.split('?', 1) + [''])[:2]
    f = SHORT.get(base) or SHORT.get(base.lower())
    return (quote(f) + ('?' + q if q else '')) if f else raw


def allowed_path(raw):
    """화면에 필요한 파일만 내준다 — 운영 nginx(tools/server/setup-*.sh)와 같은 규칙.
    ⚠ 작업 폴더에는 .env(API 키)·.git·tools 가 함께 있다. --lan 이면 내부망 어디서나 받아 갈 수 있으므로
      빼면 안 된다(2026-11-06 점검에서 /.env 가 그대로 내려받아지는 것을 발견).
    Windows 는 '.env.'·'tools '·'.env::$DATA' 처럼 끝 글자가 달라도 같은 파일로 열어서 그런 모양도 막는다.
    '~' 도 막는다 — 드라이브에 짧은 이름(8.3)이 켜져 있으면 .data 가 DATA~1 로도 열려 점(.) 검사를 비켜 간다."""
    path = unquote(raw.split('?', 1)[0].split('#', 1)[0])      # 표준 처리기(translate_path)와 같은 방식으로 자른다
    if path.endswith('/') or any(c in path for c in '\\:\0~'):
        return False                                           # 폴더 목록 · 역슬래시 경로 · 대체 스트림 · 짧은 이름
    parts = [p for p in path.split('/') if p]
    if not parts or parts[-1] != parts[-1].rstrip(' .'):
        return False
    for p in parts:
        if p.startswith('.') or p.rstrip(' .').lower() == 'tools':
            return False
    return os.path.splitext(parts[-1])[1].lower() in SERVE_EXT


class Quiet(http.server.SimpleHTTPRequestHandler):
    # Windows 는 레지스트리 때문에 .js 종류가 text/plain 으로 잡힐 수 있다. nosniff 면 그런 스크립트는 막히므로 못 박는다.
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
                      '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2'}

    server_version = 'cb-weather'              # 응답 머리글에 Python·서버 판 번호를 싣지 않는다(공격자에게 단서를 주지 않게)
    sys_version = ''

    def log_message(self, *x):                 # 요청 로그는 끈다(가져오기 기록만 보이게)
        pass

    def _client_ip(self):
        """접속한 사람의 주소. Caddy 같은 리버스 프록시가 같은 PC 에서 넘겨 주면 접속 주소가 늘 127.0.0.1 이라
        모두가 '서버 PC 자신'(관리자)으로 보인다 → 프록시가 붙여 준 X-Forwarded-For 의 실제 주소를 쓴다."""
        ip = self.client_address[0]
        if feedback._is_local(ip):
            fwd = (self.headers.get('X-Forwarded-For') or self.headers.get('X-Real-IP') or '').split(',')[-1].strip()
            if fwd:
                return fwd
            # 프록시를 거치지 않은 이 PC 안의 접속은 주소창이 localhost·127.0.0.1 일 때만 '서버 PC 자신'(관리자)으로 본다.
            # 서버 PC 브라우저가 연 나쁜 사이트가 자기 도메인을 127.0.0.1 로 바꿔(DNS rebinding) 관리자 기능을 부르는 것을 막는다
            host = (self.headers.get('Host') or '').strip().lower()
            host = host.split(']', 1)[0] + ']' if host.startswith('[') else host.split(':', 1)[0]
            if host not in ('localhost', '127.0.0.1', '[::1]'):
                return '0.0.0.0'
        return ip

    def _feedback(self, method):
        """화면의 💬 의견 보내기 · 관리자.html — 규칙은 tools/feedback.py(Rocky 서버와 같은 코드)."""
        body = b''
        if method == 'POST':
            try:
                n = int(self.headers.get('Content-Length') or 0)
            except ValueError:
                n = -1
            if n < 0 or n > feedback.MAX_BODY:
                code, out = 413, {'ok': False, 'err': '너무 깁니다'}
            else:
                body = self.rfile.read(n)
                code, out = feedback.handle(method, self._client_ip(), self.headers, body, self.path)
        else:
            code, out = feedback.handle(method, self._client_ip(), self.headers, b'', self.path)
        b = json.dumps(out, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    HTTPS_HOST = ''                            # --https-redirect 일 때 Caddyfile 의 주소(예: xxx.duckdns.org)
    def _to_https(self, code=301):
        """다른 PC 가 http://…:8000 으로 바로 들어오면 https 주소로 넘긴다.
        서버 PC 자신(127.0.0.1)과 Caddy 를 거친 요청(같은 PC 에서 오므로 127.0.0.1)은 그대로 보여 준다."""
        if not self.HTTPS_HOST or feedback._is_local(self.client_address[0]):
            return False
        self.send_response(code)
        self.send_header('Location', 'https://' + self.HTTPS_HOST + self.path)
        self.send_header('Content-Length', '0')
        self.end_headers()
        return True

    def do_HEAD(self):
        if self._to_https():
            return
        return super().do_HEAD()

    def do_GET(self):
        if self._to_https():
            return
        base = self.path.split('?', 1)[0]
        if base == '/api/feedback':
            return self._feedback('GET')
        if base == '/api/access':
            return self._access_stats()
        if base == '/api/cert':
            return self._cert_status()
        if base == '/api/wrnpdf':
            return self._wrn_pdf()
        # 화면을 내줄 때는 세지 않고 방문자 번호 쿠키(cbv)만 준다. 세는 것은 화면이 3초 넘게 보인 뒤 보내는 /api/hit(access-hit.js)
        page = unquote(short_to_file(base)).rsplit('/', 1)[-1]
        if page in access_log.PAGES and self.headers.get('Sec-Fetch-Dest', 'document') in ('document', 'iframe'):
            self._give_cookie()
        return super().do_GET()

    def _give_cookie(self):
        """처음 온 브라우저에 방문자 번호 쿠키를 준다(응답 머리글은 end_headers). 돌려줌 = (방문자 번호, IP, 브라우저 정보)."""
        ip, ua = self._client_ip(), self.headers.get('User-Agent', '')
        vid, new = access_log.visitor(ip, ua, self.headers.get('Cookie', ''))
        if new and not access_log.is_bot(ua):
            self._cookie = access_log.cookie_header(vid)
        return vid, ip, ua

    def _hit(self):
        """화면이 실제로 보였다는 알림(access-hit.js) — 접속 기록 한 줄. 관리자 화면은 따로(feedback.py admin_view)."""
        try:
            n = int(self.headers.get('Content-Length') or 0)
            j = json.loads(self.rfile.read(n).decode('utf-8')) if 0 < n <= 512 else {}
        except (ValueError, UnicodeDecodeError):
            j = {}
        page = j.get('page') if isinstance(j, dict) else None
        site = self.headers.get('Sec-Fetch-Site', 'same-origin')       # 다른 사이트에서 보낸 가짜 알림은 무시
        ok = page in access_log.PAGES and page != '관리자.html' and site == 'same-origin'
        if ok and j.get('live'):
            # '켜져 있음' 신호(5분마다) — 기록 파일에 적지 않고 메모리에만(지금 켜진 화면). 하루 건수 제한에도 넣지 않는다
            vid, ip, ua = self._give_cookie()
            access_log.alive(page, ua, vid)
        elif ok and self._hit_ok():
            vid, ip, ua = self._give_cookie()
            access_log.log(page, ip, ua, vid)
            access_log.alive(page, ua, vid)
        self.send_response(204)
        self.end_headers()

    _hits = {}                                 # 주소 → [날짜, 오늘 건수]
    _hits_lock = threading.Lock()

    def _hit_ok(self):
        """한 주소에서 하루 300건까지만 적는다 — 프로그램으로 알림을 계속 보내 기록 파일을 키우거나 통계를 부풀리지 못하게.
        (사람은 화면을 열 때마다 1건이라 300건이면 넉넉하다. 같은 주소를 쓰는 사무실 여러 PC 도 고려)"""
        ip, today = self._client_ip(), datetime.now().strftime('%Y-%m-%d')
        with self._hits_lock:
            if len(self._hits) > 20000:
                self._hits.clear()
            day, n = self._hits.get(ip, (today, 0))
            n = n + 1 if day == today else 1
            self._hits[ip] = (today, n)
            return n <= 300

    def _access_stats(self):
        """관리자 화면 '접속 통계' — 관리자(서버 PC 또는 관리자 키)만."""
        self._admin_json(access_log.stats)

    def _wrn_pdf(self):
        """특보 통보문 PDF 대신 받기 — /api/wrnpdf?f=KTKO50_202612311100_131_6 (화면이 이미지로 그려 저장·복사)"""
        q = self.path.split('?', 1)[1] if '?' in self.path else ''
        name = unquote(dict(x.split('=', 1) for x in q.split('&') if '=' in x).get('f', ''))
        data = wrn_pdf(name)
        if data is None:
            self.send_response(404)
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        self.send_response(200)
        self.send_header('Content-Type', 'application/pdf')
        self.send_header('Cache-Control', 'public, max-age=86400')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _cert_status(self):
        """관리자 화면 맨 위 'HTTPS 인증서' 줄 — 만료가 가까운데 갱신이 안 되고 있으면 경고(tools/cert_status.py)."""
        self._admin_json(lambda: cert_status.status(caddy_host()))

    def _admin_json(self, make):
        if feedback._is_admin(self._client_ip(), self.headers):
            code, out = 200, make()
        else:
            code, out = 403, {'ok': False, 'err': '관리자만 볼 수 있습니다'}
        b = json.dumps(out, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_POST(self):
        if self._to_https(308):
            return
        if self.path.split('?', 1)[0] == '/api/feedback':
            return self._feedback('POST')
        if self.path.split('?', 1)[0] == '/api/hit':
            return self._hit()
        self.send_error(405)

    def send_head(self):                       # GET·HEAD 가 모두 여기를 지난다
        self.path = short_to_file(self.path)  # /wall → /상황실.html 등(주소창은 그대로)
        if not allowed_path(self.path):
            self.send_error(404)
            return None
        return super().send_head()

    def end_headers(self):                     # 운영(nginx·Cloudflare)과 같게 — 브라우저가 옛 data.js 를 다시 쓰지 않게
        self.send_header('Cache-Control', 'no-cache')
        for k, v in SECURITY_HEADERS.items():
            self.send_header(k, v)
        if getattr(self, '_cookie', None):     # 방문자 번호 쿠키(do_GET) — 이 응답에만
            self.send_header('Set-Cookie', self._cookie)
            self._cookie = None
        super().end_headers()


def caddy_host():
    """tools/caddy/Caddyfile 에서 # 로 막지 않은 첫 사이트 주소(예: 'xxx.duckdns.org', 'https://1.2.3.4' → '1.2.3.4')."""
    try:
        lines = (ROOT / 'tools' / 'caddy' / 'Caddyfile').read_text(encoding='utf-8').splitlines()
    except OSError:
        return ''
    for ln in lines:
        t = ln.split('#', 1)[0].strip()
        if t.endswith('{') and t != '{' and not t.startswith('(') and not ln[:1].isspace():   # 전체 설정 '{ … }'·공통 묶음 '(이름) { … }' 은 건너뜀
            host = t[:-1].strip().split(',')[0].strip()
            for pre in ('https://', 'http://'):
                if host.startswith(pre):
                    host = host[len(pre):]
            return host.rstrip('/')
    return ''


def write_version():
    """version.json 에 지금 코드의 커밋 번호를 쓴다 — 켜 둔 화면(version-check.js)이 5분마다 보고,
    번호가 바뀌면 스스로 새로고침한다. 업데이트.bat 이 새 코드를 받은 뒤 이 서버를 다시 켜므로 여기서 쓰면 된다."""
    try:
        v = subprocess.run(['git', '-c', 'safe.directory=*', 'rev-parse', '--short', 'HEAD'], cwd=ROOT,
                           capture_output=True, text=True, timeout=10).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return
    if v:
        (ROOT / 'version.json').write_text(json.dumps({'v': v}) + '\n', encoding='utf-8')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=8765)
    ap.add_argument('--every', type=int, help='가져오기 간격(초, 기본 60 · --collect 면 300)')
    ap.add_argument('--collect', action='store_true', help='운영 서버 데이터 대신 이 PC 가 직접 API 로 수집한다')
    ap.add_argument('--no-serve', action='store_true', help='데이터만 받아 오고 웹서버는 띄우지 않는다(이미 다른 서버를 쓸 때)')
    ap.add_argument('--lan', action='store_true', help='다른 PC 에서도 접속하게 연다(기본은 이 PC 만)')
    ap.add_argument('--https-redirect', action='store_true', help='다른 PC 의 http 접속을 tools/caddy/Caddyfile 의 https 주소로 넘긴다')
    a = ap.parse_args()
    if a.https_redirect:
        Quiet.HTTPS_HOST = caddy_host()
        print(f'http → https 자동 이동: https://{Quiet.HTTPS_HOST}/' if Quiet.HTTPS_HOST else 'Caddyfile 에서 https 주소를 못 찾아 http 그대로 둡니다.', flush=True)
    job = collect if a.collect else sync
    every = a.every or (300 if a.collect else 60)
    if a.collect:
        print('직접 수집 모드 — 5분마다 API 를 부릅니다(한 회차 1~2분). GitHub 에는 올리지 않습니다.', flush=True)
    if a.no_serve:
        try:
            loop(every, job)
        except KeyboardInterrupt:
            sys.exit(0)
    write_version()
    threading.Thread(target=loop, args=(every, job), daemon=True).start()
    if a.collect:
        # 레이더만 1분마다 따로 — 5분 전체 수집을 기다리면 화면이 10분 넘게 늦는다(상황실 레이더 칸이 frames.json 을 1분마다 읽는다)
        threading.Thread(target=loop, args=(60, radar), daemon=True).start()
    handler = functools.partial(Quiet, directory=str(ROOT))
    class Server(http.server.ThreadingHTTPServer):
        allow_reuse_address = False                # Windows 는 켜 두면 이미 쓰는 포트에도 겹쳐 붙는다
        request_queue_size = 128                   # 기본 5 — https(Caddy·HTTP/2)는 화면 파일 20여 개를 한꺼번에 넘겨, 대기열이 넘치면 일부 파일이 끊긴다
        daemon_threads = True

        def handle_error(self, request, client_address):
            # 화면을 받다가 브라우저·휴대폰이 먼저 끊은 것(페이지 이동·새로고침·앱 전환)은 정상 — 긴 오류 글을 찍지 않는다
            if isinstance(sys.exc_info()[1], (ConnectionResetError, ConnectionAbortedError, BrokenPipeError, TimeoutError)):
                return
            super().handle_error(request, client_address)
    try:
        srv = Server(('0.0.0.0' if a.lan else '127.0.0.1', a.port), handler)
    except OSError:
        if a.lan:
            # 내부망 서버는 다른 PC 접속이 목적이라, 다른 프로그램이 포트를 잡고 있으면 조용히 물러나면 안 된다
            print(f'\n  ✗ {a.port} 포트를 다른 프로그램이 이미 쓰고 있어 내부망 서버를 열 수 없습니다.', flush=True)
            print('    예전에 켜 둔 서버 창(서버시작.bat 등)이나 다른 서버.bat 창을 닫고 다시 실행하세요.', flush=True)
            print(f'    무엇이 쓰는지 보기: netstat -ano | findstr :{a.port}\n', flush=True)
            sys.exit(1)
        # 이미 그 포트로 띄운 서버가 있으면(같은 폴더를 보고 있을 테니) 데이터만 받는다
        print(f'{a.port} 포트는 이미 사용 중 — 데이터만 받습니다. 화면은 쓰던 서버로 보세요. (끄기: Ctrl+C)', flush=True)
        try:
            while True:
                time.sleep(3600)
        except KeyboardInterrupt:
            sys.exit(0)
    print(f'열기: http://localhost:{a.port}/   (끄기: 이 창 닫기 또는 Ctrl+C)', flush=True)
    if a.lan:
        import socket
        try:
            ip = socket.gethostbyname(socket.gethostname())
        except OSError:
            ip = '<이 PC IP>'
        print(f'다른 PC 에서: http://{ip}:{a.port}/   (첫 화면 = 종합 현황 · 상황실 /wall · 집중 감시 /watch · 관리자 /admin)', flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        sys.exit(0)


if __name__ == '__main__':
    main()
