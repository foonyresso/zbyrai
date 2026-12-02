// Кодеки: GIF (читання й запис, анімація). Власний код. Читання: усі кадри (як сторінки) з урахуванням методів видалення кадру, прозорості, локальних палітр, черезрядковості.
// Запис: кадр із палітрою до 256 кольорів (медіанний розріз, за бажанням розсіювання Флойда–Стейнберга), прозорість 1 біт; merge() склеює кадри в анімацію.
(function (root) {
  // ---------- читання ----------
  function lzwDecode(data, minCode, n) {
    var clear = 1 << minCode, eoi = clear + 1, size = minCode + 1, next = eoi + 1, out = new Uint8Array(n), op = 0;
    var prefix = new Int32Array(4096), suffix = new Uint8Array(4096), stack = new Uint8Array(4097), bitbuf = 0, bitcnt = 0, ip = 0, prev = -1, first = 0, i;
    for (i = 0; i < clear; i++) suffix[i] = i;
    while (op < n) {
      while (bitcnt < size) { if (ip >= data.length) return out; bitbuf |= data[ip++] << bitcnt; bitcnt += 8; }
      var code = bitbuf & ((1 << size) - 1); bitbuf >>>= size; bitcnt -= size;
      if (code === clear) { size = minCode + 1; next = eoi + 1; prev = -1; continue; }
      if (code === eoi) break;
      if (prev === -1) { out[op++] = suffix[code]; prev = code; first = code; continue; }
      var cur = code, sp = 0;
      if (code >= next) { stack[sp++] = first; cur = prev; }
      while (cur >= clear) { stack[sp++] = suffix[cur]; cur = prefix[cur]; }
      first = suffix[cur]; stack[sp++] = first;
      while (sp > 0 && op < n) out[op++] = stack[--sp];
      if (next < 4096) { prefix[next] = prev; suffix[next] = first; next++; if (next === (1 << size) && size < 12) size++; }
      prev = code;
    }
    return out;
  }

  function parse(u8) {
    if (u8.length < 13 || u8[0] !== 71 || u8[1] !== 73 || u8[2] !== 70) throw new Error('GIF: немає підпису GIF');
    var W = u8[6] | (u8[7] << 8), H = u8[8] | (u8[9] << 8), flags = u8[10], bg = u8[11], p = 13, gct = null, frames = [], gce = null, loop = null;
    if (flags & 0x80) { var n = 3 << ((flags & 7) + 1); gct = u8.subarray(p, p + n); p += n; }
    while (p < u8.length) {
      var b = u8[p++];
      if (b === 0x3b) break;
      if (b === 0x21) {
        var label = u8[p++];
        if (label === 0xf9) { gce = { disposal: (u8[p + 1] >> 2) & 7, trans: (u8[p + 1] & 1) ? u8[p + 4] : -1, delay: (u8[p + 2] | (u8[p + 3] << 8)) * 10 }; }
        else if (label === 0xff && u8[p] === 11 && String.fromCharCode.apply(null, u8.subarray(p + 1, p + 9)) === 'NETSCAPE') loop = u8[p + 13] | (u8[p + 14] << 8);
        while (u8[p] !== 0 && p < u8.length) p += u8[p] + 1; p++;
      } else if (b === 0x2c) {
        var f = { x: u8[p] | (u8[p + 1] << 8), y: u8[p + 2] | (u8[p + 3] << 8), w: u8[p + 4] | (u8[p + 5] << 8), h: u8[p + 6] | (u8[p + 7] << 8) }, fl = u8[p + 8]; p += 9;
        f.interlace = !!(fl & 0x40); f.pal = gct;
        if (fl & 0x80) { var ln = 3 << ((fl & 7) + 1); f.pal = u8.subarray(p, p + ln); p += ln; }
        f.min = u8[p++]; var parts = [], total = 0;
        while (p < u8.length && u8[p] !== 0) { parts.push(u8.subarray(p + 1, p + 1 + u8[p])); total += u8[p]; p += u8[p] + 1; } p++;
        var buf = new Uint8Array(total), q = 0; parts.forEach(function (c) { buf.set(c, q); q += c.length; });
        f.data = buf; f.gce = gce || { disposal: 0, trans: -1, delay: 0 }; gce = null; frames.push(f);
        if (frames.length > 5000) break;
      } else break;
    }
    return { w: W, h: H, frames: frames, loop: loop, bg: bg };
  }

  function decode(u8, opts) {
    var g = parse(u8); if (!g.frames.length) throw new Error('GIF: немає кадрів');
    var W = g.w || g.frames[0].w, H = g.h || g.frames[0].h, up = Math.max(0, Math.min(g.frames.length - 1, (opts && opts.page) | 0));
    if (!W || !H || W * H > 400e6) throw new Error('GIF: неправильний розмір');
    var canvas = new Uint8ClampedArray(W * H * 4), result = null, prev = null;
    for (var n = 0; n <= up; n++) {
      var f = g.frames[n], pix = lzwDecode(f.data, f.min, f.w * f.h), rows = null, y, x;
      if (f.interlace) { rows = []; var passes = [[0, 8], [4, 8], [2, 4], [1, 2]]; passes.forEach(function (ps) { for (var r = ps[0]; r < f.h; r += ps[1]) rows.push(r); }); }
      var restore = f.gce.disposal === 3 ? canvas.slice() : null;
      if (!f.pal) throw new Error('GIF: немає палітри');
      for (y = 0; y < f.h; y++) {
        var ty = f.y + (rows ? rows[y] : y); if (ty >= H) continue;
        for (x = 0; x < f.w; x++) {
          var tx = f.x + x; if (tx >= W) continue;
          var ci = pix[y * f.w + x]; if (ci === f.gce.trans) continue;
          var o = (ty * W + tx) * 4; canvas[o] = f.pal[ci * 3]; canvas[o + 1] = f.pal[ci * 3 + 1]; canvas[o + 2] = f.pal[ci * 3 + 2]; canvas[o + 3] = 255;
        }
      }
      if (n === up) result = canvas.slice();
      if (f.gce.disposal === 2) { for (y = 0; y < f.h; y++) for (x = 0; x < f.w; x++) { var tx2 = f.x + x, ty2 = f.y + y; if (tx2 < W && ty2 < H) { var o2 = (ty2 * W + tx2) * 4; canvas[o2] = canvas[o2 + 1] = canvas[o2 + 2] = canvas[o2 + 3] = 0; } } }
      else if (f.gce.disposal === 3 && restore) canvas.set(restore);
    }
    return { width: W, height: H, data: result, pages: g.frames.length, delay: g.frames[up].gce.delay };
  }

  // ---------- запис ----------
  // Медіанний розріз по 15-бітній гістограмі. Повертає палітру Uint8Array(n*3).
  function quantize(img, n, alphaCut) {
    var d = img.data, hist = new Float64Array(32768 * 4), cnt = new Uint32Array(32768), i;
    for (i = 0; i < d.length; i += 4) {
      if (d[i + 3] < alphaCut) continue;
      var k = ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3);
      hist[k * 4] += d[i]; hist[k * 4 + 1] += d[i + 1]; hist[k * 4 + 2] += d[i + 2]; cnt[k]++;
    }
    var bins = []; for (i = 0; i < 32768; i++) if (cnt[i]) bins.push(i);
    if (!bins.length) return new Uint8Array([0, 0, 0]);
    var boxes = [{ bins: bins }];
    function stat(b) {
      var mn = [255, 255, 255], mx = [0, 0, 0], tot = 0;
      b.bins.forEach(function (k) { var c = cnt[k], r = hist[k * 4] / c, g = hist[k * 4 + 1] / c, bl = hist[k * 4 + 2] / c; tot += c; [r, g, bl].forEach(function (v, j) { if (v < mn[j]) mn[j] = v; if (v > mx[j]) mx[j] = v; }); });
      b.total = tot; var ranges = [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]]; b.axis = ranges[0] >= ranges[1] && ranges[0] >= ranges[2] ? 0 : ranges[1] >= ranges[2] ? 1 : 2; b.range = ranges[b.axis];
    }
    stat(boxes[0]);
    while (boxes.length < n) {
      var best = -1, bs = -1;
      boxes.forEach(function (b, j) { if (b.bins.length > 1 && b.range * Math.sqrt(b.total) > bs) { bs = b.range * Math.sqrt(b.total); best = j; } });
      if (best < 0) break;
      var b = boxes[best], ax = b.axis;
      b.bins.sort(function (x, y) { return hist[x * 4 + ax] / cnt[x] - hist[y * 4 + ax] / cnt[y]; });
      var half = b.total / 2, acc = 0, cut = 0;
      for (var j = 0; j < b.bins.length - 1; j++) { acc += cnt[b.bins[j]]; cut = j + 1; if (acc >= half) break; }
      var a = { bins: b.bins.slice(0, cut) }, c2 = { bins: b.bins.slice(cut) }; stat(a); stat(c2); boxes.splice(best, 1, a, c2);
    }
    var pal = new Uint8Array(boxes.length * 3);
    boxes.forEach(function (b, j) { var r = 0, g = 0, bl = 0, t = 0; b.bins.forEach(function (k) { r += hist[k * 4]; g += hist[k * 4 + 1]; bl += hist[k * 4 + 2]; t += cnt[k]; }); pal[j * 3] = r / t + 0.5; pal[j * 3 + 1] = g / t + 0.5; pal[j * 3 + 2] = bl / t + 0.5; });
    return pal;
  }

  function lzwEncode(idx, minCode) {
    var clear = 1 << minCode, eoi = clear + 1, out = [], cur = 0, bits = 0, size = minCode + 1, next = eoi + 1, HS = 18013, keys = new Int32Array(HS), vals = new Int32Array(HS), i;
    var buf = new Uint8Array(Math.max(1024, idx.length)), op = 0;
    function emit(c) { cur |= c << bits; bits += size; while (bits >= 8) { if (op >= buf.length) { var nb = new Uint8Array(buf.length * 2); nb.set(buf); buf = nb; } buf[op++] = cur & 255; cur >>>= 8; bits -= 8; } }
    function reset() { keys.fill(-1); size = minCode + 1; next = eoi + 1; }
    reset(); emit(clear);
    var ent = idx[0];
    for (i = 1; i < idx.length; i++) {
      var c = idx[i], key = (ent << 8) | c, h = (Math.imul(key, 2654435761) >>> 0) % HS;
      while (keys[h] !== -1 && keys[h] !== key) { h++; if (h === HS) h = 0; }
      if (keys[h] === key) { ent = vals[h]; continue; }
      emit(ent);
      if (next < 4096) { keys[h] = key; vals[h] = next++; if (next - 1 === (1 << size) && size < 12) size++; }
      else { emit(clear); reset(); }
      ent = c;
    }
    emit(ent); emit(eoi);
    if (bits > 0) { if (op >= buf.length) { var nb2 = new Uint8Array(buf.length + 1); nb2.set(buf); buf = nb2; } buf[op++] = cur & 255; }
    return buf.subarray(0, op);
  }

  // opts: {colors: 2..256, dither: bool, delay: мс, alpha: bool}
  function encode(img, opts) {
    opts = opts || {};
    var w = img.width, h = img.height, d = img.data, ncol = Math.max(2, Math.min(256, +opts.colors || 256)), useTrans = false, i;
    if (w > 65535 || h > 65535) throw new Error('GIF: розмір більший за 65535');
    if (opts.alpha !== false) for (i = 3; i < d.length; i += 4) if (d[i] < 128) { useTrans = true; break; }
    var pal = quantize(img, useTrans ? ncol - 1 : ncol, 128), np = pal.length / 3, off = useTrans ? 1 : 0, total = np + off;
    var bitsN = 1; while ((1 << bitsN) < total) bitsN++;
    var palSize = 1 << bitsN, table = new Uint8Array(palSize * 3);
    table.set(pal, off * 3);
    var cache = new Int16Array(32768).fill(-1);
    function nearest(r, g, b) {
      var k = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      if (cache[k] >= 0) return cache[k];
      var best = 0, bd = 1e9, rr = (r & 0xf8) | 4, gg = (g & 0xf8) | 4, bb = (b & 0xf8) | 4;
      for (var j = 0; j < np; j++) { var dr = pal[j * 3] - rr, dg = pal[j * 3 + 1] - gg, db = pal[j * 3 + 2] - bb, dd = dr * dr * 2 + dg * dg * 4 + db * db * 3; if (dd < bd) { bd = dd; best = j; } }
      return cache[k] = best;
    }
    var idx = new Uint8Array(w * h), x, y;
    if (opts.dither) {
      var errs = [new Float32Array((w + 2) * 3), new Float32Array((w + 2) * 3)];
      for (y = 0; y < h; y++) {
        var cur = errs[y & 1], nx = errs[(y + 1) & 1]; nx.fill(0);
        for (x = 0; x < w; x++) {
          var o = (y * w + x) * 4;
          if (useTrans && d[o + 3] < 128) { idx[y * w + x] = 0; continue; }
          var r = Math.max(0, Math.min(255, d[o] + cur[(x + 1) * 3])), g = Math.max(0, Math.min(255, d[o + 1] + cur[(x + 1) * 3 + 1])), b = Math.max(0, Math.min(255, d[o + 2] + cur[(x + 1) * 3 + 2]));
          var j = nearest(r | 0, g | 0, b | 0); idx[y * w + x] = j + off;
          var er = r - pal[j * 3], eg = g - pal[j * 3 + 1], eb = b - pal[j * 3 + 2];
          [[x + 2, cur, 7 / 16], [x, nx, 3 / 16], [x + 1, nx, 5 / 16], [x + 2, nx, 1 / 16]].forEach(function (t) { t[1][t[0] * 3] += er * t[2]; t[1][t[0] * 3 + 1] += eg * t[2]; t[1][t[0] * 3 + 2] += eb * t[2]; });
        }
      }
    } else {
      for (y = 0; y < h; y++) for (x = 0; x < w; x++) { var o2 = (y * w + x) * 4; idx[y * w + x] = useTrans && d[o2 + 3] < 128 ? 0 : nearest(d[o2], d[o2 + 1], d[o2 + 2]) + off; }
    }
    var minCode = Math.max(2, bitsN), data = lzwEncode(idx, minCode), parts = [];
    var head = new Uint8Array(13); head.set([71, 73, 70, 56, 57, 97]); head[6] = w & 255; head[7] = w >> 8; head[8] = h & 255; head[9] = h >> 8;
    var delay = Math.round((opts.delay === undefined ? 100 : opts.delay) / 10);
    var gce = new Uint8Array([0x21, 0xf9, 4, (useTrans ? 8 | 1 : 4), delay & 255, delay >> 8, 0, 0]);
    var desc = new Uint8Array(10); desc[0] = 0x2c; desc[5] = w & 255; desc[6] = w >> 8; desc[7] = h & 255; desc[8] = h >> 8; desc[9] = 0x80 | (bitsN - 1);
    // desc: x(2) y(2) w(2) h(2) flags
    desc[1] = desc[2] = desc[3] = desc[4] = 0; desc[5] = w & 255; desc[6] = w >> 8; desc[7] = h & 255; desc[8] = h >> 8;
    var blocks = []; for (i = 0; i < data.length; i += 255) { var len = Math.min(255, data.length - i), bl = new Uint8Array(len + 1); bl[0] = len; bl.set(data.subarray(i, i + len), 1); blocks.push(bl); }
    var size = head.length + gce.length + desc.length + table.length + 1 + 1; blocks.forEach(function (b) { size += b.length; });
    var out = new Uint8Array(size), p = 0;
    [head, gce, desc, table, new Uint8Array([minCode])].forEach(function (a) { out.set(a, p); p += a.length; });
    blocks.forEach(function (b) { out.set(b, p); p += b.length; });
    out[p++] = 0; out[p++] = 0x3b;
    return out;
  }

  // Склеює однокадрові GIF (створені цим кодеком) в анімацію. opts: {delay (мс), loops (0 = без кінця)}.
  function merge(files, opts) {
    opts = opts || {};
    var gs = files.map(function (f) { return parse(f); }), W = 0, H = 0;
    gs.forEach(function (g) { W = Math.max(W, g.w); H = Math.max(H, g.h); });
    var delay = Math.max(1, Math.round((opts.delay || 100) / 10)), loops = opts.loops | 0, parts = [];
    var head = new Uint8Array(13); head.set([71, 73, 70, 56, 57, 97]); head[6] = W & 255; head[7] = W >> 8; head[8] = H & 255; head[9] = H >> 8; parts.push(head);
    parts.push(new Uint8Array([0x21, 0xff, 11, 78, 69, 84, 83, 67, 65, 80, 69, 50, 46, 48, 3, 1, loops & 255, loops >> 8, 0]));
    files.forEach(function (f, n) {
      var g = gs[n], fr = g.frames[0], pal = fr.pal, bitsN = 1; while ((3 << bitsN) < pal.length) bitsN++;
      var trans = fr.gce.trans >= 0;
      parts.push(new Uint8Array([0x21, 0xf9, 4, (trans ? 8 | 1 : 4) | 0, delay & 255, delay >> 8, trans ? fr.gce.trans : 0, 0]));
      var desc = new Uint8Array(10); desc[0] = 0x2c; desc[5] = fr.w & 255; desc[6] = fr.w >> 8; desc[7] = fr.h & 255; desc[8] = fr.h >> 8; desc[9] = 0x80 | (bitsN - 1); parts.push(desc);
      parts.push(new Uint8Array(pal)); parts.push(new Uint8Array([fr.min]));
      for (var i = 0; i < fr.data.length; i += 255) { var len = Math.min(255, fr.data.length - i), bl = new Uint8Array(len + 1); bl[0] = len; bl.set(fr.data.subarray(i, i + len), 1); parts.push(bl); }
      parts.push(new Uint8Array([0]));
    });
    parts.push(new Uint8Array([0x3b]));
    var n2 = 0; parts.forEach(function (a) { n2 += a.length; }); var out = new Uint8Array(n2), q = 0; parts.forEach(function (a) { out.set(a, q); q += a.length; });
    return out;
  }

  root.GifCodec = { decode: decode, encode: encode, merge: merge, quantize: quantize };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.GifCodec;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
