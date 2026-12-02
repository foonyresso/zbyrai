// Що тут: дані Radio Browser (api.radiobrowser.info): вибір сервера зі списку, завантаження станцій з координатами, кеш в IndexedDB (доба), лічильник кліків.
// Браузер не дозволяє виставити User-Agent, тому запити прості (GET без власних заголовків, без попереднього запиту CORS).
(function () {
  var ENTRY = 'https://all.api.radio-browser.info/json/servers';
  var FALLBACK = ['de1.api.radio-browser.info', 'de2.api.radio-browser.info', 'fi1.api.radio-browser.info', 'at1.api.radio-browser.info', 'nl1.api.radio-browser.info'];
  var TTL = 24 * 3600 * 1000, DB = 'rm_cache', KEY = 'stations', SRV_KEY = 'rm_servers';
  var server = '';

  function timeout(ms) { var c = new AbortController(); setTimeout(function () { c.abort(); }, ms); return c.signal; }
  function shuffle(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }

  // список серверів: офіційна точка входу all.api (DNS у браузері недоступний), запам'ятовуємо на добу; запасний список вшито
  async function servers() {
    try { var c = JSON.parse(localStorage.getItem(SRV_KEY) || 'null'); if (c && Date.now() - c.t < TTL && c.list.length) return shuffle(c.list); } catch (e) { /* не критично */ }
    try {
      var r = await fetch(ENTRY, { signal: timeout(6000) });
      if (r.ok) {
        var list = (await r.json()).map(function (x) { return x && x.name; }).filter(function (n) { return /^[a-z0-9.-]+\.radio-browser\.info$/i.test(n || ''); });
        if (list.length) { try { localStorage.setItem(SRV_KEY, JSON.stringify({ t: Date.now(), list: list })); } catch (e) { /* не критично */ } return shuffle(list); }
      }
    } catch (e) { /* беремо запасний список */ }
    return shuffle(FALLBACK);
  }

  // читає відповідь частинами й повідомляє, скільки байтів прийшло (повний розмір невідомий через стиснення)
  async function readJson(resp, onBytes) {
    if (!resp.body || !resp.body.getReader) return resp.json();
    var rd = resp.body.getReader(), parts = [], got = 0;
    for (;;) { var x = await rd.read(); if (x.done) break; parts.push(x.value); got += x.value.length; if (onBytes) onBytes(got); }
    var all = new Uint8Array(got), p = 0; parts.forEach(function (a) { all.set(a, p); p += a.length; });
    return JSON.parse(new TextDecoder().decode(all));
  }
  // станції з координатами, без поламаних; перший сервер, що відповів
  async function fetchStations(onBytes) {
    var err = null, list = await servers();
    for (var i = 0; i < list.length; i++) {
      try {
        var r = await fetch('https://' + list[i] + '/json/stations/search?has_geo_info=true&hidebroken=true&order=votes&reverse=true&limit=100000', { signal: timeout(90000) });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        var raw = await readJson(r, onBytes); if (!Array.isArray(raw)) throw new Error('Несподівана відповідь');
        server = list[i];
        return raw.map(RadioCore.normalize).filter(Boolean);
      } catch (e) { err = e; }
    }
    throw new Error('Жоден сервер Radio Browser не відповів' + (err ? ' (' + (err.message || err) + ')' : ''));
  }

  // кеш: IndexedDB (localStorage замалий для десятків тисяч станцій)
  function db() {
    return new Promise(function (res, rej) {
      var q = indexedDB.open(DB, 1);
      q.onupgradeneeded = function () { q.result.createObjectStore('kv'); };
      q.onsuccess = function () { res(q.result); }; q.onerror = function () { rej(q.error); };
    });
  }
  async function cacheGet() {
    try {
      var d = await db();
      return await new Promise(function (res) { var q = d.transaction('kv').objectStore('kv').get(KEY); q.onsuccess = function () { res(q.result || null); }; q.onerror = function () { res(null); }; });
    } catch (e) { return null; }
  }
  async function cachePut(list) {
    try {
      var d = await db();
      await new Promise(function (res) { var tx = d.transaction('kv', 'readwrite'); tx.objectStore('kv').put({ t: Date.now(), v: 1, list: list }, KEY); tx.oncomplete = res; tx.onerror = res; });
    } catch (e) { /* без кешу теж працює */ }
  }
  async function cacheClear() { try { var d = await db(); await new Promise(function (res) { var tx = d.transaction('kv', 'readwrite'); tx.objectStore('kv').delete(KEY); tx.oncomplete = res; tx.onerror = res; }); } catch (e) { /* не критично */ } }

  // повертає { list, t, fresh }: з кешу (якщо не старший за добу) або з мережі
  async function load(force, onBytes) {
    var c = force ? null : await cacheGet();
    if (c && c.list && c.list.length && Date.now() - c.t < TTL) return { list: c.list, t: c.t, fromCache: true };
    try {
      var list = await fetchStations(onBytes); await cachePut(list);
      return { list: list, t: Date.now(), fromCache: false };
    } catch (e) {
      if (c && c.list && c.list.length) return { list: c.list, t: c.t, fromCache: true, stale: true, error: e.message };
      throw e;
    }
  }
  // повідомляє базу, що станцію слухають (так просить документація API); помилки ігноруємо
  function countClick(id) { if (!server || !/^[0-9a-f-]{20,}$/i.test(id)) return; try { fetch('https://' + server + '/json/url/' + id, { signal: timeout(8000) }).catch(function () {}); } catch (e) { /* не критично */ } }

  window.RadioApi = { load: load, cacheClear: cacheClear, countClick: countClick, TTL: TTL, getServer: function () { return server; } };
})();
