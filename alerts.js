/* ===== 새 특보·재난문자 화면 알림 =====
   상황판을 켜 둔 PC에서, 5분 갱신으로 새 기상특보·예비특보·재난문자가 들어오면
     ① 화면 오른쪽 위에 알림 카드  ② 짧은 알림음(경보음 끄기 🔕 면 소리 없음)  ③ 허용했으면 Windows 알림
   을 띄운다. 특보가 풀리면 '해제' 카드(소리 없음). 종합.html·상황실.html 이 같이 쓴다(2026-10-30).

   · 처음 여는 PC는 지금 떠 있는 것들을 '이미 본 것'으로 기억만 하고 알리지 않는다(켜자마자 쏟아지지 않게).
   · 본 것은 이 PC 브라우저에 기억한다(localStorage) — 새로고침해도 같은 특보를 다시 알리지 않는다.
   · 시연 모드의 가짜 상황은 기억하지 않고, 카드에 [시연]을 붙이며 Windows 알림은 보내지 않는다.
   · 특보는 '종류 × 지역' 단위로 센다 — 호우주의보가 증평으로 넓어지면 증평만 새로 알린다. */
(function () {
  'use strict';
  var KEY = 'cbAlertSeen', ASK = 'cbAlertAsk';   // 본 것 기억은 opts.page 이름별 — 종합·재해는 'main' 하나를 같이 쓴다
  var box = null, demoSeen = null;

  function load(pg) { try { return JSON.parse(localStorage.getItem(KEY + ':' + pg) || 'null'); } catch (e) { return null; } }
  function save(pg, o) { try { localStorage.setItem(KEY + ':' + pg, JSON.stringify(o)); } catch (e) {} }
  function muted() { try { return localStorage.getItem('ggMuted') === '1'; } catch (e) { return false; } }
  /* 알림 설정(종합 현황 🔔 패널, 2026-11-10) — 끈 것만 '1'. 기본은 모두 켜짐 */
  function off(k) { try { return localStorage.getItem(k) === '1'; } catch (e) { return false; } }
  function esc(t) { return String(t == null ? '' : t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function areas(a) { return String(a || '').split(/\s*,\s*/).map(function (x) { return x.trim(); }).filter(Boolean); }
  /* 지역 이름 맞추기(2026-12-26) — 특보 출처 두 곳이 같은 곳을 '괴산'·'괴산군'으로 달리 써서, 한쪽 줄의 지역 글만 바뀌어도
     이미 발효 중인 특보가 '새 특보'로 다시 떴다. 키는 시·군 꼬리를 뗀 이름으로, 기억해 둔 옛 키도 같은 규칙으로 읽는다 */
  function normArea(a) { return String(a || '').trim().replace(/(시|군)$/, ''); }
  function normKey(k) { var p = String(k).split('|'); if ((p[0] === 'W' || p[0] === 'P') && p.length >= 3) p[p.length - 1] = normArea(p[p.length - 1]); return p.join('|'); }

  /* 지금 떠 있는 것 → {키: 표시정보}. dams = dam-watch.js 판단 중 '방류량 급증'인 댐(2026-11-16) */
  function snapshot(warnings, prelim, messages, dams) {
    var cur = {};
    if (!off('cbAlertDamOff')) (dams || []).forEach(function (x) {
      var body = '총 방류량 ' + Math.round(x.out).toLocaleString() + '㎥/s' + (x.d3 != null ? ' (3시간 +' + Math.round(x.d3).toLocaleString() + ')' : '')
        + ' · 하류 ' + (x.down || []).join('·') + ' — 하천변·둔치 접근 통제 확인';
      cur['D|' + x.code] = { kind: 'D', name: x.name, body: body };
    });
    (warnings || []).forEach(function (w) {
      var t = String(w.type || '특보'), sev = /경보/.test(t) || w.level === 'severe';
      areas(w.area).forEach(function (a) { a = normArea(a); cur['W|' + t + '|' + a] = { kind: 'W', type: t, area: a, sev: sev, time: w.time || '' }; });
    });
    (prelim || []).forEach(function (g) {
      (g.items || []).forEach(function (it) {
        if (!(it.north || it.north_match)) return;
        var a = normArea(String(it.area || '').split('(')[0]);
        cur['P|' + g.type + '|' + a] = { kind: 'P', type: g.type, area: a, time: it.time || '' };
      });
    });
    (messages || []).forEach(function (m) {
      var k = 'M|' + (m.sender || '') + '|' + (m.time || '') + '|' + String(m.text || '').slice(0, 40);
      cur[k] = { kind: 'M', sender: m.sender || m.region || '재난문자', time: m.time || '', text: m.text || '' };
    });
    return cur;
  }

  /* 같은 종류끼리 묶어 카드 한 장으로: '호우주의보 발효 · 청주동부, 증평' */
  function group(list, verb) {
    var by = {}, out = [];
    list.forEach(function (x) {
      if (x.kind === 'M') { out.push({ icon: 'mail', tone: 'msg', title: '새 재난문자 · ' + x.sender, body: x.text, time: x.time }); return; }
      if (x.kind === 'D') { if (verb !== '해제') out.push({ icon: 'waves', tone: 'sev', title: '댐 방류량 급증 · ' + x.name, body: x.body, time: '' }); return; }
      var g = (x.kind === 'W' ? 'W' : 'P') + x.type; (by[g] = by[g] || { x: x, areas: [] }).areas.push(x.area);
    });
    Object.keys(by).forEach(function (g) {
      var o = by[g], x = o.x, rel = verb === '해제';
      out.unshift({ icon: rel ? 'check' : (x.kind === 'P' ? 'alert' : 'siren'),
        tone: rel ? 'off' : (x.kind === 'P' ? 'pre' : (x.sev ? 'sev' : 'warn')),
        title: x.type + ' ' + (rel ? '해제' : (x.kind === 'P' ? '' : '발효')),
        /* 지역 글은 화면과 같게 — 청주동부·서부는 '청주' 하나, '영동'·'영동군'은 한 번, 2곳 이상이면 '(N개 시·군)'(stage.js cbAreaText, 2026-12-25) */
        body: (window.cbAreaText ? window.cbAreaText(o.areas.join(', ')).label : o.areas.join(', ')),
        time: rel ? '' : (window.cbWarnTime ? window.cbWarnTime(x.time) : x.time) });   /* 특보 시각 — 화면·재난문자와 같은 표기(오늘 HH:MM · 어제 · M/D, 2026-12-25) */
    });
    var RANK = { sev: 0, warn: 1, pre: 2, off: 3, msg: 4 };   // 경보 → 주의보 → 예비특보 → 해제 → 재난문자
    return out.sort(function (a, b) { return RANK[a.tone] - RANK[b.tone]; });
  }

  /* [제목 글자색, 테두리 색] — 공용 상태색(tokens.css)과 같은 값. 글자는 진하게(글자용), 테두리는 밝게(그림용) */
  /* 특보 색은 등급 하나(2026-12-26, 화면과 같게): 경보 빨강 · 주의보 주황 · 예비특보 파랑. 재난문자는 무채색 제목·테두리 + 파란 아이콘(세 번째 값 = 아이콘 색) */
  var TONE = { sev: ['#a3161a', '#e1110d'], warn: ['#ce4701', '#f57404'], pre: ['#2f62c0', '#4699fe'], msg: ['#101828', '#d3dbe9', '#2f62c0'], off: ['#1e7a3c', '#37bb62'] };
  function ensureBox() {
    if (box && document.body.contains(box)) return box;
    box = document.createElement('div');
    box.style.cssText = 'position:fixed;top:72px;right:16px;z-index:9600;display:flex;flex-direction:column;gap:8px;width:min(360px,calc(100vw - 32px));pointer-events:none;';
    document.body.appendChild(box); return box;
  }
  /* 휴대폰·태블릿에서는 알림 팝업·소리·Windows 알림을 띄우지 않는다 — 작은 화면을 가리고, 특보·재난문자는 화면 칸에 이미 나온다 */
  function phone() {
    try { return window.matchMedia('(pointer:coarse)').matches && Math.min(screen.width, screen.height) <= 820; } catch (e) { return false; }
  }
  /* 탭끼리 '이미 알렸음' 나누기 — 이 PC 브라우저 저장소에 알림 내용(제목+지역)과 시각을 20분 동안 둔다.
     먼저 본 화면이 차지하고, 같은 내용이 다른 화면에서 들어오면 건너뛴다. 저장소를 못 쓰면 그냥 띄운다 */
  function claim(c) {
    var sig = (c.title || '') + '|' + (c.body || ''), now = Date.now(), m = {};
    try { m = JSON.parse(localStorage.getItem('cbAlertRecent') || '{}') || {}; } catch (e) { return true; }
    Object.keys(m).forEach(function (k) { if (now - m[k] > 20 * 60000) delete m[k]; });
    if (m[sig]) return false;
    m[sig] = now;
    try { localStorage.setItem('cbAlertRecent', JSON.stringify(m)); } catch (e) {}
    return true;
  }
  function card(c, demo) {
    if (off('cbAlertCardsOff') || phone()) return;          // 화면 알림 카드 끔
    var t = TONE[c.tone] || TONE.msg, el = document.createElement('div');
    el.style.cssText = 'pointer-events:auto;background:#fff;color:#0f1b2d;border:1.5px solid ' + t[1] + ';border-radius:12px;box-shadow:0 10px 30px -8px rgba(15,27,45,.35);padding:11px 13px 11px 12px;font:500 13px/1.5 Pretendard,system-ui,sans-serif;animation:cbAlertIn .25s ease-out;';
    el.innerHTML = '<div style="display:flex;align-items:flex-start;gap:9px">'
      + '<div style="font-size:18px;line-height:1.2;color:' + (t[2] || t[0]) + '">' + (window.cbIcon ? cbIcon(c.icon, null, true) : '') + '</div>'
      + '<div style="flex:1;min-width:0"><div style="display:flex;gap:6px;align-items:baseline;flex-wrap:wrap"><b style="font-size:13.5px;color:' + t[0] + '">' + (demo ? '[시연] ' : '') + esc(c.title) + '</b>'
      + (c.time ? '<span style="font-size:13.5px;color:#5f6d85">' + esc(c.time) + '</span>' : '') + '</div>'
      + '<div style="margin-top:3px;color:#33415c;max-height:6em;overflow:auto;word-break:keep-all">' + esc(c.body) + '</div></div>'
      + '<button title="닫기" style="border:0;background:transparent;font-size:16px;line-height:1;color:#6b7891;cursor:pointer;padding:0 2px">×</button></div>';
    el.title = '누르면 닫힙니다'; el.style.cursor = 'pointer';
    el.onclick = function () { el.remove(); };   // 카드 어디를 눌러도 닫힌다(× 포함)
    ensureBox().prepend(el);
    // 해제·예비특보는 2분, 발효·재난문자는 10분 뒤 스스로 닫힌다(그 사이 다른 일을 보다 와도 볼 수 있게)
    setTimeout(function () { el.remove(); }, (c.tone === 'off' || c.tone === 'pre') ? 120000 : 600000);
    while (box.children.length > 6) box.lastChild.remove();
  }
  function chime() {
    if (muted() || phone()) return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      var ac = window.__cbAlertAC || (window.__cbAlertAC = new AC()); if (ac.state === 'suspended') ac.resume();
      [[880, 0], [1175, 0.18]].forEach(function (p) {
        var o = ac.createOscillator(), g = ac.createGain(), t0 = ac.currentTime + p[1];
        o.type = 'sine'; o.frequency.value = p[0]; o.connect(g); g.connect(ac.destination);
        g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.25, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.35);
        o.start(t0); o.stop(t0 + 0.4);
      });
    } catch (e) {}
  }
  function osNotify(c) {
    try {
      if (phone() || off('cbOsNotifyOff') || !('Notification' in window) || Notification.permission !== 'granted') return;
      var n = new Notification(c.title, { body: c.body, icon: 'icon.svg', tag: 'cb-' + c.title + c.body.slice(0, 20) });
      n.onclick = function () { try { window.focus(); n.close(); } catch (e) {} };
    } catch (e) {}
  }
  /* 처음 한 번: Windows 알림도 받을지 묻는 작은 띠(닫으면 다시 안 묻는다) */
  /* Windows 알림 허용 묻기 — 화면을 열자마자 큰 상자가 지도를 가려서(2026-11-20) 사용자가 화면을 처음 누른 뒤에 띄운다 */
  var asked = false;
  function askOnce() {
    try {
      if (asked || phone() || !('Notification' in window) || Notification.permission !== 'default' || localStorage.getItem(ASK)) return;
    } catch (e) { return; }
    asked = true;
    var go = function () { document.removeEventListener('pointerdown', go, true); setTimeout(showAsk, 400); };
    document.addEventListener('pointerdown', go, true);
  }
  function showAsk() {
    try { if (Notification.permission !== 'default' || localStorage.getItem(ASK)) return; } catch (e) { return; }
    var el = document.createElement('div');
    el.style.cssText = 'position:fixed;left:16px;bottom:calc(60px + var(--cb-navh,0px));z-index:9600;max-width:min(420px,calc(100vw - 32px));background:#0f1b2d;color:#fff;border-radius:12px;padding:10px 12px;font:600 14px/1.5 Pretendard,system-ui,sans-serif;box-shadow:0 10px 30px -8px rgba(0,0,0,.4);display:flex;gap:10px;align-items:center;flex-wrap:wrap;';
    el.innerHTML = '<span>' + (window.cbIcon ? cbIcon('bell') : '') + '새 특보·재난문자를 <b>Windows 알림</b>으로도 받으시겠습니까? (화면 팝업은 이미 켜져 있습니다)</span>'
      + '<span style="display:flex;gap:6px;margin-left:auto"><button data-y style="border:0;border-radius:8px;padding:5px 11px;background:#2563eb;color:#fff;font-weight:700;font-size:13.5px;font-family:inherit;cursor:pointer">켜기</button>'
      + '<button data-n style="border:1px solid #4b5b78;border-radius:8px;padding:5px 11px;background:transparent;color:#cfd7e6;font-weight:700;font-size:13.5px;font-family:inherit;cursor:pointer">받지 않음</button></span>';
    el.querySelector('[data-y]').onclick = function () { try { Notification.requestPermission(); localStorage.setItem(ASK, '1'); } catch (e) {} el.remove(); };
    el.querySelector('[data-n]').onclick = function () { try { localStorage.setItem(ASK, '1'); } catch (e) {} el.remove(); };
    document.body.appendChild(el);
  }

  if (!document.getElementById('cbAlertCss')) {
    var st = document.createElement('style'); st.id = 'cbAlertCss';
    st.textContent = '@keyframes cbAlertIn{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:none}}';
    (document.head || document.documentElement).appendChild(st);
  }

  /* 데이터가 바뀔 때마다 부른다. opts.demo = 시연 데이터, opts.page = 본 것 기억 이름(종합·재해는 같은 이름을 써서 한쪽에서 본 알림을 다른 쪽에서 다시 띄우지 않는다).
     opts.allMessages = 알리지는 않고 '본 것'으로만 기억할 재난문자 전체 — 종합은 내 관서 문자만 알리지만,
     재해 화면은 충북 전체 문자를 보므로 관할 밖 문자도 기억해 두어야 재해로 넘어갔을 때 다시 뜨지 않는다 */
  window.cbAlerts = function (warnings, prelim, messages, opts) {
    opts = opts || {};
    var cur = snapshot(warnings, prelim, messages, opts.dams);
    if (opts.demo) {                                   // 시연: 기억하지 않고 이 창 안에서만 비교
      var prev = demoSeen; demoSeen = cur; if (!prev) return;
      var add = Object.keys(cur).filter(function (k) { return !prev[k]; }).map(function (k) { return cur[k]; });
      var gone = Object.keys(prev).filter(function (k) { return !cur[k] && prev[k].kind !== 'M'; }).map(function (k) { return prev[k]; });
      group(gone, '해제').forEach(function (c) { card(c, true); });
      var cs = group(add, '발효'); cs.slice().reverse().forEach(function (c) { card(c, true); }); if (cs.length) chime();
      return;
    }
    demoSeen = null;
    var pg = opts.page || 'map', seen = load(pg);
    if (!seen) { save(pg, { keys: Object.keys(cur).concat(opts.allMessages ? Object.keys(snapshot([], [], opts.allMessages)) : []), active: Object.keys(cur).filter(function (k) { return k[0] !== 'M'; }) }); askOnce(); return; }
    var known = {}; (seen.keys || []).forEach(function (k) { known[normKey(k)] = 1; });
    var newOnes = Object.keys(cur).filter(function (k) { return !known[k]; });
    var quiet = opts.allMessages ? Object.keys(snapshot([], [], opts.allMessages)).filter(function (k) { return !known[k] && !cur[k]; }) : [];
    var active = (seen.active || []).map(normKey).filter(function (k, i, a) { return a.indexOf(k) === i; });
    var released = active.filter(function (k) { return !cur[k] && k[0] === 'W'; }).map(function (k) { var p = k.split('|'); return { kind: 'W', type: p[1], area: p[2] }; });
    /* 같은 PC 의 다른 화면(종합·재해 탭)이 같은 알림을 이미 띄웠으면 건너뛴다 — 한 번만(2026-11-20) */
    var cards = group(newOnes.map(function (k) { return cur[k]; }), '발효').filter(claim);
    group(released, '해제').filter(claim).forEach(function (c) { card(c, false); });
    cards.slice().reverse().forEach(function (c) { card(c, false); osNotify(c); });
    if (cards.length) chime();
    // 본 것 기억(최근 400개) — 같은 특보가 풀렸다 다시 나면 다시 알리도록, 해제된 특보 키는 지운다
    var keep = (seen.keys || []).map(normKey).filter(function (k, i, a) { return a.indexOf(k) === i && !(k[0] !== 'M' && !cur[k]); }).concat(newOnes, quiet);
    save(pg, { keys: keep.slice(-400), active: Object.keys(cur).filter(function (k) { return k[0] !== 'M'; }) });
    askOnce();
  };
})();
