// Що тут: інтерфейс «Карти світу»: карта Leaflet, точки й фігури, картка результату, пошук, файли.
(function () {
  const C = MeasureCore, $ = id => document.getElementById(id);
  const LS = 'mm_state';
  window.MM = { };
  const S = { shapes: [], cur: -1, mode: 'none', layer: 'sat', uLen: 'auto', uArea: 'auto', segLabels: true, view: [48.5, 31.2, 5] };
  try { Object.assign(S, JSON.parse(localStorage.getItem(LS) || '{}')); } catch (e) { /* не критично */ }
  if (S.modeV !== 2) { S.mode = 'none'; S.modeV = 2; } // типово «нічого не вибрано»: клік по карті не ставить точок
  if (!Array.isArray(S.shapes)) S.shapes = [];
  if (S.cur >= S.shapes.length) S.cur = S.shapes.length - 1;
  const save = () => { try { localStorage.setItem(LS, JSON.stringify(S)); } catch (e) { /* не критично */ } };
  const toast = t => { const el = $('toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => el.hidden = true, 2600); };

  const map = L.map('map', { worldCopyJump: true, zoomControl: false, minZoom: 2, maxZoom: 19, attributionControl: true, doubleClickZoom: false })
    .setView([S.view[0], S.view[1]], S.view[2]);
  // основні карти беремо з ExportCore.SOURCES (ті самі адреси використовує знімок ділянки)
  const SRC = ExportCore.SOURCES, tiles = {};
  Object.keys(SRC).filter(k => !SRC[k].overlay && !SRC[k].exportOnly).forEach(k => { tiles[k] = L.tileLayer(SRC[k].url, { maxZoom: 19, maxNativeZoom: SRC[k].native, subdomains: SRC[k].subdomains || 'abc', attribution: SRC[k].credit }); });
  // меню «Карта»: зверху джерело (сайт), знизу типи карти, які є в обраного джерела
  function buildMapMenu() {
    const cur = SRC[S.layer], pv = $('provSeg'), ly = $('layerSeg'); pv.textContent = ''; ly.textContent = '';
    ExportCore.providersList().forEach(p => {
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
  function setLayer(n) {
    Object.values(tiles).forEach(t => map.hasLayer(t) && map.removeLayer(t));
    S.layer = tiles[n] ? n : 'sat'; tiles[S.layer].addTo(map).bringToBack();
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
    if (!a || !a.pts.length) { el.innerHTML = S.mode !== 'line' && S.mode !== 'polygon' ? '' : '<span class="sub">Клікни на карті, щоб поставити першу точку.</span>'; return; }
    const len = C.pathLength(a.pts, false);
    let h = '';
    if (a.type === 'polygon' && a.pts.length > 2) {
      h = `<div class="big">${C.fmtArea(C.polyArea(a.pts), S.uArea)}</div><div>Периметр: <b>${C.fmtLen(C.pathLength(a.pts, true), S.uLen)}</b></div><div class="sub">Точок: ${a.pts.length}</div>`;
    } else if (a.type === 'polygon') {
      h = `<div class="sub">Фігура: став ще ${3 - a.pts.length} точк(и) для площі.</div>` + (a.pts.length > 1 ? `<div>Відстань: <b>${C.fmtLen(len, S.uLen)}</b></div>` : '');
    } else {
      const last = a.pts.length > 1 ? C.dist(a.pts[a.pts.length - 2], a.pts[a.pts.length - 1]) : 0;
      h = a.pts.length > 1 ? `<div class="big">${C.fmtLen(len, S.uLen)}</div><div class="sub">Останній відрізок: ${C.fmtLen(last, S.uLen)} · точок: ${a.pts.length}</div>` : '<div class="sub">Став другу точку.</div>';
    }
    if (S.shapes.length > 1) h += `<div class="sub">Усього фігур: ${S.shapes.length}</div>`;
    el.innerHTML = h; routeList(a);
  }
  // список точок по порядку: відрізок від попередньої й накопичена відстань
  function routeList(a) {
    const box = $('route'), body = $('routeBody');
    if (!a || a.pts.length < 2) { box.hidden = true; return; }
    const closing = a.type === 'polygon' && a.pts.length > 2;
    const n = a.pts.length + (closing ? 1 : 0);
    let acc = 0, rows = '<table><tr><th>№</th><th>Відрізок</th><th>Разом</th></tr>';
    for (let i = 1; i < n; i++) {
      const d = C.dist(a.pts[i - 1], a.pts[i % a.pts.length]); acc += d;
      rows += `<tr><td>${i}→${i === a.pts.length ? 1 : i + 1}</td><td>${C.fmtLen(d, S.uLen)}</td><td>${C.fmtLen(acc, S.uLen)}</td></tr>`;
    }
    body.innerHTML = rows + `<tr class="tot"><td>Σ</td><td colspan="2">${C.fmtLen(acc, S.uLen)}</td></tr></table>`; box.hidden = false;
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
      if (S.segLabels) {
        const n = s.type === 'polygon' && s.pts.length > 2 ? s.pts.length : s.pts.length - 1;
        for (let i = 0; i < n; i++) {
          const a = s.pts[i], b = s.pts[(i + 1) % s.pts.length];
          L.marker([(a.lat + b.lat) / 2, (a.lng + b.lng) / 2], { interactive: false, icon: L.divIcon({ className: '', html: `<span class="seglab">${C.fmtLen(C.dist(a, b), S.uLen)}</span>`, iconSize: [0, 0] }) }).addTo(grp);
        }
      }
      s.pts.forEach((p, i) => {
        const m = L.marker([p.lat, p.lng], { draggable: true, icon: L.divIcon({ className: '', html: `<div class="pt${si === S.cur && i === s.pts.length - 1 ? ' cur' : ''}"></div>`, iconSize: [14, 14], iconAnchor: [7, 7] }) }).addTo(grp);
        m.on('drag', () => { const q = m.getLatLng(); p.lat = q.lat; p.lng = q.lng; if (shape) shape.setLatLngs(ptsOf(s)); info(); });
        m.on('dragend', () => { save(); render(); });
        m.on('click', e => { L.DomEvent.stopPropagation(e); S.cur = si; render(); });
      });
    });
    info(); save();
  }

  map.on('click', e => { if (window.MM.clickOverride && window.MM.clickOverride(e)) return; if (window.MM.onClick && window.MM.onClick(e)) return; if (S.mode !== 'line' && S.mode !== 'polygon') return; const s = ensureShape(); const w = e.latlng.wrap(); s.pts.push({ lat: +w.lat.toFixed(7), lng: +w.lng.toFixed(7) }); render(); });
  map.on('moveend', () => { const c = map.getCenter(); S.view = [+c.lat.toFixed(5), +c.lng.toFixed(5), map.getZoom()]; save(); });

  function undo() {
    const a = active(); if (!a) return;
    a.pts.pop();
    if (!a.pts.length) { S.shapes.splice(S.cur, 1); S.cur = S.shapes.length - 1; }
    render();
  }
  $('btnUndo').onclick = undo;
  $('btnNew').onclick = () => { const a = active(); if (a && a.pts.length) { S.cur = -1; render(); toast('Нова фігура: клікни першу точку'); } };
  $('btnClear').onclick = () => { if (!S.shapes.length || confirm('Видалити всі виміри?')) { S.shapes = []; S.cur = -1; render(); } };
  document.addEventListener('keydown', e => {
    if (/INPUT|SELECT|TEXTAREA/.test((e.target.tagName || ''))) return;
    if ((e.ctrlKey || e.metaKey) && zbKey(e) === 'z') { e.preventDefault(); undo(); }
  });

  // режими, одиниці, шари
  function setMode(m) {
    S.mode = m; $('map').classList.toggle('mm-pick', m !== 'none'); const a = active(); if (a && a.type !== m) S.cur = -1;
    document.querySelectorAll('#modeSeg button').forEach(b => b.classList.toggle('on', b.dataset.mode === m)); render();
  }
  document.querySelectorAll('#modeSeg button').forEach(b => b.onclick = () => setMode(b.dataset.mode));
  $('uLen').value = S.uLen; $('uArea').value = S.uArea; $('segLabels').checked = !!S.segLabels;
  $('uLen').onchange = e => { S.uLen = e.target.value; render(); };
  $('uArea').onchange = e => { S.uArea = e.target.value; render(); };
  $('segLabels').onchange = e => { S.segLabels = e.target.checked; render(); };

  Object.assign(window.MM, { map, S, render, save, toast, setMode, setLayer, baseLayers: SRC_BASE });
  setLayer(S.layer); setMode(S.mode);
})();
