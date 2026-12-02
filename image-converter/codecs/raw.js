// Кодеки: RAW-камери (CR2, CR3, NEF, ARW, DNG, ORF, RW2, RAF, PEF та інші): береться найбільший вбудований JPEG-перегляд, який камера зберігає в файлі. Повний «проявлений» RAW (демозаїк) НЕ виконується.
// Знайдений JPEG розкодовує браузер (createImageBitmap); орієнтація береться з TIFF-заголовка файлу. Потребує tiff.js (orient).
(function (root) {
  // Межі одного JPEG, що починається з позиції s: ходимо по маркерах до SOS, далі до EOI (з урахуванням FF00 і RSTn). Повертає кінець або -1.
  function jpegEnd(u, s) {
    var p = s + 2, n = u.length;
    while (p + 4 <= n) {
      if (u[p] !== 0xff) return -1;
      var m = u[p + 1];
      if (m === 0xff) { p++; continue; }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { p += 2; continue; }
      if (m === 0xd9) return p + 2;
      var len = (u[p + 2] << 8) | u[p + 3];
      if (m === 0xda) {
        p += 2 + len;
        while (p + 1 < n) { if (u[p] === 0xff) { var q = u[p + 1]; if (q === 0xd9) return p + 2; if (q === 0 || (q >= 0xd0 && q <= 0xd7) || q === 0xff) { p += q === 0xff ? 1 : 2; continue; } else break; } p++; }
        // зустріли інший маркер після сканування (прогресивний JPEG): продовжуємо розбір сегментів
        continue;
      }
      p += 2 + len;
    }
    return -1;
  }

  // Усі JPEG у файлі, найбільший першим. Повертає [{start,end}].
  function findJpegs(u) {
    var list = [], i = 0, n = u.length;
    while (i + 3 < n) {
      var k = u.indexOf ? u.indexOf(0xff, i) : -1;
      if (k < 0 || k + 3 >= n) break;
      if (u[k + 1] === 0xd8 && u[k + 2] === 0xff && (u[k + 3] === 0xe0 || u[k + 3] === 0xe1 || u[k + 3] === 0xdb || u[k + 3] === 0xc4 || u[k + 3] === 0xee || u[k + 3] === 0xfe || u[k + 3] === 0xc0 || u[k + 3] === 0xc2)) {
        var e = jpegEnd(u, k);
        if (e > k + 1000) { list.push({ start: k, end: e }); i = e; continue; }
      }
      i = k + 1;
    }
    list.sort(function (a, b) { return (b.end - b.start) - (a.end - a.start); });
    return list;
  }

  // Орієнтація з IFD0 TIFF-контейнера (CR2/NEF/ARW/DNG...); 1, якщо не знайдено.
  function containerOrientation(u) {
    try {
      var le = u[0] === 0x49, dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
      if (!(le || u[0] === 0x4d) || dv.getUint16(2, le) !== 42) return 1;
      var off = dv.getUint32(4, le), n = dv.getUint16(off, le);
      for (var i = 0; i < n; i++) { var e = off + 2 + i * 12; if (dv.getUint16(e, le) === 274) return dv.getUint16(e + 8, le) || 1; }
    } catch (e) {}
    return 1;
  }

  function mime(u) { return 'image/jpeg'; }

  async function jpegPixels(bytes, maxSide) {
    var blob = new Blob([bytes], { type: 'image/jpeg' }), bmp;
    try { bmp = await createImageBitmap(blob, { imageOrientation: 'none' }); } catch (e) { bmp = await createImageBitmap(blob); }
    var k = maxSide > 0 ? Math.min(1, maxSide / Math.max(bmp.width, bmp.height)) : 1, w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
    var c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
    var ctx = c.getContext('2d'); ctx.drawImage(bmp, 0, 0, w, h); var id = ctx.getImageData(0, 0, w, h); var ow = bmp.width, oh = bmp.height; bmp.close && bmp.close();
    return { width: w, height: h, data: id.data, srcWidth: ow, srcHeight: oh };
  }

  async function decode(u8, opts) {
    var list = findJpegs(u8);
    if (!list.length) throw new Error('RAW: у файлі немає вбудованого JPEG-перегляду (повний RAW без превʼю не підтримується)');
    var best = list[0], img = await jpegPixels(u8.subarray(best.start, best.end), opts && opts.maxSide), o = containerOrientation(u8);
    if (o > 1) {
      var r = root.TiffCodec.orient(img, o); img = { width: r.width, height: r.height, data: r.data, srcWidth: o >= 5 ? img.srcHeight : img.srcWidth, srcHeight: o >= 5 ? img.srcWidth : img.srcHeight };
    }
    img.pages = 1; return img;
  }

  root.RawCodec = { decode: decode, findJpegs: findJpegs, jpegEnd: jpegEnd, containerOrientation: containerOrientation };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.RawCodec;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
