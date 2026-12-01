'use strict';
// Вкладка «Тегер»: розбір картинки на теги Danbooru моделлю WD/ML-Danbooru на ПК (розширення Tagger у Forge через воркер).
// Дані про те, яка модель завантажена, приходять з воркера (SDTagger.onPing). Тести фільтрів: test/tagger-core.test.js
(function () {
  var $ = function (id) { return document.getElementById(id); };
  function el(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }

  // Моделі на вибір: опис і рекомендований поріг упевненості (орієнтовні: за демо автора моделей SmilingWolf — 0.35 для WD; ML-Danbooru видає впевненість інакше, тож поріг високий)
  var MODELS = [
    { key: 'eva02', name: 'WD EVA02 Large v3', size: '~1.2 ГБ', rec: 0.4, range: [0.35, 0.5], tag: 'найточніша', short: 'Найпотужніша та найновіша. Найкраще для деталей.',
      desc: 'Найпотужніша й найновіша. Найкраще впізнає дрібні деталі, одяг, аксесуари. Повільніша, першого разу довго вантажиться, займає ~1.2 ГБ відеопам’яті.',
      advice: 'Рекомендовано 0.40 (0.35–0.50). Модель упевнена в тегах, тому поріг можна трохи підняти: менше сміття. Нижче 0.35 зʼявляються випадкові теги.' },
    { key: 'swinv2', name: 'WD SwinV2 v3', size: '~450 МБ', rec: 0.35, range: [0.3, 0.45], tag: 'Рекомендовано', badge: true, short: 'Майже така ж точна, як велика, але в рази легша й швидша.',
      desc: 'Майже така ж точна, як велика, але в рази легша й швидша. Найкращий вибір на кожен день.',
      advice: 'Рекомендовано 0.35 (0.30–0.45): стандартне значення демо автора моделі. Більше тегів: опусти до 0.30, чистіше: підніми до 0.45.' },
    { key: 'moat', name: 'WD14 MOAT v2', size: '~330 МБ', rec: 0.35, range: [0.3, 0.45], tag: 'легка, старіша', short: 'Старіша модель (2022 р.), добре працює з версіями v1/v2.',
      desc: 'Старіша модель (дані 2022 року), але найкраща серед версій v1/v2. Легка, не знає новіших тегів.',
      advice: 'Рекомендовано 0.35 (0.30–0.45), як і для всіх WD. Якщо видає забагато зайвого, піднімай до 0.45.' },
    { key: 'tresnet', name: 'ML-Danbooru TResNet-D', size: '~100–150 МБ', rec: 0.7, range: [0.6, 0.8], tag: 'найшвидша', short: 'Найшвидша та найлегша. Ідеальна для слабких ПК.',
      desc: 'Найстаріша й найлегша: навчена на даних 2021–22 років. Багато шуму, для швидкої перевірки або слабкого ПК.',
      advice: 'Рекомендовано 0.70 (0.60–0.80): ця модель дає завищену впевненість, тому поріг потрібен високий. Нижче 0.60 буде купа сміття.' }
  ];
  var DEF = { model: 'swinv2', threshold: 0.35, banned: true, banList: null, sort: 'conf', weights: false, escape: false };
  function modelBy(k) { return MODELS.filter(function (m) { return m.key === k; })[0] || MODELS[1]; }

  // Результат → список тегів за налаштуваннями (чиста функція; тестується в Node): [{ tag, conf, text }], text — як тег піде в промпт
  function items(raw, o) {
    var B = (typeof window !== 'undefined' && window.SDBanned) || (typeof require !== 'undefined' ? require('./banned-tags.js') : null);
    var tags = (raw || []).filter(function (x) { return x && x[1] >= o.threshold; });
    if (o.banned && B) tags = B.filter(tags, o.banList);
    if (o.sort === 'alpha') tags = tags.slice().sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; });
    else tags = tags.slice().sort(function (a, b) { return b[1] - a[1]; });
    return tags.map(function (x) {
      var t = String(x[0]); if (o.escape) t = t.replace(/([()])/g, '\\$1');
      return { tag: String(x[0]), conf: x[1], text: o.weights ? '(' + t + ':' + (Math.round(x[1] * 100) / 100) + ')' : t };
    });
  }
  function build(raw, o) { return items(raw, o).map(function (x) { return x.text; }).join(', '); }
  function plural(n) { var a = n % 100, b = n % 10; return n + (a > 10 && a < 15 ? ' тегів' : b === 1 ? ' тег' : b > 1 && b < 5 ? ' теги' : ' тегів'); }
  if (typeof module !== 'undefined' && module.exports) { module.exports = { MODELS: MODELS, build: build, items: items, plural: plural }; return; }

  var host, S, raw = null, lastPing = null, srcId = '', busy = false, shown = [], expanded = false;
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

  function gb(mb) { return (mb / 1024).toFixed(1) + ' ГБ'; }
  function renderStatus() {
    var box = $('tgStatus'), p = lastPing, st = p && p.stats, tg = st && st.tagger; box.className = 'tg-status';
    var ib = $('tgInfoBtn'); ib.className = 'tg-i'; var row = $('tgStat'), rl = $('tgStL'), rv = $('tgStV'); row.className = 'tg-stat';
    var gpu = st && st.gpu, vr = gpu && gpu.memTotal ? 'VRAM: ' + gb(gpu.mem) + ' / ' + gb(gpu.memTotal) : ''; rv.textContent = vr;
    var set = function (cls, t, short) { box.classList.add(cls); ib.classList.add(cls); box.textContent = t; ib.title = t; row.classList.add(cls); rl.textContent = short; row.title = t; };
    var done = function () { MODELS.forEach(function (x) { var c = $('tgM_' + x.key); if (!c) return; var av = !tg || !tg.models || tg.models[x.key] !== false; c.classList.toggle('na', !av); c.querySelector('.tg-na').hidden = av; c.querySelector('.tg-loaded').hidden = !(tg && tg.loaded && tg.model === x.key); }); };
    if (!p || !p.online) { rv.textContent = ''; set('bad', 'ПК вимкнено або воркер не запущений: тегер зараз недоступний.', 'ПК вимкнено'); return done(); }
    if (!st) { set('warn', 'Воркер ще не передав стан (онови start-worker.bat і перезапусти воркер).', 'Стан невідомий'); return done(); }
    var age = Math.max(0, Math.round((Date.now() - st.ts) / 1000));
    if (tg && tg.ok === false) { set('bad', tg.err || 'Тегер на ПК недоступний.', 'Тегер недоступний'); return done(); }
    if (tg && tg.dl) { set(tg.dl.err ? 'bad' : 'warn', tg.dl.err ? 'Не вдалося завантажити модель: ' + tg.dl.err : 'Воркер качає файли моделі «' + modelBy(tg.dl.key).name + '»: ' + tg.dl.pct + '% (це робиться один раз)', tg.dl.err ? 'Не вдалося докачати модель' : 'Докачую модель: ' + tg.dl.pct + '%'); return done(); }
    var m = tg && tg.loaded ? modelBy(tg.model) : null;
    set(m ? 'ok' : 'warn', (m ? 'Модель у відеокарті: ' + m.name + ' — завантажена' : 'Жодна модель тегера зараз не в пам’яті (завантажиться при першому запуску: до хвилини, а перший раз ще й докачаються файли)') + ' · дані воркера ' + age + ' с тому',
      m ? (m.key === S.model ? 'Модель готова до роботи' : 'У GPU інша модель: ' + m.name) : 'Модель не завантажена');
    done();
  }

  function renderModels() {   // список моделей з радіокнопками (макет: «Вибір моделі»)
    var box = $('tgModels'); box.textContent = '';
    MODELS.forEach(function (m) {
      var c = el('label', 'tg-model'); c.id = 'tgM_' + m.key; var r = el('input'); r.type = 'radio'; r.name = 'tgModel'; r.value = m.key; r.checked = S.model === m.key;
      r.addEventListener('change', function () { S.model = m.key; S.threshold = m.rec; save(); sync(); renderStatus(); });
      var h = el('div', 'tg-mh'); h.appendChild(el('b', null, m.name)); h.appendChild(el('span', 'tg-sz', '· ' + m.size));
      var na = el('span', 'chip tg-na', 'файлів на ПК ще нема'); na.title = 'Докачаються з Hugging Face при першому запуску'; na.hidden = true; h.appendChild(na); var ld = el('span', 'chip tg-loaded', '● у GPU'); ld.hidden = true; h.appendChild(ld);
      h.appendChild(el('span', m.badge ? 'tg-badge' : 'tg-tagc', m.tag));
      c.appendChild(r); var b = el('div', 'tg-mb'); b.appendChild(h); var d = el('p', 'hint', m.short); d.title = m.desc; b.appendChild(d); c.appendChild(b); box.appendChild(c);
    });
  }

  // Вікно «Заборонені теги»: кожен тег окремим чипом, можна видаляти, додавати і повернути стандартний список
  function banList() { return Array.isArray(S.banList) ? S.banList : window.SDBanned.LIST; }
  function setBan(list) { S.banList = list.join('\n') === window.SDBanned.LIST.join('\n') ? null : list; save(); drawBan(); sync(); }
  function drawBan() {
    var l = banList(), box = $('tgBanChips'); box.textContent = '';
    $('tgBanCount').textContent = l.length; $('tgBanReset').disabled = !Array.isArray(S.banList);
    if (!l.length) box.appendChild(el('span', 'hint', 'Список порожній: нічого не прибирається.'));
    l.forEach(function (t) {
      var c = el('span', 'tg-bc'); c.appendChild(el('span', 'tg-bt', t));
      var x = el('button', 'tg-bx', '×'); x.type = 'button'; x.title = 'Видалити «' + t + '» зі списку'; x.setAttribute('aria-label', 'Видалити тег ' + t);
      x.addEventListener('click', function () { setBan(banList().filter(function (y) { return y !== t; })); });
      c.appendChild(x); box.appendChild(c);
    });
  }
  function addBan() {
    var inp = $('tgBanIn'), add = window.SDBanned.parse(inp.value), cur = banList(), fresh = add.filter(function (t) { return cur.indexOf(t) < 0; });
    if (!add.length) { inp.focus(); return; }
    inp.value = '';
    if (!fresh.length) return host.toast(add.length > 1 ? 'Усі ці теги вже в списку' : 'Цей тег уже в списку');
    setBan(fresh.concat(cur)); $('tgBanChips').scrollTop = 0; host.toast('Додано: ' + fresh.join(', '));
  }

  function sync() {   // елементи керування ← S; опис вибраної моделі
    var m = modelBy(S.model); $('tgThr').value = S.threshold; $('tgThrN').value = S.threshold.toFixed(2);
    $('tgAdvice').textContent = m.advice + (Math.abs(S.threshold - m.rec) > 0.001 ? '' : ' (зараз виставлено рекомендоване)');
    $('tgBanned').checked = S.banned; $('tgSort').value = S.sort; $('tgWeights').checked = S.weights; $('tgEscape').checked = S.escape;
    $('tgBanBtn').classList.toggle('off', !S.banned);
    document.querySelectorAll('input[name=tgModel]').forEach(function (r) { r.checked = r.value === S.model; });
    if (raw) render(false);
  }
  function render(fresh) {
    if (!raw) return; var it = items(raw.tags, S), t = it.map(function (x) { return x.text; }).join(', '); try { localStorage.setItem('sd_tagtext', t); } catch (e) { /* не критично */ }
    var n = it.length, rt = raw.rating && raw.rating[0] ? ' · рейтинг: ' + raw.rating[0][0] + ' ' + Math.round(raw.rating[0][1] * 100) + '%' : '';
    drawTags(it); if (fresh || n) msg('Поріг ' + S.threshold.toFixed(2) + (S.banned ? ', заборонені прибрано' : '') + rt);
  }
  var LIMIT = 24;   // скільки чипів показувати до «+N ще»
  function drawTags(it) {
    var box = $('tgTags'), cnt = $('tgCount'); box.textContent = ''; shown = it;
    cnt.hidden = !raw; cnt.textContent = plural(it.length);
    $('tgNote').textContent = raw ? (S.sort === 'alpha' ? 'Теги відсортовано за абеткою.' : 'Теги відсортовано за впевненістю.') + ' Натисни на тег, щоб скопіювати.' : '';
    if (!raw) return box.appendChild(el('p', 'hint tg-empty', 'Тут зʼявляться теги. Останній результат зберігається в браузері.'));
    var list = expanded ? it : it.slice(0, LIMIT);
    list.forEach(function (x) {
      var b = el('button', 'tg-tag'); b.type = 'button'; b.title = 'Скопіювати: ' + x.text; b.appendChild(el('span', 'tg-tn', x.tag)); b.appendChild(el('span', 'tg-tw', x.conf.toFixed(2)));
      b.addEventListener('click', function () { copyText(x.text, 'Скопійовано: ' + x.text); }); box.appendChild(b);
    });
    if (it.length > LIMIT) { var m = el('button', 'tg-tag tg-more', expanded ? 'згорнути' : '+' + (it.length - LIMIT) + ' ще'); m.type = 'button'; m.addEventListener('click', function () { expanded = !expanded; drawTags(shown); }); box.appendChild(m); }
  }
  function copyText(t, ok) { (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { host.toast(ok || 'Скопійовано'); }, function () { host.toast('Не вдалося скопіювати'); }); }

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
      .then(function (o) { choose(o.id, o.url); msg('Картинку завантажено. Тисни «Розібрати зображення».'); }, function (e) { msg('Не вдалося підготувати картинку: ' + (e && e.message || 'формат не підтримується'), true); });
  }
  function choose(id, url) {
    srcId = id; var p = $('tgPrev'), old = p.querySelector('img'); if (old) old.remove();
    if (id) { var i = el('img'); i.src = url; i.alt = 'Вибране зображення'; p.insertBefore(i, p.firstChild); }
    p.hidden = !id; $('tgImgRow').classList.toggle('has', !!id);
    document.querySelectorAll('#tgRecent img').forEach(function (x) { x.classList.toggle('on', x.dataset.id === id); });
  }
  function recent() {
    var box = $('tgRecent'); box.textContent = ''; var list = host.jobs().filter(function (j) { return j.status === 'done' && !/^tag/.test(j.kind || ''); }).slice(-12).reverse();
    list.forEach(function (j) { var i = el('img'); i.src = host.imgUrl(j); i.alt = ''; i.loading = 'lazy'; i.dataset.id = j.id; i.title = (j.prompt || '').slice(0, 80); i.addEventListener('click', function () { choose(j.id, i.src); }); if (j.id === srcId) i.className = 'on'; box.appendChild(i); });
    $('tgRecBox').hidden = !list.length;
  }

  function outText() { return shown.map(function (x) { return x.text; }).join(', '); }
  function run() {
    if (busy) return; if (!srcId) return msg('Спершу обери зображення: завантаж своє або натисни на одне з останніх.', true);
    setBusy(true); msg('Надсилаю на ПК…');
    submit({ kind: 'tag', model: S.model, threshold: Math.min(S.threshold, 0.2), srcId: srcId }).then(function (r) {   // на ПК просимо з низьким порогом, а відсікання робить сайт, щоб повзунок працював без нового запуску
      tick(r.id, function (st) { msg(st.status === 'running' ? 'Розбираю картинку…' : 'У черзі: позиція ' + (st.position || 1)); },
        function (info) { setBusy(false); raw = { tags: info.tags || [], rating: info.rating || [] }; try { localStorage.setItem('sd_tagraw', JSON.stringify(raw)); } catch (e) { /* не критично */ } expanded = false; render(true); },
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
      if (!Array.isArray(S.banList) || S.banList.some(function (t) { return typeof t !== 'string'; })) S.banList = null;
      renderModels(); drawBan();
      $('tgBanAdd').addEventListener('click', addBan); $('tgBanIn').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addBan(); } });
      $('tgBanReset').addEventListener('click', function () { setBan(window.SDBanned.LIST.slice()); host.toast('Повернуто стандартний список (' + window.SDBanned.LIST.length + ')'); });
      $('tgThr').addEventListener('input', function () { S.threshold = +this.value; save(); sync(); });
      $('tgThrN').addEventListener('change', function () { var v = parseFloat(String(this.value).replace(',', '.')); if (isNaN(v)) v = S.threshold; S.threshold = Math.round(Math.min(0.95, Math.max(0.05, v)) * 100) / 100; save(); sync(); });
      $('tgThrRec').addEventListener('click', function () { S.threshold = modelBy(S.model).rec; save(); sync(); });
      $('tgBanned').addEventListener('change', function () { S.banned = this.checked; save(); sync(); });
      $('tgSort').addEventListener('change', function () { S.sort = this.value; save(); sync(); });
      $('tgWeights').addEventListener('change', function () { S.weights = this.checked; save(); sync(); });
      $('tgEscape').addEventListener('change', function () { S.escape = this.checked; save(); sync(); });
      var pickDlg = function () { $('tgFile').click(); }; $('tgPick').addEventListener('click', pickDlg); $('tgZone').addEventListener('click', pickDlg); $('tgZone').addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickDlg(); } });
      $('tgDel').addEventListener('click', function () { choose('', ''); msg(''); });
      var rec = $('tgRecent'), step = function (d) { rec.scrollBy({ left: d * Math.max(120, rec.clientWidth * 0.8), behavior: 'smooth' }); }; $('tgRecL').addEventListener('click', function () { step(-1); }); $('tgRecR').addEventListener('click', function () { step(1); }); $('tgFile').addEventListener('change', function () { pickFile(this.files[0]); this.value = ''; });
      // значки ⓘ: підказка при наведенні, натисканні або фокусі; на телефоні лише натискання, вікно завжди вміщується в екран
      var pops = [];
      document.querySelectorAll('#vTagger .tg-info').forEach(function (w) {
        var ib = w.querySelector('.tg-i'), pop = w.querySelector('.tg-pop'), pinned = false;
        var place = function () { pop.style.left = '0px'; var r = pop.getBoundingClientRect(), W = document.documentElement.clientWidth - 8; if (r.right > W) pop.style.left = (W - r.right) + 'px'; r = pop.getBoundingClientRect(); if (r.left < 8) pop.style.left = (parseFloat(pop.style.left) + 8 - r.left) + 'px'; };
        var show = function (v) { pop.hidden = !v; ib.setAttribute('aria-expanded', v ? 'true' : 'false'); if (v) place(); };
        pops.push({ pop: pop, close: function () { pinned = false; show(false); }, pinned: function () { return pinned; } });
        ib.addEventListener('click', function (e) { e.stopPropagation(); pops.forEach(function (o) { if (o.pop !== pop) o.close(); }); pinned = pop.hidden || !pinned; show(pinned); });
        w.addEventListener('mouseenter', function (e) { if (window.matchMedia('(hover: hover)').matches) show(true); }); w.addEventListener('mouseleave', function () { if (!pinned) show(false); });
        ib.addEventListener('focus', function () { show(true); }); ib.addEventListener('blur', function () { if (!pinned) show(false); });
      });
      document.addEventListener('click', function (e) { pops.forEach(function (o) { if (o.pinned() && !o.pop.contains(e.target)) o.close(); }); });
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape') pops.forEach(function (o) { if (!o.pop.hidden) o.close(); }); });
      window.addEventListener('resize', function () { pops.forEach(function (o) { if (!o.pop.hidden) o.close(); }); });
      $('tgBanBtn').addEventListener('click', function () { $('tgBanDlg').showModal(); });
      var sec = $('vTagger'), dz = $('tgDrop'), hasFiles = function (e) { return e.dataTransfer && [].indexOf.call(e.dataTransfer.types || [], 'Files') >= 0; };   // перетягування файлу на вкладку
      ['dragenter', 'dragover'].forEach(function (ev) { sec.addEventListener(ev, function (e) { if (hasFiles(e)) { e.preventDefault(); dz.classList.add('tg-over'); } }); });
      sec.addEventListener('dragleave', function (e) { if (!e.relatedTarget || !sec.contains(e.relatedTarget)) dz.classList.remove('tg-over'); });
      sec.addEventListener('drop', function (e) { dz.classList.remove('tg-over'); var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f && /^image\//.test(f.type)) { e.preventDefault(); pickFile(f); } });
      document.addEventListener('paste', function (e) {   // Ctrl+V зі скриншота, коли відкрита вкладка тегера
        var ae = document.activeElement || {}; if (sec.hidden || ae.tagName === 'TEXTAREA' || (ae.tagName === 'INPUT' && /^(text|search|number)$/.test(ae.type))) return;
        var f = e.clipboardData && e.clipboardData.files && e.clipboardData.files[0]; if (f && /^image\//.test(f.type)) { e.preventDefault(); pickFile(f); }
      });
      $('tgGo').addEventListener('click', run); $('tgLoad').addEventListener('click', function () { ctl('load'); }); $('tgUnload').addEventListener('click', function () { ctl('unload'); });
      $('tgCopy').addEventListener('click', function () { var t = outText(); if (!t) return host.toast('Нічого копіювати'); copyText(t, 'Теги скопійовано'); });
      $('tgReplace').addEventListener('click', function () { var t = outText(); if (!t) return host.toast('Спершу розбери зображення'); host.replace(t); });
      $('tgToPrompt').addEventListener('click', function () { var t = outText(); if (!t) return host.toast('Спершу розбери зображення'); host.insert(t); });
      try { raw = JSON.parse(localStorage.getItem('sd_tagraw') || 'null'); } catch (e) { /* не критично */ }
      if (raw && !Array.isArray(raw.tags)) raw = null;
      drawTags([]); sync(); recent(); if (raw && shown.length) msg('Показано останній результат (збережений у браузері).');
    }
  };
})();
