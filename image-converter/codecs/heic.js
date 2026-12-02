// Кодеки: HEIC/HEIF (лише читання) через libheif у wasm (libheif-js 1.23.5, ліцензія LGPL-3.0; libheif і libde265 під LGPL). Вантажиться лише коли відкрито HEIC: codecs/vendor/heif/ (libheif.js + libheif.wasm окремими файлами, їх можна замінити). Потребує wasmload.js.
(function (root) {
  var lib = null;
  async function getLib() {
    if (lib) return lib;
    await root.WasmLoad.classic('codecs/vendor/heif/libheif.js');
    var f = root.libheif; if (!f) throw new Error('HEIC: не вдалося завантажити libheif');
    lib = await f({ locateFile: function (n) { return root.WasmLoad.url('codecs/vendor/heif/' + n); } });
    return lib;
  }
  async function decode(u8, opts) {
    var L = await getLib(), dec = new L.HeifDecoder(), imgs = dec.decode(u8);
    if (!imgs || !imgs.length) throw new Error('HEIC: у файлі немає зображень або кодек HEVC недоступний');
    var pg = Math.max(0, Math.min(imgs.length - 1, (opts && opts.page) | 0)), im = imgs[pg], w = im.get_width(), h = im.get_height();
    var target = { data: new Uint8ClampedArray(w * h * 4), width: w, height: h };
    await new Promise(function (res, rej) { im.display(target, function (d) { d ? res() : rej(new Error('HEIC: помилка розкодування')); }); });
    return { width: w, height: h, data: target.data, pages: imgs.length };
  }
  root.HeicCodec = { decode: decode };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.HeicCodec;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
