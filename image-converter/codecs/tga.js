// Кодеки: TGA (Targa). Власний код. Читання: з палітрою, truecolor 15/16/24/32 біт, сірий, RLE, будь-який початок координат. Запис: 24 або 32 біти, RLE за бажанням.
(function (root) {
  function decode(u8) {
    if (u8.length < 18) throw new Error('TGA: файл закороткий');
    var idLen = u8[0], cmType = u8[1], type = u8[2], cmFirst = u8[3] | (u8[4] << 8), cmLen = u8[5] | (u8[6] << 8), cmBits = u8[7];
    var w = u8[12] | (u8[13] << 8), h = u8[14] | (u8[15] << 8), bpp = u8[16], desc = u8[17], rle = type >= 9, base = type & 7;
    if (!w || !h || w * h > 400e6) throw new Error('TGA: неправильний розмір');
    if (base !== 1 && base !== 2 && base !== 3 || type > 11) throw new Error('TGA: тип ' + type + ' не підтримується');
    if (bpp !== 8 && bpp !== 15 && bpp !== 16 && bpp !== 24 && bpp !== 32) throw new Error('TGA: глибина ' + bpp + ' не підтримується');
    var p = 18 + idLen, pal = null, bytes = (bpp + 7) >> 3, alphaBits = desc & 15;
    if (cmType === 1) {
      var cb = (cmBits + 7) >> 3; pal = new Uint8Array((cmFirst + cmLen) * 4);
      for (var i = 0; i < cmLen; i++) { var q = p + i * cb, o = (cmFirst + i) * 4; if (cb === 2) { var v = u8[q] | (u8[q + 1] << 8); pal[o] = ((v >> 10) & 31) * 255 / 31; pal[o + 1] = ((v >> 5) & 31) * 255 / 31; pal[o + 2] = (v & 31) * 255 / 31; pal[o + 3] = 255; } else { pal[o] = u8[q + 2]; pal[o + 1] = u8[q + 1]; pal[o + 2] = u8[q]; pal[o + 3] = cb === 4 ? u8[q + 3] : 255; } }
      p += cmLen * cb;
    } else if (base === 1) throw new Error('TGA: немає палітри');
    var out = new Uint8ClampedArray(w * h * 4), n = w * h, px = 0, src = u8, hasA = false;
    var top = !!(desc & 0x20), right = !!(desc & 0x10);
    function put(idx, q) {
      var y = (idx / w) | 0, x = idx - y * w; if (!top) y = h - 1 - y; if (right) x = w - 1 - x;
      var o = (y * w + x) * 4;
      if (base === 1) { var pi = (bytes === 1 ? src[q] : src[q] | (src[q + 1] << 8)) * 4; out[o] = pal[pi]; out[o + 1] = pal[pi + 1]; out[o + 2] = pal[pi + 2]; out[o + 3] = pal[pi + 3]; }
      else if (base === 3) { var g = src[q]; out[o] = out[o + 1] = out[o + 2] = g; out[o + 3] = bytes === 2 ? src[q + 1] : 255; }
      else if (bpp === 24) { out[o] = src[q + 2]; out[o + 1] = src[q + 1]; out[o + 2] = src[q]; out[o + 3] = 255; }
      else if (bpp === 32) { out[o] = src[q + 2]; out[o + 1] = src[q + 1]; out[o + 2] = src[q]; out[o + 3] = alphaBits ? src[q + 3] : 255; if (alphaBits && src[q + 3]) hasA = true; }
      else { var v2 = src[q] | (src[q + 1] << 8); out[o] = ((v2 >> 10) & 31) * 255 / 31; out[o + 1] = ((v2 >> 5) & 31) * 255 / 31; out[o + 2] = (v2 & 31) * 255 / 31; out[o + 3] = bpp === 16 && alphaBits && !(v2 & 0x8000) ? 0 : 255; }
    }
    if (!rle) { for (; px < n; px++, p += bytes) { if (p + bytes > u8.length) throw new Error('TGA: файл обірваний'); put(px, p); } }
    else {
      while (px < n) {
        if (p >= u8.length) throw new Error('TGA: файл обірваний');
        var hd = u8[p++], cnt = (hd & 127) + 1;
        if (hd & 128) { for (var r = 0; r < cnt && px < n; r++) put(px++, p); p += bytes; }
        else { for (var r2 = 0; r2 < cnt && px < n; r2++, p += bytes) put(px++, p); }
      }
    }
    // 32 біти з байтом прозорості, де всюди 0: зазвичай «не використовується»
    if (bpp === 32 && alphaBits && !hasA) for (var k = 3; k < out.length; k += 4) out[k] = 255;
    return { width: w, height: h, data: out, pages: 1 };
  }

  // opts: {alpha: bool, rle: bool}
  function encode(img, opts) {
    opts = opts || {};
    var w = img.width, h = img.height, s = img.data, a = !!opts.alpha, bytes = a ? 4 : 3, rle = !!opts.rle, x, y, pieces = [];
    var head = new Uint8Array(18); head[2] = rle ? 10 : 2; head[12] = w & 255; head[13] = w >> 8; head[14] = h & 255; head[15] = h >> 8; head[16] = a ? 32 : 24; head[17] = 0x20 | (a ? 8 : 0);
    var body = new Uint8Array(w * h * bytes * (rle ? 1.02 : 1) + 1024), bp = 0;
    function px(i) { var o = i * 4; return [s[o + 2], s[o + 1], s[o], s[o + 3]]; }
    for (y = 0; y < h; y++) {
      if (!rle) { for (x = 0; x < w; x++) { var o = (y * w + x) * 4; body[bp++] = s[o + 2]; body[bp++] = s[o + 1]; body[bp++] = s[o]; if (a) body[bp++] = s[o + 3]; } continue; }
      x = 0;
      while (x < w) {
        var base = (y * w + x) * 4, run = 1;
        function same(i, j) { var a1 = (y * w + i) * 4, b1 = (y * w + j) * 4; return s[a1] === s[b1] && s[a1 + 1] === s[b1 + 1] && s[a1 + 2] === s[b1 + 2] && (!a || s[a1 + 3] === s[b1 + 3]); }
        while (x + run < w && run < 128 && same(x, x + run)) run++;
        if (run >= 2) { body[bp++] = 128 | (run - 1); body[bp++] = s[base + 2]; body[bp++] = s[base + 1]; body[bp++] = s[base]; if (a) body[bp++] = s[base + 3]; x += run; continue; }
        var st = x, lit = 1; x++;
        while (x < w && lit < 128 && !(x + 1 < w && same(x, x + 1))) { lit++; x++; }
        body[bp++] = lit - 1;
        for (var i = st; i < st + lit; i++) { var q = (y * w + i) * 4; body[bp++] = s[q + 2]; body[bp++] = s[q + 1]; body[bp++] = s[q]; if (a) body[bp++] = s[q + 3]; }
      }
    }
    var foot = new Uint8Array(26); 'TRUEVISION-XFILE.'.split('').forEach(function (c, i) { foot[8 + i] = c.charCodeAt(0); });
    var out = new Uint8Array(18 + bp + 26); out.set(head, 0); out.set(body.subarray(0, bp), 18); out.set(foot, 18 + bp);
    return out;
  }

  root.TgaCodec = { decode: decode, encode: encode };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.TgaCodec;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
