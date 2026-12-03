/* 로딩 화면 — 실시간 자료를 받기 전에 화면 전체를 덮는다(종합·재해·상황실 공용).
   모양은 공용 색(tokens.css)과 같은 값 — 바탕·글자·파랑 한 색, 그라데이션 없음. 화면 색 설정을 따른다
   (종합·재해 = ggTheme, 상황실 = 벽면은 어둡게 · 휴대폰은 cbWallMobTheme).
   쓰는 법: cbLoadingScreen.show() / .sub('늦어질 때 안내') / .hide()
   부르는 곳: data-guard.js(종합·재해), 상황실.html(열자마자 + 자체 자료 재시도)
   깜빡임 막기 — 0.4초 안에 닫히면 아예 안 보인다(서서히 나타나기 전에 지움). 한번 보였으면 최소 0.8초는
   보여 주고 0.3초 동안 흐려지며 사라진다. 순식간에 번쩍 지나가 '무슨 화면이었지?' 하지 않게. */
(function () {
  var el = null, subEl = null, t0 = 0;
  var DELAY = 400, MIN = 800, FADE = 300;   // 나타나기까지 · 최소로 보여 줄 시간 · 사라지는 시간(ms)

  function phone() {
    try {
      if (window.matchMedia('(max-width: 820px)').matches) return true;
      return window.matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) <= 820;
    } catch (e) { return false; }
  }
  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function dark() {
    if (/상황실/.test(decodeURIComponent(location.pathname))) return !(phone() && get('cbWallMobTheme') === 'light');
    return get('ggTheme') === 'dark';
  }

  function css() {
    if (document.getElementById('cb-loading-css')) return;
    var st = document.createElement('style'); st.id = 'cb-loading-css';
    st.textContent =
      '#cb-loading{--lb:#f3f5f9;--li:#101828;--li2:#4b5a74;--li3:#5f6d85;--lt:#e4e8ef;--la:#1d4ed8;--lw:#ce4701;}' +
      '#cb-loading.dk{--lb:#080d18;--li:#e9eef9;--li2:#9fb0cf;--li3:#8a9ab8;--lt:#26314c;--la:#4b8bf5;--lw:#fb923c;}' +
      '#cb-loading{animation:cbLoadIn .25s ease-out ' + DELAY + 'ms both;}' +
      '#cb-loading.out{animation:cbLoadOut ' + FADE + 'ms ease-in both;}' +
      '@keyframes cbLoadIn{from{opacity:0}to{opacity:1}}@keyframes cbLoadOut{from{opacity:1}to{opacity:0}}' +
      '#cb-loading{position:fixed;inset:0;z-index:2147483000;display:flex;flex-direction:column;align-items:center;justify-content:center;' +
        'gap:12px;text-align:center;padding:16px;background:var(--lb);font-family:"Pretendard Variable",Pretendard,"Malgun Gothic",system-ui,sans-serif;}' +
      /* 크기는 큰 벽면 화면에서도 읽히게 화면 폭에 따라 늘린다(최소값은 휴대폰 기준) */
      '#cb-loading img{width:clamp(56px,4vw,140px);height:auto;border-radius:22%;margin-bottom:4px;}' +
      '#cb-loading .nm{font-weight:700;font-size:clamp(20px,1.6vw,60px);color:var(--li);}' +
      '#cb-loading .org{font-weight:500;font-size:clamp(14px,1vw,36px);color:var(--li3);margin-top:-6px;}' +
      '#cb-loading .bar{width:clamp(200px,14vw,520px);max-width:70vw;height:clamp(4px,.25vw,9px);border-radius:999px;overflow:hidden;background:var(--lt);margin-top:16px;}' +
      '#cb-loading .bar i{display:block;width:40%;height:100%;border-radius:999px;background:var(--la);animation:cbLoadBar 1.4s ease-in-out infinite;}' +
      '#cb-loading .msg{font-weight:500;font-size:clamp(14.5px,1vw,36px);color:var(--li2);}' +
      '#cb-loading .sub{font-weight:500;font-size:clamp(14px,.9vw,32px);color:var(--lw);min-height:1.4em;}' +
      '@keyframes cbLoadBar{0%{transform:translateX(-100%)}100%{transform:translateX(250%)}}' +
      '@media (prefers-reduced-motion:reduce){#cb-loading .bar i{animation:none;width:100%;opacity:.5}}';
    (document.head || document.documentElement).appendChild(st);
  }

  function node(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  window.cbLoadingScreen = {
    show: function () {
      if (el || !document.body) return;
      css();
      el = node('div', dark() ? 'dk' : ''); el.id = 'cb-loading'; el.setAttribute('role', 'status');
      var logo = node('img'); logo.src = 'icon.svg'; logo.alt = '';   // 윗줄 로고·탭 아이콘과 같은 그림
      el.appendChild(logo);
      el.appendChild(node('div', 'nm', '충북소방 기상정보통합플랫폼'));
      el.appendChild(node('div', 'org', '충청북도 소방본부'));
      var bar = node('div', 'bar'); bar.appendChild(node('i')); el.appendChild(bar);
      el.appendChild(node('div', 'msg', '실시간 자료를 불러오는 중입니다'));
      subEl = node('div', 'sub', ''); el.appendChild(subEl);
      document.body.appendChild(el);
      t0 = Date.now();
    },
    sub: function (text) { if (subEl) subEl.textContent = text || ''; },
    hide: function () {
      if (!el) return;
      var e = el, shownFor = Date.now() - t0 - DELAY;
      el = null; subEl = null;
      if (shownFor < 0) { e.remove(); return; }                 // 아직 나타나기 전 — 그냥 지운다(안 보임)
      setTimeout(function () {                                     // 최소 시간을 채운 뒤 흐려지며 사라짐
        e.classList.add('out');
        setTimeout(function () { e.remove(); }, FADE + 50);
      }, Math.max(0, MIN - shownFor));
    },
    shown: function () { return !!el; }
  };
})();
