// Кодеки: PCX. Власний код. Читання: 1/2/4/8 біт на пласт, до 4 пластів, палітра в заголовку чи в кінці файлу, RLE. Запис: 24 біт (RGB, 3 пласти) або 8 біт сірий із палітрою.
(function (root) {
  function decode(u8) {
    if (u8.length < 128 || u8[0] !== 10 || u8[2] !== 1) throw new Error('PCX: неправильний заголовок');
    var bpp = u8[3], xmin = u8[4] | (u8[5] << 8), ymin = u8[6] | (u8[7] << 8), xmax = u8[8] | (u8[9] << 8), ymax = u8[10] | (u8[11] << 8);
    var planes = u8[65], bpl = u8[66] | (u8[67] << 8), w = xmax - xmin + 1, h = ymax - ymin + 1;
    if (w <= 0 || h <= 0 || w * h > 400e6) throw new Error('PCX: неправильний розмір');
    if ([1, 2, 4, 8].indexOf(bpp) < 0 || planes < 1 || planes > 4) throw new Error('PCX: ' + bpp + ' біт × ' + planes + ' пластів не підтримується');
    var pal = null;
    if (bpp === 8 && planes === 1) {
      if (u8.length > 769 && u8[u8.length - 769] === 12) { pal = u8.subarray(u8.length - 768); } else pal = null;
    } else if (planes * bpp <= 4) { pal = u8.subarray(16, 64); if (planes * bpp === 1 && pal[0] === pal[3] && pal[1] === pal[4] && pal[2] === pal[5]) pal = null; }
    var out = new Uint8ClampedArray(w * h * 4), p = 128, line = new Uint8Array(bpl * planes), x, y, k;
    for (y = 0; y < h; y++) {
      var q = 0;
      while (q < line.length) {
        if (p >= u8.length) throw new Error('PCX: файл обірваний');
        var b = u8[p++];
        if ((b & 0xc0) === 0xc0) { var c = b & 0x3f, v = u8[p++]; while (c-- && q < line.length) line[q++] = v; } else line[q++] = b;
      }
      for (x = 0; x < w; x++) {
        var o = (y * w + x) * 4, r, g, bl;
        if (bpp === 8 && planes >= 3) { r = line[x]; g = line[bpl + x]; bl = line[2 * bpl + x]; out[o + 3] = planes === 4 ? line[3 * bpl + x] : 255; }
        else {
          var idx = 0;
          for (k = 0; k < planes; k++) { var bit = x * bpp, v2 = (line[k * bpl + (bit >> 3)] >> (8 - bpp - (bit & 7))) & ((1 << bpp) - 1); idx |= v2 << (k * bpp); }
          if (bpp === 8 && planes === 1) { if (pal) { r = pal[idx * 3]; g = pal[idx * 3 + 1]; bl = pal[idx * 3 + 2]; } else r = g = bl = idx; }
          else if (pal) { r = pal[idx * 3]; g = pal[idx * 3 + 1]; bl = pal[idx * 3 + 2]; }
          else r = g = bl = idx ? 255 : 0;
          out[o + 3] = 255;
        }
        out[o] = r; out[o + 1] = g; out[o + 2] = bl;
        if (planes === 3 || (bpp === 8 && planes === 1) || out[o + 3] === 0) out[o + 3] = out[o + 3] || 255;
      }
    }
    return { width: w, height: h, data: out, pages: 1 };
  }

  // opts.mode: 'rgb' | 'gray'
  function encode(img, opts) {
    var gray = opts && opts.mode === 'gray', w = img.width, h = img.height, s = img.data, planes = gray ? 1 : 3, bpl = (w + 1) & ~1, x, y, k;
    var out = new Uint8Array(128 + (bpl * planes * 2 + 2) * h + 769), p = 128;
    out[0] = 10; out[1] = 5; out[2] = 1; out[3] = 8; out[8] = (w - 1) & 255; out[9] = (w - 1) >> 8; out[10] = (h - 1) & 255; out[11] = (h - 1) >> 8;
    out[12] = 72; out[14] = 72; out[65] = planes; out[66] = bpl & 255; out[67] = bpl >> 8; out[68] = 1;
    var line = new Uint8Array(bpl * planes);
    function put(v, cnt) { if (cnt > 1 || v >= 0xc0) { out[p++] = 0xc0 | cnt; out[p++] = v; } else out[p++] = v; }
    for (y = 0; y < h; y++) {
      line.fill(0);
      for (x = 0; x < w; x++) { var o = (y * w + x) * 4; if (gray) line[x] = (s[o] * 54 + s[o + 1] * 183 + s[o + 2] * 19 + 128) >> 8; else for (k = 0; k < 3; k++) line[k * bpl + x] = s[o + k]; }
      for (k = 0; k < planes; k++) {
        var i = k * bpl, e = i + bpl;
        while (i < e) { var v = line[i], run = 1; while (i + run < e && run < 63 && line[i + run] === v) run++; put(v, run); i += run; }
      }
    }
    if (gray) { out[p++] = 12; for (var j = 0; j < 256; j++) { out[p++] = j; out[p++] = j; out[p++] = j; } }
    return out.slice(0, p);
  }

  root.PcxCodec = { decode: decode, encode: encode };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.PcxCodec;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
