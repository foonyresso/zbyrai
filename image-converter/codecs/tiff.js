// Кодеки: TIFF (читання й запис). Власний код. Читання: класичний TIFF і BigTIFF, обидва порядки байтів, смуги й плитки, багато сторінок,
// стиснення: без, LZW, PackBits, Deflate; глибина 1–32 біти (ціле й дробове), сірий, RGB, палітра, CMYK, прозорість, предиктор 2, орієнтація.
// Запис: 8 або 16 біт, сірий або RGB, з прозорістю або без, без стиснення / LZW / PackBits / Deflate, кілька сторінок через merge().
// Піксель скрізь: {width, height, data: Uint8ClampedArray RGBA без попереднього множення на прозорість}.
(function (root) {
  var TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8, 17: 8, 18: 8 };
  var MAX_PIXELS = 400e6;

  // ---------------- розбір структури ----------------
  function open(buf) {
    var u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (u8.length < 8) throw new Error('TIFF: файл закороткий');
    var le = u8[0] === 0x49 && u8[1] === 0x49;
    if (!le && !(u8[0] === 0x4d && u8[1] === 0x4d)) throw new Error('TIFF: немає підпису II/MM');
    var magic = dv.getUint16(2, le), big = magic === 43;
    if (magic !== 42 && !big) throw new Error('TIFF: неправильний номер версії');
    var first = big ? u64(dv, 8, le) : dv.getUint32(4, le);
    return { u8: u8, dv: dv, le: le, big: big, first: first };
  }
  function u64(dv, o, le) { var a = dv.getUint32(o, le), b = dv.getUint32(o + 4, le); return le ? b * 4294967296 + a : a * 4294967296 + b; }

  function readIfd(T, off) {
    var dv = T.dv, le = T.le, big = T.big, n, p, tags = {};
    if (off + 2 > T.u8.length) throw new Error('TIFF: IFD за межами файлу');
    if (big) { n = u64(dv, off, le); p = off + 8; } else { n = dv.getUint16(off, le); p = off + 2; }
    var esz = big ? 20 : 12, i;
    for (i = 0; i < n; i++, p += esz) {
      var tag = dv.getUint16(p, le), type = dv.getUint16(p + 2, le), cnt = big ? u64(dv, p + 4, le) : dv.getUint32(p + 4, le);
      var vp = big ? p + 12 : p + 8, sz = (TYPE_SIZE[type] || 1) * cnt, lim = big ? 8 : 4;
      if (sz > lim) vp = big ? u64(dv, vp, le) : dv.getUint32(vp, le);
      tags[tag] = { type: type, count: cnt, off: vp };
    }
    var nextAt = p, next = big ? u64(dv, nextAt, le) : dv.getUint32(nextAt, le);
    return { tags: tags, next: next };
  }
  function val(T, t, i) {
    var dv = T.dv, le = T.le, o = t.off;
    switch (t.type) {
      case 1: case 7: case 2: return T.u8[o + i];
      case 6: return dv.getInt8(o + i);
      case 3: return dv.getUint16(o + i * 2, le);
      case 8: return dv.getInt16(o + i * 2, le);
      case 4: return dv.getUint32(o + i * 4, le);
      case 9: return dv.getInt32(o + i * 4, le);
      case 16: case 18: return u64(dv, o + i * 8, le);
      case 17: return Number(dv.getBigInt64(o + i * 8, le));
      case 11: return dv.getFloat32(o + i * 4, le);
      case 12: return dv.getFloat64(o + i * 8, le);
      case 5: return dv.getUint32(o + i * 8, le) / (dv.getUint32(o + i * 8 + 4, le) || 1);
    }
    return 0;
  }
  function arr(T, t, def) { if (!t) return def; var a = new Array(t.count); for (var i = 0; i < t.count; i++) a[i] = val(T, t, i); return a; }
  function one(T, t, def) { return t ? val(T, t, 0) : def; }

  // Список сторінок (зменшені копії «thumbnail» з бітом 1 пропускаються).
  function pages(T) {
    var list = [], off = T.first, seen = {};
    while (off && !seen[off] && off < T.u8.length) {
      seen[off] = 1;
      var ifd = readIfd(T, off), sub = one(T, ifd.tags[254], 0);
      if (!(sub & 1) && ifd.tags[256]) list.push(ifd);
      off = ifd.next;
      if (list.length > 4000) break;
    }
    return list;
  }

  function params(T, ifd) {
    var t = ifd.tags, P = { T: T };
    P.w = one(T, t[256], 0); P.h = one(T, t[257], 0);
    P.spp = one(T, t[277], 1);
    P.bps = arr(T, t[258], [1]); while (P.bps.length < P.spp) P.bps.push(P.bps[0]);
    P.bits = P.bps[0];
    P.fmt = one(T, t[339], 1);
    P.comp = one(T, t[259], 1);
    P.photo = one(T, t[262], P.spp >= 3 ? 2 : 1);
    P.planar = one(T, t[284], 1) === 2;
    P.pred = one(T, t[317], 1);
    P.fill = one(T, t[266], 1);
    P.orient = one(T, t[274], 1);
    P.extra = arr(T, t[338], []);
    P.cmap = t[320] ? arr(T, t[320], null) : null;
    P.tiled = !!t[322];
    if (P.tiled) { P.tw = one(T, t[322], 0); P.th = one(T, t[323], 0); P.offs = arr(T, t[324], []); P.cnts = arr(T, t[325], []); }
    else { P.rps = Math.min(one(T, t[278], P.h) || P.h, P.h); P.offs = arr(T, t[273], []); P.cnts = arr(T, t[279], []); }
    if (!P.w || !P.h) throw new Error('TIFF: нульовий розмір');
    if (P.w * P.h > MAX_PIXELS) throw new Error('TIFF: зображення завелике (' + P.w + '×' + P.h + ')');
    for (var i = 1; i < P.bps.length; i++) if (P.bps[i] !== P.bits) throw new Error('TIFF: різна глибина каналів не підтримується');
    if (P.fill !== 1) throw new Error('TIFF: зворотний порядок бітів не підтримується');
    if (P.fmt !== 1 && P.fmt !== 2 && P.fmt !== 3) P.fmt = 1;
    if (P.fmt === 3 && P.bits !== 32 && P.bits !== 64 && P.bits !== 16) throw new Error('TIFF: дробові дані цієї глибини не підтримуються');
    if (P.bits > 16 && P.bits !== 32 && P.bits !== 64) throw new Error('TIFF: глибина ' + P.bits + ' біт не підтримується');
    if (P.photo === 6 || P.photo === 8 || P.photo === 9 || P.photo === 10 || P.photo === 32803 || P.photo === 34892) {
      if (P.photo === 6) throw new Error('TIFF: колірна модель YCbCr не підтримується');
      throw new Error('TIFF: колірна модель ' + P.photo + ' не підтримується');
    }
    P.nColor = P.photo === 2 ? 3 : P.photo === 5 ? 4 : 1;
    if (P.photo === 5 && one(T, t[332], 1) !== 1) throw new Error('TIFF: CMYK із нестандартним набором фарб не підтримується');
    if (P.photo === 3 && !P.cmap) throw new Error('TIFF: немає палітри');
    if (P.spp < P.nColor) throw new Error('TIFF: замало каналів');
    P.alphaIdx = -1;
    if (P.spp > P.nColor) { var ex = P.extra[0]; if (ex === 1 || ex === 2) { P.alphaIdx = P.nColor; P.assoc = ex === 1; } }
    return P;
  }

  // ---------------- розпаковка ----------------
  function lzwDecode(src, expected) {
    var out = new Uint8Array(expected || 1 << 16), op = 0;
    var prefix = new Int32Array(4096), suffix = new Uint8Array(4096), len = new Int32Array(4096), stack = new Uint8Array(4097);
    var i, size = 9, next = 258, prev = -1, bitbuf = 0, bitcnt = 0, pos = 0, n = src.length;
    for (i = 0; i < 256; i++) { suffix[i] = i; len[i] = 1; prefix[i] = -1; }
    function ensure(k) { if (op + k > out.length) { var b = new Uint8Array(Math.max(out.length * 2, op + k)); b.set(out); out = b; } }
    for (;;) {
      while (bitcnt < size) { if (pos >= n) { bitbuf = bitbuf << (size - bitcnt); bitcnt = size; } else { bitbuf = (bitbuf << 8) | src[pos++]; bitcnt += 8; } }
      var code = (bitbuf >>> (bitcnt - size)) & ((1 << size) - 1); bitcnt -= size; bitbuf &= (1 << bitcnt) - 1;
      if (code === 257) break;
      if (code === 256) { size = 9; next = 258; prev = -1; if (pos >= n && bitcnt < 9) break; continue; }
      if (prev === -1) {
        if (code > 255) break;
        ensure(1); out[op++] = code; prev = code; continue;
      }
      var cur = code, l;
      if (code < next) { l = len[code]; }
      else if (code === next) { l = len[prev] + 1; }
      else break;
      ensure(l);
      // записуємо рядок коду з кінця
      var w = op + l - 1, c = code;
      if (code === next) { out[w--] = firstOf(prev); c = prev; }
      while (c >= 0 && w >= op) { out[w--] = suffix[c]; c = prefix[c]; }
      // новий запис: prev + перший символ поточного рядка
      if (next < 4096) { prefix[next] = prev; suffix[next] = out[op]; len[next] = len[prev] + 1; next++; }
      op += l; prev = cur;
      if (next + 1 >= (1 << size) && size < 12) size++;
      if (pos >= n && bitcnt === 0) break;
    }
    function firstOf(c) { while (prefix[c] >= 0) c = prefix[c]; return suffix[c]; }
    return out.subarray(0, op);
  }

  function packbitsDecode(src, expected) {
    var out = new Uint8Array(expected), op = 0, ip = 0;
    while (ip < src.length && op < expected) {
      var n = src[ip++]; if (n > 127) n -= 256;
      if (n >= 0) { var c = n + 1; while (c-- && op < expected) out[op++] = src[ip++]; }
      else if (n !== -128) { var v = src[ip++], r = 1 - n; while (r-- && op < expected) out[op++] = v; }
    }
    return out;
  }

  function unpredict(P, raw, rows, rowBytes, w) {
    if (P.pred === 1) return;
    if (P.pred !== 2) throw new Error('TIFF: предиктор ' + P.pred + ' не підтримується');
    var spp = P.planar ? 1 : P.spp, r, i;
    for (r = 0; r < rows; r++) {
      var o = r * rowBytes;
      if (P.bits === 8) { for (i = spp; i < w * spp; i++) raw[o + i] = (raw[o + i] + raw[o + i - spp]) & 255; }
      else if (P.bits === 16) {
        var dv = new DataView(raw.buffer, raw.byteOffset + o, rowBytes), le = P.T.le;
        for (i = spp; i < w * spp; i++) dv.setUint16(i * 2, (dv.getUint16(i * 2, le) + dv.getUint16((i - spp) * 2, le)) & 65535, le);
      } else throw new Error('TIFF: предиктор для ' + P.bits + ' біт не підтримується');
    }
  }

  function chunk(P, idx, rows, w) {
    var spp = P.planar ? 1 : P.spp, rowBytes = Math.ceil(w * spp * P.bits / 8), expected = rows * rowBytes;
    var off = P.offs[idx], cnt = P.cnts[idx];
    if (off === undefined) throw new Error('TIFF: немає даних смуги ' + idx);
    var src = P.T.u8.subarray(off, Math.min(P.T.u8.length, off + (cnt === undefined ? expected : cnt))), raw;
    switch (P.comp) {
      case 1: raw = src; break;
      case 5: raw = lzwDecode(src, expected); break;
      case 32773: raw = packbitsDecode(src, expected); break;
      case 8: case 32946: raw = root.Inflate.inflate(src, expected); break;
      case 7: throw new Error('TIFF: стиснення JPEG усередині TIFF не підтримується');
      case 34712: throw new Error('TIFF: стиснення JPEG 2000 не підтримується');
      case 50000: throw new Error('TIFF: стиснення ZSTD не підтримується');
      case 34925: throw new Error('TIFF: стиснення LZMA не підтримується');
      case 3: case 4: case 2: throw new Error('TIFF: факсове стиснення (CCITT) не підтримується');
      default: throw new Error('TIFF: стиснення ' + P.comp + ' не підтримується');
    }
    if (raw.length < expected) { var b = new Uint8Array(expected); b.set(raw); raw = b; }
    else if (raw.length > expected) raw = raw.subarray(0, expected);
    if (raw === src) raw = new Uint8Array(raw); // предиктор змінює дані: копія
    unpredict(P, raw, rows, rowBytes, w);
    return raw;
  }

  // ---------------- перетворення в RGBA ----------------
  // Читає n значень вибірок у Uint16Array; для 32/64 біт повертає 16-бітні значення. Повертає максимум значення.
  function unpackSamples(P, raw, off, n, out, outStep, outOff) {
    var bits = P.bits, le = P.T.le, i, dv, M = 65535;
    if (bits === 8) { for (i = 0; i < n; i++) out[outOff + i * outStep] = raw[off + i]; return 255; }
    if (bits < 8) {
      var per = 8 / bits, mask = (1 << bits) - 1;
      for (i = 0; i < n; i++) out[outOff + i * outStep] = (raw[off + ((i / per) | 0)] >> (8 - bits - (i % per) * bits)) & mask;
      return mask;
    }
    dv = new DataView(raw.buffer, raw.byteOffset + off, raw.length - off);
    if (bits === 16) {
      if (P.fmt === 3) { for (i = 0; i < n; i++) out[outOff + i * outStep] = clamp16(half(dv.getUint16(i * 2, le)) * 65535); return 65535; }
      if (P.fmt === 2) { for (i = 0; i < n; i++) out[outOff + i * outStep] = dv.getInt16(i * 2, le) + 32768; return 65535; }
      for (i = 0; i < n; i++) out[outOff + i * outStep] = dv.getUint16(i * 2, le);
      return 65535;
    }
    if (bits === 32) {
      if (P.fmt === 3) { for (i = 0; i < n; i++) out[outOff + i * outStep] = clamp16(dv.getFloat32(i * 4, le) * 65535); }
      else if (P.fmt === 2) { for (i = 0; i < n; i++) out[outOff + i * outStep] = (dv.getInt32(i * 4, le) >> 16) + 32768; }
      else { for (i = 0; i < n; i++) out[outOff + i * outStep] = dv.getUint32(i * 4, le) >>> 16; }
      return M;
    }
    for (i = 0; i < n; i++) out[outOff + i * outStep] = clamp16(dv.getFloat64(i * 8, le) * 65535);
    return M;
  }
  function clamp16(v) { return v > 65535 ? 65535 : v > 0 ? v + 0.5 | 0 : 0; }
  function half(h) {
    var s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, f = h & 1023;
    if (!e) return s * Math.pow(2, -14) * (f / 1024);
    if (e === 31) return f ? 0 : s;
    return s * Math.pow(2, e - 15) * (1 + f / 1024);
  }

  // Перетворює «rows» рядків смуги/плитки у RGBA: dst (stride у пікселях), стовпець dx, ширина w (до clipW пікселів).
  function toRGBA(P, planes, rows, w, dst, dstStride, dx, dy, clipW) {
    var spp = P.spp, bits = P.bits, r, i, k;
    var cw = Math.min(w, clipW), planar = P.planar;
    var rowBytes = Math.ceil(w * (planar ? 1 : spp) * bits / 8);
    // швидкий шлях: 8 біт, чанки, RGB/RGBA/сірий, ціле
    if (bits === 8 && P.fmt === 1 && !planar && (P.photo === 2 || P.photo === 1) && !P.assoc && (P.alphaIdx >= 0 || spp === P.nColor) && (spp === 3 || spp === 4 || spp === 1 || spp === 2)) {
      var src = planes[0], inv = false;
      for (r = 0; r < rows; r++) {
        var so = r * rowBytes, d = ((dy + r) * dstStride + dx) * 4;
        if (spp === 4) for (i = 0; i < cw; i++, so += 4, d += 4) { dst[d] = src[so]; dst[d + 1] = src[so + 1]; dst[d + 2] = src[so + 2]; dst[d + 3] = src[so + 3]; }
        else if (spp === 3) for (i = 0; i < cw; i++, so += 3, d += 4) { dst[d] = src[so]; dst[d + 1] = src[so + 1]; dst[d + 2] = src[so + 2]; dst[d + 3] = 255; }
        else if (spp === 2) for (i = 0; i < cw; i++, so += 2, d += 4) { dst[d] = dst[d + 1] = dst[d + 2] = src[so]; dst[d + 3] = src[so + 1]; }
        else for (i = 0; i < cw; i++, so++, d += 4) { dst[d] = dst[d + 1] = dst[d + 2] = src[so]; dst[d + 3] = 255; }
      }
      if (P.photo === 1 && false) inv = false;
      return;
    }
    var vals = new Uint16Array(w * spp), M = 255, lut = null;
    for (r = 0; r < rows; r++) {
      if (planar) { for (k = 0; k < spp; k++) M = unpackSamples(P, planes[k], r * rowBytes, w, vals, spp, k); }
      else M = unpackSamples(P, planes[0], r * rowBytes, w * spp, vals, 1, 0);
      if (!lut || lut.M !== M) { lut = new Uint8Array(M + 1); for (i = 0; i <= M; i++) lut[i] = Math.round(i * 255 / M); lut.M = M; }
      var d2 = ((dy + r) * dstStride + dx) * 4;
      for (i = 0; i < cw; i++, d2 += 4) {
        var o = i * spp, R, G, B, A = 255;
        if (P.photo === 2) { R = lut[vals[o]]; G = lut[vals[o + 1]]; B = lut[vals[o + 2]]; }
        else if (P.photo === 3) { var ix = vals[o], n = P.cmap.length / 3; R = P.cmap[ix] >> 8; G = P.cmap[n + ix] >> 8; B = P.cmap[2 * n + ix] >> 8; }
        else if (P.photo === 5) {
          var c = lut[vals[o]], m = lut[vals[o + 1]], y = lut[vals[o + 2]], kk = 255 - lut[vals[o + 3]];
          R = (255 - c) * kk / 255 | 0; G = (255 - m) * kk / 255 | 0; B = (255 - y) * kk / 255 | 0;
        } else { var gv = lut[vals[o]]; if (P.photo === 0) gv = 255 - gv; R = G = B = gv; }
        if (P.alphaIdx >= 0) {
          A = lut[vals[o + P.alphaIdx]];
          if (P.assoc && A > 0 && A < 255) { R = Math.min(255, R * 255 / A | 0); G = Math.min(255, G * 255 / A | 0); B = Math.min(255, B * 255 / A | 0); }
        }
        dst[d2] = R; dst[d2 + 1] = G; dst[d2 + 2] = B; dst[d2 + 3] = A;
      }
    }
  }

  // Орієнтація TIFF (1..8) → нові пікселі.
  function orient(img, o) {
    if (o < 2 || o > 8) return img;
    var w = img.width, h = img.height, s = img.data, swap = o >= 5, nw = swap ? h : w, nh = swap ? w : h, d = new Uint8ClampedArray(s.length), x, y;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      var nx, ny;
      switch (o) {
        case 2: nx = w - 1 - x; ny = y; break;
        case 3: nx = w - 1 - x; ny = h - 1 - y; break;
        case 4: nx = x; ny = h - 1 - y; break;
        case 5: nx = y; ny = x; break;
        case 6: nx = h - 1 - y; ny = x; break;
        case 7: nx = h - 1 - y; ny = w - 1 - x; break;
        default: nx = y; ny = w - 1 - x;
      }
      var si = (y * w + x) * 4, di = (ny * nw + nx) * 4;
      d[di] = s[si]; d[di + 1] = s[si + 1]; d[di + 2] = s[si + 2]; d[di + 3] = s[si + 3];
    }
    return { width: nw, height: nh, data: d };
  }

  // Скільки сторінок і розмір першої.
  function info(buf) {
    var T = open(buf), list = pages(T);
    if (!list.length) throw new Error('TIFF: немає зображень');
    var P = params(T, list[0]), o = P.orient >= 5;
    return { pages: list.length, width: o ? P.h : P.w, height: o ? P.w : P.h, alpha: P.alphaIdx >= 0 };
  }

  // Декодує сторінку. opts.maxSide: якщо менша за розмір, повертається зменшена копія (усереднення рядків прямо під час читання: без повної RGBA-копії).
  async function decode(buf, opts) {
    opts = opts || {};
    var T = open(buf), list = pages(T), pg = Math.max(0, Math.min(list.length - 1, opts.page | 0));
    if (!list.length) throw new Error('TIFF: немає зображень');
    var P = params(T, list[pg]), W = P.w, H = P.h, k = opts.maxSide > 0 ? Math.min(1, opts.maxSide / Math.max(W, H)) : 1;
    var tw = k < 1 ? Math.max(1, Math.round(W * k)) : W, th = k < 1 ? Math.max(1, Math.round(H * k)) : H;
    var out = new Uint8ClampedArray(tw * th * 4), sums = null, hasAlpha = P.alphaIdx >= 0;
    if (k < 1) sums = new Float64Array(tw * th * 5);
    var nPlanes = P.planar ? P.spp : 1, yield_ = opts.yield;
    // sink: приймає блок RGBA (bw×rows) і кладе в out або в суми
    function sink(block, bw, rows, x0, y0) {
      if (!sums) return; // повний режим пише одразу в out
      var r, i;
      for (r = 0; r < rows; r++) {
        var ty = Math.min(th - 1, ((y0 + r) * th / H) | 0), row = r * bw * 4;
        for (i = 0; i < bw; i++) {
          var tx = Math.min(tw - 1, ((x0 + i) * tw / W) | 0), s = (ty * tw + tx) * 5, p = row + i * 4, a = block[p + 3];
          sums[s] += block[p] * a; sums[s + 1] += block[p + 1] * a; sums[s + 2] += block[p + 2] * a; sums[s + 3] += a; sums[s + 4]++;
        }
      }
    }
    var step = 0;
    async function tick() { if (yield_ && (++step % 8) === 0) await yield_(); }
    if (!P.tiled) {
      var rps = P.rps, per = Math.ceil(H / rps), s0, s1, i1;
      for (s0 = 0; s0 < per; s0++) {
        var rows = Math.min(rps, H - s0 * rps), planes = [];
        for (i1 = 0; i1 < nPlanes; i1++) planes.push(chunk(P, i1 * per + s0, rows, W));
        if (sums) { var blk = new Uint8ClampedArray(W * rows * 4); toRGBA(P, planes, rows, W, blk, W, 0, 0, W); sink(blk, W, rows, 0, s0 * rps); }
        else toRGBA(P, planes, rows, W, out, W, 0, s0 * rps, W);
        await tick();
      }
    } else {
      var tx = Math.ceil(W / P.tw), ty = Math.ceil(H / P.th), perPlane = tx * ty, a, b, i2;
      for (b = 0; b < ty; b++) {
        var rowsB = Math.min(P.th, H - b * P.th), band = sums ? new Uint8ClampedArray(W * rowsB * 4) : null;
        for (a = 0; a < tx; a++) {
          var pl = [];
          for (i2 = 0; i2 < nPlanes; i2++) pl.push(chunk(P, i2 * perPlane + b * tx + a, P.th, P.tw));
          if (sums) toRGBA(P, pl, rowsB, P.tw, band, W, a * P.tw, 0, Math.min(P.tw, W - a * P.tw));
          else toRGBA(P, pl, rowsB, P.tw, out, W, a * P.tw, b * P.th, Math.min(P.tw, W - a * P.tw));
        }
        if (sums) sink(band, W, rowsB, 0, b * P.th);
        await tick();
      }
    }
    if (sums) {
      for (var i = 0; i < tw * th; i++) {
        var s = i * 5, a2 = sums[s + 3], cnt = sums[s + 4], d = i * 4;
        if (cnt === 0) continue;
        if (a2 > 0) { out[d] = sums[s] / a2; out[d + 1] = sums[s + 1] / a2; out[d + 2] = sums[s + 2] / a2; }
        out[d + 3] = a2 / cnt;
      }
    }
    var res = orient({ width: tw, height: th, data: out, alpha: hasAlpha }, P.orient), sw = P.orient >= 5;
    res.srcWidth = sw ? H : W; res.srcHeight = sw ? W : H; res.pages = list.length; res.alpha = hasAlpha;
    return res;
  }

  // ---------------- запис ----------------
  function lzwEncode(src) {
    var HS = 9973, keys = new Int32Array(HS), vals = new Int32Array(HS), out = new Uint8Array(Math.max(256, src.length + (src.length >> 3) + 64)), op = 0;
    var bitbuf = 0, bitcnt = 0, size = 9, free = 258, maxcode = 511, i;
    function emit(code) {
      bitbuf = (bitbuf << size) | code; bitcnt += size;
      while (bitcnt >= 8) { if (op >= out.length) { var nb = new Uint8Array(out.length * 2); nb.set(out); out = nb; } out[op++] = (bitbuf >>> (bitcnt - 8)) & 255; bitcnt -= 8; }
      bitbuf &= (1 << bitcnt) - 1;
    }
    function reset() { keys.fill(-1); size = 9; free = 258; maxcode = 511; }
    reset(); emit(256);
    if (src.length) {
      var ent = src[0];
      for (i = 1; i < src.length; i++) {
        var c = src[i], key = (ent << 8) | c, h = Math.imul(key, 2654435761) >>> 0; h %= HS;
        while (keys[h] !== -1 && keys[h] !== key) { h++; if (h === HS) h = 0; }
        if (keys[h] === key) { ent = vals[h]; continue; }
        emit(ent);
        keys[h] = key; vals[h] = free++;
        ent = c;
        if (free === 4094) { emit(256); reset(); }
        else if (free > maxcode) { size++; maxcode = (1 << size) - 1; }
      }
      emit(ent);
      // після останнього коду декодер теж додає запис: узгоджуємо розмір перед EOI
      free++;
      if (free > maxcode && size < 12) { size++; maxcode = (1 << size) - 1; }
    }
    emit(257);
    if (bitcnt > 0) { out[op++] = (bitbuf << (8 - bitcnt)) & 255; }
    return out.slice(0, op);
  }

  function packbitsEncode(src) {
    var out = new Uint8Array(src.length + (src.length >> 6) + 16), op = 0, i = 0, n = src.length;
    while (i < n) {
      var run = 1; while (i + run < n && run < 128 && src[i + run] === src[i]) run++;
      if (run >= 3) { out[op++] = 257 - run; out[op++] = src[i]; i += run; continue; }
      var st = i, lit = 0;
      while (i < n && lit < 128) {
        var r = 1; while (i + r < n && r < 3 && src[i + r] === src[i]) r++;
        if (r >= 3) break; i++; lit++;
      }
      out[op++] = lit - 1; out.set(src.subarray(st, st + lit), op); op += lit;
    }
    return out.slice(0, op);
  }

  async function deflate(src) {
    var cs = new CompressionStream('deflate');
    var res = new Response(new Blob([src]).stream().pipeThrough(cs));
    return new Uint8Array(await res.arrayBuffer());
  }

  // Рядки (RGBA → вибрані канали). o: {depth: 8|16, gray, alpha, compression}
  function packRows(img, o, y0, rows) {
    var w = img.width, s = img.data, ch = (o.gray ? 1 : 3) + (o.alpha ? 1 : 0), bytes = o.depth === 16 ? 2 : 1;
    var out = new Uint8Array(w * rows * ch * bytes), op = 0, x, y;
    for (y = y0; y < y0 + rows; y++) for (x = 0; x < w; x++) {
      var p = (y * w + x) * 4, v;
      for (var c = 0; c < ch; c++) {
        if (o.gray && c === 0) v = (s[p] * 54 + s[p + 1] * 183 + s[p + 2] * 19 + 128) >> 8;
        else if (!o.gray && c < 3) v = s[p + c];
        else v = s[p + 3];
        if (bytes === 2) { out[op++] = v; out[op++] = v; } else out[op++] = v; // 16 біт: v*257 у порядку little-endian (молодший = старший)
      }
    }
    return out;
  }

  // Кодує одну сторінку. Повертає Uint8Array повного TIFF (II, класичний).
  async function encode(img, opts) {
    var o = Object.assign({ depth: 8, gray: false, alpha: false, compression: 'lzw' }, opts || {});
    var w = img.width, h = img.height, ch = (o.gray ? 1 : 3) + (o.alpha ? 1 : 0), bytes = o.depth === 16 ? 2 : 1;
    var rowBytes = w * ch * bytes, rps = Math.max(1, Math.min(h, Math.floor(262144 / rowBytes)));
    var comp = { none: 1, lzw: 5, packbits: 32773, deflate: 8 }[o.compression] || 1, usePred = (comp === 5 || comp === 8) && o.depth === 8;
    var chunks = [], sizes = [], pos = 8, y;
    for (y = 0; y < h; y += rps) {
      var rows = Math.min(rps, h - y), raw = packRows(img, o, y, rows);
      if (usePred) for (var r = 0; r < rows; r++) for (var i = w * ch - 1; i >= ch; i--) raw[r * rowBytes + i] = (raw[r * rowBytes + i] - raw[r * rowBytes + i - ch]) & 255;
      var data = comp === 5 ? lzwEncode(raw) : comp === 32773 ? packbitsEncode(raw) : comp === 8 ? await deflate(raw) : raw;
      chunks.push(data); sizes.push(data.length); pos += data.length + (data.length & 1);
    }
    if (pos > 4e9) throw new Error('TIFF: результат більший за 4 ГБ');
    var nStrips = chunks.length, extraBytes = 0, entries = [];
    function add(tag, type, count, value) { entries.push({ tag: tag, type: type, count: count, value: value }); }
    add(256, 4, 1, w); add(257, 4, 1, h);
    add(258, 3, ch, new Array(ch).fill(o.depth)); add(259, 3, 1, comp);
    add(262, 3, 1, o.gray ? 1 : 2);
    add(273, 4, nStrips, null); add(277, 3, 1, ch); add(278, 4, 1, rps); add(279, 4, nStrips, sizes);
    add(282, 5, 1, [72, 1]); add(283, 5, 1, [72, 1]); add(284, 3, 1, 1); add(296, 3, 1, 2);
    add(305, 2, 7, 'Zbyrai\0');
    if (usePred) add(317, 3, 1, 2);
    if (o.alpha) add(338, 3, 1, 2);
    entries.sort(function (a, b) { return a.tag - b.tag; });
    var sz = { 2: 1, 3: 2, 4: 4, 5: 8 };
    // розкладка: [заголовок][дані смуг][великі значення][IFD]
    var offs = [], p = 8, j;
    for (j = 0; j < nStrips; j++) { offs.push(p); p += chunks[j].length + (chunks[j].length & 1); }
    entries.forEach(function (e) { if (e.tag === 273) e.value = offs; });
    var valAt = p;
    entries.forEach(function (e) { var n = sz[e.type] * e.count; if (n > 4) { e.at = valAt; valAt += n + (n & 1); } });
    var ifdAt = valAt, total = ifdAt + 2 + entries.length * 12 + 4, buf = new Uint8Array(total), dv = new DataView(buf.buffer);
    buf[0] = 0x49; buf[1] = 0x49; dv.setUint16(2, 42, true); dv.setUint32(4, ifdAt, true);
    for (j = 0; j < nStrips; j++) buf.set(chunks[j], offs[j]);
    function put(off, type, v) { if (type === 3) dv.setUint16(off, v, true); else if (type === 4) dv.setUint32(off, v, true); else if (type === 2) buf[off] = v.charCodeAt(0); }
    function putVals(off, e) {
      if (e.type === 2) { for (var i = 0; i < e.value.length; i++) buf[off + i] = e.value.charCodeAt(i); return; }
      if (e.type === 5) { dv.setUint32(off, e.value[0], true); dv.setUint32(off + 4, e.value[1], true); return; }
      var arr = Array.isArray(e.value) ? e.value : [e.value], s = sz[e.type];
      for (var i = 0; i < arr.length; i++) put(off + i * s, e.type, arr[i]);
    }
    dv.setUint16(ifdAt, entries.length, true);
    entries.forEach(function (e, i) {
      var q = ifdAt + 2 + i * 12; dv.setUint16(q, e.tag, true); dv.setUint16(q + 2, e.type, true); dv.setUint32(q + 4, e.count, true);
      if (e.at !== undefined) { dv.setUint32(q + 8, e.at, true); putVals(e.at, e); } else putVals(q + 8, e);
    });
    dv.setUint32(ifdAt + 2 + entries.length * 12, 0, true);
    return buf;
  }

  // Склеює кілька однокадрових TIFF (створених цим кодеком) в один багатосторінковий.
  function merge(files) {
    var parts = [], total = 8, metas = [], i;
    files.forEach(function (f) {
      var T = open(f); if (T.big || !T.le) throw new Error('TIFF: склеювання підтримує лише власні файли');
      var ifd = readIfd(T, T.first), strips = arr(T, ifd.tags[273], []), cnts = arr(T, ifd.tags[279], []);
      metas.push({ T: T, ifd: ifd, strips: strips, cnts: cnts });
    });
    var chunks = [{ data: null, at: 0 }]; // заголовок додамо в кінці
    var pos = 8, prevNextAt = 4, out = [];
    var header = new Uint8Array(8); header[0] = 0x49; header[1] = 0x49; header[2] = 42;
    out.push(header);
    var headerDv = new DataView(header.buffer), patches = [];
    metas.forEach(function (m, idx) {
      var T = m.T, ifd = m.ifd, newOffs = [], j;
      for (j = 0; j < m.strips.length; j++) {
        var d = T.u8.subarray(m.strips[j], m.strips[j] + m.cnts[j]); out.push(d); newOffs.push(pos); pos += d.length;
        if (d.length & 1) { out.push(new Uint8Array(1)); pos++; }
      }
      var tags = Object.keys(ifd.tags).map(Number).sort(function (a, b) { return a - b; }), sz = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 };
      var ent = tags.map(function (t) { var e = ifd.tags[t], n = (sz[e.type] || 1) * e.count; return { tag: t, e: e, n: n }; });
      var valsAt = pos, bufVals = [];
      ent.forEach(function (x) {
        if (x.tag === 273) { x.n = 4 * x.e.count; x.nv = newOffs; }
        if (x.n > 4) { x.at = valsAt; valsAt += x.n + (x.n & 1); }
      });
      var vbuf = new Uint8Array(valsAt - pos), vdv = new DataView(vbuf.buffer);
      ent.forEach(function (x) {
        if (x.at === undefined) return;
        var o = x.at - pos;
        if (x.nv) newOffs.forEach(function (v, i) { vdv.setUint32(o + i * 4, v, true); });
        else vbuf.set(T.u8.subarray(x.e.off, x.e.off + x.n), o);
      });
      out.push(vbuf); pos = valsAt;
      var ifdBuf = new Uint8Array(2 + ent.length * 12 + 4), idv = new DataView(ifdBuf.buffer);
      idv.setUint16(0, ent.length, true);
      ent.forEach(function (x, i) {
        var q = 2 + i * 12; idv.setUint16(q, x.tag, true); idv.setUint16(q + 2, x.e.type, true); idv.setUint32(q + 4, x.e.count, true);
        if (x.at !== undefined) idv.setUint32(q + 8, x.at, true);
        else if (x.nv) idv.setUint32(q + 8, x.nv[0], true);
        else for (var b = 0; b < 4; b++) ifdBuf[q + 8 + b] = T.u8[x.e.off + b];
      });
      var ifdAt = pos;
      patches.push({ ifdAt: ifdAt, nextAt: ifdAt + 2 + ent.length * 12, buf: ifdBuf });
      out.push(ifdBuf); pos += ifdBuf.length;
    });
    headerDv.setUint32(4, patches[0].ifdAt, true);
    for (i = 0; i < patches.length - 1; i++) new DataView(patches[i].buf.buffer).setUint32(patches[i].buf.length - 4, patches[i + 1].ifdAt, true);
    var res = new Uint8Array(pos), q = 0;
    out.forEach(function (b) { res.set(b, q); q += b.length; });
    return res;
  }

  root.TiffCodec = { orient: orient, info: info, decode: decode, encode: encode, merge: merge, lzwEncode: lzwEncode, lzwDecode: lzwDecode, packbitsEncode: packbitsEncode, packbitsDecode: packbitsDecode };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.TiffCodec;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
