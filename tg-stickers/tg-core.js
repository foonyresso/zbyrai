// Telegram-стікери: чиста логіка без DOM (ліміти, розміри, кадрування, план кадрів циклу, підбір якості, пошук петлі, імена файлів).
(function (root) {
  var LIM = { videoBytes: 256 * 1024, imageBytes: 512 * 1024, maxSec: 3, side: 512, maxFps: 30 };
  var RATIOS = [['1:1', 1, 1], ['16:9', 16, 9], ['9:16', 9, 16], ['4:3', 4, 3], ['3:4', 3, 4], ['3:2', 3, 2], ['2:3', 2, 3]].map(function (r) { return { id: r[0], w: r[1], h: r[2] }; });
  var clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };

  // Розмір результату: довша сторона рівно 512, обидві парні (VP9 yuv420 цього вимагає).
  function outSize(rw, rh) {
    var k = LIM.side / Math.max(rw, rh);
    var ev = function (v) { return Math.max(2, Math.min(LIM.side, Math.round(v / 2) * 2)); };
    return { w: ev(rw * k), h: ev(rh * k) };
  }

  // Рамка кадрування в пікселях відео: центр (cx, cy у частках 0..1), zoom ≥ 1 наближає (1 = найбільша рамка потрібних пропорцій).
  function cropRect(vw, vh, ratio, zoom, cx, cy) {
    var w, h;
    if (vw / vh > ratio) { h = vh; w = vh * ratio; } else { w = vw; h = vw / ratio; }
    var z = Math.max(1, zoom || 1); w /= z; h /= z;
    return { x: clamp(cx * vw - w / 2, 0, vw - w), y: clamp(cy * vh - h / 2, 0, vh - h), w: w, h: h };
  }

  // Скільки секунд оригіналу потрібно для результату (кросфейд бере додатковий хвіст).
  function spanSec(o) {
    if (o.mode === 'pingpong') return o.dur / 2 * o.speed;
    return (o.dur + (o.mode === 'normal' ? o.xfade || 0 : 0)) * o.speed;
  }

  // Виправляє довжину, швидкість, початок і кросфейд, щоб усе вкладалось у відео й у 3 секунди.
  function fitClip(o, vdur) {
    var r = { start: o.start, dur: o.dur, speed: clamp(o.speed, 0.25, 4), mode: o.mode, xfade: o.xfade || 0, fps: clamp(Math.round(o.fps), 5, LIM.maxFps) };
    r.dur = clamp(r.dur, 0.2, LIM.maxSec);
    if (r.mode !== 'normal') r.xfade = 0;
    r.xfade = clamp(r.xfade, 0, Math.min(r.dur * 0.9, 1.5));
    if (vdur > 0) {
      var maxDur = vdur / r.speed; if (r.mode === 'pingpong') maxDur *= 2;
      if (r.dur > maxDur) { r.dur = Math.max(0.2, maxDur); r.xfade = 0; }
      var sp = spanSec(r);
      if (sp > vdur) { r.xfade = Math.max(0, r.xfade - (sp - vdur) / r.speed); sp = spanSec(r); }
      r.start = clamp(r.start, 0, Math.max(0, vdur - sp));
    } else r.start = Math.max(0, r.start);
    r.dur = Math.round(r.dur * 100) / 100; r.start = Math.round(r.start * 100) / 100; r.xfade = Math.round(r.xfade * 100) / 100;
    return r;
  }

  // План кадрів результату: [{t, t2, w2}]: час у відео, час другого кадру для змішування й вага другого (0 = без змішування).
  function framePlan(o) {
    var n = Math.max(1, Math.round(o.dur * o.fps)), dt = 1 / o.fps, out = [], i;
    for (i = 0; i < n; i++) {
      var u = i * dt, t, t2 = 0, w2 = 0;
      if (o.mode === 'reverse') t = o.start + Math.max(0, o.dur - dt - u) * o.speed;
      else if (o.mode === 'pingpong') { var half = o.dur / 2, s = u < half ? u : o.dur - u; t = o.start + s * o.speed; }
      else {
        t = o.start + u * o.speed;
        if (o.xfade > 0 && u < o.xfade) { w2 = 1 - u / o.xfade; t2 = o.start + (o.dur + u) * o.speed; }
      }
      out.push({ t: t, t2: t2, w2: w2 });
    }
    return out;
  }

  function meanAbsDiff(a, b) {
    var s = 0, n = Math.min(a.length, b.length);
    for (var i = 0; i < n; i++) s += Math.abs(a[i] - b[i]);
    return n ? s / n : 0;
  }
  // Шов циклу: різниця між останнім і першим кадром порівняно з типовою різницею сусідніх кадрів.
  function seamRatio(frames) {
    var n = frames.length; if (n < 3) return 1;
    var cons = 0, i;
    for (i = 1; i < n; i++) cons += meanAbsDiff(frames[i - 1], frames[i]);
    cons = cons / (n - 1);
    return meanAbsDiff(frames[n - 1], frames[0]) / (cons + 0.5);
  }
  function seamLabel(r) { return r < 1.6 ? ['ідеально', 'ok'] : r < 3 ? ['добре', 'ok'] : r < 6 ? ['помітний стик', 'warn'] : ['різкий стик', 'bad']; }

  // Пошук найкращого початку для петлі довжиною durFrames: перший кадр має бути схожий на кадр одразу після останнього. grays: масив однакових Uint8Array.
  function bestLoopStarts(grays, durFrames, top) {
    var n = grays.length, res = [], s;
    for (s = 0; s + durFrames < n; s++) res.push({ s: s, score: meanAbsDiff(grays[s], grays[s + durFrames]) + 0.35 * meanAbsDiff(grays[s + durFrames - 1], grays[s]) });
    res.sort(function (a, b) { return a.score - b.score; });
    var pick = [];
    for (var i = 0; i < res.length && pick.length < (top || 3); i++) {
      if (pick.every(function (p) { return Math.abs(p.s - res[i].s) >= Math.max(2, durFrames / 3); })) pick.push(res[i]);
    }
    return pick;
  }

  // Підбір бітрейту під ліміт: наступна спроба за результатом попередньої.
  function startKbps(targetBytes, dur) { return Math.max(20, Math.round(targetBytes * 8 * 0.9 / dur / 1000)); }
  function nextKbps(kbps, size, target) { return Math.max(12, Math.floor(kbps * (target * 0.93 / size))); }
  var WEBP_Q = [0.95, 0.9, 0.82, 0.74, 0.66, 0.58, 0.5, 0.4, 0.3, 0.2];

  function safeName(s) { return (String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '').replace(/\s+/g, '_').slice(0, 40)) || 'pack'; }
  function fileName(pack, idx, ext) { return safeName(pack) + '_' + String(idx + 1).padStart(2, '0') + '.' + ext; }

  // Положення об'єкта за часом із траси [{t, x, y}] (лінійна інтерполяція).
  function trackAt(pts, t) {
    if (!pts || !pts.length) return null;
    if (t <= pts[0].t) return { x: pts[0].x, y: pts[0].y };
    var last = pts[pts.length - 1]; if (t >= last.t) return { x: last.x, y: last.y };
    for (var i = 1; i < pts.length; i++) if (pts[i].t >= t) {
      var a = pts[i - 1], b = pts[i], k = (t - a.t) / (b.t - a.t || 1);
      return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
    }
    return { x: last.x, y: last.y };
  }
  function smoothPts(pts, win) {
    if (win < 1) return pts.slice();
    return pts.map(function (p, i) {
      var sx = 0, sy = 0, c = 0;
      for (var j = Math.max(0, i - win); j <= Math.min(pts.length - 1, i + win); j++) { sx += pts[j].x; sy += pts[j].y; c++; }
      return { t: p.t, x: sx / c, y: sy / c };
    });
  }

  // Параметри стікера за замовчуванням.
  function defaults() {
    return {
      ratio: '1:1', ra: 1, rb: 1, zoom: 1, cx: 0.5, cy: 0.5, mirror: false,
      start: 0, dur: 3, speed: 1, mode: 'normal', xfade: 0, fps: 30,
      outline: { on: false, color: '#ffffff', w: 8 }, radius: 0, shadow: false, fill: '',
      bg: { mode: 'none', color: '#00ff00', tol: 30, soft: 15 },
      filt: { bright: 100, contrast: 100, sat: 100, hue: 0 },
      texts: [0, 1].map(function () { return { text: '', font: 'Impact, "Arial Black", sans-serif', size: 18, color: '#ffffff', stroke: '#000000', sw: 6, pos: 'bottom', x: 50, anim: 'none' }; }),
      track: null, trackSmooth: 3, emoji: '😀'
    };
  }

  root.TGCore = { LIM: LIM, RATIOS: RATIOS, outSize: outSize, cropRect: cropRect, spanSec: spanSec, fitClip: fitClip, framePlan: framePlan, meanAbsDiff: meanAbsDiff, seamRatio: seamRatio, seamLabel: seamLabel, bestLoopStarts: bestLoopStarts, startKbps: startKbps, nextKbps: nextKbps, WEBP_Q: WEBP_Q, safeName: safeName, fileName: fileName, trackAt: trackAt, smoothPts: smoothPts, defaults: defaults, clamp: clamp };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.TGCore;
})(typeof window !== 'undefined' ? window : globalThis);
