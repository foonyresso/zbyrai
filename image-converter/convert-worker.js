// Конвертер зображень: Web Worker. Отримує завдання {kind: 'convert' | 'thumb', file, page, job}, повертає Blob результату чи мініатюри.
importScripts('./codecs/registry.js');
ConvertCodecs.SCRIPTS.forEach(function (s) { importScripts('./' + s); });
importScripts('./convert-render.js');
self.onmessage = async function (e) {
  var m = e.data, d = null;
  try {
    var mk = function (w, h) { return new OffscreenCanvas(w, h); };
    if (m.kind === 'thumb') {
      var t = await ConvertRender.thumb(m.file, m.page, mk);
      self.postMessage({ id: m.id, blob: t.blob, iw: t.iw, ih: t.ih, pages: t.pages });
    } else {
      d = await ConvertRender.decode(m.file, { page: m.page });
      var r = await ConvertRender.render(d.bmp, m.job, mk);
      self.postMessage({ id: m.id, blob: r.blob, over: r.over, w: r.w, h: r.h });
    }
  } catch (err) {
    self.postMessage({ id: m.id, error: String(err && err.message || err) });
  } finally { if (d && d.bmp && d.bmp.close) d.bmp.close(); }
};
