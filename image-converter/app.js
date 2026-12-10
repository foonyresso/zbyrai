// Конвертер зображень: інтерфейс (пачка фото, сітка кадрів, меню, обробка у воркерах, ZIP, JSON). Логіка — у convert-core.js, малювання — у convert-render.js.
(function () {
  var C = window.ConvertCore, Z = window.ZipCore, $ = function (id) { return document.getElementById(id); };
  var LS = 'ic_';
  var st = JSON.parse(JSON.stringify(C.DEFAULTS));
  st.thumb = 220; st.crops = {}; st.tiles = []; st.sel = null; st.busy = false; st.stop = false;
  st.up = window.UpCore.clean(null); st.upo = {}; // апскейл: налаштування партії й власні налаштування фото за іменем (див. app-up.js)
  var avail = {}, native = { webp: true, avif: true };
  Object.keys(C.FORMATS).forEach(function (k) { avail[k] = true; });
  var pool = window.ConvertPool.create(Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1)));
  var seq = 0;

  function save() { try { localStorage.setItem(LS + 'cfg', JSON.stringify(cfgOnly())); } catch (e) {} }
  function cfgOnly() { var o = {}; Object.keys(C.DEFAULTS).forEach(function (k) { o[k] = st[k]; }); o.thumb = st.thumb; o.up = st.up; return o; }
  function optsOf(fmt) { return C.cleanOpts(fmt, st.opt[fmt]); }
  function applyCfg(s) {
    if (!s) return;
    if (C.FORMATS[s.fmt]) st.fmt = s.fmt;
    if (s.q) Object.keys(st.q).forEach(function (k) { if (+s.q[k] > 0) st.q[k] = C.clamp(+s.q[k] | 0, 1, 100); });
    st.maxKB = C.clamp(+s.maxKB || 0, 0, 50000);
    if (/^#[0-9a-f]{6}$/i.test(s.bg)) st.bg = s.bg;
    if (C.RATIOS.some(function (r) { return r[0] === s.ratio; })) st.ratio = s.ratio;
    st.ca = C.clamp(+s.ca || 16, 1, 100); st.cb = C.clamp(+s.cb || 9, 1, 100);
    st.w = C.clamp(+s.w || 1920, 16, 12000); st.maxSide = C.clamp(+s.maxSide || 0, 0, 12000);
    st.noUp = s.noUp !== false; st.suffix = typeof s.suffix === 'string' ? s.suffix.slice(0, 20) : st.suffix;
    if (+s.thumb) st.thumb = C.clamp(+s.thumb, 120, 420);
    if (s.up && typeof s.up === 'object') st.up = window.UpCore.clean(s.up);
    st.opt = {}; Object.keys(C.FORMATS).forEach(function (k) { if (C.FORMATS[k].options) st.opt[k] = C.cleanOpts(k, s.opt && s.opt[k]); });
  }
  try { applyCfg(JSON.parse(localStorage.getItem(LS + 'cfg') || 'null')); } catch (e) {}
  Object.keys(C.FORMATS).forEach(function (k) { if (C.FORMATS[k].options && !st.opt[k]) st.opt[k] = C.optDefaults(k); });

  var toastT;
  function toast(t) { var el = $('toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(function () { el.classList.remove('on'); }, 1800); }

  // ---- меню ----
  // меню-іконки й довідка «i»: спільний кіт zb-ui.js

  // ---- завдання для фото ----
  function aspect(t) { return t.iw / t.ih; }
  function frameR(t) { return C.frameAspect(st, aspect(t)); }
  function jobFor(t) {
    var F = C.FORMATS[st.fmt], r = frameR(t), c = C.cropRect(t.iw, t.ih, r, t.z, t.fx, t.fy), o = C.outSize(st, r, c.sw, c.sh), op = optsOf(st.fmt);
    var lossy = curLossy();
    var j = { sx: c.sx, sy: c.sy, sw: c.sw, sh: c.sh, w: o.w, h: o.h, type: F.mime, lossy: lossy, quality: (st.q[st.fmt] || 80) / 100, maxBytes: lossy ? st.maxKB * 1024 : 0, bg: st.bg, alpha: curAlpha(), page: t.page || 0 };
    var uj = window.UpUI && window.UpUI.jobUp(t, o); if (uj) j.up = uj;
    if (F.codec) j.codec = { id: F.codec, opts: op };
    else if (F.fallback && native[st.fmt] === false) j.codec = { id: F.fallback, opts: {} };
    return j;
  }
  function curAlpha() { return C.alphaOf(st.fmt, optsOf(st.fmt)); }
  function curLossy() { return C.FORMATS[st.fmt].lossy && !optsOf(st.fmt).lossless; }
  function curExt() { return C.extFor(st.fmt, optsOf(st.fmt)); }
  function keyOf(job) { return JSON.stringify(job); }

  // ---- картка фото ----
  function frameStyle(t) {
    var r = frameR(t), c = C.cropRect(t.iw, t.ih, r, t.z, t.fx, t.fy);
    t.frame.style.aspectRatio = String(r);
    var im = t.img.style;
    im.width = (100 / c.vw) + '%'; im.height = (100 / c.vh) + '%';
    im.left = (-c.left * 100 / c.vw) + '%'; im.top = (-c.top * 100 / c.vh) + '%';
  }
  function capText(t) {
    var o = C.outSize(st, frameR(t), C.cropRect(t.iw, t.ih, frameR(t), t.z, t.fx, t.fy).sw, C.cropRect(t.iw, t.ih, frameR(t), t.z, t.fx, t.fy).sh);
    var fd = window.UpUI ? window.UpUI.finalDims(t, o.w, o.h) : null, big = fd && fd.tooBig;
    t.szEl.textContent = t.iw + '×' + t.ih + ' · ' + C.fmtBytes(t.file.size) + ' → ' + (fd && fd.k > 1 ? fd.w + '×' + fd.h + ' (×' + +fd.k.toFixed(2) + ')' : o.w + '×' + o.h);
    var ok = t.res && t.res.key === keyOf(jobFor(t));
    if (ok) {
      t.resEl.textContent = C.fmtBytes(t.res.blob.size) + ' (' + (C.saving(t.file.size, t.res.blob.size) >= 0 ? '−' : '+') + Math.abs(C.saving(t.file.size, t.res.blob.size)) + '%)' + (t.res.over ? ' · вище ліміту' : '') + (t.res.used ? ' · ' + t.res.used : '') + (t.res.note ? ' · ' + t.res.note : '');
      t.resEl.className = 'res' + (t.res.over || t.res.blob.size > t.file.size && !(fd && fd.k > 1) ? ' bad' : '');
    } else if (t.prog) { t.resEl.textContent = t.prog; t.resEl.className = 'res'; }
    else if (big) { t.resEl.textContent = 'завелике: зменш кратність'; t.resEl.className = 'res bad'; }
    else { t.resEl.textContent = t.res ? 'застаріло, перерахуй' : ''; t.resEl.className = 'res'; }
  }
  function refreshTile(t) { frameStyle(t); capText(t); }
  function refreshAll() { st.tiles.forEach(refreshTile); summary(); }

  function buildCard(t) {
    var d = document.createElement('div'); d.className = 'card'; d.style.animationDelay = Math.min(300, (seq++ % 12) * 25) + 'ms';
    d.innerHTML = '<button class="del" title="Прибрати це фото зі списку">×</button><div class="frame" title="Перетягни, щоб посунути кадр; колесо мишки наближає; подвійний клік скидає кадр"><img alt=""></div><div class="cap"><span class="nm"></span><span class="sz"></span><span class="res"></span></div>';
    t.el = d; t.frame = d.querySelector('.frame'); t.img = d.querySelector('img'); t.szEl = d.querySelector('.sz'); t.resEl = d.querySelector('.res');
    d.querySelector('.nm').textContent = t.name; d.querySelector('.nm').title = t.name;
    t.img.src = t.url;
    d.querySelector('.del').onclick = function (e) { e.stopPropagation(); removeTile(t); };
    d.onclick = function () { select(t); };
    var drag = null;
    t.frame.addEventListener('pointerdown', function (e) {
      select(t); var r = frameR(t), c = C.cropRect(t.iw, t.ih, r, t.z, t.fx, t.fy), b = t.frame.getBoundingClientRect();
      drag = { x: e.clientX, y: e.clientY, fx: t.fx, fy: t.fy, c: c, w: b.width, h: b.height };
      t.frame.setPointerCapture(e.pointerId); t.frame.classList.add('drag');
    });
    t.frame.addEventListener('pointermove', function (e) {
      if (!drag) return;
      // зсув у частках оригіналу: екранні пікселі рамки відповідають видимій частці vw/vh
      var dl = -(e.clientX - drag.x) / drag.w * drag.c.vw, dt = -(e.clientY - drag.y) / drag.h * drag.c.vh;
      var fl = 1 - drag.c.vw, ft = 1 - drag.c.vh;
      if (fl > 0.0005) t.fx = C.clamp(drag.fx + dl / fl, 0, 1);
      if (ft > 0.0005) t.fy = C.clamp(drag.fy + dt / ft, 0, 1);
      refreshTile(t); syncSel(); summary();
    });
    var end = function () { drag = null; t.frame.classList.remove('drag'); };
    t.frame.addEventListener('pointerup', end); t.frame.addEventListener('pointercancel', end);
    t.frame.addEventListener('dblclick', function () { t.z = 1; t.fx = t.fy = 0.5; refreshTile(t); syncSel(); summary(); });
    t.frame.addEventListener('wheel', function (e) { e.preventDefault(); select(t); t.z = C.clamp(t.z * (e.deltaY < 0 ? 1.08 : 1 / 1.08), 1, 5); refreshTile(t); syncSel(); summary(); }, { passive: false });
    refreshTile(t);
    var nx = null; for (var i = 0; i < st.tiles.length; i++) if (st.tiles[i].ord > t.ord && st.tiles[i].el) { nx = st.tiles[i].el; break; }
    $('grid').insertBefore(d, nx);
  }

  function select(t) {
    if (st.sel && st.sel.el) st.sel.el.classList.remove('sel');
    st.sel = t; if (t) t.el.classList.add('sel');
    syncSel(); if (window.UpUI) window.UpUI.sync();
  }
  function syncSel() {
    var t = st.sel; $('noSel').hidden = !!t; $('selCtls').hidden = !t;
    if (!t) return;
    $('selZ').value = t.z; $('zV').textContent = '×' + t.z.toFixed(2); $('selFx').value = Math.round(t.fx * 100); $('selFy').value = Math.round(t.fy * 100);
    var o = jobFor(t); $('selInfo').textContent = t.name + ': ' + t.iw + '×' + t.ih + ' → ' + o.w + '×' + o.h + ' px';
  }
  function removeTile(t) {
    var i = st.tiles.indexOf(t); if (i < 0) return;
    st.tiles.splice(i, 1); t.el.remove(); try { URL.revokeObjectURL(t.url); } catch (e) {}
    if (st.sel === t) { st.sel = null; syncSel(); }
    summary();
  }

  $('selZ').oninput = function () { var t = st.sel; if (!t) return; t.z = +this.value; refreshTile(t); syncSel(); summary(); };
  $('selFx').oninput = function () { var t = st.sel; if (!t) return; t.fx = this.value / 100; refreshTile(t); syncSel(); summary(); };
  $('selFy').oninput = function () { var t = st.sel; if (!t) return; t.fy = this.value / 100; refreshTile(t); syncSel(); summary(); };
  $('selCrop').onclick = function () { var t = st.sel; if (!t) return; t.z = 1; t.fx = t.fy = 0.5; refreshTile(t); syncSel(); summary(); };
  $('selDel').onclick = function () { if (st.sel) removeTile(st.sel); };
  $('selAll').onclick = function () { var s = st.sel; if (!s) return; st.tiles.forEach(function (t) { t.z = s.z; t.fx = s.fx; t.fy = s.fy; }); refreshAll(); toast('Кадр застосовано до всіх'); };
  $('btnResetAll').onclick = function () { st.tiles.forEach(function (t) { t.z = 1; t.fx = t.fy = 0.5; }); refreshAll(); syncSel(); };
  $('btnClear').onclick = function () { st.stop = true; pool.clear(); st.tiles.forEach(function (t) { try { URL.revokeObjectURL(t.url); } catch (e) {} }); st.tiles = []; $('grid').innerHTML = ''; select(null); summary(); };
  document.addEventListener('keydown', function (e) { if (e.key === 'Delete' && st.sel && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) removeTile(st.sel); });

  // ---- підсумок ----
  function summary() {
    var n = st.tiles.length, before = 0, after = 0, done = 0;
    st.tiles.forEach(function (t) { before += t.file.size; if (t.res && t.res.key === keyOf(jobFor(t))) { after += t.res.blob.size; done++; } });
    var s = 'Фото: ' + n;
    if (n) s += ' · ' + C.fmtBytes(before);
    if (n && done === n) s += ' → ' + C.fmtBytes(after) + ' (' + (after <= before ? '−' : '+') + Math.abs(C.saving(before, after)) + '%)';
    else if (done) s += ' · пораховано ' + done + ' з ' + n;
    $('count').textContent = s; $('empty').hidden = n > 0 || loading > 0; syncSel();
    st.tiles.forEach(capText);
  }

  // ---- додавання фото: мініатюри з'являються по одній ----
  var loading = 0, ord = 0;
  function insertSorted(t) { var i = st.tiles.length; while (i > 0 && st.tiles[i - 1].ord > t.ord) i--; st.tiles.splice(i, 0, t); }
  function pageName(f, p, total) { if (total <= 1) return f.name; var m = /^(.*?)(\.[^.\/\\]+)?$/.exec(f.name); return m[1] + ' (стор. ' + (p + 1) + ')' + (m[2] || ''); }
  function addTile(t) {
    var cr = st.crops[t.name]; if (cr) { t.z = cr.z; t.fx = cr.fx; t.fy = cr.fy; }
    if (st.upo[t.name]) t.upo = window.UpCore.clean(st.upo[t.name]);
    insertSorted(t); buildCard(t); if (window.UpUI) window.UpUI.classify(t);
  }
  // SVG браузер читає лише на сторінці: перетворюємо на PNG потрібного розміру (довга сторона щонайменше 2048 px, щоб лишалась різкість).
  async function rasterizeSvg(f) {
    var doc = new DOMParser().parseFromString(await f.text(), 'image/svg+xml'), el = doc.documentElement;
    if (!el || el.nodeName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) throw new Error('SVG пошкоджено або не схожий на SVG');
    function len(v) { var n = parseFloat(v); return isFinite(n) && !/%/.test(v || '') ? n : 0; }
    var w = len(el.getAttribute('width')), h = len(el.getAttribute('height')), vb = (el.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    var hasVb = vb.length === 4 && vb.every(isFinite) && vb[2] > 0 && vb[3] > 0;
    if ((!w || !h) && hasVb) { w = vb[2]; h = vb[3]; }
    if (!w || !h) { w = 300; h = 150; }
    if (!hasVb) el.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    var k = Math.min(8192 / Math.max(w, h), Math.max(1, 2048 / Math.max(w, h))), W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
    el.setAttribute('width', W); el.setAttribute('height', H);
    var url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(el)], { type: 'image/svg+xml' }));
    try {
      var img = new Image(); img.src = url; await img.decode();
      var c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d').drawImage(img, 0, 0, W, H);
      var blob = await new Promise(function (r) { c.toBlob(r, 'image/png'); });
      if (!blob) throw new Error('SVG: не вдалося намалювати');
      return new File([blob], f.name, { type: 'image/png' });
    } finally { URL.revokeObjectURL(url); }
  }
  function prep(f) { return /\.svg$/i.test(f.name) || f.type === 'image/svg+xml' ? rasterizeSvg(f) : Promise.resolve(f); }
  async function addFiles(files) {
    var list = Array.prototype.filter.call(files, function (f) { return C.isImageName(f.name) || /^image\//.test(f.type); });
    if (!list.length) return toast('Потрібні файли-картинки');
    loading += list.length; $('empty').hidden = true;
    var bad = 0, idx = 0, base = ord, firstErr = '', extra = []; ord += list.length * 1000;
    async function one(f, my, page, total) {
      var th = await pool.thumb(f, page);
      var t = { ord: base + my * 1000 + page, file: f, page: page, name: pageName(f, page, total), iw: th.iw, ih: th.ih, url: URL.createObjectURL(th.blob), z: 1, fx: 0.5, fy: 0.5, res: null };
      addTile(t); return th.pages;
    }
    async function worker() {
      while (idx < list.length) {
        var my = idx++, f = list[my];
        try {
          f = await prep(f);
          var pages = await one(f, my, 0, 1);
          if (pages > 1) {
            // багатосторінковий файл: перша сторінка вже додана (з іменем без номера), перейменовуємо й додаємо решту
            var t0 = st.tiles.filter(function (t) { return t.file === f && t.page === 0; })[0];
            if (t0) { t0.name = pageName(f, 0, pages); t0.el.querySelector('.nm').textContent = t0.name; t0.el.querySelector('.nm').title = t0.name; }
            loading += pages - 1; $('empty').hidden = true;
            for (var p = 1; p < pages; p++) {
              try { await one(f, my, p, pages); } catch (e) { bad++; if (!firstErr) firstErr = e.message; }
              loading--; summary();
              await new Promise(function (r) { setTimeout(r, 10); });
            }
          }
        } catch (e) { bad++; if (!firstErr) firstErr = (f.name + ': ' + (e && e.message || e)); }
        loading--; summary();
        await new Promise(function (r) { setTimeout(r, 30); });
      }
    }
    await Promise.all([worker(), worker(), worker()]);
    if (bad) toast('Не вдалося прочитати: ' + bad + '. ' + firstErr);
    summary();
  }
  $('btnAdd').onclick = function () { $('fileImg').click(); };
  $('fileImg').onchange = function () { addFiles(this.files); this.value = ''; };
  var drop = $('drop');
  ['dragenter', 'dragover'].forEach(function (e) { drop.addEventListener(e, function (ev) { ev.preventDefault(); drop.classList.add('over'); }); });
  ['dragleave', 'drop'].forEach(function (e) { drop.addEventListener(e, function (ev) { ev.preventDefault(); drop.classList.remove('over'); }); });
  drop.addEventListener('drop', function (ev) { if (ev.dataTransfer && ev.dataTransfer.files.length) addFiles(ev.dataTransfer.files); });

  // ---- налаштування ----
  var seg = $('fmtSeg');
  Object.keys(C.FORMATS).forEach(function (k) {
    var b = document.createElement('button'); b.dataset.fmt = k; b.textContent = C.FORMATS[k].label; b.title = 'Формат ' + C.FORMATS[k].label + ': ' + C.FORMATS[k].note;
    b.onclick = function () { st.fmt = k; syncUI(); save(); refreshAll(); };
    seg.appendChild(b);
  });
  var qp = $('qPresets');
  ['Мала вага', 'Рекомендовано', 'Максимум'].forEach(function (nm, i) {
    var b = document.createElement('button'); b.textContent = nm; b.dataset.i = i; b.title = i === 1 ? 'Збалансована якість: майже не видно різниці, файл значно менший' : i === 0 ? 'Найменший файл, видно легке погіршення' : 'Найкраща якість, файл більший';
    b.onclick = function () { var F = C.FORMATS[st.fmt]; if (F.q.length) st.q[st.fmt] = F.q[i]; syncUI(); save(); refreshAll(); };
    qp.appendChild(b);
  });
  var rs = $('ratio');
  C.RATIOS.forEach(function (r) { var o = document.createElement('option'); o.value = r[0]; o.textContent = r[1]; rs.appendChild(o); });
  var qk = $('quick');
  [3840, 2560, 1920, 1280, 1024, 512].forEach(function (v) {
    var b = document.createElement('button'); b.textContent = v; b.dataset.v = v; b.title = 'Поставити ' + v + ' px';
    b.onclick = function () { if (st.ratio === 'orig') st.maxSide = v; else st.w = v; syncUI(); save(); refreshAll(); };
    qk.appendChild(b);
  });
  // Налаштування формату (стиснення, глибина тощо) малюються за описом FORMATS[..].options; перебудова лише при зміні формату.
  var optFmt = null;
  function renderOpts() {
    var F = C.FORMATS[st.fmt], box = $('optBox'), cur = optsOf(st.fmt);
    if (optFmt !== st.fmt) {
      optFmt = st.fmt; box.innerHTML = '';
      (F.options || []).forEach(function (d) {
        var l = document.createElement('label'), id = 'opt_' + d.key; l.title = d.hint || ''; l.dataset.key = d.key;
        if (d.type === 'check') {
          l.className = 'row'; l.innerHTML = '<input type="checkbox" id="' + id + '"> <span></span>'; l.querySelector('span').textContent = d.label; l.querySelector('input').title = d.hint || '';
          l.querySelector('input').onchange = function () { st.opt[st.fmt] = Object.assign({}, optsOf(st.fmt)); st.opt[st.fmt][d.key] = this.checked; syncUI(); save(); refreshAll(); };
        } else if (d.type === 'num') {
          l.innerHTML = '<span></span><input type="number" id="' + id + '">'; l.querySelector('span').textContent = d.label;
          var inp = l.querySelector('input'); inp.min = d.min; inp.max = d.max; inp.step = d.step || 1; inp.title = d.hint || '';
          inp.onchange = function () { st.opt[st.fmt] = Object.assign({}, optsOf(st.fmt)); st.opt[st.fmt][d.key] = +this.value; st.opt[st.fmt] = C.cleanOpts(st.fmt, st.opt[st.fmt]); syncUI(); save(); refreshAll(); };
        } else {
          l.innerHTML = '<span></span><select id="' + id + '"></select>'; l.querySelector('span').textContent = d.label;
          var sel = l.querySelector('select'); sel.title = d.hint || '';
          d.choices.forEach(function (c) { var o = document.createElement('option'); o.value = c[0]; o.textContent = c[1]; sel.appendChild(o); });
          sel.onchange = function () { st.opt[st.fmt] = Object.assign({}, optsOf(st.fmt)); st.opt[st.fmt][d.key] = this.value; syncUI(); save(); refreshAll(); };
        }
        box.appendChild(l);
      });
    }
    box.hidden = !(F.options && F.options.length);
    (F.options || []).forEach(function (d) { var el = $('opt_' + d.key); if (!el) return; if (d.type === 'check') el.checked = !!cur[d.key]; else el.value = cur[d.key]; });
    $('mergeInfo').hidden = !mergeOn();
  }
  function mergeOn() { var F = C.FORMATS[st.fmt]; return !!(F.merge && optsOf(st.fmt).multi); }
  function ratioNow() { return st.ratio === 'orig' ? 1 : C.frameAspect(st, 1); }
  function syncUI() {
    var F = C.FORMATS[st.fmt];
    seg.querySelectorAll('button').forEach(function (b) { var k = b.dataset.fmt; b.classList.toggle('on', k === st.fmt); b.disabled = !avail[k]; if (!avail[k]) b.title = C.FORMATS[k].label + ': цей браузер не вміє зберігати такий формат'; });
    $('fmtNote').textContent = F.note;
    $('qBox').hidden = !curLossy(); $('bgBox').hidden = curAlpha(); renderOpts();
    $('q').value = st.q[st.fmt] || 80; $('qV').textContent = st.q[st.fmt] || '';
    qp.querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', F.q[+b.dataset.i] === st.q[st.fmt]); });
    $('maxKB').value = st.maxKB; $('bg').value = st.bg; $('suffix').value = st.suffix;
    var ex = C.outName('фото.png', st.suffix, curExt(), {}); $('nameEx').textContent = 'Приклад: фото.png → ' + ex;
    rs.value = st.ratio; $('customRatio').hidden = st.ratio !== 'custom'; $('ca').value = st.ca; $('cb').value = st.cb;
    var orig = st.ratio === 'orig'; $('fixedSize').hidden = orig; $('origSize').hidden = !orig;
    $('w').value = st.w; $('h').value = C.heightFor(st.w, ratioNow()); $('maxSide').value = st.maxSide;
    qk.querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', +b.dataset.v === (orig ? st.maxSide : st.w)); });
    $('noUp').checked = st.noUp;
    $('sizeInfo').textContent = orig ? (st.maxSide ? 'Довга сторона кожного фото стане не більшою за ' + st.maxSide + ' px, пропорції лишаються.' : 'Розмір у пікселях не змінюється (лише формат).') : 'Усі картинки будуть ' + st.w + '×' + C.heightFor(st.w, ratioNow()) + ' px; що не вміщується, обрізається кадром, який можна посунути на фото.';
    $('grid').style.setProperty('--th', st.thumb + 'px'); $('thumb').value = st.thumb;
    if (window.UpUI) window.UpUI.sync();
  }
  $('q').oninput = function () { st.q[st.fmt] = +this.value; syncUI(); save(); refreshAll(); };
  $('maxKB').onchange = function () { st.maxKB = C.clamp(+this.value || 0, 0, 50000); syncUI(); save(); refreshAll(); };
  $('bg').oninput = function () { st.bg = this.value; save(); refreshAll(); };
  $('suffix').oninput = function () { st.suffix = this.value.replace(/[\\\/:*?"<>|]+/g, ''); $('nameEx').textContent = 'Приклад: фото.png → ' + C.outName('фото.png', st.suffix, curExt(), {}); save(); };
  rs.onchange = function () { st.ratio = rs.value; syncUI(); save(); refreshAll(); };
  $('ca').onchange = function () { st.ca = C.clamp(+this.value || 1, 1, 100); syncUI(); save(); refreshAll(); };
  $('cb').onchange = function () { st.cb = C.clamp(+this.value || 1, 1, 100); syncUI(); save(); refreshAll(); };
  $('w').onchange = function () { st.w = C.clamp(+this.value || st.w, 16, 12000); syncUI(); save(); refreshAll(); };
  $('h').onchange = function () { st.w = C.clamp(C.widthFor(+this.value || 16, ratioNow()), 16, 12000); syncUI(); save(); refreshAll(); };
  $('maxSide').onchange = function () { st.maxSide = C.clamp(+this.value || 0, 0, 12000); syncUI(); save(); refreshAll(); };
  $('noUp').onchange = function () { st.noUp = this.checked; save(); refreshAll(); };
  $('thumb').oninput = function () { st.thumb = +this.value; $('grid').style.setProperty('--th', st.thumb + 'px'); save(); };

  // ---- обробка ----
  async function runTiles(tiles) {
    if (st.busy) return false;
    st.busy = true; st.stop = false;
    var todo = tiles.filter(function (t) { return !(t.res && t.res.key === keyOf(jobFor(t))); }), done = 0, fail = 0, idx = 0;
    var btn = $('btnCalc'); btn.textContent = 'Стоп';
    async function lane() {
      while (idx < todo.length && !st.stop) {
        var t = todo[idx++], job = jobFor(t), k = keyOf(job);
        var hk = job.up ? { onProgress: function (f, tx) { t.prog = (tx || 'Апскейл') + ' ' + Math.round(f * 100) + '%'; t.resEl.textContent = t.prog; t.resEl.className = 'res'; }, onStatus: function (tx) { t.prog = tx; t.resEl.textContent = tx; t.resEl.className = 'res'; } } : null;
        try { var r = await pool.run(t.file, job, t.page, hk); t.res = { key: k, blob: r.blob, over: r.over, used: r.used, note: r.note }; } catch (e) { if (st.stop) return; fail++; t.err = e.message; if (job.up) toast('Помилка апскейлу: ' + e.message); }
        t.prog = '';
        done++; btn.textContent = 'Стоп ' + done + '/' + todo.length; capText(t); summary();
      }
    }
    var lanes = []; for (var i = 0; i < 6; i++) lanes.push(lane());
    await Promise.all(lanes);
    st.busy = false; btn.textContent = 'Порахувати розміри';
    st.tiles.forEach(function (t) { t.prog = ''; });
    if (fail) toast('Не вдалося обробити файлів: ' + fail);
    summary();
    return !st.stop && !fail;
  }
  $('btnCalc').onclick = function () { if (st.busy) { st.stop = true; pool.clear(); return; } if (!st.tiles.length) return toast('Спершу додай фото'); runTiles(st.tiles); };

  function dl(name, blob) { var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000); }
  function ready(t) { return t.res && t.res.key === keyOf(jobFor(t)); }
  $('btnZip').onclick = async function () {
    if (!st.tiles.length) return toast('Спершу додай фото');
    if (st.busy) return toast('Зачекай, обробка триває');
    toast('Конвертую…'); await runTiles(st.tiles);
    if (st.stop || !st.tiles.every(ready)) return;
    var used = {}, ext = curExt(), F0 = C.FORMATS[st.fmt];
    if (mergeOn()) {
      toast('Збираю в один файл…');
      var one = await window.ConvertCodecs.merge(F0.mergeCodec || F0.codec, st.tiles.map(function (t) { return t.res.blob; }), optsOf(st.fmt));
      dl('zbyrai-images.' + ext, one); toast('Файл готовий: ' + st.tiles.length + ' кадр./стор.'); return;
    }
    var entries = st.tiles.map(function (t) { return { name: C.outName(t.name, st.suffix, ext, used), blob: t.res.blob }; });
    var groups = Z.splitEntries(entries);
    for (var i = 0; i < groups.length; i++) {
      var zip = await Z.makeZip(groups[i]);
      dl('zbyrai-images' + (groups.length > 1 ? '-' + (i + 1) : '') + '.zip', zip);
      if (i < groups.length - 1) await new Promise(function (r) { setTimeout(r, 800); });
    }
    toast(groups.length > 1 ? 'Архівів: ' + groups.length : 'ZIP готовий');
  };
  $('btnOne').onclick = async function () {
    var t = st.sel; if (!t) return toast('Спершу вибери фото');
    if (st.busy) return toast('Зачекай, обробка триває');
    await runTiles([t]); if (ready(t)) dl(C.outName(t.name, st.suffix, curExt(), {}), t.res.blob);
  };

  // ---- JSON ----
  // Формат версії 1: налаштування + кадри фото за іменем файлу.
  function cfgJson() {
    var o = cfgOnly(); o.app = 'image-converter'; o.v = 1;
    o.tiles = st.tiles.map(function (t) { var e = { name: t.name, z: +t.z.toFixed(3), fx: +t.fx.toFixed(3), fy: +t.fy.toFixed(3) }; if (t.upo) e.up = t.upo; return e; });
    return JSON.stringify(o, null, 2);
  }

  function doCopy() { var t = cfgJson(); (navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { toast('Налаштування скопійовано'); }, function () { var ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); toast('Налаштування скопійовано'); } catch (e) { toast('Не вдалося скопіювати'); } ta.remove(); }); }
  function importCfg(text) {
    var o; try { o = JSON.parse(text); } catch (e) { return toast('Це не схоже на JSON налаштувань'); }
    if (!o || o.app !== 'image-converter') return toast('Це не файл налаштувань конвертера');
    applyCfg(o);
    (o.tiles || []).forEach(function (c) { if (c && typeof c.name === 'string') st.crops[c.name] = { z: C.clamp(+c.z || 1, 1, 5), fx: C.clamp(+c.fx, 0, 1) || 0.5, fy: C.clamp(+c.fy, 0, 1) || 0.5 }; });
    (o.tiles || []).forEach(function (c) { if (c && typeof c.name === 'string' && c.up && typeof c.up === 'object') st.upo[c.name] = window.UpCore.clean(c.up); });
    st.tiles.forEach(function (t) { var cr = st.crops[t.name]; if (cr) { t.z = cr.z; t.fx = cr.fx; t.fy = cr.fy; } if (st.upo[t.name]) t.upo = window.UpCore.clean(st.upo[t.name]); });
    if (!avail[st.fmt]) st.fmt = 'jpeg';
    syncUI(); save(); refreshAll(); toast('Налаштування застосовано');
  }
  $('btnCopyCfg').onclick = doCopy;
  $('btnSaveCfg').onclick = function () { dl('zbyrai-image-converter.json', new Blob([cfgJson()], { type: 'application/json' })); };
  $('btnLoadCfg').onclick = function () { $('fileCfg').click(); };
  $('fileCfg').onchange = function () { var f = this.files[0]; this.value = ''; if (f) f.text().then(importCfg); };

  // ---- підтримка форматів браузером ----
  function probe(type) {
    return new Promise(function (res) {
      try { var c = document.createElement('canvas'); c.width = c.height = 2; c.toBlob(function (b) { res(!!b && b.type === type); }, type, 0.5); } catch (e) { res(false); }
    });
  }
  Promise.all([probe('image/webp'), probe('image/avif')]).then(function (r) {
    native.webp = r[0]; native.avif = r[1];
    syncUI(); refreshAll();
  });

  // апскейл: інтерфейс і налаштування в app-up.js
  if (window.UpUI) window.UpUI.init({ st: st, C: C, save: save, refreshAll: refreshAll, toast: toast, pool: pool, sel: function () { return st.sel; } });
  syncUI(); summary();
})();
