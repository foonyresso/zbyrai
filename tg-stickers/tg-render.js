// Telegram-стікери: малювання одного кадру стікера на canvas (кроп, фільтри, видалення фону, обводка, тінь, текст).
(function (root) {
  var ECHO = ', "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';

  function mk(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  function hexRgb(h) { var m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(h || ''); return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [0, 255, 0]; }

  function filterStr(f) {
    if (!f || (f.bright === 100 && f.contrast === 100 && f.sat === 100 && !f.hue)) return 'none';
    return 'brightness(' + f.bright + '%) contrast(' + f.contrast + '%) saturate(' + f.sat + '%) hue-rotate(' + f.hue + 'deg)';
  }

  // Видалення фону за кольором: «key» прибирає колір усюди, «edge» лише зв'язану з краями область.
  function removeBg(cv, bg) {
    var w = cv.width, h = cv.height, ctx = cv.getContext('2d', { willReadFrequently: true }), im = ctx.getImageData(0, 0, w, h), d = im.data;
    var k = hexRgb(bg.color), thr = bg.tol * 1.8, soft = Math.max(1, bg.soft * 1.8), n = w * h;
    function dist(i) { var dr = d[i] - k[0], dg = d[i + 1] - k[1], db = d[i + 2] - k[2]; return Math.sqrt(dr * dr + dg * dg + db * db) / 1.732; }
    function setA(p, dd) { var a = dd <= thr ? 0 : Math.min(1, (dd - thr) / soft); d[p * 4 + 3] = Math.round(d[p * 4 + 3] * a); }
    if (bg.mode === 'key') { for (var p = 0; p < n; p++) { var dd = dist(p * 4); if (dd < thr + soft) setA(p, dd); } }
    else {
      var seen = new Uint8Array(n), st = new Int32Array(n), sp = 0;
      var push = function (p) { if (!seen[p] && dist(p * 4) < thr + soft) { seen[p] = 1; st[sp++] = p; } };
      for (var x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
      for (var y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
      while (sp) {
        var q = st[--sp], qx = q % w;
        setA(q, dist(q * 4));
        if (qx > 0) push(q - 1); if (qx < w - 1) push(q + 1); if (q >= w) push(q - w); if (q < n - w) push(q + w);
      }
    }
    ctx.putImageData(im, 0, 0);
  }

  function drawText(ctx, w, h, t, u) {
    if (!t || !t.text) return;
    var lines = t.text.split('\n'), px = Math.max(8, h * t.size / 100), ph = 2 * Math.PI * u, dx = 0, dy = 0, sc = 1;
    if (t.anim === 'pulse') sc = 1 + 0.1 * Math.sin(ph);
    else if (t.anim === 'bounce') dy = -Math.abs(Math.sin(ph / 2)) * h * 0.04;
    else if (t.anim === 'shake') { dx = Math.sin(ph * 3) * w * 0.012; dy = Math.cos(ph * 4) * h * 0.008; }
    else if (t.anim === 'wave') dy = Math.sin(ph) * h * 0.02;
    ctx.save();
    ctx.font = 'bold ' + px + 'px ' + t.font + ECHO; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    var maxW = 0; lines.forEach(function (l) { maxW = Math.max(maxW, ctx.measureText(l).width); });
    var lim = w * 0.94; if (maxW > lim) { px = px * lim / maxW; ctx.font = 'bold ' + px + 'px ' + t.font + ECHO; }
    var lh = px * 1.12, total = lh * lines.length, pad = px * 0.6 + t.sw;
    var cy = t.pos === 'top' ? pad + total / 2 : t.pos === 'middle' ? h / 2 : h - pad - total / 2;
    ctx.translate(w * t.x / 100 + dx, cy + dy); ctx.scale(sc, sc);
    lines.forEach(function (l, i) {
      var y = (i - (lines.length - 1) / 2) * lh;
      if (t.sw > 0) { ctx.lineWidth = t.sw * 2; ctx.strokeStyle = t.stroke; ctx.strokeText(l, 0, y); }
      ctx.fillStyle = t.color; ctx.fillText(l, 0, y);
    });
    ctx.restore();
  }

  // Малює кадр у cv. A, B: {img, r:{x,y,w,h}} (B — другий кадр для кросфейду з вагою w2), o — параметри, u — частка циклу 0..1 (для рухомого тексту).
  function compose(cv, A, B, w2, o, u) {
    var w = cv.width, h = cv.height, ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, w, h);
    if (o.fill) { ctx.fillStyle = o.fill; ctx.fillRect(0, 0, w, h); }
    var ow = o.outline && o.outline.on ? o.outline.w : 0, room = ow + (o.shadow ? 10 : 0);
    var s = room ? (Math.min(w, h) - 2 * room) / Math.min(w, h) : 1, cw = Math.max(2, Math.round(w * s)), ch = Math.max(2, Math.round(h * s));
    var T = mk(cw, ch), tc = T.getContext('2d', { willReadFrequently: true });
    tc.save();
    if (o.radius > 0) {
      var rr = Math.min(cw, ch) / 2 * o.radius / 100; tc.beginPath();
      if (tc.roundRect) tc.roundRect(0, 0, cw, ch, rr); else tc.rect(0, 0, cw, ch);
      tc.clip();
    }
    var fs = filterStr(o.filt); if (fs !== 'none' && 'filter' in tc) tc.filter = fs;
    if (o.mirror) { tc.translate(cw, 0); tc.scale(-1, 1); }
    function put(L) { if (L && L.img) tc.drawImage(L.img, L.r.x, L.r.y, L.r.w, L.r.h, 0, 0, cw, ch); }
    if (w2 > 0 && B) { put(B); tc.globalAlpha = 1 - w2; put(A); tc.globalAlpha = 1; } else put(A);
    tc.restore();
    if (o.bg && o.bg.mode !== 'none') removeBg(T, o.bg);
    var ox = (w - cw) / 2, oy = (h - ch) / 2;
    ctx.save();
    if (o.shadow) { ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 3; }
    if (ow > 0) {
      var S = mk(w, h), sc = S.getContext('2d');
      for (var k = 0; k < 36; k++) { var a = k / 36 * 2 * Math.PI; sc.drawImage(T, ox + Math.cos(a) * ow, oy + Math.sin(a) * ow); }
      sc.globalCompositeOperation = 'source-in'; sc.fillStyle = o.outline.color; sc.fillRect(0, 0, w, h);
      ctx.drawImage(S, 0, 0);
      ctx.shadowColor = 'transparent';
    }
    ctx.drawImage(T, ox, oy);
    ctx.restore();
    (o.texts || []).forEach(function (t) { drawText(ctx, w, h, t, u || 0); });
    return cv;
  }

  // Сірий зменшений відбиток кадру для порівняння (шов, пошук петлі, трекер).
  function gray(img, sw, sh, W) {
    var H = Math.max(2, Math.round(W * sh / sw)), c = mk(W, H), x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0, sw, sh, 0, 0, W, H);
    var d = x.getImageData(0, 0, W, H).data, g = new Uint8Array(W * H);
    for (var i = 0; i < g.length; i++) g[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8;
    return { d: g, w: W, h: H };
  }

  root.TGRender = { compose: compose, gray: gray, mk: mk, hexRgb: hexRgb, removeBg: removeBg };
})(window);
