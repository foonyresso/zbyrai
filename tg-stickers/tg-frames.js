// Telegram-стікери: завантаження файлів (відео чи картинка), точний перехід до кадру, кеш кадрів для перегляду, смужка кадрів, відбитки для трекера й пошуку петлі.
(function (root) {
  var R = root.TGRender, C = root.TGCore, uid = 0;
  var GRID = 30; // кеш кадрів на сітці 30 к/с

  function seek(v, t) {
    return new Promise(function (res) {
      var done = false, fin = function () { if (!done) { done = true; v.removeEventListener('seeked', fin); clearTimeout(to); res(); } };
      var to = setTimeout(fin, 5000);
      v.addEventListener('seeked', fin);
      var tt = Math.max(0, Math.min(t, (v.duration || t) - 0.001));
      if (Math.abs(v.currentTime - tt) < 0.0005) { fin(); return; }
      v.currentTime = tt;
    });
  }
  function exclusive(item, fn) { item.q = (item.q || Promise.resolve()).then(fn, fn); return item.q; }

  function loadMedia(el, ev) {
    return new Promise(function (res, rej) { el.addEventListener(ev, function () { res(); }, { once: true }); el.addEventListener('error', function () { rej(new Error('format')); }, { once: true }); });
  }

  // Створює запис стікера з файлу.
  async function open(file, onStatus) {
    var isImg = /^image\//.test(file.type) || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name);
    var it = { id: ++uid, name: file.name, file: file, kind: isImg ? 'image' : 'video', o: C.defaults(), cache: {}, result: null, q: Promise.resolve() };
    var url = URL.createObjectURL(file);
    if (isImg) {
      var im = new Image(); im.src = url; await loadMedia(im, 'load');
      it.el = im; it.vw = im.naturalWidth; it.vh = im.naturalHeight; it.dur = 0;
    } else {
      var v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
      try { await loadMedia(v, 'loadeddata'); }
      catch (e) {
        if (onStatus) onStatus('Формат не грає браузер, роблю легку копію…');
        url = await root.TGEngine.makeProxy(file, function (f, txt) { if (onStatus && txt) onStatus(txt); });
        v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
        await loadMedia(v, 'loadeddata');
      }
      if (!isFinite(v.duration)) { v.currentTime = 1e7; await new Promise(function (r) { v.addEventListener('seeked', r, { once: true }); setTimeout(r, 3000); }); }
      it.el = v; it.vw = v.videoWidth; it.vh = v.videoHeight; it.dur = v.duration || 0;
      var f0 = C.fitClip(Object.assign({}, it.o, { dur: Math.min(3, it.dur || 3) }), it.dur);
      Object.assign(it.o, f0);
    }
    it.url = url;
    return it;
  }

  // Знімає кадри для часів times: швидко, відтворенням відео (requestVideoFrameCallback), а що не вдалось, то переходами (seek).
  // spec(t) -> {sx, sy, sw, sh, dw, dh}: яку ділянку й у якому розмірі зберегти. Повертає Map(ключ мс -> canvas). Працює всередині exclusive.
  var msKey = function (t) { return Math.round(t * 1000); };
  async function playGrab(item, times, spec, tok, onProg) {
    var v = item.el, map = new Map(), uniq = [], seen = {};
    times.forEach(function (t) { var k = msKey(t); if (!seen[k]) { seen[k] = 1; uniq.push(k / 1000); } });
    uniq.sort(function (a, b) { return a - b; });
    function capture(t) { var sp = spec(t), c = R.mk(sp.dw, sp.dh); c.getContext('2d').drawImage(v, sp.sx, sp.sy, sp.sw, sp.sh, 0, 0, sp.dw, sp.dh); map.set(msKey(t), c); if (onProg) onProg(map.size, uniq.length); }
    if (uniq.length > 6 && v.requestVideoFrameCallback && !(tok && tok.stop)) {
      await seek(v, Math.max(0, uniq[0] - 0.02));
      var idx = 0, rate = Math.min(4, Math.max(1, 8 / Math.max(0.5, uniq[uniq.length - 1] - uniq[0] + 0.5)) * 1.5);
      v.playbackRate = rate;
      await new Promise(function (resolve) {
        var done = false, last = performance.now(), iv;
        function finish() { if (done) return; done = true; clearInterval(iv); v.removeEventListener('ended', finish); v.pause(); resolve(); }
        function cb(now, meta) {
          last = performance.now();
          while (idx < uniq.length && meta.mediaTime >= uniq[idx] - 0.004) { capture(uniq[idx]); idx++; }
          if (idx >= uniq.length || (tok && tok.stop)) finish(); else v.requestVideoFrameCallback(cb);
        }
        iv = setInterval(function () { if (performance.now() - last > 1500) finish(); }, 300);
        v.addEventListener('ended', finish);
        v.requestVideoFrameCallback(cb);
        v.play().catch(finish);
      });
      v.playbackRate = 1;
    }
    for (var i = 0; i < uniq.length; i++) { // що лишилось: точні переходи
      if (map.has(msKey(uniq[i]))) continue;
      if (tok && tok.stop) break;
      await seek(v, uniq[i]); capture(uniq[i]);
    }
    return map;
  }

  // Знімає кадр відео в мінімально потрібному розмірі (довша сторона ≤ maxSide).
  function snap(v, maxSide) {
    var k = Math.min(1, maxSide / Math.max(v.videoWidth, v.videoHeight)), c = R.mk(Math.max(2, Math.round(v.videoWidth * k)), Math.max(2, Math.round(v.videoHeight * k)));
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    return c;
  }
  var key = function (t) { return Math.round(t * GRID); };

  // Наповнює кеш кадрами для часів times; tok.stop скасовує; onProg(done,total).
  function fillCache(item, times, tok, onProg) {
    return exclusive(item, async function () {
      var need = [], seen = {};
      times.forEach(function (t) { var k = key(t); if (!item.cache[k] && !seen[k]) { seen[k] = 1; need.push(k / GRID); } });
      if (need.length) {
        var k0 = Math.min(1, 720 / Math.max(item.vw, item.vh)), dw = Math.max(2, Math.round(item.vw * k0)), dh = Math.max(2, Math.round(item.vh * k0));
        var map = await playGrab(item, need, function () { return { sx: 0, sy: 0, sw: item.vw, sh: item.vh, dw: dw, dh: dh }; }, tok, onProg);
        if (tok.stop) return false;
        map.forEach(function (c, ms) { item.cache[key(ms / 1000)] = c; });
      }
      var keep = {}; times.forEach(function (t) { keep[key(t)] = 1; });
      var ks = Object.keys(item.cache); if (ks.length > 320) ks.forEach(function (k) { if (!keep[k]) delete item.cache[k]; });
      return true;
    });
  }
  // Найближчий наявний кадр кешу до часу t.
  function nearest(item, t) {
    var k = key(t), c = item.cache[k]; if (c) return c;
    for (var d = 1; d < 8; d++) { c = item.cache[k - d] || item.cache[k + d]; if (c) return c; }
    return null;
  }

  // Смужка кадрів для обрізки: n кадрів по всій тривалості (висота h).
  function filmstrip(item, n, h) {
    return exclusive(item, async function () {
      var c = R.mk(n * Math.round(h * item.vw / item.vh), h), x = c.getContext('2d'), w = c.width / n;
      for (var i = 0; i < n; i++) {
        await seek(item.el, (i + 0.5) / n * item.dur);
        x.drawImage(item.el, i * w, 0, w, h);
      }
      return c;
    });
  }

  // Сірі відбитки кадрів у діапазоні (для трекера й пошуку петлі): rect — рамка в пікселях відео або null (весь кадр).
  function grays(item, t0, t1, fps, W, rect, tok, onProg) {
    return exclusive(item, async function () {
      var out = [], n = Math.max(2, Math.floor((t1 - t0) * fps)), r = rect || { x: 0, y: 0, w: item.vw, h: item.vh };
      for (var i = 0; i < n; i++) {
        if (tok && tok.stop) return null;
        await seek(item.el, t0 + i / fps);
        out.push(grayRect(item.el, r, W));
        if (onProg) onProg(i + 1, n);
      }
      return out;
    });
  }
  function grayRect(img, r, W) {
    var H = Math.max(2, Math.round(W * r.h / r.w)), c = R.mk(W, H), x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, W, H);
    var d = x.getImageData(0, 0, W, H).data, g = new Uint8Array(W * H);
    for (var i = 0; i < g.length; i++) g[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8;
    return { d: g, w: W, h: H };
  }

  root.TGFrames = { playGrab: playGrab, msKey: msKey, open: open, seek: seek, exclusive: exclusive, fillCache: fillCache, nearest: nearest, filmstrip: filmstrip, grays: grays, key: key, GRID: GRID };
})(window);
