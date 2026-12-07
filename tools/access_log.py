"""접속 기록(2026-11-18) — 화면을 열 때마다 한 줄씩 남기고, 관리자 화면 '접속 통계'에 모아 보여 준다.

저장: <저장소>/.data/access/YYYY-MM.csv  (시각, 화면, 기기, 방문자, 브라우저)
  · 화면이 실제로 3초 넘게 보였을 때 화면(access-hit.js)이 서버에 알려 오면 1회로 센다(2026-11-23).
    메일 보안 검사처럼 주소만 열어 보고 닫는 접속은 빠진다. 자료(data.js)를 1분마다 다시 읽는 것은 세지 않는다.
    켜 둔 채 날이 바뀐 화면은 다음 날 한 번 더 알려 와, 늘 켜 둔 상황판 PC 도 날마다 1명으로 잡힌다.
  · IP 주소는 저장하지 않는다 — 서버에만 있는 비밀 값(salt)과 IP·브라우저 정보를 섞어 되돌릴 수 없는 방문자 번호로만 남긴다.
    그래서 '몇 명이 봤는지'는 알 수 있지만 '누가(어느 주소가)'는 기록에 없다.
  · 방문자 번호는 처음 열 때 브라우저에 쿠키(cbv)로 맡겨 두고 다음부터 그 번호를 쓴다. 휴대폰은 통신사 주소가 수시로
    바뀌어 IP·브라우저만으로 세면 한 사람이 하루에 여러 명으로 잡혔다. 쿠키를 막은 브라우저는 예전처럼 IP·브라우저로 센다.
    (카톡 안 브라우저와 크롬처럼 브라우저가 다르면 쿠키도 따로라 여전히 두 명으로 잡힌다.)
  · 사람이 아닌 접속(카톡·메신저 링크 미리보기, 검색·검사 프로그램)은 세지 않는다.
  · 13개월 지난 파일은 지운다.
"""
import csv
import hashlib
import re
import secrets
import threading
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIR = ROOT / '.data' / 'access'
PAGES = {'종합.html': '종합 현황', '상황실.html': '실시간 상황판', '재해.html': '재해별 집중 감시',
         '도움말.html': '도움말', '관리자.html': '관리자'}
OLD_NAMES = {'119종합상황실': '실시간 상황판'}   # 예전 기록의 화면 이름 → 지금 이름(통계에서 한 줄로 합친다)
KEEP_MONTHS = 13
_lock = threading.Lock()
_salt_cache = None


def _salt():
    global _salt_cache
    if _salt_cache:
        return _salt_cache
    DIR.mkdir(parents=True, exist_ok=True)
    p = DIR / 'salt'
    try:
        s = p.read_text(encoding='utf-8').strip()
    except OSError:
        s = ''
    if len(s) < 32:
        s = secrets.token_hex(32)
        p.write_text(s, encoding='utf-8')
    _salt_cache = s
    return s


def _device(ua):
    return '휴대폰' if re.search(r'Mobi|Android|iPhone|iPad', ua or '') else 'PC'


_BROWSERS = [(r'KAKAOTALK', '카카오톡 안'), (r'NAVER\(inapp|; NAVER', '네이버 앱 안'), (r'Whale/', '웨일'),
             (r'SamsungBrowser', '삼성 인터넷'), (r'Edg[A-Z]?/', '엣지'), (r'Firefox|FxiOS', '파이어폭스'),
             (r'CriOS|Chrome/', '크롬'), (r'Version/[\d.]+.*Safari', '사파리'), (r'iPhone|iPad', '홈 화면 앱'),
             (r'Trident|MSIE', '익스플로러')]


def _browser(ua):
    """브라우저 종류(통계용) — 이름·주소는 아니다. 카톡·네이버 앱 안에서 연 것도 따로 보이게."""
    for pat, name in _BROWSERS:
        if re.search(pat, ua or ''):
            return name
    return '기타'


COOKIE = 'cbv'
_BOT = re.compile(r'bot|crawl|spider|scrap|slurp|preview|facebookexternalhit|kakaotalk-scrap|Yeti|Daum|HeadlessChrome|'
                  r'python|curl|wget|Go-http|Java/|okhttp|axios|node-fetch|WhatsApp|TelegramBot', re.I)


def is_bot(ua):
    """사람이 아닌 접속 — 브라우저는 모두 'Mozilla/' 로 시작한다. 미리보기·검사 프로그램은 이름에 bot·scrap 등이 붙는다."""
    return not (ua or '').startswith('Mozilla/') or bool(_BOT.search(ua))


def visitor(ip, ua, cookie=''):
    """(방문자 번호, 쿠키를 새로 줘야 하나). 쿠키에 번호가 있으면 그것, 없으면 IP·브라우저로 만든 번호."""
    m = re.search(r'(?:^|;)\s*' + COOKIE + r'=([0-9a-f]{12})(?![0-9a-f])', cookie or '')
    if m:
        return m.group(1), False
    return hashlib.sha256((_salt() + '|' + (ip or '') + '|' + (ua or '')).encode('utf-8')).hexdigest()[:12], True


def cookie_header(vid):
    """Set-Cookie 값 — 400일(브라우저가 허락하는 최장). 화면 스크립트는 못 읽게 HttpOnly."""
    return f'{COOKIE}={vid}; Path=/; Max-Age=34560000; SameSite=Lax; HttpOnly'


def log(page_file, ip, ua, vid=None):
    """page_file = 실제 파일 이름(예 '종합.html'). 화면이 아니거나 사람이 아니면 아무것도 안 한다.
    vid = visitor() 로 구한 방문자 번호(없으면 IP·브라우저로). 실패해도 화면 제공에는 영향 없음."""
    page = PAGES.get(page_file)
    if not page or is_bot(ua):
        return
    try:
        vid = vid or visitor(ip, ua)[0]
        now = datetime.now()
        path = DIR / f'{now:%Y-%m}.csv'
        with _lock:
            new = not path.exists()
            with open(path, 'a', encoding='utf-8', newline='') as f:
                w = csv.writer(f)
                if new:
                    w.writerow(['시각', '화면', '기기', '방문자', '브라우저'])
                w.writerow([now.strftime('%Y-%m-%d %H:%M:%S'), page, _device(ua), vid, _browser(ua)])
            if new:
                _prune(now)
    except Exception:
        pass


def _prune(now):
    cut = (now.replace(day=1) - timedelta(days=31 * KEEP_MONTHS)).strftime('%Y-%m')
    for p in DIR.glob('*.csv'):
        if p.stem < cut:
            try:
                p.unlink()
            except OSError:
                pass


def _rows(since):
    """since(datetime) 이후 줄 [(시각, 화면, 기기, 방문자, 브라우저)]. 11-23 이전 줄은 브라우저가 ''."""
    out, key, last = [], since.strftime('%Y-%m-%d %H:%M:%S'), None
    for p in sorted(DIR.glob('*.csv')):
        if p.stem < since.strftime('%Y-%m'):
            continue
        try:
            with open(p, encoding='utf-8', newline='') as f:
                for r in csv.reader(f):
                    if len(r) >= 4 and r[0] >= key and r[0][:1].isdigit():
                        r = [r[0], OLD_NAMES.get(r[1], r[1]), r[2], r[3], r[4] if len(r) > 4 else '']
                        # 같은 방문자·같은 화면·같은 초에 두 줄 = 한 번 연 것(2026-11-20 이전 기록은 화면 틀의 자기 파일 받기까지 셌다)
                        if r == last:
                            continue
                        last = r
                        out.append(r)
        except OSError:
            pass
    return out


# ── 지금 켜진 화면(2026-12-07) ── 화면이 보이는 동안 5분마다 보내는 '켜져 있음' 신호(access-hit.js, live)를 메모리에만 둔다.
# 파일로 남기지 않고, 서버를 다시 켜면 비워진다. 최근 LIVE_MIN 분 안에 신호가 온 기기를 '켜져 있음'으로 센다.
# 휴대폰은 한 번에 한 화면만 보이므로 마지막으로 신호를 보낸 화면 하나에만 센다(화면을 넘겨 보면 화면마다 잡히지 않게).
# PC 는 모니터 여러 대에 화면을 함께 띄워 두므로 화면마다 센다.
LIVE_MIN = 10
_live = {}            # 휴대폰: 방문자 번호 · PC: (방문자 번호, 화면 이름) → (마지막 신호 시각, 기기, 화면 이름, 방문자 번호)


def alive(page_file, ua, vid):
    page = PAGES.get(page_file)
    if not page or page_file == '관리자.html' or not vid or is_bot(ua):
        return
    now = datetime.now()
    with _lock:
        if len(_live) > 5000:                    # 상한 — 오래된 것부터 정리
            cut = now - timedelta(minutes=LIVE_MIN)
            for k in [k for k, v in _live.items() if v[0] < cut]:
                del _live[k]
            if len(_live) > 5000:
                _live.clear()
        dev = _device(ua)
        _live[vid if dev == '휴대폰' else (vid, page)] = (now, dev, page, vid)


def live():
    """{'pages': [{'page': 화면, 'n': 기기 수, 'PC': n, '휴대폰': n}], 'n': 켜 둔 기기 수(화면 무관), 'min': LIVE_MIN}"""
    cut = datetime.now() - timedelta(minutes=LIVE_MIN)
    with _lock:
        cur = [v for v in _live.values() if v[0] >= cut]
    pages = []
    for name in PAGES.values():
        ds = [v[1] for v in cur if v[2] == name]
        if ds:
            pages.append({'page': name, 'n': len(ds), 'PC': ds.count('PC'), '휴대폰': ds.count('휴대폰')})
    return {'pages': pages, 'n': len({v[3] for v in cur}), 'min': LIVE_MIN}


def stats(days=30):
    """관리자 화면용 요약 — 오늘·7일·30일 조회/방문자, 일별, 화면별, 시간대별(7일), 기기별(30일).
    by = 같은 요약을 기기별로({'PC': …, '휴대폰': …}) — 관리자 화면의 [전체 | PC | 휴대폰] 고르기.
    new = 그 기간에 처음 나타난 방문자(앞선 30일 기록에 없던 번호), 나머지는 다시 온 방문자."""
    now = datetime.now()
    start = (now - timedelta(days=days - 1)).replace(hour=0, minute=0, second=0, microsecond=0)
    rows = _rows(start - timedelta(days=30))       # 처음 온 사람인지 가리려고 30일 더 앞까지 읽는다
    first = {}
    for r in rows:
        first.setdefault(r[3], r[0][:10])
    rows = [r for r in rows if r[0] >= start.strftime('%Y-%m-%d')]
    out = _summarize(rows, now, start, days, first)
    out['by'] = {d: _summarize([r for r in rows if r[2] == d], now, start, days, first) for d in ('PC', '휴대폰')}
    out['live'] = live()
    return out


def _summarize(rows, now, start, days, first):
    today = now.strftime('%Y-%m-%d')
    d7 = (now - timedelta(days=6)).strftime('%Y-%m-%d')

    def summary(rs, since=None):
        v = {r[3] for r in rs}
        o = {'views': len(rs), 'visitors': len(v)}
        if since:
            o['new'] = sum(1 for x in v if first.get(x, '') >= since)
        return o

    def browsers(rs):
        return dict(Counter(b for _, b in {(r[3], r[4] or '기록 전') for r in rs}))

    by_day = defaultdict(list)
    for r in rows:
        by_day[r[0][:10]].append(r)
    daily = []
    for i in range(days):
        d = (start + timedelta(days=i)).strftime('%Y-%m-%d')
        daily.append({'date': d, **summary(by_day.get(d, []), d)})
    pages = []
    for name in PAGES.values():
        rs = [r for r in rows if r[1] == name]
        if not rs:
            continue
        pages.append({'page': name, 'today': summary([r for r in rs if r[0][:10] == today]),
                      'd7': summary([r for r in rs if r[0][:10] >= d7]), 'd30': summary(rs)})
    hours = Counter(int(r[0][11:13]) for r in rows if r[0][:10] >= d7)
    dev = Counter(r[2] for r in rows)
    return {'ok': True, 'at': now.strftime('%Y-%m-%d %H:%M'), 'days': days,
            'today': summary([r for r in rows if r[0][:10] == today], today),
            'd7': summary([r for r in rows if r[0][:10] >= d7], d7), 'd30': summary(rows),
            'browsers': {'today': browsers([r for r in rows if r[0][:10] == today]),
                         'd7': browsers([r for r in rows if r[0][:10] >= d7]), 'd30': browsers(rows)},
            'daily': daily, 'pages': pages, 'hours': [hours.get(h, 0) for h in range(24)],
            'device': {'PC': dev.get('PC', 0), '휴대폰': dev.get('휴대폰', 0)}}
