// Що тут: виконання експорту ділянки карти: завантаження плиток (паралельно, з повторами), складання кожної частини на полотні, кодування в PNG/JPG/WebP, видача окремими файлами або ZIP. Лише браузер. Пам'ять: одночасно одне полотно однієї частини.
(function (root) {
  var X = root.ExportCore, Z = root.ZipCore;
  var DELAY = { osm: 150 }; // пауза (мс) після кожного мережевого запиту до сервера, що просить бути обережним
  var BG = '#2a2f36';            // колір плитки, якої немає
  var CACHE_MAX = 150;           // плиток у пам'яті (≈ 40 МБ): сусідні частини ділять крайні плитки
  var cache = new Map();
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var aborted = function () { return new DOMException('Скасовано', 'AbortError'); };

  function cachePut(k, v) {
    cache.set(k, v);
    while (cache.size > CACHE_MAX) { var o = cache.keys().next().value; try { cache.get(o).close(); } catch (e) { /* ок */ } cache.delete(o); }
  }
  function clearCache() { cache.forEach(function (b) { try { b.close(); } catch (e) { /* ок */ } }); cache.clear(); }

  // плитка як ImageBitmap; null, якщо її немає або не вдалося (після 4 спроб); кидає AbortError при скасуванні
  async function getTile(src, z, tx, ty, signal, st) {
    var n = Math.pow(2, z);
    if (ty < 0 || ty >= n) return null;
    var x = X.wrapX(tx, z), key = src + '/' + z + '/' + x + '/' + ty;
    if (cache.has(key)) { var v = cache.get(key); cache.delete(key); cache.set(key, v); return v; }
    var url = X.tileUrl(src, z, x, ty);
    for (var a = 0; a < 4; a++) {
      if (signal.aborted) throw aborted();
      try {
        var r = await fetch(url, { signal: signal, mode: 'cors', cache: src === 'osm' ? 'force-cache' : 'default' }); // OSM: беремо з кешу браузера, якщо плитка вже була
        if (DELAY[src]) await sleep(DELAY[src]);
        if (r.status === 404 || r.status === 400) { st.ok++; return null; }
        if (!r.ok) throw new Error('HTTP ' + r.status);
        var bmp = await createImageBitmap(await r.blob());
        st.ok++; cachePut(key, bmp); return bmp;
      } catch (e) {
        if (e && e.name === 'AbortError') throw e;
        if (a === 3) { st.fail++; st.err = e && e.message; return null; }
        await sleep(500 * Math.pow(2, a));
      }
    }
    return null;
  }

  var toBlob = function (cv, mime, q) { return new Promise(function (res) { try { cv.toBlob(function (b) { res(b); }, mime, q); } catch (e) { res(null); } }); };

  // o: { base, multi: 'zip'|'files', credit, quality, signal, onProgress(info), deliver(blob, name) } → { pieces, missing, bytes }
  async function run(pl, o) {
    var a = pl.area, signal = o.signal, st = { ok: 0, fail: 0, err: '' }, conc = pl.layers.indexOf('osm') >= 0 ? 2 : 6, mime = X.FMT[pl.fmt].mime;
    var total = pl.tilesTotal, done = 0, missing = 0, bytes = 0, entries = [], t0 = Date.now();
    var info = function (piece, phase) { if (o.onProgress) o.onProgress({ piece: piece, pieces: pl.pieces, done: done, total: total, phase: phase, elapsed: Date.now() - t0 }); };
    try {
      for (var pi = 0; pi < pl.grid.parts.length; pi++) {
        var part = pl.grid.parts[pi], cv = document.createElement('canvas');
        cv.width = part.w; cv.height = part.h;
        var ctx = cv.getContext('2d');
        if (!ctx) throw new Error('Браузер не зміг створити полотно ' + part.w + '×' + part.h + ': обери менший розмір картинки.');
        ctx.fillStyle = BG; ctx.fillRect(0, 0, part.w, part.h);
        var list = X.tilesOf(a, part), qi = 0; // total у плані = плитки × шари
        info(pi + 1, 'tiles');
        await Promise.all(Array.from({ length: Math.min(conc, list.length) }, async function () {
          while (qi < list.length) {
            if (signal.aborted) throw aborted();
            var t = list[qi++];
            for (var li = 0; li < pl.layers.length; li++) { // основна карта, потім шари поверх неї, по порядку
              var bmp = await getTile(pl.layers[li], a.z, t.tx, t.ty, signal, st);
              if (bmp) ctx.drawImage(bmp, t.dx, t.dy, a.ts, a.ts); else if (li === 0) missing++;
              done++;
            }
            if (st.ok === 0 && st.fail >= 12) throw new Error('Сервер карт не віддає плитки (мережа, блокування або обмеження доступу' + (st.err ? ': ' + st.err : '') + ').');
            if (done % 4 === 0) info(pi + 1, 'tiles');
          }
        }));
        if ((o.credit || pl.layers.indexOf('osm') >= 0) && part.ox + part.w === a.w && part.oy + part.h === a.h) {
          var fs = Math.max(12, Math.min(48, Math.round(a.w / 90))), txt = pl.layers.map(function (k) { return X.SOURCES[k].credit; }).join(' · ');
          ctx.font = fs + 'px sans-serif'; ctx.textBaseline = 'bottom'; ctx.textAlign = 'right';
          var tw = ctx.measureText(txt).width;
          ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(part.w - tw - fs, part.h - fs * 1.8, tw + fs, fs * 1.8);
          ctx.fillStyle = '#fff'; ctx.fillText(txt, part.w - fs / 2, part.h - fs * 0.4);
        }
        info(pi + 1, 'encode');
        var blob = await toBlob(cv, mime, o.quality);
        cv.width = cv.height = 0; // звільнити пам'ять негайно
        if (!blob) throw new Error('Браузер не зміг створити файл ' + part.w + '×' + part.h + ': обери менший розмір картинки.');
        bytes += blob.size;
        var name = X.fileName(o.base, pl, part);
        if (o.multi === 'zip' && pl.pieces > 1) entries.push({ name: name, blob: blob });
        else { o.deliver(blob, name); if (pl.pieces > 1) await sleep(500); }
      }
      if (entries.length) {
        info(pl.pieces, 'zip');
        var meta = JSON.stringify({ note: 'Координати й розкладка частин (піксель 0,0 — північно-західний кут ділянки)', source: pl.src, layers: pl.layers, zoom: pl.zoom, tileSize: X.TS, width: a.w, height: a.h, grid: { cols: pl.grid.cols, rows: pl.grid.rows }, files: pl.grid.parts.map(function (p) { return { name: X.fileName(o.base, pl, p), x: p.ox, y: p.oy, w: p.w, h: p.h }; }), credit: pl.layers.map(function (k) { return X.SOURCES[k].credit; }) }, null, 2);
        entries.unshift({ name: o.base + '_plan.json', blob: new Blob([meta], { type: 'application/json' }) });
        var groups = Z.splitEntries(entries, 1.5 * 1073741824);
        for (var gi = 0; gi < groups.length; gi++) {
          var zip = await Z.makeZip(groups[gi]);
          o.deliver(zip, o.base + '_z' + pl.zoom + (groups.length > 1 ? '_part' + (gi + 1) : '') + '.zip');
          if (groups.length > 1) await sleep(500);
        }
      }
    } finally { clearCache(); }
    return { pieces: pl.pieces, missing: missing, bytes: bytes };
  }

  root.ExportRun = { run: run, clearCache: clearCache };
})(window);
