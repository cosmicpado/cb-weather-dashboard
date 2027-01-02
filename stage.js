/* ===== 충청북도 재난안전대책본부 비상근무 단계 =====
   '기상특보 단계별 비상근무체계'(충청북도 재대본) 표를 그대로 옮긴 것. 종합 현황(종합.html)·상황실.html 이 같이 쓴다.

     구분       준비                 1단계 주의(Yellow)            2단계 경계(Orange)     3단계 심각(Red)
     대설·호우  예비특보 3개 시·군   주의보 3개 시·군 / 경보 1개   경보 3개 시·군 이상    광역적 경보
     태풍       태풍정보 발표        예비특보                      주의보 및 경보         광역적 경보

   기준은 관리자 화면 '비상단계 · 근무' 탭에서 소방본부·119종합상황실 따로 고칠 수 있다(2026-11-23, 아래 TABLE·규칙).
   기본값(재대본 표 그대로)은 표에 숫자로 정해진 준비 ~ 2단계까지만 자동으로 계산한다(2026-11-18).
     · 3단계(광역적 경보 발령)는 재대본이 판단해 발령하는 것이라 자동으로 올리지 않는다 — 상황실 'stage' 지정(재대본 발령)일 때만.
       대신 경보 4개 시·군 이상 또는 '충청북도 전역'이면 2단계에 '3단계 발령 검토' 안내(review)를 붙인다.
     · 준비 = 표 그대로 예비특보 3개 시·군(주의보 1~2개 시·군은 단계에 넣지 않는다)
     · 태풍정보 발표 = 진행 중인 태풍이 한반도에 영향(상륙·직접·간접)으로 잡힐 때
     · 폭염·한파·강풍·건조 등 표에 없는 특보는 단계에 넣지 않는다(특보 카드에서 본다)
   시·군 수는 관서가 아니라 시·군으로 센다 — 청주동부·청주서부는 '청주' 하나. */
(function () {
  'use strict';
  var STAGES = [
    { rank: 0, key: 'normal', name: '평상', step: '',          color: 'safe' },
    { rank: 1, key: 'ready',  name: '준비', step: '준비 단계', color: 'brand' },
    { rank: 2, key: 's1',     name: '주의', step: '비상 1단계', color: 'caution' },
    { rank: 3, key: 's2',     name: '경계', step: '비상 2단계', color: 'warn' },
    { rank: 4, key: 's3',     name: '심각', step: '비상 3단계', color: 'severe' }
  ];
  var WIDE_N = 4;   // 광역적 경보로 보고 '3단계 발령 검토'를 알리는 경보 시·군 수

  function conf() { return window.REGION_CONF || {}; }
  /* 도내 시·군 이름(짧은 이름) — region.js admin 의 값에서 시/군을 뗀다: 청주·충주·…·단양 (11개) */
  function sigunList() {
    var a = conf().admin || {}, seen = {}, out = [];
    Object.keys(a).forEach(function (k) { var v = String(a[k] || k).replace(/(시|군)$/, ''); if (!seen[v]) { seen[v] = 1; out.push(v); } });
    return out;
  }
  /* 특보 지역 글 → 해당 시·군 집합. 관서명(청주동부)·시군명(청주시)·전역 표기를 모두 받는다. */
  function sigunsIn(area) {
    var a = String(area || ''), RC = conf(), admin = RC.admin || {}, list = sigunList(), hit = {};
    if (/전역/.test(a) || (RC.wideNames || ['충청북도', '충북']).some(function (w) { return a.split(/[,·\/()\s]/).indexOf(w) >= 0; }) && !list.some(function (s) { return a.indexOf(s) >= 0; })) {
      list.forEach(function (s) { hit[s] = 1; }); return hit;            // '충청북도 전역' · 시군 없이 '충청북도'만
    }
    Object.keys(admin).forEach(function (office) { if (a.indexOf(office) >= 0) hit[String(admin[office]).replace(/(시|군)$/, '')] = 1; });
    list.forEach(function (s) { if (a.indexOf(s) >= 0) hit[s] = 1; });
    return hit;
  }
  function count(o) { return Object.keys(o).length; }
  function union(a, b) { var o = {}; Object.keys(a).forEach(function (k) { o[k] = 1; }); Object.keys(b).forEach(function (k) { o[k] = 1; }); return o; }
  function names(o) { return count(o) >= sigunList().length ? '도 전역' : Object.keys(o).join('·'); }

  /* ── 단계 기준(규칙) ── 관리자 화면 '비상단계 · 근무' 탭에서 고친다(2026-11-23). 서버 .data/stage_rules.json, 없으면 아래 TABLE.
     규칙 = 단계(1 준비 · 2 1단계 · 3 2단계 · 4 3단계)마다 '조건 묶음' 목록.
       묶음끼리는 '또는'(하나라도 맞으면) · 묶음 안 조건은 '그리고'(모두 맞아야). 여러 단계가 맞으면 높은 단계.
     조건 = { k: 종류, lv: 특보, n: 시·군 수(이상), sc: 범위 }
       k  : rs 대설·호우 · rain 호우 · snow 대설 · ty 태풍 · tyinfo 태풍정보 발표(lv·n 없음)
       lv : p 예비특보 · a 주의보 이상 · w 경보
       sc : do 도내(충북 몇 개 시·군) — 관서별로 넓힐 때 '관할' 범위를 여기에 더한다
     대상(targets) = hq 소방본부 · room 119종합상황실. 각각 mode 'table'(재대본 표 그대로) 또는 'own'(stages 로 따로).
       관서별로 넓힐 때는 대상 이름을 'office:제천' 처럼 더하면 된다. */
  var TABLE = {   // 「기상특보 단계별 비상근무체계」(충청북도 재대본) 그대로 — 3단계 '광역적 경보 발령'은 재대본 판단이라 자동 조건 없음
    1: [[{ k: 'rs', lv: 'p', n: 3 }], [{ k: 'tyinfo' }]],
    2: [[{ k: 'rs', lv: 'w', n: 1 }], [{ k: 'rs', lv: 'a', n: 3 }], [{ k: 'ty', lv: 'p', n: 1 }]],
    3: [[{ k: 'rs', lv: 'w', n: 3 }], [{ k: 'ty', lv: 'a', n: 1 }]],
    4: []
  };
  var KIND = { rs: '대설·호우', rain: '호우', snow: '대설', ty: '태풍', tyinfo: '태풍정보 발표' };
  var LEVEL = { p: '예비특보', a: '주의보 이상', w: '경보' };
  var TARGETS = { hq: '소방본부', room: '119종합상황실' };

  /* 특보 → 사실(종류·특보별 시·군 집합). 화면 자료로도, 미리 보기의 가상 숫자로도 만든다 */
  function facts(warnings, prelim, typhoon) {
    var S = { rain: { p: {}, a: {}, w: {} }, snow: { p: {}, a: {}, w: {} }, ty: { p: {}, a: {}, w: {} } }, wide = { rs: false, ty: false };
    function kindOf(t) { return /태풍/.test(t) ? 'ty' : /호우/.test(t) ? 'rain' : /대설/.test(t) ? 'snow' : ''; }
    (warnings || []).forEach(function (w) {
      var t = String(w.type || ''), k = kindOf(t); if (!k) return;
      var isBo = t.indexOf('경보') >= 0 || w.level === 'severe', s = sigunsIn(w.area);
      S[k].a = union(S[k].a, s);
      if (isBo) { S[k].w = union(S[k].w, s); if (count(s) >= sigunList().length) wide[k === 'ty' ? 'ty' : 'rs'] = true; }
    });
    (prelim || []).forEach(function (g) {
      var k = kindOf(String(g.type || '')); if (!k) return;
      (g.items || []).forEach(function (it) {
        if (!(it.north || it.north_match)) return;                       // 충북에 걸린 항목만
        var s = sigunsIn(String(it.area || '').split('(')[0]);            // '청주 (충청북도)' → 괄호 앞만
        if (!count(s)) s = sigunsIn(it.area);
        S[k].p = union(S[k].p, s);
      });
    });
    var tyInfo = (typhoon || []).some(function (x) { return x && (x.near_kr || ['1', '2', '3'].indexOf(String(x.eff)) >= 0); });
    return { S: S, wide: wide, tyInfo: tyInfo };
  }
  /* 미리 보기용 — 숫자만으로 사실 만들기. v = { rain:{p,a,w}, snow:{…}, ty:{…}, tyInfo } (a·w 는 '그 특보가 걸린 시·군 수') */
  function factsFromCounts(v) {
    var list = sigunList(), S = {};
    ['rain', 'snow', 'ty'].forEach(function (k) {
      var c = (v && v[k]) || {}, w = Math.min(+c.w || 0, list.length), a = Math.min(Math.max(+c.a || 0, w), list.length), p = Math.min(+c.p || 0, list.length);
      function take(n) { var o = {}; list.slice(0, n).forEach(function (s) { o[s] = 1; }); return o; }
      S[k] = { p: take(p), a: take(a), w: take(w) };
    });
    return { S: S, wide: { rs: false, ty: false }, tyInfo: !!(v && v.tyInfo) };
  }
  function setOf(F, k, lv) {
    if (k === 'rs') return union(F.S.rain[lv], F.S.snow[lv]);
    return (F.S[k] || {})[lv] || {};
  }
  function condText(c, F) {
    if (c.k === 'tyinfo') return KIND.tyinfo + '(한반도 영향)';
    var s = setOf(F, c.k, c.lv), n = count(s);
    return KIND[c.k] + ' ' + LEVEL[c.lv] + ' ' + n + '개 시·군' + (n ? '(' + names(s) + ')' : '');
  }
  function condOk(c, F) {
    if (c.k === 'tyinfo') return !!F.tyInfo;
    if (!KIND[c.k] || !LEVEL[c.lv]) return false;
    return count(setOf(F, c.k, c.lv)) >= Math.max(1, +c.n || 1);
  }
  /* 규칙 계산 — { rank, reason }. reason = 맞은 묶음의 조건들 */
  function evalStages(stages, F) {
    for (var r = 4; r >= 1; r--) {
      var groups = (stages && stages[r]) || [];
      for (var i = 0; i < groups.length; i++) {
        var g = groups[i] || [];
        if (g.length && g.every(function (c) { return condOk(c, F); }))
          return { rank: r, reason: g.map(function (c) { return condText(c, F); }).join(' 그리고 ') };
      }
    }
    return { rank: 0, reason: '' };
  }
  function rulesFor(id, R) {
    R = R || window.cbStageRules;
    var t = R && R.targets && R.targets[id];
    return (t && t.mode === 'own' && t.stages) ? { own: true, stages: t.stages } : { own: false, stages: TABLE };
  }

  /* warnings: [{type, area, level}]  prelim: [{type, items:[{area, north|north_match}]}]  typhoon: [{near_kr|eff}]
     돌려줌 = 소방본부(재대본) 단계 + room(119종합상황실 단계). R(선택) = 저장 전 규칙으로 계산해 볼 때(관리자 미리 보기) */
  window.cbStage = function (warnings, prelim, typhoon, R) {
    var F = facts(warnings, prelim, typhoon);
    var out = fromFacts(F, warnings, R);
    out.cntAll = countAll(warnings, prelim);
    return out;
  };
  /* 특보 시·군 수(2026-12-25) — 종류와 상관없이(한파·강풍·건조 …) 특보가 발령된 시·군 수. 상황실 위 칸('재대본 특보'와 번갈아)과
     종합 현황 위 칸 숫자가 이 값 하나를 같이 쓴다(두 화면 숫자가 늘 같게).
     시·군마다 가장 높은 특보 하나로 센다 — 경보 > 주의보 > 예비특보. 그래서 예비+주의보+경보 = 특보가 걸린 시·군 수(최대 11).
     한 시·군에 주의보가 두 종류(진천 한파·강풍)여도 1 — 종류는 특보 목록에서 줄마다, 관서 화면에서는 그 관서 특보 개수로 본다.
     청주동부·서부는 '청주' 하나 */
  function countAll(warnings, prelim) {
    var W = {}, A = {}, P = {}, nA = 0, nP = 0;
    (warnings || []).forEach(function (w) {
      var t = String(w.type || ''), s = sigunsIn(w.area);
      A = union(A, s);
      if (t.indexOf('경보') >= 0 || w.level === 'severe') W = union(W, s);
    });
    (prelim || []).forEach(function (g) {
      (g.items || []).forEach(function (it) {
        if (!(it.north || it.north_match)) return;
        var s = sigunsIn(String(it.area || '').split('(')[0]);
        if (!count(s)) s = sigunsIn(it.area);
        P = union(P, s);
      });
    });
    Object.keys(A).forEach(function (k) { if (!W[k]) nA++; });
    Object.keys(P).forEach(function (k) { if (!A[k]) nP++; });   // 이미 주의보·경보가 걸린 시·군의 예비특보는 세지 않는다
    /* n = 특보가 걸린 시·군 수(= 예비+주의보+경보), of = 충북 시·군 수(11) — 화면에 'n / 11'(시안 A, 2026-12-25) */
    return { w: count(W), a: nA, p: nP, n: count(W) + nA + nP, of: sigunList().length };
  }
  function fromFacts(F, warnings, R) {
    var rsW = setOf(F, 'rs', 'w'), rsA = setOf(F, 'rs', 'a'), tyW = F.S.ty.w, tyA = F.S.ty.a, rsP = setOf(F, 'rs', 'p'), tyP = F.S.ty.p;

    // 한 줄 기준(short) — 화면에 '주의 · 호우 주의보 3개'처럼 단계 이름 옆에 붙인다. 단계 계산과 별개로 지금 걸린 특보를 그대로
    var rsName = [count(F.S.rain.a) || count(F.S.rain.p) ? '호우' : '', count(F.S.snow.a) || count(F.S.snow.p) ? '대설' : ''].filter(Boolean).join('·') || '호우';
    var nW = count(rsW), nA = count(rsA), nP = count(rsP), nAo = nA - nW, tW = count(tyW), tA = count(tyA);
    var rsShort = rsName + ' ' + [nW ? '경보 ' + nW + '개' : '', nAo > 0 ? '주의보 ' + nAo + '개' : ''].filter(Boolean).join(' · ');
    var tyShort = '태풍 ' + [tW ? '경보 ' + tW + '개' : '', (tA - tW) > 0 ? '주의보 ' + (tA - tW) + '개' : ''].filter(Boolean).join(' · ');

    var hqR = rulesFor('hq', R), roomR = rulesFor('room', R);
    var best = evalStages(hqR.stages, F), room = evalStages(roomR.stages, F);
    function shortOf(b) {
      if (!b.rank) return '';
      if (/^태풍/.test(b.reason)) return /태풍정보/.test(b.reason) ? '태풍정보 발표' : tA ? tyShort : '태풍 예비특보';
      if (/예비특보/.test(b.reason) && !/주의보|경보 /.test(b.reason.replace(/예비특보/g, ''))) return rsName + ' 예비특보 ' + nP + '개';
      return rsShort;
    }
    // 광역적 경보 — 3단계 자동 조건이 없을 때(재대본 표 그대로)만 '3단계 발령 검토'를 알린다
    var review = '';
    if (!(hqR.stages[4] || []).length) {
      if (F.wide.rs || nW >= WIDE_N) review = '광역적 경보(경보 ' + (F.wide.rs ? '도 전역' : nW + '개 시·군') + ') — 3단계 발령 검토';
      if (F.wide.ty || tW >= WIDE_N) review = '태풍 광역적 경보(' + (F.wide.ty ? '도 전역' : tW + '개 시·군') + ') — 3단계 발령 검토';
    }

    // 시·군 수(호우·대설·태풍 — 재대본 비상단계를 정하는 특보) — 상황실 '재대본 특보' 숫자 칸(2026-11-16, 이름 2026-12-25). 시·군마다 가장 높은 것 하나로 센다:
    // 경보 시·군은 주의보에서, 주의보·경보 시·군은 예비에서 뺀다 → 예비+주의보+경보 = n(그 칸에 걸린 시·군 수, 최대 11).
    // (2026-12-25 사용자 결정 — '특보 시·군 수'처럼 합이 n 이 되게. 화면 숫자만이고, 비상단계 판정·단계 글은 위 규칙의 기준 셈 그대로)
    var cW = union(rsW, tyW), cA = union(rsA, tyA), cP = union(rsP, tyP), nAo2 = 0, nP2 = 0;
    Object.keys(cA).forEach(function (k) { if (!cW[k]) nAo2++; });
    Object.keys(cP).forEach(function (k) { if (!cA[k] && !cW[k]) nP2++; });
    var cnt = { w: count(cW), a: nAo2, p: nP2, n: count(cW) + nAo2 + nP2, of: sigunList().length };
    /* 단계에 못 미칠 때 한 줄 — 주의보 1~2개 시·군이면 '특보 없음'이 아니라 그 특보를 그대로(단계 기준 미만) */
    var none0 = nA ? rsShort : tA ? tyShort : ((warnings || []).length ? '호우·대설·태풍 특보 없음' : '발효 특보 없음');
    var BIG = ['평상', '준비', '1단계', '2단계', '3단계'];
    var s = STAGES[best.rank];
    var hazard = /^태풍/.test(best.reason) ? '태풍' : (best.rank ? '대설·호우' : '');
    function roomOut(rank, reason) {
      return { rank: rank, big: BIG[rank], name: STAGES[rank].name, step: STAGES[rank].step, color: STAGES[rank].color,
               reason: reason, own: roomR.own, label: TARGETS.room };
    }
    /* 재대본이 직접 발령한 단계(상황실 화면에서 지정, 24시간 유효) — 있으면 자동 계산 대신 그 단계(2026-11-16).
       소방본부·상황실 모두 그 단계. 자동 계산값은 autoRank·autoBig 로 남겨 화면이 '특보 기준 N단계'를 함께 보여 줄 수 있게 한다 */
    var ov = window.cbStageOv && window.cbStageOv.active();
    if (typeof window.CB_DEMO_STAGE === 'number') ov = { rank: window.CB_DEMO_STAGE, at: '시연' };   // 시연 3단계 = 재대본 발령 가정
    if (ov) {
      var auto = s;
      s = STAGES[ov.rank];
      return { rank: s.rank, key: s.key, name: s.name, step: s.step, color: s.color, hazard: hazard, cnt: cnt,
               big: BIG[s.rank], short: best.rank ? shortOf(best) : none0,
               reason: '충북 재대본 발령(' + ov.at + ')',
               manual: true, manualAt: ov.at, manualDuty: ov.duty || null, autoRank: auto.rank, autoBig: BIG[auto.rank], review: '', blink: s.rank >= 4,
               hqOwn: hqR.own, room: roomOut(s.rank, '충북 재대본 발령(' + ov.at + ')') };
    }
    return { rank: s.rank, key: s.key, name: s.name, step: s.step, color: s.color, hazard: hazard, cnt: cnt,
             big: BIG[s.rank],          // 크게 쓰는 글자
             // 한파·폭염 등 단계에 안 넣는 특보만 있을 때 '발효 특보 없음'이라 쓰면 사실과 다르다
             short: (best.rank ? shortOf(best) : none0) + (review ? ' · ⚠ 3단계 발령 검토' : ''),   // 단계 이름 옆 한 줄 기준
             reason: (best.rank ? best.reason : none0) + (review ? ' · ' + review : ''),
             review: review, blink: s.rank >= 4,   // 3단계(자동 조건을 넣었거나 재대본 발령)면 점멸
             hqOwn: hqR.own, room: roomOut(room.rank, room.reason) };
  }
  window.cbStage.STAGES = STAGES;
  window.cbStage.TABLE = TABLE;
  window.cbStage.KIND = KIND;
  window.cbStage.LEVEL = LEVEL;
  window.cbStage.TARGETS = TARGETS;
  /* 미리 보기(관리자 화면) — 가상 숫자 v 와 규칙 R 로 계산 */
  window.cbStage.preview = function (v, R) { return fromFacts(factsFromCounts(v), [], R); };
  window.cbStage.sigunCount = function () { return sigunList().length; };

  /* 특보 목록 정리(2026-12-25) — 종합 '특보 · 재난문자' 목록·상황실 특보 상세가 같이 쓴다.
     서버는 기상청 특보현황(시각만 '14:00')과 API 허브(발표 시각 '12/25 11:00')를 합치는데, '영동'·'영동군'처럼
     이름이 달라 같은 특보가 두 번 들어온다. 그래서
       ① 지역 이름을 맞춘다('영동군'→'영동', '제천시'→'제천', 시도 전체 '충청북도'→관서 구역 전부)
       ② 발표 시각이 있는 허브 자료가 덮는 같은 특보(현황 쪽)는 뺀다
       ③ 같은 종류 경보가 걸린 지역의 주의보는 뺀다(한파주의보 → 한파경보로 올라간 곳)
       ④ 같은 특보·같은 시각은 한 줄로, 지역 이름은 이어 쓴다
       ⑤ 관서 구역이 모두 들었으면 지역은 '충청북도 전체' 한 마디로
     돌려줌 = [{type, time(발표), ef(발효 — 허브 자료에만), area, level}] — 경보 먼저, 그다음 들어온 차례.
     area 의 '충청북도 전체'를 관서에 맞출 때는 cbWarnWide 로 시도 전체인지 본다. */
  window.cbWarnGroup = function (warnings) {
    function areasOf(w) { return areaNames(w.area); }
    function bo(w) { return String(w.type || '').indexOf('경보') >= 0 || w.level === 'severe'; }
    function kind(t) { return String(t || '').replace(/(주의보|경보)$/, ''); }
    function dated(w) { return /\//.test(String(w.time || '')); }
    var L = (warnings || []).map(function (w) { return { w: w, a: areasOf(w) }; });
    function covered(x, area, test) {
      return L.some(function (y) { return y !== x && test(y) && y.a.indexOf(area) >= 0; });
    }
    var g = {}, order = [];
    L.forEach(function (x) {
      var t = String(x.w.type || '').trim(); if (!t) return;
      var keep = x.a.filter(function (a) {
        if (!dated(x.w) && covered(x, a, function (y) { return dated(y.w) && y.w.type === t; })) return false;   // ②
        if (!bo(x.w) && covered(x, a, function (y) { return bo(y.w) && kind(y.w.type) === kind(t); })) return false;   // ③
        return true;
      });
      if (x.a.length && !keep.length) return;
      var key = t + '|' + (x.w.time || ''), o = g[key];
      if (!o) { o = g[key] = { type: t, time: x.w.time || '', ef: '', level: bo(x.w) ? 'severe' : (x.w.level || 'warning'), areas: [] }; order.push(key); }
      if (!o.ef && x.w.ef) o.ef = x.w.ef;
      keep.forEach(function (a) { if (o.areas.indexOf(a) < 0) o.areas.push(a); });
    });
    var zones = sigunZones();
    function allIn(areas) { return zones.length > 0 && zones.every(function (z) { return areas.indexOf(z) >= 0; }); }
    return order.map(function (k, i) { var o = g[k]; return { type: o.type, time: o.time, ef: o.ef, level: o.level, area: allIn(o.areas) ? wideAll() : o.areas.join(', '), _i: i }; })
      .sort(function (a, b) { return ((b.level === 'severe') - (a.level === 'severe')) || (a._i - b._i); });
  };

  /* 특보 통보문 한 장(PDF) — 기상지청이 통보문마다 내는 문서(발표구역·발효현황 지도 + 해당구역·발효시각·참고사항).
     주소는 발표 시각·지청 번호·통보문 번호로 정해진다 */
  /* 누른 특보의 통보문 찾기 — 제목·해당구역에 그 특보가 '발표·변경'으로 나온 가장 최근 것.
     (다른 특보 통보문도 '특보 발효현황'에 그 특보가 적혀 있어 현황 글로는 찾지 않는다) 없으면 -1 */
  /* 해제된 특보(2027-01-02) — 통보문(bulletins.warnings_full)의 '(1) 강풍주의보 해제 : 충청북도(영동)' 줄에서 찾아,
     해제 뒤 hours 시간(기본 6) 동안만 돌려준다. 같은 특보가 같은 지역에 다시 걸려 있으면(warnings) 뺀다.
     돌려줌 = [{type, area, time:'M/D HH:MM'(해제 시각), level, lifted:true, bk(통보문 차례)}] — 최근 해제 먼저.
     화면은 회색으로만 보이고 특보 수·비상단계에는 넣지 않는다 */
  function bullArea(s) {   // '충청북도(영동)' → '영동' · '충청북도' → 그대로 · '충청북도(청주서부 제외)' → 나머지 관서
    s = String(s || '').trim(); var m = s.match(/^([^()]+)\((.+)\)$/);
    if (!m) return s;
    if (/제외/.test(m[2])) { var no = areaNames(m[2].replace(/제외/g, '')); return areaNames(m[1]).filter(function (z) { return no.indexOf(z) < 0; }).join(', '); }
    return m[2];
  }
  function bullTime(txt, type, tmFc) {   // 발효시각 칸 '(1) 강풍주의보 해제 : 2027년 01월 01일 12시 00분' → Date. 없으면 통보문 시각
    var m = null;
    String(txt || '').split(/\r?\n/).some(function (L) { if (L.indexOf(type) >= 0 && L.indexOf('해제') >= 0) { m = L.match(/(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일\s*(\d{1,2})시\s*(\d{1,2})분/); return !!m; } });
    if (m) return new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]);
    var t = String(tmFc || ''); return t.length >= 12 ? new Date(+t.slice(0, 4), t.slice(4, 6) - 1, +t.slice(6, 8), +t.slice(8, 10), +t.slice(10, 12)) : null;
  }
  window.cbWarnLifted = function (bulletins, warnings, hours) {
    var list = ((bulletins || {}).warnings_full) || [], now = Date.now(), lim = (hours || 6) * 36e5, out = [], seen = {};
    var act = (warnings || []).map(function (w) { return { t: String(w.type || '').trim(), a: areaNames(w.area) }; });
    list.forEach(function (b, bk) {
      String((b && b.current) || '').split(/\r?\n/).forEach(function (L) {
        var m = L.match(/^\s*(?:\(\d+\)\s*)?(\S+?(?:주의보|경보))\s*해제\s*:\s*(.+?)\s*$/); if (!m) return;
        var type = m[1], d = bullTime(b.time, type, b.tmFc); if (!d || isNaN(d) || now - d > lim || d - now > 36e5) return;
        var area = bullArea(m[2]), names = areaNames(area);
        names = names.filter(function (z) { return !act.some(function (x) { return x.t === type && x.a.indexOf(z) >= 0; }); });
        if (!names.length || seen[type + '|' + names.join(',')]) return; seen[type + '|' + names.join(',')] = 1;
        var zs = sigunZones(), all = zs.length > 0 && zs.every(function (z) { return names.indexOf(z) >= 0; });
        out.push({ type: type, area: all ? wideAll() : names.join(', '), lifted: true, bk: bk, _d: +d,
                   level: type.indexOf('경보') >= 0 ? 'severe' : 'warning',
                   time: (d.getMonth() + 1) + '/' + d.getDate() + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) });
      });
    });
    return out.sort(function (x, y) { return y._d - x._d; });
  };
  /* ── 시연 자료(종합·상황실 ▶ 시연) ──
     cbDemoTimes(list) — 시나리오의 고정 시각(특보 15:42 · 문자 15:44 …)을 '지금' 기준으로 통째로 옮긴다. 간격은 그대로,
       가장 늦은 시각이 지금 10분 전이 되게. 가장 늦은 시각 = 시계 한 바퀴에서 그다음 시각까지 간격이 가장 큰 것
       (전날 밤 21:05 와 새벽 05:20~06:12 가 섞여도 06:12 를 고른다). 'HH:MM'으로 시작하는 time(과 특보의 ef)만 바꾼다. 재해 화면도 쓴다.
     cbDemoBulletins(c, lifts) — 시연 특보에 맞는 가짜 통보문을 만든다. 실제 통보문이 남아 있으면 시연 호우경보를 눌러도
       실제 한파주의보 통보문이 떴다. 특보 w.efAfter(분) 가 있으면 발효 시각 ef = 발표 + 그만큼(없으면 발표와 같은 시각).
       lifts = [{type, area, ago(분)}] — 해제 통보문(해제 뒤 6시간 회색 줄, cbWarnLifted). 통보문 번호·PDF 는 없다(글만) */
  window.cbDemoTimes = function (list) {
    var re = /^(\d\d):(\d\d)/, p2 = function (n) { return (n < 10 ? '0' : '') + n; }, ms = [];
    (list || []).forEach(function (o) { var m = re.exec(String((o && o.time) || '')); if (m) ms.push((+m[1]) * 60 + (+m[2])); });
    if (!ms.length) return;
    var u = ms.filter(function (v, i) { return ms.indexOf(v) === i; }).sort(function (a, b) { return a - b; }), anchor = u[u.length - 1], best = -1;
    u.forEach(function (v, i) { var gap = (i + 1 < u.length ? u[i + 1] - v : u[0] + 1440 - v); if (gap > best) { best = gap; anchor = v; } });
    var d = new Date(), sh = (d.getHours() * 60 + d.getMinutes() - 10) - anchor;
    var mv = function (s) { var m = re.exec(s); if (!m) return s; var t = (((+m[1]) * 60 + (+m[2]) + sh) % 1440 + 1440) % 1440; return p2(Math.floor(t / 60)) + ':' + p2(t % 60) + s.slice(5); };
    (list || []).forEach(function (o) { if (!o) return; o.time = mv(String(o.time || '')); if (o.ef) o.ef = mv(String(o.ef)); });
  };
  window.cbDemoBulletins = function (c, lifts) {
    var p2 = function (n) { return (n < 10 ? '0' : '') + n; }, now = new Date();
    var at = function (hm) { var m = /^(\d\d):(\d\d)/.exec(String(hm || '')); if (!m) return null;   // 'HH:MM' → 오늘(지금보다 늦으면 어제)
      var d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), +m[1], +m[2]); if (d - now > 36e5) d.setDate(d.getDate() - 1); return d; };
    var md = function (d) { return p2(d.getMonth() + 1) + '/' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()); };
    var ko = function (d) { return d.getFullYear() + '년 ' + p2(d.getMonth() + 1) + '월 ' + p2(d.getDate()) + '일 ' + p2(d.getHours()) + '시 ' + p2(d.getMinutes()) + '분'; };
    var zone = function (a) { return window.cbWarnWide(a) ? '충청북도' : '충청북도(' + a + ')'; };
    var W = c.warnings || [], list = [];
    W.forEach(function (w) { var d = at(w.time); if (!d) return;
      var e = new Date(+d + (w.efAfter || 0) * 6e4); w.time = md(d); w.ef = md(e); delete w.efAfter; w._d = d; w._e = e; });
    var summary = W.map(function (w) { return 'o ' + w.type + ' : ' + zone(w.area); }).join('\n') || 'o 없음';
    W.forEach(function (w) { if (!w._d) return;
      list.push({ title: w.type + ' 발표', current: '(1) ' + w.type + ' 발표 : ' + zone(w.area), time: '(1) ' + w.type + ' 발표 : ' + ko(w._e),
                  extra: '', summary: summary, prelim: 'o 없음', other: 'o 시연 — 실제 통보문이 아닙니다', tmFc: '', seq: '', _d: +w._d });
      delete w._d; delete w._e; });
    (lifts || []).forEach(function (l) { var d = new Date(+now - (l.ago || 60) * 6e4);
      list.push({ title: l.type + ' 해제', current: '(1) ' + l.type + ' 해제 : ' + zone(l.area), time: '(1) ' + l.type + ' 해제 : ' + ko(d),
                  extra: '', summary: summary, prelim: 'o 없음', other: 'o 시연 — 실제 통보문이 아닙니다', tmFc: '', seq: '', _d: +d }); });
    list.sort(function (a, b) { return b._d - a._d; }).forEach(function (b) { delete b._d; });
    c.bulletins = Object.assign({}, c.bulletins || {}, { warnings_full: list });
    return c;
  };
  window.cbWarnFor = function (list, type) {
    var k = -1; type = String(type||'');
    (list||[]).some(function (b, i) { var t = String((b&&b.title)||''), c = String((b&&b.current)||'');
      if (t.indexOf('해제') < 0 && (t + c).indexOf(type) >= 0) { k = i; return true; } });
    return k;
  };
  window.cbWarnPdf = function (b, stn) {
    var t = String((b || {}).tmFc || '').slice(0, 12);
    if (t.length < 12 || b.seq == null || b.seq === '') return null;
    var name = 'KTKO50_' + t + '_' + (stn || 131) + '_' + b.seq;
    return { url: 'https://www.weather.go.kr/w/repositary/xml/wrn/pdf/' + name + '.pdf', name: name,
             file: '특보통보문_제' + (+t.slice(4, 6)) + '-' + b.seq + '호_' + t.slice(4, 8) + '_' + t.slice(8, 12) + '.png' };
  };

  /* 통보문 PDF → 이미지(2026-12-31) — 대화방에 올리려고 캡처하던 것을 바로 저장·복사하게.
     기상청은 다른 주소에서 PDF 를 읽는 것을 막아 운영 서버가 대신 받는다(tools/live_local.py /api/wrnpdf).
     PDF.js 로 그린 뒤 문서 가운데 빈 칸(참고사항과 맨 아래 안내 사이)을 줄여 한 화면에 다 들어오게 한다.
     box 에 '불러오는 중' → 이미지 + [이미지 저장][이미지 복사]. 안 되면(서버 길 없음·PDF 아직 없음·PDF.js 못 받음) fallback(box) */
  var PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/';
  function pdfjsLoad() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (pdfjsLoad.p) return pdfjsLoad.p;
    pdfjsLoad.p = new Promise(function (ok, no) {
      var s = document.createElement('script'); s.src = PDFJS + 'pdf.min.js';
      s.onload = function () { if (!window.pdfjsLib) return no(); window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js'; ok(window.pdfjsLib); };
      s.onerror = function () { pdfjsLoad.p = null; no(); };
      document.head.appendChild(s);
    });
    return pdfjsLoad.p;
  }
  function squeeze(cv) {   // 가운데 빈 줄 묶음(테두리 선만 지나는 줄)을 줄인다 — 위아래 여백도 같이
    var w = cv.width, h = cv.height, px = cv.getContext('2d').getImageData(0, 0, w, h).data, x0 = Math.round(w * .07), x1 = Math.round(w * .93);
    var ink = new Array(h);
    for (var y = 0; y < h; y++) { var on = false;
      for (var x = x0; x < x1; x += 2) { var i = (y * w + x) * 4; if (px[i] < 200 || px[i + 1] < 200 || px[i + 2] < 200) { on = true; break; } }
      ink[y] = on; }
    var keep = Math.round(h * .015), segs = [], y0 = null, run = 0, out = 0;
    for (y = 0; y <= h; y++) {
      if (y < h && !ink[y]) { run++; continue; }
      // y = 글이 있는 줄(또는 끝). 그 앞 빈 줄 run 개 중 keep 개만 남긴다(맨 위·맨 아래는 keep 만큼 여백)
      var a = y - run, keepN = Math.min(run, keep);
      if (run) segs.push([a, a + keepN]);
      if (y < h) segs.push([y, y + 1]);
      run = 0;
    }
    var merged = []; segs.forEach(function (s) { var m = merged[merged.length - 1]; if (m && m[1] === s[0]) m[1] = s[1]; else merged.push(s.slice()); });
    merged.forEach(function (s) { out += s[1] - s[0]; });
    var o = document.createElement('canvas'); o.width = w; o.height = out; var g = o.getContext('2d'), at = 0;
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, out);
    merged.forEach(function (s) { var n = s[1] - s[0]; g.drawImage(cv, 0, s[0], w, n, 0, at, w, n); at += n; });
    return o;
  }
  window.cbWarnPdfImage = function (pdf) {
    if (!pdf) return Promise.reject();
    return pdfjsLoad().then(function (lib) {
      return lib.getDocument({ url: '/api/wrnpdf?f=' + encodeURIComponent(pdf.name), isEvalSupported: false }).promise;
    }).then(function (doc) { return doc.getPage(1); }).then(function (page) {
      var v0 = page.getViewport({ scale: 1 }), v = page.getViewport({ scale: 1600 / v0.width });
      var cv = document.createElement('canvas'); cv.width = Math.round(v.width); cv.height = Math.round(v.height);
      var g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
      return page.render({ canvasContext: g, viewport: v }).promise.then(function () { return squeeze(cv); });
    }).then(function (cv) {
      return new Promise(function (ok, no) { cv.toBlob(function (bl) { bl ? ok(bl) : no(); }, 'image/png'); });
    });
  };
  window.cbWarnPdfFill = function (box, pdf, fallback, opt) {
    opt = opt || {};
    if (!box) return;
    function fail() { box.innerHTML = ''; if (typeof fallback === 'function') fallback(box); else box.innerHTML = fallback || ''; }
    if (!pdf) return fail();
    box.innerHTML = '<div style="padding:28px 0;text-align:center;opacity:.7">통보문 불러오는 중…</div>';
    var done = false, to = setTimeout(function () { if (!done) { done = true; fail(); } }, 15000);
    window.cbWarnPdfImage(pdf).then(function (blob) {
      if (done) return; done = true; clearTimeout(to);
      if (!document.body.contains(box)) return;   // 그 사이 창을 닫았다
      var u = URL.createObjectURL(blob);
      var BTN = 'padding:8px 14px;border-radius:10px;border:1.5px solid currentColor;background:transparent;color:inherit;font:inherit;font-size:' + (opt.btnSize || '14px') + ';font-weight:700;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center';
      box.innerHTML = '<img alt="특보 통보문" src="' + u + '" style="display:block;max-width:100%;max-height:' + (opt.maxH || '70vh') + ';margin:0 auto;background:#fff;border-radius:6px">'
        + '<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:10px">'
        + '<a download="' + pdf.file + '" href="' + u + '" style="' + BTN + '">이미지 저장</a>'
        + '<button type="button" data-copy="1" style="' + BTN + '">이미지 복사</button>'
        + '<a href="' + pdf.url + '" target="_blank" rel="noopener" style="' + BTN + '">PDF 원본 ↗</a></div>';
      var cb = box.querySelector('[data-copy]');
      if (cb) cb.onclick = function () {
        // 브라우저는 https 주소(또는 이 PC 의 localhost)에서만 이미지를 클립보드에 넣게 한다 — http 로 열었으면 그림 오른쪽 클릭으로
        if (!(window.isSecureContext && navigator.clipboard && window.ClipboardItem)) {
          cb.textContent = '여기선 안 됨 — 그림을 오른쪽 클릭(휴대폰은 길게 누르기) → 이미지 복사';
          setTimeout(function () { cb.textContent = '이미지 복사'; }, 5000);
          return;
        }
        navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(function () { cb.textContent = '복사됨 ✓'; },
          function () { cb.textContent = '복사 안 됨 — 이미지 저장을 쓰세요'; });
        setTimeout(function () { cb.textContent = '이미지 복사'; }, 4000);
      };
    }, function () { if (done) return; done = true; clearTimeout(to); fail(); });
  };

  /* 특보 지역 이름 목록 — '영동군'→'영동', 시·군 이름만 온 청주('청주')는 맡은 관서들('청주동부','청주서부')로. 중복 없이 */
  function splitOffices(sg) {   // '청주' → ['청주동부','청주서부'] (시·군 하나를 나눠 맡는 관서들), 아니면 []
    var a = conf().admin || {};
    return Object.keys(a).filter(function (o) { return o !== sg && o.indexOf(sg) === 0 && String(a[o]).replace(/(시|군)$/, '') === sg; });
  }
  /* 시도 전체 이름 — '충청북도'·'충북'(특보현황은 이렇게 통째로 쓴다). '충북남부' 같은 권역은 전체가 아니다 */
  function wideFull() { var c = conf(); return [c.label || '충청북도', '충청북도', '충북']; }
  function wideAll() { return (conf().label || '충청북도') + ' 전체'; }
  function sigunZones() { var c = conf(); return (c.order || Object.keys(c.admin || {})).slice(); }   // 관서 = 특보 구역
  /* 지역 조각 하나가 시도 전체인가 — '충청북도', '충청북도 전체', '충청북도(전체)' */
  window.cbWarnWide = function (p) {
    p = String(p || '').trim().replace(/\s*\(?전체\)?$/, '');
    return wideFull().indexOf(p) >= 0;
  };
  function areaNames(area) {
    var a = conf().admin || {}, out = [];
    String(area || '').split(/[,·\/]/).forEach(function (p) {
      p = p.trim(); if (!p) return;
      if (window.cbWarnWide(p)) { sigunZones().forEach(function (q) { if (out.indexOf(q) < 0) out.push(q); }); return; }
      if (!a[p]) p = p.replace(/(시|군)$/, '');
      var sp = a[p] ? [] : splitOffices(p);
      (sp.length ? sp : [p]).forEach(function (q) { if (out.indexOf(q) < 0) out.push(q); });
    });
    return out;
  }
  /* 특보 지역 글(2026-12-25) — 화면에 특보 지역을 쓸 때는 모두 이것으로(종합 목록·윗줄, 상황실 특보 칸·상세 창, 재해 특보 띠, 알림).
     · 한 시·군을 나눠 맡는 관서(청주동부·청주서부)가 둘 다 걸리면 시·군 이름 '청주' 하나로 — 지역 이름을 세다 청주를 두 번 세지 않게.
       한쪽만 걸리면 그 이름 그대로('청주동부') — 기상청 특보 구역은 청주를 동부·서부로 나눈다(2026-12-26 '충청북도(청주서부 제외)' 한파주의보.
       예전엔 늘 둘 다 걸린다고 보고 '청주'로만 써서 어느 쪽인지 보이지 않았다)
     · 차례는 관서 차례(region.js order) — 관서 표와 같은 차례
     · n = 시·군 수(청주는 하나). cnt = 2곳 이상이면 '(N개 시·군)'. label = text + ' ' + cnt
       (label 의 cnt 안 빈칸은 줄바꿈 없는 빈칸 — 줄 끝에서 '(10개 / 시·군)'으로 쪼개지지 않게. 글 상자(HTML)에서는 cnt 를 nowrap 으로 감싼다)
     돌려줌 = { text, n, cnt, label, parts:[{ text, names }] } — parts 는 한 덩어리씩(상세 창이 고른 관서 덩어리에 밑줄) */
  window.cbAreaText = function (area) {
    var a = conf().admin || {}, order = conf().order || [];
    var rank = function (p) { var i = order.indexOf(p); return i < 0 ? 999 : i; };
    var names = areaNames(area).map(function (p, i) { return { p: p, i: i }; })
      .sort(function (x, y) { return (rank(x.p) - rank(y.p)) || (x.i - y.i); }).map(function (o) { return o.p; });
    var zones = sigunZones();
    if (zones.length && zones.every(function (z) { return names.indexOf(z) >= 0; }))   // 관서 구역 전부 → '충청북도 전체' 한 마디(시·군 수는 안 붙인다)
      return { text: wideAll(), n: count(sigunsIn(area)), cnt: '', label: wideAll(), parts: [{ text: wideAll(), names: zones }] };
    var parts = [], bySg = {};
    names.forEach(function (p) {
      var sg = String(a[p] || '').replace(/(시|군)$/, '');
      if (sg && p !== sg && p.indexOf(sg) === 0) {   // 청주동부·청주서부 → '청주' 하나
        if (!bySg[sg]) { bySg[sg] = { text: sg, names: [] }; parts.push(bySg[sg]); }
        bySg[sg].names.push(p);
      } else parts.push({ text: p, names: [p] });
    });
    Object.keys(bySg).forEach(function (sg) {   // 한쪽만 걸렸으면 '청주' 대신 그 관서 이름
      var o = bySg[sg];
      if (splitOffices(sg).some(function (x) { return o.names.indexOf(x) < 0; })) o.text = o.names.join(', ');
    });
    var text = parts.map(function (o) { return o.text; }).join(', '), n = count(sigunsIn(area));
    var cnt = n >= 2 ? '(' + n + '개 시·군)' : '';
    return { text: text, n: n, cnt: cnt, label: text + (cnt ? ' ' + cnt.replace(/ /g, ' ') : ''), parts: parts };
  };

  /* 특보 시각(2026-12-25) — 재난문자·지진과 같은 규칙: 오늘 'HH:MM' · 어제 '어제 HH:MM' · 그 전 'M/D HH:MM'
     (상황실 cbTimeLabel · 종합 eqTime 과 같은 표기). 자료의 특보 시각은 'M/D HH:MM'(API 허브) 또는 'HH:MM'(특보현황 — 날짜가 없어 그대로).
     'YYYY-MM-DD HH:MM'·'YYYYMMDDHHMM' 도 받는다. 모르는 모양은 받은 그대로 */
  window.cbWarnTime = function (t) {
    var s = String(t == null ? '' : t).trim(), now = new Date(), m, d = null;
    if ((m = s.match(/^(\d{4})[-.\/](\d{1,2})[-.\/](\d{1,2})[ T](\d{1,2}):(\d{2})/))) d = new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]);
    else if ((m = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/))) d = new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]);
    else if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})/))) {
      d = new Date(now.getFullYear(), m[1] - 1, +m[2], +m[3], +m[4]);
      if (d - now > 2 * 864e5) d.setFullYear(d.getFullYear() - 1);   // 1월 1일에 받은 '12/31 …' = 지난해
    }
    if (!d || isNaN(d)) return s;
    var hm = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2), y = new Date(now.getTime() - 864e5);
    if (d.toDateString() === now.toDateString()) return hm;
    if (d.toDateString() === y.toDateString()) return '어제 ' + hm;
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hm;
  };
  /* 특보 발표·발효 시각 한 줄 — '12/31 11:00 발표 · 12/31 21:00 발효'. 발효 시각을 모르면 발표만, 같으면 '발표·발효' */
  window.cbWarnWhen = function (w) {
    var f = window.cbWarnTime(w && w.time), e = w && w.ef ? window.cbWarnTime(w.ef) : '';
    if (w && w.lifted) return f ? f + ' 해제' : '해제';
    if (!f) return e ? e + ' 발효' : '';
    return !e ? f + ' 발표' : e === f ? f + ' 발표·발효' : f + ' 발표 · ' + e + ' 발효';
  };

  /* ── 재대본 비상단계 직접 지정(2026-11-16) ── 서버(.data/stage.json)를 1분마다 읽는다. 24시간 지나면 서버·화면 모두 자동으로.
     set(rank) — 0 평상 ~ 4 3단계, null 이면 자동. 바뀌면 상황실(wallReapply)·다른 화면(cbstage 이벤트)이 다시 그린다 */
  window.cbStageOv = (function () {
    var v = null, key = '';
    function active() { return (v && typeof v.rank === 'number' && (!v.until || v.until * 1000 > Date.now())) ? v : null; }
    function changed() {
      try { if (window.wallReapply) window.wallReapply(); } catch (e) {}
      try { window.dispatchEvent(new Event('cbstage')); } catch (e) {}
    }
    var rkey = '';
    function take(d) { var k = JSON.stringify(d || null); v = d || null; if (k !== key) { key = k; changed(); } }
    /* 비상단계 기준(관리자 '비상단계 · 근무' 탭) — 바뀌면 다시 그린다. 없으면 재대본 표(TABLE) */
    function takeRules(R) { var k = JSON.stringify(R || null); if (k !== rkey) { rkey = k; window.cbStageRules = R || null; changed(); } }
    function load() {
      return fetch('api/feedback?stage=1', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) { if (j && j.ok) { if ('rules' in j) takeRules(j.rules); take(j.stage); } return j; }).catch(function () { return null; });
    }
    /* 지정 번호 확인만 — 지정 창의 [확인]. 맞아야 단계 단추가 켜진다(2026-11-16) */
    function check(pin) {
      return fetch('api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'cbweather' },
        body: JSON.stringify({ action: 'stage_pin_check', pin: pin || '' }) })
        .then(function (r) { return r.json().catch(function () { return { ok: false, err: '서버 응답 오류(' + r.status + ')' }; }); })
        .then(function (j) {
          if (j && !j.ok && /내용을 적어/.test(j.err || '')) j.err = '서버가 아직 예전 버전입니다 — 서버.bat 을 껐다 켠 뒤 다시 하세요';
          return j;
        }).catch(function () { return { ok: false, err: '서버에 연결하지 못했습니다' }; });
    }
    /* pin = 지정 번호(서버 PC 는 없어도 된다) · duty = 직접 쓴 비상근무 [{who,what}] 또는 null(기준표대로) */
    function set(rank, pin, duty) {
      return fetch('api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'cbweather' },
        body: JSON.stringify({ action: 'stage_set', rank: rank, pin: pin || '', duty: duty || null }) })
        .then(function (r) { return r.json().catch(function () { return { ok: false, err: '서버 응답 오류(' + r.status + ')' }; }); })
        .then(function (j) {
          if (j && j.ok) { take(j.stage); return j; }
          var err = (j && j.err) || '저장하지 못했습니다';
          if (/내용을 적어/.test(err)) err = '서버가 아직 예전 버전입니다 — 서버.bat 을 껐다 켠 뒤 다시 하세요';
          return { ok: false, err: err };
        }).catch(function () { return { ok: false, err: '서버에 연결하지 못했습니다' }; });
    }
    if (typeof fetch === 'function' && !window.CB_STAGE_NOAUTO) { load(); setInterval(load, 60000); }
    return { active: active, load: load, set: set, check: check, takeRules: takeRules };
  })();

  /* ❄️ 대설·결빙 카드 판정 — 눈이 오거나 올 때 '침수·수난 출동' 자리에 대신 띄운다(지도·상황실 공통).
     warnTypes: 그 관서 특보 종류들 · hourly: 단기예보 시간별 [{snow(cm), weather}] · fcst6: 초단기예보 [{pty_txt|pty}]
     단계: 대설경보 또는 24시간 예상 적설 20cm↑ = 경계 · 대설주의보 또는 5cm↑ = 주의 · 눈 예보만 = 관심
     (5·20cm 는 대설주의보·경보 기준). 눈 기미가 없으면 null → 침수·수난 카드를 그대로 쓴다. */
  window.cbSnow = function (warnTypes, hourly, fcst6) {
    var T = (warnTypes || []).join(' '), hw = (hourly || []).slice(0, 24);
    var sum = hw.reduce(function (a, h) { var v = +(h && h.snow); return a + (isNaN(v) ? 0 : v); }, 0);
    var SN = /눈|진눈깨비/;
    var snowy = /대설/.test(T) || sum > 0 || hw.some(function (h) { return h && SN.test(String(h.weather || '')); })
              || (fcst6 || []).some(function (f) { return f && SN.test(String(f.pty_txt || f.pty || '')); });
    if (!snowy) return null;
    var k, lv;
    if (/대설경보/.test(T) || sum >= 20) { k = 2; lv = '경계'; }
    else if (/대설주의보/.test(T) || sum >= 5) { k = 1; lv = '주의'; }
    else { k = 1; lv = '관심'; }
    var w = /대설경보/.test(T) ? '대설경보 발효 · ' : (/대설주의보/.test(T) ? '대설주의보 발효 · ' : '');
    var amt = sum > 0 ? ('24시간 예상 적설 ' + (sum < 1 ? '1cm 미만' : (Math.round(sum * 10) / 10) + 'cm')) : '눈 예보';
    return { k: k, level: lv, note: w + amt + ' · 제설·빙판·고립 유의' };
  };

  /* 다음 아침(03~09시) 최저 — 시간별 [{hour:'6시', temp}] 에서. { t, tomorrow:자정을 넘긴 뒤의 아침인가 } */
  window.cbMorningLow = function (hourly) {
    var best = null, tomorrow = false, crossed = false, prev = null;
    (hourly || []).slice(0, 24).some(function (h) {
      var n = parseInt(h && h.hour, 10), t = h ? +h.temp : NaN;
      if (isNaN(n)) return false;
      if (prev !== null && n < prev) crossed = true;
      prev = n;
      if (n >= 3 && n <= 9) { if (!isNaN(t) && (best === null || t < best)) { best = t; tomorrow = crossed; } }
      else if (best !== null && n > 9) return true;
      return false;
    });
    return { t: best, tomorrow: tomorrow };
  };

  /* 폭우 안전장치 — 관서 강수는 대표 관측소 값이라 관할 다른 지점의 집중호우가 안 보인다.
     화면에 쓰는 지점(aws.stn) 말고 다른 지점이 집중호우 기준을 넘으면 돌려준다. 심한 순.
     기준: 1시간 50mm·12시간 180mm 이상 경계, 1시간 30mm·12시간 110mm 이상 주의(자동 위험구역과 같다).
     aws: data.aws[관서] · meta: REGION_CONF.awsStations[관서] [{stn,name,lat,lon}] */
  window.cbRainHot = function (aws, meta) {
    var st = (aws && aws.stations) || {}, out = [];
    (meta || []).forEach(function (m) {
      var o = st[m.stn]; if (!o || m.stn === aws.stn) return;
      var h1 = +o.rn60 || 0, h12 = +o.rn12h || 0;
      var k = (h1 >= 50 || h12 >= 180) ? 2 : ((h1 >= 30 || h12 >= 110) ? 1 : 0);
      if (k) out.push({ stn: m.stn, name: m.name, lat: m.lat, lon: m.lon, h1: h1, h12: h12, k: k, level: k === 2 ? '경계' : '주의' });
    });
    return out.sort(function (a, b) { return (b.k - a.k) || (b.h1 - a.h1) || (b.h12 - a.h12); });
  };
})();

/* 일출·일몰 — 한국천문연구원 공식값(서버가 하루 한 번 받아 data.js 의 sun)을 먼저 쓰고,
   없거나 날짜가 다르면 같은 관서(시·군청) 좌표로 계산한다(NOAA 간이식, 정밀 계산과 1분 이내).
   window.cbSun(date, 관서명) → { rise:'06:52', set:'17:35', riseMin, setMin, src:'kasi'|'calc' } */
(function () {
  var LL = {
    '청주동부': [36.642, 127.489], '청주서부': [36.642, 127.489], '충주': [36.991, 127.926], '제천': [37.132, 128.191],
    '보은': [36.489, 127.729], '옥천': [36.306, 127.571], '영동': [36.175, 127.783], '증평': [36.785, 127.581],
    '진천': [36.855, 127.436], '괴산': [36.815, 127.787], '음성': [36.940, 127.690], '단양': [36.985, 128.366]
  };
  function calc(date, lat, lng, rise) {
    var rad = Math.PI / 180, deg = 180 / Math.PI, y = date.getFullYear(), mo = date.getMonth(), da = date.getDate();
    var N = Math.round((Date.UTC(y, mo, da) - Date.UTC(y, 0, 0)) / 86400000), lngHour = lng / 15;
    var t = rise ? N + ((6 - lngHour) / 24) : N + ((18 - lngHour) / 24);
    var M = 0.9856 * t - 3.289;
    var L = M + 1.916 * Math.sin(rad * M) + 0.020 * Math.sin(rad * 2 * M) + 282.634; L = ((L % 360) + 360) % 360;
    var RA = deg * Math.atan(0.91764 * Math.tan(rad * L)); RA = ((RA % 360) + 360) % 360;
    RA = (RA + (Math.floor(L / 90) * 90 - Math.floor(RA / 90) * 90)) / 15;
    var sinDec = 0.39782 * Math.sin(rad * L), cosDec = Math.cos(Math.asin(sinDec));
    var cosH = (Math.cos(rad * 90.833) - sinDec * Math.sin(rad * lat)) / (cosDec * Math.cos(rad * lat));
    if (cosH > 1 || cosH < -1) return null;
    var H = (rise ? 360 - deg * Math.acos(cosH) : deg * Math.acos(cosH)) / 15;
    var UT = (((H + RA - 0.06571 * t - 6.622 - lngHour) % 24) + 24) % 24;
    return Math.round((((UT + 9) % 24) + 24) % 24 * 60);   // 한국 표준시(서머타임 없음)
  }
  function hm(m) { return m == null ? '--:--' : (String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0')); }
  function toMin(t) { var m = /^(\d\d):(\d\d)$/.exec(String(t || '')); return m ? (+m[1]) * 60 + (+m[2]) : null; }
  window.cbSun = function (date, name) {
    var d = date || new Date();
    var ymd = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
    var K = (window.DASHBOARD_DATA || {}).sun;
    var o = K && K.date === ymd && K.by && (K.by[name] || K.by['청주동부']);
    if (o && toMin(o.rise) != null && toMin(o.set) != null) {
      return { rise: o.rise, set: o.set, riseMin: toMin(o.rise), setMin: toMin(o.set), src: 'kasi' };
    }
    var ll = LL[name] || LL['청주동부'];
    var r = calc(d, ll[0], ll[1], true), s = calc(d, ll[0], ll[1], false);
    return { rise: hm(r), set: hm(s), riseMin: r, setMin: s, src: 'calc' };
  };
  /* 날씨 그림 해↔달 — 그 정시가 일출 전이거나 일몰 뒤면 밤(2026-12-25). 예전엔 19~06시로 고정해 겨울 아침 6·7시(일출 07:40)에
     해가, 저녁 6시(일몰 17:18)에도 해가 그려졌다. 종합·상황실의 날씨 그림(wxType)이 같이 쓴다. 일출·일몰을 모르면 예전 규칙 */
  window.cbIsNight = function (hour, name) {
    var hh = parseInt(hour, 10);
    if (isNaN(hh)) return false;
    var s = window.cbSun(new Date(), name), m = (hh % 24) * 60;
    if (!s || s.riseMin == null || s.setMin == null) return hh < 6 || hh >= 19;
    return m < s.riseMin || m >= s.setMin;
  };
})();
