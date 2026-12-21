/* ADAPt -- on-demand CDI report generator (Report tab)
 * Fetches the dashboard's published CDI files at click time and compiles a
 * self-contained briefing: national summary, provinces, districts, LLGs,
 * people by phase, climate drivers, trend, response guidance and links.
 * Runs entirely in the browser; nothing is uploaded or stored.
 */
(function () {
  'use strict';

  var BASE_URL = new URL('.', window.location.href).href;
  var FILES = {
    example: 'data/cdi_example_latest.json',
    archive: 'data/cdi_archive.json',
    admin: 'data/cdi_admin_latest.json',
    integrated: 'data/integrated_priority_latest.json',
    fire: 'https://rudoq007.github.io/PNGFireWatch/data/stats.json'
  };
  var LINKS = {
    example: BASE_URL + 'data/cdi_example_latest.json',
    archive: BASE_URL + 'data/cdi_archive.json',
    admin: BASE_URL + 'data/cdi_admin_latest.json',
    districtCsv: BASE_URL + 'data/cdi_district_latest.csv',
    llgCsv: BASE_URL + 'data/cdi_llg_latest.csv',
    pixelTif: BASE_URL + 'data/cdi_pixel_latest.tif',
    pngnws3mo: 'https://www.pngmet.gov.pg/nwp/three-months-forecasts/',
    pngnws31d: 'https://www.pngmet.gov.pg/nwp/thirty-one-days-forecasts/',
    earthmap: 'https://png.earthmap.org'
  };
  // ADAPt Brand Standard v1.0: reserved phase colours (also used by the .pill classes)
  var PALETTE = { Response: '#9C1C33', AA: '#F0A04B', Readiness: '#A8CBE0', Monitoring: '#7E8DA3', NoData: '#E4E0D6' };
  var BRAND = { accent: '#1D4E89', accent2: '#2F6DB5', gold: '#B7862C', neutral: '#D6D1C5' };
  var CREDIT = 'FAO Papua New Guinea, with the PNG National Weather Service';
  var MONTHS = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var chartInstances = {};
  var HR = '<hr style="border:none;border-top:1px solid #E4E0D6;margin:18px 0">';

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function f2(n) { return n == null || isNaN(n) ? '--' : Number(n).toFixed(2); }
  function fi(n) { return n == null || isNaN(n) ? '--' : Math.round(n).toLocaleString('en-US'); }
  function pc(a, b) { return b ? (100 * a / b).toFixed(1) + '%' : '--'; }
  function phase(v) {
    if (v == null || isNaN(v)) return { label: 'No data', cls: 'NoData' };
    if (v >= 0.8) return { label: 'Response', cls: 'Response' };
    if (v >= 0.6) return { label: 'Anticipatory Action', cls: 'AA' };
    if (v >= 0.4) return { label: 'Readiness', cls: 'Readiness' };
    return { label: 'Monitoring', cls: 'Monitoring' };
  }
  function pill(v) { var p = phase(v); return '<span class="pill ' + p.cls + '">' + p.label + '</span>'; }
  function pillLabel(l) { var cls = l === 'Response' ? 'Response' : l === 'Anticipatory Action' ? 'AA' : l === 'Readiness' ? 'Readiness' : l === 'Monitoring' ? 'Monitoring' : 'NoData'; return '<span class="pill ' + cls + '">' + esc(l) + '</span>'; }
  function mlabel(m) { return m ? MONTHS[m[1]] + ' ' + m[0] : ''; }
  function flagLabel(f) { return f >= 1 ? 'Declared' : f >= 0.5 ? 'Alert' : 'OK'; }

  function fetchJson(url, optional) {
    return fetch(url + (url.indexOf('?') >= 0 ? '&' : '?') + 't=' + Date.now()).then(function (r) {
      if (!r.ok) throw new Error(url + ' (' + r.status + ')');
      return r.json();
    }).catch(function (e) { if (optional) return null; throw e; });
  }
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  // Pixel-level CDI (district/LLG means, people by phase) can lag the monthly report until the month's
  // satellite rainfall is published. Returns a short warning when it is older, else ''.
  function pixelNote(data) {
    var ex = data.example || {}, m = /([A-Za-z]+)\s+(\d{4})/.exec(ex.observation_month_label || '');
    if (!m) return '';
    var i = MONTHS.map(function (n) { return n.toLowerCase(); }).indexOf(m[1].toLowerCase());
    if (i < 0) return '';
    var want = m[2] + '-' + ('0' + (i + 1)).slice(-2);
    var have = (data.pixelStatus && data.pixelStatus.cdi_pixel_observation_month) || (data.integrated && data.integrated.cdi_pixel_observation_month) || null;
    if (have && have >= want) return '';
    var hm = /^(\d{4})-(\d{2})$/.exec(have || '');
    var haveLabel = hm ? MONTHS[+hm[2] - 1] + ' ' + hm[1] : 'an earlier month';
    return '<b>Awaiting new data:</b> district, LLG and people-by-phase figures use the ' + esc(haveLabel) + ' pixel-level CDI; the ' + esc(ex.observation_month_label) + ' version is awaiting satellite rainfall data. Province CDI figures are current. For the current month, use the province CDI.';
  }
  function fetchAll() {
    return Promise.all([fetchJson(FILES.example), fetchJson(FILES.archive), fetchJson(FILES.admin, true), fetchJson(FILES.integrated, true), fetchJson(FILES.fire, true), fetchJson('data/cdi_pixel_status.json', true)])
      .then(function (r) { return { example: r[0], archive: r[1], admin: r[2], integrated: r[3], fire: r[4], pixelStatus: r[5] }; });
  }

  function provinces(data) {
    var ex = data.example.provinces || {}, hist = data.archive.cdi_history || {}, adm = {};
    ((data.admin && data.admin.provinces) || []).forEach(function (p) { adm[p.name] = p; });
    return Object.keys(ex).map(function (n) {
      var h = hist[n] || [], a = adm[n] || {};
      return { name: n, cdi: ex[n].cdi, prev: h.length > 1 ? h[h.length - 2] : null, ind: ex[n], adm: a };
    }).sort(function (a, b) { return b.cdi - a.cdi; });
  }
  function national(data) {
    var tl = data.archive.timeline, hist = data.archive.cdi_history, names = Object.keys(hist);
    return tl.map(function (m, i) {
      var v = names.map(function (n) { return hist[n][i]; }).filter(function (x) { return x != null; });
      return v.length ? v.reduce(function (a, b) { return a + b; }, 0) / v.length : null;
    });
  }

  function fv(a) { return Array.isArray(a) ? a[0] : a; }
  var FALIAS = { 'Chimbu (Simbu)': 'Chimbu', 'Northern (Oro)': 'Oro', 'West Sepik (Sandaun)': 'Sandaun', 'Autonomous Region of Bougainville': 'Bougainville' };
  function fname(x) { x = String(x).replace(/ Province$/, ''); return FALIAS[x] || x; }
  function fnorm(x) { return String(x || '').toLowerCase().replace(/\b(district|province)\b/g, '').replace(/[^a-z]/g, ''); }
  function fx(r) { return r == null ? 'new' : Number(r).toFixed(1) + '×'; }
  function lockup() {
    return '<div class="rpt-lockup"><img src="https://flagcdn.com/w80/pg.png" alt="Papua New Guinea flag" width="30" height="20"><b>ADAPt</b><span>Agricultural Drought Action Platform</span></div>';
  }
  function buildHeader(data) {
    var ex = data.example, f = data.fire;
    return '<div class="rpt-hero">' + lockup() + '<h1>Drought and fire in Papua New Guinea: ' + esc(ex.reporting_month_label || '') + '</h1>' +
      '<p>CDI ' + esc(ex.reporting_month_label || '--') + ' report (' + esc(ex.observation_month_label || '--') + ' observations; forecast window ' + esc(ex.forecast_window_label || '--') + ')' +
      (f ? ' · Fire: PNG Fire Watch, ' + esc(f.season.label) + ' (updated ' + esc(f.season.updated) + ')' : '') +
      '. Generated ' + esc(new Date().toISOString().slice(0, 16).replace('T', ' ')) + ' UTC from ' + esc(BASE_URL) + '</p></div>';
  }
  function kpi(num, label) { return '<div class="rpt-kpi"><div class="num">' + num + '</div><small>' + label + '</small></div>'; }
  function buildGlance(data, rows) {
    var nat = rows.reduce(function (a, r) { return a + r.cdi; }, 0) / rows.length;
    var ns = national(data), prev = ns.length > 1 ? ns[ns.length - 2] : null;
    var nResp = rows.filter(function (r) { return phase(r.cdi).label === 'Response'; }).length;
    var withPrev = rows.filter(function (r) { return r.prev != null; });
    var pResp = withPrev.filter(function (r) { return phase(r.prev).label === 'Response'; }).length;
    var better = withPrev.filter(function (r) { return r.cdi < r.prev - 1e-9; }).length;
    var worse = withPrev.filter(function (r) { return r.cdi > r.prev + 1e-9; }).length;
    var f = data.fire, n = f && f.national;
    var s = '<span class="eyebrow">At a glance</span><div class="rpt-kpis">' +
      kpi(f2(nat), 'National CDI' + (prev != null ? ', ' + (nat < prev ? 'down' : nat > prev ? 'up' : 'unchanged') + ' from ' + f2(prev) + ' last month' : '')) +
      kpi(String(nResp), 'Provinces at Response' + (withPrev.length ? ' (' + pResp + ' last month)' : '')) +
      (withPrev.length ? kpi(better + ' of ' + rows.length, 'Provinces improved; ' + (worse ? worse + ' worsened' : 'none worsened')) : kpi(String(rows.length), 'Provinces reported')) +
      (n ? kpi(fi(fv(n.now)), 'Fire alerts this season, ' + fx(fv(n.ratio)) + ' the 2012–2025 average') : kpi('--', 'Fire data not available')) + '</div>';
    return s;
  }
  function buildChange(data, rows) {
    var wp = rows.filter(function (r) { return r.prev != null; });
    if (!wp.length) return '';
    var L = ['Response', 'Anticipatory Action', 'Readiness', 'Monitoring'], range = { 'Response': '0.80 and above', 'Anticipatory Action': '0.60 to 0.79', 'Readiness': '0.40 to 0.59', 'Monitoring': 'below 0.40' };
    var cnt = function (k, l) { return wp.filter(function (r) { return phase(r[k]).label === l; }).length; };
    var s = '<span class="eyebrow">CDI</span><h3 style="margin-top:4px">What changed since last month</h3><table><thead><tr><th>Phase</th><th class="r">Last month</th><th class="r">This report</th></tr></thead><tbody>' +
      L.filter(function (l) { return cnt('prev', l) || cnt('cdi', l); }).map(function (l) { return '<tr><td>' + pillLabel(l) + ' ' + range[l] + '</td><td class="r">' + cnt('prev', l) + '</td><td class="r">' + cnt('cdi', l) + '</td></tr>'; }).join('') + '</tbody></table><ul>';
    var rank = { 'Response': 3, 'Anticipatory Action': 2, 'Readiness': 1, 'Monitoring': 0 }, groups = {};
    wp.forEach(function (r) { var a = phase(r.prev).label, b = phase(r.cdi).label; if (a !== b) (groups[a + '|' + b] = groups[a + '|' + b] || []).push(r.name); });
    Object.keys(groups).sort().forEach(function (k) {
      var ab = k.split('|'), up = rank[ab[1]] > rank[ab[0]];
      s += '<li><b>' + groups[k].length + (groups[k].length === 1 ? ' province' : ' provinces') + ' moved from ' + ab[0] + ' ' + (up ? 'up to ' : 'to ') + ab[1] + ':</b> ' + groups[k].map(esc).join(', ') + '.</li>';
    });
    var mv = wp.slice().sort(function (a, b) { return (a.cdi - a.prev) - (b.cdi - b.prev); });
    var big = mv.filter(function (r) { return Math.abs(r.cdi - r.prev) > 1e-9; }).slice(0, 4);
    if (big.length && big[0].cdi < big[0].prev) s += '<li><b>Largest falls:</b> ' + big.filter(function (r) { return r.cdi < r.prev; }).map(function (r) { return esc(r.name) + ' (' + f2(r.prev) + ' to ' + f2(r.cdi) + ')'; }).join(', ') + '.</li>';
    var rises = mv.slice().reverse().filter(function (r) { return r.cdi > r.prev + 1e-9; }).slice(0, 4);
    if (rises.length) s += '<li><b>Largest rises:</b> ' + rises.map(function (r) { return esc(r.name) + ' (' + f2(r.prev) + ' to ' + f2(r.cdi) + ')'; }).join(', ') + '.</li>';
    return s + '</ul>';
  }
  function buildFooter() {
    return '<div class="rpt-foot"><span>' + CREDIT + '</span><span>ADAPt briefing · png-elnino.org</span></div>';
  }
  function buildSummary(data, rows) {
    var nat = rows.reduce(function (a, r) { return a + r.cdi; }, 0) / rows.length;
    var ns = national(data), prev = ns.length > 1 ? ns[ns.length - 2] : null;
    var c = function (l) { return rows.filter(function (r) { return phase(r.cdi).label === l; }).length; };
    var adm = data.admin, s = '';
    s += '<span class="eyebrow">Summary</span><h3 style="margin-top:4px">Drought (CDI)</h3><ul>';
    s += '<li>National average CDI <b>' + f2(nat) + '</b> ' + pill(nat) + (prev != null ? ' (last month ' + f2(prev) + ')' : '') + '.</li>';
    s += '<li><b>' + c('Response') + '</b> of ' + rows.length + ' provinces at the Response threshold, <b>' + c('Anticipatory Action') + '</b> in Anticipatory Action, <b>' + c('Readiness') + '</b> in Readiness.</li>';
    if (adm) {
      var sd = adm.summary.districts, sl = adm.summary.llgs;
      var pn = pixelNote(data); if (pn) s += '<li class="small">' + pn + '</li>';
      s += '<li><b>' + sd.Response.units + '</b> of ' + adm.districts.length + ' districts and <b>' + sl.Response.units + '</b> of ' + adm.llgs.length + ' LLGs have an average CDI at Response level.</li>';
      s += '<li>About <b>' + fi(sl.Response.population_2024) + '</b> people (NSO 2024) live in Response-level LLGs and <b>' + fi(sl['Anticipatory Action'].population_2024) + '</b> in Anticipatory Action LLGs.</li>';
    }
    var top = rows.slice(0, 5).map(function (r) { return esc(r.name) + ' (' + f2(r.cdi) + ')'; }).join(', ');
    s += '<li>Highest provinces: ' + top + '.</li></ul>';
    var f = data.fire;
    if (f) {
      var n = f.national, tp = f.provinces.slice().sort(function (a, b) { return fv(b.now) - fv(a.now); }).slice(0, 3);
      s += '<span class="eyebrow">Fires</span><h3 style="margin-top:4px">Season ' + esc(f.season.label) + '</h3><ul>';
      s += '<li><b>' + fi(fv(n.now)) + '</b> satellite fire alerts: <b>' + fx(fv(n.ratio)) + '</b> the 2012–2025 average for the same weeks.</li>';
      s += '<li>' + (fv(n.rank) === 1 ? 'The <b>highest</b> season' : 'Ranked <b>' + fv(n.rank) + '</b>') + ' since 2012, compared with ' + fi(fv(n.years['2015'])) + ' alerts in the 2015 El Niño season.</li>';
      s += '<li>Most alerts: ' + tp.map(function (p) { return esc(fname(p.name)) + ' (' + fi(fv(p.now)) + ')'; }).join(', ') + '.</li>';
      var fl = n.flags || {}, base = fv(fl._base) || fv(n.now);
      s += '<li>' + pc(fv(fl.tcd30), base) + ' of alerts fell in tree cover and ' + pc(fv(fl.primary), base) + ' in primary forest.</li></ul>';
    } else {
      s += '<p class="small">Fire data from PNG Fire Watch could not be loaded when this report was generated.</p>';
    }
    return s;
  }
  function buildProvinces(data, rows) {
    var s = '<h3>Provinces</h3><div style="height:520px"><canvas id="reportCdiChart"></canvas></div>';
    s += '<table><thead><tr><th>Province</th><th>CDI</th><th>Phase</th><th>Last month</th><th>Districts at Response</th><th>LLGs at Response</th><th>Population 2024</th><th>People in Response LLGs</th></tr></thead><tbody>';
    rows.forEach(function (r) {
      var a = r.adm;
      s += '<tr><td><b>' + esc(r.name) + '</b></td><td>' + f2(r.cdi) + '</td><td>' + pill(r.cdi) + '</td><td>' + f2(r.prev) + '</td><td>' +
        (a.district_count != null ? a.districts_in_response + ' of ' + a.district_count : '--') + '</td><td>' +
        (a.llg_count != null ? a.llgs_in_response + ' of ' + a.llg_count : '--') + '</td><td>' + fi(a.population_2024) + '</td><td>' +
        fi(a.population_by_llg_phase && a.population_by_llg_phase.Response) + '</td></tr>';
    });
    return s + '</tbody></table>';
  }
  function topTable(list, level, n, asc) {
    var l = list.filter(function (r) { return r.cdi_mean != null; }).sort(function (a, b) { return asc ? a.cdi_mean - b.cdi_mean : b.cdi_mean - a.cdi_mean; }).slice(0, n);
    return '<table><thead><tr><th>' + (level === 'llg' ? 'LLG' : 'District') + '</th>' + (level === 'llg' ? '<th>District</th>' : '') + '<th>Province</th><th>Mean CDI</th><th>Phase</th><th>Population 2024</th></tr></thead><tbody>' +
      l.map(function (r) { return '<tr><td><b>' + esc(r.name) + '</b></td>' + (level === 'llg' ? '<td>' + esc(r.district) + '</td>' : '') + '<td>' + esc(r.province) + '</td><td>' + f2(r.cdi_mean) + '</td><td>' + pillLabel(r.phase) + '</td><td>' + fi(r.population_2024) + '</td></tr>'; }).join('') + '</tbody></table>';
  }
  function buildSubnational(data) {
    var adm = data.admin;
    if (!adm) return '<h3>Districts and LLGs</h3><p class="small">District and LLG figures are not published yet.</p>';
    var s = '<h3>Districts</h3><p class="small">Average of the ~5 km CDI pixels inside each NSO district. Half of the CDI (El Niño, Indian Ocean, rainfall forecast) is the same across a province, so district differences come from rainfall, soil moisture and vegetation.</p>';
    s += '<h4>15 highest districts</h4>' + topTable(adm.districts, 'district', 15, false);
    s += '<h4>10 lowest districts</h4>' + topTable(adm.districts, 'district', 10, true);
    s += '<h3>LLGs</h3><h4>20 highest LLGs</h4>' + topTable(adm.llgs, 'llg', 20, false);
    s += '<p class="small">Full tables: <a href="' + LINKS.districtCsv + '">districts (CSV)</a> · <a href="' + LINKS.llgCsv + '">LLGs (CSV)</a>, or the District and LLG tabs of the live dashboard.</p>';
    return s;
  }
  function buildPeople(data) {
    var adm = data.admin; if (!adm) return '';
    var sl = adm.summary.llgs, ph = ['Response', 'Anticipatory Action', 'Readiness', 'Monitoring', 'No data'];
    var tot = ph.reduce(function (a, p) { return a + ((sl[p] && sl[p].population_2024) || 0); }, 0);
    var pn = pixelNote(data);
    var s = '<h3>People by CDI phase</h3>' + (pn ? '<p class="small">' + pn + '</p>' : '') + '<p class="small">NSO 2024 census population, grouped by the phase of the LLG each person lives in.</p><div style="height:220px"><canvas id="reportPopPhaseChart" data-values="' + esc(JSON.stringify(ph.map(function (p) { return (sl[p] && sl[p].population_2024) || 0; }))) + '"></canvas></div>';
    s += '<table><thead><tr><th>Phase</th><th>LLGs</th><th>People</th><th>Share</th></tr></thead><tbody>' + ph.filter(function (p) { return sl[p] && sl[p].units; }).map(function (p) {
      return '<tr><td>' + pillLabel(p) + '</td><td>' + sl[p].units + '</td><td>' + fi(sl[p].population_2024) + '</td><td>' + pc(sl[p].population_2024, tot) + '</td></tr>';
    }).join('') + '</tbody></table>';
    return s;
  }
  function buildDrivers(data, rows) {
    var ctx = data.integrated && data.integrated.enso_iod_context, i = rows[0] ? rows[0].ind : {};
    var s = '<h3>Climate drivers</h3><div class="metric">';
    s += '<div><span class="small">El Niño (ENSO)</span><br><b>' + esc(ctx ? ctx.enso_phase : '--') + '</b><br><span class="small">' + (ctx ? 'ONI ' + f2(ctx.oni_value) + ' (' + esc(ctx.oni_period) + ')' : '') + ' · CDI flag ' + flagLabel(i.enso) + '</span></div>';
    s += '<div><span class="small">Indian Ocean Dipole</span><br><b>' + esc(ctx ? ctx.iod_phase : '--') + '</b><br><span class="small">' + (ctx ? 'DMI ' + f2(ctx.dmi_value) + ' (' + esc(ctx.dmi_period) + ')' : '') + ' · CDI flag ' + flagLabel(i.iod) + '</span></div>';
    s += '<div><span class="small">Added to every province</span><br><b>' + f2(0.2 * (i.enso || 0) + 0.1 * (i.iod || 0)) + '</b><br><span class="small">of a maximum 0.30</span></div></div>';
    return s;
  }
  function buildTrend(data) {
    var ns = national(data), tl = data.archive.timeline, n = Math.min(60, ns.length);
    return '<h3>National average CDI, last 5 years</h3><div style="height:260px"><canvas id="reportCdiTrendChart" data-labels="' + esc(JSON.stringify(tl.slice(-n).map(mlabel))) + '" data-values="' + esc(JSON.stringify(ns.slice(-n).map(function (v) { return v == null ? null : +v.toFixed(3); }))) + '"></canvas></div>';
  }
  function buildFire(data) {
    var f = data.fire; if (!f) return '<h3>Fire</h3><p class="small">PNG Fire Watch data could not be loaded when this report was generated. Try again, or see https://rudoq007.github.io/PNGFireWatch/.</p>';
    var n = f.national, ex = data.example.provinces || {}, adm = data.admin;
    var top = f.provinces.slice().sort(function (a, b) { return fv(b.now) - fv(a.now); });
    var pid = {}; f.provinces.forEach(function (p) { pid[p.id] = fname(p.name); });
    var s = '<span class="eyebrow">Part 2</span><h3 style="margin-top:4px">Fire this season</h3>';
    s += '<p>Satellites detected <b>' + fi(fv(n.now)) + '</b> fire alerts across PNG between ' + esc(f.season.label) + '. That is <b>' + fx(fv(n.ratio)) + '</b> the 2012–2025 average for the same weeks and ' + (fv(n.rank) === 1 ? 'the highest' : 'the ' + fv(n.rank) + 'th highest') + ' since records began in 2012 (2015 El Niño season: ' + fi(fv(n.years['2015'])) + ').</p>';
    var ys = n.years, yk = Object.keys(ys);
    s += '<h4>This season against every season since 2012</h4><div style="height:240px"><canvas id="reportFireYears" data-labels="' + esc(JSON.stringify(yk)) + '" data-values="' + esc(JSON.stringify(yk.map(function (k) { return fv(ys[k]); }))) + '" data-current="' + esc(f.season.current) + '"></canvas></div>';
    var mo = f.season.months, MN = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    s += '<h4>Month by month</h4><div style="height:200px"><canvas id="reportFireMonths" data-labels="' + esc(JSON.stringify(mo.map(function (m) { return MN[+m.slice(5)] + ' ' + m.slice(0, 4); }))) + '" data-values="' + esc(JSON.stringify(mo.map(function (m) { return fv(n.monthly[m]) || 0; }))) + '"></canvas></div>';
    s += '<h4>Provinces: fire next to drought</h4><table><thead><tr><th>Province</th><th>Fire alerts</th><th>vs average</th><th>Rank since 2012</th><th>CDI</th><th>Phase</th></tr></thead><tbody>' + top.map(function (p) { var c = ex[fname(p.name)]; return '<tr><td><b>' + esc(fname(p.name)) + '</b></td><td>' + fi(fv(p.now)) + '</td><td>' + fx(fv(p.ratio)) + '</td><td>' + (fv(p.rank) || '--') + '</td><td>' + f2(c && c.cdi) + '</td><td>' + (c ? pill(c.cdi) : '--') + '</td></tr>'; }).join('') + '</tbody></table>';
    var dcdi = {}; ((adm && adm.districts) || []).forEach(function (d) { dcdi[d.province + '|' + fnorm(d.name)] = d.cdi_mean; });
    var td = f.districts.slice().sort(function (a, b) { return fv(b.now) - fv(a.now); }).slice(0, 15);
    s += '<h4>15 districts with the most alerts</h4><table><thead><tr><th>District</th><th>Province</th><th>Fire alerts</th><th>vs average</th><th>Mean CDI</th><th>Phase</th></tr></thead><tbody>' + td.map(function (d) { var pr = pid[d.province_id], c = dcdi[pr + '|' + fnorm(d.name)]; return '<tr><td><b>' + esc(String(d.name).replace(/ District$/, '')) + '</b></td><td>' + esc(pr) + '</td><td>' + fi(fv(d.now)) + '</td><td>' + fx(fv(d.ratio)) + '</td><td>' + f2(c) + '</td><td>' + (c != null ? pill(c) : '--') + '</td></tr>'; }).join('') + '</tbody></table>';
    var fl = n.flags || {}, base = fv(fl._base) || fv(n.now);
    s += '<h4>Where the fires fall</h4><div class="metric"><div><span class="small">Tree cover (over 30%)</span><br><b>' + pc(fv(fl.tcd30), base) + '</b></div><div><span class="small">Primary forest</span><br><b>' + pc(fv(fl.primary), base) + '</b></div><div><span class="small">Key Biodiversity Areas</span><br><b>' + pc(fv(fl.kba), base) + '</b></div></div>';
    s += '<p class="small">Shares are of alerts with land-cover information (' + esc(f.season.flags_basis || 'all alerts') + '). Satellites: ' + esc(f.season.sources.map(function (x) { return x.satellite + ' (' + x.from + ' to ' + x.to + ')'; }).join(', ')) + '.</p>';
    return s;
  }
  function buildGuidance() {
    return '<h3>What each phase means</h3><table><thead><tr><th>Phase</th><th>Recommended action</th></tr></thead><tbody>' +
      '<tr><td>' + pillLabel('Readiness') + ' 0.40–0.59</td><td>Maintain preparedness while supporting higher-phase operations elsewhere.</td></tr>' +
      '<tr><td>' + pillLabel('Anticipatory Action') + ' 0.60–0.79</td><td>Activate/scale anticipatory action now; complete field verification and prioritise hotspots.</td></tr>' +
      '<tr><td>' + pillLabel('Response') + ' 0.80–1.00</td><td>Urgently verify severity and impacts; transition to response only where the CDI signal and field evidence converge.</td></tr></tbody></table>' +
      '<p class="small">Source: FAO PNG Food Security &amp; Agriculture Sectoral Plan (Aug 2026), Table 1.</p>';
  }
  function buildLinks() {
    return '<h3>Data and links</h3><div class="embed-actions">' +
      '<a class="btn" href="' + LINKS.example + '">Province CDI (JSON)</a><a class="btn" href="' + LINKS.archive + '">CDI history since 1996 (JSON)</a>' +
      '<a class="btn" href="' + LINKS.districtCsv + '">Districts (CSV)</a><a class="btn" href="' + LINKS.llgCsv + '">LLGs (CSV)</a>' +
      '<a class="btn" href="' + LINKS.pixelTif + '">CDI pixels (GeoTIFF)</a><a class="btn" href="' + LINKS.pngnws3mo + '">PNGNWS 3-month outlook</a>' +
      '<a class="btn" href="https://rudoq007.github.io/PNGFireWatch/">PNG Fire Watch</a><a class="btn" href="https://rudoq007.github.io/PNGFireWatch/data/stats.json">Fire statistics (JSON)</a><a class="btn" href="' + LINKS.pngnws31d + '">PNGNWS 31-day forecast</a><a class="btn" href="' + LINKS.earthmap + '">EarthMap</a></div>';
  }
  function buildCaveats() {
    return '<h3>Notes</h3><ul class="small">' +
      '<li>The CDI flags where climate signals are converging strongly enough to warrant action. It does not by itself confirm crop failure or food insecurity; field verification decides the response.</li>' +
      '<li>District and LLG values are averages of ~5 km pixels and can differ from the official province CDI, which is calculated from province-average inputs.</li>' +
      '<li>Fire alerts are satellite heat detections (NASA VIIRS), not confirmed fires or burnt area. Comparisons use the same weeks of each year since 2012.</li>' +
      '<li>Boundaries: PNG NSO 2011 census. Population: NSO 2024 census-unit estimates placed in 2011 LLGs.</li></ul>';
  }
  function buildReportHtml(data) {
    var rows = provinces(data);
    return '<div id="reportBody">' + buildHeader(data) + buildGlance(data, rows) + buildChange(data, rows) + HR + buildSummary(data, rows) + HR + '<span class="eyebrow">Part 1</span><h3 style="margin-top:4px">Drought (CDI)</h3>' + buildProvinces(data, rows) + HR + buildSubnational(data) + HR +
      buildPeople(data) + HR + buildDrivers(data, rows) + buildTrend(data) + HR + buildFire(data) + HR + buildGuidance() + HR + buildLinks() + HR + buildCaveats() + buildFooter() + '</div>';
  }

  function destroyChart(id) { if (chartInstances[id]) { chartInstances[id].destroy(); delete chartInstances[id]; } }
  function initCharts(data) {
    ['reportCdiChart', 'reportCdiTrendChart', 'reportPopPhaseChart', 'reportFireYears', 'reportFireMonths'].forEach(destroyChart);
    var rows = provinces(data);
    var c1 = document.getElementById('reportCdiChart');
    if (c1) chartInstances.reportCdiChart = new Chart(c1, { type: 'bar', data: { labels: rows.map(function (r) { return r.name; }), datasets: [{ label: 'CDI', data: rows.map(function (r) { return r.cdi; }), backgroundColor: rows.map(function (r) { return PALETTE[phase(r.cdi).cls]; }) }] }, options: { indexAxis: 'y', maintainAspectRatio: false, animation: false, plugins: { legend: { display: false } }, scales: { x: { min: 0, max: 1 }, y: { ticks: { autoSkip: false } } } } });
    var c2 = document.getElementById('reportCdiTrendChart');
    if (c2) chartInstances.reportCdiTrendChart = new Chart(c2, { type: 'line', data: { labels: JSON.parse(c2.getAttribute('data-labels')), datasets: [{ label: 'National average CDI', data: JSON.parse(c2.getAttribute('data-values')), borderColor: BRAND.accent, backgroundColor: 'rgba(29,78,137,.10)', fill: true, pointRadius: 0, tension: .2 }] }, options: { maintainAspectRatio: false, animation: false, plugins: { legend: { display: false } }, scales: { y: { min: 0, max: 1 }, x: { ticks: { maxTicksLimit: 10 } } } } });
    var c4 = document.getElementById('reportFireYears');
    if (c4) { var cur = c4.getAttribute('data-current'), yl = JSON.parse(c4.getAttribute('data-labels')); chartInstances.reportFireYears = new Chart(c4, { type: 'bar', data: { labels: yl, datasets: [{ data: JSON.parse(c4.getAttribute('data-values')), backgroundColor: yl.map(function (y) { return y === cur ? BRAND.accent : y === '2015' ? BRAND.gold : BRAND.neutral; }), borderRadius: 4 }] }, options: { maintainAspectRatio: false, animation: false, plugins: { legend: { display: false } } } }); }
    var c5 = document.getElementById('reportFireMonths');
    if (c5) chartInstances.reportFireMonths = new Chart(c5, { type: 'bar', data: { labels: JSON.parse(c5.getAttribute('data-labels')), datasets: [{ data: JSON.parse(c5.getAttribute('data-values')), backgroundColor: BRAND.accent2, borderRadius: 4 }] }, options: { maintainAspectRatio: false, animation: false, plugins: { legend: { display: false } } } });
    var c3 = document.getElementById('reportPopPhaseChart');
    if (c3) chartInstances.reportPopPhaseChart = new Chart(c3, { type: 'bar', data: { labels: ['Response', 'Anticipatory Action', 'Readiness', 'Monitoring', 'No data'], datasets: [{ data: JSON.parse(c3.getAttribute('data-values')), backgroundColor: [PALETTE.Response, PALETTE.AA, PALETTE.Readiness, PALETTE.Monitoring, PALETTE.NoData] }] }, options: { maintainAspectRatio: false, animation: false, plugins: { legend: { display: false } } } });
  }

  // ---------- print / download ----------

  function downloadReport() {
    var output = document.getElementById('reportOutput');
    if (!output || !output.innerHTML) return;
    var clone = output.cloneNode(true);

    var liveCanvases = output.querySelectorAll('canvas');
    var cloneCanvases = clone.querySelectorAll('canvas');
    liveCanvases.forEach(function (cv, i) {
      try {
        var img = document.createElement('img');
        img.src = cv.toDataURL('image/png');
        img.style.maxWidth = '100%';
        img.alt = 'chart';
        cloneCanvases[i].replaceWith(img);
      } catch (e) { /* leave canvas out if it cannot be rasterised */ }
    });
    clone.querySelectorAll('.no-print').forEach(function (el) { el.remove(); });
    clone.querySelectorAll('[data-goto-tab]').forEach(function (el) {
      var span = document.createElement('span');
      span.textContent = el.textContent + ' (see the live dashboard)';
      span.style.fontWeight = '700';
      el.replaceWith(span);
    });

    // ADAPt Brand Standard v1.0 (light theme, A4 print)
    var css = '@page{size:A4;margin:14mm}' +
      'html{-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      'body{font-family:Inter,system-ui,sans-serif;font-feature-settings:"cv11","ss01","tnum";background:#F4F2ED;color:#14181E;margin:0;padding:24px;line-height:1.55;font-size:15px}' +
      '.card{background:#fff;border:1px solid #E4E0D6;border-radius:22px;padding:26px;max-width:1100px;margin:0 auto}' +
      'h2,h3,h4{font-family:Fraunces,Georgia,serif;font-weight:500;letter-spacing:-.02em;margin:22px 0 8px}h2{margin-top:6px;font-size:30px;line-height:1.15}h3{font-size:21px}h4{font-size:17px}' +
      'table{border-collapse:collapse;width:100%;margin:10px 0}tr{break-inside:avoid}.eyebrow,h2,h3,h4{break-after:avoid}' +
      'th,td{border-bottom:1px solid #E4E0D6;padding:6px 8px;text-align:left;font-size:13px}th{font-size:11px;text-transform:uppercase;letter-spacing:.1em;color:#6B717B;font-weight:600}' +
      '.pill{display:inline-block;border-radius:999px;padding:3px 10px;font-size:12px;font-weight:600;white-space:nowrap}' +
      '.NoData{background:#E4E0D6;color:#39404A}' +
      '.Response{background:#9C1C33;color:#fff}.AA{background:#F0A04B;color:#3B1D02}.Readiness{background:#A8CBE0;color:#0B3550}.Monitoring{background:#E3E1DA;color:#3A3F47}' +
      '.eyebrow{font-size:11px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:#B7862C}' +
      '.note{background:#F4F2ED;border:1px solid #E4E0D6;border-radius:12px;padding:10px 12px;font-size:13px}' +
      '.small{font-size:12px;color:#6B717B}' +
      '.metric{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:10px 0}' +
      '.embed-actions{display:flex;flex-wrap:wrap;gap:8px}' +
      'a{color:#1D4E89}a.btn{display:inline-block;border:1px solid #E4E0D6;border-radius:999px;padding:8px 12px;text-decoration:none;color:#14181E;font-weight:600;font-size:13px}' +
      '.rpt-hero{background:linear-gradient(135deg,#0F2A4A,#1D4E89);color:#fff;border-radius:22px;padding:22px 26px 24px;margin:0 0 18px}' +
      '.rpt-hero .rpt-lockup b{color:#fff}.rpt-hero .rpt-lockup span{color:#C8D6EA;border-color:rgba(255,255,255,.3)}' +
      '.rpt-hero h1{font-family:Fraunces,Georgia,serif;font-weight:500;letter-spacing:-.02em;font-size:34px;line-height:1.12;margin:26px 0 8px;color:#fff}' +
      '.rpt-hero p{margin:0;color:#DCE6F4;font-size:13px}' +
      '.rpt-kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:8px 0 14px}' +
      '.rpt-kpi{background:#fff;border:1px solid #E4E0D6;border-radius:16px;padding:14px 16px}.rpt-kpi .num{font-family:Fraunces,Georgia,serif;font-weight:500;font-size:30px;line-height:1.1;color:#1D4E89}.rpt-kpi small{display:block;color:#6B717B;font-size:12px;line-height:1.35;margin-top:4px}' +
      'td.r,th.r{text-align:right}' +
      '.rpt-lockup{display:flex;align-items:center;gap:10px;white-space:nowrap}' +
      '.rpt-lockup img{width:30px;height:20px;border-radius:3px;box-shadow:0 0 0 1px rgba(0,0,0,.12)}' +
      '.rpt-lockup b{font-family:Fraunces,Georgia,serif;font-weight:600;font-size:22px;letter-spacing:-.015em}' +
      '.rpt-lockup span{font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.14em;color:#6B717B;border-left:1px solid #E4E0D6;padding-left:10px}' +
      '.rpt-foot{display:flex;justify-content:space-between;gap:12px;margin-top:26px;padding-top:10px;border-top:1px solid #E4E0D6;font-size:12px;color:#6B717B}';

    var html = '<!doctype html><html><head><meta charset="utf-8"><title>ADAPt report, ' + new Date().toISOString().slice(0, 10) +
      '</title><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:wght@400;500;600&family=Inter:wght@400;500;600&display=swap"><style>' + css + '</style></head><body>' + clone.innerHTML + '</body></html>';
    var blob = new Blob([html], { type: 'text/html' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'adapt-report-' + new Date().toISOString().slice(0, 10) + '.html';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  // ---------- wiring ----------

  function setStatus(msg, isError) {
    var el = document.getElementById('reportStatus');
    if (el) { el.textContent = msg; el.style.color = isError ? '#991b1b' : '#64748b'; }
  }

  function generateReport() {
    var btn = document.getElementById('generateReportBtn');
    var output = document.getElementById('reportOutput');
    var printBtn = document.getElementById('printReportBtn');
    var downloadBtn = document.getElementById('downloadReportBtn');
    if (!output) return;
    if (btn) { btn.disabled = true; btn.textContent = 'Generating…'; }
    setStatus('Fetching the latest published data…');

    fetchAll().then(function (data) {
      output.innerHTML = buildReportHtml(data);
      output.style.display = '';
      initCharts(data);
      if (printBtn) printBtn.style.display = '';
      if (downloadBtn) downloadBtn.style.display = '';
      setStatus('Report generated ' + new Date().toLocaleTimeString() + '. Click Generate again any time to refresh it with the latest published data.');
    }).catch(function (e) {
      setStatus('Could not generate the report: ' + e.message, true);
    }).finally(function () {
      if (btn) { btn.disabled = false; btn.textContent = 'Generate report'; }
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    var genBtn = document.getElementById('generateReportBtn');
    var printBtn = document.getElementById('printReportBtn');
    var downloadBtn = document.getElementById('downloadReportBtn');
    if (genBtn) genBtn.addEventListener('click', generateReport);
    if (printBtn) printBtn.addEventListener('click', function () { window.print(); });
    if (downloadBtn) downloadBtn.addEventListener('click', downloadReport);

    document.addEventListener('click', function (e) {
      var el = e.target.closest && e.target.closest('[data-goto-tab]');
      if (!el) return;
      var tabBtn = document.querySelector('.tab[data-panel="' + el.getAttribute('data-goto-tab') + '"]');
      if (tabBtn) tabBtn.click();
    });
  });
})();
