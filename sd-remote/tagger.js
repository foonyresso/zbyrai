'use strict';
// Вкладка «Тегер»: розбір картинки на теги Danbooru моделлю WD/ML-Danbooru на ПК (розширення Tagger у Forge через воркер).
// Дані про те, яка модель завантажена, приходять з воркера (SDTagger.onPing). Тести фільтрів: test/tagger-core.test.js
(function () {
  var $ = function (id) { return document.getElementById(id); };
  function el(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }

  // Моделі на вибір: опис і рекомендований поріг упевненості (орієнтовні: за демо автора моделей SmilingWolf — 0.35 для WD; ML-Danbooru видає впевненість інакше, тож поріг високий)
  var MODELS = [
    { key: 'eva02', name: 'WD EVA02 Large v3', size: '~1.2 ГБ', rec: 0.4, range: [0.35, 0.5], tag: 'найточніша',
      desc: 'Найпотужніша й найновіша. Найкраще впізнає дрібні деталі, одяг, аксесуари. Повільніша, першого разу довго вантажиться, займає ~1.2 ГБ відеопам’яті.',
      advice: 'Рекомендовано 0.40 (0.35–0.50). Модель упевнена в тегах, тому поріг можна трохи підняти: менше сміття. Нижче 0.35 зʼявляються випадкові теги.' },
    { key: 'swinv2', name: 'WD SwinV2 v3', size: '~450 МБ', rec: 0.35, range: [0.3, 0.45], tag: 'баланс, рекомендовано',
      desc: 'Майже така ж точна, як велика, але в рази легша й швидша. Найкращий вибір на кожен день.',
      advice: 'Рекомендовано 0.35 (0.30–0.45): стандартне значення демо автора моделі. Більше тегів: опусти до 0.30, чистіше: підніми до 0.45.' },
    { key: 'moat', name: 'WD14 MOAT v2', size: '~330 МБ', rec: 0.35, range: [0.3, 0.45], tag: 'легка, старіша',
      desc: 'Старіша модель (дані 2022 року), але найкраща серед версій v1/v2. Легка, не знає новіших тегів.',
      advice: 'Рекомендовано 0.35 (0.30–0.45), як і для всіх WD. Якщо видає забагато зайвого, піднімай до 0.45.' },
    { key: 'tresnet', name: 'ML-Danbooru TResNet-D', size: '~100–150 МБ', rec: 0.7, range: [0.6, 0.8], tag: 'найслабша, найлегша',
      desc: 'Найстаріша й найлегша: навчена на даних 2021–22 років. Багато шуму, для швидкої перевірки або слабкого ПК.',
      advice: 'Рекомендовано 0.70 (0.60–0.80): ця модель дає завищену впевненість, тому поріг потрібен високий. Нижче 0.60 буде купа сміття.' }
  ];
  var DEF = { model: 'swinv2', threshold: 0.35, banned: true, sort: 'conf', weights: false, escape: false };
  function modelBy(k) { return MODELS.filter(function (m) { return m.key === k; })[0] || MODELS[1]; }

  // Результат → текст за налаштуваннями (чиста функція; тестується в Node)
  function build(raw, o) {
    var B = (typeof window !== 'undefined' && window.SDBanned) || (typeof require !== 'undefined' ? require('./banned-tags.js') : null);
    var tags = (raw || []).filter(function (x) { return x && x[1] >= o.threshold; });
    if (o.banned && B) tags = B.filter(tags);
    if (o.sort === 'alpha') tags = tags.slice().sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; });
    else tags = tags.slice().sort(function (a, b) { return b[1] - a[1]; });
    return tags.map(function (x) {
      var t = String(x[0]); if (o.escape) t = t.replace(/([()])/g, '\\$1');
      return o.weights ? '(' + t + ':' + (Math.round(x[1] * 100) / 100) + ')' : t;
    }).join(', ');
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports = { MODELS: MODELS, build: build }; return; }

  var host, S, raw = null, lastPing = null, srcId = '', busy = false;
  function save() { try { localStorage.setItem('sd_tag', JSON.stringify(S)); } catch (e) { /* не критично */ } }
  function tick(id, fn, done, fail) {   // опитування статусу задачі
    var t = setInterval(function () {
      host.api('status?id=' + id).then(function (r) {
        if (r.status === 'done') { clearInterval(t); done(r.info || {}); }
        else if (r.status === 'error') { clearInterval(t); fail(r.error || 'Помилка'); }
        else fn(r);
      }, function (e) { clearInterval(t); fail(e.message); });
    }, 1500);
  }
  function submit(body) { return host.api('submit', { method: 'POST', body: JSON.stringify(body) }); }
  function msg(t, bad) { var m = $('tgMsg'); m.textContent = t || ''; m.classList.toggle('bad', !!bad); }
  function setBusy(b) { busy = b; ['tgGo', 'tgLoad', 'tgUnload'].forEach(function (i) { $(i).disabled = b; }); }

  function renderStatus() {
    var box = $('tgStatus'), p = lastPing, st = p && p.stats, tg = st && st.tagger; box.className = 'tg-status';
    var ib = $('tgInfoBtn'); ib.className = 'tg-i';
    var set = function (cls, t) { box.classList.add(cls); ib.classList.add(cls); box.textContent = t; ib.title = t; renderModelBtn(); };
    if (!p || !p.online) return set('bad', 'ПК вимкнено або воркер не запущений: тегер зараз недоступний.');
    if (!st) return set('warn', 'Воркер ще не передав стан (онови start-worker.bat і перезапусти воркер).');
    var age = Math.max(0, Math.round((Date.now() - st.ts) / 1000));
    if (tg && tg.ok === false) return set('bad', tg.err || 'Тегер на ПК недоступний.');
    if (tg && tg.dl) return set(tg.dl.err ? 'bad' : 'warn', tg.dl.err ? 'Не вдалося завантажити модель: ' + tg.dl.err : 'Воркер качає файли моделі «' + modelBy(tg.dl.key).name + '»: ' + tg.dl.pct + '% (це робиться один раз)');
    var m = tg && tg.loaded ? modelBy(tg.model) : null;
    set(m ? 'ok' : 'warn', (m ? 'Модель у відеокарті: ' + m.name + ' — завантажена' : 'Жодна модель тегера зараз не в пам\u2019яті (завантажиться при першому запуску: до хвилини, а перший раз ще й докачаються файли)') + ' · дані воркера ' + age + ' с тому');
    MODELS.forEach(function (x) { var c = $('tgM_' + x.key); if (!c) return; var av = !tg || !tg.models || tg.models[x.key] !== false; c.classList.toggle('na', !av); c.querySelector('.tg-na').hidden = av; c.querySelector('.tg-loaded').hidden = !(tg && tg.loaded && tg.model === x.key); });
  }

  function renderModelBtn() {   // кнопка вибору моделі: назва, розмір, чи завантажена
    var b = $('tgModelBtn'), m = modelBy(S.model), tg = lastPing && lastPing.stats && lastPing.stats.tagger; b.textContent = '';
    b.appendChild(el('b', null, m.name)); b.appendChild(el('span', 'chip', m.size)); b.appendChild(el('span', 'chip tg-tagc', m.tag));
    if (tg && tg.loaded && tg.model === m.key) b.appendChild(el('span', 'chip tg-loaded', '● завантажена'));
  }
  function renderModels() {
    var box = $('tgModels'); box.textContent = '';
    MODELS.forEach(function (m) {
      var c = el('label', 'tg-model'); c.id = 'tgM_' + m.key; var r = el('input'); r.type = 'radio'; r.name = 'tgModel'; r.value = m.key; r.checked = S.model === m.key;
      r.addEventListener('change', function () { S.model = m.key; S.threshold = m.rec; save(); sync(); $('tgModelDlg').close(); });
      var h = el('div', 'tg-mh'); h.appendChild(el('b', null, m.name)); h.appendChild(el('span', 'chip', m.size)); h.appendChild(el('span', 'chip tg-tagc', m.tag));
      var na = el('span', 'chip tg-na', 'файлів на ПК ще нема: докачаються при першому запуску'); na.hidden = true; h.appendChild(na); var ld = el('span', 'chip tg-loaded', '● завантажена'); ld.hidden = true; h.appendChild(ld);
      c.appendChild(r); var b = el('div', 'tg-mb'); b.appendChild(h); b.appendChild(el('p', 'hint', m.desc)); c.appendChild(b); box.appendChild(c);
    });
  }

  function sync() {   // елементи керування ← S; опис вибраної моделі
    var m = modelBy(S.model); $('tgThr').value = S.threshold; $('tgThrV').textContent = S.threshold.toFixed(2);
    $('tgAdvice').textContent = m.advice + (Math.abs(S.threshold - m.rec) > 0.001 ? '' : ' (зараз виставлено рекомендоване)');
    $('tgBanned').checked = S.banned; $('tgSort').value = S.sort; $('tgWeights').checked = S.weights; $('tgEscape').checked = S.escape;
    document.querySelectorAll('input[name=tgModel]').forEach(function (r) { r.checked = r.value === S.model; }); renderModelBtn();
    if (raw) render(false);
  }
  function render(fresh) {
    if (!raw) return; var t = build(raw.tags, S); $('tgOut').value = t; try { localStorage.setItem('sd_tagtext', t); } catch (e) { /* не критично */ }
    var n = t ? t.split(', ').length : 0, rt = raw.rating && raw.rating[0] ? ' · рейтинг: ' + raw.rating[0][0] + ' ' + Math.round(raw.rating[0][1] * 100) + '%' : '';
    if (fresh || n) msg('Тегів: ' + n + ' (поріг ' + S.threshold.toFixed(2) + (S.banned ? ', заборонені прибрано' : '') + ')' + rt);
  }

  function encode(file) {   // файл → WebP/JPEG до 1280 px (моделі тегера все одно стискають до ~448 px)
    return (window.createImageBitmap ? createImageBitmap(file, { imageOrientation: 'from-image' }) : Promise.reject(new Error('no'))).then(function (bmp) {
      var k = Math.min(1, 1280 / Math.max(bmp.width, bmp.height)), w = Math.round(bmp.width * k), h = Math.round(bmp.height * k), c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(bmp, 0, 0, w, h);
      return new Promise(function (res) { c.toBlob(function (b) { res(b && b.size ? { blob: b, w: w, h: h } : null); }, 'image/webp', 0.9); }).then(function (r) { return r || new Promise(function (res) { c.toBlob(function (b) { res({ blob: b, w: w, h: h }); }, 'image/jpeg', 0.9); }); });
    });
  }
  function toB64(blob) { return new Promise(function (res, rej) { var fr = new FileReader(); fr.onload = function () { res(String(fr.result).split(',')[1]); }; fr.onerror = rej; fr.readAsDataURL(blob); }); }
  function pickFile(file) {
    if (!file) return; msg('Підготовка зображення…');
    encode(file).then(function (r) { return toB64(r.blob).then(function (b64) { return host.api('upload', { method: 'POST', body: JSON.stringify({ image: b64, w: r.w, h: r.h, name: file.name || '' }) }).then(function (res) { return { id: res.id, url: URL.createObjectURL(r.blob) }; }); }); })
      .then(function (o) { choose(o.id, o.url); msg('Картинку завантажено. Тисни «Розібрати на теги».'); }, function (e) { msg('Не вдалося підготувати картинку: ' + (e && e.message || 'формат не підтримується'), true); });
  }
  function choose(id, url) { srcId = id; var p = $('tgPrev'); p.textContent = ''; var i = el('img'); i.src = url; i.alt = ''; p.appendChild(i); document.querySelectorAll('#tgRecent img').forEach(function (x) { x.classList.toggle('on', x.dataset.id === id); }); }
  function recent() {
    var box = $('tgRecent'); box.textContent = ''; var list = host.jobs().filter(function (j) { return j.status === 'done' && !/^tag/.test(j.kind || ''); }).slice(-12).reverse();
    list.forEach(function (j) { var i = el('img'); i.src = host.imgUrl(j); i.alt = ''; i.loading = 'lazy'; i.dataset.id = j.id; i.title = (j.prompt || '').slice(0, 80); i.addEventListener('click', function () { choose(j.id, i.src); }); box.appendChild(i); });
    $('tgRecentLbl').hidden = !list.length;
  }

  function run() {
    if (busy) return; if (!srcId) return msg('Спершу обери картинку: завантаж свою або натисни на одну з нещодавніх.', true);
    setBusy(true); msg('Надсилаю на ПК…');
    submit({ kind: 'tag', model: S.model, threshold: Math.min(S.threshold, 0.2), srcId: srcId }).then(function (r) {   // на ПК просимо з низьким порогом, а відсікання робить сайт, щоб повзунок працював без нового запуску
      tick(r.id, function (st) { msg(st.status === 'running' ? 'Розбираю картинку…' : 'У черзі: позиція ' + (st.position || 1)); },
        function (info) { setBusy(false); raw = { tags: info.tags || [], rating: info.rating || [] }; try { localStorage.setItem('sd_tagraw', JSON.stringify(raw)); } catch (e) { /* не критично */ } render(true); },
        function (err) { setBusy(false); msg(err, true); });
    }, function (e) { setBusy(false); msg(e.message, true); });
  }
  function ctl(action) {
    if (busy) return; setBusy(true); msg(action === 'load' ? 'Завантажую модель у відеокарту…' : 'Вивантажую модель…');
    submit({ kind: 'tagctl', action: action, model: S.model }).then(function (r) {
      tick(r.id, function (st) { msg(st.status === 'running' ? (action === 'load' ? 'Завантаження моделі (до хвилини)…' : 'Вивантаження…') : 'У черзі: позиція ' + (st.position || 1)); },
        function () { setBusy(false); msg(action === 'load' ? 'Модель завантажена.' : 'Модель вивантажено, відеопам’ять звільнено.'); host.refreshPing(); },
        function (err) { setBusy(false); msg(err, true); });
    }, function (e) { setBusy(false); msg(e.message, true); });
  }

  window.SDTagger = {
    onPing: function (p) { lastPing = p; if (host && $('tgStatus')) renderStatus(); },
    show: function () { if (!host) return; recent(); renderStatus(); },
    init: function (h) {
      host = h; S = Object.assign({}, DEF); try { Object.assign(S, JSON.parse(localStorage.getItem('sd_tag') || '{}')); } catch (e) { /* не критично */ }
      if (!MODELS.some(function (m) { return m.key === S.model; })) S.model = DEF.model;
      renderModels(); $('tgBanCount').textContent = window.SDBanned.LIST.length; $('tgBanList').textContent = window.SDBanned.LIST.join(', ');
      $('tgThr').addEventListener('input', function () { S.threshold = +this.value; save(); sync(); });
      $('tgThrRec').addEventListener('click', function () { S.threshold = modelBy(S.model).rec; save(); sync(); });
      $('tgBanned').addEventListener('change', function () { S.banned = this.checked; save(); sync(); });
      $('tgSort').addEventListener('change', function () { S.sort = this.value; save(); sync(); });
      $('tgWeights').addEventListener('change', function () { S.weights = this.checked; save(); sync(); });
      $('tgEscape').addEventListener('change', function () { S.escape = this.checked; save(); sync(); });
      $('tgPick').addEventListener('click', function () { $('tgFile').click(); }); $('tgFile').addEventListener('change', function () { pickFile(this.files[0]); this.value = ''; });
      var ib = $('tgInfoBtn'), pop = $('tgInfoPop'), pinned = false, showPop = function (v) { pop.hidden = !v; ib.setAttribute('aria-expanded', v ? 'true' : 'false'); };   // значок ⓘ: стан і довідка при наведенні або натисканні
      ib.addEventListener('click', function (e) { e.stopPropagation(); pinned = pop.hidden || !pinned; showPop(pinned); });
      ib.parentNode.addEventListener('mouseenter', function () { showPop(true); }); ib.parentNode.addEventListener('mouseleave', function () { if (!pinned) showPop(false); });
      ib.addEventListener('focus', function () { showPop(true); }); ib.addEventListener('blur', function () { if (!pinned) showPop(false); });
      document.addEventListener('click', function (e) { if (pinned && !pop.contains(e.target)) { pinned = false; showPop(false); } });
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !pop.hidden) { pinned = false; showPop(false); } });
      $('tgModelBtn').addEventListener('click', function () { $('tgModelDlg').showModal(); });
      var sec = $('vTagger'), dz = sec, hasFiles = function (e) { return e.dataTransfer && [].indexOf.call(e.dataTransfer.types || [], 'Files') >= 0; };   // перетягування файлу на вкладку
      ['dragenter', 'dragover'].forEach(function (ev) { sec.addEventListener(ev, function (e) { if (hasFiles(e)) { e.preventDefault(); dz.classList.add('tg-over'); } }); });
      sec.addEventListener('dragleave', function (e) { if (!e.relatedTarget || !sec.contains(e.relatedTarget)) dz.classList.remove('tg-over'); });
      sec.addEventListener('drop', function (e) { dz.classList.remove('tg-over'); var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f && /^image\//.test(f.type)) { e.preventDefault(); pickFile(f); } });
      document.addEventListener('paste', function (e) {   // Ctrl+V зі скриншота, коли відкрита вкладка тегера
        var ae = document.activeElement || {}; if (sec.hidden || ae.tagName === 'TEXTAREA' || (ae.tagName === 'INPUT' && /^(text|search|number)$/.test(ae.type))) return;
        var f = e.clipboardData && e.clipboardData.files && e.clipboardData.files[0]; if (f && /^image\//.test(f.type)) { e.preventDefault(); pickFile(f); }
      });
      $('tgGo').addEventListener('click', run); $('tgLoad').addEventListener('click', function () { ctl('load'); }); $('tgUnload').addEventListener('click', function () { ctl('unload'); });
      $('tgCopy').addEventListener('click', function () { var t = $('tgOut').value; if (!t) return host.toast('Нічого копіювати'); (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { host.toast('Теги скопійовано'); }, function () { host.toast('Не вдалося скопіювати'); }); });
      $('tgToPrompt').addEventListener('click', function () { var t = $('tgOut').value.trim(); if (!t) return host.toast('Спершу розбери картинку'); host.insert(t); });
      $('tgOut').addEventListener('input', function () { try { localStorage.setItem('sd_tagtext', this.value); } catch (e) { /* не критично */ } });
      try { raw = JSON.parse(localStorage.getItem('sd_tagraw') || 'null'); $('tgOut').value = localStorage.getItem('sd_tagtext') || ''; } catch (e) { /* не критично */ }
      sync(); recent(); if ($('tgOut').value && raw) msg('Показано останній результат (збережений у браузері).');
    }
  };
})();
