// Що тут: інтерфейс «Карти світу»: карта Leaflet, точки й фігури, картка результату, пошук, файли.
(function () {
  const C = MeasureCore, $ = id => document.getElementById(id);
  const LS = 'mm_state';
  window.MM = { };
  const S = { shapes: [], cur: -1, mode: 'none', layer: 'sat', uLen: 'auto', uArea: 'auto', segLabels: true, view: [48.5, 31.2, 5] };
  try { Object.assign(S, JSON.parse(localStorage.getItem(LS) || '{}')); } catch (e) { /* не критично */ }
  if (S.modeV !== 2) { S.mode = 'none'; S.modeV = 2; } // типово «нічого не вибрано»: клік по карті не ставить точок
  const BODIES = ExportCore.BODIES, isEq = b => BODIES[b].crs === 'eq', crsOf = b => isEq(b) ? L.CRS.EPSG4326 : L.CRS.EPSG3857;
  if (!BODIES[S.body]) S.body = 'earth';
  ['stash', 'views', 'lays'].forEach(k => { if (!S[k] || typeof S[k] !== 'object') S[k] = {}; }); // фігури, вигляд і тип карти для інших світів
  C.setRadius(BODIES[S.body].R);
  if (!Array.isArray(S.shapes)) S.shapes = [];
  if (S.cur >= S.shapes.length) S.cur = S.shapes.length - 1;
  const save = () => { try { localStorage.setItem(LS, JSON.stringify(S)); } catch (e) { /* не критично */ } };
  const toast = t => { const el = $('toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => el.hidden = true, 2600); };

  const map = L.map('map', { worldCopyJump: true, zoomControl: false, crs: crsOf(S.body), minZoom: isEq(S.body) ? 1 : 2, maxZoom: 19, attributionControl: true, doubleClickZoom: false })
    .setView([S.view[0], S.view[1]], S.view[2]);
  // основні карти беремо з ExportCore.SOURCES (ті самі адреси використовує знімок ділянки)
  const SRC = ExportCore.SOURCES, tiles = {};
  const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
  Object.keys(SRC).filter(k => !SRC[k].overlay && !SRC[k].exportOnly).forEach(k => { tiles[k] = L.tileLayer(SRC[k].url, { errorTileUrl: SRC[k].crs === 'eq' ? BLANK : '', maxZoom: 19, maxNativeZoom: SRC[k].native, subdomains: SRC[k].subdomains || 'abc', attribution: SRC[k].credit }); });
  // меню «Карта»: зверху джерело (сайт), знизу типи карти, які є в обраного джерела
  function buildMapMenu() {
    const cur = SRC[S.layer], pv = $('provSeg'), ly = $('layerSeg'), bs = $('bodySeg'); pv.textContent = ''; ly.textContent = ''; bs.textContent = '';
    Object.keys(BODIES).forEach(bk => {
      const b = document.createElement('button'), B = BODIES[bk]; b.textContent = B.name; b.classList.toggle('on', bk === S.body); b.dataset.body = bk;
      b.title = `Перейти на небесне тіло: ${B.name}. Відстані й площі рахуються для його радіуса (${Math.round(B.R / 1000)} км)`; b.onclick = () => setBody(bk); bs.appendChild(b);
    });
    $('bodyHint').textContent = S.body === 'earth' ? 'Земля: усі джерела, кордони й назви, пошук, «Де я». На інших світах знімки NASA без ключа; адрес, кордонів, пошуку, висоти й часу там немає.' : `${BODIES[S.body].name}: знімки й висоти NASA Solar System Treks. Відстані й площі рахуються для радіуса ${Math.round(BODIES[S.body].R / 1000)} км. Адрес, пошуку, кордонів, часу й сонця тут немає.`;
    ExportCore.providersList(S.body).forEach(p => {
      const b = document.createElement('button'); b.textContent = ExportCore.PROVIDERS[p].name; b.title = ExportCore.PROVIDERS[p].desc; b.classList.toggle('on', p === cur.provider);
      b.onclick = () => setLayer(ExportCore.layerFor(p, ExportCore.nearestKind(p, cur.kind))); pv.appendChild(b);
    });
    const si = $('srcInfo'), l1 = document.createElement('div'), l2 = document.createElement('div'); si.textContent = ''; l1.textContent = 'Підпис: ' + cur.credit; l2.textContent = 'Ліцензія: ' + (cur.license || 'див. сайт джерела'); l2.className = 'sub'; si.append(l1, l2);
    ExportCore.kindsOf(cur.provider).forEach(kd => {
      const k = ExportCore.layerFor(cur.provider, kd), b = document.createElement('button'); b.dataset.layer = k; b.textContent = ExportCore.KINDS[kd]; b.classList.toggle('on', k === S.layer);
      b.title = SRC[k].desc + (SRC[k].native < 19 ? `. Найбільший масштаб ${SRC[k].native}` : '') + (SRC[k].polite ? '. Волонтерський сервер: знімок великих ділянок качається обережно' : ''); b.onclick = () => setLayer(k); ly.appendChild(b);
    });
  }
  L.control.zoom({ position: 'bottomright', zoomInTitle: 'Наблизити', zoomOutTitle: 'Віддалити' }).addTo(map);
  const SRC_BASE = {}; Object.keys(tiles).forEach(k => { SRC_BASE[k] = SRC[k]; });
  map.on('zoomend', () => { if (map.getZoom() > map.getMaxZoom()) map.setZoom(map.getMaxZoom()); }); // якщо зум дійшов після зміни джерела
  const grp = L.layerGroup().addTo(map);
  const hooks = (b, before) => (window.MM.bodyHooks || []).forEach(f => f(b, before));
  const bodyKeys = b => Object.keys(tiles).filter(k => ExportCore.bodyOf(k) === b);
  // зміна світу: фігури, вигляд і тип карти кожного світу запам'ятовуються окремо; проєкція Leaflet міняється на льоту (Земля Меркатор, інші тіла рівнопрозірна)
  function setBody(b, view) {
    if (!BODIES[b]) return;
    if (b !== S.body) {
      const old = S.body, c = map.getCenter(); S.views[old] = [c.lat, c.lng, map.getZoom()]; S.lays[old] = S.layer; S.stash[old] = { shapes: S.shapes, cur: S.cur };
      Object.values(tiles).forEach(t => map.hasLayer(t) && map.removeLayer(t));
      hooks(b, true);
      const st = S.stash[b] || { shapes: [], cur: -1 }; delete S.stash[b]; S.shapes = st.shapes; S.cur = st.cur; S.body = b; C.setRadius(BODIES[b].R);
      document.body.dataset.body = b;
      const key = S.lays[b] && tiles[S.lays[b]] && ExportCore.bodyOf(S.lays[b]) === b ? S.lays[b] : bodyKeys(b)[0], nat = SRC[key].native || 19, v = view || S.views[b] || BODIES[b].view;
      map.options.crs = crsOf(b); map.options.minZoom = isEq(b) ? 1 : 2; map.options.maxZoom = nat;
      map.setView([v[0], v[1]], Math.max(map.options.minZoom, Math.min(nat, v[2])), { reset: true });
      S.layer = key; setLayer(key); render(); hooks(b, false);
    } else if (view) map.setView([view[0], view[1]], Math.min(map.getMaxZoom(), view[2]));
    setLayer(S.layer); render(); save();
  }
  function setLayer(n) {
    Object.values(tiles).forEach(t => map.hasLayer(t) && map.removeLayer(t));
    S.layer = tiles[n] && ExportCore.bodyOf(n) === S.body ? n : bodyKeys(S.body)[0]; tiles[S.layer].addTo(map).bringToBack();
    map.setMaxZoom(SRC[S.layer].native || 19); // далі, ніж віддає джерело, не наблизити (інакше порожні плитки); якщо зум більший, він знижується сам
    buildMapMenu();
    save();
  }

  const active = () => S.shapes[S.cur];
  function ensureShape() {
    const a = active();
    if (!a || a.type !== S.mode) { S.shapes.push({ type: S.mode, pts: [] }); S.cur = S.shapes.length - 1; }
    return active();
  }
  const ptsOf = s => s.pts.map(p => L.latLng(p.lat, p.lng));
  function info() {
    const a = active(), el = $('info');
    if (!a || !a.pts.length) {
      el.innerHTML = S.mode === 'circle' ? '<span class="sub">Клікни на карті: там буде центр кола.</span>' : S.mode === 'line' || S.mode === 'polygon' ? '<span class="sub">Клікни на карті, щоб поставити першу точку.</span>' : '';
      return;
    }
    el.innerHTML = ResultsView.html(a, S, C) + (S.shapes.length > 1 ? `<div class="sub">Усього фігур: ${S.shapes.length}</div>` : '');
  }
  // коло: shape.circle = {lat, lng, r (м)}, а pts — його полігон (відновлюється при зміні центру чи радіуса)
  const rebuildCircle = s => { s.pts = C.circlePts(s.circle, s.circle.r, 120).map(p => ({ lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6) })); };
  function niceRadius() { const b = map.getBounds(), c = map.getCenter(), w = C.dist({ lat: c.lat, lng: b.getWest() }, { lat: c.lat, lng: b.getEast() }) / 5, p = Math.pow(10, Math.floor(Math.log10(w))); return [1, 2, 5, 10].map(k => k * p).reduce((x, y) => Math.abs(y - w) < Math.abs(x - w) ? y : x); }
  function radInput() { const a = active(), on = S.mode === 'circle'; $('circBox').hidden = !on; if (!on) return; const r = a && a.circle ? a.circle.r : (S.circR || 0); if (!r) { $('cRadV').value = ''; return; } const km = r >= 1000 && $('cRadU').dataset.auto !== 'm'; $('cRadU').value = km ? 'km' : 'm'; $('cRadV').value = +(km ? r / 1000 : r).toFixed(3); }

  // ручки кола: центр (перенести) і точка на краю (змінити радіус)
  function circleHandles(s, shape) {
    const icon = cls => L.divIcon({ className: '', html: `<div class="pt ${cls}"></div>`, iconSize: [14, 14], iconAnchor: [7, 7] });
    const c = s.circle, edge = C.dest(c, Math.PI / 2, c.r);
    const mc = L.marker([c.lat, c.lng], { draggable: true, icon: icon('cur') }).addTo(grp), me = L.marker([edge.lat, edge.lng], { draggable: true, icon: icon('handle') }).addTo(grp);
    mc.bindTooltip('Тягни, щоб перенести коло'); me.bindTooltip('Тягни, щоб змінити радіус');
    mc.on('drag', () => { const q = mc.getLatLng().wrap(); c.lat = q.lat; c.lng = q.lng; rebuildCircle(s); shape.setLatLngs(ptsOf(s)); info(); });
    mc.on('dragend', () => { save(); render(); });
    me.on('drag', () => { c.r = Math.max(1, C.dist(c, me.getLatLng().wrap())); rebuildCircle(s); shape.setLatLngs(ptsOf(s)); S.circR = c.r; info(); radInput(); });
    me.on('dragend', () => { save(); render(); });
  }

  function render() {
    grp.clearLayers();
    S.shapes.forEach((s, si) => {
      const col = si === S.cur ? '#70c1b3' : '#9aa7b3';
      const ll = ptsOf(s);
      let shape = null;
      if (s.type === 'polygon' && ll.length > 2) shape = L.polygon(ll, { color: col, weight: 3, fillColor: col, fillOpacity: .22 });
      else if (ll.length > 1) shape = L.polyline(ll, { color: col, weight: 3 });
      if (shape) { shape.addTo(grp); shape.on('click', e => { L.DomEvent.stopPropagation(e); S.cur = si; render(); }); }
      if (S.segLabels && !s.circle) {
        const n = s.type === 'polygon' && s.pts.length > 2 ? s.pts.length : s.pts.length - 1;
        for (let i = 0; i < n; i++) {
          const a = s.pts[i], b = s.pts[(i + 1) % s.pts.length];
          L.marker([(a.lat + b.lat) / 2, (a.lng + b.lng) / 2], { interactive: false, icon: L.divIcon({ className: '', html: `<span class="seglab">${C.fmtLen(C.dist(a, b), S.uLen)}</span>`, iconSize: [0, 0] }) }).addTo(grp);
        }
      }
      if (s.circle) {
        if (si === S.cur) circleHandles(s, shape);
        return;
      }
      s.pts.forEach((p, i) => {
        const m = L.marker([p.lat, p.lng], { draggable: true, icon: L.divIcon({ className: '', html: `<div class="pt${si === S.cur && i === s.pts.length - 1 ? ' cur' : ''}"></div>`, iconSize: [14, 14], iconAnchor: [7, 7] }) }).addTo(grp);
        m.on('drag', () => { const q = m.getLatLng(); p.lat = q.lat; p.lng = q.lng; if (shape) shape.setLatLngs(ptsOf(s)); info(); });
        m.on('dragend', () => { save(); render(); });
        m.on('click', e => { L.DomEvent.stopPropagation(e); S.cur = si; render(); });
      });
    });
    info(); radInput(); save();
  }

  map.on('click', e => { if (window.MM.clickOverride && window.MM.clickOverride(e)) return; if (window.MM.onClick && window.MM.onClick(e)) return; if (S.mode === 'circle') { const w = e.latlng.wrap(), a = active(); if (a && a.circle) { a.circle.lat = w.lat; a.circle.lng = w.lng; rebuildCircle(a); } else { const s = { type: 'polygon', circle: { lat: w.lat, lng: w.lng, r: S.circR || niceRadius() }, pts: [] }; S.circR = s.circle.r; rebuildCircle(s); S.shapes.push(s); S.cur = S.shapes.length - 1; } render(); return; }
    if (S.mode !== 'line' && S.mode !== 'polygon') return; const s = ensureShape(); const w = e.latlng.wrap(); s.pts.push({ lat: +w.lat.toFixed(7), lng: +w.lng.toFixed(7) }); render(); });
  map.on('moveend', () => { const c = map.getCenter(); S.view = [+c.lat.toFixed(5), +c.lng.toFixed(5), map.getZoom()]; save(); });

  function undo() {
    const a = active(); if (!a) return;
    if (a.circle) { S.shapes.splice(S.cur, 1); S.cur = S.shapes.length - 1; render(); return; }
    a.pts.pop();
    if (!a.pts.length) { S.shapes.splice(S.cur, 1); S.cur = S.shapes.length - 1; }
    render();
  }
  // радіус кола числом
  const applyRad = () => {
    const v = parseFloat($('cRadV').value); if (!(v > 0)) return;
    const r = v * ($('cRadU').value === 'km' ? 1000 : 1); S.circR = r; $('cRadU').dataset.auto = $('cRadU').value === 'm' ? 'm' : '';
    const a = active(); if (a && a.circle) { a.circle.r = r; rebuildCircle(a); render(); }
  };
  $('cRadV').oninput = applyRad; $('cRadU').onchange = () => { const a = active(), r = a && a.circle ? a.circle.r : S.circR; if (r) { const km = $('cRadU').value === 'km'; $('cRadV').value = +(km ? r / 1000 : r).toFixed(3); } };
  // копіювання величин із картки результатів
  $('info').addEventListener('click', async e => {
    const b = e.target.closest('.cp, .cpall'); if (!b) return;
    const text = b.classList.contains('cpall') ? [...$('info').querySelectorAll('.cp')].map(x => x.dataset.copy).join('\n') : b.dataset.copy;
    try { await navigator.clipboard.writeText(text); toast('Скопійовано'); } catch (er) { toast('Браузер не дозволив копіювання'); }
  });
  $('btnUndo').onclick = undo;
  $('btnNew').onclick = () => { const a = active(); if (a && a.pts.length) { S.cur = -1; render(); toast('Нова фігура: клікни першу точку'); } };
  $('btnClear').onclick = () => { if (!S.shapes.length || confirm('Видалити всі виміри?')) { S.shapes = []; S.cur = -1; render(); } };
  document.addEventListener('keydown', e => {
    if (/INPUT|SELECT|TEXTAREA/.test((e.target.tagName || ''))) return;
    if ((e.ctrlKey || e.metaKey) && zbKey(e) === 'z') { e.preventDefault(); undo(); }
  });

  // режими, одиниці, шари
  function setMode(m) {
    S.mode = m; $('circBox').hidden = m !== 'circle'; $('map').classList.toggle('mm-pick', m !== 'none'); const a = active(); if (a && a.type !== m) S.cur = -1;
    document.querySelectorAll('#modeSeg button').forEach(b => b.classList.toggle('on', b.dataset.mode === m)); render();
  }
  document.querySelectorAll('#modeSeg button').forEach(b => b.onclick = () => setMode(b.dataset.mode));
  $('uLen').value = S.uLen; $('uArea').value = S.uArea; $('segLabels').checked = !!S.segLabels;
  $('uLen').onchange = e => { S.uLen = e.target.value; render(); };
  $('uArea').onchange = e => { S.uArea = e.target.value; render(); };
  $('segLabels').onchange = e => { S.segLabels = e.target.checked; render(); };

  function startLine(pt) { setMode('line'); S.shapes.push({ type: 'line', pts: [{ lat: +pt.lat.toFixed(7), lng: +pt.lng.toFixed(7) }] }); S.cur = S.shapes.length - 1; render(); toast('Лінія почата з цієї точки: клікай далі'); }
  Object.assign(window.MM, { map, S, render, save, toast, setMode, setLayer, setBody, BODIES, startLine, baseLayers: SRC_BASE });
  document.body.dataset.body = S.body; setLayer(S.layer); setMode(S.mode);
})();
