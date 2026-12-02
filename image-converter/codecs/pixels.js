// Кодеки: спільні дії над пікселями {width,height,data RGBA}: зменшення «площею» (з урахуванням прозорості), розміщення на прозорому полотні, перевірка прозорості.
(function (root) {
  // Зменшення/збільшення до w×h усередненням площі; колір усереднюється з вагою прозорості.
  function resize(img, w, h) {
    var sw = img.width, sh = img.height, s = img.data;
    if (sw === w && sh === h) return { width: w, height: h, data: new Uint8ClampedArray(s) };
    var tmp = new Float32Array(w * sh * 4), x, y, rx = sw / w, ry = sh / h;
    // горизонтальний прохід: зберігаємо колір*альфа/255 і альфу
    for (x = 0; x < w; x++) {
      var a0 = x * rx, a1 = (x + 1) * rx, i0 = Math.floor(a0), i1 = Math.min(sw - 1, Math.ceil(a1) - 1);
      for (y = 0; y < sh; y++) {
        var r = 0, g = 0, b = 0, al = 0, wt = 0;
        for (var i = i0; i <= i1; i++) {
          var wi = Math.min(a1, i + 1) - Math.max(a0, i), p = (y * sw + i) * 4, a = s[p + 3] / 255 * wi;
          r += s[p] * a; g += s[p + 1] * a; b += s[p + 2] * a; al += a; wt += wi;
        }
        var o = (y * w + x) * 4; tmp[o] = r / wt; tmp[o + 1] = g / wt; tmp[o + 2] = b / wt; tmp[o + 3] = al / wt;
      }
    }
    var out = new Uint8ClampedArray(w * h * 4);
    for (y = 0; y < h; y++) {
      var b0 = y * ry, b1 = (y + 1) * ry, j0 = Math.floor(b0), j1 = Math.min(sh - 1, Math.ceil(b1) - 1);
      for (x = 0; x < w; x++) {
        var R = 0, G = 0, B = 0, A = 0, W = 0;
        for (var j = j0; j <= j1; j++) { var wj = Math.min(b1, j + 1) - Math.max(b0, j), q = (j * w + x) * 4; R += tmp[q] * wj; G += tmp[q + 1] * wj; B += tmp[q + 2] * wj; A += tmp[q + 3] * wj; W += wj; }
        var oo = (y * w + x) * 4; R /= W; G /= W; B /= W; A /= W;
        if (A > 0.0001) { out[oo] = R / A; out[oo + 1] = G / A; out[oo + 2] = B / A; }
        out[oo + 3] = A * 255 + 0.5;
      }
    }
    return { width: w, height: h, data: out };
  }

  // Вписує зображення в квадрат/прямокутник cw×ch по центру на прозорому тлі (зі збереженням пропорцій).
  function fit(img, cw, ch) {
    var k = Math.min(cw / img.width, ch / img.height), w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
    var r = resize(img, w, h), out = new Uint8ClampedArray(cw * ch * 4), ox = (cw - w) >> 1, oy = (ch - h) >> 1;
    for (var y = 0; y < h; y++) out.set(r.data.subarray(y * w * 4, (y + 1) * w * 4), ((oy + y) * cw + ox) * 4);
    return { width: cw, height: ch, data: out };
  }
  function hasAlpha(img) { var d = img.data; for (var i = 3; i < d.length; i += 4) if (d[i] !== 255) return true; return false; }
  function isGray(img) { var d = img.data; for (var i = 0; i < d.length; i += 4) if (d[i] !== d[i + 1] || d[i] !== d[i + 2]) return false; return true; }
  function luma(r, g, b) { return (r * 54 + g * 183 + b * 19 + 128) >> 8; }

  // Лінійні дробові значення (Float32Array, канали по ch на піксель: 1, 3 або 4) → 8-бітний sRGB. Якщо яскравіші за 1 (HDR), усе масштабується так, щоб 99-й відсоток яскравості дорівнював 1.
  function tonemap(f, w, h, ch) {
    var n = w * h, i, k, lum = new Float32Array(n), cnt = 0, scale = 1;
    for (i = 0; i < n; i++) { var r = f[i * ch], g = ch >= 3 ? f[i * ch + 1] : r, b = ch >= 3 ? f[i * ch + 2] : r, l = 0.2126 * r + 0.7152 * g + 0.0722 * b; lum[i] = l === l ? l : 0; if (l > 0) cnt++; }
    if (cnt) {
      var step = Math.max(1, Math.floor(n / 50000)), sample = []; for (i = 0; i < n; i += step) sample.push(lum[i]);
      sample.sort(function (a, b) { return a - b; });
      var p99 = sample[Math.min(sample.length - 1, Math.floor(sample.length * 0.99))];
      if (p99 > 1) scale = 1 / p99;
    }
    var out = new Uint8ClampedArray(n * 4), lut = new Uint8Array(4097);
    for (i = 0; i <= 4096; i++) { var v = i / 4096; lut[i] = Math.round((v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255); }
    function enc(v) { v *= scale; if (!(v > 0)) return 0; if (v >= 1) return 255; return lut[Math.round(v * 4096)]; }
    for (i = 0; i < n; i++) {
      var o = i * 4;
      if (ch === 1 || ch === 2) { out[o] = out[o + 1] = out[o + 2] = enc(f[i * ch]); out[o + 3] = ch === 2 ? Math.max(0, Math.min(1, f[i * ch + 1])) * 255 + 0.5 : 255; }
      else { out[o] = enc(f[i * ch]); out[o + 1] = enc(f[i * ch + 1]); out[o + 2] = enc(f[i * ch + 2]); out[o + 3] = ch === 4 ? Math.max(0, Math.min(1, f[i * ch + 3])) * 255 + 0.5 : 255; }
    }
    return out;
  }
  // sRGB 8 біт → лінійне 0..1 (таблиця).
  var LIN = null;
  function srgbToLinear(v) { if (!LIN) { LIN = new Float32Array(256); for (var i = 0; i < 256; i++) { var c = i / 255; LIN[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); } } return LIN[v]; }

  root.Pixels = { tonemap: tonemap, srgbToLinear: srgbToLinear, resize: resize, fit: fit, hasAlpha: hasAlpha, isGray: isGray, luma: luma };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.Pixels;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
