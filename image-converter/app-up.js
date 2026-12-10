// Конвертер зображень: інтерфейс апскейлу (панель «Апскейл»): налаштування партії й окремого фото, пресети, підказки за пристроєм, автовизначення стилю.
// Логіка: upscale/up-core.js; сам апскейл: upscale/up-run.js. Підключається до app.js через window.UpUI.init(ctx).
(function () {
  var U = window.UpCore, $ = function (id) { return document.getElementById(id); };
  var ctx = null, scope = 'all', caps = null, rec = null, built = false, refreshT = 0;
  var LEVELS = ['вимк.', 'слабке', 'середнє', 'сильне'];

  function st() { return ctx.st; }
  // Налаштування, що діють на показане фото чи партію (лише читання); «увімкнено» спільне для всіх.
  function view() { var t = scope === 'photo' ? ctx.sel() : null; return Object.assign({}, t && t.upo ? t.upo : st().up, { on: st().up.on }); }
  // Налаштування для запису: у режимі «Вибране фото» створює власний набір для фото.
  function edit() {
    var t = scope === 'photo' ? ctx.sel() : null;
    if (t) { if (!t.upo) t.upo = Object.assign({}, st().up); st().upo[t.name] = t.upo; return t.upo; }
    return st().up;
  }
  function changed() { ctx.save(); sync(); ctx.refreshAll(); }
  function set(k, v) { var o = edit(); o[k] = v; Object.assign(o, U.clean(o)); changed(); }

  // ---- для app.js ----
  function optsFor(t) { return Object.assign({}, t.upo || st().up, { on: st().up.on }); }
  function jobUp(t, o) {
    if (!st().up.on) return null;
    var op = optsFor(t), j = U.job(op, t.cls && t.cls.type, o.w, o.h);
    if (j) j.order = U.engineOrder(op.engine, rec);
    return j;
  }
  function finalDims(t, w, h) { return U.dims(optsFor(t), w, h); }

  // Автовизначення стилю за мініатюрою; оновлення карток пачкою, щоб не гальмувати при сотнях фото.
  function classify(t) {
    var im = new Image();
    im.onload = function () {
      try {
        var c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
        var x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0);
        t.cls = U.classify(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
      } catch (e) { t.cls = null; }
      if (st().up.on) { clearTimeout(refreshT); refreshT = setTimeout(function () { ctx.refreshAll(); sync(); }, 250); }
    };
    im.src = t.url;
  }

  // ---- побудова ----
  function opt(sel, v, text, title) { var o = document.createElement('option'); o.value = v; o.textContent = text; if (title) o.title = title; sel.appendChild(o); return o; }
  function build() {
    if (built) return; built = true;
    var sc = $('upScales');
    U.SCALES.forEach(function (k) {
      var b = document.createElement('button'); b.type = 'button'; b.dataset.k = k; b.textContent = '×' + k; b.title = 'Збільшити кожну сторону в ' + k + ' ' + (k < 5 ? 'рази' : 'разів') + (k === 3 ? ' (нейромережа Real-ESRGAN дає ×4, далі зменшується до ×3)' : k > 4 ? ' (нейромережа повторюється кількома проходами)' : '');
      b.onclick = function () { var o = edit(); o.scale = k; o.mode = 'scale'; changed(); };
      sc.appendChild(b);
    });
    var pr = $('upPreset'); opt(pr, '', 'Обрати пресет…');
    U.PRESETS.forEach(function (p) { opt(pr, p.id, p.label, p.hint); });
    pr.onchange = function () {
      var p = U.PRESETS.filter(function (x) { return x.id === pr.value; })[0]; pr.value = ''; if (!p) return;
      var o = edit(); Object.assign(o, U.clean(Object.assign({}, o, p.set), o)); $('upPresetInfo').textContent = p.label + ': ' + p.hint; changed(); ctx.toast('Пресет: ' + p.label);
    };
    var ct = $('upContent'); U.CONTENT.forEach(function (c) { opt(ct, c[0], c[1], c[2]); }); ct.onchange = function () { set('content', ct.value); };
    var pb = $('upPrio'); U.PRIOS.forEach(function (p) { var b = document.createElement('button'); b.type = 'button'; b.dataset.p = p[0]; b.textContent = p[1]; b.title = p[2]; b.onclick = function () { set('prio', p[0]); }; pb.appendChild(b); });
    var vr = $('upVariant'); opt(vr, 'auto', 'Авто (за типом і пріоритетом)', 'Сама вибере варіант під стиль картинки й пріоритет');
    Object.keys(U.GROUPS).forEach(function (g) {
      var og = document.createElement('optgroup'); og.label = U.GROUPS[g];
      U.VARIANTS.filter(function (v) { return v.group === g; }).forEach(function (v) { opt(og, v.id, v.label, v.hint); });
      vr.appendChild(og);
    });
    vr.onchange = function () { set('variant', vr.value); };
    var en = $('upEngine'); U.ENGINES.forEach(function (e) { opt(en, e[0], e[1], e[2]); }); en.onchange = function () { set('engine', en.value); };
    $('upOn').onchange = function () { st().up.on = this.checked; changed(); };
    $('upMode').onchange = function () { set('mode', this.value); };
    $('upSide').onchange = function () { set('side', +this.value); };
    $('upDenoise').oninput = function () { set('denoise', +this.value); };
    $('upDeblock').oninput = function () { set('deblock', +this.value); };
    $('upSharp').oninput = function () { set('sharp', +this.value); };
    $('upStrength').oninput = function () { set('strength', +this.value); };
    $('upCons').onchange = function () { set('cons', this.checked); };
    $('upScope').querySelectorAll('button').forEach(function (b) { b.onclick = function () { if (b.dataset.scope === 'photo' && !ctx.sel()) { ctx.toast('Спершу клікни по фото на полотні'); return; } scope = b.dataset.scope; sync(); }; });
    $('upReset').onclick = function () { var t = ctx.sel(); if (!t) return; t.upo = null; delete st().upo[t.name]; changed(); ctx.toast('Фото знову за налаштуваннями партії'); };
  }

  function stars(n) { return '●●●●●'.slice(0, n) + '○○○○○'.slice(0, 5 - n); }

  // ---- оновлення значень ----
  function sync() {
    if (!ctx) return; build();
    var t = ctx.sel(), cur = view(), up = st().up;
    if (scope === 'photo' && !t) scope = 'all';
    $('upOn').checked = !!up.on; $('upBody').style.opacity = up.on ? '' : '.55';
    $('upScope').querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', b.dataset.scope === scope); });
    $('upScopeInfo').textContent = scope === 'photo' ? (t ? 'Налаштування лише для «' + t.name + '»' + (t.upo ? ' (власні)' : ' (поки як у партії; зміни зроблять власний набір)') + '.' : '') : 'Налаштування для всієї партії' + (st().tiles.some(function (x) { return x.upo; }) ? '; фото з власними налаштуваннями не змінюються.' : '.');
    $('upReset').hidden = !(scope === 'photo' && t && t.upo);
    $('upScales').querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', cur.mode === 'scale' && +b.dataset.k === cur.scale); });
    $('upMode').value = cur.mode; $('upSideBox').hidden = cur.mode !== 'side'; $('upSide').value = cur.side;
    $('upContent').value = cur.content; $('upVariant').value = cur.variant;
    $('upPrio').querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', b.dataset.p === cur.prio); });
    $('upPrioBox').hidden = cur.variant !== 'auto';
    var cls = t && t.cls ? t.cls : null, res = U.resolve(cur, cls && cls.type), v = U.variantById(res.variant);
    var ctName = function (id) { return U.CONTENT.filter(function (c) { return c[0] === id; })[0][1]; };
    $('upAutoInfo').textContent = cur.content === 'auto' ? (t && cls ? 'Авто: схоже на «' + ctName(cls.type) + '» (кольорів ≈' + cls.colors + ', однотонних ділянок ' + cls.flat + '%, різких країв ' + cls.edges + '%). Якщо вгадало не так, обери тип вручну.' : 'Авто: стиль визначається для кожного фото окремо (кількість кольорів, однотонні ділянки, різкі краї).') : '';
    $('upVarInfo').textContent = (cur.variant === 'auto' ? 'Зараз буде: «' + v.label + '». ' : '') + v.hint + ' Швидкість ' + stars(v.speed) + ', якість ' + stars(v.quality) + '.';
    $('upDenoise').value = cur.denoise; $('upDenoiseV').textContent = LEVELS[cur.denoise];
    $('upDeblock').value = cur.deblock; $('upDeblockV').textContent = LEVELS[cur.deblock];
    $('upSharp').value = cur.sharp; $('upSharpV').textContent = cur.sharp + '%';
    $('upStrength').value = cur.strength; $('upStrengthV').textContent = cur.strength + '%';
    $('upCons').checked = !!cur.cons; $('upConsBox').hidden = res.variant !== 'cugan';
    $('upStrengthBox').hidden = !v.nn; $('upEngineBox').hidden = !v.nn; $('upEngine').value = cur.engine;
    var d = null;
    if (t) { try { var j = ctx.C.cropRect(t.iw, t.ih, ctx.C.frameAspect(st(), t.iw / t.ih), t.z, t.fx, t.fy), o = ctx.C.outSize(st(), ctx.C.frameAspect(st(), t.iw / t.ih), j.sw, j.sh); d = { o: o, f: U.dims(cur, o.w, o.h) }; } catch (e) { d = null; } }
    var size = cur.mode === 'side' ? 'Довга сторона стане ' + cur.side + ' px (малі фото збільшуються, більші лишаються).' : 'Кожна сторона збільшується в ' + cur.scale + ' рази.';
    $('upSizeInfo').textContent = size + (d && up.on ? ' Вибране фото: ' + d.o.w + '×' + d.o.h + ' → ' + d.f.w + '×' + d.f.h + (d.f.tooBig ? '. Завелике (ліміт ' + Math.round(U.MAX_PX / 1e6) + ' Мпікс і ' + U.MAX_SIDE + ' px): зменш кратність.' : '.') : '') + ' Апскейл іде після розміру з панелі «Розмір».';
    var dev = $('upDevice'), adv = $('upAdvice');
    if (caps && rec) {
      dev.textContent = 'Ваш пристрій: ' + (caps.gpu || 'відеокарта невідома') + '; WebGPU: ' + (caps.webgpu ? 'так' : 'ні') + ', WebGL2: ' + (caps.webgl2 ? 'так' : 'ні') + (caps.mem ? ', пам’яті ≈' + caps.mem + ' ГБ' : '') + '. ' + rec.text;
      var nm = function (id) { return U.variantById(id).short; };
      adv.textContent = 'Для вас: швидкість → ' + nm(rec.best.speed) + '; баланс → ' + nm(rec.best.balance) + '; якість → ' + nm(rec.best.quality) + '; велика пачка → ' + nm(rec.bigBatch) + '.';
    } else { dev.textContent = 'Визначаю можливості пристрою…'; adv.textContent = ''; }
    $('upPreset').title = 'Готові набори налаштувань';
  }

  function init(c) {
    ctx = c; build(); sync();
    window.UpCaps.detect().then(function (cp) { caps = cp; rec = U.recommend(cp); ctx.pool.setNeuralWorkers(rec.tier === 'pc' ? 2 : 1); sync(); if (st().up.on) ctx.refreshAll(); });
  }

  window.UpUI = { init: init, sync: sync, jobUp: jobUp, finalDims: finalDims, classify: classify };
})();
