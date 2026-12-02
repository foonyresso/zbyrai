// Кодеки: BMP (читання й запис). Власний код. Читання: 1/4/8 біт із палітрою (у т.ч. RLE4/RLE8), 16 (555/565), 24, 32, маски кольорів (BITFIELDS), заголовки OS/2 і V3–V5, PNG усередині, знизу-вгору й зверху-вниз.
// Запис: 24 біт (без прозорості), 32 біт (з прозорістю, V4), 8 біт сірий.
(function (root) {
  function maskInfo(m) { if (!m) return null; var sh = 0; while (!((m >>> sh) & 1)) sh++; var bits = 0; while ((m >>> (sh + bits)) & 1) bits++; return { sh: sh, bits: bits, max: Math.pow(2, bits) - 1, m: m }; }
  function ch(v, mi) { return mi ? Math.round((((v & mi.m) >>> mi.sh) * 255) / mi.max) : 255; }

  // Читає DIB (заголовок + пікселі) з позиції off. icon: висота подвоєна (XOR + маска AND), результат без неї.
  function decodeDIB(u8, off, opts) {
    opts = opts || {};
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), hs = dv.getUint32(off, true), w, h, bpp, comp = 0, clr = 0, masks = [0, 0, 0, 0], p;
    if (hs === 12) { w = dv.getUint16(off + 4, true); h = dv.getUint16(off + 6, true); bpp = dv.getUint16(off + 10, true); }
    else if (hs >= 40) { w = dv.getInt32(off + 4, true); h = dv.getInt32(off + 8, true); bpp = dv.getUint16(off + 14, true); comp = dv.getUint32(off + 16, true); clr = dv.getUint32(off + 32, true); }
    else throw new Error('BMP: невідомий заголовок ' + hs);
    var top = h < 0; h = Math.abs(h); if (opts.icon) h = h >> 1;
    if (w <= 0 || !h || w * h > 400e6) throw new Error('BMP: неправильний розмір');
    p = off + hs;
    if (hs >= 52 || comp === 3 || comp === 6) {
      if (hs >= 52) { for (var i = 0; i < 4; i++) masks[i] = hs >= 56 || i < 3 ? dv.getUint32(off + 40 + i * 4, true) : 0; if (hs === 52) masks[3] = 0; }
      else { masks[0] = dv.getUint32(p, true); masks[1] = dv.getUint32(p + 4, true); masks[2] = dv.getUint32(p + 8, true); p += 12; if (comp === 6) { masks[3] = dv.getUint32(p, true); p += 4; } }
    }
    if (comp === 5) throw new Error('BMP: стиснення PNG усередині BMP не підтримується');
    if (comp === 4) throw new Error('BMP: стиснення JPEG усередині BMP не підтримується');
    var pal = null, pn = 0;
    if (bpp <= 8) {
      pn = clr || (1 << bpp); var es = hs === 12 ? 3 : 4; pal = new Uint8Array(256 * 4);
      for (var k = 0; k < pn && k < 256; k++) { pal[k * 4] = u8[p + k * es + 2]; pal[k * 4 + 1] = u8[p + k * es + 1]; pal[k * 4 + 2] = u8[p + k * es]; pal[k * 4 + 3] = 255; }
      p += pn * es;
    }
    var dataOff = opts.dataOff !== undefined && !opts.icon ? opts.dataOff : p, out = new Uint8ClampedArray(w * h * 4), x, y;
    var stride = ((w * bpp + 31) >> 5) << 2;
    function put(row, col, r, g, b, a) { var yy = top ? row : h - 1 - row, o = (yy * w + col) * 4; out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a; }
    if (comp === 1 || comp === 2) {
      // RLE: розпаковуємо в індекси
      var idx = new Uint8Array(w * h), ip = dataOff, cx = 0, cy = 0, n = u8.length;
      while (ip + 1 < n && cy < h) {
        var c = u8[ip++], v = u8[ip++];
        if (c > 0) { for (var r = 0; r < c; r++) { var val = comp === 1 ? v : (r & 1 ? v & 15 : v >> 4); if (cx < w) idx[cy * w + cx] = val; cx++; } }
        else if (v === 0) { cx = 0; cy++; } else if (v === 1) break;
        else if (v === 2) { cx += u8[ip++]; cy += u8[ip++]; }
        else {
          for (var r2 = 0; r2 < v; r2++) { var val2 = comp === 1 ? u8[ip + r2] : (r2 & 1 ? u8[ip + (r2 >> 1)] & 15 : u8[ip + (r2 >> 1)] >> 4); if (cx < w) idx[cy * w + cx] = val2; cx++; }
          var nb = comp === 1 ? v : (v + 1) >> 1; ip += nb + (nb & 1);
        }
      }
      for (y = 0; y < h; y++) for (x = 0; x < w; x++) { var q = idx[y * w + x] * 4; put(y, x, pal[q], pal[q + 1], pal[q + 2], 255); }
    } else {
      var mr, mg, mb, ma, hasA = false;
      if (bpp === 16) { mr = maskInfo(masks[0] || 0x7c00); mg = maskInfo(masks[1] || 0x3e0); mb = maskInfo(masks[2] || 0x1f); ma = maskInfo(masks[3]); }
      else if (bpp === 32) { mr = maskInfo(masks[0] || 0xff0000); mg = maskInfo(masks[1] || 0xff00); mb = maskInfo(masks[2] || 0xff); ma = maskInfo(masks[3]); }
      for (y = 0; y < h; y++) {
        var ro = dataOff + y * stride;
        if (ro + stride > u8.length + 3 && ro + ((w * bpp + 7) >> 3) > u8.length) throw new Error('BMP: файл обірваний');
        for (x = 0; x < w; x++) {
          if (bpp === 24) put(y, x, u8[ro + x * 3 + 2], u8[ro + x * 3 + 1], u8[ro + x * 3], 255);
          else if (bpp === 32) { var v32 = dv.getUint32(ro + x * 4, true), a32 = ch(v32, ma); if (ma && a32) hasA = true; put(y, x, ch(v32, mr), ch(v32, mg), ch(v32, mb), ma ? a32 : (hs >= 40 && comp === 0 ? v32 >>> 24 : 255)); if (!ma && comp === 0 && (v32 >>> 24)) hasA = true; }
          else if (bpp === 16) { var v16 = dv.getUint16(ro + x * 2, true); put(y, x, ch(v16, mr), ch(v16, mg), ch(v16, mb), ma ? ch(v16, ma) : 255); }
          else {
            var bit = x * bpp, iv = (u8[ro + (bit >> 3)] >> (8 - bpp - (bit & 7))) & ((1 << bpp) - 1), q2 = iv * 4;
            if (!pal) throw new Error('BMP: глибина ' + bpp + ' не підтримується');
            put(y, x, pal[q2], pal[q2 + 1], pal[q2 + 2], 255);
          }
        }
      }
      if (bpp === 32 && !hasA) for (var i2 = 3; i2 < out.length; i2 += 4) out[i2] = 255; // 32 біти без справжньої прозорості: усе непрозоре
    }
    if (opts.icon && !opts.noMask) {
      // маска AND після XOR-частини: 1 = прозоро; застосовуємо, якщо в самій картинці немає альфи
      var hasAlpha = false; for (var t = 3; t < out.length; t += 4) if (out[t] !== 255 && (bpp === 32)) { hasAlpha = true; break; }
      var mstride = ((w + 31) >> 5) << 2, mo = dataOff + stride * h;
      if (!(bpp === 32 && hasAlpha) && mo + mstride * h <= u8.length + 0) {
        for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
          var mb2 = (u8[mo + y * mstride + (x >> 3)] >> (7 - (x & 7))) & 1;
          if (mb2) { var yy2 = top ? y : h - 1 - y; out[(yy2 * w + x) * 4 + 3] = 0; }
        }
      }
    }
    return { width: w, height: h, data: out };
  }

  function decode(u8) {
    if (u8[0] !== 0x42 || u8[1] !== 0x4d) throw new Error('BMP: немає підпису BM');
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var r = decodeDIB(u8, 14, { dataOff: dv.getUint32(10, true) });
    r.pages = 1; return r;
  }

  // opts.depth: '24' | '32' | '8'
  function encode(img, opts) {
    var depth = +((opts && opts.depth) || 24), w = img.width, h = img.height, s = img.data, x, y;
    var bpp = depth === 32 ? 32 : depth === 8 ? 8 : 24, stride = ((w * bpp + 31) >> 5) << 2;
    var hdr = bpp === 32 ? 108 : 40, palSize = bpp === 8 ? 1024 : 0, off = 14 + hdr + palSize, size = off + stride * h;
    var out = new Uint8Array(size), dv = new DataView(out.buffer);
    out[0] = 0x42; out[1] = 0x4d; dv.setUint32(2, size, true); dv.setUint32(10, off, true);
    dv.setUint32(14, hdr, true); dv.setInt32(18, w, true); dv.setInt32(22, h, true); dv.setUint16(26, 1, true); dv.setUint16(28, bpp, true);
    dv.setUint32(34, stride * h, true); dv.setUint32(38, 2835, true); dv.setUint32(42, 2835, true);
    if (bpp === 8) { dv.setUint32(46, 256, true); for (var i = 0; i < 256; i++) { var q = 14 + hdr + i * 4; out[q] = out[q + 1] = out[q + 2] = i; } }
    if (bpp === 32) {
      dv.setUint32(30, 3, true); dv.setUint32(54, 0xff0000, true); dv.setUint32(58, 0xff00, true); dv.setUint32(62, 0xff, true); dv.setUint32(66, 0xff000000, true);
      out[70] = 0x42; out[71] = 0x47; out[72] = 0x52; out[73] = 0x73; // 'sRGB'
    }
    for (y = 0; y < h; y++) {
      var ro = off + (h - 1 - y) * stride;
      for (x = 0; x < w; x++) {
        var p = (y * w + x) * 4;
        if (bpp === 24) { out[ro + x * 3] = s[p + 2]; out[ro + x * 3 + 1] = s[p + 1]; out[ro + x * 3 + 2] = s[p]; }
        else if (bpp === 32) { out[ro + x * 4] = s[p + 2]; out[ro + x * 4 + 1] = s[p + 1]; out[ro + x * 4 + 2] = s[p]; out[ro + x * 4 + 3] = s[p + 3]; }
        else out[ro + x] = (s[p] * 54 + s[p + 1] * 183 + s[p + 2] * 19 + 128) >> 8;
      }
    }
    return out;
  }

  root.BmpCodec = { decode: decode, decodeDIB: decodeDIB, encode: encode };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.BmpCodec;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
