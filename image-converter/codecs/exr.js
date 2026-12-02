// Кодеки: OpenEXR (читання й запис). Власний код. Читання: одна частина, рядкове зберігання, стиснення без / RLE / ZIPS / ZIP, канали HALF/FLOAT/UINT (R, G, B, A чи Y), значення лінійні → sRGB (HDR: масштаб за 99-м відсотком).
// Не читаються: PIZ, PXR24, B44, DWA, плиткове зберігання, глибокі та багаточастинні файли. Запис: HALF або FLOAT, RGB(A), без / RLE / ZIP. Потребує inflate.js, pixels.js.
(function (root) {
  var HALF = null;
  function halfTable() { if (HALF) return HALF; HALF = new Float32Array(65536); for (var h = 0; h < 65536; h++) { var s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, f = h & 1023; HALF[h] = !e ? s * Math.pow(2, -14) * (f / 1024) : e === 31 ? (f ? NaN : s * Infinity) : s * Math.pow(2, e - 15) * (1 + f / 1024); } return HALF; }
  var F32 = new Float32Array(1), U32 = new Uint32Array(F32.buffer);
  function toHalf(v) {
    F32[0] = v; var x = U32[0], sign = (x >>> 16) & 0x8000, e = ((x >>> 23) & 255) - 112, m = x & 0x7fffff;
    if (e <= 0) { if (e < -10) return sign; m = (m | 0x800000) >> (1 - e); return sign | ((m + 0x1000) >> 13); }
    if (e >= 31) return sign | 0x7c00;
    return sign | (e << 10) | ((m + 0x1000) >> 13);
  }

  function reconstruct(src) {
    var n = src.length, t, out = new Uint8Array(n), half = (n + 1) >> 1, i;
    for (t = 1; t < n; t++) src[t] = (src[t - 1] + src[t] - 128) & 255;
    for (i = 0, t = 0; i < half; i++) { out[t++] = src[i]; if (half + i < n) out[t++] = src[half + i]; }
    return out;
  }
  function rleDecode(src, n) {
    var out = new Uint8Array(n), op = 0, ip = 0;
    while (ip < src.length && op < n) { var c = src[ip++]; if (c > 127) { c = 256 - c; while (c-- > 0 && op < n) out[op++] = src[ip++]; } else { var v = src[ip++]; c++; while (c-- > 0 && op < n) out[op++] = v; } }
    return out;
  }

  function parse(u8) {
    if (u8.length < 12 || u8[0] !== 0x76 || u8[1] !== 0x2f || u8[2] !== 0x31 || u8[3] !== 0x01) throw new Error('EXR: немає підпису OpenEXR');
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), flags = u8[5] | (u8[6] << 8) | (u8[7] << 16), p = 8, hdr = { chans: [] };
    if (flags & 0x200) hdr.tiled = true; if (flags & 0x800) throw new Error('EXR: глибокі зображення не підтримуються'); if (flags & 0x1000) throw new Error('EXR: багаточастинні файли не підтримуються');
    function str() { var s = p; while (u8[p] !== 0) p++; var t = String.fromCharCode.apply(null, u8.subarray(s, p)); p++; return t; }
    for (;;) {
      var name = str(); if (!name) break;
      var type = str(), size = dv.getInt32(p, true); p += 4; var end = p + size;
      if (name === 'channels') {
        var q = p; while (u8[q] !== 0) { var s0 = q; while (u8[q] !== 0) q++; var cn = String.fromCharCode.apply(null, u8.subarray(s0, q)); q++; hdr.chans.push({ name: cn, type: dv.getInt32(q, true), xs: dv.getInt32(q + 8, true), ys: dv.getInt32(q + 12, true) }); q += 16; }
      } else if (name === 'compression') hdr.comp = u8[p];
      else if (name === 'dataWindow') hdr.win = [dv.getInt32(p, true), dv.getInt32(p + 4, true), dv.getInt32(p + 8, true), dv.getInt32(p + 12, true)];
      else if (name === 'tiles') hdr.tiled = true;
      p = end;
    }
    hdr.pos = p; return hdr;
  }

  async function decode(u8) {
    var H = parse(u8), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (H.tiled) throw new Error('EXR: плиткове зберігання не підтримується');
    var names = { 0: 'без стиснення', 1: 'RLE', 2: 'ZIPS', 3: 'ZIP', 4: 'PIZ', 5: 'PXR24', 6: 'B44', 7: 'B44A', 8: 'DWAA', 9: 'DWAB' };
    if (H.comp > 3) throw new Error('EXR: стиснення ' + (names[H.comp] || H.comp) + ' не підтримується');
    var w = H.win[2] - H.win[0] + 1, h = H.win[3] - H.win[1] + 1;
    if (w <= 0 || h <= 0 || w * h > 400e6) throw new Error('EXR: неправильний розмір');
    H.chans.forEach(function (c) { if (c.xs !== 1 || c.ys !== 1) throw new Error('EXR: підвибірка каналів не підтримується'); });
    var lines = H.comp === 3 ? 16 : 1, nblocks = Math.ceil(h / lines), tbl = H.pos, bpp = H.chans.map(function (c) { return c.type === 1 ? 2 : 4; }), rowBytes = 0;
    bpp.forEach(function (b) { rowBytes += b * w; });
    function find(n) { for (var i = 0; i < H.chans.length; i++) if (H.chans[i].name === n) return i; for (var j = 0; j < H.chans.length; j++) { var nm = H.chans[j].name, d = nm.lastIndexOf('.'); if (d >= 0 && nm.slice(d + 1) === n) return j; } return -1; }
    var ci = [find('R'), find('G'), find('B'), find('A')], gray = -1;
    if (ci[0] < 0 || ci[1] < 0 || ci[2] < 0) { gray = find('Y'); if (gray < 0) gray = find('R'); if (gray < 0) gray = 0; if (!H.chans.length) throw new Error('EXR: немає каналів'); }
    var ch = gray >= 0 ? (ci[3] >= 0 ? 2 : 1) : (ci[3] >= 0 ? 4 : 3), f = new Float32Array(w * h * ch), HT = halfTable();
    var offs = []; for (var b = 0; b < nblocks; b++) offs.push(Number(dv.getBigUint64(tbl + b * 8, true)));
    var chOff = [], acc = 0; bpp.forEach(function (bb) { chOff.push(acc); acc += bb * w; });
    function sample(buf, dvb, c, row, x) {
      var o = row * rowBytes + chOff[c] + x * bpp[c], t = H.chans[c].type;
      return t === 1 ? HT[dvb.getUint16(o, true)] : t === 2 ? dvb.getFloat32(o, true) : dvb.getUint32(o, true);
    }
    for (b = 0; b < nblocks; b++) {
      var o = offs[b], y = dv.getInt32(o, true), size = dv.getInt32(o + 4, true), data = u8.subarray(o + 8, o + 8 + size), nl = Math.min(lines, H.win[3] - y + 1), raw = rowBytes * nl, buf;
      if (size === raw) buf = new Uint8Array(data);
      else if (H.comp === 1) buf = reconstruct(rleDecode(data, raw));
      else buf = reconstruct(new Uint8Array(root.Inflate.inflate(data, raw)));
      var dvb = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      for (var r = 0; r < nl; r++) {
        var ty = y - H.win[1] + r;
        for (var x = 0; x < w; x++) {
          var d = (ty * w + x) * ch;
          if (gray >= 0) { f[d] = sample(buf, dvb, gray, r, x); if (ch === 2) f[d + 1] = sample(buf, dvb, ci[3], r, x); }
          else { f[d] = sample(buf, dvb, ci[0], r, x); f[d + 1] = sample(buf, dvb, ci[1], r, x); f[d + 2] = sample(buf, dvb, ci[2], r, x); if (ch === 4) f[d + 3] = sample(buf, dvb, ci[3], r, x); }
        }
      }
    }
    return { width: w, height: h, data: root.Pixels.tonemap(f, w, h, ch), pages: 1 };
  }

  async function deflate(src) { var cs = new CompressionStream('deflate'); return new Uint8Array(await new Response(new Blob([src]).stream().pipeThrough(cs)).arrayBuffer()); }
  function forward(raw) {
    var n = raw.length, half = (n + 1) >> 1, t = new Uint8Array(n), i, j = 0;
    for (i = 0; i < n; i += 2) t[j++] = raw[i];
    j = half; for (i = 1; i < n; i += 2) t[j++] = raw[i];
    for (i = n - 1; i > 0; i--) t[i] = (t[i] - t[i - 1] + 128 + 256) & 255;
    return t;
  }
  function rleEncode(src) {
    var out = new Uint8Array(src.length * 2 + 8), op = 0, i = 0, n = src.length;
    while (i < n) {
      var run = 1; while (i + run < n && run < 127 && src[i + run] === src[i]) run++;
      if (run >= 3) { out[op++] = run - 1; out[op++] = src[i]; i += run; continue; }
      var st = i, lit = 0; while (i < n && lit < 127) { var r = 1; while (i + r < n && r < 3 && src[i + r] === src[i]) r++; if (r >= 3) break; i++; lit++; }
      out[op++] = 256 - lit; out.set(src.subarray(st, st + lit), op); op += lit;
    }
    return out.slice(0, op);
  }

  // opts: {type: 'half' | 'float', compression: 'zip' | 'rle' | 'none', alpha: bool}
  async function encode(img, opts) {
    opts = opts || {};
    var w = img.width, h = img.height, d = img.data, P = root.Pixels, half = opts.type !== 'float', alpha = !!opts.alpha, comp = { none: 0, rle: 1, zip: 3 }[opts.compression === undefined ? 'zip' : opts.compression] || 0;
    var names = alpha ? ['A', 'B', 'G', 'R'] : ['B', 'G', 'R'], src = { A: 3, B: 2, G: 1, R: 0 }, bp = half ? 2 : 4, nc = names.length, lines = comp === 3 ? 16 : 1;
    var enc = new TextEncoder(), parts = [];
    function attr(name, type, bytes) { var a = enc.encode(name + '\0' + type + '\0'), o = new Uint8Array(a.length + 4 + bytes.length); o.set(a); new DataView(o.buffer).setInt32(a.length, bytes.length, true); o.set(bytes, a.length + 4); return o; }
    function i32s() { var o = new Uint8Array(arguments.length * 4), dv = new DataView(o.buffer); for (var i = 0; i < arguments.length; i++) dv.setInt32(i * 4, arguments[i], true); return o; }
    function f32(v) { var o = new Uint8Array(4); new DataView(o.buffer).setFloat32(0, v, true); return o; }
    var chl = []; names.forEach(function (n) { var b = new Uint8Array(enc.encode(n + '\0').length + 16), a = enc.encode(n + '\0'); b.set(a); var dvc = new DataView(b.buffer); dvc.setInt32(a.length, half ? 1 : 2, true); dvc.setInt32(a.length + 8, 1, true); dvc.setInt32(a.length + 12, 1, true); chl.push(b); });
    var chBytes = []; chl.forEach(function (b) { chBytes.push.apply(chBytes, b); }); chBytes.push(0);
    parts.push(new Uint8Array([0x76, 0x2f, 0x31, 0x01, 2, 0, 0, 0]));
    parts.push(attr('channels', 'chlist', new Uint8Array(chBytes)));
    parts.push(attr('compression', 'compression', new Uint8Array([comp])));
    parts.push(attr('dataWindow', 'box2i', i32s(0, 0, w - 1, h - 1)));
    parts.push(attr('displayWindow', 'box2i', i32s(0, 0, w - 1, h - 1)));
    parts.push(attr('lineOrder', 'lineOrder', new Uint8Array([0])));
    parts.push(attr('pixelAspectRatio', 'float', f32(1)));
    parts.push(attr('screenWindowCenter', 'v2f', new Uint8Array(8)));
    parts.push(attr('screenWindowWidth', 'float', f32(1)));
    parts.push(new Uint8Array([0]));
    var nblocks = Math.ceil(h / lines), blocks = [], b, x, y, c;
    for (b = 0; b < nblocks; b++) {
      var y0 = b * lines, nl = Math.min(lines, h - y0), raw = new Uint8Array(nl * nc * w * bp), dvr = new DataView(raw.buffer), o = 0;
      for (y = 0; y < nl; y++) for (c = 0; c < nc; c++) for (x = 0; x < w; x++) {
        var px = ((y0 + y) * w + x) * 4, s = src[names[c]], v = s === 3 ? d[px + 3] / 255 : P.srgbToLinear(d[px + s]);
        if (half) dvr.setUint16(o, toHalf(v), true); else dvr.setFloat32(o, v, true); o += bp;
      }
      var data = raw;
      if (comp === 1) { var r = rleEncode(forward(raw)); if (r.length < raw.length) data = r; }
      else if (comp === 3) { var z = await deflate(forward(raw)); if (z.length < raw.length) data = z; }
      var blk = new Uint8Array(8 + data.length), bdv = new DataView(blk.buffer); bdv.setInt32(0, y0, true); bdv.setInt32(4, data.length, true); blk.set(data, 8); blocks.push(blk);
    }
    var headLen = 0; parts.forEach(function (a) { headLen += a.length; });
    var table = new Uint8Array(nblocks * 8), tdv = new DataView(table.buffer), pos = headLen + table.length;
    blocks.forEach(function (blk, i) { tdv.setBigUint64(i * 8, BigInt(pos), true); pos += blk.length; });
    var out = new Uint8Array(pos), q = 0; parts.forEach(function (a) { out.set(a, q); q += a.length; }); out.set(table, q); q += table.length; blocks.forEach(function (blk) { out.set(blk, q); q += blk.length; });
    return out;
  }

  root.ExrCodec = { decode: decode, encode: encode };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.ExrCodec;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
