// Telegram-стікери: стан паку, список стікерів, перегляд циклу (результат і вихідний кадр), кеш кадрів. Решта: tg-trim.js (обрізка), tg-panels.js (меню), tg-export.js (експорт).
(function () {
  var C = TGCore, R = TGRender, F = TGFrames;
  var $ = function (id) { return document.getElementById(id); };
  var S = { items: [], sel: -1, view: 'res', playing: true, pick: null, plan: [], idx: 0, dirty: true, tok: null, seam: null, t0: 0 };
  var TG = window.TG = { S: S, $: $, hooks: [] };
  TG.cur = function () { return S.items[S.sel] || null; };

  var toastT;
  TG.toast = function (m) { var t = $('toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(function () { t.classList.remove('on'); }, 2600); };
  var busyT;
  TG.busy = function (on, txt, frac) {
    clearTimeout(busyT);
    if (!on) { $('busy').hidden = true; return; }
    busyT = setTimeout(function () { $('busy').hidden = false; }, txt && frac == null ? 0 : 350);
    $('busyTxt').textContent = txt || 'Готую…';
    $('busyBar').style.width = frac == null ? '35%' : Math.round(frac * 100) + '%';
    $('busyBar').parentNode.classList.toggle('ind', frac == null);
  };

  TG.ratioVal = function (o) { var r = C.RATIOS.filter(function (x) { return x.id === o.ratio; })[0]; return r ? [r.w, r.h] : [Math.max(1, o.ra), Math.max(1, o.rb)]; };
  TG.size = function (o) { var r = TG.ratioVal(o); return C.outSize(r[0], r[1]); };

  // Рамка кадру в пікселях відео на момент t (з урахуванням трекера).
  TG.rectAt = function (it, t) {
    var o = it.o, r = TG.ratioVal(o), cx = o.cx, cy = o.cy;
    if (o.track && it.sm && it.sm.length) {
      var p = C.trackAt(it.sm, t), p0 = it.sm[0];
      cx = C.clamp(o.cx + (p.x - p0.x), 0, 1); cy = C.clamp(o.cy + (p.y - p0.y), 0, 1);
    }
    return C.cropRect(it.vw, it.vh, r[0] / r[1], o.zoom, cx, cy);
  };
  TG.smoothTrack = function (it) { it.sm = it.o.track ? C.smoothPts(it.o.track.pts, it.o.trackSmooth) : null; };

  // ---------- файли й список ----------
  TG.addFiles = async function (files) {
    files = Array.prototype.slice.call(files || []);
    for (var i = 0; i < files.length; i++) {
      try {
        TG.busy(true, 'Відкриваю ' + files[i].name + '…');
        var it = await F.open(files[i], function (m) { TG.busy(true, m); });
        var extra = TG.applyPending ? TG.applyPending(it) : [];
        S.items.push(it); extra.forEach(function (x) { S.items.push(x); });
        TG.select(S.items.length - 1 - extra.length);
        if (it.kind === 'video') (function (item) { F.filmstrip(item, 12, 56).then(function (c) { item.strip = c; if (TG.cur() === item) TG.hooks.forEach(function (h) { h('strip'); }); }); })(it);
      } catch (e) { TG.toast('Не вдалося відкрити «' + files[i].name + '»'); }
    }
    TG.busy(false);
  };

  TG.select = function (i) {
    S.sel = i; var it = TG.cur();
    $('empty').hidden = !!S.items.length; $('vstage').hidden = !S.items.length;
    TG.renderItems();
    if (it) { TG.smoothTrack(it); S.plan = []; TG.hooks.forEach(function (h) { h('select'); }); TG.refresh('plan'); }
    else { S.plan = []; TG.hooks.forEach(function (h) { h('select'); }); }
  };
  TG.renderItems = function () {
    var box = $('items'); Array.prototype.slice.call(box.querySelectorAll('.tile')).forEach(function (n) { n.remove(); });
    S.items.forEach(function (it, i) {
      var b = document.createElement('button'); b.className = 'tile bg-checker' + (i === S.sel ? ' on' : ''); b.title = it.name + ': вибрати стікер для правок';
      var img = document.createElement('img'); img.alt = ''; if (it.thumb) img.src = it.thumb; b.appendChild(img);
      var n = document.createElement('b'); n.textContent = i + 1; b.appendChild(n);
      if (it.result) { var r = document.createElement('i'); r.className = it.result.ok ? 'ok' : 'bad'; r.textContent = (it.result.blob.size / 1024).toFixed(0) + ' КБ'; b.appendChild(r); }
      else if (it.kind === 'video') { var v = document.createElement('i'); v.textContent = '▶'; b.appendChild(v); }
      [['⧉', 'Дублювати цей стікер з усіма налаштуваннями (щоб зробити з одного відео кілька з різними вікнами)', function () { TG.select(i); TG.dup(); }, 'dupb'], ['×', 'Видалити цей стікер із паку (буде запит на підтвердження)', function () { TG.select(i); TG.remove(true); }, 'delb']].forEach(function (a) {
        var x = document.createElement('span'); x.className = 'tact ' + a[3]; x.textContent = a[0]; x.title = a[1]; x.setAttribute('role', 'button');
        x.addEventListener('click', function (e) { e.stopPropagation(); a[2](); }); b.appendChild(x);
      });
      b.addEventListener('click', function () { TG.select(i); });
      box.insertBefore(b, $('btnAdd'));
    });
  };
  TG.remove = function () {
    var it = TG.cur(); if (!it) return;
    if (!confirm('Видалити стікер ' + (S.sel + 1) + ' («' + it.name + '») з паку?')) return;
    if (!S.items.some(function (x) { return x !== it && x.url === it.url; })) { try { URL.revokeObjectURL(it.url); } catch (e) { /* не критично */ } }
    S.items.splice(S.sel, 1); TG.select(Math.min(S.sel, S.items.length - 1));
  };
  TG.move = function (d) {
    var j = S.sel + d; if (j < 0 || j >= S.items.length) return;
    var t = S.items[S.sel]; S.items[S.sel] = S.items[j]; S.items[j] = t; TG.select(j);
  };
  TG.cloneItem = function (it, o) {
    var c = Object.assign({}, it, { id: it.id + 1000 * (1 + S.items.length), o: o || JSON.parse(JSON.stringify(it.o)), result: null, dup: true });
    return c;
  };
  TG.dup = function () {
    var it = TG.cur(); if (!it) return;
    S.items.splice(S.sel + 1, 0, TG.cloneItem(it)); TG.select(S.sel + 1);
  };

  // ---------- кеш кадрів і план ----------
  TG.setClip = function (patch) {
    var it = TG.cur(); if (!it || it.kind !== 'video') return;
    Object.assign(it.o, patch); Object.assign(it.o, C.fitClip(it.o, it.dur));
    TG.hooks.forEach(function (h) { h('clip'); }); TG.refresh('plan');
  };
  var planT;
  TG.refresh = function (kind) {
    S.dirty = true; var it = TG.cur(); if (!it) return;
    if (kind !== 'plan') return;
    S.plan = it.kind === 'video' ? C.framePlan(it.o) : [{ t: 0, t2: 0, w2: 0 }];
    S.t0 = performance.now(); S.idx = 0;
    clearTimeout(planT); planT = setTimeout(prepare, 200);
  };
  async function prepare() {
    var it = TG.cur(); if (!it) return;
    if (S.tok) S.tok.stop = true;
    var tok = S.tok = { stop: false };
    if (it.kind !== 'video') { seam(it); return; }
    var times = []; S.plan.forEach(function (p) { times.push(p.t); if (p.w2 > 0) times.push(p.t2); });
    var ok = await F.fillCache(it, times, tok, function (d, n) { TG.busy(true, 'Готую кадри для перегляду: ' + d + ' з ' + n, d / n); });
    TG.busy(false);
    if (ok && TG.cur() === it) { S.dirty = true; seam(it); }
  }
  // Оцінка стику: зменшені кадри плану зі змішуванням, без ефектів.
  function seam(it) {
    var lbl = $('seamLbl');
    if (it.kind !== 'video' || S.plan.length < 4) { lbl.textContent = 'Стик: немає'; lbl.className = 'zb-chip'; S.seam = null; return; }
    var o = Object.assign({}, it.o, { outline: { on: false }, radius: 0, shadow: false, fill: '', bg: { mode: 'none' }, texts: [], filt: { bright: 100, contrast: 100, sat: 100, hue: 0 } });
    var r = TG.ratioVal(it.o), s = C.outSize(r[0], r[1]), k = 64 / Math.max(s.w, s.h), cv = R.mk(Math.round(s.w * k), Math.round(s.h * k)), gs = [];
    for (var i = 0; i < S.plan.length; i++) {
      var p = S.plan[i], A = layer(it, p.t, true), B = p.w2 > 0 ? layer(it, p.t2, true) : null;
      if (!A) return;
      R.compose(cv, A, B, p.w2, o, 0);
      var d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data, g = new Uint8Array(cv.width * cv.height);
      for (var j = 0; j < g.length; j++) g[j] = (d[j * 4] * 77 + d[j * 4 + 1] * 150 + d[j * 4 + 2] * 29) >> 8;
      gs.push(g);
    }
    var ratio = C.seamRatio(gs), lab = C.seamLabel(ratio); S.seam = ratio;
    lbl.textContent = 'Стик: ' + lab[0]; lbl.className = 'zb-chip seam-' + lab[1];
  }

  var seamT;
  TG.reseam = function () { clearTimeout(seamT); seamT = setTimeout(function () { var it = TG.cur(); if (it) seam(it); }, 450); };

  // Джерело кадру для малювання: {img, r} із кешу (перегляд) або з відео (експорт, exact=true).
  function layer(it, t, fromCache) {
    var r = TG.rectAt(it, t);
    if (it.kind === 'image') return { img: it.el, r: r };
    if (!fromCache) return { img: it.el, r: r };
    var c = F.nearest(it, t); if (!c) return null;
    var k = c.width / it.vw; return { img: c, r: { x: r.x * k, y: r.y * k, w: r.w * k, h: r.h * k } };
  }
  TG.layer = layer;

  // ---------- малювання ----------
  function drawResult(it) {
    var cv = $('view'), s = TG.size(it.o), p = S.plan[S.idx]; if (!p) return;
    if (cv.width !== s.w || cv.height !== s.h) { cv.width = s.w; cv.height = s.h; }
    var A = layer(it, p.t, true), B = p.w2 > 0 ? layer(it, p.t2, true) : null;
    if (!A) return;
    R.compose(cv, A, B, p.w2, it.o, S.plan.length > 1 ? S.idx / S.plan.length : 0);
    $('sizeLbl').textContent = s.w + '×' + s.h + (S.plan.length > 1 ? ', ' + S.plan.length + ' кадрів' : '');
    var now = performance.now();
    if (!it.thumbT || now - it.thumbT > 700) {
      it.thumbT = now; var tc = R.mk(72, Math.round(72 * s.h / s.w)); tc.getContext('2d').drawImage(cv, 0, 0, tc.width, tc.height);
      it.thumb = tc.toDataURL('image/png'); var tile = $('items').querySelectorAll('.tile img')[S.sel]; if (tile) tile.src = it.thumb;
    }
  }
  function drawCrop(it) {
    var cv = $('cropView'), box = $('viewwrap'), p = S.pick === 'obj' ? { t: it.o.start } : (S.plan[S.idx] || { t: 0 });
    var mw = Math.max(200, box.clientWidth - 24), mh = Math.max(160, box.clientHeight - 64), k = Math.min(mw / it.vw, mh / it.vh), W = Math.round(it.vw * k), H = Math.round(it.vh * k);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; cv.style.width = W + 'px'; cv.style.height = H + 'px'; }
    var src = it.kind === 'image' ? it.el : F.nearest(it, p.t); if (!src) return;
    var x = cv.getContext('2d', { willReadFrequently: true }); x.clearRect(0, 0, W, H); x.drawImage(src, 0, 0, W, H);
    S.cropSrc = x.getImageData(0, 0, W, H);
    var r = TG.rectAt(it, p.t), rx = r.x * k, ry = r.y * k, rw = r.w * k, rh = r.h * k;
    x.fillStyle = 'rgba(0,0,0,.55)'; x.beginPath(); x.rect(0, 0, W, H); x.rect(rx, ry, rw, rh); x.fill('evenodd');
    x.strokeStyle = '#52b6f0'; x.lineWidth = 2; x.strokeRect(rx, ry, rw, rh);
    if (it.o.track && it.o.track.pts.length) {
      x.strokeStyle = '#ffd24a'; x.lineWidth = 2; x.beginPath();
      it.sm.forEach(function (q, i) { if (i) x.lineTo(q.x * W, q.y * H); else x.moveTo(q.x * W, q.y * H); }); x.stroke();
      var q = C.trackAt(it.sm, p.t); x.fillStyle = '#ffd24a'; x.beginPath(); x.arc(q.x * W, q.y * H, 6, 0, 7); x.fill();
    }
    if (S.pick) { x.fillStyle = '#fff'; x.font = '600 15px sans-serif'; x.textAlign = 'center'; x.fillText(S.pick === 'obj' ? 'Клікни по об\'єкту' : 'Клікни по кольору фону', W / 2, 24); }
  }
  function tick(now) {
    requestAnimationFrame(tick);
    var it = TG.cur(); if (!it || !S.plan.length) return;
    var fps = it.o.fps, n = S.plan.length;
    if (n > 1 && S.playing && !S.pick) {
      var i = Math.floor((now - S.t0) / (1000 / fps)) % n;
      if (i !== S.idx) { S.idx = i; S.dirty = true; }
    }
    if (!S.dirty) return;
    S.dirty = false;
    if (S.view === 'res') drawResult(it); else drawCrop(it);
    TG.hooks.forEach(function (h) { h('frame'); });
  }
  TG.setView = function (v) {
    S.view = v; $('view').hidden = v !== 'res'; $('cropView').hidden = v === 'res';
    $('vwRes').classList.toggle('on', v === 'res'); $('vwCrop').classList.toggle('on', v !== 'res'); S.dirty = true;
  };

  // ---------- перетягування кадру ----------
  function initCropDrag() {
    var cv = $('cropView'), drag = null;
    cv.addEventListener('pointerdown', function (e) {
      var it = TG.cur(); if (!it) return;
      var b = cv.getBoundingClientRect(), fx = (e.clientX - b.left) / b.width, fy = (e.clientY - b.top) / b.height;
      if (S.pick === 'bg' && S.cropSrc) {
        var px = Math.min(S.cropSrc.width - 1, Math.floor(fx * S.cropSrc.width)), py = Math.min(S.cropSrc.height - 1, Math.floor(fy * S.cropSrc.height)), d = S.cropSrc.data, i = (py * S.cropSrc.width + px) * 4;
        var hx = function (v) { return ('0' + v.toString(16)).slice(-2); };
        it.o.bg.color = '#' + hx(d[i]) + hx(d[i + 1]) + hx(d[i + 2]); if (it.o.bg.mode === 'none') it.o.bg.mode = 'edge';
        S.pick = null; TG.hooks.forEach(function (h) { h('sync'); }); S.dirty = true; return;
      }
      if (S.pick === 'obj') { var cb = S.pickCb; S.pick = null; S.pickCb = null; S.dirty = true; if (cb) cb(fx, fy); return; }
      drag = { x: e.clientX, y: e.clientY, cx: it.o.cx, cy: it.o.cy, w: b.width, h: b.height }; cv.setPointerCapture(e.pointerId);
    });
    cv.addEventListener('pointermove', function (e) {
      if (!drag) return; var it = TG.cur();
      it.o.cx = C.clamp(drag.cx + (e.clientX - drag.x) / drag.w, 0, 1); it.o.cy = C.clamp(drag.cy + (e.clientY - drag.y) / drag.h, 0, 1);
      TG.hooks.forEach(function (h) { h('sync'); }); S.dirty = true;
    });
    cv.addEventListener('pointerup', function () { drag = null; });
    cv.addEventListener('wheel', function (e) {
      var it = TG.cur(); if (!it) return; e.preventDefault();
      it.o.zoom = C.clamp(it.o.zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08), 1, 6);
      TG.hooks.forEach(function (h) { h('sync'); }); S.dirty = true;
    }, { passive: false });
  }
  TG.startPick = function (what, cb) { S.pick = what; S.pickCb = cb || null; TG.setView('crop'); S.dirty = true; };

  // ---------- старт ----------
  document.addEventListener('DOMContentLoaded', function () {
    $('btnAdd').addEventListener('click', function () { $('fileIn').click(); });
    $('btnAdd2').addEventListener('click', function () { $('fileIn').click(); });
    $('fileIn').addEventListener('change', function (e) { TG.addFiles(e.target.files); e.target.value = ''; });
    var w = $('work');
    ['dragenter', 'dragover'].forEach(function (ev) { w.addEventListener(ev, function (e) { e.preventDefault(); w.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (ev) { w.addEventListener(ev, function (e) { e.preventDefault(); w.classList.remove('over'); }); });
    w.addEventListener('drop', function (e) { if (e.dataTransfer && e.dataTransfer.files.length) TG.addFiles(e.dataTransfer.files); });
    $('vwRes').addEventListener('click', function () { S.pick = null; TG.setView('res'); });
    $('vwCrop').addEventListener('click', function () { TG.setView('crop'); });
    $('btnPlay').addEventListener('click', function () { S.playing = !S.playing; $('btnPlay').textContent = S.playing ? '⏸' : '▶'; if (S.playing) S.t0 = performance.now() - S.idx * 1000 / (TG.cur() ? TG.cur().o.fps : 30); });
    document.querySelectorAll('[data-bgv]').forEach(function (b) {
      b.addEventListener('click', function () {
        document.querySelectorAll('[data-bgv]').forEach(function (x) { x.classList.toggle('on', x === b); });
        var bx = $('vcbox'); bx.classList.remove('bg-checker', 'bg-dark', 'bg-light'); bx.classList.add('bg-' + b.dataset.bgv);
      });
    });
    document.addEventListener('keydown', function (e) {
      if (/INPUT|SELECT|TEXTAREA/.test((e.target || {}).tagName || '')) return;
      if (e.code === 'Space') { e.preventDefault(); $('btnPlay').click(); }
      else if (!S.playing && (e.code === 'ArrowRight' || e.code === 'ArrowLeft') && S.plan.length) { S.idx = (S.idx + (e.code === 'ArrowRight' ? 1 : S.plan.length - 1)) % S.plan.length; S.dirty = true; }
    });
    initCropDrag();
    if (ZB) ZB.onPanel = function (p) { if (S.pick) S.pick = null; if (p === 'frame' || p === 'track') TG.setView('crop'); else TG.setView('res'); TG.hooks.forEach(function (h) { h('panel'); }); };
    TG.setView('res');
    requestAnimationFrame(tick);
  });
})();
