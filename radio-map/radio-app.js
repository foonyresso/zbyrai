// Що тут: запуск «Радіокарти»: завантаження станцій, карта, клік по точці й групі, плеєр (рядок знизу), стани й помилки.
(function () {
  var R = RadioCore, $ = function (id) { return document.getElementById(id); };
  RadioPlayer.setProxy(RM.settings.proxy); RadioPlayer.setVolume(RM.settings.vol);
  var bar = $('loadBar'), tilesBusy = false, dataBusy = false;
  function bars() { bar.hidden = !(tilesBusy || dataBusy); }
  RadioMap.onLoading(function (on) { tilesBusy = on; bars(); });
  RadioMap.init($('map'), RM.state.view, RM.state.layer);
  RM.fillMap(); RM.fillFilters(); RM.fillFav(); RM.fillData('');
  RadioMap.setFavs(RM.favSet);
  RadioMap.map().on('moveend', RM.saveState);

  var status = $('status'), cur = null, title = { text: '', st: 'none' };
  function setStatus(html, retry, spin) {
    status.hidden = !html; status.textContent = html || ''; dataBusy = !!spin; bars();
    if (html && spin) { var sp = document.createElement('span'); sp.className = 'rm-spin'; status.prepend(sp); }
    if (retry) { var b = document.createElement('button'); b.textContent = 'Повторити'; b.title = 'Спробувати завантажити станції ще раз'; b.onclick = function () { RM.reload(false); }; status.append(' ', b); }
  }
  // завантаження бази станцій (кеш на добу)
  RM.reload = async function (force) {
    setStatus('Завантажую станції…', false, true);
    try {
      var r = await RadioApi.load(force, function (n) { setStatus('Завантажую станції… ' + (n / 1048576).toFixed(1).replace('.', ',') + ' МБ', false, true); });
      RM.all = R.prepareAll(r.list); RM.geo = RM.all.stats; RM.geo.total = r.list.length; $('approxN').textContent = RM.geo.approx ? '(' + RM.geo.approx + ')' : ''; RM.fillFilters(); RM.apply(); RM.afterFavChange(); RadioMap.fadeIn();
      RM.fillData('Станцій з координатами: ' + r.list.length.toLocaleString('uk') + ', показується ' + RM.all.length.toLocaleString('uk') + '. Координати звірено з країною: виправлено ' + (RM.geo.swapped + RM.geo.flipped) + ' (поміняно місцями ' + RM.geo.swapped + ', знак ' + RM.geo.flipped + '), сумнівних ' + RM.geo.approx + ' (приховані, доки не ввімкнеш у «Фільтрах»), відкинуто ' + RM.geo.rejected + '. Оновлено ' + R.fmtAge(Date.now() - r.t) + (r.fromCache ? ' (з кешу браузера)' : '') + '.' + (r.stale ? ' Свіжі дані не вдалося отримати: ' + r.error : ''));
      setStatus(r.stale ? 'Не вдалося оновити базу, показано збережену.' : '');
      if (r.stale) setTimeout(function () { setStatus(''); }, 5000);
    } catch (e) { setStatus('Не вдалося завантажити станції: ' + e.message + '.', true); }
  };

  // вибір станції
  RM.onStation = function (s, fly) {
    cur = s; if (fly) RadioMap.flyTo(s, 9);
    $('group').hidden = true; RadioMap.setPlaying(s.id);
    RadioPlayer.play(s); showPlayer();
  };
  RadioMap.on('pick', function (c) {
    if (c.n === 1) return RM.onStation(c.st, false);
    if (!RadioMap.fitCluster(c) || RadioMap.map().getZoom() >= RadioMap.map().getMaxZoom() - 1) showGroup(c);
  });
  var hoverQ = null, hoverRaf = 0; // підказку під курсором оновлюємо не частіше за кадр
  RadioMap.on('hover', function (c, pt) { hoverQ = [c, pt]; if (!hoverRaf) hoverRaf = requestAnimationFrame(function () { hoverRaf = 0; showHover(hoverQ[0], hoverQ[1]); }); });
  function showHover(c, pt) {
    var h = $('hov'); if (!c || !pt) { h.hidden = true; return; }
    h.textContent = c.n === 1 ? c.st.n + (c.st.c ? ' · ' + c.st.c : '') : c.n + ' станцій: ' + c.st.n + ' та ін.';
    h.style.left = Math.min(pt.x + 14, innerWidth - 220) + 'px'; h.style.top = (pt.y + 14) + 'px'; h.hidden = false;
  }
  function showGroup(c) {
    var box = $('groupList'); box.textContent = ''; $('groupT').textContent = 'Тут станцій: ' + c.n + (c.n > c.items.length ? ' (перші ' + c.items.length + ')' : '');
    c.items.forEach(function (s) { box.appendChild(RM.stationButton(s)); }); $('group').hidden = false;
  }
  $('groupX').onclick = function () { $('group').hidden = true; };

  // плеєр
  function showPlayer() {
    var s = cur; if (!s) return; $('player').hidden = false;
    $('pName').textContent = s.n; $('pName').title = 'Координати: ' + s.lat.toFixed(3) + ', ' + s.lng.toFixed(3) + (s.g ? (s.g === 1 ? ' (у базі широта й довгота були переплутані)' : s.g === 2 ? ' (у базі був хибний знак)' : ' (у базі хибні: ' + s.olat + ', ' + s.olng + '; станцію поставлено біля центру країни)') : '');
    $('pMeta').textContent = [s.c, s.t.split(',').slice(0, 3).join(', '), s.b ? s.b + ' кбіт/с' : '', s.k].filter(Boolean).join(' · ');
    var site = $('pSite'); if (/^https?:\/\//i.test(s.h)) { site.href = s.h; site.hidden = false; } else site.hidden = true;
    favBtn(); showTitle();
  }
  function favBtn() { var b = $('pFav'), on = RM.isFav(cur); b.textContent = on ? '★' : '☆'; b.title = on ? 'Прибрати з обраного' : 'Додати в обране'; b.classList.toggle('on', on); }
  function showTitle() {
    var t = $('pTrack'), st = title.st;
    if (!cur || RadioPlayer.current() !== cur) { t.hidden = true; return; }
    t.hidden = false;
    t.textContent = st === 'ok' ? '♪ ' + title.text : st === 'empty' ? 'Назва треку зараз не передається' : (st === 'cors' || st === 'noicy') ? 'Назва треку недоступна: потік не дозволяє браузеру її читати' : '';
    t.hidden = !t.textContent || !$('pErr').hidden;
  }
  RadioPlayer.onTitle(function (text, st) { title = { text: text, st: st }; showTitle(); });
  RadioPlayer.onState(function (e) {
    var err = $('pErr'), btn = $('pPlay');
    if (e.state === 'error') {
      err.hidden = false; err.textContent = e.msg; $('pTrack').hidden = true; btn.textContent = '▶ Грати'; btn.title = 'Спробувати ще раз';
      if (e.why === 'dead' && e.station) { RM.bad[e.station.id] = Date.now(); RM.saveBad(); }
    } else {
      err.hidden = e.state !== 'loading' || !e.msg; err.textContent = e.state === 'loading' ? e.msg : '';
      btn.textContent = e.state === 'stopped' ? '▶ Грати' : '■ Стоп'; btn.title = e.state === 'stopped' ? 'Увімкнути станцію знову' : 'Зупинити станцію';
      if (e.state === 'playing' && e.station && RM.bad[e.station.id]) { delete RM.bad[e.station.id]; RM.saveBad(); }
    }
    if (e.state === 'stopped' || e.state === 'error') RadioMap.setPlaying(e.state === 'stopped' ? '' : (cur && cur.id));
    $('player').classList.toggle('playing', e.state === 'playing');
  });
  $('pPlay').onclick = function () { if (!cur) return; if ($('pPlay').textContent.indexOf('Стоп') >= 0) RadioPlayer.stop(); else RM.onStation(cur, false); };
  $('pFav').onclick = function () { if (!cur) return; if (!RM.toggleFav(cur)) RM.toast('Браузер не дав зберегти обране'); favBtn(); RM.afterFavChange(); };
  $('pVol').value = RM.settings.vol;
  $('pVol').oninput = function (e) { RM.settings.vol = Number(e.target.value); RadioPlayer.setVolume(RM.settings.vol); RM.saveSettings(); };

  RM.reload(false);
})();
