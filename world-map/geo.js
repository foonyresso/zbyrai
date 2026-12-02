// Що тут: орієнтування на карті: шари назв і кордонів, пошук з підказками (Nominatim), «Де я», «Що тут», сховати інтерфейс.
(function () {
  const C = MeasureCore, $ = id => document.getElementById(id), { map, S, save, toast } = window.MM;
  const NOM = 'https://nominatim.openstreetmap.org/';

  // сховати інтерфейс
  function setClean(on) { document.body.classList.toggle('clean', on); $('btnUiShow').hidden = !on; try { localStorage.setItem('mm_clean', on ? '1' : ''); } catch (e) { /* не критично */ } setTimeout(() => map.invalidateSize(), 50); }
  $('btnUi').onclick = () => setClean(true); $('btnUiShow').onclick = () => setClean(false);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && document.body.classList.contains('clean')) setClean(false); });
  try { if (localStorage.getItem('mm_clean')) setClean(true); } catch (e) { /* не критично */ }

  // «що це за місце»: зворотний геокодинг
  async function reverse(latlng, zoom) {
    const r = await fetch(`${NOM}reverse?format=jsonv2&zoom=${zoom || 14}&accept-language=uk&lat=${latlng.lat}&lon=${latlng.lng}`);
    if (!r.ok) throw new Error(r.status);
    return r.json();
  }
  // картка точки («Що тут», «Де я», протилежна точка): назва, координати, висота, час, сонце й дії
  const probeLayer = L.layerGroup().addTo(map);
  const OPEN = 'https://api.open-meteo.com/v1/forecast?daily=sunrise,sunset&forecast_days=1&timezone=auto&';
  async function meta(ll) { // висота, пояс, схід і захід сонця однією безкоштовною відповіддю Open-Meteo
    const r = await fetch(`${OPEN}latitude=${ll.lat.toFixed(4)}&longitude=${ll.lng.toFixed(4)}`); if (!r.ok) throw new Error(r.status);
    return r.json();
  }
  const pin = t => L.divIcon({ className: '', html: `<div class="pin">${t}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] });
  function popup(latlng, title, extra, opt) {
    opt = opt || {};
    const p = L.popup({ maxWidth: 300 }).setLatLng(latlng), box = document.createElement('div'); box.className = 'pp';
    const w = latlng.wrap(), pt = { lat: w.lat, lng: w.lng };
    const mk = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt) e.textContent = txt; return e; };
    const b = mk('b', '', title), x = mk('div', '', extra || ''), c = mk('div', 'c', C.fmtCoord(pt)), info = mk('div', 'meta');
    const acts = mk('div', 'acts');
    const act = (txt, hint, fn) => { const e = mk('button', '', txt); e.type = 'button'; e.title = hint; e.onclick = fn; acts.appendChild(e); return e; };
    const copy = async (t, ok) => { try { await navigator.clipboard.writeText(t); toast(ok); } catch (er) { toast('Браузер не дозволив копіювання'); } };
    if (opt.back) act('↩ До першої точки', 'Повернутись до точки, від якої ми прилетіли на протилежний бік Землі', () => { map.setView(opt.back, Math.max(map.getZoom(), 8)); });
    else act('🌍 Протилежна точка', 'Антипод: точка на іншому боці світу. Перелетимо туди й поставимо другу точку; з неї можна повернутись', () => antipodeOf(pt));
    const body = S.body, BD = MM.BODIES, earth = body === 'earth';
    const other = act('🪐 Це місце на іншому світі', 'Показати ті самі широту й довготу на Місяці, Марсі, Землі чи іншому небесному тілі; з них можна повернутись', () => { sub.hidden = !sub.hidden; });
    const sub = mk('div', 'acts sub'); sub.hidden = true;
    Object.keys(BD).filter(k => k !== body).forEach(k => { const e = mk('button', '', BD[k].name); e.type = 'button'; e.title = `Перейти на: ${BD[k].name}. Точка з тими самими координатами ${C.fmtCoord(pt)}`; e.onclick = () => MM.showOn(k, pt, { body, pt }); sub.appendChild(e); });
    if (opt.from) act('↩ Назад: ' + BD[opt.from.body].name, 'Повернутись у світ і точку, звідки ти прилетів', () => MM.showOn(opt.from.body, opt.from.pt));
    act('📏 Виміряти звідси', 'Увімкнути «Лінію» й почати нову лінію з цієї точки', () => { map.closePopup(); MM.startLine(pt); });
    act('⧉ Координати', 'Скопіювати широту й довготу', () => copy(C.fmtCoord(pt), 'Координати скопійовано'));
    if (earth) act('🔗 Посилання', 'Скопіювати посилання на це місце в OpenStreetMap', () => copy(C.mapLink(pt, map.getZoom()), 'Посилання скопійовано'));
    act('★ В закладки', 'Додати це місце в закладки (меню «Корисне»)', () => { MM.addBookmark(b.textContent === 'Шукаю назву…' ? C.fmtCoord(pt) : b.textContent, pt.lat, pt.lng, Math.max(map.getZoom(), 8)); toast('Додано в закладки'); });
    box.append(b, x, c, info, acts, sub); p.setContent(box).openOn(map);
    if (!earth) { info.appendChild(mk('div', 'c', 'Адрес, висоти за рельєфом, часу й сонця на цьому світі немає; для відстаней і площ береться радіус ' + Math.round(BD[body].R / 1000) + ' км')); return { setTitle: t => { b.textContent = t; }, setExtra: t => { x.textContent = t; } }; }
    meta(pt).then(d => {
      const off = d.utc_offset_seconds || 0, sun = (arr) => (arr && arr[0] ? String(arr[0]).slice(11, 16) : '—');
      [['Висота', d.elevation != null ? Math.round(d.elevation) + ' м над рівнем моря' : '—', 'Висота місця за моделлю рельєфу (≈90 м на піксель, наближено)'],
        ['Місцевий час', `${C.localClock(off, Date.now())} (${C.fmtUtc(off)}${d.timezone ? ', ' + d.timezone : ''})`, 'Час у цьому місці зараз і часовий пояс'],
        ['Схід / захід сонця', `${sun(d.daily && d.daily.sunrise)} / ${sun(d.daily && d.daily.sunset)}`, 'Сьогодні за місцевим часом; «—» якщо сонце не сходить чи не заходить']
      ].forEach(([k, v, h]) => { const r = mk('div', 'm'); r.title = h; r.append(mk('span', '', k + ': '), mk('b', '', v)); info.appendChild(r); });
    }).catch(() => { info.appendChild(mk('div', 'c', 'Висота, час і сонце недоступні (немає зв’язку з сервісом)')); });
    return { setTitle: t => { b.textContent = t; }, setExtra: t => { x.textContent = t; } };
  }
  function antipodeOf(pt) {
    const a = C.antipode(pt); probeLayer.clearLayers();
    L.marker([pt.lat, pt.lng], { icon: pin('1') }).addTo(probeLayer); L.marker([a.lat, a.lng], { icon: pin('2') }).addTo(probeLayer);
    map.setView([a.lat, a.lng], Math.min(map.getZoom(), 6));
    probe(L.latLng(a.lat, a.lng), { back: L.latLng(pt.lat, pt.lng), keep: true });
  }
  async function probe(latlng, opt) {
    opt = opt || {};
    if (!opt.keep) { probeLayer.clearLayers(); L.marker(latlng, { icon: pin('●') }).addTo(probeLayer); }
    const earth = S.body === 'earth', nm = MM.BODIES[S.body].name;
    const ui = popup(latlng, opt.back ? 'Протилежна точка: ' + nm : earth ? 'Шукаю назву…' : nm, opt.back && earth ? 'Тут шукаю назву…' : '', opt);
    if (!earth) return;
    try {
      const d = await reverse(latlng, 14), a = d.address || {};
      const name = d.name || a.city || a.town || a.village || a.state || d.display_name || 'Безіменне місце', where = [a.state, a.country].filter(Boolean).join(', ') || d.display_name || '';
      if (opt.back) ui.setExtra(name + (where ? ', ' + where : '')); else { ui.setTitle(name); ui.setExtra(where); }
    } catch (e) { const t = e.message === '404' || !navigator.onLine ? 'Назву не знайдено (відкрите море чи безлюдне місце)' : 'Назву не знайдено (немає зв\'язку із сервісом)'; if (opt.back) ui.setExtra(t); else ui.setTitle(t); }
  }
  // показати місце на іншому світі: перейти, поставити точку й відкрити картку
  window.MM.showOn = (bodyKey, pt, from) => {
    probeLayer.clearLayers(); MM.setBody(bodyKey, [pt.lat, pt.lng, bodyKey === 'earth' ? 5 : 3]);
    const ll = L.latLng(pt.lat, pt.lng); L.marker(ll, { icon: pin('●') }).addTo(probeLayer); probe(ll, { keep: true, from });
  };
  (MM.bodyHooks = MM.bodyHooks || []).push((b, before) => { if (before) { probeLayer.clearLayers(); map.closePopup(); } });
  window.MM.onClick = e => { if (S.mode !== 'probe') return false; probe(e.latlng); return true; };

  // «Де я»: повторне натискання прибирає точку й коло точності
  let me = null;
  const clearMe = () => { if (me) { map.removeLayer(me); me = null; } map.closePopup(); $('btnLoc').classList.remove('on'); };
  $('btnLoc').onclick = () => {
    if (me) { clearMe(); return toast('Точку «Де я» прибрано'); }
    if (!navigator.geolocation) return toast('Браузер не підтримує геолокацію');
    toast('Визначаю місце… дозволь доступ у браузері');
    navigator.geolocation.getCurrentPosition(pos => {
      const ll = L.latLng(pos.coords.latitude, pos.coords.longitude);
      if (me) map.removeLayer(me);
      me = L.layerGroup([L.circle(ll, { radius: pos.coords.accuracy, color: '#3b82f6', weight: 1, fillOpacity: .12, interactive: false }),
        L.marker(ll, { icon: L.divIcon({ className: '', html: '<div class="me"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }) }).on('click', () => whereAmI(ll, pos.coords.accuracy))]).addTo(map);
      $('btnLoc').classList.add('on');
      map.setView(ll, Math.max(map.getZoom(), 15)); whereAmI(ll, pos.coords.accuracy);
    }, err => toast(err.code === 1 ? 'Доступ до місця заборонено в браузері' : 'Не вдалося визначити місце'), { enableHighAccuracy: true, timeout: 15000 });
  };
  async function whereAmI(ll, acc) {
    const ui = popup(L.latLng(ll), 'Ти тут', 'Точність: ±' + Math.round(acc) + ' м');
    try { const d = await reverse(ll, 18); ui.setTitle(d.display_name || 'Ти тут'); } catch (e) { /* лишаємо «Ти тут» */ }
  }

  // пошук з підказками
  const inp = $('sq'), list = $('sList'), clr = $('sClear');
  let timer = 0, seq = 0, outline = null, last = [];
  function clearOutline() { if (outline) { map.removeLayer(outline); outline = null; } }
  function go(it) {
    list.hidden = true; clearOutline(); inp.value = it.display_name.split(',').slice(0, 2).join(',');
    if (it.geojson && /Polygon/.test(it.geojson.type) && ['country', 'state', 'region', 'county'].includes(it.addresstype || it.type)) {
      outline = L.geoJSON(it.geojson, { style: { color: '#e0a458', weight: 3, dashArray: '6 4', fillOpacity: .06 }, interactive: false }).addTo(map);
      map.fitBounds(outline.getBounds(), { padding: [40, 40] }); return;
    }
    const bb = it.boundingbox;
    if (bb) map.fitBounds([[+bb[0], +bb[2]], [+bb[1], +bb[3]]], { maxZoom: 17 }); else map.setView([+it.lat, +it.lon], 15);
  }
  async function find(q) {
    const my = ++seq; list.hidden = false; list.innerHTML = '<div class="none">Шукаю…</div>';
    try {
      const r = await fetch(`${NOM}search?format=jsonv2&limit=6&accept-language=uk&polygon_geojson=1&polygon_threshold=0.02&addressdetails=0&q=${encodeURIComponent(q)}`);
      if (!r.ok) throw new Error(r.status);
      const res = await r.json(); if (my !== seq) return; last = res; list.textContent = '';
      if (!res.length) { list.innerHTML = '<div class="none">Нічого не знайдено</div>'; return; }
      res.forEach(it => {
        const b = document.createElement('button'), parts = it.display_name.split(',');
        b.type = 'button'; b.title = 'Перейти на це місце'; b.textContent = parts[0];
        const s = document.createElement('small'); s.textContent = parts.slice(1, 4).join(',').trim(); b.appendChild(s);
        b.onclick = () => go(it); list.appendChild(b);
      });
    } catch (e) { if (my === seq) list.innerHTML = '<div class="none">Пошук недоступний, спробуй пізніше</div>'; }
  }
  inp.addEventListener('input', () => {
    clearTimeout(timer); clr.hidden = !inp.value; const q = inp.value.trim();
    if (q.length < 3) { list.hidden = true; seq++; return; }
    timer = setTimeout(() => find(q), 600); // не частіше за правила Nominatim
  });
  $('sBox').onsubmit = e => { e.preventDefault(); clearTimeout(timer); if (last.length && !list.hidden) go(last[0]); else if (inp.value.trim().length > 2) find(inp.value.trim()); };
  clr.onclick = () => { inp.value = ''; list.hidden = true; clr.hidden = true; seq++; clearOutline(); };
  document.addEventListener('click', e => { if (!$('sBox').contains(e.target)) list.hidden = true; });
})();
