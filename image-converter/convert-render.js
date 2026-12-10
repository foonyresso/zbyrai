// Конвертер зображень: малювання кадру й кодування у вибраний формат. Працює і у Web Worker (OffscreenCanvas), і на головному потоці (звичайне полотно).
(function (root) {
  function toBlob(c, type, q) {
    if (c.convertToBlob) return c.convertToBlob({ type: type, quality: q });
    return new Promise(function (res) { c.toBlob(res, type, q); });
  }

  // Кодує полотно у blob. Вбудований кодувальник браузера (canvas) або наш кодек (job.codec: {id, opts}). З обмеженням ваги (maxBytes) двійковим пошуком добирає найвищу якість, що влізає.
  async function encode(c, job) {
    var px = null;
    function blobAt(q) {
      if (!job.codec) return toBlob(c, job.type, job.lossy ? q : undefined);
      if (!px) px = c.getContext('2d').getImageData(0, 0, c.width, c.height);
      var o = Object.assign({}, job.codec.opts); if (job.lossy) o.quality = Math.round(q * 100);
      return root.ConvertCodecs.encode(job.codec.id, { width: px.width, height: px.height, data: px.data }, o);
    }
    var blob = await blobAt(job.quality);
    if (!job.lossy || !job.maxBytes || blob.size <= job.maxBytes) return { blob: blob, over: false };
    var lo = 0.05, hi = job.quality, best = null;
    for (var i = 0; i < 7; i++) {
      var mid = (lo + hi) / 2, b = await blobAt(mid);
      if (b.size <= job.maxBytes) { best = b; lo = mid; } else hi = mid;
    }
    if (best) return { blob: best, over: false };
    return { blob: await blobAt(0.05), over: true };
  }

  // src — ImageBitmap (вже з урахуванням EXIF-повороту); job: {sx,sy,sw,sh,w,h,type,quality,lossy,maxBytes,bg,alpha}; mk(w,h) створює полотно.
  async function render(src, job, mk, hooks) {
    var cw = job.sw, ch = job.sh, cur = src, sx = job.sx, sy = job.sy, tmp;
    // Велике зменшення робимо кроками вдвічі: так краще збереження дрібних деталей.
    while (cw / 2 > job.w && ch / 2 > job.h) {
      var nw = Math.max(1, Math.round(cw / 2)), nh = Math.max(1, Math.round(ch / 2));
      tmp = mk(nw, nh); var tc = tmp.getContext('2d'); tc.imageSmoothingQuality = 'high';
      tc.drawImage(cur, sx, sy, cw, ch, 0, 0, nw, nh);
      cur = tmp; sx = 0; sy = 0; cw = nw; ch = nh;
    }
    var c = mk(job.w, job.h), ctx = c.getContext('2d');
    if (!job.alpha) { ctx.fillStyle = job.bg || '#ffffff'; ctx.fillRect(0, 0, job.w, job.h); }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(cur, sx, sy, cw, ch, 0, 0, job.w, job.h);
    var fw = job.w, fh = job.h, used = '', note = '';
    // Апскейл: збільшення вже готового кадру (прості алгоритми або нейромережі), див. upscale/up-run.js
    if (job.up && root.ConvertUpscale) {
      var px = ctx.getImageData(0, 0, job.w, job.h);
      var res = await root.ConvertUpscale.run({ width: px.width, height: px.height, data: px.data }, job.up, hooks);
      px = null; c = mk(res.width, res.height); c.getContext('2d').putImageData(new ImageData(res.data, res.width, res.height), 0, 0);
      fw = res.width; fh = res.height; used = res.info.used + (res.info.backend ? ' · ' + res.info.backend : ''); note = res.info.note || '';
    }
    var r = await encode(c, job);
    return { blob: r.blob, over: r.over, w: fw, h: fh, used: used, note: note };
  }

  // Читає файл у ImageBitmap. opts: {page, maxSide}. Повертає {bmp, iw, ih, pages}: iw/ih — справжній розмір сторінки (bmp може бути зменшеним для мініатюри).
  async function decode(file, opts) {
    opts = opts || {};
    var id = root.ConvertCodecs && await root.ConvertCodecs.identify(file);
    if (id) {
      var img = await root.ConvertCodecs.decode(id, file, opts);
      var bmp = await createImageBitmap(new ImageData(img.data, img.width, img.height), { premultiplyAlpha: 'none' });
      return { bmp: bmp, iw: img.srcWidth || img.width, ih: img.srcHeight || img.height, pages: img.pages || 1 };
    }
    var b;
    try { b = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (e) { b = await createImageBitmap(file); }
    return { bmp: b, iw: b.width, ih: b.height, pages: 1 };
  }

  // Мініатюра для сітки: {blob, iw, ih, pages}. Великі файли читаються зменшено, без повної копії.
  async function thumb(file, page, mk) {
    var d = await decode(file, { page: page || 0, maxSide: 480 }), bmp = d.bmp, k = Math.min(1, 480 / Math.max(bmp.width, bmp.height));
    var c = mk(Math.max(1, Math.round(bmp.width * k)), Math.max(1, Math.round(bmp.height * k))), x = c.getContext('2d');
    x.imageSmoothingQuality = 'high'; x.drawImage(bmp, 0, 0, c.width, c.height); bmp.close && bmp.close();
    return { blob: await toBlob(c, 'image/webp', 0.82), iw: d.iw, ih: d.ih, pages: d.pages };
  }

  root.ConvertRender = { render: render, decode: decode, thumb: thumb };
})(typeof window !== 'undefined' ? window : self);
