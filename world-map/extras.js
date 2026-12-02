// Що тут: меню «Корисне» для «Карти світу»: перенесення копії фігури (порівняння розміру), закладки, координати центру.
(function () {
  const C = MeasureCore, $ = id => document.getElementById(id), { map, S, render, save, toast } = window.MM;
  const BM = 'mm_bookmarks';
  const ll = p => [p.lat, p.lng];

  // копія фігури, яку тягнуть по карті
  let ghost = null, gLayer = L.layerGroup().addTo(map);
  const ghostBtns = on => { $('btnGhostKeep').hidden = $('btnGhostDrop').hidden = !on; $('btnGhost').hidden = on; };
  function drawGhost() {
    gLayer.clearLayers();
    L.polygon(ghost.pts.map(ll), { color: '#e0a458', weight: 3, dashArray: '6 4', fillColor: '#e0a458', fillOpacity: .25 }).addTo(gLayer);
    const m = L.marker(ll(ghost.c), { draggable: true, icon: L.divIcon({ className: '', html: '<div class="pt cur"></div>', iconSize: [14, 14], iconAnchor: [7, 7] }) }).addTo(gLayer);
    m.bindTooltip('Тягни мене: копія фігури в справжньому розмірі', { permanent: false });
    m.on('drag', ev => { const q = ev.target.getLatLng().wrap(); ghost.c = { lat: q.lat, lng: q.lng }; ghost.pts = C.moveShape(ghost.orig, ghost.c); gLayer.eachLayer(l => l instanceof L.Polygon && l.setLatLngs(ghost.pts.map(ll))); });
  }
  $('btnGhost').onclick = () => {
    const src = [...S.shapes].reverse().find(s => s.type === 'polygon' && s.pts.length > 2);
    if (!src) return toast('Спершу намалюй фігуру (режим «Фігура», від трьох точок)');
    const c = map.getCenter();
    ghost = { orig: src.pts, c: { lat: c.lat, lng: c.lng } }; ghost.pts = C.moveShape(ghost.orig, ghost.c);
    drawGhost(); ghostBtns(true); toast('Тягни помаранчеву точку, щоб перенести копію');
  };
  $('btnGhostKeep').onclick = () => { S.shapes.push({ type: 'polygon', pts: ghost.pts.map(p => ({ lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6) })) }); S.cur = S.shapes.length - 1; $('btnGhostDrop').onclick(); render(); };
  $('btnGhostDrop').onclick = () => { ghost = null; gLayer.clearLayers(); ghostBtns(false); };

  // координати центру
  const center = () => { const c = map.getCenter().wrap(); return { lat: c.lat, lng: c.lng }; };
  $('btnCoord').onclick = async () => { try { await navigator.clipboard.writeText(C.fmtCoord(center())); toast('Скопійовано: ' + C.fmtCoord(center())); } catch (e) { toast('Браузер не дозволив копіювання'); } };

  // закладки
  let bms = []; try { bms = JSON.parse(localStorage.getItem(BM) || '[]'); } catch (e) { /* не критично */ }
  const saveBm = () => { try { localStorage.setItem(BM, JSON.stringify(bms)); } catch (e) { /* не критично */ } };
  function listBm() {
    const box = $('bmList'); box.textContent = '';
    bms.forEach((b, i) => {
      const row = document.createElement('div'); row.className = 'srch';
      const go = document.createElement('button'); go.textContent = b.name; go.title = 'Перейти до закладки'; go.style.flex = '1'; go.style.textAlign = 'left';
      go.onclick = () => { if (b.body && b.body !== S.body) MM.setBody(b.body, [b.lat, b.lng, b.z]); else map.setView([b.lat, b.lng], b.z); };
      if (b.body && b.body !== 'earth') go.textContent = b.name + ' (' + MM.BODIES[b.body].name + ')';
      const del = document.createElement('button'); del.textContent = '×'; del.title = 'Видалити закладку'; del.onclick = () => { bms.splice(i, 1); saveBm(); listBm(); };
      row.append(go, del); box.appendChild(row);
    });
  }
  $('btnBm').onclick = () => {
    const c = center(), name = $('bmName').value.trim() || C.fmtCoord(c);
    bms.push({ name, lat: +c.lat.toFixed(5), lng: +c.lng.toFixed(5), z: map.getZoom(), body: S.body }); $('bmName').value = ''; saveBm(); listBm();
  };
  listBm();
  window.MM.addBookmark = (name, lat, lng, z) => { bms.push({ name, lat: +lat.toFixed(5), lng: +lng.toFixed(5), z, body: S.body }); saveBm(); listBm(); };
})();
