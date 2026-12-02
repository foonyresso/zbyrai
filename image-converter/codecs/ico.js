// Кодеки: ICO і CUR (читання, запис). Власний код. Читання: усі розміри файлу як сторінки (від найбільшого), PNG і BMP-кадри з маскою.
// Запис: кілька розмірів в одному файлі (малі кадри BMP 32 біт для сумісності, від 128 px PNG). Потребує bmp.js, png.js, pixels.js.
(function (root) {
  var SETS = { single: null, std: [256, 128, 64, 48, 32, 24, 16], web: [48, 32, 16], win: [256, 128, 64, 48, 32, 24, 16] };

  function entries(u8) {
    if (u8.length < 6 || u8[0] !== 0 || u8[1] !== 0 || (u8[2] !== 1 && u8[2] !== 2) || u8[3] !== 0) throw new Error('ICO: неправильний заголовок');
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), n = dv.getUint16(4, true), list = [];
    for (var i = 0; i < n; i++) {
      var o = 6 + i * 16; if (o + 16 > u8.length) break;
      list.push({ w: u8[o] || 256, h: u8[o + 1] || 256, bpp: dv.getUint16(o + 6, true), size: dv.getUint32(o + 8, true), off: dv.getUint32(o + 12, true) });
    }
    if (!list.length) throw new Error('ICO: немає зображень');
    list.sort(function (a, b) { return (b.w * b.h) - (a.w * a.h) || b.bpp - a.bpp; });
    return list;
  }
  function decode(u8, opts) {
    var list = entries(u8), e = list[Math.max(0, Math.min(list.length - 1, (opts && opts.page) | 0))], r;
    var sub = u8.subarray(e.off, e.off + e.size);
    if (sub[0] === 137 && sub[1] === 80) r = root.PngCodec.decode(sub);
    else r = root.BmpCodec.decodeDIB(u8, e.off, { icon: true });
    r.pages = list.length; return r;
  }

  async function encode(img, opts) {
    var P = root.Pixels, sizes = SETS[(opts && opts.sizes) || 'std'], frames = [], i;
    if (!sizes) {
      var k = Math.min(1, 256 / Math.max(img.width, img.height));
      frames.push({ w: Math.max(1, Math.round(img.width * k)), h: Math.max(1, Math.round(img.height * k)), img: k < 1 ? P.resize(img, Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k))) : img });
    } else {
      var big = Math.max(img.width, img.height);
      sizes.forEach(function (s) { if (s <= big || (frames.length === 0 && s === sizes[sizes.length - 1])) frames.push({ w: s, h: s, img: P.fit(img, s, s) }); });
    }
    var blobs = [];
    for (i = 0; i < frames.length; i++) {
      var f = frames[i];
      if (f.w >= 128 || f.h >= 128) blobs.push(await root.PngCodec.encode(f.img));
      else {
        // BMP 32 біт + маска AND без заголовка файлу; висота подвоєна
        var bmp = root.BmpCodec.encode(f.img, { depth: 32 }), dibSize = bmp.length - 14, w = f.w, h = f.h, ms = ((w + 31) >> 5) << 2;
        var o = new Uint8Array(dibSize + ms * h), dv = new DataView(o.buffer); o.set(bmp.subarray(14), 0);
        dv.setInt32(8, h * 2, true);
        // у V4-заголовку розмір зображення = лише XOR-частина; лишаємо
        for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) if (f.img.data[(y * w + x) * 4 + 3] < 128) o[dibSize + (h - 1 - y) * ms + (x >> 3)] |= 0x80 >> (x & 7);
        blobs.push(o);
      }
    }
    var total = 6 + 16 * frames.length, off = total; blobs.forEach(function (b) { total += b.length; });
    var out = new Uint8Array(total), dv2 = new DataView(out.buffer); dv2.setUint16(2, 1, true); dv2.setUint16(4, frames.length, true);
    frames.forEach(function (f, j) {
      var e = 6 + j * 16; out[e] = f.w >= 256 ? 0 : f.w; out[e + 1] = f.h >= 256 ? 0 : f.h; dv2.setUint16(e + 4, 1, true); dv2.setUint16(e + 6, 32, true); dv2.setUint32(e + 8, blobs[j].length, true); dv2.setUint32(e + 12, off, true);
      out.set(blobs[j], off); off += blobs[j].length;
    });
    return out;
  }

  root.IcoCodec = { decode: decode, encode: encode, entries: entries, SETS: SETS };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.IcoCodec;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
