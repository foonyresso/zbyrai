// Кодеки: запасний кодувальник AVIF (libavif/aom у wasm, @jsquash/avif 2.1.1, Apache-2.0; libavif BSD-2-Clause) для браузерів, що не вміють зберігати AVIF із полотна. Читання AVIF робить сам браузер. Потребує wasmload.js.
(function (root) {
  var mod = null;
  async function encode(img, opts) {
    opts = opts || {};
    if (!mod) { var f = await root.WasmLoad.esm('codecs/vendor/avif/avif_enc.js'); mod = await f({ noInitialRun: true }); }
    var o = { quality: opts.quality === undefined ? 50 : opts.quality, qualityAlpha: -1, denoiseLevel: 0, tileColsLog2: 0, tileRowsLog2: 0, speed: +opts.speed || 8, subsample: 1, chromaDeltaQ: false, sharpness: 0, tune: 0, enableSharpYUV: false, bitDepth: 8, lossless: false };
    var r = mod.encode(new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength), img.width, img.height, o);
    if (!r) throw new Error('AVIF: помилка кодування');
    return new Uint8Array(r.buffer.slice(r.byteOffset, r.byteOffset + r.byteLength));
  }
  root.AvifEncCodec = { encode: encode };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.AvifEncCodec;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
