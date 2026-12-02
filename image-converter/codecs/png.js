// Кодеки: PNG і APNG. Власний код: читання всіх типів PNG (глибина 1–16, палітра, tRNS, Adam7) із кадрами APNG, запис PNG, склеювання PNG у APNG.
// Звичайний PNG браузер читає й пише сам; цей кодек потрібен для анімації (кадри APNG), для іконок ICO і для перевірок у тестах.
(function (root) {
  var SIG = [137, 80, 78, 71, 13, 10, 26, 10];
  var CRC = null;
  function crc32(u8, s, e) {
    if (!CRC) { CRC = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } }
    var crc = 0xffffffff;
    for (var i = s; i < e; i++) crc = CRC[(crc ^ u8[i]) & 255] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }
  function u32(u8, o) { return ((u8[o] << 24) | (u8[o + 1] << 16) | (u8[o + 2] << 8) | u8[o + 3]) >>> 0; }

  function parse(u8) {
    for (var i = 0; i < 8; i++) if (u8[i] !== SIG[i]) throw new Error('PNG: немає підпису');
    var p = 8, list = [];
    while (p + 8 <= u8.length) {
      var len = u32(u8, p), type = String.fromCharCode(u8[p + 4], u8[p + 5], u8[p + 6], u8[p + 7]);
      if (p + 12 + len > u8.length) throw new Error('PNG: файл обірваний');
      list.push({ type: type, start: p + 8, len: len });
      p += 12 + len; if (type === 'IEND') break;
    }
    return list;
  }

  function bytesPerRowOf(w, bpp) { return Math.ceil(w * bpp / 8); }
  var ADAM = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

  function unfilter(raw, pos, w, h, bpp8, bpp, out) {
    var rb = bytesPerRowOf(w, bpp), prev = new Uint8Array(rb), cur;
    for (var y = 0; y < h; y++) {
      var f = raw[pos++]; cur = out.subarray(y * rb, (y + 1) * rb);
      for (var i = 0; i < rb; i++) {
        var x = raw[pos + i], a = i >= bpp8 ? cur[i - bpp8] : 0, b = prev[i], c = i >= bpp8 ? prev[i - bpp8] : 0;
        switch (f) {
          case 0: break;
          case 1: x += a; break;
          case 2: x += b; break;
          case 3: x += (a + b) >> 1; break;
          case 4: { var pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); x += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c); break; }
          default: throw new Error('PNG: неправильний фільтр');
        }
        cur[i] = x & 255;
      }
      pos += rb; prev = cur;
    }
    return pos;
  }

  // Розпаковує зображення (IDAT/fdAT-дані вже склеєні) у RGBA заданого розміру.
  function pixels(H, data, w, h) {
    var ct = H.ct, depth = H.depth, ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct], bpp = ch * depth, bpp8 = Math.max(1, bpp >> 3);
    var passes = H.interlace ? ADAM : [[0, 0, 1, 1]], expected = 0, i;
    passes.forEach(function (ps) { var pw = Math.ceil((w - ps[0]) / ps[2]), ph = Math.ceil((h - ps[1]) / ps[3]); if (pw > 0 && ph > 0) expected += ph * (1 + bytesPerRowOf(pw, bpp)); });
    var raw = root.Inflate.inflate(data, expected), out = new Uint8ClampedArray(w * h * 4), pos = 0;
    passes.forEach(function (ps) {
      var pw = Math.ceil((w - ps[0]) / ps[2]), ph = Math.ceil((h - ps[1]) / ps[3]);
      if (pw <= 0 || ph <= 0) return;
      var rb = bytesPerRowOf(pw, bpp), buf = new Uint8Array(rb * ph);
      pos = unfilter(raw, pos, pw, ph, bpp8, bpp, buf);
      for (var y = 0; y < ph; y++) for (var x = 0; x < pw; x++) {
        var o = y * rb, R, G, B, A = 255, v = [], k;
        for (k = 0; k < ch; k++) {
          var bi = (x * ch + k) * depth, val;
          if (depth === 8) val = buf[o + x * ch + k];
          else if (depth === 16) val = (buf[o + (x * ch + k) * 2] << 8) | buf[o + (x * ch + k) * 2 + 1];
          else val = (buf[o + (bi >> 3)] >> (8 - depth - (bi & 7))) & ((1 << depth) - 1);
          v.push(val);
        }
        var max = (1 << depth) - 1, sc = function (q) { return depth === 8 ? q : depth === 16 ? q >> 8 : Math.round(q * 255 / max); };
        if (ct === 3) { var pl = H.plte; R = pl[v[0] * 3]; G = pl[v[0] * 3 + 1]; B = pl[v[0] * 3 + 2]; A = H.trns && v[0] < H.trns.length ? H.trns[v[0]] : 255; }
        else if (ct === 0) { R = G = B = sc(v[0]); if (H.trns && v[0] === H.trns16[0]) A = 0; }
        else if (ct === 4) { R = G = B = sc(v[0]); A = sc(v[1]); }
        else if (ct === 2) { R = sc(v[0]); G = sc(v[1]); B = sc(v[2]); if (H.trns && v[0] === H.trns16[0] && v[1] === H.trns16[1] && v[2] === H.trns16[2]) A = 0; }
        else { R = sc(v[0]); G = sc(v[1]); B = sc(v[2]); A = sc(v[3]); }
        var d = ((ps[1] + y * ps[3]) * w + ps[0] + x * ps[2]) * 4; out[d] = R; out[d + 1] = G; out[d + 2] = B; out[d + 3] = A;
      }
    });
    return out;
  }

  function header(u8, list) {
    var ih = list[0]; if (!ih || ih.type !== 'IHDR') throw new Error('PNG: немає IHDR');
    var H = { w: u32(u8, ih.start), h: u32(u8, ih.start + 4), depth: u8[ih.start + 8], ct: u8[ih.start + 9], interlace: u8[ih.start + 12] };
    if (!H.w || !H.h || H.w * H.h > 400e6) throw new Error('PNG: неправильний розмір');
    list.forEach(function (c) {
      if (c.type === 'PLTE') H.plte = u8.subarray(c.start, c.start + c.len);
      if (c.type === 'tRNS') { H.trns = u8.subarray(c.start, c.start + c.len); H.trns16 = []; for (var i = 0; i + 1 < c.len; i += 2) H.trns16.push((u8[c.start + i] << 8) | u8[c.start + i + 1]); if (H.ct === 0 || H.ct === 2) { var dd = H.depth === 16 ? 8 : 0; H.trns16 = H.trns16.map(function (x) { return x; }); } }
    });
    if (H.ct === 3 && !H.plte) throw new Error('PNG: немає палітри');
    return H;
  }
  function concat(parts) { var n = 0; parts.forEach(function (p) { n += p.length; }); var o = new Uint8Array(n), q = 0; parts.forEach(function (p) { o.set(p, q); q += p.length; }); return o; }

  // Кадри: [{x,y,w,h,delay,dispose,blend,data}] для APNG; для звичайного PNG один кадр. Повертає {width,height,frames,plays}.
  function frames(u8) {
    var list = parse(u8), H = header(u8, list), fr = [], cur = null, idat = [], anim = null, i, seq = 0;
    for (i = 0; i < list.length; i++) {
      var c = list[i];
      if (c.type === 'acTL') anim = { n: u32(u8, c.start), plays: u32(u8, c.start + 4) };
      else if (c.type === 'fcTL') {
        cur = { w: u32(u8, c.start + 4), h: u32(u8, c.start + 8), x: u32(u8, c.start + 12), y: u32(u8, c.start + 16), delay: ((u8[c.start + 20] << 8) | u8[c.start + 21]) / (((u8[c.start + 22] << 8) | u8[c.start + 23]) || 100) * 1000, dispose: u8[c.start + 24], blend: u8[c.start + 25], parts: [] };
        fr.push(cur); if (idat.length === 0 && fr.length === 1) cur.isDefault = true; seq++;
      } else if (c.type === 'IDAT') { idat.push(u8.subarray(c.start, c.start + c.len)); if (cur && cur.isDefault) cur.parts.push(u8.subarray(c.start, c.start + c.len)); }
      else if (c.type === 'fdAT' && cur) cur.parts.push(u8.subarray(c.start + 4, c.start + c.len));
    }
    if (!anim || !fr.length) {
      return { width: H.w, height: H.h, frames: [{ x: 0, y: 0, w: H.w, h: H.h, delay: 0, dispose: 0, blend: 0, data: pixels(H, concat(idat), H.w, H.h) }], plays: 0 };
    }
    var out = fr.map(function (f) { return { x: f.x, y: f.y, w: f.w, h: f.h, delay: f.delay, dispose: f.dispose, blend: f.blend, data: pixels(H, concat(f.parts), f.w, f.h) }; });
    return { width: H.w, height: H.h, frames: out, plays: anim.plays };
  }

  // Збирає повні кадри (з урахуванням dispose/blend) до кадру upTo включно.
  function composite(res, upTo) {
    var W = res.width, Hh = res.height, canvas = new Uint8ClampedArray(W * Hh * 4), prev = null, result = null;
    for (var n = 0; n <= upTo && n < res.frames.length; n++) {
      var f = res.frames[n], saved = f.dispose === 2 ? canvas.slice() : null;
      for (var y = 0; y < f.h; y++) for (var x = 0; x < f.w; x++) {
        var s = (y * f.w + x) * 4, d = ((f.y + y) * W + f.x + x) * 4, a = f.data[s + 3];
        if (f.blend === 0 || a === 255) { canvas[d] = f.data[s]; canvas[d + 1] = f.data[s + 1]; canvas[d + 2] = f.data[s + 2]; canvas[d + 3] = a; }
        else if (a > 0) {
          var da = canvas[d + 3], oa = a + da * (255 - a) / 255;
          for (var k = 0; k < 3; k++) canvas[d + k] = (f.data[s + k] * a + canvas[d + k] * da * (255 - a) / 255) / oa;
          canvas[d + 3] = oa;
        }
      }
      if (n === upTo) result = canvas.slice();
      if (f.dispose === 1) for (var yy = 0; yy < f.h; yy++) for (var xx = 0; xx < f.w; xx++) { var dd = ((f.y + yy) * W + f.x + xx) * 4; canvas[dd] = canvas[dd + 1] = canvas[dd + 2] = canvas[dd + 3] = 0; }
      else if (f.dispose === 2) canvas.set(saved);
    }
    return result;
  }

  function decode(u8, opts) {
    opts = opts || {};
    var res = frames(u8), pg = Math.max(0, Math.min(res.frames.length - 1, opts.page | 0));
    var data = res.frames.length === 1 ? res.frames[0].data : composite(res, pg);
    return { width: res.width, height: res.height, data: data, pages: res.frames.length, delay: res.frames[pg].delay };
  }

  // ---- запис ----
  async function deflate(src) { var cs = new CompressionStream('deflate'); return new Uint8Array(await new Response(new Blob([src]).stream().pipeThrough(cs)).arrayBuffer()); }
  function chunk(type, data) {
    var o = new Uint8Array(12 + data.length), dv = new DataView(o.buffer);
    dv.setUint32(0, data.length); for (var i = 0; i < 4; i++) o[4 + i] = type.charCodeAt(i);
    o.set(data, 8); dv.setUint32(8 + data.length, crc32(o, 4, 8 + data.length)); return o;
  }
  // img → PNG RGBA 8 біт (фільтр «Sub»), без профілів.
  async function encode(img) {
    var w = img.width, h = img.height, s = img.data, rb = w * 4, raw = new Uint8Array((rb + 1) * h), x, y;
    for (y = 0; y < h; y++) {
      var o = y * (rb + 1), p = y * rb; raw[o] = 1;
      for (x = 0; x < rb; x++) raw[o + 1 + x] = (s[p + x] - (x >= 4 ? s[p + x - 4] : 0)) & 255;
    }
    var ih = new Uint8Array(13), dv = new DataView(ih.buffer); dv.setUint32(0, w); dv.setUint32(4, h); ih[8] = 8; ih[9] = 6;
    return concat([new Uint8Array(SIG), chunk('IHDR', ih), chunk('IDAT', await deflate(raw)), chunk('IEND', new Uint8Array(0))]);
  }

  // Склеює PNG у APNG. opts: {delay (мс), loops (0 = без кінця)}. Кадри не RGBA 8 біт або іншого розміру перекодовуються (розмір полотна = розмір першого кадру, решта вирізається чи доповнюється прозорим).
  async function merge(files, opts) {
    opts = opts || {};
    var delay = Math.max(1, Math.round(opts.delay || 100)), loops = opts.loops | 0, parts = [new Uint8Array(SIG)], seq = 0, i;
    var infos = [], W = 0, Hh = 0;
    for (i = 0; i < files.length; i++) {
      var f = files[i], l = parse(f), h = header(f, l);
      if (i === 0) { W = h.w; Hh = h.h; }
      if (h.depth !== 8 || h.ct !== 6 || h.interlace || h.w !== W || h.h !== Hh) {
        var d = decode(f), px = d.data;
        if (d.width !== W || d.height !== Hh) { var q = new Uint8ClampedArray(W * Hh * 4); for (var y = 0; y < Math.min(Hh, d.height); y++) q.set(px.subarray(y * d.width * 4, (y * d.width + Math.min(W, d.width)) * 4), y * W * 4); px = q; }
        f = await encode({ width: W, height: Hh, data: px }); l = parse(f); h = header(f, l);
      }
      infos.push({ u8: f, list: l, h: h });
    }
    var ih = new Uint8Array(13), idv = new DataView(ih.buffer); idv.setUint32(0, W); idv.setUint32(4, Hh); ih[8] = 8; ih[9] = 6;
    parts.push(chunk('IHDR', ih));
    var ac = new Uint8Array(8), adv = new DataView(ac.buffer); adv.setUint32(0, infos.length); adv.setUint32(4, loops); parts.push(chunk('acTL', ac));
    infos.forEach(function (inf, n) {
      var fc = new Uint8Array(26), fdv = new DataView(fc.buffer); fdv.setUint32(0, seq++); fdv.setUint32(4, W); fdv.setUint32(8, Hh); fdv.setUint32(12, 0); fdv.setUint32(16, 0);
      fdv.setUint16(20, delay); fdv.setUint16(22, 1000); fc[24] = 1; fc[25] = 0; parts.push(chunk('fcTL', fc));
      inf.list.forEach(function (c) {
        if (c.type !== 'IDAT') return;
        if (n === 0) parts.push(chunk('IDAT', inf.u8.subarray(c.start, c.start + c.len)));
        else { var d2 = new Uint8Array(4 + c.len); new DataView(d2.buffer).setUint32(0, seq++); d2.set(inf.u8.subarray(c.start, c.start + c.len), 4); parts.push(chunk('fdAT', d2)); }
      });
    });
    parts.push(chunk('IEND', new Uint8Array(0)));
    return concat(parts);
  }

  root.PngCodec = { decode: decode, frames: frames, encode: encode, merge: merge, crc32: crc32, composite: composite };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.PngCodec;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
