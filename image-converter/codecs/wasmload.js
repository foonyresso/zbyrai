// Кодеки: спільне підвантаження важких wasm-бібліотек за потреби (ES-модулі через import(), класичні скрипти через importScripts / тег script). Працює у воркері й на сторінці.
(function (root) {
  function base() { return (typeof document !== 'undefined' && document.baseURI) || (typeof self !== 'undefined' && self.location && self.location.href) || ''; }
  function url(rel) { return new URL(rel, base()).href; }
  var cache = {};
  // ES-модуль (емскриптен-обгортка): повертає default-експорт
  function esm(rel) { return cache[rel] || (cache[rel] = import(url(rel)).then(function (m) { return m.default; })); }
  // Класичний скрипт: після завантаження з'являється глобальна змінна
  function classic(rel) {
    if (cache[rel]) return cache[rel];
    if (typeof importScripts === 'function') { importScripts(url(rel)); return (cache[rel] = Promise.resolve()); }
    return (cache[rel] = new Promise(function (res, rej) { var el = document.createElement('script'); el.src = url(rel); el.onload = res; el.onerror = function () { rej(new Error('Не вдалося завантажити ' + rel)); }; document.head.appendChild(el); }));
  }
  root.WasmLoad = { url: url, esm: esm, classic: classic };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.WasmLoad;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
