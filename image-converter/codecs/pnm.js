// Кодеки: PNM (PBM, PGM, PPM, PAM, PFM). Власний код. Читання: P1–P7 (текстові й двійкові, до 16 біт), Pf/PF (дробові). Запис: PPM (RGB), PGM (сірий), PBM (чорно-біле), PAM (RGB з прозорістю).
(function (root) {
  function decode(u8) {
    var p = 0, n = u8.length;
    function tok() {
      while (p < n) { var c = u8[p]; if (c === 35) { while (p < n && u8[p] !== 10) p++; } else if (c === 32 || c === 9 || c === 10 || c === 13) p++; else break; }
      var s = p; while (p < n && !(u8[p] === 32 || u8[p] === 9 || u8[p] === 10 || u8[p] === 13)) p++;
      return String.fromCharCode.apply(null, u8.subarray(s, p));
    }
    if (u8[0] !== 80) throw new Error('PNM: немає підпису P');
    var magic = tok(), w, h, maxv = 1, depth = 1, tupl = '', le = true, out;
    if (magic === 'P7') {
      for (;;) { var k = tok(); if (k === 'ENDHDR') break; if (!k) throw new Error('PNM: обірваний заголовок PAM'); var v = tok(); if (k === 'WIDTH') w = +v; else if (k === 'HEIGHT') h = +v; else if (k === 'DEPTH') depth = +v; else if (k === 'MAXVAL') maxv = +v; else if (k === 'TUPLTYPE') tupl = v; }
      p++;
    } else {
      w = +tok(); h = +tok();
      if (magic === 'Pf' || magic === 'PF') { var sc = +tok(); le = sc < 0; depth = magic === 'PF' ? 3 : 1; maxv = 0; p++; }
      else if (magic === 'P1' || magic === 'P4') maxv = 1;
      else maxv = +tok();
      if (magic === 'P3' || magic === 'P6') depth = 3;
    }
    if (!(w > 0 && h > 0) || w * h > 400e6) throw new Error('PNM: неправильний розмір');
    if (magic === 'P4' || magic === 'P5' || magic === 'P6') p++;
    out = new Uint8ClampedArray(w * h * 4);
    var x, y, c, q = 0, binary = magic === 'P4' || magic === 'P5' || magic === 'P6' || magic === 'P7', wide = maxv > 255;
    if (magic === 'Pf' || magic === 'PF') {
      var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
      for (y = 0; y < h; y++) for (x = 0; x < w; x++) for (c = 0; c < 4; c++) {
        var o = ((h - 1 - y) * w + x) * 4 + c;
        if (c === 3) { out[o] = 255; continue; }
        var ci = depth === 3 ? c : 0, f = dv.getFloat32(p + ((y * w + x) * depth + ci) * 4, le); out[o] = Math.max(0, Math.min(1, f)) * 255 + 0.5;
      }
      return { width: w, height: h, data: out, pages: 1 };
    }
    if (magic === 'P4') {
      var rb = (w + 7) >> 3;
      for (y = 0; y < h; y++) for (x = 0; x < w; x++) { var bit = (u8[p + y * rb + (x >> 3)] >> (7 - (x & 7))) & 1, o2 = (y * w + x) * 4, v2 = bit ? 0 : 255; out[o2] = out[o2 + 1] = out[o2 + 2] = v2; out[o2 + 3] = 255; }
      return { width: w, height: h, data: out, pages: 1 };
    }
    var alphaCh = magic === 'P7' && (/ALPHA/.test(tupl) || depth === 4 || depth === 2);
    var isGray = depth === 1 || depth === 2, isBW = magic === 'P1' || (magic === 'P7' && /BLACKANDWHITE/.test(tupl));
    function next() {
      if (binary) { if (wide) { var v = (u8[p] << 8) | u8[p + 1]; p += 2; return v; } return u8[p++]; }
      return +tok();
    }
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      var vals = [], o3 = (y * w + x) * 4;
      for (c = 0; c < depth; c++) { var val = next(); if (isNaN(val)) throw new Error('PNM: обірвані дані'); vals.push(isBW && magic === 'P1' ? (val ? 0 : 255) : isBW ? (val ? 255 : 0) : maxv === 255 ? val : Math.round(val * 255 / maxv)); }
      if (isGray) { out[o3] = out[o3 + 1] = out[o3 + 2] = vals[0]; out[o3 + 3] = alphaCh ? vals[1] : 255; }
      else { out[o3] = vals[0]; out[o3 + 1] = vals[1]; out[o3 + 2] = vals[2]; out[o3 + 3] = alphaCh ? vals[3] : 255; }
    }
    return { width: w, height: h, data: out, pages: 1 };
  }

  // opts.variant: 'ppm' | 'pgm' | 'pbm' | 'pam'
  function encode(img, opts) {
    var v = (opts && opts.variant) || 'ppm', w = img.width, h = img.height, s = img.data, x, y, enc = new TextEncoder(), head, body;
    if (v === 'pbm') {
      var rb = (w + 7) >> 3; body = new Uint8Array(rb * h);
      for (y = 0; y < h; y++) for (x = 0; x < w; x++) { var o = (y * w + x) * 4, l = (s[o] * 54 + s[o + 1] * 183 + s[o + 2] * 19 + 128) >> 8; if (l < 128) body[y * rb + (x >> 3)] |= 0x80 >> (x & 7); }
      head = enc.encode('P4\n' + w + ' ' + h + '\n');
    } else if (v === 'pgm') {
      body = new Uint8Array(w * h); for (var i = 0; i < w * h; i++) body[i] = (s[i * 4] * 54 + s[i * 4 + 1] * 183 + s[i * 4 + 2] * 19 + 128) >> 8;
      head = enc.encode('P5\n' + w + ' ' + h + '\n255\n');
    } else if (v === 'pam') {
      body = new Uint8Array(s); head = enc.encode('P7\nWIDTH ' + w + '\nHEIGHT ' + h + '\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n');
    } else {
      body = new Uint8Array(w * h * 3); for (var j = 0; j < w * h; j++) { body[j * 3] = s[j * 4]; body[j * 3 + 1] = s[j * 4 + 1]; body[j * 3 + 2] = s[j * 4 + 2]; }
      head = enc.encode('P6\n' + w + ' ' + h + '\n255\n');
    }
    var out = new Uint8Array(head.length + body.length); out.set(head, 0); out.set(body, head.length); return out;
  }

  root.PnmCodec = { decode: decode, encode: encode };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.PnmCodec;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
