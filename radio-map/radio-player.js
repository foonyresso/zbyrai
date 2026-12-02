// Що тут: плеєр «Радіокарти»: відтворення потоку, помилки (мертвий потік, http на https-сторінці), гучність, назва треку з ICY-метаданих (якщо дозволяє CORS).
(function () {
  var R = RadioCore, audio = new Audio(), cur = null, onState = function () {}, onTitle = function () {}, proxy = '', loadTimer = 0, icyTimer = 0, icyAbort = null, icySeq = 0;
  var pageHttps = location.protocol === 'https:';
  audio.preload = 'none';

  function state(st, msg, why) { onState({ state: st, msg: msg || '', why: why || '', station: cur }); }
  function clearTimers() { clearTimeout(loadTimer); clearTimeout(icyTimer); if (icyAbort) icyAbort.abort(); icyAbort = null; icySeq++; }

  function play(s) {
    stop(true); cur = s; onTitle('', 'none');
    if (!R.playable(s, pageHttps, proxy)) { state('error', 'Потік по http, а сторінка по https: браузер його блокує. Вибери станцію з https або додай проксі в налаштуваннях.', 'blocked'); return false; }
    if (s.hls && !audio.canPlayType('application/vnd.apple.mpegurl')) { state('error', 'Це потік HLS (m3u8): твій браузер його не відтворює.', 'blocked'); return false; }
    state('loading', 'З\'єднуюсь…');
    audio.src = R.proxied(R.isHttp(s.u) ? proxy : '', s.u);
    loadTimer = setTimeout(function () { if (cur === s && audio.readyState < 3) state('error', 'Довго немає звуку: потік, схоже, мертвий.', 'dead'); }, 15000);
    var p = audio.play(); if (p && p.catch) p.catch(function (e) { if (e && e.name === 'NotAllowedError') state('error', 'Браузер не дозволив автозапуск: натисни «Грати».', 'blocked'); });
    if (window.RadioApi) RadioApi.countClick(s.id);
    startIcy(s);
    return true;
  }
  function stop(keepCur) { clearTimers(); audio.pause(); audio.removeAttribute('src'); audio.load(); if (!keepCur) { cur = null; state('stopped'); } }
  audio.addEventListener('playing', function () { clearTimeout(loadTimer); state('playing'); });
  audio.addEventListener('waiting', function () { if (cur && !audio.paused) state('loading', 'Буферизація…'); });
  audio.addEventListener('error', function () {
    if (!cur || !audio.getAttribute('src')) return; clearTimeout(loadTimer);
    var c = audio.error && audio.error.code;
    state('error', c === 4 ? 'Потік не відповідає або його формат не підтримується браузером.' : 'Потік обірвався або недоступний.', 'dead');
  });

  // ICY: окремий запит з заголовком Icy-MetaData читає лише перший блок метаданих і закривається; повторюємо раз на 25 с.
  // Працює тільки там, де сервер потоку дозволяє CORS і віддає заголовок icy-metaint; інакше показуємо лише станцію.
  async function startIcy(s) {
    var seq = ++icySeq;
    async function once() {
      if (seq !== icySeq || cur !== s) return;
      icyAbort = new AbortController();
      var ab = icyAbort, t = setTimeout(function () { ab.abort(); }, 12000), title = null, reason = '';
      try {
        var r = await fetch(R.proxied(proxy, s.u), { headers: { 'Icy-MetaData': '1' }, signal: ab.signal, cache: 'no-store' });
        var mi = parseInt(r.headers.get('icy-metaint') || '', 10);
        if (!(mi > 0)) reason = 'noicy';
        else {
          var rd = r.body.getReader(), buf = new Uint8Array(0), got = null;
          while (!got) {
            var x = await rd.read(); if (x.done) break;
            var n = new Uint8Array(buf.length + x.value.length); n.set(buf); n.set(x.value, buf.length); buf = n;
            got = R.icyExtract(buf, mi);
            if (buf.length > mi + 1 + 4096 + 16) break;
          }
          rd.cancel().catch(function () {});
          title = got ? got.title : '';
        }
      } catch (e) { if (ab.signal.aborted && seq !== icySeq) return; reason = 'cors'; }
      clearTimeout(t); ab.abort();
      if (seq !== icySeq || cur !== s) return;
      if (title !== null) { onTitle(title, title ? 'ok' : 'empty'); icyTimer = setTimeout(once, 25000); }
      else onTitle('', reason === 'cors' ? 'cors' : 'noicy'); // не повторюємо: потік не дає метаданих браузеру
    }
    once();
  }

  window.RadioPlayer = {
    play: play, stop: function () { stop(false); },
    pause: function () { audio.pause(); },
    resume: function () { if (cur) { var p = audio.play(); if (p && p.catch) p.catch(function () {}); } },
    setVolume: function (v) { audio.volume = Math.max(0, Math.min(1, v)); },
    setProxy: function (p) { proxy = R.proxyValid(p) ? (p || '').trim() : ''; },
    current: function () { return cur; }, isPlaying: function () { return !!cur && !audio.paused; },
    onState: function (f) { onState = f; }, onTitle: function (f) { onTitle = f; }, pageHttps: pageHttps
  };
})();
