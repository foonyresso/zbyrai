// Telegram-стікери: рушій ffmpeg.wasm (ядро з CDN, одна копія на сторінку), запис кадрів, запуск команд, проксі-копія для незвичних форматів.
(function (root) {
  var CORE_VERSION = '0.12.10';
  var BASES = ['https://cdn.jsdelivr.net/npm/@ffmpeg/core@' + CORE_VERSION + '/dist/esm/', 'https://unpkg.com/@ffmpeg/core@' + CORE_VERSION + '/dist/esm/'];
  var ff = null, blobs = null, loading = null, logHook = null, mountedFile = null;

  async function fetchBlobURL(url, type, onFrac) {
    var res = await fetch(url); if (!res.ok) throw new Error('HTTP ' + res.status);
    var len = +res.headers.get('content-length') || 0, got = 0, chunks = [], rd = res.body.getReader();
    for (;;) { var r = await rd.read(); if (r.done) break; chunks.push(r.value); got += r.value.length; if (onFrac) onFrac(len ? Math.min(1, got / len) : null, got); }
    return URL.createObjectURL(new Blob(chunks, { type: type }));
  }

  async function ensure(onProgress) {
    if (ff) return ff;
    if (loading) return loading;
    loading = (async function () {
      if (!blobs) {
        var lastErr;
        for (var i = 0; i < BASES.length && !blobs; i++) {
          try {
            var js = await fetchBlobURL(BASES[i] + 'ffmpeg-core.js', 'text/javascript');
            var wasm = await fetchBlobURL(BASES[i] + 'ffmpeg-core.wasm', 'application/wasm', function (f, got) {
              if (onProgress) onProgress(f, 'Завантаження рушія: ' + (got / 1048576).toFixed(1) + ' МБ' + (f ? ' з ≈32 (' + Math.round(f * 100) + '%)' : ''));
            });
            blobs = { coreURL: js, wasmURL: wasm };
          } catch (e) { lastErr = e; }
        }
        if (!blobs) throw new Error('Не вдалося завантажити рушій ffmpeg (потрібен інтернет при першому запуску): ' + (lastErr && lastErr.message));
      }
      if (onProgress) onProgress(null, 'Запуск рушія…');
      var mod = await import('./vendor/ffmpeg/index.js');
      var inst = new mod.FFmpeg();
      inst.on('log', function (e) { if (logHook) logHook(e.message); });
      await inst.load(blobs);
      ff = inst; mountedFile = null;
      return ff;
    })();
    try { return await loading; } finally { loading = null; }
  }

  async function run(args, onLine) {
    var text = '';
    logHook = function (m) { text += m + '\n'; if (onLine) onLine(m); };
    try { var code = await ff.exec(args); return { code: code, log: text }; } finally { logHook = null; }
  }
  function progressTime(line) {
    var m = /time=(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(line);
    return m ? (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]) : null;
  }

  // Кодує послідовність PNG у WebM VP9. Повертає {blob, kbps, log}. frames: [Blob], alpha: чи кодувати прозорість.
  async function encodeWebm(frames, fps, kbps, alpha, onProgress) {
    await ensure();
    var i, names = [];
    for (i = 0; i < frames.length; i++) {
      var nm = 'f' + String(i).padStart(4, '0') + '.png';
      await ff.writeFile(nm, new Uint8Array(await frames[i].arrayBuffer())); names.push(nm);
    }
    var dur = frames.length / fps;
    var args = ['-framerate', String(fps), '-i', 'f%04d.png', '-c:v', 'libvpx-vp9', '-pix_fmt', alpha ? 'yuva420p' : 'yuv420p',
      '-b:v', kbps + 'k', '-maxrate', Math.round(kbps * 1.5) + 'k', '-crf', '28', '-deadline', 'good', '-cpu-used', '5', '-auto-alt-ref', '0', '-g', String(frames.length * 2),
      '-an', '-r', String(fps), '-t', '3', '-y', 'out.webm'];
    var r = await run(args, function (l) { var t = progressTime(l); if (t != null && onProgress) onProgress(Math.min(1, t / dur)); });
    for (i = 0; i < names.length; i++) { try { await ff.deleteFile(names[i]); } catch (e) { /* не критично */ } }
    if (r.code !== 0) throw new Error('ffmpeg: помилка кодування (код ' + r.code + '): ' + r.log.trim().split('\n').slice(-3).join(' | '));
    var data = await ff.readFile('out.webm');
    try { await ff.deleteFile('out.webm'); } catch (e) { /* не критично */ }
    return { blob: new Blob([data], { type: 'video/webm' }), kbps: kbps };
  }

  // Конвертує відео, яке браузер не відтворює, у легкий MP4 для роботи. Повертає blob-адресу.
  async function makeProxy(file, onProgress) {
    await ensure(onProgress);
    var ext = (/\.([A-Za-z0-9]{1,5})$/.exec(file.name) || [0, 'bin'])[1].toLowerCase(), name = 'in.' + ext;
    try { await ff.unmount('/in'); } catch (e) { /* ще не змонтовано */ }
    try { await ff.createDir('/in'); } catch (e) { /* вже є */ }
    await ff.mount('WORKERFS', { files: [new File([file], name)] }, '/in');
    var r = await run(['-i', '/in/' + name, '-vf', 'scale=-2:min(ih\\,720),format=yuv420p', '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-y', 'proxy.mp4'],
      function (l) { var t = progressTime(l); if (t != null && onProgress) onProgress(null, 'Підготовка перегляду: ' + t.toFixed(1) + ' с'); });
    if (r.code !== 0) throw new Error('Не вдалося прочитати цей формат відео');
    var data = await ff.readFile('proxy.mp4');
    try { await ff.deleteFile('proxy.mp4'); } catch (e) { /* не критично */ }
    return URL.createObjectURL(new Blob([data], { type: 'video/mp4' }));
  }

  function cancel() { if (ff) { try { ff.terminate(); } catch (e) { /* не критично */ } } ff = null; logHook = null; }

  root.TGEngine = { ensure: ensure, encodeWebm: encodeWebm, makeProxy: makeProxy, cancel: cancel, CORE_VERSION: CORE_VERSION };
})(window);
