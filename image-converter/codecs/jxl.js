// Кодеки: JPEG XL (читання й запис) через libjxl у wasm (@jsquash/jxl 1.3.0, Apache-2.0; libjxl BSD-3-Clause). Вантажиться лише коли потрібен: codecs/vendor/jxl/. Потребує wasmload.js.
(function (root) {
  var dec = null, enc = null;
  async function getDec() { if (!dec) { var f = await root.WasmLoad.esm('codecs/vendor/jxl/jxl_dec.js'); dec = await f({ noInitialRun: true }); } return dec; }
  async function getEnc() { if (!enc) { var f = await root.WasmLoad.esm('codecs/vendor/jxl/jxl_enc.js'); enc = await f({ noInitialRun: true }); } return enc; }

  async function decode(u8) {
    var m = await getDec(), r = m.decode(u8.buffer.byteLength === u8.length ? u8.buffer : u8.slice().buffer);
    if (!r) throw new Error('JPEG XL: не вдалося розкодувати файл');
    return { width: r.width, height: r.height, data: new Uint8ClampedArray(r.data.buffer ? r.data.buffer.slice(r.data.byteOffset, r.data.byteOffset + r.data.byteLength) : r.data), pages: 1 };
  }
  // opts: {quality 0..100, lossless, effort 1..9}
  async function encode(img, opts) {
    opts = opts || {};
    var m = await getEnc(), lossless = !!opts.lossless;
    var o = { effort: +opts.effort || 7, quality: lossless ? 100 : (opts.quality === undefined ? 75 : opts.quality), progressive: false, epf: -1, lossyPalette: false, decodingSpeedTier: 0, photonNoiseIso: 0, lossyModular: false, lossless: lossless };
    var r = m.encode(img.data, img.width, img.height, o);
    if (!r) throw new Error('JPEG XL: помилка кодування');
    return new Uint8Array(r.buffer.slice(r.byteOffset, r.byteOffset + r.byteLength));
  }
  root.JxlCodec = { decode: decode, encode: encode };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.JxlCodec;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
