// Що тут: логіка «Радіокарти» без DOM: стиснення записів Radio Browser, фільтри, кластеризація точок, ICY-метадані, адреса проксі, файл обраного. Працює в браузері й Node.
(function (root) {
  var MAXLAT = 85.05112878;
  var FAV_KIND = 'zbyrai-radio-favorites', FAV_V = 1;

  // широта/довгота → частки світу 0..1 (Web Mercator); множачи на 256·2^z, отримаємо піксель на масштабі z
  function mercator(lat, lng) {
    var la = Math.max(-MAXLAT, Math.min(MAXLAT, lat)), s = Math.sin(la * Math.PI / 180);
    return { x: (lng + 180) / 360, y: 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI) };
  }
  function isHttps(u) { return /^https:\/\//i.test(u || ''); }
  function isHttp(u) { return /^http:\/\//i.test(u || ''); }
  function num(v) { return v === null || v === undefined || v === '' ? NaN : Number(v); }
  function str(v, n) { return String(v == null ? '' : v).trim().slice(0, n || 200); }

  // запис API → компактний (ключі короткі, бо кеш лежить у браузері); null, якщо немає координат чи адреси потоку
  function normalize(r) {
    if (!r) return null;
    var lat = num(r.geo_lat), lng = num(r.geo_long), url = str(r.url_resolved || r.url, 500);
    if (!isFinite(lat) || !isFinite(lng) || (lat === 0 && lng === 0) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    if (!/^https?:\/\//i.test(url) || !r.stationuuid) return null;
    var tags = str(r.tags, 200).toLowerCase().split(',').map(function (t) { return t.trim(); }).filter(Boolean).slice(0, 8).join(',');
    return { id: String(r.stationuuid), n: str(r.name, 120) || 'Без назви', u: url, lat: lat, lng: lng, c: str(r.country, 80), cc: str(r.countrycode, 3).toUpperCase(),
      t: tags, l: str(r.language, 60).toLowerCase(), b: Number(r.bitrate) || 0, k: str(r.codec, 20).toUpperCase(), h: str(r.homepage, 300), f: str(r.favicon, 300),
      v: Number(r.votes) || 0, hls: r.hls ? 1 : 0 };
  }
  // готує запис до роботи: координати на карті, рядок для пошуку, ознака https
  function prepare(s) {
    if (s.g === undefined) { // перевірка координат за країною (radio-geo.js): міняє місцями широту й довготу, виправляє знак, сумнівні ставить біля центру країни
      s.olat = s.lat; s.olng = s.lng;
      var G = root.RadioGeo, r = G ? G.fix(s.id, s.cc, s.c, s.lat, s.lng) : { lat: s.lat, lng: s.lng, g: 0 };
      s.lat = r.lat; s.lng = r.lng; s.g = r.g;
    }
    var m = mercator(s.lat, s.lng);
    s.x = m.x; s.y = m.y; s.https = isHttps(s.u);
    s.q = (s.n + ' ' + s.c + ' ' + s.t.replace(/,/g, ' ') + ' ' + s.l + ' ' + s.k).toLowerCase();
    return s;
  }
  // готує всі; відкинуті (g = 4: нулі, поза межами) не повертає; out.stats = { fixed, swapped, flipped, approx, rejected }
  function prepareAll(list) {
    var out = [], st = { swapped: 0, flipped: 0, approx: 0, rejected: 0 };
    list.forEach(function (s) { prepare(s); if (s.g === 4) st.rejected++; else { if (s.g === 1) st.swapped++; else if (s.g === 2) st.flipped++; else if (s.g === 3) st.approx++; out.push(s); } });
    out.stats = st; return out;
  }

  // фільтр: f = { q, cc, tag, lang, minBr, httpsOnly, favOnly, favSet, hideBad, bad, noHls }
  function filter(list, f) {
    var tokens = str(f.q).toLowerCase().split(/\s+/).filter(Boolean), out = [];
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      if (f.cc && s.cc !== f.cc) continue;
      if (f.tag && (',' + s.t + ',').indexOf(',' + f.tag + ',') < 0) continue;
      if (f.lang && s.l.split(',').map(function (x) { return x.trim(); }).indexOf(f.lang) < 0) continue;
      if (f.minBr && s.b < f.minBr) continue;
      if (f.httpsOnly && !s.https) continue;
      if (f.noHls && s.hls) continue;
      if (!f.approx && s.g === 3) continue; // сумнівне положення: лише за перемикачем
      if (f.favOnly && !(f.favSet && f.favSet[s.id])) continue;
      if (f.hideBad && f.bad && f.bad[s.id]) continue;
      var ok = true;
      for (var j = 0; j < tokens.length; j++) if (s.q.indexOf(tokens[j]) < 0) { ok = false; break; }
      if (ok) out.push(s);
    }
    return out;
  }
  // перелік значень поля з кількістю: [{ key, label, n }] за спаданням; many = значення через кому (теги, мови)
  function countBy(list, field, many, labelField) {
    var m = {};
    list.forEach(function (s) {
      var vals = many ? String(s[field]).split(',') : [s[field]];
      vals.forEach(function (v) { v = String(v).trim(); if (!v) return; var e = m[v] || (m[v] = { key: v, label: labelField && s[labelField] ? s[labelField] : v, n: 0 }); e.n++; });
    });
    return Object.keys(m).map(function (k) { return m[k]; }).sort(function (a, b) { return b.n - a.n || (a.key < b.key ? -1 : 1); });
  }
  function byVotes(a, b) { return b.v - a.v || (a.n < b.n ? -1 : 1); }

  // кластеризація на масштабі z: сітка cell пікселів; view = [minX, minY, maxX, maxY] у світових пікселях цього масштабу
  // повертає [{ n, px, py, st (перша станція), items (до 40), minX, maxX, minY, maxY (частки світу) }]
  function cluster(list, z, cell, view) {
    var W = 256 * Math.pow(2, z), cells = new Map(), out = [];
    for (var i = 0; i < list.length; i++) {
      var s = list[i], px = s.x * W, py = s.y * W;
      if (px < view[0] || px > view[2] || py < view[1] || py > view[3]) continue;
      var key = Math.floor(px / cell) * 4194304 + Math.floor(py / cell), c = cells.get(key);
      if (!c) { c = { n: 0, sx: 0, sy: 0, st: s, items: [], minX: s.x, maxX: s.x, minY: s.y, maxY: s.y }; cells.set(key, c); out.push(c); }
      c.n++; c.sx += px; c.sy += py;
      if (c.items.length < 40) c.items.push(s);
      if (s.x < c.minX) c.minX = s.x; if (s.x > c.maxX) c.maxX = s.x; if (s.y < c.minY) c.minY = s.y; if (s.y > c.maxY) c.maxY = s.y;
      if (s.v > c.st.v) c.st = s;
    }
    out.forEach(function (c) { c.px = c.sx / c.n; c.py = c.sy / c.n; });
    return out;
  }
  function yToLat(y) { var n = Math.PI * (1 - 2 * y); return 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))); }
  function xToLng(x) { return x * 360 - 180; }

  // ICY-метадані: у потоці після кожних metaint байтів іде байт довжини (×16) і текст блоку «StreamTitle='…';»
  // buf = Uint8Array з початку потоку; повертає { title } (title може бути '') або null, якщо байтів ще мало
  function icyExtract(buf, metaint) {
    if (!(metaint > 0) || buf.length <= metaint) return null;
    var len = buf[metaint] * 16;
    if (buf.length < metaint + 1 + len) return null;
    if (!len) return { title: '' };
    return { title: icyTitle(buf.subarray(metaint + 1, metaint + 1 + len)) };
  }
  function icyTitle(bytes) {
    var s;
    try { s = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch (e) { s = new TextDecoder('windows-1251').decode(bytes); }
    var m = /StreamTitle='([\s\S]*?)';(?:\s*StreamUrl|\0|$)/.exec(s.replace(/\0+$/, '')) || /StreamTitle='([\s\S]*?)'/.exec(s);
    return m ? m[1].trim() : '';
  }

  // проксі: шаблон адреси з {url} (адреса потоку підставляється закодованою); порожній = без проксі
  function proxyValid(t) { t = str(t, 400); return t === '' || (/^https:\/\//i.test(t) && t.indexOf('{url}') >= 0); }
  function proxied(template, url) { return template && proxyValid(template) ? template.replace('{url}', encodeURIComponent(url)) : url; }
  // чи можна грати: на https-сторінці http-потік браузер блокує, якщо немає проксі
  function playable(s, pageHttps, proxy) { return !(pageHttps && !s.https && !(proxy && proxyValid(proxy))); }

  // файл обраного
  function favFile(list) { return JSON.stringify({ kind: FAV_KIND, v: FAV_V, saved: new Date().toISOString(), stations: list.map(slim) }, null, 1); }
  function slim(s) { return { id: s.id, n: s.n, u: s.u, lat: s.lat, lng: s.lng, c: s.c, cc: s.cc, t: s.t, l: s.l, b: s.b, k: s.k, h: s.h, f: s.f, v: s.v, hls: s.hls ? 1 : 0 }; }
  // розбір файлу обраного: повертає масив записів або кидає помилку з поясненням
  function parseFav(text) {
    var d; try { d = JSON.parse(text); } catch (e) { throw new Error('Це не JSON'); }
    var arr = Array.isArray(d) ? d : (d && d.kind === FAV_KIND ? d.stations : null);
    if (!Array.isArray(arr)) throw new Error('Це не файл обраного Радіокарти');
    var out = [];
    arr.forEach(function (r) { var s = r && r.n && r.u && isFinite(r.lat) && isFinite(r.lng) && r.id ? slim(r) : null; if (s) out.push(s); });
    return out;
  }
  function mergeFav(cur, add) {
    var seen = {}, out = [];
    cur.concat(add).forEach(function (s) { if (!seen[s.id]) { seen[s.id] = 1; out.push(s); } });
    return out;
  }
  function fmtAge(ms) {
    var m = Math.round(ms / 60000);
    if (m < 1) return 'щойно'; if (m < 60) return m + ' хв тому';
    var h = Math.round(m / 60); if (h < 48) return h + ' год тому';
    return Math.round(h / 24) + ' дн тому';
  }

  root.RadioCore = { mercator: mercator, isHttps: isHttps, isHttp: isHttp, normalize: normalize, prepare: prepare, prepareAll: prepareAll, filter: filter, countBy: countBy, byVotes: byVotes,
    cluster: cluster, yToLat: yToLat, xToLng: xToLng, icyExtract: icyExtract, icyTitle: icyTitle, proxyValid: proxyValid, proxied: proxied, playable: playable,
    favFile: favFile, parseFav: parseFav, mergeFav: mergeFav, slim: slim, fmtAge: fmtAge, FAV_KIND: FAV_KIND, FAV_V: FAV_V };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.RadioCore;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
