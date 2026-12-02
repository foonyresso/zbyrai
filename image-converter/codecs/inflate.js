// Кодеки: синхронна розпаковка deflate/zlib (власний код, на основі опису RFC 1950/1951). Потрібна для TIFF, PSD, EXR, PNG-подібних даних. Працює і в Node, і у воркері.
(function (root) {
  var LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  var LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  var DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  var DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  var CLORD = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

  // Канонічне дерево Гафмана: count[len] і symbols за порядком кодів.
  function buildTree(lens, off, n) {
    var count = new Uint16Array(16), symbols = new Uint16Array(n), offs = new Uint16Array(16), i;
    for (i = 0; i < n; i++) count[lens[off + i]]++;
    count[0] = 0;
    for (i = 1; i < 16; i++) offs[i] = offs[i - 1] + count[i - 1];
    for (i = 0; i < n; i++) if (lens[off + i]) symbols[offs[lens[off + i]]++] = i;
    return { count: count, symbols: symbols };
  }
  var FIXED_L, FIXED_D;
  function fixed() {
    if (FIXED_L) return;
    var l = new Uint8Array(288), i;
    for (i = 0; i < 144; i++) l[i] = 8; for (; i < 256; i++) l[i] = 9; for (; i < 280; i++) l[i] = 7; for (; i < 288; i++) l[i] = 8;
    FIXED_L = buildTree(l, 0, 288);
    var d = new Uint8Array(30); for (i = 0; i < 30; i++) d[i] = 5;
    FIXED_D = buildTree(d, 0, 30);
  }

  // Розпаковує «сирий» deflate. expected (необов'язково) — очікуваний розмір результату для швидкого виділення пам'яті.
  function inflateRaw(src, pos, expected) {
    fixed();
    var out = new Uint8Array(expected > 0 ? expected : Math.max(1024, src.length * 4)), op = 0, bitbuf = 0, bitcnt = 0, final = 0;
    function need(n) { while (bitcnt < n) { if (pos >= src.length) throw new Error('inflate: несподіваний кінець даних'); bitbuf |= src[pos++] << bitcnt; bitcnt += 8; } }
    function bits(n) { if (!n) return 0; need(n); var v = bitbuf & ((1 << n) - 1); bitbuf >>>= n; bitcnt -= n; return v; }
    function sym(t) {
      var code = 0, first = 0, index = 0, len;
      for (len = 1; len < 16; len++) {
        need(1); code |= bitbuf & 1; bitbuf >>>= 1; bitcnt--;
        var c = t.count[len];
        if (code - c < first) return t.symbols[index + (code - first)];
        index += c; first += c; first <<= 1; code <<= 1;
      }
      throw new Error('inflate: неправильний код');
    }
    function grow(n) { if (op + n > out.length) { var b = new Uint8Array(Math.max(out.length * 2, op + n)); b.set(out); out = b; } }
    while (!final) {
      final = bits(1); var type = bits(2);
      if (type === 0) {
        bitbuf = 0; bitcnt = 0;
        var len = src[pos] | (src[pos + 1] << 8); pos += 4; grow(len);
        out.set(src.subarray(pos, pos + len), op); op += len; pos += len;
      } else if (type === 1 || type === 2) {
        var lt, dt;
        if (type === 1) { lt = FIXED_L; dt = FIXED_D; } else {
          var hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4, lens = new Uint8Array(320), i;
          for (i = 0; i < hclen; i++) lens[CLORD[i]] = bits(3);
          var ct = buildTree(lens, 0, 19), idx = 0; lens = new Uint8Array(320);
          while (idx < hlit + hdist) {
            var s = sym(ct), rep, val = 0;
            if (s < 16) { lens[idx++] = s; continue; }
            if (s === 16) { val = lens[idx - 1]; rep = 3 + bits(2); } else if (s === 17) rep = 3 + bits(3); else rep = 11 + bits(7);
            while (rep--) lens[idx++] = val;
          }
          lt = buildTree(lens, 0, hlit); dt = buildTree(lens, hlit, hdist);
        }
        for (;;) {
          var s2 = sym(lt);
          if (s2 < 256) { if (op >= out.length) grow(1); out[op++] = s2; }
          else if (s2 === 256) break;
          else {
            s2 -= 257; var ln = LBASE[s2] + bits(LEXT[s2]), ds = sym(dt), dist = DBASE[ds] + bits(DEXT[ds]);
            if (dist > op) throw new Error('inflate: неправильна відстань');
            grow(ln); for (var k = 0; k < ln; k++, op++) out[op] = out[op - dist];
          }
        }
      } else throw new Error('inflate: невідомий тип блоку');
    }
    return op === out.length ? out : out.subarray(0, op);
  }

  // zlib-обгортка (2 байти заголовка).
  function inflate(src, expected) { return inflateRaw(src, 2, expected); }

  root.Inflate = { inflate: inflate, inflateRaw: inflateRaw };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.Inflate;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
