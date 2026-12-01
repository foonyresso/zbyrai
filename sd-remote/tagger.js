'use strict';
// Вкладка «Тегер»: розбір картинки на теги Danbooru моделлю WD/ML-Danbooru на ПК (розширення Tagger у Forge через воркер).
// Дані про те, яка модель завантажена, приходять з воркера (SDTagger.onPing). Тести фільтрів: test/tagger-core.test.js
(function () {
  var $ = function (id) { return document.getElementById(id); };
  function el(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }

  // Моделі на вибір: опис і поріг упевненості за замовчуванням (rec) для кожної моделі окремо. WD SwinV2/MOAT: 0.35 у демо автора (SmilingWolf), SwinV2 беремо 0.30 для повнішого результату;
  // EVA02 Large v3 краще відкалібрована, тож їй вистачає 0.15; ML-Danbooru видає впевненість інакше (завищену), тож поріг високий: 0.70 у демо автора
  var MODELS = [
    { key: 'eva02', name: 'WD EVA02 Large v3', size: '~1.2 ГБ', rec: 0.15, range: [0.1, 0.35], tag: 'найточніша', short: 'Найпотужніша та найновіша. Найкраще для деталей.',
      desc: 'Найпотужніша й найновіша. Найкраще впізнає дрібні деталі, одяг, аксесуари. Повільніша, першого разу довго вантажиться, займає ~1.2 ГБ відеопам’яті.',
      advice: 'За замовчуванням 0.15 (0.10–0.35): модель добре відкалібрована, тож навіть низький поріг дає мало сміття і більше дрібних деталей. Багато зайвого: підніми до 0.25–0.35.' },
    { key: 'swinv2', name: 'WD SwinV2 v3', size: '~450 МБ', rec: 0.3, range: [0.25, 0.45], tag: 'Рекомендовано', badge: true, short: 'Майже така ж точна, як велика, але в рази легша й швидша.',
      desc: 'Майже така ж точна, як велика, але в рази легша й швидша. Найкращий вибір на кожен день.',
      advice: 'За замовчуванням 0.30 (0.25–0.45); демо автора моделі ставить 0.35. Більше тегів: опусти до 0.25, чистіше: підніми до 0.45.' },
    { key: 'moat', name: 'WD14 MOAT v2', size: '~330 МБ', rec: 0.35, range: [0.3, 0.45], tag: 'легка, старіша', short: 'Старіша модель (2022 р.), добре працює з версіями v1/v2.',
      desc: 'Старіша модель (дані 2022 року), але найкраща серед версій v1/v2. Легка, не знає новіших тегів.',
      advice: 'За замовчуванням 0.35 (0.30–0.45): стандартне значення демо автора для моделей WD14. Якщо видає забагато зайвого, піднімай до 0.45.' },
    { key: 'tresnet', name: 'ML-Danbooru TResNet-D', size: '~100–150 МБ', rec: 0.7, range: [0.6, 0.8], tag: 'найшвидша', short: 'Найшвидша та найлегша. Ідеальна для слабких ПК.',
      desc: 'Найстаріша й найлегша: навчена на даних 2021–22 років. Багато шуму, для швидкої перевірки або слабкого ПК.',
      advice: 'За замовчуванням 0.70 (0.60–0.80): так у демо автора. Ця модель дає завищену впевненість, тому поріг потрібен високий. Нижче 0.60 буде купа сміття.' }
  ];
  function modelBy(k) { return MODELS.filter(function (m) { return m.key === k; })[0] || MODELS[1]; }
  var DEF = { model: 'swinv2', threshold: modelBy('swinv2').rec, thrUser: false, banned: true, banList: null, sort: 'conf', weights: false, escape: false };
  // Поріг і вибір моделі. thrUser: true, коли користувач сам змінив поріг (повзунок, поле, відкритий запис історії). Тоді його значення лишається при зміні моделі;
  // інакше поріг завжди стандартний для вибраної моделі. «↺» повертає стандартний і скидає thrUser. Чисті функції (тестуються в Node).
  var OLD_REC = { eva02: 0.4, swinv2: 0.35, moat: 0.35, tresnet: 0.7 };   // стандартні пороги до появи окремих значень для кожної моделі
  function thrUserOf(v, key) { return Math.abs(v - modelBy(key).rec) > 0.001; }
  function thrOnSwitch(o, key) { return o.thrUser ? o.threshold : modelBy(key).rec; }
  function thrLoad(s) {   // збережені налаштування → { threshold, thrUser }; записи без thrUser: збігається зі старим стандартним — користувач його не чіпав
    var v = parseFloat(s && s.threshold), key = modelBy(s && s.model).key;
    if (!(v >= 0.05 && v <= 0.95)) return { threshold: modelBy(key).rec, thrUser: false };
    var user = typeof (s && s.thrUser) === 'boolean' ? s.thrUser : !(OLD_REC[key] != null && Math.abs(v - OLD_REC[key]) < 0.001);
    return user ? { threshold: v, thrUser: true } : { threshold: modelBy(key).rec, thrUser: false };
  }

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
  // Історія розборів (чисті функції; тестуються в Node): найновіші зверху, не більше max записів і не більше maxBytes у JSON
  var HIST_MAX = 20, HIST_BYTES = 350000;
  function histAdd(list, e, max, maxBytes) {
    var out = [e].concat((list || []).filter(function (x) { return x && x.id !== e.id; })).slice(0, max || HIST_MAX);
    while (out.length > 1 && JSON.stringify(out).length > (maxBytes || HIST_BYTES)) out.pop();
    return out;
  }
  function histClean(v) {   // що прочитали з localStorage → лише справні записи
    return (Array.isArray(v) ? v : []).filter(function (e) { return e && typeof e.id === 'string' && Array.isArray(e.tags) && typeof e.text === 'string' && e.ts > 0; }).slice(0, HIST_MAX);
  }
  function histTags(raw) { return (raw || []).filter(function (x) { return x && x[1] >= 0.05; }).map(function (x) { return [String(x[0]), Math.round(x[1] * 1000) / 1000]; }); }   // для збереження: нижче 0.05 воркер усе одно не віддає, а поріг моделі може бути й 0.15
  // Де показати підказку біля значка: a — прямокутник значка, size — {w, h} підказки, vw/vh — розмір вікна. Чиста функція (тестується в Node).
  // Підказка по центру під значком, але не ближче gap до краю екрана; не влізла знизу, а зверху місця більше — показується над значком;
  // стрілка (ax) завжди дивиться на значок. Повертає { left, top, up, ax } у координатах вікна (position: fixed).
  function popPos(a, size, vw, vh, o) {
    var m = (o && o.margin) || 12, gap = (o && o.gap) || 8, w = Math.min(size.w, vw - 2 * m), h = size.h;
    var cx = a.left + a.width / 2, left = Math.max(m, Math.min(cx - w / 2, vw - m - w));
    var below = vh - a.bottom - gap - m, above = a.top - gap - m, up = h > below && above > below;
    var top = up ? a.top - gap - h : a.bottom + gap;
    top = Math.max(m, Math.min(top, vh - m - h));
    return { left: left, top: top, up: up, ax: Math.max(16, Math.min(cx - left, w - 16)) };
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports = { MODELS: MODELS, popPos: popPos, build: build, items: items, plural: plural, histAdd: histAdd, histClean: histClean, histTags: histTags, thrUserOf: thrUserOf, thrOnSwitch: thrOnSwitch, thrLoad: thrLoad, DEF: DEF }; return; }

  var host, S, raw = null, lastPing = null, srcId = '', busy = false, shown = [], expanded = false, hist = [], curHist = '', loadT = 0, loadAt = 0, loadTitle = '', loadSub = '';
  function setThr(v, key) { S.threshold = v; S.thrUser = thrUserOf(v, key || S.model); }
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
  function setBusy(b) { busy = b; ['tgGo', 'tgLoad', 'tgUnload'].forEach(function (i) { $(i).disabled = b; }); $('tgGo').classList.toggle('busy', b && !!loadT); $('tgGoT').textContent = b && loadT ? 'Розбираю…' : 'Розібрати зображення'; drawHist(); }

  function gb(mb) { return (mb / 1024).toFixed(1) + ' ГБ'; }
  function renderStatus() {
    var box = $('tgStatus'), p = lastPing, st = p && p.stats, tg = st && st.tagger; box.className = 'tg-status';
    var ib = $('tgInfoBtn'); ib.className = 'tg-i'; var row = $('tgStat'), rl = $('tgStL'), rv = $('tgStV'); row.className = 'tg-stat';
    var gpu = st && st.gpu, vr = gpu && gpu.memTotal ? 'VRAM: ' + gb(gpu.mem) + ' / ' + gb(gpu.memTotal) : ''; rv.textContent = vr;
    var set = function (cls, t, short) { box.classList.add(cls); ib.classList.add(cls); box.textContent = t; ib.setAttribute('aria-label', 'Стан тегера і довідка: ' + short); row.classList.add(cls); rl.textContent = short; };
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
      r.addEventListener('change', function () { S.threshold = thrOnSwitch(S, m.key); S.model = m.key; save(); sync(); renderStatus(); });
      var h = el('div', 'tg-mh'); h.appendChild(el('b', null, m.name)); h.appendChild(el('span', 'tg-sz', '· ' + m.size));
      var na = el('span', 'chip tg-na', 'файлів на ПК ще нема'); na.title = 'Докачаються з Hugging Face при першому запуску'; na.hidden = true; h.appendChild(na); var ld = el('span', 'chip tg-loaded', '● у GPU'); ld.hidden = true; h.appendChild(ld);
      h.appendChild(el('span', m.badge ? 'tg-badge' : 'tg-tagc', m.tag));
      c.appendChild(r); var b = el('div', 'tg-mb'); b.appendChild(h); var d = el('p', 'hint', m.short); d.title = m.desc; b.appendChild(d); var dt = el('p', 'hint tg-mthr', 'Поріг за замовчуванням: '); dt.appendChild(el('b', null, m.rec.toFixed(2))); b.appendChild(dt); c.appendChild(b); box.appendChild(c);
    });
  }

  // Блок «Заборонені теги» під результатом: кожен тег окремим чипом, можна видаляти, додавати і повернути стандартний список
  function banList() { return Array.isArray(S.banList) ? S.banList : window.SDBanned.LIST; }
  function setBan(list) { S.banList = list.join('\n') === window.SDBanned.LIST.join('\n') ? null : list; save(); drawBan(); sync(); }
  function drawBan() {
    var l = banList(), box = $('tgBanChips'); box.textContent = '';
    $('tgBanCount').textContent = plural(l.length); $('tgBanReset').disabled = !Array.isArray(S.banList);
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
    $('tgAdvice').textContent = m.advice + (Math.abs(S.threshold - m.rec) > 0.001 ? ' Зараз ' + S.threshold.toFixed(2) + ': змінено вручну.' : ' (зараз виставлено значення за замовчуванням)');
    $('tgBanned').checked = S.banned; $('tgSort').value = S.sort; $('tgWeights').checked = S.weights; $('tgEscape').checked = S.escape;
    $('tgBanBox').classList.toggle('off', !S.banned);
    document.querySelectorAll('input[name=tgModel]').forEach(function (r) { r.checked = r.value === S.model; });
    if (raw) render(false);
  }
  function render(fresh) {
    if (!raw) return; var it = items(raw.tags, S), t = it.map(function (x) { return x.text; }).join(', '); try { localStorage.setItem('sd_tagtext', t); } catch (e) { /* не критично */ }
    var n = it.length, rt = raw.rating && raw.rating[0] ? ' · рейтинг: ' + raw.rating[0][0] + ' ' + Math.round(raw.rating[0][1] * 100) + '%' : '';
    drawTags(it); if (fresh || n) msg('Поріг ' + S.threshold.toFixed(2) + (S.banned ? ', заборонені прибрано' : '') + rt);
  }
  // Індикатор розбору: замість старих тегів — спінер, що саме відбувається і скільки вже минуло, та «скелет» майбутніх тегів
  function drawLoader() {
    var box = $('tgTags'), cnt = $('tgCount'); box.textContent = ''; shown = []; cnt.hidden = true; $('tgNote').textContent = '';
    var w = el('div', 'tg-load'); w.setAttribute('role', 'status'); var top = el('div', 'tg-lrow'); top.appendChild(el('span', 'tg-spin'));
    var tx = el('div', 'tg-ltx'); tx.appendChild(el('b', 'tg-lt')); tx.appendChild(el('span', 'hint tg-ls')); top.appendChild(tx); w.appendChild(top);
    var sk = el('div', 'tg-skel'); sk.setAttribute('aria-hidden', 'true'); [64, 92, 48, 110, 76, 58, 98, 70, 84, 52].forEach(function (x) { var i = el('i'); i.style.width = x + 'px'; sk.appendChild(i); }); w.appendChild(sk); box.appendChild(w);
    paintLoader(); outBtns();
  }
  function paintLoader() {
    var t = document.querySelector('#tgTags .tg-lt'), s = document.querySelector('#tgTags .tg-ls'); if (!t) return;
    var sec = Math.max(0, Math.round((Date.now() - loadAt) / 1000)); t.textContent = loadTitle; s.textContent = loadSub + (sec >= 3 ? ' Минуло ' + sec + ' с.' : '');
  }
  function setStage(title, sub) { loadTitle = title; loadSub = sub || ''; paintLoader(); }
  function startLoad(title, sub) { loadAt = Date.now(); loadTitle = title; loadSub = sub || ''; clearInterval(loadT); loadT = setInterval(paintLoader, 1000); drawLoader(); }
  function stopLoad() { clearInterval(loadT); loadT = 0; }
  var LIMIT = 24;   // скільки чипів показувати до «+N ще»
  function drawTags(it) {
    var box = $('tgTags'), cnt = $('tgCount'); box.textContent = ''; shown = it;
    cnt.hidden = !raw; cnt.textContent = plural(it.length); outBtns();
    $('tgNote').textContent = raw ? (S.sort === 'alpha' ? 'Теги відсортовано за абеткою.' : 'Теги відсортовано за впевненістю.') + ' Натисни на тег, щоб скопіювати.' : '';
    if (!raw) return box.appendChild(el('p', 'hint tg-empty', 'Тут зʼявляться теги. Останній результат зберігається в браузері.'));
    var list = expanded ? it : it.slice(0, LIMIT);
    list.forEach(function (x) {
      var b = el('button', 'tg-tag'); b.type = 'button'; b.title = 'Скопіювати: ' + x.text; b.appendChild(el('span', 'tg-tn', x.tag)); b.appendChild(el('span', 'tg-tw', x.conf.toFixed(2)));
      b.addEventListener('click', function () { copyText(x.text, 'Скопійовано: ' + x.text); }); box.appendChild(b);
    });
    if (it.length > LIMIT) { var m = el('button', 'tg-tag tg-more', expanded ? 'згорнути' : '+' + (it.length - LIMIT) + ' ще'); m.type = 'button'; m.addEventListener('click', function () { expanded = !expanded; drawTags(shown); }); box.appendChild(m); }
  }
  function outBtns() { ['tgCopy', 'tgToPrompt', 'tgReplace'].forEach(function (i) { $(i).disabled = !!loadT || !shown.length; }); }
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

  // Історія розборів: кожен успішний розбір лишається в браузері (мініатюра, час, модель, поріг, теги), його можна відкрити, скопіювати, додати в промпт або повторити
  function fmtTime(ts) { try { return new Date(ts).toLocaleString('uk-UA', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; } }
  function openHist(e) {
    if (busy) return; S.model = modelBy(e.model).key; setThr(e.thr); save(); raw = { tags: e.tags, rating: e.rating || [] }; curHist = e.id; expanded = false;
    try { localStorage.setItem('sd_tagraw', JSON.stringify(raw)); } catch (x) { /* не критично */ } sync(); drawHist(); msg('Відкрито розбір від ' + fmtTime(e.ts) + ': ' + modelBy(e.model).name + ', поріг ' + e.thr.toFixed(2) + '.');
    $('tgOutT').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  function rerunHist(e) {
    if (busy) return; S.model = modelBy(e.model).key; setThr(e.thr); save(); sync(); renderStatus(); choose(e.srcId, host.imgUrl({ id: e.srcId })); run(e.thumb);
  }
  function delHist(e) { hist = hist.filter(function (x) { return x.id !== e.id; }); if (curHist === e.id) curHist = ''; saveHist(); drawHist(); }
  function hbtn(cls, label, icon, fn, dis) {
    var b = el('button', cls); b.type = 'button'; b.title = label; b.setAttribute('aria-label', label); if (icon) { var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('class', 'ic'); var u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#' + icon); s.appendChild(u); b.appendChild(s); }
    b.disabled = !!dis; b.addEventListener('click', fn); return b;
  }
  function drawHist() {
    var box = $('tgHist'); box.textContent = ''; $('tgHistBox').hidden = !hist.length; $('tgHistN').textContent = hist.length ? ' · ' + hist.length : '';
    hist.forEach(function (e) {
      var r = el('div', 'tg-hrow' + (e.id === curHist ? ' on' : '')), th = el('button', 'tg-hth'); th.type = 'button'; th.title = 'Відкрити цей розбір'; th.setAttribute('aria-label', 'Відкрити розбір від ' + fmtTime(e.ts)); th.disabled = busy;
      if (e.thumb) { var i = el('img'); i.src = e.thumb; i.alt = ''; th.appendChild(i); } else th.appendChild(el('span', 'tg-hno', '🖼'));
      th.addEventListener('click', function () { openHist(e); }); r.appendChild(th);
      var inf = el('div', 'tg-hinfo'), l1 = el('div', 'tg-h1'); l1.appendChild(el('b', null, plural(e.n))); l1.appendChild(el('span', 'hint', fmtTime(e.ts))); if (e.id === curHist) l1.appendChild(el('span', 'chip tg-cur', 'показано'));
      inf.appendChild(l1); inf.appendChild(el('div', 'hint tg-h2', modelBy(e.model).name + ' · поріг ' + e.thr.toFixed(2))); var pv = el('div', 'tg-h3', e.text || '—'); pv.title = e.text; inf.appendChild(pv); r.appendChild(inf);
      var act = el('div', 'tg-hact'); act.appendChild(hbtn('tg-hopen', 'Відкрити цей розбір у результаті', '', function () { openHist(e); }, busy)); act.lastChild.textContent = 'Відкрити';
      act.appendChild(hbtn('', 'Скопіювати теги цього розбору', 'tgi-copy', function () { if (e.text) copyText(e.text, 'Теги скопійовано'); }));
      act.appendChild(hbtn('', 'Додати ці теги в промпт', 'tgi-plus', function () { if (e.text) host.insert(e.text); }));
      act.appendChild(hbtn('', 'Замінити промпт цими тегами', 'tgi-swap', function () { if (e.text) host.replace(e.text); }));
      var rr = hbtn('tg-hre', 'Розібрати цю картинку ще раз з тією ж моделлю й порогом', '', function () { rerunHist(e); }, busy || !e.srcId); rr.textContent = '↻'; act.appendChild(rr);
      act.appendChild(hbtn('tg-hdel', 'Видалити з історії', 'tgi-trash', function () { delHist(e); }));
      r.appendChild(act); box.appendChild(r);
    });
  }

  function outText() { return shown.map(function (x) { return x.text; }).join(', '); }
  function queueNote(st) { return window.SDClient ? window.SDClient.queueNote(st, 'tag') : ''; }   // чому чекає: ПК зайнятий генерацією чи іншим розбором
  function stageFor(st) {
    if (st.status !== 'running') return ['У черзі: позиція ' + (st.position || 1), (queueNote(st) ? queueNote(st) + ' ' : '') + 'Розбір почнеться, щойно ПК звільниться.'];
    var tg = lastPing && lastPing.stats && lastPing.stats.tagger, ready = tg && tg.loaded && tg.model === S.model;
    return ready ? ['Розбираю картинку…', 'Модель уже в пам’яті, це кілька секунд.'] : ['Завантажую модель і розбираю…', 'Модель «' + modelBy(S.model).name + '» ще не в пам’яті: перший розбір триває до хвилини, а перший раз ще й докачуються файли.'];
  }
  function thumbOf() {   // мініатюра вибраної картинки для історії: 96×96, обрізана по центру
    var im = document.querySelector('#tgPrev img'); if (!im || !im.naturalWidth) return '';
    try { var c = document.createElement('canvas'); c.width = c.height = 96; var k = Math.max(96 / im.naturalWidth, 96 / im.naturalHeight), w = im.naturalWidth * k, h = im.naturalHeight * k; c.getContext('2d').drawImage(im, (96 - w) / 2, (96 - h) / 2, w, h); return c.toDataURL('image/jpeg', 0.6); } catch (e) { return ''; }
  }
  function saveHist() { try { localStorage.setItem('sd_taghist', JSON.stringify(hist)); } catch (e) { hist = hist.slice(0, Math.max(1, hist.length >> 1)); try { localStorage.setItem('sd_taghist', JSON.stringify(hist)); } catch (e2) { /* не критично */ } } }
  function pushHist(thumb, id) {
    var it = items(raw.tags, S), ent = { id: id, ts: Date.now(), srcId: srcId, thumb: thumb, model: S.model, thr: S.threshold, n: it.length, text: it.map(function (x) { return x.text; }).join(', '), tags: histTags(raw.tags), rating: (raw.rating || []).slice(0, 1) };
    hist = histAdd(hist, ent); curHist = id; saveHist(); drawHist();
  }
  function run(fixedThumb) {
    if (busy) return; if (!srcId) return msg('Спершу обери зображення: завантаж своє або натисни на одне з останніх.', true);
    var prev = raw, prevHist = curHist, thumb = fixedThumb || thumbOf(); raw = null; curHist = ''; msg(''); startLoad('Надсилаю зображення на ПК…', 'Зазвичай це кілька секунд.'); setBusy(true);
    var fail = function (err) { stopLoad(); raw = prev; curHist = prevHist; setBusy(false); if (raw) { expanded = false; drawTags(items(raw.tags, S)); } else drawTags([]); msg(err + (raw ? ' Показано попередній результат.' : ''), true); };
    submit({ kind: 'tag', model: S.model, threshold: Math.min(S.threshold, 0.2), srcId: srcId }).then(function (r) {   // на ПК просимо з низьким порогом, а відсікання робить сайт, щоб повзунок працював без нового запуску
      setStage('У черзі…', 'Чекаю відповіді ПК.');
      tick(r.id, function (st) { var g = stageFor(st); setStage(g[0], g[1]); },
        function (info) { stopLoad(); raw = { tags: info.tags || [], rating: info.rating || [] }; try { localStorage.setItem('sd_tagraw', JSON.stringify(raw)); } catch (e) { /* не критично */ } expanded = false; pushHist(thumb, r.id); setBusy(false); render(true); },
        fail);
    }, function (e) { fail(e.message); });
  }
  function ctl(action) {
    if (busy) return; setBusy(true); msg(action === 'load' ? 'Завантажую модель у відеокарту…' : 'Вивантажую модель…');
    submit({ kind: 'tagctl', action: action, model: S.model }).then(function (r) {
      tick(r.id, function (st) { msg(st.status === 'running' ? (action === 'load' ? 'Завантаження моделі (до хвилини)…' : 'Вивантаження…') : 'У черзі: позиція ' + (st.position || 1) + (queueNote(st) ? ' · ' + queueNote(st) : '')); },
        function () { setBusy(false); msg(action === 'load' ? 'Модель завантажена.' : 'Модель вивантажено, відеопам’ять звільнено.'); host.refreshPing(); },
        function (err) { setBusy(false); msg(err, true); });
    }, function (e) { setBusy(false); msg(e.message, true); });
  }

  // Значки ⓘ: власна підказка замість рідної браузерної (title). Показується під значком (або над ним, якщо внизу нема місця), не виходить за екран,
  // відкривається наведенням (лише на ПК), фокусом з клавіатури й кліком/дотиком, закривається кліком поза нею, Esc, прокруткою до зникнення значка.
  function initPops() {
    var pops = [], hoverOk = window.matchMedia && window.matchMedia('(hover: hover)').matches;
    function closeAll(except) { pops.forEach(function (o) { if (o !== except) o.close(); }); }
    document.querySelectorAll('#vTagger .tg-info').forEach(function (w, n) {
      var ib = w.querySelector('.tg-i'), pop = w.querySelector('.tg-pop'), pinned = false, timer = 0;
      if (!pop.id) pop.id = 'tgPop' + n; ib.setAttribute('aria-controls', pop.id); pop.setAttribute('role', 'note');
      var place = function () {
        var r = ib.getBoundingClientRect(), vw = document.documentElement.clientWidth, vh = window.innerHeight;
        if (r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw) return o.close();   // значок прокрутили за екран
        var p = popPos(r, { w: pop.offsetWidth, h: pop.offsetHeight }, vw, vh);
        pop.style.left = p.left + 'px'; pop.style.top = p.top + 'px'; pop.style.setProperty('--ax', p.ax + 'px'); pop.classList.toggle('up', p.up);
      };
      var show = function (v) {
        clearTimeout(timer); if (v === !pop.hidden) return; if (v) closeAll(o);
        pop.hidden = !v; ib.setAttribute('aria-expanded', v ? 'true' : 'false'); if (v) place(); else pinned = false;
      };
      var later = function (v, ms) { clearTimeout(timer); timer = setTimeout(function () { show(v); }, ms); };
      var o = { pop: pop, w: w, place: place, close: function () { show(false); }, open: function () { return !pop.hidden; } };
      pops.push(o);
      ib.addEventListener('click', function (e) { e.preventDefault(); if (pinned) { show(false); return; } pinned = true; show(true); });
      if (hoverOk) { w.addEventListener('mouseenter', function () { if (pop.hidden) later(true, 120); else clearTimeout(timer); }); w.addEventListener('mouseleave', function () { if (!pinned) later(false, 180); }); }
      ib.addEventListener('focus', function () { var kb = true; try { kb = ib.matches(':focus-visible'); } catch (e) { /* старий браузер: показуємо */ } if (kb) show(true); });
      ib.addEventListener('blur', function () { if (!pinned && !w.matches(':hover')) later(false, 120); });
    });
    // клік або дотик поза підказкою закриває її (pointerdown, бо на iOS click по порожньому місцю до document не доходить)
    document.addEventListener('pointerdown', function (e) { pops.forEach(function (o) { if (o.open() && !o.w.contains(e.target)) o.close(); }); });
    document.addEventListener('keydown', function (e) { if (e.key !== 'Escape') return; pops.forEach(function (o) { if (o.open()) { o.close(); o.w.querySelector('.tg-i').focus(); } }); });
    var again = function () { pops.forEach(function (o) { if (o.open()) o.place(); }); };
    window.addEventListener('resize', again); window.addEventListener('scroll', again, { capture: true, passive: true });
  }
  window.SDTagger = {
    onPing: function (p) { lastPing = p; if (host && $('tgStatus')) renderStatus(); },
    show: function () { if (!host) return; recent(); renderStatus(); },
    init: function (h) {
      host = h; S = Object.assign({}, DEF); try { Object.assign(S, JSON.parse(localStorage.getItem('sd_tag') || '{}')); } catch (e) { /* не критично */ }
      if (!MODELS.some(function (m) { return m.key === S.model; })) S.model = DEF.model;
      Object.assign(S, thrLoad(S));
      if (!Array.isArray(S.banList) || S.banList.some(function (t) { return typeof t !== 'string'; })) S.banList = null;
      renderModels(); drawBan();
      $('tgBanAdd').addEventListener('click', addBan); $('tgBanIn').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addBan(); } });
      $('tgBanReset').addEventListener('click', function () { setBan(window.SDBanned.LIST.slice()); host.toast('Повернуто стандартний список (' + window.SDBanned.LIST.length + ')'); });
      $('tgThr').addEventListener('input', function () { setThr(+this.value); save(); sync(); });
      $('tgThrN').addEventListener('change', function () { var v = parseFloat(String(this.value).replace(',', '.')); if (isNaN(v)) v = S.threshold; setThr(Math.round(Math.min(0.95, Math.max(0.05, v)) * 100) / 100); save(); sync(); });
      $('tgThrRec').addEventListener('click', function () { setThr(modelBy(S.model).rec); save(); sync(); });
      $('tgBanned').addEventListener('change', function () { S.banned = this.checked; save(); sync(); });
      $('tgSort').addEventListener('change', function () { S.sort = this.value; save(); sync(); });
      $('tgWeights').addEventListener('change', function () { S.weights = this.checked; save(); sync(); });
      $('tgEscape').addEventListener('change', function () { S.escape = this.checked; save(); sync(); });
      var pickDlg = function () { $('tgFile').click(); }; $('tgPick').addEventListener('click', pickDlg); $('tgZone').addEventListener('click', pickDlg); $('tgZone').addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickDlg(); } });
      $('tgDel').addEventListener('click', function () { choose('', ''); msg(''); });
      var rec = $('tgRecent'), step = function (d) { rec.scrollBy({ left: d * Math.max(120, rec.clientWidth * 0.8), behavior: 'smooth' }); }; $('tgRecL').addEventListener('click', function () { step(-1); }); $('tgRecR').addEventListener('click', function () { step(1); }); $('tgFile').addEventListener('change', function () { pickFile(this.files[0]); this.value = ''; });
      initPops();
      var sec = $('vTagger'), dz = $('tgDrop'), hasFiles = function (e) { return e.dataTransfer && [].indexOf.call(e.dataTransfer.types || [], 'Files') >= 0; };   // перетягування файлу на вкладку
      ['dragenter', 'dragover'].forEach(function (ev) { sec.addEventListener(ev, function (e) { if (hasFiles(e)) { e.preventDefault(); dz.classList.add('tg-over'); } }); });
      sec.addEventListener('dragleave', function (e) { if (!e.relatedTarget || !sec.contains(e.relatedTarget)) dz.classList.remove('tg-over'); });
      sec.addEventListener('drop', function (e) { dz.classList.remove('tg-over'); var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f && /^image\//.test(f.type)) { e.preventDefault(); pickFile(f); } });
      document.addEventListener('paste', function (e) {   // Ctrl+V зі скриншота, коли відкрита вкладка тегера
        var ae = document.activeElement || {}; if (sec.hidden || ae.tagName === 'TEXTAREA' || (ae.tagName === 'INPUT' && /^(text|search|number)$/.test(ae.type))) return;
        var f = e.clipboardData && e.clipboardData.files && e.clipboardData.files[0]; if (f && /^image\//.test(f.type)) { e.preventDefault(); pickFile(f); }
      });
      $('tgGo').addEventListener('click', function () { run(); }); $('tgLoad').addEventListener('click', function () { ctl('load'); }); $('tgUnload').addEventListener('click', function () { ctl('unload'); });
      $('tgCopy').addEventListener('click', function () { var t = outText(); if (!t) return host.toast('Нічого копіювати'); copyText(t, 'Теги скопійовано'); });
      $('tgReplace').addEventListener('click', function () { var t = outText(); if (!t) return host.toast('Спершу розбери зображення'); host.replace(t); });
      $('tgToPrompt').addEventListener('click', function () { var t = outText(); if (!t) return host.toast('Спершу розбери зображення'); host.insert(t); });
      try { raw = JSON.parse(localStorage.getItem('sd_tagraw') || 'null'); } catch (e) { /* не критично */ }
      if (raw && !Array.isArray(raw.tags)) raw = null;
      hist = histClean((function () { try { return JSON.parse(localStorage.getItem('sd_taghist') || '[]'); } catch (e) { return []; } })()); if (hist[0] && localStorage.getItem('sd_tagraw') && hist[0].tags.length === histTags((function () { try { return JSON.parse(localStorage.getItem('sd_tagraw')).tags; } catch (e) { return []; } })()).length) curHist = hist[0].id; drawHist();
      $('tgHistClear').addEventListener('click', function () { if (!hist.length || !window.confirm('Очистити всю історію розборів (' + hist.length + ')?')) return; hist = []; curHist = ''; saveHist(); drawHist(); host.toast('Історію очищено'); });
      drawTags([]); sync(); recent(); if (raw && shown.length) msg('Показано останній результат (збережений у браузері).');
    }
  };
})();
