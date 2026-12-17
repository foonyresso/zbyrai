// Telegram-стікери: експорт одного стікера: збирання кадрів, автопідбір якості під ліміт Telegram, статичні PNG/WebP.
(function (root) {
  var C = root.TGCore, R = root.TGRender;
  var blobOf = function (cv, type, q) { return new Promise(function (res) { cv.toBlob(res, type, q); }); };

  // Статичний стікер: PNG, а якщо більше 512 КБ (чи вибрано WebP), то WebP із підбором якості.
  async function encodeStatic(cv, fmt) {
    var lim = C.LIM.imageBytes, png, i;
    if (fmt !== 'webp') { png = await blobOf(cv, 'image/png'); if (png.size <= lim || fmt === 'png') return { blob: png, ext: 'png', ok: png.size <= lim, note: '' }; }
    var best = null;
    for (i = 0; i < C.WEBP_Q.length; i++) {
      var b = await blobOf(cv, 'image/webp', C.WEBP_Q[i]);
      if (!b || b.type !== 'image/webp') break;
      best = { blob: b, ext: 'webp', ok: b.size <= lim, note: 'WebP, якість ' + Math.round(C.WEBP_Q[i] * 100) + '%' };
      if (b.size <= lim) return best;
    }
    if (best) return best;
    return { blob: png || await blobOf(cv, 'image/png'), ext: 'png', ok: false, note: 'браузер не вміє WebP' };
  }

  // Чи є прозорі пікселі в ImageData.
  function imgHasAlpha(im) { var d = im.data; for (var i = 3; i < d.length; i += 4) if (d[i] < 250) return true; return false; }

  // PNG-кадри для запасного шляху через ffmpeg.wasm (коли браузер не вміє VP9 через WebCodecs).
  async function pngFrames(frames) {
    var cv = R.mk(frames[0].width, frames[0].height), x = cv.getContext('2d'), out = [];
    for (var i = 0; i < frames.length; i++) { x.putImageData(frames[i], 0, 0); out.push(await blobOf(cv, 'image/png')); }
    return out;
  }

  // frames: [ImageData]. Кодує WebM VP9 з підбором бітрейту до ≤ 256 КБ; якщо не вдається, зменшує частоту кадрів удвічі.
  async function encodeVideoFit(frames, fps, alpha, status) {
    var lim = C.LIM.videoBytes, rate = fps, f = frames, png = null, smallest = null, native = root.TGWebm && root.TGWebm.supported();
    async function once(fr, r, kb) {
      if (native) return root.TGWebm.encode(fr, r, kb, alpha, function (p) { status(null, p); });
      if (!png || png.n !== fr.length) png = { n: fr.length, list: await pngFrames(fr) };
      return root.TGEngine.encodeWebm(png.list, r, kb, alpha, function (p) { status(null, p); });
    }
    for (var round = 0; round < 3; round++) {
      var kb = C.startKbps(lim, f.length / rate), lo = 0, hi = 0, best = null;
      for (var tries = 1; tries <= 8; tries++) {
        status('Кодування WebM (' + rate + ' к/с), спроба ' + tries + ', ≈' + kb + ' кбіт/с…', null);
        var res = await once(f, rate, kb), size = res.blob.size;
        if (!smallest || size < smallest.blob.size) smallest = { blob: res.blob, kbps: kb, rate: rate };
        if (size <= lim) { if (!best || size > best.blob.size) best = { blob: res.blob, kbps: kb, rate: rate }; lo = Math.max(lo, kb); if (size > lim * 0.9) break; } else hi = hi ? Math.min(hi, kb) : kb;
        if (lo && hi) { if (hi - lo <= Math.max(6, lo * 0.04)) break; kb = Math.round((lo + hi) / 2); }
        else if (hi) kb = C.nextKbps(kb, size, lim);
        else kb = Math.round(kb * lim * 0.95 / size);
        if (kb < 12) break;
      }
      if (best) return { blob: best.blob, ext: 'webm', ok: true, note: '≈' + best.kbps + ' кбіт/с, ' + best.rate + ' к/с' };
      if (rate > 15 && f.length > 4) { f = f.filter(function (_, i) { return i % 2 === 0; }); rate = Math.round(rate / 2); png = null; } else break;
    }
    return { blob: smallest.blob, ext: 'webm', ok: false, note: 'не вдалось влізти в 256 КБ: зменш довжину чи спрости картинку' };
  }

  root.TGEncode = { encodeStatic: encodeStatic, encodeVideoFit: encodeVideoFit, blobOf: blobOf, imgHasAlpha: imgHasAlpha };
})(window);
