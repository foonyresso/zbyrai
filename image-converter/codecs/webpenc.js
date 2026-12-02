// Кодеки: запасний кодувальник WebP (libwebp у wasm, @jsquash/webp 1.5.0, Apache-2.0; libwebp BSD-3-Clause) для браузерів, що не вміють зберігати WebP із полотна (наприклад, Safari). Читання робить браузер. Потребує wasmload.js.
(function (root) {
  var mod = null;
  async function encode(img, opts) {
    opts = opts || {};
    if (!mod) { var f = await root.WasmLoad.esm('codecs/vendor/webp/webp_enc.js'); mod = await f({ noInitialRun: true }); }
    var o = { quality: opts.quality === undefined ? 75 : opts.quality, target_size: 0, target_PSNR: 0, method: 4, sns_strength: 50, filter_strength: 60, filter_sharpness: 0, filter_type: 1, partitions: 0, segments: 4, pass: 1, show_compressed: 0, preprocessing: 0, autofilter: 0, partition_limit: 0, alpha_compression: 1, alpha_filtering: 1, alpha_quality: 100, lossless: 0, exact: 0, image_hint: 0, emulate_jpeg_size: 0, thread_level: 0, low_memory: 0, near_lossless: 100, use_delta_palette: 0, use_sharp_yuv: 0 };
    var r = mod.encode(img.data, img.width, img.height, o);
    if (!r) throw new Error('WebP: помилка кодування');
    return new Uint8Array(r.buffer.slice(r.byteOffset, r.byteOffset + r.byteLength));
  }
  root.WebpEncCodec = { encode: encode };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.WebpEncCodec;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
