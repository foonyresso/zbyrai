// Кодеки: реєстр форматів, яких браузер не вміє читати/писати сам. Визначає кодек за початком файлу й розширенням, викликає читання/запис.
// Кодеки-«глобали» (TiffCodec, …) підключаються окремими скриптами; список SCRIPTS однаковий для сторінки (index.html), воркера й тестів.
(function (root) {
  // Метадані: global (ім'я об'єкта кодека), exts (розширення), sniff(u8) (перевірка підпису), scripts (що завантажити), lazy (важкий wasm: вантажиться лише коли потрібен).
  var META = {
    tiff: { global: 'TiffCodec', label: 'TIFF', exts: ['tif', 'tiff'], mime: 'image/tiff', scripts: ['codecs/inflate.js', 'codecs/tiff.js'],
      sniff: function (u) { return (u[0] === 0x49 && u[1] === 0x49 && (u[2] === 42 || u[2] === 43) && u[3] === 0) || (u[0] === 0x4d && u[1] === 0x4d && u[2] === 0 && (u[3] === 42 || u[3] === 43)); } }
  };
  var ORDER = ['tiff'];

  function allScripts() {
    var out = [];
    ORDER.forEach(function (id) { var m = META[id]; if (m.lazy) return; (m.scripts || []).forEach(function (s) { if (out.indexOf(s) < 0) out.push(s); }); });
    return out;
  }
  function ext(name) { var m = /\.([^.\/\\]+)$/.exec(String(name || '')); return m ? m[1].toLowerCase() : ''; }

  // Визначає кодек: за підписом, потім за розширенням. Повертає id або null (тоді файл читає сам браузер).
  async function identify(file) {
    var head = new Uint8Array(await file.slice(0, 64).arrayBuffer()), i, id;
    for (i = 0; i < ORDER.length; i++) { id = ORDER[i]; if (META[id].sniff && META[id].sniff(head)) return id; }
    var e = ext(file.name);
    for (i = 0; i < ORDER.length; i++) { id = ORDER[i]; if (META[id].extOnly && META[id].exts.indexOf(e) >= 0) return id; }
    return null;
  }

  var loaded = {};
  // Підвантажує скрипти кодека (для lazy-кодеків). У воркері importScripts, на сторінці тег script.
  function ensure(id) {
    var m = META[id], scripts = (m && m.scripts) || [];
    if (root[m.global]) return Promise.resolve(root[m.global]);
    if (typeof importScripts === 'function') { scripts.forEach(function (s) { if (!loaded[s]) { importScripts(root.ConvertCodecs.base + s); loaded[s] = 1; } }); return Promise.resolve(root[m.global]); }
    return Promise.all(scripts.map(function (s) {
      if (loaded[s]) return loaded[s];
      return loaded[s] = new Promise(function (res, rej) { var el = document.createElement('script'); el.src = root.ConvertCodecs.base + s; el.onload = res; el.onerror = function () { rej(new Error('Не вдалося завантажити кодек ' + s)); }; document.head.appendChild(el); });
    })).then(function () { return root[m.global]; });
  }

  // Читає файл кодеком: повертає {width,height,data,pages,srcWidth,srcHeight}. opts: {page, maxSide}.
  async function decode(id, file, opts) {
    var C = await ensure(id), buf = new Uint8Array(await file.arrayBuffer());
    return await C.decode(buf, opts || {});
  }
  // Кодує пікселі {width,height,data} у Blob. opts — налаштування формату (див. FORMATS[..].options).
  async function encode(id, img, opts) {
    var C = await ensure(id), out = await C.encode(img, opts || {});
    return new Blob([out], { type: META[id].mime });
  }
  // Склеює кілька результатів encode() в один багатосторінковий/анімований файл.
  async function merge(id, blobs, opts) {
    var C = await ensure(id), arr = [];
    for (var i = 0; i < blobs.length; i++) arr.push(new Uint8Array(await blobs[i].arrayBuffer()));
    return new Blob([await C.merge(arr, opts || {})], { type: META[id].mime });
  }

  root.ConvertCodecs = { META: META, ORDER: ORDER, SCRIPTS: allScripts(), base: './', identify: identify, ensure: ensure, decode: decode, encode: encode, merge: merge, ext: ext };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.ConvertCodecs;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
