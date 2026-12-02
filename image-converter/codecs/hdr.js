// Кодеки: HDR (Radiance RGBE). Власний код. Читання: плоскі й RLE-рядки, будь-який напрямок рядків за -Y/+Y, ±X; значення переводяться в sRGB (яскравіше за 1: масштаб за 99-м відсотком).
// Запис: RGBE із RLE з 8-бітного sRGB (лінійне значення = sRGB→лінійний). Потребує pixels.js.
(function (root) {
  function decode(u8) {
    var p = 0, n = u8.length, line;
    function readLine() { var s = p; while (p < n && u8[p] !== 10) p++; var t = String.fromCharCode.apply(null, u8.subarray(s, p)); p++; return t; }
    line = readLine(); if (line.indexOf('#?') !== 0) throw new Error('HDR: немає підпису #?RADIANCE');
    var fmtOk = false;
    for (;;) { line = readLine(); if (p >= n) throw new Error('HDR: обірваний заголовок'); if (line === '') break; if (/^FORMAT=32-bit_rle_rgbe/.test(line)) fmtOk = true; if (/^FORMAT=32-bit_rle_xyze/.test(line)) throw new Error('HDR: формат XYZE не підтримується'); }
    line = readLine(); var m = /^([-+])Y (\d+) ([-+])X (\d+)/.exec(line);
    if (!m) throw new Error('HDR: непідтримуваний порядок осей («' + line + '»)');
    var h = +m[2], w = +m[4], flipY = m[1] === '+', flipX = m[3] === '-';
    if (!w || !h || w * h > 400e6) throw new Error('HDR: неправильний розмір');
    var f = new Float32Array(w * h * 3), row = new Uint8Array(w * 4), x, y, c;
    for (y = 0; y < h; y++) {
      if (w >= 8 && w < 32768 && u8[p] === 2 && u8[p + 1] === 2 && !(u8[p + 2] & 0x80) && ((u8[p + 2] << 8) | u8[p + 3]) === w) {
        p += 4;
        for (c = 0; c < 4; c++) {
          x = 0;
          while (x < w) {
            var cnt = u8[p++];
            if (cnt > 128) { cnt -= 128; var v = u8[p++]; while (cnt-- > 0 && x < w) row[(x++) * 4 + c] = v; }
            else { while (cnt-- > 0 && x < w) row[(x++) * 4 + c] = u8[p++]; }
          }
        }
      } else {
        for (x = 0; x < w; x++) { if (p + 4 > n) throw new Error('HDR: файл обірваний'); row[x * 4] = u8[p++]; row[x * 4 + 1] = u8[p++]; row[x * 4 + 2] = u8[p++]; row[x * 4 + 3] = u8[p++]; }
      }
      var ty = flipY ? h - 1 - y : y;
      for (x = 0; x < w; x++) {
        var e = row[x * 4 + 3], tx = flipX ? w - 1 - x : x, o = (ty * w + tx) * 3;
        if (e) { var sc = Math.pow(2, e - 136); f[o] = row[x * 4] * sc; f[o + 1] = row[x * 4 + 1] * sc; f[o + 2] = row[x * 4 + 2] * sc; }
      }
    }
    return { width: w, height: h, data: root.Pixels.tonemap(f, w, h, 3), pages: 1 };
  }

  function encode(img) {
    var w = img.width, h = img.height, d = img.data, P = root.Pixels, head = new TextEncoder().encode('#?RADIANCE\n# Zbyrai\nFORMAT=32-bit_rle_rgbe\n\n-Y ' + h + ' +X ' + w + '\n');
    var out = new Uint8Array(head.length + h * (w * 4 + 8) + 64), p = head.length, x, y, c; out.set(head, 0);
    var row = new Uint8Array(w * 4);
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        var o = (y * w + x) * 4, r = P.srgbToLinear(d[o]), g = P.srgbToLinear(d[o + 1]), b = P.srgbToLinear(d[o + 2]), m = Math.max(r, g, b);
        if (m < 1e-32) { row[x * 4] = row[x * 4 + 1] = row[x * 4 + 2] = row[x * 4 + 3] = 0; continue; }
        var e = Math.ceil(Math.log2(m)), sc = Math.pow(2, -e) * 256; if (m * Math.pow(2, -e) >= 1) { e++; sc = Math.pow(2, -e) * 256; }
        row[x * 4] = Math.min(255, r * sc); row[x * 4 + 1] = Math.min(255, g * sc); row[x * 4 + 2] = Math.min(255, b * sc); row[x * 4 + 3] = e + 128;
      }
      if (w < 8 || w >= 32768) { out.set(row, p); p += w * 4; continue; }
      out[p++] = 2; out[p++] = 2; out[p++] = w >> 8; out[p++] = w & 255;
      for (c = 0; c < 4; c++) {
        x = 0;
        while (x < w) {
          var run = 1; while (x + run < w && run < 127 && row[(x + run) * 4 + c] === row[x * 4 + c]) run++;
          if (run >= 3) { out[p++] = 128 + run; out[p++] = row[x * 4 + c]; x += run; continue; }
          var st = x, lit = 0; while (x < w && lit < 128) { var r2 = 1; while (x + r2 < w && r2 < 3 && row[(x + r2) * 4 + c] === row[x * 4 + c]) r2++; if (r2 >= 3) break; x++; lit++; }
          out[p++] = lit; for (var i = st; i < st + lit; i++) out[p++] = row[i * 4 + c];
        }
      }
    }
    return out.slice(0, p);
  }

  root.HdrCodec = { decode: decode, encode: encode };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.HdrCodec;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
