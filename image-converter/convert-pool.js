// Конвертер зображень: пул Web Worker-ів. Звичайні завдання йдуть у пул (до 4 паралельно), завдання з нейромережею апскейлу в окремі воркери (1–2), щоб не вичерпати відеопам'ять.
// Якщо воркери недоступні (наприклад, сторінку відкрито як file://), усе працює на головному потоці по черзі.
(function (root) {
  function mkDom(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  function isNN(t) { return t.kind === 'convert' && t.job && t.job.up && t.job.up.nn; }

  function create(n) {
    var workers = [], nnWorkers = [], nnMax = 1, queue = [], nnQueue = [], jobs = {}, nextId = 1, broken = false, mainBusy = false, mainTask = null;
    var canWorker = typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined';

    function spawn(list) {
      var w = new Worker('./convert-worker.js'); w.busy = null;
      w.onmessage = function (ev) {
        var d = ev.data, j = jobs[d.id]; if (!j) return;
        if (d.progress !== undefined) { if (j.onProgress) j.onProgress(d.progress, d.text); return; }
        if (d.status !== undefined) { if (j.onStatus) j.onStatus(d.status); return; }
        delete jobs[d.id]; this.busy = null; if (d.error) j.reject(new Error(d.error)); else j.resolve(d); pump();
      };
      w.onerror = function (ev) { ev.preventDefault && ev.preventDefault(); broken = true; var b = this.busy; this.busy = null; if (b) { delete jobs[b.id]; (isNN(b) ? nnQueue : queue).unshift(b); } pump(); };
      list.push(w); return w;
    }
    if (canWorker) {
      try { for (var i = 0; i < n; i++) spawn(workers); } catch (e) { broken = true; }
    } else broken = true;

    async function runMain(t) {
      mainBusy = true; mainTask = t;
      var hooks = { cancelled: function () { return !!t.cancelled; }, progress: function (f, x) { if (t.onProgress) t.onProgress(f, x); }, status: function (x) { if (t.onStatus) t.onStatus(x); } };
      try {
        if (t.kind === 'thumb') t.resolve(await ConvertRender.thumb(t.file, t.page, mkDom));
        else {
          var d = await ConvertRender.decode(t.file, { page: t.page });
          try { t.resolve(await ConvertRender.render(d.bmp, t.job, mkDom, hooks)); } finally { d.bmp.close && d.bmp.close(); }
        }
      } catch (e) { t.reject(e); }
      mainBusy = false; mainTask = null; pump();
    }
    function send(w, t) { w.busy = t; jobs[t.id] = t; w.postMessage({ id: t.id, kind: t.kind, file: t.file, page: t.page, job: t.job }); }
    function pump() {
      if (broken) {
        if (!mainBusy) { var t = nnQueue.length ? nnQueue.shift() : queue.shift(); if (t) runMain(t); }
        return;
      }
      var i, t2;
      for (i = 0; i < workers.length && queue.length; i++) { if (!workers[i].busy) send(workers[i], queue.shift()); }
      while (nnQueue.length) {
        var w = null;
        for (i = 0; i < nnWorkers.length; i++) if (!nnWorkers[i].busy) { w = nnWorkers[i]; break; }
        if (!w && nnWorkers.length < nnMax) { try { w = spawn(nnWorkers); } catch (e) { broken = true; pump(); return; } }
        if (!w) break;
        t2 = nnQueue.shift(); send(w, t2);
      }
    }
    function submit(t) { t.id = nextId++; (isNN(t) ? nnQueue : queue).push(t); pump(); }
    return {
      run: function (file, job, page, hooks) { hooks = hooks || {}; return new Promise(function (resolve, reject) { submit({ kind: 'convert', file: file, page: page || 0, job: job, resolve: resolve, reject: reject, onProgress: hooks.onProgress, onStatus: hooks.onStatus }); }); },
      thumb: function (file, page) { return new Promise(function (resolve, reject) { submit({ kind: 'thumb', file: file, page: page || 0, resolve: resolve, reject: reject }); }); },
      // скасувати чергу й завдання апскейлу, що вже виконуються (звичайні завершуються самі)
      clear: function () {
        queue.concat(nnQueue).forEach(function (t) { t.reject(new Error('cancel')); }); queue.length = 0; nnQueue.length = 0;
        workers.concat(nnWorkers).forEach(function (w) { if (w.busy && isNN(w.busy)) w.postMessage({ kind: 'cancel', id: w.busy.id }); });
        if (mainTask && isNN(mainTask)) mainTask.cancelled = true;
      },
      // скільки воркерів нейромереж можна тримати одночасно (1 — найекономніше для відеопам'яті)
      setNeuralWorkers: function (k) { nnMax = Math.max(1, Math.min(3, k | 0)); },
      mode: function () { return broken ? 'main' : 'worker'; }
    };
  }
  root.ConvertPool = { create: create };
})(window);
