// Кодеки: PSD/PSB (Adobe Photoshop). Власний код. Читання: об'єднаний (плоский) вигляд документа, 1/8/16 біт, RGB, сірий, палітра, CMYK, Lab, растр, стиснення без / RLE / ZIP, прозорість (4-й канал RGB).
// Шари не читаються (береться готове зображення, яке Photoshop зберігає в «Максимальній сумісності»). Запис: PSD 8 біт, RGB, один шар із прозорістю, об'єднаний вигляд (RLE).
(function (root) {
  function u32(u8, o) { return ((u8[o] << 24) | (u8[o + 1] << 16) | (u8[o + 2] << 8) | u8[o + 3]) >>> 0; }
  function u16(u8, o) { return (u8[o] << 8) | u8[o + 1]; }

  function lab2rgb(L, a, b) {
    var fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
    function f(t) { return t > 6 / 29 ? t * t * t : 3 * (6 / 29) * (6 / 29) * (t - 4 / 29); }
    var X = 0.9642 * f(fx), Y = f(fy), Z = 0.8249 * f(fz);
    var r = 3.1339 * X - 1.6169 * Y - 0.4906 * Z, g = -0.9788 * X + 1.9161 * Y + 0.0335 * Z, bl = 0.0719 * X - 0.2290 * Y + 1.4052 * Z;
    function e(v) { v = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; return Math.max(0, Math.min(255, Math.round(v * 255))); }
    return [e(r), e(g), e(bl)];
  }

  function decode(u8) {
    if (u8.length < 30 || u8[0] !== 0x38 || u8[1] !== 0x42 || u8[2] !== 0x50 || u8[3] !== 0x53) throw new Error('PSD: немає підпису 8BPS');
    var ver = u16(u8, 4), big = ver === 2, nch = u16(u8, 12), h = u32(u8, 14), w = u32(u8, 18), depth = u16(u8, 22), mode = u16(u8, 24);
    if (ver !== 1 && ver !== 2) throw new Error('PSD: невідома версія ' + ver);
    if (!w || !h || w * h > 400e6) throw new Error('PSD: неправильний розмір');
    if ([1, 8, 16].indexOf(depth) < 0) throw new Error('PSD: глибина ' + depth + ' біт не підтримується');
    var p = 26, cl = u32(u8, p); p += 4; var cmap = cl === 768 ? u8.subarray(p, p + 768) : null; p += cl;
    var rl = u32(u8, p); p += 4 + rl;
    var ll = big ? Number(new DataView(u8.buffer, u8.byteOffset).getBigUint64(p)) : u32(u8, p); p += big ? 8 : 4; p += ll;
    var comp = u16(u8, p); p += 2;
    var ncolor = { 0: 1, 1: 1, 2: 1, 3: 3, 4: 4, 7: 1, 8: 1, 9: 3 }[mode];
    if (!ncolor) throw new Error('PSD: колірний режим ' + mode + ' не підтримується');
    nch = Math.min(nch, ncolor + 1); if (nch < ncolor) throw new Error('PSD: замало каналів');
    var bps = depth === 16 ? 2 : depth === 8 ? 1 : 0, rowBytes = depth === 1 ? (w + 7) >> 3 : w * bps, planes = [], c, y;
    if (comp === 1) {
      var counts = [], tcount = big ? 4 : 2, q = p + nch * h * tcount;
      var all = Number.MAX_VALUE;
      for (c = 0; c < nch; c++) { var arr = []; for (y = 0; y < h; y++) arr.push(big ? u32(u8, p + (c * h + y) * 4) : u16(u8, p + (c * h + y) * 2)); counts.push(arr); }
      p = q;
      for (c = 0; c < nch; c++) {
        var plane = new Uint8Array(rowBytes * h);
        for (y = 0; y < h; y++) {
          var end = p + counts[c][y], op = y * rowBytes, lim = op + rowBytes;
          while (p < end && op < lim) { var n = u8[p++]; if (n > 127) n -= 256; if (n >= 0) { var k = n + 1; while (k-- && op < lim) plane[op++] = u8[p++]; } else if (n !== -128) { var v = u8[p++], r = 1 - n; while (r-- && op < lim) plane[op++] = v; } }
          p = end;
        }
        planes.push(plane);
      }
    } else if (comp === 0) {
      for (c = 0; c < nch; c++) { planes.push(u8.subarray(p, p + rowBytes * h)); p += rowBytes * h; if (p > u8.length) throw new Error('PSD: файл обірваний'); }
    } else if (comp === 2 || comp === 3) {
      var z = root.Inflate.inflate(u8.subarray(p), rowBytes * h * nch);
      for (c = 0; c < nch; c++) {
        var pl = new Uint8Array(z.subarray(c * rowBytes * h, (c + 1) * rowBytes * h));
        if (comp === 3) for (y = 0; y < h; y++) {
          var ro = y * rowBytes;
          if (depth === 8) for (var i = 1; i < w; i++) pl[ro + i] = (pl[ro + i] + pl[ro + i - 1]) & 255;
          else if (depth === 16) for (var j = 1; j < w; j++) { var s = ((pl[ro + j * 2] << 8) | pl[ro + j * 2 + 1]) + ((pl[ro + (j - 1) * 2] << 8) | pl[ro + (j - 1) * 2 + 1]); pl[ro + j * 2] = (s >> 8) & 255; pl[ro + j * 2 + 1] = s & 255; }
        }
        planes.push(pl);
      }
    } else throw new Error('PSD: стиснення ' + comp + ' не підтримується');
    function val(c, x, y) { return depth === 8 ? planes[c][y * rowBytes + x] : depth === 16 ? planes[c][y * rowBytes + x * 2] : 0; }
    var out = new Uint8ClampedArray(w * h * 4), x;
    var hasA = nch > ncolor;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      var o = (y * w + x) * 4, R, G, B, A = 255;
      if (depth === 1) { var bit = (planes[0][y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1; R = G = B = bit ? 0 : 255; }
      else if (mode === 3) { R = val(0, x, y); G = val(1, x, y); B = val(2, x, y); }
      else if (mode === 4) { var C = val(0, x, y), M = val(1, x, y), Yy = val(2, x, y), K = val(3, x, y); R = C * K / 255; G = M * K / 255; B = Yy * K / 255; }
      else if (mode === 2) { var ix = val(0, x, y); if (!cmap) throw new Error('PSD: немає палітри'); R = cmap[ix]; G = cmap[256 + ix]; B = cmap[512 + ix]; }
      else if (mode === 9) { var rgb = lab2rgb(val(0, x, y) * 100 / 255, val(1, x, y) - 128, val(2, x, y) - 128); R = rgb[0]; G = rgb[1]; B = rgb[2]; }
      else { R = G = B = val(0, x, y); }
      if (hasA && mode !== 4 || (hasA && mode === 4 && nch > 4)) A = val(ncolor, x, y);
      out[o] = R; out[o + 1] = G; out[o + 2] = B; out[o + 3] = A;
    }
    return { width: w, height: h, data: out, pages: 1 };
  }

  // ---- запис ----
  function rleRows(plane, w, h) {
    var chunks = [], counts = new Uint8Array(h * 2), total = 0, y;
    for (y = 0; y < h; y++) {
      var row = plane.subarray(y * w, (y + 1) * w), out = new Uint8Array(w * 2 + 2), op = 0, i = 0;
      while (i < w) {
        var run = 1; while (i + run < w && run < 128 && row[i + run] === row[i]) run++;
        if (run >= 3) { out[op++] = 257 - run; out[op++] = row[i]; i += run; continue; }
        var st = i, lit = 0; while (i < w && lit < 128) { var r = 1; while (i + r < w && r < 3 && row[i + r] === row[i]) r++; if (r >= 3) break; i++; lit++; }
        out[op++] = lit - 1; out.set(row.subarray(st, st + lit), op); op += lit;
      }
      chunks.push(out.subarray(0, op)); counts[y * 2] = op >> 8; counts[y * 2 + 1] = op & 255; total += op;
    }
    return { counts: counts, data: chunks, total: total };
  }
  function be32(v) { return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]; }
  function be16(v) { return [(v >> 8) & 255, v & 255]; }
  function concat(parts) { var n = 0; parts.forEach(function (a) { n += a.length; }); var o = new Uint8Array(n), q = 0; parts.forEach(function (a) { o.set(a, q); q += a.length; }); return o; }

  // opts.alpha: з прозорістю (шар + альфа в об'єднаному вигляді)
  function encode(img, opts) {
    var w = img.width, h = img.height, d = img.data, a = !!(opts && opts.alpha), nch = a ? 4 : 3, i, c, planes = [];
    if (w > 30000 || h > 30000) throw new Error('PSD: розмір більший за 30000');
    for (c = 0; c < nch; c++) { var pl = new Uint8Array(w * h); for (i = 0; i < w * h; i++) pl[i] = d[i * 4 + c]; planes.push(pl); }
    var rles = planes.map(function (p) { return rleRows(p, w, h); });
    var parts = [new Uint8Array([0x38, 0x42, 0x50, 0x53, 0, 1, 0, 0, 0, 0, 0, 0].concat(be16(nch), be32(h), be32(w), be16(8), be16(3))), new Uint8Array(be32(0)), new Uint8Array(be32(0))];
    // шар
    if (a) {
      var recs = [], datas = [];
      recs.push(new Uint8Array([].concat(be32(0), be32(0), be32(h), be32(w), be16(4))));
      var order = [-1, 0, 1, 2], pls = [planes[3], planes[0], planes[1], planes[2]], lens = [];
      pls.forEach(function (p, k) { var r = rleRows(p, w, h), body = concat([new Uint8Array(be16(1)), r.counts].concat(r.data)); datas.push(body); recs.push(new Uint8Array([].concat(be16(order[k] & 0xffff), be32(body.length)))); });
      var extra = new Uint8Array([].concat(be32(0), be32(0), [7, 76, 97, 121, 101, 114, 32, 49], [0]));
      // ім'я Pascal «Layer 1» = 7 + 7 символів, доповнюємо до кратності 4: 1 + 7 = 8
      var name = new Uint8Array([7, 76, 97, 121, 101, 114, 32, 49]);
      extra = concat([new Uint8Array(be32(0)), new Uint8Array(be32(0)), name]);
      recs.push(new Uint8Array([56, 66, 73, 77, 110, 111, 114, 109, 255, 0, 8, 0].concat(be32(extra.length)))); recs.push(extra);
      var recBytes = concat(recs), li = concat([new Uint8Array(be16(0xffff & -1))].concat([recBytes], datas));
      if (li.length & 1) li = concat([li, new Uint8Array(1)]);
      var layerSection = concat([new Uint8Array(be32(li.length)), li, new Uint8Array(be32(0))]);
      parts.push(new Uint8Array(be32(layerSection.length)), layerSection);
    } else parts.push(new Uint8Array(be32(0)));
    var counts = []; rles.forEach(function (r) { counts.push(r.counts); });
    var body = [new Uint8Array(be16(1))].concat(counts); rles.forEach(function (r) { body = body.concat(r.data); });
    parts = parts.concat(body);
    return concat(parts);
  }

  root.PsdCodec = { decode: decode, encode: encode };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.PsdCodec;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
