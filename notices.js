/* 📢 공지사항 — 공지사항 · 도움말(도움말.html) '공지사항' 탭과 종합 현황의 새 공지 알림에 나온다.
   ▶ 공지는 서버에만 둔다(2026-11-18) — 관리자 페이지(관리자.html → 공지사항 탭)에서 쓰고·고치고·지우고,
     서버 .data/notices.json 에 저장된다. 이 파일에는 공지 내용을 두지 않는다(공지 때문에 코드를 배포하지 않게).
     예전에 이 파일에 있던 기본 공지는 서버가 처음 한 번 .data/notices.json 으로 옮겼다(tools/feedback.py).
   안 본 공지가 있으면 각 화면의 공지 단추(📢)에 빨간 점이 붙고, 누르면 공지사항 탭으로 바로 열린다.
   본 공지는 이 PC 브라우저에 기억한다(cbNoticeSeen). 서버가 없는 화면(파일로 연 화면)에서는 공지가 없다. */
window.CB_NOTICES = [];

(function () {
  var BASE = (window.CB_NOTICES || []).slice(), L = window.CB_NOTICES = BASE.slice();
  function latest() { return L.length ? L[0].id : ''; }
  function seen() { try { return localStorage.getItem('cbNoticeSeen') || ''; } catch (e) { return ''; } }
  /* 서버(관리자 페이지)의 공지 — id 로 모으고, deleted 면 뺀다. 최신(날짜·id)부터 */
  function merge(over) {
    var by = {}, order = [];
    BASE.forEach(function (n) { by[n.id] = n; order.push(n.id); });
    (over || []).forEach(function (o) { if (!o || !/^\d{4}-\d{2}-\d{2}-\w+$/.test(o.id || '')) return;   // 공지 id 모양만(옛 서버가 의견 목록을 돌려줘도 섞이지 않게)
      if (!(o.id in by)) order.push(o.id); by[o.id] = o; });
    return order.map(function (id) { return by[id]; }).filter(function (n) { return n && !n.deleted; })
      .sort(function (a, b) { return (b.date || '').localeCompare(a.date || '') || String(b.id).localeCompare(String(a.id)); });
  }
  function setList(arr) { L.length = 0; Array.prototype.push.apply(L, arr); }
  setList(merge([]));
  window.cbNotices = {
    list: L, base: BASE, merge: merge,
    unseen: function () { var s = seen(); return L.filter(function (n) { return n.id > s; }).length; },
    markSeen: function () { try { if (latest()) localStorage.setItem('cbNoticeSeen', latest()); } catch (e) {} }
  };
  /* 서버에서 공지 받기 — 서버가 없거나(파일로 연 화면) 느리면 공지 없이 2.5초 뒤 진행 */
  window.cbNotices.ready = new Promise(function (done) {
    var t = setTimeout(done, 2500);
    if (location.protocol === 'file:' || !window.fetch) { clearTimeout(t); return done(); }
    fetch('api/feedback?notices=1', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { if (j && j.ok && Array.isArray(j.items)) setList(merge(j.items)); })
      .catch(function () {}).then(function () { clearTimeout(t); done(); });
  });

  /* 공지 단추에 빨간 점 + 공지사항 탭으로 바로 — 화면(React)이 다시 그려 점이 지워져도 다시 붙인다 */
  function deco() {
    var n = window.cbNotices.unseen();
    var links = document.querySelectorAll('a[href^="도움말.html"]');
    for (var i = 0; i < links.length; i++) {
      var a = links[i], dot = a.querySelector('.cb-ndot');
      if (a.closest('#cb-ntoast')) continue;          // 알림 카드의 [보기] 에는 점을 달지 않는다
      if (a.classList.contains('ib')) {               // 윗줄 공용 단추 — 공용 모양(ui.css .ib i)의 점 하나만 켜고 끈다
        var ui = a.querySelector(':scope > i');
        if (!ui && n) { ui = document.createElement('i'); ui.setAttribute('aria-hidden', 'true'); a.appendChild(ui); }
        if (ui) ui.hidden = !n;
        if (n && (a.title || '').indexOf('새 공지') < 0) a.title = (a.title || '') + ' · 새 공지가 있습니다';
        continue;
      }
      if (n && !dot) {
        if (getComputedStyle(a).position === 'static') a.style.position = 'relative';
        dot = document.createElement('span'); dot.className = 'cb-ndot'; dot.setAttribute('aria-hidden', 'true');
        dot.style.cssText = 'position:absolute;top:-4px;right:-4px;width:11px;height:11px;border-radius:50%;background:#ef4444;border:2px solid #fff;box-sizing:border-box;pointer-events:none;';
        a.appendChild(dot);
        if (a.getAttribute('href') === '도움말.html') a.setAttribute('href', '도움말.html#notice');
        if ((a.title || '').indexOf('새 공지') < 0) a.title = (a.title || '') + ' · 새 공지가 있습니다';
      } else if (!n && dot) { dot.remove(); }
    }
  }
  /* 새 공지 알림 카드 — 종합 현황(종합.html)만 부른다. 상황실 전광판은 누를 사람이 없어 화면을 가리므로 띄우지 않는다.
     [보기] → 공지사항 탭(본 것으로 기억) · [닫기] → 이 기기에서 그 공지로는 다시 띄우지 않는다(더 새 공지가 올라오면 다시 뜬다). 빨간 점은 공지를 볼 때까지 남는다. */
  window.cbNotices.toast = function () {
    function run() {
      if (!window.cbNotices.unseen() || document.getElementById('cb-ntoast')) return;
      try { if (localStorage.getItem('cbNoticeToastOff') === '1') return; } catch (e) {}   // 알림 설정에서 끔
      try { if (localStorage.getItem('cbNoticeToastClosed') === latest()) return; } catch (e) {}
      var n = window.cbNotices.unseen(), top = L[0];
      var c = document.createElement('div'); c.id = 'cb-ntoast'; c.setAttribute('role', 'status');
      c.style.cssText = 'position:fixed;right:calc(18px + var(--cb-fab-w,0px));bottom:calc(18px + var(--cb-navh,0px));z-index:9000;width:min(360px,calc(100vw - 36px - var(--cb-fab-w,0px)));box-sizing:border-box;' +
        'background:var(--surface,#fff);color:var(--ink,#0f1b2d);border:1.5px solid var(--brand,#1d4ed8);' +
        'border-radius:12px;box-shadow:0 12px 32px rgba(15,27,45,.22);padding:13px 14px 12px;font-family:inherit;';
      var h = document.createElement('div'); h.style.cssText = 'font-size:13px;font-weight:800;color:var(--brand,#1d4ed8);margin-bottom:3px;';
      h.innerHTML = (window.cbIcon ? cbIcon('megaphone') : '') + '새 공지' + (n > 1 ? ' ' + n + '건' : '');
      var t = document.createElement('div'); t.style.cssText = 'font-size:14px;font-weight:800;line-height:1.4;margin-bottom:10px;';
      t.textContent = top.title || '';
      var row = document.createElement('div'); row.style.cssText = 'display:flex;gap:6px;justify-content:flex-end;';
      var bs = 'height:32px;padding:0 14px;border-radius:8px;font:inherit;font-size:13px;font-weight:800;cursor:pointer;';
      var close = document.createElement('button'); close.type = 'button'; close.textContent = '닫기';
      close.style.cssText = bs + 'border:1px solid var(--border2,#d3dbe9);background:var(--surface2,#f3f7fc);color:var(--ink2,#4b5a74);';
      close.onclick = function () { try { localStorage.setItem('cbNoticeToastClosed', latest()); } catch (e) {} c.remove(); };
      var go = document.createElement('a'); go.href = '도움말.html#notice'; go.textContent = '보기';
      go.style.cssText = bs + 'display:inline-flex;align-items:center;border:1px solid var(--brand,#1d4ed8);background:var(--brand,#1d4ed8);color:#fff;text-decoration:none;';
      row.appendChild(close); row.appendChild(go);
      c.appendChild(h); c.appendChild(t); c.appendChild(row);
      document.body.appendChild(c);
    }
    function later() { window.cbNotices.ready.then(function () { setTimeout(run, 1200); }); }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', later); else later();
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', deco); else deco();
  setInterval(deco, 3000);
})();
