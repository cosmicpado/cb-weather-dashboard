// ===== 데이터 어댑터 =====
// 운영 상황판의 window.DASHBOARD_DATA (data.js, Python이 5분마다 자동 생성)를
// 새 지도 디자인이 쓰는 window.DASH 포맷으로 변환한다.
// → data.js 는 그대로 두고(파이썬 갱신 스크립트 무수정), 이 어댑터만 얹으면 실시간 연동.
// window.adaptDashboard() 로 재호출 가능 (새 데이터 반영 시).
(function(){
  var ICON = {'맑음':'☀','구름많음':'⛅','구름조금':'🌤','흐림':'☁','비':'🌧','소나기':'🌦','빗방울':'🌧','비/눈':'🌨','눈':'❄','눈날림':'🌨','진눈깨비':'🌨','뇌우':'⛈'};
  function icon(w){ return ICON[w] || '☁'; }
  function round(v){ return (v!=null && !isNaN(v)) ? Math.round(v) : null; }

  window.adaptDashboard = function(){
    var SRC = (typeof window !== 'undefined') && window.DASHBOARD_DATA;
    if(!SRC || !SRC.regions){ return false; } // 실데이터 없으면 dashboard-data.js 폴백 사용

    var byName = {}; (SRC.regions||[]).forEach(function(r){ byName[r.name] = r; });
    // 관서 목록·별칭은 region.js에서. 지역이 바뀌면 그 파일만 갈아끼운다.
    var RC = (window.REGION_CONF||{});
    var ORDER = RC.order || ['청주동부','청주서부','충주','제천','보은','옥천','영동','증평','진천','괴산','음성','단양'];
    var ALIAS = RC.alias || {};   // 관서명 → 데이터상의 시군명
    var stations = ORDER.map(function(nm){
      var src = byName[ALIAS[nm] || nm];
      if(!src) return { name:nm, sigun:nm, level:'normal' };
      var det = src.detail || {}, cum = det.rain_cumul || {};
      // 관서별 시간대별 예보 — 선택 관서 전환 시 그 관서 예보를 쓰기 위해 각 station에 포함
      // 시를 나눠 맡는 관서(청주서부)는 현재값·예보를 자기 동 기준으로(서버가 data.local 에 싣는다)
      var a0 = (SRC.aws && SRC.aws[nm]) || {}, own = (nm !== (ALIAS[nm] || nm) && SRC.local && SRC.local[nm]) || null;
      var fc = ((own && own.hourly) || (det.hourly)||[]).map(function(h){
        return { hour:h.hour, icon:h.icon || icon(h.weather), weather:h.weather, temp:h.temp,
          feels:h.feels_like, rain:h.rain_mm, snow:h.snow_cm, pop:h.rain_pop, wind:h.wind_ms, dir:h.wind_dir, deg:h.wind_deg, humid:h.humid };
      });
      return {
        name: nm, sigun: (ALIAS[nm] || nm),
        temp: own ? own.temp : src.temp, weather: src.weather, icon: icon(src.weather),
        rain: (own && a0.rn60 != null) ? a0.rn60 : src.rain, wind: (own && own.wind != null) ? own.wind : src.wind, humid: (own && own.humid != null) ? own.humid : src.humid, effHumid: src.effHumid,
        effHumidOff: src.effHumidOfficial || null,   // 기상청 공식 실효습도(가까운 ASOS 관측소) {stn, he, tm}
        feels: (own && own.feels != null) ? round(own.feels) : round(det.feels_like),
        cum1h: cum['1h']||0, cum3h: cum['3h']||0, cum6h: cum['6h']||0, cum12h: cum['12h']||0,
        // AWS 실측(기상청 공식 누적) — 자체누적(cum*)보다 신뢰도가 높다.
        //  · 자체누적은 서버가 멈춘 시간을 0으로 빼먹어 '실제보다 적게' 나온다 → 호우에서 가장 나쁜 방향.
        //  · 반드시 최상위 SRC.aws[nm](관서 고유 키)를 먼저 본다. det 는 별칭 관서면 소속 시군의 detail 이다.
        //  · 결측은 0이 아니라 null이다. rn60/rn12h가 null이면 '자료없음'으로 표시할 것.
        //  · ok:0 이면 그 관서 관측소가 전멸(rn* 키 자체가 없음), alt가 있으면 대체 관서 표기 필수.
        aws: (SRC.aws && SRC.aws[nm]) || det.aws || {},
        // 6시간 강수예측(초단기예보) — 1~6시간 앞. 없으면 빈 배열.
        fcst6: (SRC.ultra_fcst && SRC.ultra_fcst[ALIAS[nm] || nm]) || [],
        obs: own ? Object.assign({}, det.observation, {t1h:own.temp, reh:own.humid, wsd:own.wind, vec:own.vec, base_time:own.time, src:own.src, station:own.station, rn1:(a0.rn60 != null ? a0.rn60 : (det.observation||{}).rn1)}) : (det.observation || {}),
        windDir: (own && own.wind_dir) || det.wind_dir_name || '',
        pop: src.pop, tmax: (own && own.tmax != null) ? own.tmax : src.tmax, tmin: (own && own.tmin != null) ? own.tmin : src.tmin, level: src.level || 'normal',
        forecast: fc
      };
    });

    var rivers = (SRC.rivers||[]).map(function(r){
      var hist = (r.history||[]).map(function(h){ return +h.value; }).filter(function(v){ return !isNaN(v); });
      // 시각 포함 이력 (최고수위 시각·시간축 표시용) — 값만 뽑던 history와 별도 보존
      var histRaw = (r.history||[]).map(function(h){ return { t: String(h.time||''), v: +h.value }; }).filter(function(o){ return !isNaN(o.v); });
      /* 댐은 수위가 해발 높이라 '수위 ÷ 경계수위'가 늘 90%를 넘는다 → 막대(pct)는 저수율(dam-watch.js)로 */
      var damRate = (r.dam_info && window.cbDamWatch) ? window.cbDamWatch.rate(r) : null;
      return {
        name: r.name, code: r.code, sigun: r.sigun || '', value: r.value, warning: r.warning, danger: r.danger,
        level: r.level, delta1: r.delta_1h, delta3: r.delta_3h,
        cctv: !!r.has_cctv || !!(window.hrfcoCam && window.hrfcoCam(r.code)),   /* 프로파일 표시가 없어도 장치번호가 있으면 CCTV 있음 */
        dam: r.dam_info || null,
        history: hist.length>24 ? hist.slice(-24) : hist,
        histRaw: histRaw.length>24 ? histRaw.slice(-24) : histRaw,
        damRate: damRate,   /* 저수율 % — 댐이 아니거나 모르면 null */
        pct: damRate != null ? damRate / 100 : (r.danger ? r.value / r.danger : 0)
      };
    });

    var warnings = (SRC.warnings||[]).map(function(w){
      return {
        type: w.type || w.title || w.name || '특보',
        area: w.area || w.region || w.regions || '',
        level: w.level || (String(w.type||'').indexOf('경보')>=0 ? 'severe' : 'warning'),
        time: w.time || w.announced || w.eff_time || '',   // 발표 시각
        ef: w.ef || ''                                     // 발효 시각(API 허브 자료에만)
      };
    });

    var prelim = (SRC.prelim_warnings||[]).map(function(p){
      return {
        type: p.type, total: p.total_count, north: p.north_count,
        items: (p.items||[]).slice(0,8).map(function(i){ return { time:i.time, area:i.area, north:!!i.north_match }; })
      };
    });

    // 시간대별 예보: 기본 관서(region.js home) 우선, 없으면 첫 시군
    var focusReg = byName[RC.home] || (SRC.regions||[])[0] || {};
    var hourly = (focusReg.detail && focusReg.detail.hourly) || [];
    var forecast = hourly.map(function(h){
      return { hour:h.hour, icon:h.icon || icon(h.weather), weather:h.weather, temp:h.temp,
        feels:h.feels_like, rain:h.rain_mm, pop:h.rain_pop, wind:h.wind_ms, dir:h.wind_dir, deg:h.wind_deg, humid:h.humid };
    });

    var damR = (SRC.rivers||[]).filter(function(r){ return r.dam_info; })[0] || null;

    // 홍수예보 발령 (한강홍수통제소 fldfct) — 평상시 빈 배열
    var NORTH = (window.REGION_CONF||{}).floodKeywords || ['충청북도','충북','한강','금강','미호천','달천'];
    // ⚠ update_data.py fetch_flood_forecast()는 '소문자 키'로 내보낸다
    //   (kind/river/station/area/announce_time/forecast_time/current_level/north_match).
    //   원본 대문자(RVRNM·KIND·ANCDT…)를 읽으면 전 항목이 빈 문자열이 된다.
    var flood = (SRC.flood_forecast||[]).map(function(f){
      var river=f.river||'', obs=f.station||'', area=f.area||'';
      var txt = river + obs + area;
      // 파이썬이 이미 관할 판정(north_match)을 해서 준다. 없을 때만 여기서 다시 계산.
      var north = (typeof f.north_match === 'boolean') ? f.north_match
                : NORTH.some(function(k){ return txt.indexOf(k) >= 0; });
      // ⚠ 'level' 이름 충돌 주의: 파이썬의 level은 심각도(severe/warning/info)이고,
      //   여기 level은 예전부터 '현재 수위'(current_level)를 담아 왔다(화면이 그렇게 읽는다).
      //   심각도는 그동안 버려져 경보/주의보 색을 못 칠했다 → severity로 따로 실어 보낸다.
      return { kind:f.kind||'', river:river, obs:obs, area:area,
        announced:f.announce_time||'', forecast:f.forecast_time||'', level:f.current_level||'',
        severity:f.level||'', north:north };
    });

    // 기상영상 갱신시각
    var ki = SRC.kma_images || {};
    var kmaImages = {
      radar:     { file:'images/kma_radar.png',     ts:(ki.radar&&ki.radar.ts)||'' , ok:!(ki.radar&&ki.radar.ok===false) },
      satellite: { file:'images/kma_satellite.png', ts:(ki.satellite&&ki.satellite.ts)||'', ok:!(ki.satellite&&ki.satellite.ok===false) },
      warn:      { file:'images/kma_warn.png',      ts:(ki.wrn&&ki.wrn.ts)||'', ok:!(ki.wrn&&ki.wrn.ok===false) }
    };

    window.DASH = {
      updated: SRC.updated,
      stations: stations, rivers: rivers, warnings: warnings, prelim: prelim,
      fire: SRC.fire || [],
      /* 국가산불위험예보시스템 첫 화면의 전국 산불위험 지도 + 「산불발생위험예측」 팝업(없는 날은 popup:null) */
      fireImg: SRC.fire_img || null,
      /* 미세먼지 등급은 PM10 기준으로(화면이 모두 'PM10 수치 + 등급'으로 보여 준다 — 상황실과 같게, 2026-11-12).
         수집기 grade 는 PM10·PM2.5 중 나쁜 쪽이라 PM10 17 이 '보통'으로 떴다. 원래 값은 gradeAll·gradeTextAll 로 남긴다. */
      pm: (SRC.pm || []).map(function(p){ var v=p.pm10;
        if(v==null) return p;
        var g = v<=30 ? ['good','좋음'] : v<=80 ? ['normal','보통'] : v<=150 ? ['bad','나쁨'] : ['vbad','매우나쁨'];
        return Object.assign({}, p, { grade:g[0], gradeText:g[1], gradeAll:p.grade, gradeTextAll:p.gradeText }); }),
      messages: (SRC.messages||[]).map(function(m){ return { sender:m.sender, time:m.time, crt:m.crt, text:m.text, region:m.region }; }),   /* crt = 발송 시각 전체('어제 20:03' 표기용) */
      forecast: forecast, focusRegion: (RC.home || '청주동부'),
      dam: damR ? { name: damR.name, info: damR.dam_info } : null,
      flood: flood, kmaImages: kmaImages,
      // 태풍 — 진행 중인 것만 온다. 없으면 빈 배열이 '정상'이다(1년의 대부분).
      // ⚠ 끝난 태풍을 이전 값으로 유지하면 그게 곧 오정보라, 서버도 실패 시 빈 배열을 준다.
      typhoon: SRC.typhoon || [],
      midForecast: SRC.mid_forecast || null,
      weatherInfo: (SRC.bulletins && SRC.bulletins.info_detail) || null,
      // 특보 통보문(발표·해제 '제N-M호') — 기상특보 카드의 '최근 특보 통보문' 목록
      // info_full·commentary — '기상정보·날씨해설' 카드(지방청 기상정보 본문 · 날씨해설 최신 1건)
      bulletins: { warnings_full: (SRC.bulletins && SRC.bulletins.warnings_full) || [], stn: (SRC.bulletins && SRC.bulletins.stn) || 131,
                   info_full: (SRC.bulletins && SRC.bulletins.info_full) || [], commentary: (SRC.bulletins && SRC.bulletins.commentary) || null },
      // 물때(조석) — 충청북도는 없음(null).
      tide: SRC.tide || null,
      sun: SRC.sun || null   // 한국천문연구원 출몰시각 {date, src, by:{관서:{rise,set}}}
    };
    return true;
  };

  window.adaptDashboard();
})();
