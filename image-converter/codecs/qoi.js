// Кодеки: QOI («Quite OK Image»). Власний код за відкритою специфікацією формату (qoiformat.org). Читання й запис, 3 або 4 канали.
(function (root) {
  function decode(u8) {
    if (u8.length < 22 || u8[0] !== 113 || u8[1] !== 111 || u8[2] !== 105 || u8[3] !== 102) throw new Error('QOI: немає підпису qoif');
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), w = dv.getUint32(4), h = dv.getUint32(8);
    if (!w || !h || w * h > 400e6) throw new Error('QOI: неправильний розмір');
    var out = new Uint8ClampedArray(w * h * 4), idx = new Uint8Array(256), r = 0, g = 0, b = 0, a = 255, run = 0, p = 14, n = w * h, i, end = u8.length - 8;
    for (i = 0; i < n; i++) {
      if (run > 0) run--;
      else if (p < end) {
        var c = u8[p++];
        if (c === 0xfe) { r = u8[p++]; g = u8[p++]; b = u8[p++]; }
        else if (c === 0xff) { r = u8[p++]; g = u8[p++]; b = u8[p++]; a = u8[p++]; }
        else if ((c & 0xc0) === 0) { var q = c * 4; r = idx[q]; g = idx[q + 1]; b = idx[q + 2]; a = idx[q + 3]; }
        else if ((c & 0xc0) === 0x40) { r = (r + ((c >> 4) & 3) - 2) & 255; g = (g + ((c >> 2) & 3) - 2) & 255; b = (b + (c & 3) - 2) & 255; }
        else if ((c & 0xc0) === 0x80) { var c2 = u8[p++], vg = (c & 63) - 32; r = (r + vg - 8 + ((c2 >> 4) & 15)) & 255; g = (g + vg) & 255; b = (b + vg - 8 + (c2 & 15)) & 255; }
        else run = c & 63;
        var hi = ((r * 3 + g * 5 + b * 7 + a * 11) & 63) * 4; idx[hi] = r; idx[hi + 1] = g; idx[hi + 2] = b; idx[hi + 3] = a;
      }
      var o = i * 4; out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a;
    }
    return { width: w, height: h, data: out, pages: 1 };
  }

  // opts.alpha: писати 4 канали
  function encode(img, opts) {
    var w = img.width, h = img.height, s = img.data, ch = opts && opts.alpha ? 4 : 3, n = w * h, out = new Uint8Array(14 + n * (ch + 1) + 8), p = 0, i;
    out.set([113, 111, 105, 102], 0); out[4] = w >>> 24; out[5] = w >>> 16; out[6] = w >>> 8; out[7] = w; out[8] = h >>> 24; out[9] = h >>> 16; out[10] = h >>> 8; out[11] = h; out[12] = ch; out[13] = 0; p = 14;
    var idx = new Uint8Array(256), r = 0, g = 0, b = 0, a = 255, run = 0;
    for (i = 0; i < n; i++) {
      var o = i * 4, R = s[o], G = s[o + 1], B = s[o + 2], A = ch === 4 ? s[o + 3] : 255;
      if (R === r && G === g && B === b && A === a) { run++; if (run === 62 || i === n - 1) { out[p++] = 0xc0 | (run - 1); run = 0; } continue; }
      if (run > 0) { out[p++] = 0xc0 | (run - 1); run = 0; }
      var hi = ((R * 3 + G * 5 + B * 7 + A * 11) & 63) * 4;
      if (idx[hi] === R && idx[hi + 1] === G && idx[hi + 2] === B && idx[hi + 3] === A) out[p++] = hi >> 2;
      else {
        idx[hi] = R; idx[hi + 1] = G; idx[hi + 2] = B; idx[hi + 3] = A;
        if (A === a) {
          var vr = ((R - r + 128) & 255) - 128, vg = ((G - g + 128) & 255) - 128, vb = ((B - b + 128) & 255) - 128, vgr = vr - vg, vgb = vb - vg;
          if (vr > -3 && vr < 2 && vg > -3 && vg < 2 && vb > -3 && vb < 2) out[p++] = 0x40 | ((vr + 2) << 4) | ((vg + 2) << 2) | (vb + 2);
          else if (vgr > -9 && vgr < 8 && vg > -33 && vg < 32 && vgb > -9 && vgb < 8) { out[p++] = 0x80 | (vg + 32); out[p++] = ((vgr + 8) << 4) | (vgb + 8); }
          else { out[p++] = 0xfe; out[p++] = R; out[p++] = G; out[p++] = B; }
        } else { out[p++] = 0xff; out[p++] = R; out[p++] = G; out[p++] = B; out[p++] = A; }
      }
      r = R; g = G; b = B; a = A;
    }
    out.set([0, 0, 0, 0, 0, 0, 0, 1], p); p += 8;
    return out.slice(0, p);
  }

  root.QoiCodec = { decode: decode, encode: encode };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.QoiCodec;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
