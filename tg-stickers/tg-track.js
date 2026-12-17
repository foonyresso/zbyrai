// Telegram-стікери: простий трекер об'єкта (зіставлення шаблону за сумою відхилень на сірих зменшених кадрах). Без DOM.
(function (root) {
  // frames: [{d: Uint8Array сірих пікселів, w, h}], (x0, y0) — центр об'єкта в пікселях першого кадру, r — півсторона шаблону, R — радіус пошуку.
  // Повертає [{x, y}] у пікселях для кожного кадру.
  function track(frames, x0, y0, r, R) {
    r = r || 8; R = R || 12;
    var out = [], w = frames[0].w, h = frames[0].h, S = 2 * r + 1;
    var tpl = new Float32Array(S * S);
    function grab(f, cx, cy, dst) { for (var j = 0; j < S; j++) for (var i = 0; i < S; i++) dst[j * S + i] = f.d[Math.min(h - 1, Math.max(0, cy - r + j)) * w + Math.min(w - 1, Math.max(0, cx - r + i))]; }
    var cx = Math.round(x0), cy = Math.round(y0), vx = 0, vy = 0, patch = new Float32Array(S * S);
    grab(frames[0], cx, cy, tpl); out.push({ x: cx, y: cy });
    for (var k = 1; k < frames.length; k++) {
      var f = frames[k], px = cx + vx, py = cy + vy, best = Infinity, bx = px, by = py;
      for (var dy = -R; dy <= R; dy++) for (var dx = -R; dx <= R; dx++) {
        var tx = Math.round(px + dx), ty = Math.round(py + dy);
        if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
        var s = 0;
        for (var j = 0; j < S && s < best; j += 2) for (var i = 0; i < S; i += 2) {
          var yy = Math.min(h - 1, Math.max(0, ty - r + j)), xx = Math.min(w - 1, Math.max(0, tx - r + i));
          s += Math.abs(f.d[yy * w + xx] - tpl[j * S + i]);
        }
        s += (Math.abs(dx) + Math.abs(dy)) * 0.5; // легке тяжіння до передбаченого місця
        if (s < best) { best = s; bx = tx; by = ty; }
      }
      vx = (bx - cx) * 0.5; vy = (by - cy) * 0.5; cx = bx; cy = by;
      grab(f, cx, cy, patch);
      for (var q = 0; q < tpl.length; q++) tpl[q] = tpl[q] * 0.85 + patch[q] * 0.15; // шаблон повільно оновлюється
      out.push({ x: cx, y: cy });
    }
    return out;
  }
  root.TGTrack = { track: track };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.TGTrack;
})(typeof window !== 'undefined' ? window : globalThis);
