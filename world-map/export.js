// Що тут: інтерфейс «Знімок ділянки»: виділення прямокутника на карті (малюванням, з вигляду, з фігури), параметри, оцінка розміру й пам'яті, перевірка центру, запуск і скасування експорту.
(function () {
  const X = ExportCore, C = MeasureCore, $ = id => document.getElementById(id), { map, S, toast } = window.MM;
  const KEY = 'mm_export';
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const P = { bounds: null, src: S.layer || 'sat', over: true, zoom: 'max', fmt: 'png', size: mobile ? 'safe' : 'mid', multi: 'zip', credit: false };
  try { Object.assign(P, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { /* не критично */ }
  if (P.v !== 4) { P.v = 4; P.zoom = 'max'; if (P.src === 'osm' || P.src === 'cvoy') P.src = 'street'; }
  if (!X.SOURCES[P.src] || X.SOURCES[P.src].overlay || X.bodyOf(P.src) !== S.body) P.src = S.layer && X.bodyOf(S.layer) === S.body ? S.layer : 'sat'; // стару типову 19 замінюємо на «максимальний за лімітом»
  const b0 = P.bounds;
  if (!b0 || ![b0.south, b0.west, b0.north, b0.east].every(Number.isFinite)) P.bounds = null; else P.bounds = X.normBounds(b0);
  const note = t => { $('exNote').textContent = t; toast(t); };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(P)); } catch (e) { /* не критично */ } };

  let why = '';
  const grp = L.layerGroup().addTo(map);
  let rect = null, drawing = false, abort = null;
  const fmtLL = (lat, lng) => lat.toFixed(5) + ', ' + lng.toFixed(5);
  const overlays = () => (P.over && MM.overlayKeys ? MM.overlayKeys() : []).filter(k => !X.SOURCES[k].noExport);
  const skipped = () => (MM.overlayKeys ? MM.overlayKeys() : []).filter(k => X.SOURCES[k].noExport);
  const planNow = () => X.plan(P.bounds, { src: P.src, overlays: overlays(), zoom: P.zoom, fmt: P.fmt, side: X.SIZES[P.size], maxZoom: 19 });

  // ---- рамка на карті ----
  function showRect() {
    grp.clearLayers(); rect = null;
    const b = P.bounds; if (!b) return;
    rect = L.rectangle([[b.south, b.west], [b.north, b.east]], { color: '#e0a458', weight: 2, dashArray: '6 4', fillColor: '#e0a458', fillOpacity: .12, interactive: false }).addTo(grp);
    [['north', 'west'], ['north', 'east'], ['south', 'east'], ['south', 'west']].forEach(([v, h]) => {
      const m = L.marker([b[v], b[h]], { draggable: true, icon: L.divIcon({ className: '', html: '<div class="pt cur"></div>', iconSize: [14, 14], iconAnchor: [7, 7] }) }).addTo(grp);
      m.bindTooltip('Тягни кут, щоб змінити ділянку');
      m.on('drag', ev => { const q = ev.target.getLatLng(), o = P.bounds; setBounds({ [v]: q.lat, [h]: q.lng, [v === 'north' ? 'south' : 'north']: o[v === 'north' ? 'south' : 'north'], [h === 'west' ? 'east' : 'west']: o[h === 'west' ? 'east' : 'west'] }, true); });
      m.on('dragend', () => { showRect(); });
    });
  }
  function setBounds(b, live) {
    P.bounds = X.normBounds(b); save();
    if (live && rect) rect.setBounds([[P.bounds.south, P.bounds.west], [P.bounds.north, P.bounds.east]]);
    update();
  }

  // ---- малювання прямокутника ----
  function setDraw(on) {
    drawing = on; $('exDraw').classList.toggle('on', on);
    const c = map.getContainer();
    if (on) { map.dragging.disable(); c.style.cursor = 'crosshair'; c.style.touchAction = 'none'; MM.clickOverride = () => true; toast('Протягни прямокутник по карті (Esc — скасувати)'); }
    else { map.dragging.enable(); c.style.cursor = ''; c.style.touchAction = ''; setTimeout(() => { if (!drawing) MM.clickOverride = null; }, 60); }
  }
  (function () {
    const c = map.getContainer(); let start = null, sx = 0, sy = 0;
    c.addEventListener('pointerdown', e => {
      if (!drawing || e.button > 0) return;
      e.preventDefault(); try { c.setPointerCapture(e.pointerId); } catch (er) { /* ок */ }
      start = map.mouseEventToLatLng(e); sx = e.clientX; sy = e.clientY;
    });
    c.addEventListener('pointermove', e => {
      if (!drawing || !start) return;
      const q = map.mouseEventToLatLng(e);
      P.bounds = X.normBounds({ south: start.lat, north: q.lat, west: start.lng, east: q.lng });
      if (!rect) { grp.clearLayers(); rect = L.rectangle([[0, 0], [0, 0]], { color: '#e0a458', weight: 2, dashArray: '6 4', fillOpacity: .12, interactive: false }).addTo(grp); }
      rect.setBounds([[P.bounds.south, P.bounds.west], [P.bounds.north, P.bounds.east]]);
    });
    c.addEventListener('pointerup', e => {
      if (!drawing || !start) return;
      const tiny = Math.hypot(e.clientX - sx, e.clientY - sy) < 8; start = null;
      setDraw(false);
      if (tiny) { toast('Занадто маленька ділянка: протягни мишею'); P.bounds = null; showRect(); update(); return; }
      save(); showRect(); update();
    });
  })();
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && drawing) { setDraw(false); P.bounds = null; showRect(); update(); } });

  $('exDraw').onclick = () => { if (!drawing) { P.bounds = null; showRect(); update(); } setDraw(!drawing); };
  $('exView').onclick = () => { const b = map.getBounds(); setBounds({ south: b.getSouth(), north: b.getNorth(), west: b.getWest(), east: b.getEast() }); showRect(); };
  $('exShape').onclick = () => {
    const s = S.shapes[S.cur] || S.shapes[S.shapes.length - 1];
    if (!s || s.pts.length < 2) return toast('Спершу постав на карті хоча б дві точки');
    const la = s.pts.map(p => p.lat), lo = s.pts.map(p => p.lng);
    setBounds({ south: Math.min(...la), north: Math.max(...la), west: Math.min(...lo), east: Math.max(...lo) }); showRect();
    map.fitBounds([[P.bounds.south, P.bounds.west], [P.bounds.north, P.bounds.east]], { padding: [40, 40] });
  };
  $('exClear').onclick = () => { P.bounds = null; save(); showRect(); update(); };

  // ---- параметри ----
  // джерело й тип: пара визначає шар P.src; список типів залежить від джерела
  const ep = $('exProv'), ek = $('exKind');
  const fillProv = () => { ep.textContent = ''; X.providersList(S.body).forEach(p => { const o = document.createElement('option'); o.value = p; o.textContent = X.PROVIDERS[p].name; o.title = X.PROVIDERS[p].desc; ep.appendChild(o); }); };
  fillProv();
  function fillKinds() {
    const cur = X.SOURCES[P.src]; ep.value = cur.provider; ek.textContent = '';
    X.kindsOf(cur.provider).forEach(kd => { const k = X.layerFor(cur.provider, kd), o = document.createElement('option'); o.value = k; o.textContent = X.KINDS[kd]; o.title = X.SOURCES[k].desc; ek.appendChild(o); });
    ek.value = P.src;
  }
  ep.onchange = () => { const cur = X.SOURCES[P.src]; P.src = X.layerFor(ep.value, X.nearestKind(ep.value, cur.kind)); save(); fillKinds(); update(); };
  ek.onchange = () => { P.src = ek.value; save(); update(); };
  const zs = $('exZoom');
  zs.innerHTML = '<option value="max">Максимальний: найбільший, який дозволяє ліміт плиток</option><option value="auto">Авто: найбільший, що вміщується в один файл</option>' + [19, 18, 17, 16, 15, 14, 13, 12].map(z => `<option value="${z}">${z}${z === 19 ? ' (максимальне наближення)' : ''}</option>`).join('');
  const bind = (id, key) => { const el = $(id); el.value = P[key]; el.onchange = () => { P[key] = el.type === 'checkbox' ? el.checked : el.value; save(); update(); }; if (el.type === 'checkbox') el.checked = !!P[key]; };
  if (!X.SOURCES[P.src] || X.SOURCES[P.src].overlay) P.src = 'sat';
  // зміна світу: джерела знімка беруться з нового світу, ділянку скидаємо
  (MM.bodyHooks = MM.bodyHooks || []).push((b, before) => { if (before) return; P.src = X.bodyOf(S.layer) === b ? S.layer : P.src; P.bounds = null; save(); showRect(); fillProv(); fillKinds(); update(); });
  fillKinds(); bind('exZoom', 'zoom'); bind('exFmt', 'fmt'); bind('exSize', 'size'); bind('exMulti', 'multi'); bind('exCredit', 'credit'); bind('exOver', 'over');
  if ($('exOver')) $('exOver').checked = !!P.over;

  // ---- оцінка й попередження ----
  function update() {
    $('exOverList').textContent = overlays().length ? overlays().map(k => X.SOURCES[k].name).join(', ') : 'немає';
    $('exOverList').title = skipped().length ? 'Не додаються до знімка: ' + skipped().map(k => X.SOURCES[k].name).join(', ') + ' (сервіс забороняє масові запити)' : '';
    const info = $('exInfo'), go = $('exGo'), pv = $('exPreview');
    pv.disabled = !P.bounds; $('exClear').disabled = !P.bounds;
    if (!P.bounds) { info.innerHTML = '<span class="sub">Ділянки ще немає: натисни «Виділити на карті» й протягни прямокутник.</span>'; go.disabled = false; $('exWhy').hidden = true; $('exFit').hidden = true; return; }
    const b = P.bounds, pl = planNow(), w = C.dist({ lat: (b.south + b.north) / 2, lng: b.west }, { lat: (b.south + b.north) / 2, lng: b.east }), h = C.dist({ lat: b.south, lng: b.west }, { lat: b.north, lng: b.west });
    const g = pl.grid, warn = [];
    // підбір найбільшого масштабу, за якого ділянка вміщується в ліміт плиток
    let fit = 0; if (pl.overLimit) for (let z = pl.zoom - 1; z >= (pl.crs === 'eq' ? 0 : 3); z--) if (X.area(P.bounds, z, pl.scale, pl.crs).tiles <= pl.maxTiles) { fit = z; break; }
    $('exFit').hidden = !fit; $('exFit').dataset.z = fit; $('exFit').textContent = 'Підібрати масштаб ' + fit;
    const osm = pl.polite;
    why = '';
    if (pl.overLimit) why = (`Ділянка завелика: ${pl.tilesUnique} плиток, а можна не більше ${pl.maxTiles}. ` + (osm ? 'Це волонтерський сервер, тому запобіжник жорсткіший; ліміт залежить від розміру ділянки й масштабу (чим більший масштаб, тим менша ділянка влізе). ' : '') + (fit ? `Що робити: натисни «Підібрати масштаб ${fit}»` : 'Що робити: зменш ділянку') + (osm ? ', або вибери карту Esri («Вулиці Esri», «Супутник Esri», «Топо Esri»): там запобіжник більший.' : ' чи зменш ділянку.'));
    if (why) warn.push(why);
    else if (pl.soft) warn.push(`Багато плиток для волонтерського сервера: ${pl.tilesUnique} (звично до ${pl.softTiles}). Такі сервери просять не качати масово, тому програма качатиме обережно (2 запити, паузи, кеш браузера, підпис джерела); це довше. Швидше й без обмежень з картами Esri («Вулиці Esri», «Супутник Esri», «Топо Esri»).`);
    else if (pl.tilesTotal > 3000) warn.push(`Це довго: ≈ ${pl.tilesTotal} плиток. Можна скасувати будь-коли.`);
    if (pl.partRamBytes > 600 * 1048576) warn.push('Одна частина потребує багато пам\'яті, на слабкому ПК чи в Safari може не вийти: обери менший розмір картинки.');
    if (pl.zClamped) warn.push(`Масштаб знижено до ${pl.zClamped}: вище для цієї карти плиток немає.`);
    if (pl.zoom >= 18 && P.src === 'sat') warn.push('У багатьох місцях супутникових знімків немає на найбільшому наближенні (сірі плитки): перевір кнопкою «Перевірити центр».');
    info.innerHTML = `<div>Кути: <b>${fmtLL(b.north, b.west)}</b> — <b>${fmtLL(b.south, b.east)}</b></div>
      <div>На поверхні: ${C.fmtLen(w)} × ${C.fmtLen(h)} · ${C.fmtArea(C.polyArea([{ lat: b.north, lng: b.west }, { lat: b.north, lng: b.east }, { lat: b.south, lng: b.east }, { lat: b.south, lng: b.west }]))}</div>
      <div class="big">${pl.area.w} × ${pl.area.h} пкс</div>
      <div>${X.fmtPx(pl.pixels)} · масштаб карти <b>${pl.zoom}</b>${P.zoom === 'max' ? ' (найбільший можливий для цього типу карти й ділянки' + (pl.zoom < 19 ? ', ліміт плиток' : '') + ')' : P.zoom === 'auto' ? ' (авто: усе в один файл)' : ''}</div>
      <div class="sub">Ліцензія: ${X.SOURCES[P.src].license || 'див. сайт джерела'}</div>
      <div>Шари: ${pl.scale > 1 ? '×' + pl.scale + ' (чіткіші плитки) · ' : ''}${pl.layers.map(k => X.SOURCES[k].name).join(' + ')}</div>
      <div>Файлів: <b>${pl.pieces}</b>${pl.pieces > 1 ? ` (${g.cols}×${g.rows}, кожен до ${g.pw}×${g.ph})` : ''} · плиток карти: ${pl.tilesTotal}</div>
      <div>Пам'ять на один файл: ≈ ${X.fmtBytes(pl.partRamBytes)} · розмір на диску ≈ ${X.fmtBytes(pl.estBytes)} (орієнтовно)</div>
      ${warn.map(t => `<div class="warn">${t}</div>`).join('')}`;
    // кнопка лишається активною: на завеликій ділянці клік показує причину, а не мовчить
    go.disabled = !!abort;
    $('exSoft').hidden = true;
    $('exWhy').hidden = !why; $('exWhy').textContent = why ? 'Не можу створити картинку. ' + why : '';
    go.title = why ? 'Ділянка завелика для цього масштабу: клік покаже причину й що робити' : 'Завантажити плитки, зібрати картинку й зберегти файл';
  }

  $('exFit').onclick = () => { P.zoom = $('exFit').dataset.z; $('exZoom').value = P.zoom; save(); update(); };

  // ---- перевірка центру ----
  $('exPreview').onclick = async () => {
    if (!P.bounds) return;
    const pl = planNow(), z = pl.zoom, b = P.bounds, cx = X.lngToX((b.west + b.east) / 2, z, pl.crs), cy = X.latToY((b.south + b.north) / 2, z, pl.crs);
    const cv = $('exCanvas'), ctx = cv.getContext('2d'); cv.hidden = false; cv.width = cv.height = 512; ctx.fillStyle = '#2a2f36'; ctx.fillRect(0, 0, 512, 512);
    const list = X.tilesOf({ px0: Math.round(cx - 256), py0: Math.round(cy - 256) }, { ox: 0, oy: 0, w: 512, h: 512 });
    let bad = 0;
    await Promise.all(list.map(async t => {
      try {
        if (t.ty < 0 || t.ty >= Math.pow(2, z)) return;
        const bms = await Promise.all(pl.layers.map(async k => { const r = await fetch(X.tileUrl(k, z, X.wrapX(t.tx, z, X.SOURCES[k].crs), t.ty), { mode: 'cors' }); return r.ok ? createImageBitmap(await r.blob()) : null; }));
        if (!bms[0]) bad++;
        bms.forEach(b => { if (b) { ctx.drawImage(b, t.dx, t.dy, 256, 256); b.close(); } });
      } catch (e) { bad++; }
    }));
    note(bad ? 'Частину плиток у центрі не вдалося завантажити: спробуй менший масштаб' : 'Так виглядатиме центр ділянки на масштабі ' + z + '. Сірі плитки: знімків тут немає, зменш масштаб.');
  };

  // ---- запуск ----
  const base = 'map-area';
  function saveFile(blob, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 120000);
  }
  const prog = (txt, pct) => { $('exProgBox').hidden = txt === null; if (txt !== null) { $('exProgTxt').textContent = txt; $('exProg').value = pct; } };
  const unload = e => { e.preventDefault(); e.returnValue = ''; };
  $('exCancel').onclick = () => { if (abort) abort.abort(); };
  $('exForce').onclick = () => run(true);
  $('exGo').onclick = () => run(false);
  async function run(force) {
    if (abort) return;
    if (!P.bounds) return note('Спершу виділи ділянку: «Виділити на карті» або «Взяти поточний вигляд».');
    const pl = planNow();
    if (pl.overLimit) { note('Не можу створити картинку. ' + why); $('exWhy').scrollIntoView({ block: 'nearest' }); return; }
    if (pl.soft && !force) { $('exSoft').hidden = false; note(`Багато плиток для волонтерського сервера (${pl.tilesUnique}). Натисни «Все одно створити», якщо справді треба.`); return; }
    if (pl.tilesTotal > 3000 && !confirm(`Потрібно ≈ ${pl.tilesTotal} плиток і чимало часу. Продовжити?`)) return;
    if (pl.pieces > 1 && P.multi === 'files' && !confirm(`Буде завантажено ${pl.pieces} окремих файлів. Браузер може запитати дозвіл на кілька завантажень. Продовжити?`)) return;
    abort = new AbortController(); update();
    $('exSoft').hidden = true; $('exGo').hidden = true; $('exCancel').hidden = false; prog('Починаю…', 0);
    let lock = null; try { lock = await navigator.wakeLock.request('screen'); } catch (e) { /* ок */ }
    window.addEventListener('beforeunload', unload);
    try {
      const res = await ExportRun.run(pl, {
        base, multi: P.multi, credit: P.credit, quality: .92, signal: abort.signal, deliver: saveFile,
        onProgress: i => {
          const pct = i.total ? Math.round(i.done / i.total * 100) : 0, eta = i.done > 10 ? Math.round(i.elapsed / i.done * (i.total - i.done) / 1000) : 0;
          prog(i.phase === 'zip' ? 'Пакую в ZIP…' : `Файл ${i.piece} з ${i.pieces} · ${i.phase === 'encode' ? 'кодую картинку…' : `плиток ${i.done} з ${i.total}`} · ${pct}%${eta > 3 ? ` · лишилось ≈ ${eta > 90 ? Math.round(eta / 60) + ' хв' : eta + ' с'}` : ''}`, pct);
        }
      });
      note(`Готово: ${res.pieces > 1 ? res.pieces + ' файлів' : 'картинку'} (${X.fmtBytes(res.bytes)}).${res.missing ? ` Не вдалося завантажити плиток: ${res.missing} (зафарбовано сірим).` : ''}`);
    } catch (e) { note(e && e.name === 'AbortError' ? 'Скасовано. Уже завантажені файли залишаються на диску.' : (e && e.message) || 'Не вдалося створити картинку'); }
    finally {
      window.removeEventListener('beforeunload', unload); if (lock) try { lock.release(); } catch (e) { /* ок */ }
      abort = null; prog(null); $('exGo').hidden = false; $('exCancel').hidden = true; update();
    }
  }

    window.MM.exportArea = { P, setBounds, planNow, update };
  window.MM.onOverlays = update;
  showRect(); update();
})();
