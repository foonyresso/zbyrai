// Telegram-стікери: експорт (один стікер, ZIP паку), підсумок, налаштування паку (JSON).
(function () {
  var C = TGCore, R = TGRender, F = TGFrames, E = TGEncode, TG = window.TG, S = TG.S, $ = TG.$;
  var jobTok = null;
  var key = function (it) { return JSON.stringify(it.o) + $('stFmt').value; };
  var fresh = function (it) { return it.result && it.resultKey === key(it); };
  TG.fresh = fresh;

  function job(on, title, txt, frac) {
    $('job').hidden = !on; if (!on) return;
    if (title) $('jobTitle').textContent = title;
    if (txt != null) $('jobTxt').textContent = txt;
    if (frac != null) { $('jobBar').style.width = Math.round(frac * 100) + '%'; $('jobBar').parentNode.classList.remove('ind'); } else if (txt != null && frac === undefined) $('jobBar').parentNode.classList.add('ind');
  }

  // Знімає потрібну ділянку відео в полотно (довша сторона не більше 1024), щоб можна було змішувати два кадри.
  async function grab(it, t) {
    var r = TG.rectAt(it, t);
    if (it.kind === 'image') return { img: it.el, r: r };
    await F.seek(it.el, t);
    var k = Math.min(1, 1024 / Math.max(r.w, r.h)), c = R.mk(Math.max(2, Math.round(r.w * k)), Math.max(2, Math.round(r.h * k)));
    c.getContext('2d').drawImage(it.el, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
    return { img: c, r: { x: 0, y: 0, w: c.width, h: c.height } };
  }

  // Збирає готовий файл стікера: {blob, ext, ok, note}.
  async function renderItem(it, label, tok) {
    var o = it.o, s = TG.size(o), cv = R.mk(s.w, s.h);
    if (it.kind === 'image') {
      job(true, label, 'Малюю стікер…', null);
      R.compose(cv, await grab(it, 0), null, 0, o, 0);
      return E.encodeStatic(cv, $('stFmt').value);
    }
    var plan = C.framePlan(o), frames = [], alpha = false, times = [];
    plan.forEach(function (p) { times.push(p.t); if (p.w2 > 0) times.push(p.t2); });
    await F.exclusive(it, async function () {
      var map = await F.playGrab(it, times, function (t) {
        var r = TG.rectAt(it, t), k = Math.min(1, 640 / Math.max(r.w, r.h));
        return { sx: r.x, sy: r.y, sw: r.w, sh: r.h, dw: Math.max(2, Math.round(r.w * k)), dh: Math.max(2, Math.round(r.h * k)) };
      }, tok, function (d, n) { job(true, label, 'Знімаю кадри: ' + d + ' з ' + n, d / n * 0.35); });
      if (tok.stop) throw new Error('cancel');
      var lay = function (t) { var c = map.get(F.msKey(t)); return { img: c, r: { x: 0, y: 0, w: c.width, h: c.height } }; };
      for (var i = 0; i < plan.length; i++) {
        if (tok.stop) throw new Error('cancel');
        if (i % 6 === 0) { job(true, label, 'Малюю кадр ' + (i + 1) + ' з ' + plan.length, 0.35 + (i + 1) / plan.length * 0.15); await new Promise(function (r) { setTimeout(r, 0); }); }
        var p = plan[i];
        R.compose(cv, lay(p.t), p.w2 > 0 ? lay(p.t2) : null, p.w2, o, i / plan.length);
        var im = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, s.w, s.h);
        if (!alpha && E.imgHasAlpha(im)) alpha = true;
        frames.push(im);
      }
    });
    if (!TGWebm.supported()) { job(true, label, 'Підготовка рушія…', null); await TGEngine.ensure(function (f, txt) { job(true, label, txt, f == null ? null : 0.5 * f); }); }
    var res = await E.encodeVideoFit(frames, o.fps, alpha, function (txt, p) { if (txt) job(true, label, txt, null); if (p != null) job(true, null, null, 0.5 + p * 0.5); });
    return res;
  }

  function download(blob, name) {
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }
  var packName = function () { return $('packName').value.trim() || 'Мій пак'; };

  async function exportOne() {
    var it = TG.cur(); if (!it) { TG.toast('Спершу додай відео чи картинку'); return; }
    var tok = jobTok = { stop: false };
    try {
      var res = await renderItem(it, 'Стікер ' + (S.sel + 1), tok);
      it.result = res; it.resultKey = key(it); TG.renderItems(); renderSum();
      download(res.blob, C.fileName(packName(), S.sel, res.ext));
      TG.toast(res.ok ? 'Готово: ' + (res.blob.size / 1024).toFixed(0) + ' КБ' : 'Файл більший за ліміт Telegram: ' + res.note);
    } catch (e) { if (e.message !== 'cancel') TG.toast('Помилка: ' + e.message); }
    job(false);
  }

  async function exportZip() {
    if (!S.items.length) { TG.toast('У паку немає стікерів'); return; }
    var tok = jobTok = { stop: false }, entries = [], lines = [], bad = 0, t0 = Date.now();
    try {
      for (var i = 0; i < S.items.length; i++) {
        var el = (Date.now() - t0) / 1000, eta = i ? Math.round(el / i * (S.items.length - i)) : null, it = S.items[i], res = fresh(it) ? it.result : await renderItem(it, 'Стікер ' + (i + 1) + ' з ' + S.items.length + (eta != null ? ', лишилось ≈' + eta + ' с' : ''), tok);
        it.result = res; it.resultKey = key(it);
        var nm = C.fileName(packName(), i, res.ext);
        entries.push({ name: nm, blob: res.blob });
        lines.push(nm + '  ' + (it.o.emoji || '😀') + '  ' + (res.blob.size / 1024).toFixed(0) + ' КБ' + (res.ok ? '' : '  УВАГА: понад ліміт Telegram')); if (!res.ok) bad++;
      }
      var txt = 'Пак: ' + packName() + '\nСтікерів: ' + entries.length + '\n\nФайл  емодзі  розмір\n' + lines.join('\n') + '\n\nЯк завантажити: у Telegram відкрий бота @Stickers, команда /newvideo (відео-стікери) чи /newpack (статичні), далі надсилай файли по порядку й до кожного вкажи емодзі зі списку.\n';
      entries.push({ name: CFG_NAME, blob: new Blob([JSON.stringify(cfg(), null, 1)], { type: 'application/json' }) });
      entries.push({ name: 'pack.txt', blob: new Blob([txt], { type: 'text/plain;charset=utf-8' }) });
      job(true, 'Архів', 'Пакую ZIP…', null);
      var zip = await ZipCore.makeZip(entries);
      TG.renderItems(); renderSum();
      download(zip, C.safeName(packName()) + '.zip');
      TG.toast(bad ? 'ZIP готовий, але ' + bad + ' файл(ів) більші за ліміт' : 'ZIP готовий: ' + (entries.length - 2) + ' стікерів і файл налаштувань');
    } catch (e) { if (e.message !== 'cancel') TG.toast('Помилка: ' + e.message); }
    job(false);
  }

  function renderSum() {
    var box = $('sumList'); box.innerHTML = '';
    if (!S.items.length) { box.textContent = 'Стікерів ще немає.'; return; }
    S.items.forEach(function (it, i) {
      var d = document.createElement('div'), r = fresh(it) ? it.result : null;
      d.className = 'sumrow' + (r ? (r.ok ? ' ok' : ' bad') : '');
      d.textContent = (i + 1) + '. ' + it.name + ' — ' + (r ? (r.blob.size / 1024).toFixed(0) + ' КБ ' + (r.ok ? '✓' : '⚠') + (r.note ? ' (' + r.note + ')' : '') : (it.kind === 'video' ? 'відео, ще не зібрано' : 'картинка, ще не зібрано'));
      box.appendChild(d);
    });
  }

  // ---------- налаштування паку ----------
  var CFG_NAME = 'settings.tg-stickers.json';
  function cfg() { return { zbyrai: 'tg-stickers', v: 2, pack: packName(), items: S.items.map(function (it) { return { name: it.name, size: it.file ? it.file.size : null, kind: it.kind, o: it.o }; }) }; }
  var pending = [];
  function norm(o, it) { var r = Object.assign(C.defaults(), o); if (it.kind === 'video') Object.assign(r, C.fitClip(r, it.dur)); return r; }

  // Зіставляє щойно доданий файл із записами налаштувань, що чекають: ім'я+розмір, потім ім'я, потім унікальний розмір. Повертає додаткові стікери (дублі з того ж файлу).
  TG.applyPending = function (it) {
    if (!pending.length) return [];
    var size = it.file.size, c = pending.filter(function (e) { return e.name === it.name && (e.size == null || e.size === size); });
    if (!c.length) c = pending.filter(function (e) { return e.name === it.name; });
    if (!c.length) { var bs = pending.filter(function (e) { return e.size === size; }); if (bs.length === 1) c = bs; }
    if (!c.length) return [];
    pending = pending.filter(function (e) { return c.indexOf(e) < 0; });
    it.o = norm(c[0].o, it);
    var extra = c.slice(1).map(function (e) { return TG.cloneItem(it, norm(e.o, it)); });
    renderPend(); return extra;
  };

  function applyCfg(j) {
    if (!j || j.zbyrai !== 'tg-stickers') throw new Error('це не файл налаштувань Telegram-стікерів');
    if (j.pack) { $('packName').value = j.pack; try { localStorage.setItem('tg_pack', j.pack); } catch (e) { /* не критично */ } }
    pending = (j.items || []).map(function (e) { return { name: e.name, size: e.size == null ? null : e.size, kind: e.kind, o: e.o }; });
    var total = pending.length, existing = S.items.slice(), extras = [];
    existing.forEach(function (it) { var ex = TG.applyPending(it); if (ex.length) extras.push([it, ex]); });
    extras.forEach(function (p) { S.items.splice(S.items.indexOf(p[0]) + 1, 0); p[1].forEach(function (x, k) { S.items.splice(S.items.indexOf(p[0]) + 1 + k, 0, x); }); });
    TG.select(Math.max(0, Math.min(S.sel, S.items.length - 1)));
    renderPend();
    return { total: total, left: pending.length };
  }

  function renderPend() {
    var box = $('pendBox'); if (!box) return; box.innerHTML = '';
    if (!pending.length) { box.hidden = true; return; }
    box.hidden = false;
    var h = document.createElement('div'); h.className = 'hint'; h.textContent = 'З файлу налаштувань чекають файлів (' + pending.length + '). Додай ці вихідні файли, і налаштування застосуються самі:'; box.appendChild(h);
    pending.forEach(function (e) {
      var d = document.createElement('div'); d.className = 'sumrow bad';
      d.textContent = e.name + (e.size ? ' (' + Math.round(e.size / 1024) + ' КБ)' : '') + ' ';
      var b = document.createElement('button'); b.textContent = 'Взяти для вибраного'; b.title = 'Вручну: застосувати ці налаштування до вибраного стікера (якщо файл перейменовано чи змінився)';
      b.addEventListener('click', function () { var it = TG.cur(); if (!it) { TG.toast('Спершу вибери стікер'); return; } it.o = norm(e.o, it); pending.splice(pending.indexOf(e), 1); TG.select(S.sel); renderPend(); });
      d.appendChild(b); box.appendChild(d);
    });
    var c = document.createElement('button'); c.textContent = 'Відкинути список'; c.title = 'Забути записи, що чекають файлів'; c.addEventListener('click', function () { pending = []; renderPend(); }); box.appendChild(c);
  }

  document.addEventListener('DOMContentLoaded', function () {
    $('btnOne').addEventListener('click', exportOne); $('btnExport2').addEventListener('click', exportOne);
    $('btnZip').addEventListener('click', exportZip); $('btnZip2').addEventListener('click', exportZip);
    $('jobCancel').addEventListener('click', function () { if (jobTok) jobTok.stop = true; TGEngine.cancel(); job(false); });
    $('btnCopyCfg').addEventListener('click', function () { navigator.clipboard.writeText(JSON.stringify(cfg(), null, 1)).then(function () { TG.toast('Налаштування скопійовано'); }, function () { TG.toast('Не вдалося скопіювати'); }); });
    $('btnSaveCfg').addEventListener('click', function () { download(new Blob([JSON.stringify(cfg(), null, 1)], { type: 'application/json' }), C.safeName(packName()) + '.tg-stickers.json'); });
    $('btnLoadCfg').addEventListener('click', function () { $('fileCfg').click(); });
    $('fileCfg').addEventListener('change', function (e) {
      var f = e.target.files[0]; e.target.value = ''; if (!f) return;
      f.text().then(function (t) { var r = applyCfg(JSON.parse(t)); TG.toast(r.left ? 'Застосовано ' + (r.total - r.left) + ' з ' + r.total + '. Додай ще файли: ' + r.left + ' чекають (див. меню «Пак»)' : 'Налаштування застосовано до всіх ' + r.total + ' стікерів'); }).catch(function (err) { TG.toast('Імпорт: ' + err.message); });
    });
    $('stFmt').addEventListener('change', function () { TG.renderItems(); renderSum(); });
  });
  TG.hooks.push(function (what) { if (what === 'select' || what === 'panel') { renderSum(); renderPend(); } });
})();
