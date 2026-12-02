// Що тут: збереження «Радіокарти» в браузері (localStorage): вигляд і фільтри (rm_state), налаштування (rm_settings), обране (rm_fav), станції, що не заграли (rm_bad).
(function () {
  var K = { state: 'rm_state', set: 'rm_settings', fav: 'rm_fav', bad: 'rm_bad' }, BAD_TTL = 3 * 24 * 3600 * 1000;
  function read(k, def) { try { var v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? def : v; } catch (e) { return def; } }
  function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  var RM = window.RM = {};
  RM.state = Object.assign({ view: [35, 15, 2], layer: 'topo', f: {} }, read(K.state, {}));
  if (RM.state.v !== 3) { RM.state.layer = 'topo'; RM.state.v = 3; } // типова карта: Esri, топо; раніше збережений вибір скидається один раз
  RM.state.f = Object.assign({ q: '', cc: '', tag: '', lang: '', minBr: 0, httpsOnly: RadioPlayer.pageHttps, favOnly: false, hideBad: true, approx: false }, RM.state.f);
  RM.settings = Object.assign({ proxy: '', vol: 0.8 }, read(K.set, {}));
  RM.favs = (read(K.fav, []) || []).filter(function (s) { return s && s.id && s.u; });
  RM.favSet = {}; RM.favs.forEach(function (s) { RM.favSet[s.id] = 1; });
  RM.bad = read(K.bad, {}); Object.keys(RM.bad).forEach(function (id) { if (Date.now() - RM.bad[id] > BAD_TTL) delete RM.bad[id]; });
  RM.saveState = function () { RM.state.view = RadioMap.view(); RM.state.layer = RadioMap.base(); write(K.state, RM.state); };
  RM.saveSettings = function () { write(K.set, RM.settings); };
  RM.saveFavs = function () { RM.favSet = {}; RM.favs.forEach(function (s) { RM.favSet[s.id] = 1; }); return write(K.fav, RM.favs); };
  RM.saveBad = function () { write(K.bad, RM.bad); };
  RM.isFav = function (s) { return !!(s && RM.favSet[s.id]); };
  RM.toggleFav = function (s) {
    if (RM.isFav(s)) RM.favs = RM.favs.filter(function (x) { return x.id !== s.id; }); else RM.favs.push(RadioCore.slim(s));
    return RM.saveFavs();
  };
  RM.toast = function (t) { var el = document.getElementById('toast'); el.textContent = t; el.classList.add('show'); clearTimeout(RM.toast.t); RM.toast.t = setTimeout(function () { el.classList.remove('show'); }, 2600); };
})();
