// Кодеки: DDS (DirectDraw Surface). Власний код. Читання (перший рівень): BC1/DXT1, BC2/DXT3, BC3/DXT5 (і DXT2/DXT4), BC4, BC5, а також нестиснені формати з масками (8/16/24/32 біт, сірий, з прозорістю), DX10-заголовок.
// Не читаються: BC6H, BC7 та інші дробові формати DXGI. Запис: BGRA 32 біт, DXT1 або DXT5 (простий кодувальник кінцевих точок), за бажанням з мип-рівнями. Потребує pixels.js.
(function (root) {
  function c565(v) { return [((v >> 11) & 31) * 255 / 31 + 0.5 | 0, ((v >> 5) & 63) * 255 / 63 + 0.5 | 0, (v & 31) * 255 / 31 + 0.5 | 0]; }
  // колірний блок BC1 → 16 пікселів (RGBA); forceFour: ігнорувати режим із прозорістю (для BC2/BC3)
  function bc1(u8, o, out, w, h, bx, by, forceFour) {
    var c0 = u8[o] | (u8[o + 1] << 8), c1 = u8[o + 2] | (u8[o + 3] << 8), a = c565(c0), b = c565(c1), pal = [a, b, null, null], k;
    if (c0 > c1 || forceFour) { pal[2] = [0, 1, 2].map(function (i) { return ((2 * a[i] + b[i]) / 3 + 0.5) | 0; }); pal[3] = [0, 1, 2].map(function (i) { return ((a[i] + 2 * b[i]) / 3 + 0.5) | 0; }); }
    else { pal[2] = [0, 1, 2].map(function (i) { return ((a[i] + b[i]) / 2 + 0.5) | 0; }); pal[3] = [0, 0, 0]; }
    var bits = (u8[o + 4]) | (u8[o + 5] << 8) | (u8[o + 6] << 16) | (u8[o + 7] << 24 >>> 0);
    for (k = 0; k < 16; k++) {
      var x = bx * 4 + (k & 3), y = by * 4 + (k >> 2); if (x >= w || y >= h) continue;
      var idx = (bits >>> (k * 2)) & 3, p = (y * w + x) * 4, col = pal[idx];
      out[p] = col[0]; out[p + 1] = col[1]; out[p + 2] = col[2]; out[p + 3] = (!(c0 > c1 || forceFour) && idx === 3) ? 0 : 255;
    }
  }
  // однокональний блок (альфа BC3, канали BC4/BC5): повертає 16 значень 0..255
  function bcAlpha(u8, o) {
    var a0 = u8[o], a1 = u8[o + 1], v = [a0, a1], i, res = new Array(16);
    if (a0 > a1) for (i = 1; i <= 6; i++) v.push(((7 - i) * a0 + i * a1) / 7 + 0.5 | 0);
    else { for (i = 1; i <= 4; i++) v.push(((5 - i) * a0 + i * a1) / 5 + 0.5 | 0); v.push(0, 255); }
    var lo = u8[o + 2] | (u8[o + 3] << 8) | (u8[o + 4] << 16), hi = u8[o + 5] | (u8[o + 6] << 8) | (u8[o + 7] << 16);
    for (i = 0; i < 8; i++) { res[i] = v[(lo >> (i * 3)) & 7]; res[i + 8] = v[(hi >> (i * 3)) & 7]; }
    return res;
  }

  function decode(u8) {
    if (u8.length < 128 || u8[0] !== 0x44 || u8[1] !== 0x44 || u8[2] !== 0x53 || u8[3] !== 0x20) throw new Error('DDS: немає підпису DDS');
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), h = dv.getUint32(12, true), w = dv.getUint32(16, true);
    if (!w || !h || w * h > 400e6) throw new Error('DDS: неправильний розмір');
    var pfFlags = dv.getUint32(80, true), fourcc = String.fromCharCode(u8[84], u8[85], u8[86], u8[87]), bits = dv.getUint32(88, true), masks = [dv.getUint32(92, true), dv.getUint32(96, true), dv.getUint32(100, true), dv.getUint32(104, true)];
    var p = 128, kind = null, bw = (w + 3) >> 2, bh = (h + 3) >> 2, out = new Uint8ClampedArray(w * h * 4), x, y, bx, by;
    if (pfFlags & 4) {
      if (fourcc === 'DX10') {
        var dxgi = dv.getUint32(128, true); p = 148;
        var map = { 71: 'bc1', 72: 'bc1', 74: 'bc2', 75: 'bc2', 77: 'bc3', 78: 'bc3', 80: 'bc4', 81: 'bc4', 83: 'bc5', 84: 'bc5', 28: 'rgba', 29: 'rgba', 87: 'bgra', 91: 'bgra', 88: 'bgrx', 92: 'bgrx', 61: 'r8', 49: 'rg8' };
        kind = map[dxgi]; if (!kind) throw new Error('DDS: формат DXGI ' + dxgi + (dxgi === 95 || dxgi === 96 ? ' (BC6H)' : dxgi === 98 || dxgi === 99 ? ' (BC7)' : '') + ' не підтримується');
      } else {
        kind = { DXT1: 'bc1', DXT2: 'bc2p', DXT3: 'bc2', DXT4: 'bc3p', DXT5: 'bc3', ATI1: 'bc4', BC4U: 'bc4', ATI2: 'bc5', BC5U: 'bc5' }[fourcc];
        if (!kind) throw new Error('DDS: стиснення «' + fourcc + '» не підтримується');
      }
    }
    if (kind && kind.indexOf('bc') === 0) {
      var size = (kind === 'bc1' || kind === 'bc4') ? 8 : 16;
      if (p + bw * bh * size > u8.length) throw new Error('DDS: файл обірваний');
      for (by = 0; by < bh; by++) for (bx = 0; bx < bw; bx++) {
        var o = p + (by * bw + bx) * size, k, pix;
        if (kind === 'bc1') bc1(u8, o, out, w, h, bx, by, false);
        else if (kind === 'bc2' || kind === 'bc2p') {
          bc1(u8, o + 8, out, w, h, bx, by, true);
          for (k = 0; k < 16; k++) { var xx = bx * 4 + (k & 3), yy = by * 4 + (k >> 2); if (xx >= w || yy >= h) continue; var al = (u8[o + (k >> 1)] >> ((k & 1) * 4)) & 15; out[(yy * w + xx) * 4 + 3] = al * 17; }
        } else if (kind === 'bc3' || kind === 'bc3p') {
          bc1(u8, o + 8, out, w, h, bx, by, true); var A = bcAlpha(u8, o);
          for (k = 0; k < 16; k++) { var x3 = bx * 4 + (k & 3), y3 = by * 4 + (k >> 2); if (x3 >= w || y3 >= h) continue; out[(y3 * w + x3) * 4 + 3] = A[k]; }
        } else if (kind === 'bc4') {
          var R = bcAlpha(u8, o);
          for (k = 0; k < 16; k++) { var x4 = bx * 4 + (k & 3), y4 = by * 4 + (k >> 2); if (x4 >= w || y4 >= h) continue; pix = (y4 * w + x4) * 4; out[pix] = out[pix + 1] = out[pix + 2] = R[k]; out[pix + 3] = 255; }
        } else {
          var R5 = bcAlpha(u8, o), G5 = bcAlpha(u8, o + 8);
          for (k = 0; k < 16; k++) { var x5 = bx * 4 + (k & 3), y5 = by * 4 + (k >> 2); if (x5 >= w || y5 >= h) continue; pix = (y5 * w + x5) * 4; var nx = R5[k] / 127.5 - 1, ny = G5[k] / 127.5 - 1, nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)); out[pix] = R5[k]; out[pix + 1] = G5[k]; out[pix + 2] = (nz * 0.5 + 0.5) * 255; out[pix + 3] = 255; }
        }
      }
      if (kind === 'bc2p' || kind === 'bc3p') for (var q = 0; q < out.length; q += 4) { var al2 = out[q + 3]; if (al2 > 0 && al2 < 255) for (var c = 0; c < 3; c++) out[q + c] = Math.min(255, out[q + c] * 255 / al2); }
      return { width: w, height: h, data: out, pages: 1 };
    }
    // нестиснені
    var bpp, mr = masks[0], mg = masks[1], mb = masks[2], ma = masks[3], lum = false, alphaOnly = false;
    if (kind) { bpp = { rgba: 32, bgra: 32, bgrx: 32, r8: 8, rg8: 16 }[kind]; if (kind === 'rgba') { mr = 0xff; mg = 0xff00; mb = 0xff0000; ma = 0xff000000; } else if (kind === 'bgra') { mr = 0xff0000; mg = 0xff00; mb = 0xff; ma = 0xff000000; } else if (kind === 'bgrx') { mr = 0xff0000; mg = 0xff00; mb = 0xff; ma = 0; } else if (kind === 'r8') { lum = true; mr = 0xff; ma = 0; } else { mr = 0xff; mg = 0xff00; mb = 0; ma = 0; } }
    else {
      bpp = bits; lum = !!(pfFlags & 0x20000); alphaOnly = !!(pfFlags & 2) && !(pfFlags & 0x40) && !lum;
      if (!(pfFlags & 0x40) && !lum && !alphaOnly) throw new Error('DDS: невідомий формат пікселів');
      if (!(pfFlags & 1)) ma = 0; if (alphaOnly) ma = mr;
    }
    if ([8, 16, 24, 32].indexOf(bpp) < 0) throw new Error('DDS: ' + bpp + ' біт на піксель не підтримується');
    function mi(m) { if (!m) return null; var sh = 0; while (!((m >>> sh) & 1)) sh++; var n = 0; while ((m >>> (sh + n)) & 1) n++; return { sh: sh, max: Math.pow(2, n) - 1, m: m }; }
    var R = mi(mr), G = mi(mg), B = mi(mb), A = mi(ma), by2 = bpp >> 3;
    if (p + w * h * by2 > u8.length) throw new Error('DDS: файл обірваний');
    function ex(v, i) { return i ? Math.round(((v & i.m) >>> i.sh) * 255 / i.max) : 0; }
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      var q2 = p + (y * w + x) * by2, v = 0, i; for (i = 0; i < by2; i++) v |= u8[q2 + i] << (8 * i); v >>>= 0;
      var o2 = (y * w + x) * 4;
      if (lum) { var l = ex(v, R); out[o2] = out[o2 + 1] = out[o2 + 2] = l; out[o2 + 3] = A ? ex(v, A) : 255; }
      else if (alphaOnly) { out[o2] = out[o2 + 1] = out[o2 + 2] = 255; out[o2 + 3] = ex(v, A); }
      else { out[o2] = ex(v, R); out[o2 + 1] = ex(v, G); out[o2 + 2] = ex(v, B); out[o2 + 3] = A ? ex(v, A) : 255; }
    }
    return { width: w, height: h, data: out, pages: 1 };
  }

  // ---------- запис ----------
  function to565(r, g, b) { return ((r * 31 / 255 + 0.5 | 0) << 11) | ((g * 63 / 255 + 0.5 | 0) << 5) | (b * 31 / 255 + 0.5 | 0); }
  function enc565(v) { return c565(v); }
  // блок 4×4 із img у 8 байтів BC1; withAlpha: режим із прозорістю (3 кольори + прозорий)
  function encodeBc1(img, bx, by, out, o, withAlpha) {
    var w = img.width, h = img.height, d = img.data, px = [], k, anyT = false;
    for (k = 0; k < 16; k++) { var x = Math.min(w - 1, bx * 4 + (k & 3)), y = Math.min(h - 1, by * 4 + (k >> 2)), p = (y * w + x) * 4; px.push([d[p], d[p + 1], d[p + 2], d[p + 3]]); if (withAlpha && d[p + 3] < 128) anyT = true; }
    var opaque = px.filter(function (c) { return !(withAlpha && c[3] < 128); });
    if (!opaque.length) { out.set([0, 0, 0, 0, 255, 255, 255, 255], o); return; }
    var mean = [0, 0, 0]; opaque.forEach(function (c) { for (var i = 0; i < 3; i++) mean[i] += c[i] / opaque.length; });
    // головна вісь (степеневий метод по коваріації)
    var cov = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; opaque.forEach(function (c) { for (var i = 0; i < 3; i++) for (var j = 0; j < 3; j++) cov[i][j] += (c[i] - mean[i]) * (c[j] - mean[j]); });
    var ax = [1, 1, 1]; for (var it = 0; it < 6; it++) { var nx = [0, 1, 2].map(function (i) { return cov[i][0] * ax[0] + cov[i][1] * ax[1] + cov[i][2] * ax[2]; }); var len = Math.hypot(nx[0], nx[1], nx[2]) || 1; ax = nx.map(function (v) { return v / len; }); }
    var mn = 1e9, mx = -1e9, cmin, cmax; opaque.forEach(function (c) { var t = (c[0] - mean[0]) * ax[0] + (c[1] - mean[1]) * ax[1] + (c[2] - mean[2]) * ax[2]; if (t < mn) { mn = t; cmin = c; } if (t > mx) { mx = t; cmax = c; } });
    var e0 = to565(cmax[0], cmax[1], cmax[2]), e1 = to565(cmin[0], cmin[1], cmin[2]), four = !anyT;
    if (four) { if (e0 < e1) { var t = e0; e0 = e1; e1 = t; } if (e0 === e1) { if (e0 < 65535) e0++; else e1--; } }
    else { if (e0 > e1) { var t2 = e0; e0 = e1; e1 = t2; } }
    var a = enc565(e0), b = enc565(e1), pal = four ? [a, b, [0, 1, 2].map(function (i) { return (2 * a[i] + b[i]) / 3; }), [0, 1, 2].map(function (i) { return (a[i] + 2 * b[i]) / 3; })] : [a, b, [0, 1, 2].map(function (i) { return (a[i] + b[i]) / 2; })];
    var bits = 0;
    for (k = 0; k < 16; k++) {
      var c = px[k], best = 0, bd = 1e9;
      if (!four && c[3] < 128) best = 3;
      else for (var j = 0; j < pal.length; j++) { var dd = (c[0] - pal[j][0]) * (c[0] - pal[j][0]) + (c[1] - pal[j][1]) * (c[1] - pal[j][1]) + (c[2] - pal[j][2]) * (c[2] - pal[j][2]); if (dd < bd) { bd = dd; best = j; } }
      bits |= best << (k * 2);
    }
    out[o] = e0 & 255; out[o + 1] = e0 >> 8; out[o + 2] = e1 & 255; out[o + 3] = e1 >> 8; out[o + 4] = bits & 255; out[o + 5] = (bits >>> 8) & 255; out[o + 6] = (bits >>> 16) & 255; out[o + 7] = (bits >>> 24) & 255;
  }
  function encodeAlpha(img, bx, by, out, o) {
    var w = img.width, h = img.height, d = img.data, v = [], k, mn = 255, mx = 0;
    for (k = 0; k < 16; k++) { var x = Math.min(w - 1, bx * 4 + (k & 3)), y = Math.min(h - 1, by * 4 + (k >> 2)), a = d[(y * w + x) * 4 + 3]; v.push(a); if (a < mn) mn = a; if (a > mx) mx = a; }
    var a0 = mx, a1 = mn; out[o] = a0; out[o + 1] = a1;
    var pal = [a0, a1]; if (a0 > a1) for (var i = 1; i <= 6; i++) pal.push(((7 - i) * a0 + i * a1) / 7); else { for (var j = 1; j <= 4; j++) pal.push(((5 - j) * a0 + j * a1) / 5); pal.push(0, 255); }
    var lo = 0, hi = 0;
    for (k = 0; k < 16; k++) { var best = 0, bd = 1e9; for (var q = 0; q < 8; q++) { var dd = Math.abs(v[k] - pal[q]); if (dd < bd) { bd = dd; best = q; } } if (k < 8) lo |= best << (k * 3); else hi |= best << ((k - 8) * 3); }
    out[o + 2] = lo & 255; out[o + 3] = (lo >> 8) & 255; out[o + 4] = (lo >> 16) & 255; out[o + 5] = hi & 255; out[o + 6] = (hi >> 8) & 255; out[o + 7] = (hi >> 16) & 255;
  }

  // opts: {format: 'bgra' | 'dxt1' | 'dxt5', mips: bool}
  function encode(img, opts) {
    opts = opts || {};
    var fmt = opts.format || 'bgra', levels = [img], cur = img;
    if (opts.mips) while (cur.width > 1 || cur.height > 1) { cur = root.Pixels.resize(cur, Math.max(1, cur.width >> 1), Math.max(1, cur.height >> 1)); levels.push(cur); }
    function lsize(l) { return fmt === 'bgra' ? l.width * l.height * 4 : Math.max(1, (l.width + 3) >> 2) * Math.max(1, (l.height + 3) >> 2) * (fmt === 'dxt1' ? 8 : 16); }
    var total = 128; levels.forEach(function (l) { total += lsize(l); });
    var out = new Uint8Array(total), dv = new DataView(out.buffer), p = 128;
    out.set([0x44, 0x44, 0x53, 0x20]); dv.setUint32(4, 124, true);
    dv.setUint32(8, 0x1 | 0x2 | 0x4 | 0x1000 | (levels.length > 1 ? 0x20000 : 0) | (fmt === 'bgra' ? 0x8 : 0x80000), true);
    dv.setUint32(12, img.height, true); dv.setUint32(16, img.width, true); dv.setUint32(20, lsize(img), true); dv.setUint32(28, levels.length, true);
    dv.setUint32(76, 32, true);
    if (fmt === 'bgra') { dv.setUint32(80, 0x41, true); dv.setUint32(88, 32, true); dv.setUint32(92, 0xff0000, true); dv.setUint32(96, 0xff00, true); dv.setUint32(100, 0xff, true); dv.setUint32(104, 0xff000000, true); }
    else { dv.setUint32(80, 4, true); out.set((fmt === 'dxt1' ? 'DXT1' : 'DXT5').split('').map(function (c) { return c.charCodeAt(0); }), 84); }
    dv.setUint32(108, 0x1000 | (levels.length > 1 ? 0x400008 : 0), true);
    levels.forEach(function (l) {
      if (fmt === 'bgra') { for (var i = 0; i < l.width * l.height; i++) { out[p + i * 4] = l.data[i * 4 + 2]; out[p + i * 4 + 1] = l.data[i * 4 + 1]; out[p + i * 4 + 2] = l.data[i * 4]; out[p + i * 4 + 3] = l.data[i * 4 + 3]; } p += l.width * l.height * 4; return; }
      var bw = Math.max(1, (l.width + 3) >> 2), bh = Math.max(1, (l.height + 3) >> 2);
      for (var by = 0; by < bh; by++) for (var bx = 0; bx < bw; bx++) {
        if (fmt === 'dxt1') { encodeBc1(l, bx, by, out, p, true); p += 8; }
        else { encodeAlpha(l, bx, by, out, p); encodeBc1(l, bx, by, out, p + 8, false); p += 16; }
      }
    });
    return out;
  }

  root.DdsCodec = { decode: decode, encode: encode };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.DdsCodec;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
