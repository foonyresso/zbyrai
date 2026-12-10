// Апскейлер: головна функція. Бере RGBA-зображення вже потрібного розміру кадру й повертає збільшене: очищення → (нейромережа | простий алгоритм) → змішування → різкість.
// Працює в воркері, на головному потоці й у Node. hooks: {progress(f, текст), status(текст), cancelled()}.
(function (root) {
  var last = 0;
  function pause() { var now = Date.now(); if (now - last < 40) return Promise.resolve(); last = now; return new Promise(function (r) { setTimeout(r, 0); }); }
  function alphaRows(img) { var w = img.width, d = img.data, line = new Uint8ClampedArray(w * 4); return function (y) { var o = y * w * 4; for (var x = 0; x < w; x++) { var a = d[o + x * 4 + 3]; line[x * 4] = a; line[x * 4 + 1] = a; line[x * 4 + 2] = a; line[x * 4 + 3] = 255; } return line; }; }

  async function run(img, up, hooks) {
    hooks = hooks || {};
    var U = root.UpCore, R = root.UpResample, NN = root.UpNN, W = img.width, H = img.height, fw = up.fw, fh = up.fh, v = U.variantById(up.variant), note = '';
    var cancelled = hooks.cancelled || function () { return false; };
    if (up.tooBig) throw new Error('Результат завеликий (понад ' + Math.round(U.MAX_PX / 1e6) + ' Мпікс або ' + U.MAX_SIDE + ' px): зменш кратність');
    if (cancelled()) throw new Error('cancel');
    var opaque = R.isOpaque(img.data), prov = null, info = { used: v.short, backend: '' };

    // очищення від шуму й JPEG-блочності; якщо шум знімає сама модель (Real-CUGAN), окремий фільтр не потрібен
    var modelDenoise = false;
    if (v.nn) { try { modelDenoise = NN.specFor(up.variant, U.plan(up.k, v.native)[0], up).modelDenoise; } catch (e) { modelDenoise = false; } }
    if (up.denoise > 0 || up.deblock > 0) { hooks.status && hooks.status('Очищення від шуму'); R.cleanup(img, modelDenoise ? 0 : up.denoise, up.deblock); }
    if (cancelled()) throw new Error('cancel');

    if (v.nn) {
      try { prov = await NN.build(img, up, hooks); info.backend = prov.info.backend; if (prov.info.passes > 1) info.used += ', ' + prov.info.passes + ' проходи'; }
      catch (e) {
        if (String(e && e.message) === 'cancel' || cancelled()) throw new Error('cancel');
        prov = null; v = U.variantById('lanczos'); note = 'нейромережа не запустилась (' + (e && e.message || e) + '): збільшено алгоритмом Lanczos'; info.used = 'Lanczos (відкат)';
      }
    }
    var kernel = v.kernel || 'lanczos', out = new Uint8ClampedArray(fw * fh * 4), line = new Uint8ClampedArray(fw * 4), line2 = null, aline = null;
    var rs, classic = null, alpha = null, t = prov ? Math.max(0, Math.min(1, up.strength / 100)) : 1;
    if (prov) {
      rs = new R.Resizer(prov.rowFn, prov.w, prov.h, fw, fh, 'lanczos', true);
      if (t < 1) { classic = new R.Resizer(R.imageRows(img), W, H, fw, fh, 'lanczos', true); line2 = new Uint8ClampedArray(fw * 4); }
      if (!opaque) { alpha = new R.Resizer(alphaRows(img), W, H, fw, fh, 'bicubic', true); aline = new Uint8ClampedArray(fw * 4); }
    } else rs = new R.Resizer(R.imageRows(img), W, H, fw, fh, kernel, opaque);
    hooks.status && hooks.status('Збільшення');
    for (var y = 0; y < fh; y++) {
      await rs.row(y, line);
      if (classic) { await classic.row(y, line2); for (var i = 0; i < line.length; i += 4) { line[i] = line2[i] + (line[i] - line2[i]) * t; line[i + 1] = line2[i + 1] + (line[i + 1] - line2[i + 1]) * t; line[i + 2] = line2[i + 2] + (line[i + 2] - line2[i + 2]) * t; } }
      if (alpha) { await alpha.row(y, aline); for (i = 0; i < fw; i++) line[i * 4 + 3] = aline[i * 4]; }
      out.set(line, y * fw * 4);
      if ((y & 31) === 31) { if (cancelled()) throw new Error('cancel'); if (!prov && hooks.progress) hooks.progress(y / fh, 'Збільшення'); await pause(); }
    }
    if (up.sharp > 0) { hooks.status && hooks.status('Різкість'); R.sharpen(out, fw, fh, up.sharp / 100 * 1.2, Math.max(1, Math.min(3, Math.round(up.k / 2)))); }
    if (note) info.note = note;
    return { width: fw, height: fh, data: out, info: info };
  }

  root.ConvertUpscale = { run: run };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.ConvertUpscale;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
