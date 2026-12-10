// Апскейлер: прості алгоритми без нейромереж (потоковий ресемплер nearest/bicubic/Lanczos, різкість по яскравості, краєзберігаюче згладжування).
// Усе працює рядками, без великих проміжних масивів: пам'ять мала навіть для десятків мегапікселів. Піксель: RGBA Uint8ClampedArray, без попереднього множення.
(function (root) {
  function sinc(x) { if (x === 0) return 1; x *= Math.PI; return Math.sin(x) / x; }
  var KERNELS = {
    nearest: { r: 0.5, f: function (x) { return Math.abs(x) < 0.5 ? 1 : 0; } },
    bilinear: { r: 1, f: function (x) { x = Math.abs(x); return x < 1 ? 1 - x : 0; } },
    bicubic: { r: 2, f: function (x) { x = Math.abs(x); return x < 1 ? 1.5 * x * x * x - 2.5 * x * x + 1 : x < 2 ? -0.5 * x * x * x + 2.5 * x * x - 4 * x + 2 : 0; } }, // Catmull-Rom
    lanczos: { r: 3, f: function (x) { x = Math.abs(x); return x < 3 ? sinc(x) * sinc(x / 3) : 0; } }
  };

  // Ваги для однієї осі: для кожного вихідного індексу початок, кількість і нормовані ваги. При зменшенні ядро розтягується (як у зображеннях без муару).
  function weights(sn, on, kernel) {
    var K = KERNELS[kernel] || KERNELS.lanczos, scale = sn / on, fs = Math.max(1, scale), sup = K.r * fs, taps = Math.ceil(sup * 2) + 2;
    var start = new Int32Array(on), cnt = new Int32Array(on), w = new Float32Array(on * taps);
    for (var i = 0; i < on; i++) {
      var c = (i + 0.5) * scale - 0.5, a, b;
      if (kernel === 'nearest') { a = b = Math.min(sn - 1, Math.max(0, Math.floor((i + 0.5) * scale))); }
      else { a = Math.max(0, Math.ceil(c - sup)); b = Math.min(sn - 1, Math.floor(c + sup)); }
      if (b < a) { a = b = Math.min(sn - 1, Math.max(0, Math.round(c))); }
      var sum = 0, n = b - a + 1;
      for (var j = 0; j < n; j++) { var v = kernel === 'nearest' ? 1 : K.f((a + j - c) / fs); w[i * taps + j] = v; sum += v; }
      if (!sum) { w[i * taps] = 1; sum = 1; n = 1; }
      for (j = 0; j < n; j++) w[i * taps + j] /= sum;
      start[i] = a; cnt[i] = n;
    }
    return { start: start, cnt: cnt, w: w, taps: taps };
  }

  // Потоковий ресемплер: rowFn(y) повертає рядок джерела (RGBA, довжина sw*4; може бути Promise), row(y, out) пише вихідний рядок y (викликати по зростанню y).
  // opaque=true пропускає роботу з прозорістю. Кеш горизонтально обчислених рядків тримає лише вікно, потрібне вертикальному ядру.
  function Resizer(rowFn, sw, sh, ow, oh, kernel, opaque) {
    this.rowFn = rowFn; this.sw = sw; this.sh = sh; this.ow = ow; this.oh = oh; this.kernel = kernel; this.opaque = !!opaque;
    this.wx = weights(sw, ow, kernel); this.wy = weights(sh, oh, kernel);
    this.cache = {}; this.acc = new Float32Array(ow * 4);
    this.same = sw === ow && sh === oh;
  }
  Resizer.prototype.hrow = async function (r) {
    var c = this.cache[r]; if (c) return c;
    var src = this.rowFn(r); if (src && src.then) src = await src;
    var ow = this.ow, sw = this.sw, wx = this.wx, out = new Float32Array(ow * 4), op = this.opaque, st = wx.start, cn = wx.cnt, W = wx.w, T = wx.taps;
    for (var x = 0; x < ow; x++) {
      var a = st[x], n = cn[x], r0 = 0, g0 = 0, b0 = 0, a0 = 0, p = x * T;
      if (op) { for (var j = 0; j < n; j++) { var wt = W[p + j], q = (a + j) * 4; r0 += wt * src[q]; g0 += wt * src[q + 1]; b0 += wt * src[q + 2]; } a0 = 255; }
      else { for (j = 0; j < n; j++) { wt = W[p + j]; q = (a + j) * 4; var al = src[q + 3] * wt; r0 += al * src[q]; g0 += al * src[q + 1]; b0 += al * src[q + 2]; a0 += al; } }
      out[x * 4] = r0; out[x * 4 + 1] = g0; out[x * 4 + 2] = b0; out[x * 4 + 3] = a0;
    }
    this.cache[r] = out; return out;
  };
  Resizer.prototype.row = async function (y, out) {
    var wy = this.wy, a = wy.start[y], n = wy.cnt[y], p = y * wy.taps, ow = this.ow, acc = this.acc, i;
    if (this.same) { var s = this.rowFn(y); if (s && s.then) s = await s; out.set(s.subarray ? s.subarray(0, ow * 4) : s); return; }
    for (var k in this.cache) if (+k < a) delete this.cache[k];
    var rows = []; for (var j = 0; j < n; j++) rows.push(await this.hrow(a + j));
    acc.fill(0);
    for (j = 0; j < n; j++) { var wt = wy.w[p + j], hr = rows[j]; if (wt === 0) continue; for (i = 0; i < acc.length; i++) acc[i] += wt * hr[i]; }
    if (this.opaque) { for (i = 0; i < ow; i++) { out[i * 4] = acc[i * 4]; out[i * 4 + 1] = acc[i * 4 + 1]; out[i * 4 + 2] = acc[i * 4 + 2]; out[i * 4 + 3] = 255; } }
    else { for (i = 0; i < ow; i++) { var al = acc[i * 4 + 3]; if (al > 0.5) { var f = 1 / al; out[i * 4] = acc[i * 4] * f; out[i * 4 + 1] = acc[i * 4 + 1] * f; out[i * 4 + 2] = acc[i * 4 + 2] * f; out[i * 4 + 3] = al + 0.5; } else { out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = out[i * 4 + 3] = 0; } } }
  };

  // Чи всі пікселі непрозорі.
  function isOpaque(data) { for (var i = 3; i < data.length; i += 4) if (data[i] !== 255) return false; return true; }

  // Рядки зображення як джерело для ресемплера.
  function imageRows(img) { var w = img.width, d = img.data; return function (y) { return d.subarray(y * w * 4, (y + 1) * w * 4); }; }

  // Масштабування цілого зображення. opts: {opaque, onRow(y)}.
  async function resize(img, ow, oh, kernel, opts) {
    opts = opts || {};
    var rs = new Resizer(imageRows(img), img.width, img.height, ow, oh, kernel, opts.opaque !== undefined ? opts.opaque : isOpaque(img.data));
    var out = new Uint8ClampedArray(ow * oh * 4), line = new Uint8ClampedArray(ow * 4);
    for (var y = 0; y < oh; y++) {
      await rs.row(y, line); out.set(line, y * ow * 4);
      if (opts.onRow && (y & 63) === 63) await opts.onRow(y);
    }
    return { width: ow, height: oh, data: out };
  }

  // Різкість по яскравості (unsharp mask): amount 0..1.5, radius у пікселях (box-розмиття). Змінює data на місці, рядок за рядком.
  function sharpen(data, w, h, amount, radius) {
    if (!(amount > 0)) return;
    var r = Math.max(1, Math.round(radius || 1)), n = 2 * r + 1, queue = [], col = new Float32Array(w), tmp = new Float32Array(w), i, x;
    function hblur(y) {
      y = Math.min(h - 1, Math.max(0, y)); var o = y * w * 4;
      for (x = 0; x < w; x++) tmp[x] = 0.299 * data[o + x * 4] + 0.587 * data[o + x * 4 + 1] + 0.114 * data[o + x * 4 + 2];
      var dst = new Float32Array(w), s = 0;
      for (x = -r; x <= r; x++) s += tmp[Math.min(w - 1, Math.max(0, x))];
      for (x = 0; x < w; x++) { dst[x] = s / n; s += tmp[Math.min(w - 1, x + r + 1)] - tmp[Math.max(0, x - r)]; }
      return dst;
    }
    for (var j = -r; j <= r; j++) { var hb = hblur(j); queue.push(hb); for (i = 0; i < w; i++) col[i] += hb[i]; }
    for (var y = 0; y < h; y++) {
      var o2 = y * w * 4;
      for (x = 0; x < w; x++) {
        var p = o2 + x * 4, Y = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2], d = (Y - col[x] / n) * amount;
        if (data[p + 3] === 0) continue;
        data[p] += d; data[p + 1] += d; data[p + 2] += d;
      }
      // зсув вікна на рядок вниз (рядки нижче ще не змінені)
      var old = queue.shift(), nw = hblur(y + r + 1); queue.push(nw);
      for (i = 0; i < w; i++) col[i] += nw[i] - old[i];
    }
  }

  // Краєзберігаюче згладжування (білатеральний фільтр): прибирає шум, блочність JPEG і «комарів», не розмиваючи контури.
  // radius 1..2; sigma: допустима різниця кольору (більше = сильніше). Змінює data на місці; прозорість не чіпає.
  function bilateral(data, w, h, radius, sigma) {
    if (!(sigma > 0)) return;
    var r = radius, n = 2 * r + 1, lut = new Float32Array(766), sp = [], dx, dy, i;
    for (i = 0; i < 766; i++) { var d = i / 3; lut[i] = Math.exp(-(d * d) / (2 * sigma * sigma)); }
    for (dy = -r; dy <= r; dy++) { sp[dy + r] = []; for (dx = -r; dx <= r; dx++) sp[dy + r][dx + r] = Math.exp(-(dx * dx + dy * dy) / (2 * (r * 0.75 + 0.25) * (r * 0.75 + 0.25))); }
    function copyRow(y) { y = Math.min(h - 1, Math.max(0, y)); return data.slice(y * w * 4, (y + 1) * w * 4); }
    var q = []; for (dy = -r; dy <= r; dy++) q.push(copyRow(dy));
    for (var y = 0; y < h; y++) {
      var o = y * w * 4;
      for (var x = 0; x < w; x++) {
        var c = q[r], p = x * 4, cr = c[p], cg = c[p + 1], cb = c[p + 2], sr = 0, sg = 0, sb = 0, sw = 0;
        for (dy = 0; dy < n; dy++) {
          var row = q[dy], spr = sp[dy];
          for (dx = -r; dx <= r; dx++) {
            var xx = x + dx; xx = xx < 0 ? 0 : xx >= w ? w - 1 : xx; var pp = xx * 4;
            var df = Math.abs(row[pp] - cr) + Math.abs(row[pp + 1] - cg) + Math.abs(row[pp + 2] - cb), wt = spr[dx + r] * lut[df];
            sr += wt * row[pp]; sg += wt * row[pp + 1]; sb += wt * row[pp + 2]; sw += wt;
          }
        }
        data[o + p] = sr / sw; data[o + p + 1] = sg / sw; data[o + p + 2] = sb / sw;
      }
      q.shift(); q.push(copyRow(y + r + 1));
    }
  }

  // Рівні очищення: denoise 0..3 і deblock 0..3 (прибирання JPEG). Повертає true, якщо щось змінено.
  function cleanup(img, denoise, deblock) {
    var did = false;
    if (deblock > 0) { bilateral(img.data, img.width, img.height, 2, [0, 14, 24, 36][deblock]); did = true; }
    if (denoise > 0) { bilateral(img.data, img.width, img.height, 1, [0, 10, 18, 28][denoise]); did = true; }
    return did;
  }

  root.UpResample = { KERNELS: KERNELS, weights: weights, Resizer: Resizer, isOpaque: isOpaque, imageRows: imageRows, resize: resize, sharpen: sharpen, bilateral: bilateral, cleanup: cleanup };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.UpResample;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
