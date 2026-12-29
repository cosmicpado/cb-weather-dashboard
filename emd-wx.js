/* 구·읍·면·동 날씨 — 종합(관서 지도)과 재해별 집중 감시(읍·면·동별 비교)가 같이 쓴다.
   실황은 AWS 관측값(동 안 AWS, 없으면 가장 가까운 AWS), 예보는 기상청 동네예보(data-emd.js, 5km 칸).
   station(이름) = 그 화면의 관서 자료(window.DASH 의 stations 한 줄)를 돌려주는 함수 */
(function(){
  /* 점이 다각형(Leaflet 좌표 [[[바깥],[구멍]...], ...]) 안에 있나 — 위경도 그대로 */
  function inRing(lat, lon, r){ var c = false; for (var i = 0, j = r.length-1; i < r.length; j = i++){
      var yi = r[i][0], xi = r[i][1], yj = r[j][0], xj = r[j][1];
      if ((yi > lat) !== (yj > lat) && lon < (xj-xi)*(lat-yi)/(yj-yi) + xi) c = !c; } return c; }
  function inPolys(lat, lon, polys){ return polys.some(function(p){ return inRing(lat, lon, p[0]) && !p.slice(1).some(function(h){ return inRing(lat, lon, h); }); }); }
  /* 체감온도 — 서버(update_data.py feels_like)와 같은 식 */
  function feelsLike(t, h, w){ if (t==null || h==null || w==null) return null; t = +t; h = +h; w = +w;
    if (t <= 10 && w >= 1.3) { var v = Math.pow(w*3.6, 0.16); return Math.round((13.12 + 0.6215*t - 11.37*v + 0.3965*t*v)*10)/10; }
    if (t >= 27 && h >= 40) return Math.round((t + 0.348*(h/100*6.105*Math.pow(2.71828, 17.27*t/(237.7+t))) - 0.7*w - 4.25)*10)/10;
    return Math.round((t - Math.max(0, (w-2)*0.3))*10)/10; }
  /* 읍·면·동 안에 있는 AWS 관측소 — 관서 대표 관측소를 먼저, 1시간 안에 잰 값만 */
  var AWSPT = null;
  function awsPts(){
    if (!AWSPT) { var RC = window.REGION_CONF || {}, rep = RC.awsRep || {}, as = RC.awsStations || {}; AWSPT = [];
      Object.keys(as).forEach(function(st){ (as[st]||[]).forEach(function(m){ if (m.lat!=null && m.lon!=null) AWSPT.push({ stn:m.stn, name:m.name, lat:m.lat, lon:m.lon, st:st, rep:(rep[st]||{}).stn===m.stn }); }); }); }
    return AWSPT;
  }
  /* 관측소의 지금 값 — 1시간 안에 잰 것만 */
  function awsNow(m, station){ var o = ((station(m.st).aws||{}).stations||{})[m.stn], tm = String((o||{}).tm||'');
    if (!o || o.ta==null || tm.length < 12) return null;
    var at = Date.UTC(+tm.slice(0,4), +tm.slice(4,6)-1, +tm.slice(6,8), +tm.slice(8,10)-9, +tm.slice(10,12));
    return Date.now() - at <= 3600e3 ? { m:m, o:o, base:tm.slice(8,10)+':'+tm.slice(10,12) } : null; }
  function awsIn(e, station){
    var hit = awsPts().filter(function(m){ return inPolys(m.lat, m.lon, e.r); }).sort(function(a, b){ return b.rep - a.rep; });
    for (var i = 0; i < hit.length; i++) { var a = awsNow(hit[i], station); if (a) return a; }
    return null;
  }
  /* 가장 가까운 AWS(동 이름 자리에서 직선거리) — 동 안에 AWS 가 없을 때 */
  function awsNear(e, station){
    var la = e.p[0], lo = e.p[1], best = null, bk = 1e9;
    awsPts().forEach(function(m){ var dy = (m.lat-la)*111.0, dx = (m.lon-lo)*111.0*Math.cos(la*Math.PI/180), km = Math.sqrt(dx*dx+dy*dy);
      if (km >= bk) return; var a = awsNow(m, station); if (a) { best = a; bk = km; } });
    return best;
  }
  /* 읍·면·동 날씨 한 벌 — 날씨누리 현재 날씨처럼 실황은 AWS 관측값(동 안 AWS, 없으면 가장 가까운 AWS).
     예보·오늘 최고/최저는 기상청 동네예보(data-emd.js, 5km 칸). AWS 가 하나도 없으면 초단기실황 그대로.
     관서 대표 관측소가 있는 동은 관서 대표 날씨와 같은 값(예보까지)을 그대로 쓴다 */
  function emdWx(e, wx, station){
    var pre = e.a!=null ? awsPts().filter(function(m){ return m.stn===e.a; })[0] : null;   // 경계 자료가 정해 둔 AWS(지도의 AWS 구역)
    var g = ((wx||{}).g||{})[e.xy.join(',')] || null, a = (pre && awsNow(pre, station)) || awsIn(e, station) || awsNear(e, station);
    if (!a) return g;
    var w = Object.assign({}, g||{}), o = a.o; w.aws = a.m.name;
    if (a.m.rep && inPolys(a.m.lat, a.m.lon, e.r)) { var s = station(a.m.st), so = s.obs || {}, aw = s.aws || {};
      w.t = s.temp; w.fl = s.feels; w.reh = s.humid; w.wsd = s.wind; w.wss = o.wss; w.rn1 = s.rain; w.r12 = s.cum12h;
      w.rday = aw.rnday!=null ? aw.rnday : s.cum12h; w.vec = s.vec!=null ? s.vec : so.vec; w.base = so.base_time || a.base;
      if (s.icon) { w.ic = s.icon; w.wx = s.weather; }
      /* 예보·최고·최저도 관서 대표 것으로 — 상황판·관서 대표 날씨와 숫자가 하나도 다르지 않게 */
      w.rep = a.m.st; w.tmax = s.tmax; w.tmin = s.tmin; w.eh = s.effHumid;
      if ((s.forecast||[]).length) w.hr = s.forecast.slice(0, 12).map(function(x){ return { h:parseInt(x.hour, 10), t:x.temp, fl:x.feels, rn:x.rain, pop:x.pop, ws:x.wind, vec:x.deg, wx:x.weather, ic:x.icon }; });
      return w; }
    w.t = o.ta; w.base = a.base; w.wss = o.wss; w.reh = o.hm!=null ? Math.round(o.hm) : null;
    w.wsd = o.ws10; w.vec = o.wd10; w.rn1 = o.rn60; w.r12 = o.rn12h; w.rday = o.rnday;
    w.fl = feelsLike(o.ta, o.hm, o.ws10);
    w.eh = ((wx||{}).aeh||{})[a.m.stn];   // 실효습도 — 이 AWS 습도 5일치(모이기 전엔 없음 → 관서 값)
    /* 날씨 그림은 동네예보 첫 칸(AWS 는 하늘 상태를 재지 않는다). AWS 에 비가 잡혔는데 그림이 맑으면 비로 */
    if ((o.rn60||0) > 0 && !/비|눈|소나기|빗방울/.test(w.wx||'')) { w.wx = o.ta <= 0 ? '눈' : '비'; w.ic = o.ta <= 0 ? '🌨' : '🌧'; }
    if (!((o.rn60||0) > 0)) w.pty = 0;
    /* 시간대별 예보의 '지금' 칸도 같은 AWS 값으로(카드 위 큰 숫자와 같게) */
    if (w.hr && w.hr.length) { w.hr = w.hr.slice(); w.hr[0] = Object.assign({}, w.hr[0], { t:w.t, fl:w.fl, rn:w.rn1, ws:w.wsd, vec:w.vec, reh:w.reh, wx:w.wx, ic:w.ic }); }
    return w;
  }
  /* 스크립트 한 번 불러오기 */
  function loadJs(src, cb){ var s = document.createElement('script'); s.src = src; s.onload = cb; s.onerror = function(){}; document.head.appendChild(s); }
  /* 관서의 구·읍·면·동 경계(emd-geo/<관서>.js) */
  function loadGeo(n, cb){
    var have = (window.EMDGEO||{})[n]; if (have) return setTimeout(function(){ cb(have); }, 0);
    loadJs('emd-geo/' + encodeURIComponent(n) + '.js', function(){ var d = (window.EMDGEO||{})[n]; if (d) cb(d); });
  }
  /* 구·읍·면·동 날씨(data-emd.js — 서버가 5분마다 만든다). 4분 넘게 지났으면 새로 받는다 */
  function loadWx(cb){
    if (window.EMD_WX && Date.now() - (loadWx.at||0) < 240000) return cb(window.EMD_WX);
    loadJs('data-emd.js?t=' + Math.floor(Date.now()/60000), function(){ loadWx.at = Date.now(); if (window.EMD_WX) cb(window.EMD_WX); });
  }
  window.cbEmd = { inRing:inRing, inPolys:inPolys, feelsLike:feelsLike, awsPts:awsPts, awsNow:awsNow, wx:emdWx, loadGeo:loadGeo, loadWx:loadWx };
})();
