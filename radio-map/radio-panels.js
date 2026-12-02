// Що тут: меню «Радіокарти»: пошук і фільтри, список станцій, обране (копія, файл, імпорт), карта, дані й проксі. Подія вибору станції: RM.onStation(s).
(function () {
  var R = RadioCore, $ = function (id) { return document.getElementById(id); }, f = RM.state.f;
  RM.all = []; RM.filtered = []; RM.onStation = function () {};

  function mkBtn(s, extra) {
    var b = document.createElement('button'), n = document.createElement('b'), m = document.createElement('small');
    n.textContent = (RM.isFav(s) ? '★ ' : '') + s.n; m.textContent = [s.c, s.t.split(',').slice(0, 2).join(', '), s.b ? s.b + ' кбіт/с' : '', s.https ? '' : 'http', RM.bad[s.id] ? 'не грало' : '', extra].filter(Boolean).join(' · ');
    b.title = 'Увімкнути станцію «' + s.n + '» і показати її на карті'; b.append(n, m); b.onclick = function () { RM.onStation(s, true); };
    return b;
  }
  RM.stationButton = mkBtn;

  // фільтри → список на карті
  RM.apply = function () {
    var ff = Object.assign({}, f, { favSet: RM.favSet, bad: RM.bad, noHls: !document.createElement('audio').canPlayType('application/vnd.apple.mpegurl') });
    RM.filtered = R.filter(RM.all, ff).sort(R.byVotes);
    RadioMap.setStations(RM.filtered);
    $('sCount').textContent = RM.all.length ? RM.filtered.length.toLocaleString('uk') + ' з ' + RM.all.length.toLocaleString('uk') : '';
    RM.fillList(); RM.saveState();
  };
  RM.fillList = function () {
    var box = $('stList'); box.textContent = ''; var top = RM.filtered.slice(0, 80);
    $('listInfo').textContent = RM.all.length ? 'Знайдено ' + RM.filtered.length.toLocaleString('uk') + (RM.filtered.length > top.length ? ', показано найпопулярніші ' + top.length : '') + '.' : 'Станції ще не завантажено.';
    top.forEach(function (s) { box.appendChild(mkBtn(s)); });
  };
  // списки в селектах (країна, жанр, мова) з кількістю; при зміні бази перебудовуємо
  function fill(sel, rows, cur, any) {
    sel.textContent = ''; var o = document.createElement('option'); o.value = ''; o.textContent = any; sel.appendChild(o);
    rows.forEach(function (r) { var op = document.createElement('option'); op.value = r.key; op.textContent = r.label + ' (' + r.n + ')'; sel.appendChild(op); });
    sel.value = cur || '';
    if (sel.value !== (cur || '')) sel.value = '';
  }
  RM.fillFilters = function () {
    fill($('fCountry'), R.countBy(RM.all, 'cc', false, 'c').filter(function (r) { return r.key; }), f.cc, 'Усі країни');
    fill($('fTag'), R.countBy(RM.all, 't', true).slice(0, 120), f.tag, 'Усі жанри');
    fill($('fLang'), R.countBy(RM.all, 'l', true).slice(0, 80), f.lang, 'Усі мови');
    $('fBr').value = String(f.minBr || 0); $('fHttps').checked = !!f.httpsOnly; $('fFav').checked = !!f.favOnly; $('fBad').checked = !!f.hideBad; $('fApprox').checked = !!f.approx; $('sq').value = f.q || '';
  };
  var timer = 0;
  $('sq').oninput = function () { clearTimeout(timer); timer = setTimeout(function () { f.q = $('sq').value; RM.apply(); }, 200); };
  $('sq').onkeydown = function (e) { if (e.key === 'Enter' && RM.filtered.length) { var s = RM.filtered[0]; RadioMap.flyTo(s, 6); } };
  [['fCountry', 'cc'], ['fTag', 'tag'], ['fLang', 'lang']].forEach(function (p) { $(p[0]).onchange = function (e) { f[p[1]] = e.target.value; RM.apply(); }; });
  $('fBr').onchange = function (e) { f.minBr = Number(e.target.value) || 0; RM.apply(); };
  $('fHttps').onchange = function (e) { f.httpsOnly = e.target.checked; RM.apply(); };
  $('fFav').onchange = function (e) { f.favOnly = e.target.checked; RM.apply(); };
  $('fBad').onchange = function (e) { f.hideBad = e.target.checked; RM.apply(); };
  $('fApprox').onchange = function (e) { f.approx = e.target.checked; RM.apply(); };
  $('btnReset').onclick = function () { Object.assign(f, { q: '', cc: '', tag: '', lang: '', minBr: 0, httpsOnly: RadioPlayer.pageHttps, favOnly: false, hideBad: true, approx: false }); RM.fillFilters(); RM.apply(); };
  $('btnRandom').onclick = function () {
    if (!RM.filtered.length) return RM.toast('Немає станцій для вибору');
    var s = RM.filtered[Math.floor(Math.random() * RM.filtered.length)]; RM.onStation(s, true);
  };

  // обране
  RM.fillFav = function () {
    var box = $('favList'); box.textContent = ''; RM.favs.forEach(function (s) { box.appendChild(mkBtn(s)); });
    $('favInfo').textContent = RM.favs.length ? 'Станцій в обраному: ' + RM.favs.length + '. Зберігаються в цьому браузері; щоб не втратити, збережи файл.' : 'Порожньо. Натисни зірочку «☆» у плеєрі, щоб додати станцію.';
  };
  RM.afterFavChange = function () { RM.fillFav(); RadioMap.setFavs(RM.favSet); if (f.favOnly) RM.apply(); else RM.fillList(); };
  $('btnFavCopy').onclick = async function () { try { await navigator.clipboard.writeText(R.favFile(RM.favs)); RM.toast('Обране скопійовано'); } catch (e) { RM.toast('Браузер не дозволив копіювання'); } };
  $('btnFavSave').onclick = function () {
    var a = document.createElement('a'), u = URL.createObjectURL(new Blob([R.favFile(RM.favs)], { type: 'application/json' }));
    a.href = u; a.download = 'radio-favorites.json'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 2000);
  };
  $('btnFavImport').onclick = function () { $('favFile').click(); };
  $('favFile').onchange = async function (e) {
    var file = e.target.files[0]; e.target.value = ''; if (!file) return;
    try {
      var add = R.parseFav(await file.text()), before = RM.favs.length; RM.favs = R.mergeFav(RM.favs, add); RM.saveFavs(); RM.afterFavChange();
      RM.toast('Додано станцій: ' + (RM.favs.length - before) + ' (у файлі було ' + add.length + ')');
    } catch (err) { RM.toast(err.message); }
  };
  $('btnFavClear').onclick = function () { if (RM.favs.length && confirm('Очистити обране (' + RM.favs.length + ')? Повернути не вийде, якщо немає збереженого файлу.')) { RM.favs = []; RM.saveFavs(); RM.afterFavChange(); } };

  // карта: джерело й тип з тих самих функцій, що в «Карті світу»
  var X = ExportCore, SRC = X.SOURCES;
  function fillMap() {
    var cur = SRC[RadioMap.base()], ps = $('provSel'), ks = $('kindSel'); ps.textContent = ''; ks.textContent = '';
    X.providersList().forEach(function (p) { if (!RadioMap.baseKeys.some(function (k) { return SRC[k].provider === p; })) return; var o = document.createElement('option'); o.value = p; o.textContent = X.PROVIDERS[p].name; ps.appendChild(o); });
    ps.value = cur.provider;
    X.kindsOf(cur.provider).forEach(function (kd) { var k = X.layerFor(cur.provider, kd); if (!RadioMap.baseKeys.includes(k)) return; var o = document.createElement('option'); o.value = k; o.textContent = X.KINDS[kd]; ks.appendChild(o); });
    ks.value = RadioMap.base();
    $('srcInfo').textContent = 'Підпис: ' + cur.credit + '. Ліцензія: ' + (cur.license || 'див. сайт джерела') + '.';
  }
  RM.fillMap = fillMap;
  $('provSel').onchange = function (e) { var p = e.target.value, cur = SRC[RadioMap.base()]; RadioMap.setBase(X.layerFor(p, X.nearestKind(p, cur.kind))); fillMap(); RM.saveState(); };
  $('kindSel').onchange = function (e) { RadioMap.setBase(e.target.value); fillMap(); RM.saveState(); };

  // дані й проксі
  RM.fillData = function (info) {
    $('dataInfo').textContent = info || '';
    var p = RM.settings.proxy, ok = R.proxyValid(p);
    $('proxyInfo').textContent = !p ? 'Проксі не задано: http-потоки на https-сторінці не грають, назва треку читається не скрізь.' : ok ? 'Проксі задано: ним підуть http-потоки й читання назв треків.' : 'Адреса неправильна: потрібен https:// і {url}. Проксі не використовується.';
  };
  $('proxy').value = RM.settings.proxy;
  $('proxy').onchange = function (e) { RM.settings.proxy = e.target.value.trim(); RM.saveSettings(); RadioPlayer.setProxy(RM.settings.proxy); RM.fillData($('dataInfo').textContent); };
  $('btnReload').onclick = function () { RM.reload(true); };
})();
