# -*- coding: utf-8 -*-
"""충북 법정 읍·면·동 경계 → emd-geo.js (관서 지도에 구·읍·면·동 경계와 이름을 그릴 때 쓴다).

왜 법정동인가
  119 신고·출동 주소, 네이버·카카오 지도가 모두 법정동(주소에 쓰는 이름) 기준이다. 경계도 지적 기준이라 길·단지를 따라간다.
  (행정동 공개 자료는 꼭짓점 간격이 수십~수백 m라 아파트 단지를 가로지른다)

원본 — 브이월드 데이터 API (LT_C_ADEMD_INFO 법정 읍·면·동)
  인증키는 환경변수 VWORLD_KEY, 없으면 종합.html 의 window.VWORLD_KEY 를 쓴다.
  키에 등록한 서비스 URL 을 domain 으로 보낸다(기본 localhost — 환경변수 VWORLD_DOMAIN 으로 바꾼다).

실행
  python tools/build_emd_geo.py              브이월드에서 받아 emd-geo.js 를 만든다
  python tools/build_emd_geo.py --save 폴더   받은 원본을 폴더에 남긴다(vw_emd.json)
  python tools/build_emd_geo.py --src 폴더    남겨 둔 원본으로 다시 만든다(인터넷 없이)

출력 — 관서마다 emd-geo/<관서>.js (지도를 연 관서 것만 불러온다). window.EMDGEO[관서] = {
  list  [{ n: 읍·면·동, g: 구·시·군(청주는 '상당구' 식), s: 관서, c: 법정동 코드 8자리,
           p: [위도, 경도] 이름 놓을 자리, xy: [nx, ny] 기상청 격자(이름 자리 기준), r: Leaflet 다각형 [[[바깥 링], [구멍]...], ...] }]
  gu    관서 안에 구가 둘인 곳(청주동부·청주서부)의 구 경계 [{ g, s, p, r: [[링], ...] }]
  aw    AWS 구역 — 실황을 같은 AWS 에서 가져오는 읍·면·동 묶음 [{ a: 관측소 번호, n: 이름, r: [[링], ...] }]
        (list 의 a 도 그 동이 쓰는 관측소 번호. 동 안의 AWS(관서 대표 먼저), 없으면 동 이름 자리에서 가장 가까운 AWS)
  st    관서 바깥 경계 [[링], ...] — 읍·면·동 선과 딱 맞게 같은 자료로 만든다 }
  emd-geo/grids.json  날씨를 받을 기상청 격자 목록 [[nx, ny], ...] (tools/update_data.py 가 읽는다)
  emd-geo/index.js    window.EMDIDX = { 관서: [[링], ...] } 가벼운 관서 바깥선(내 위치 → 관서 찾기)

단순화 — 이웃한 읍·면·동은 경계 꼭짓점을 공유한다. 각 링을 '같은 이웃끼리 공유하는 구간'으로 잘라
구간마다 Douglas–Peucker 로 줄이면, 양쪽이 같은 구간을 같은 결과로 줄여 사이에 틈이 생기지 않는다.
"""
import json
import math
import os
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_map_geo import _simplify_line, simplify_ring, area_centroid, merge_rings  # noqa: E402

try:
    sys.stdout.reconfigure(encoding='utf-8')
except Exception:
    pass

ROOT = Path(__file__).resolve().parent.parent
API = 'https://api.vworld.kr/req/data'
TOL = 0.0001         # 경위도 허용오차 — 약 10m. 길·단지 경계를 따라가면서 파일을 줄인다
NDIGITS = 5          # 소수 5자리 = 약 1m

# 법정 시군구 코드(법정동 코드 앞 5자리) → 관서. 지도(map-geo.js)의 관서 묶음과 같다
STATION = {
    '43111': '청주동부', '43114': '청주동부',      # 상당구·청원구
    '43112': '청주서부', '43113': '청주서부',      # 서원구·흥덕구
    '43130': '충주', '43150': '제천', '43720': '보은', '43730': '옥천', '43740': '영동',
    '43745': '증평', '43750': '진천', '43760': '괴산', '43770': '음성', '43800': '단양',
}


def vworld_key():
    k = os.environ.get('VWORLD_KEY')
    if k:
        return k
    m = re.search(r'VWORLD_KEY\s*=\s*"([^"]+)"', (ROOT / '종합.html').read_text(encoding='utf-8'))
    if not m:
        sys.exit('브이월드 인증키가 없습니다(환경변수 VWORLD_KEY)')
    return m.group(1)


def fetch(layer, flt, geometry):
    """브이월드 데이터 API 를 1000건씩 끝까지 받는다. 오류 문구에 키가 섞여 나오지 않게 코드만 알린다."""
    key, feats, page = vworld_key(), [], 1
    while True:
        q = dict(service='data', request='GetFeature', data=layer, key=key, format='json',
                 geometry='true' if geometry else 'false', attribute='true', crs='EPSG:4326',
                 size='1000', page=str(page), attrFilter=flt, domain=os.environ.get('VWORLD_DOMAIN', 'localhost'))
        try:
            with urllib.request.urlopen(API + '?' + urllib.parse.urlencode(q), timeout=180) as r:
                res = json.loads(r.read().decode('utf-8'))['response']
        except Exception as e:
            sys.exit(f'{layer} 받기 실패 ({type(e).__name__})')
        if res.get('status') != 'OK':
            sys.exit(f"{layer} 받기 실패 ({(res.get('error') or {}).get('code', res.get('status'))})")
        feats += res['result']['featureCollection']['features']
        if page >= int(res['page']['total']):
            return feats
        page += 1


def tjunction(features, eps=2e-6, cell=0.002):
    """이웃 동의 꼭짓점이 내 변 위에 놓여 있으면(T자 접점) 그 점을 내 변에도 끼워 넣는다.
    그래야 양쪽 링이 같은 꼭짓점으로 경계를 공유해, 합치기·단순화가 틈 없이 된다. 좌표는 소수 6자리(약 0.1m)로 맞춘다."""
    def clean(r):
        r = [(round(x, 6), round(y, 6)) for x, y in r]
        return [r[0]] + [q for i, q in enumerate(r[1:], 1) if q != r[i - 1]]
    for f in features:
        f['geometry'] = {'type': 'MultiPolygon', 'coordinates': [[clean(r) for r in poly] for poly in polys_of(f['geometry'])]}
    grid = {}
    for f in features:
        for poly in f['geometry']['coordinates']:
            for r in poly:
                for p in r:
                    grid.setdefault((int(p[0] // cell), int(p[1] // cell)), set()).add(p)

    def fix(r):
        out = []
        for i in range(len(r) - 1):
            a, b = r[i], r[i + 1]
            out.append(a)
            dx, dy = b[0] - a[0], b[1] - a[1]
            l2 = dx * dx + dy * dy
            if not l2:
                continue
            cand = []
            for gx in range(int(min(a[0], b[0]) // cell), int(max(a[0], b[0]) // cell) + 1):
                for gy in range(int(min(a[1], b[1]) // cell), int(max(a[1], b[1]) // cell) + 1):
                    for p in grid.get((gx, gy), ()):
                        t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2
                        if 1e-9 < t < 1 - 1e-9 and abs(dy * (p[0] - a[0]) - dx * (p[1] - a[1])) / math.sqrt(l2) < eps:
                            cand.append((t, p))
            out += [p for _, p in sorted(cand)]
        out.append(r[-1])
        return [list(p) for p in out]
    for f in features:
        f['geometry']['coordinates'] = [[fix(r) for r in poly] for poly in f['geometry']['coordinates']]


def ring_area(r):
    return abs(sum(r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1] for i in range(len(r) - 1))) / 2


def kma_grid(lat, lon):
    """위경도 → 기상청 동네예보 격자(nx, ny). 기상청 단기예보 API 활용가이드의 람베르트 정각원추 투영식."""
    re_, grid, slat1, slat2, olon, olat, xo, yo = 6371.00877, 5.0, 30.0, 60.0, 126.0, 38.0, 43, 136
    d = math.pi / 180
    re_ /= grid
    s1, s2, ol, oa = slat1 * d, slat2 * d, olon * d, olat * d
    sn = math.log(math.cos(s1) / math.cos(s2)) / math.log(math.tan(math.pi / 4 + s2 / 2) / math.tan(math.pi / 4 + s1 / 2))
    sf = math.tan(math.pi / 4 + s1 / 2) ** sn * math.cos(s1) / sn
    ro = re_ * sf / math.tan(math.pi / 4 + oa / 2) ** sn
    ra = re_ * sf / math.tan(math.pi / 4 + lat * d / 2) ** sn
    th = lon * d - ol
    th = (th + 2 * math.pi if th < -math.pi else th - 2 * math.pi if th > math.pi else th) * sn
    return int(ra * math.sin(th) + xo + 0.5), int(ro - ra * math.cos(th) + yo + 0.5)


def polys_of(geom):
    return [geom['coordinates']] if geom['type'] == 'Polygon' else geom['coordinates']


def key(p):
    return (round(p[0], 7), round(p[1], 7))


def simplify_shared(ring, owners, tol):
    """링을 '이 점을 가진 읍·면·동 묶음'이 바뀌는 곳에서 잘라 구간마다 줄인다."""
    pts = ring[:-1] if ring[0] == ring[-1] else ring[:]
    n = len(pts)
    if n < 8:
        return ring
    own = [owners[key(p)] for p in pts]
    cut = [i for i in range(n) if len(own[i]) >= 3 or own[i] != own[i - 1] or own[i] != own[(i + 1) % n]]
    if not cut:                                   # 이웃 없이 혼자인 링(섬·바깥 경계 한 바퀴)
        return simplify_ring(ring, tol)
    out = []
    for j, a in enumerate(cut):
        b = cut[(j + 1) % len(cut)]
        seg = [pts[(a + k) % n] for k in range(((b - a) % n or n) + 1)]
        out += _simplify_line(seg, tol)[:-1]
    if len(out) < 3:
        return ring
    return out + [out[0]]


def latlng(ring, owners):
    return [[round(y, NDIGITS), round(x, NDIGITS)] for x, y in simplify_shared(ring, owners, TOL)]


def outline(rings, owners):
    """여러 읍·면·동의 바깥 링을 합쳐(공유 변이 지워진다) 단순화한 링 목록과 이름 자리."""
    merged = [r for r in merge_rings(rings) if ring_area(r) > 1e-7]     # 1000㎡ 아래 틈 조각은 버린다
    c = area_centroid(merged)
    return [latlng(r, owners) for r in merged], [round(c[1], NDIGITS), round(c[0], NDIGITS)]


def main():
    args = sys.argv[1:]
    src = Path(args[args.index('--src') + 1]) if '--src' in args else None
    save = Path(args[args.index('--save') + 1]) if '--save' in args else None
    if src:
        emd = json.loads((src / 'vw_emd.json').read_text(encoding='utf-8'))['features']
    else:
        emd = fetch('LT_C_ADEMD_INFO', 'emd_cd:like:43', True)
        if save:
            save.mkdir(parents=True, exist_ok=True)
            (save / 'vw_emd.json').write_text(json.dumps({'type': 'FeatureCollection', 'features': emd}, ensure_ascii=False), encoding='utf-8')
    if not emd:
        sys.exit('충북 읍·면·동이 원본에 없습니다')
    tjunction(emd)

    owners = {}
    for i, f in enumerate(emd):
        for poly in polys_of(f['geometry']):
            for ring in poly:
                for p in ring:
                    owners.setdefault(key(p), set()).add(i)
    owners = {k: frozenset(v) for k, v in owners.items()}

    # AWS 관측소(관서 설정 tools/profiles/chungbuk.json) — 읍·면·동마다 실황을 가져올 AWS 를 정한다(종합.html emdWx 와 같은 규칙)
    prof = json.loads((ROOT / 'tools' / 'profiles' / 'chungbuk.json').read_text(encoding='utf-8'))
    reps = set(prof.get('aws_rep', {}).values())
    aws = {}
    for lst in prof['aws_stations'].values():
        for stn, nm in lst:
            m = prof['aws_meta'].get(str(stn))
            if m and m.get('lat') is not None:
                aws[stn] = (nm, m['lat'], m['lon'], stn in reps)

    def in_ring(x, y, r):
        c = False
        for i in range(len(r)):
            x1, y1 = r[i - 1][:2]
            x2, y2 = r[i][:2]
            if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
                c = not c
        return c

    def pick_aws(geom, c):
        inside = [stn for stn, (_, la, lo, _) in aws.items()
                  if any(in_ring(lo, la, poly[0]) and not any(in_ring(lo, la, h) for h in poly[1:]) for poly in polys_of(geom))]
        if inside:
            return sorted(inside, key=lambda s: not aws[s][3])[0]
        coslat = math.cos(math.radians(c[1]))
        return min(aws, key=lambda s: (aws[s][1] - c[1]) ** 2 + ((aws[s][2] - c[0]) * coslat) ** 2)

    out, by_st, by_gu, by_aw, nv0, nv1 = [], {}, {}, {}, 0, 0
    for f in emd:
        pr = f['properties']
        code = str(pr['emd_cd'])
        st = STATION.get(code[:5])
        if not st:
            sys.exit(f"관서를 모르는 시군구 코드 {code[:5]} ({pr['full_nm']})")
        parts = pr['full_nm'].split()
        g = parts[2] if len(parts) > 3 else parts[1]          # '충청북도 청주시 상당구 북문로2가' → 상당구
        polys = []
        for poly in polys_of(f['geometry']):
            rings = []
            for ring in poly:
                nv0 += len(ring)
                rings.append(latlng(ring, owners))
                nv1 += len(rings[-1])
            polys.append(rings)
        outer = [poly[0] for poly in polys_of(f['geometry'])]
        by_st.setdefault(st, []).extend(outer)
        by_gu.setdefault(st, {}).setdefault(g, []).extend(outer)
        c = area_centroid(outer)
        a = pick_aws(f['geometry'], c)
        by_aw.setdefault(st, {}).setdefault(a, []).extend(outer)
        out.append({'n': pr['emd_kor_nm'], 'g': g, 's': st, 'c': code, 'p': [round(c[1], NDIGITS), round(c[0], NDIGITS)],
                    'xy': list(kma_grid(c[1], c[0])), 'a': a, 'r': polys})
    out.sort(key=lambda e: e['c'])

    gu = []
    for st, groups in by_gu.items():
        if len(groups) < 2:
            continue
        for g, rings in sorted(groups.items()):
            r, p = outline(rings, owners)
            gu.append({'g': g, 's': st, 'p': p, 'r': r})
    stl = {st: outline(rings, owners)[0] for st, rings in by_st.items()}
    awz = {st: [{'a': a, 'n': aws[a][0], 'r': outline(rings, owners)[0]} for a, rings in sorted(groups.items())]
           for st, groups in by_aw.items()}

    outdir = ROOT / 'emd-geo'
    outdir.mkdir(exist_ok=True)
    for old in list(outdir.glob('*.js')) + list(outdir.glob('*.json')):
        old.unlink()
    total = 0
    for st in stl:
        part = {'list': [e for e in out if e['s'] == st], 'gu': [e for e in gu if e['s'] == st], 'st': stl[st], 'aw': awz.get(st, [])}
        body = json.dumps(part, ensure_ascii=False, separators=(',', ':'))
        f = outdir / f'{st}.js'
        f.write_text('/* ' + st + ' 법정 읍·면·동 경계 — tools/build_emd_geo.py 로 만든다(원본 브이월드 LT_C_ADEMD_INFO). '
                     '손으로 고치지 않는다 */\n(window.EMDGEO = window.EMDGEO || {})[' + json.dumps(st, ensure_ascii=False)
                     + '] = ' + body + ';\n', encoding='utf-8')
        total += f.stat().st_size
    # 서버가 날씨를 받을 격자 목록(update_data.py) — 같은 격자는 한 번만 부른다
    grids = sorted({tuple(e['xy']) for e in out})
    (outdir / 'grids.json').write_text(json.dumps([list(g) for g in grids]), encoding='utf-8')
    # 내 위치 찾기용 — 관서 바깥선(약 50m로 줄인 가벼운 선). 이 선으로 관서를 고른 뒤 그 관서 파일에서 읍·면·동을 찾는다
    idx = {st: [[[round(y, 4), round(x, 4)] for x, y in simplify_ring([[q[1], q[0]] for q in r], 0.0005)] for r in rings]
           for st, rings in stl.items()}
    (outdir / 'index.js').write_text('/* 관서 바깥선(내 위치 찾기용) — tools/build_emd_geo.py 로 만든다 */\n'
                                     'window.EMDIDX = ' + json.dumps(idx, ensure_ascii=False, separators=(',', ':')) + ';\n', encoding='utf-8')
    total += (outdir / 'index.js').stat().st_size
    print(f'격자 {len(grids)}개 → grids.json · index.js {(outdir / "index.js").stat().st_size // 1024}KB')

    cnt = {}
    for e in out:
        cnt[e['s']] = cnt.get(e['s'], 0) + 1
    print(f'읍·면·동 {len(out)}곳 · 꼭짓점 {nv0:,} → {nv1:,} · 모두 {total:,} bytes')
    print('관서별 파일: ' + ' · '.join(f"{f.stem} {f.stat().st_size // 1024}KB" for f in sorted(outdir.glob('*.js'))))
    print(' · '.join(f'{k} {v}' for k, v in cnt.items()))
    print('구 경계: ' + ' · '.join(f"{e['s']} {e['g']}({len(e['r'])})" for e in gu))
    print('관서 경계 링 수: ' + ' · '.join(f'{k} {len(v)}' for k, v in stl.items()))


if __name__ == '__main__':
    main()
