// Telegram-стікери: меню зліва: прив'язка полів до параметрів вибраного стікера, пошук петлі, трекер.
(function () {
  var C = TGCore, F = TGFrames, TG = window.TG, S = TG.S, $ = TG.$;
  var MODES = [['normal', 'Звичайно'], ['pingpong', 'Пінг-понг'], ['reverse', 'Назад']];
  var MODE_NOTE = { normal: 'Відео грає вперед. Для шва використай кросфейд або пошук петлі.', pingpong: 'Спершу вперед, потім назад: половина довжини стікера це вікно відео, цикл завжди без стику (1,5 с вперед і 1,5 с назад при довжині 3 с).', reverse: 'Відео грає задом наперед.' };
  var FONTS = [['Impact, "Arial Black", sans-serif', 'Impact'], ['"Arial Black", Arial, sans-serif', 'Arial Black'], ['"Comic Sans MS", "Comic Neue", cursive', 'Comic'], ['Verdana, sans-serif', 'Verdana'], ['Georgia, serif', 'Georgia'], ['"Courier New", monospace', 'Courier']];
  var two = function (n) { return String(n).replace('.', ','); };

  function el(tag, attrs, html) { var e = document.createElement(tag); Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); }); if (html != null) e.innerHTML = html; return e; }

  function buildStatic() {
    var rc = $('ratioChips');
    C.RATIOS.concat([{ id: 'custom', label: 'Своє' }]).forEach(function (r) {
      var b = el('button', { 'data-r': r.id, title: r.id === 'custom' ? 'Свої пропорції: числа нижче' : 'Пропорції ' + r.id + (r.id === '1:1' ? ' (класичний стікер 512×512)' : '') }, r.id === 'custom' ? 'Своє' : r.id);
      b.addEventListener('click', function () { var it = TG.cur(); if (!it) return; it.o.ratio = r.id; sync(); TG.refresh('look'); TG.reseam(); }); rc.appendChild(b);
    });
    var ms = $('modeSeg');
    MODES.forEach(function (m) {
      var b = el('button', { 'data-m': m[0], title: { normal: 'Грати відео вперед', pingpong: 'Вперед, а потім назад: безшовний цикл', reverse: 'Грати відео задом наперед' }[m[0]] }, m[1]);
      b.addEventListener('click', function () { TG.setClip({ mode: m[0] }); }); ms.appendChild(b);
    });
    [0, 1].forEach(function (i) {
      var box = $('txt' + i);
      box.innerHTML = '<label title="Текст або емодзі на стікері; Enter робить новий рядок">Текст <textarea data-k="text" rows="2" title="Текст шару" placeholder="Напиши щось"></textarea></label>' +
        '<label title="Шрифт">Шрифт <select data-k="font" title="Шрифт тексту">' + FONTS.map(function (f) { return '<option value=\'' + f[0] + '\'>' + f[1] + '</option>'; }).join('') + '</select></label>' +
        '<label title="Розмір тексту у відсотках висоти стікера">Розмір <input type="range" data-k="size" min="6" max="60" step="1" title="Розмір тексту, % висоти"></label>' +
        '<div class="two"><label title="Колір літер">Колір <input type="color" data-k="color" title="Колір літер"></label><label title="Колір обводки літер">Обводка <input type="color" data-k="stroke" title="Колір обводки літер"></label></div>' +
        '<label title="Товщина обводки літер">Товщина обводки <input type="range" data-k="sw" min="0" max="16" step="1" title="Товщина обводки літер, px"></label>' +
        '<div class="two"><label title="Де стоїть текст">Місце <select data-k="pos" title="Положення тексту"><option value="top">Зверху</option><option value="middle">По центру</option><option value="bottom">Знизу</option></select></label>' +
        '<label title="Рух тексту (цикл не ламається)">Рух <select data-k="anim" title="Анімація тексту"><option value="none">Немає</option><option value="pulse">Пульс</option><option value="bounce">Підстрибує</option><option value="shake">Тремтить</option><option value="wave">Хвиля</option></select></label></div>' +
        '<label title="Зсув тексту вліво чи вправо">Ліво / право <input type="range" data-k="x" min="10" max="90" step="1" title="Положення тексту по горизонталі, %"></label>';
      box.querySelectorAll('[data-k]').forEach(function (f) {
        var h = function () { var it = TG.cur(); if (!it) return; var t = it.o.texts[i], k = f.dataset.k; t[k] = f.type === 'range' ? +f.value : f.value; TG.refresh('look'); };
        f.addEventListener('input', h); f.addEventListener('change', h);
      });
    });
  }

  function sync() {
    var it = TG.cur(); if (!it) return; var o = it.o;
    $('itEmoji').value = o.emoji;
    document.querySelectorAll('#ratioChips button').forEach(function (b) { b.classList.toggle('on', b.dataset.r === o.ratio); });
    $('ra').value = o.ra; $('rb').value = o.rb; $('zoom').value = o.zoom; $('zoomV').textContent = '×' + two(o.zoom.toFixed(2));
    $('cx').value = o.cx; $('cy').value = o.cy; $('mirror').checked = o.mirror;
    var vid = it.kind === 'video';
    ['tStart', 'tDur', 'speed', 'fps', 'xfade', 'btnFindLoop', 'btnPickObj', 'btnTrackClear', 'trSmooth'].forEach(function (id) { $(id).disabled = !vid; });
    document.querySelectorAll('#modeSeg button').forEach(function (b) { b.disabled = !vid; b.classList.toggle('on', b.dataset.m === o.mode); });
    $('modeNote').textContent = vid ? MODE_NOTE[o.mode] : 'Картинка — статичний стікер, час не потрібен.';
    $('tStart').value = o.start; $('tDur').value = o.dur; $('speed').value = o.speed; $('speedV').textContent = '×' + two(o.speed); $('fps').value = o.fps;
    $('xfade').value = o.xfade; $('xfade').disabled = !vid || o.mode !== 'normal'; $('xfV').textContent = o.xfade > 0 ? two(o.xfade.toFixed(2)) + ' с' : 'вимкнено';
    $('clipInfo').textContent = vid ? 'Відео ' + two(it.dur.toFixed(1)) + ' с, ' + it.vw + '×' + it.vh + '. У стікері ' + two(o.dur.toFixed(2)) + ' с, ' + Math.round(o.dur * o.fps) + ' кадрів.' : 'Картинка ' + it.vw + '×' + it.vh + '.';
    $('olOn').checked = o.outline.on; $('olColor').value = o.outline.color; $('olW').value = o.outline.w; $('shadow').checked = o.shadow;
    $('radius').value = o.radius; $('radV').textContent = o.radius; $('fillMode').value = o.fill ? 'c' : ''; $('fillColor').hidden = !o.fill; if (o.fill) $('fillColor').value = o.fill;
    $('bgMode').value = o.bg.mode; $('bgColor').value = o.bg.color; $('bgTol').value = o.bg.tol; $('tolV').textContent = o.bg.tol; $('bgSoft').value = o.bg.soft; $('softV').textContent = o.bg.soft;
    $('fBright').value = o.filt.bright; $('fContrast').value = o.filt.contrast; $('fSat').value = o.filt.sat; $('fHue').value = o.filt.hue;
    [0, 1].forEach(function (i) { $('txt' + i).querySelectorAll('[data-k]').forEach(function (f) { f.value = o.texts[i][f.dataset.k]; }); });
    $('trSmooth').value = o.trackSmooth; $('smV').textContent = o.trackSmooth;
    $('trackInfo').textContent = o.track ? 'Трек готовий: ' + o.track.pts.length + ' точок, ' + two(o.track.pts[0].t.toFixed(1)) + '–' + two(o.track.pts[o.track.pts.length - 1].t.toFixed(1)) + ' с. Якщо змінив початок чи довжину, прожени трекер знову.' : 'Трека немає.';
  }
  TG.sync = sync;

  function bind(id, fn, ev) {
    var e = $(id); e.addEventListener(ev || 'input', function () { var it = TG.cur(); if (!it) return; fn(it.o, e, it); sync(); TG.refresh('look'); TG.reseam(); });
  }

  function init() {
    buildStatic();
    $('packName').addEventListener('input', function () { try { localStorage.setItem('tg_pack', $('packName').value); } catch (e) { /* не критично */ } });
    try { var pn = localStorage.getItem('tg_pack'); if (pn) $('packName').value = pn; } catch (e) { /* не критично */ }
    bind('itEmoji', function (o, e) { o.emoji = e.value; });
    $('itLeft').addEventListener('click', function () { TG.move(-1); }); $('itRight').addEventListener('click', function () { TG.move(1); });
    $('itDup').addEventListener('click', TG.dup); $('itDel').addEventListener('click', TG.remove);
    $('btnApplyAll').addEventListener('click', function () {
      var it = TG.cur(); if (!it) return; var o = it.o;
      S.items.forEach(function (x) { if (x === it) return; ['ratio', 'ra', 'rb', 'outline', 'radius', 'shadow', 'fill', 'bg', 'filt', 'texts', 'mirror'].forEach(function (k) { x.o[k] = JSON.parse(JSON.stringify(o[k])); }); x.o.fps = o.fps; if (x.kind === 'video') Object.assign(x.o, C.fitClip(x.o, x.dur)); });
      TG.toast('Вигляд скопійовано на всі стікери');
    });
    bind('ra', function (o, e) { o.ratio = 'custom'; o.ra = Math.max(1, +e.value || 1); });
    bind('rb', function (o, e) { o.ratio = 'custom'; o.rb = Math.max(1, +e.value || 1); });
    bind('zoom', function (o, e) { o.zoom = +e.value; });
    bind('cx', function (o, e) { o.cx = +e.value; }); bind('cy', function (o, e) { o.cy = +e.value; });
    bind('mirror', function (o, e) { o.mirror = e.checked; }, 'change');
    $('btnCropReset').addEventListener('click', function () { var it = TG.cur(); if (!it) return; it.o.zoom = 1; it.o.cx = 0.5; it.o.cy = 0.5; sync(); TG.refresh('look'); TG.reseam(); });
    $('tStart').addEventListener('change', function () { TG.setClip({ start: +this.value || 0 }); });
    $('tDur').addEventListener('change', function () { TG.setClip({ dur: +this.value || 3 }); });
    $('speed').addEventListener('input', function () { TG.setClip({ speed: +this.value }); });
    $('fps').addEventListener('change', function () { TG.setClip({ fps: +this.value }); });
    $('xfade').addEventListener('input', function () { TG.setClip({ xfade: +this.value }); });
    // вигляд
    bind('olOn', function (o, e) { o.outline.on = e.checked; }, 'change'); bind('olColor', function (o, e) { o.outline.color = e.value; }); bind('olW', function (o, e) { o.outline.w = C.clamp(+e.value || 1, 1, 24); });
    bind('shadow', function (o, e) { o.shadow = e.checked; }, 'change'); bind('radius', function (o, e) { o.radius = +e.value; });
    bind('fillMode', function (o, e) { o.fill = e.value ? ($('fillColor').value || '#222222') : ''; }, 'change'); bind('fillColor', function (o, e) { o.fill = e.value; });
    bind('bgMode', function (o, e) { o.bg.mode = e.value; }, 'change'); bind('bgColor', function (o, e) { o.bg.color = e.value; if (o.bg.mode === 'none') o.bg.mode = 'edge'; });
    bind('bgTol', function (o, e) { o.bg.tol = +e.value; }); bind('bgSoft', function (o, e) { o.bg.soft = +e.value; });
    $('btnPickBg').addEventListener('click', function () { if (TG.cur()) TG.startPick('bg'); });
    bind('fBright', function (o, e) { o.filt.bright = +e.value; }); bind('fContrast', function (o, e) { o.filt.contrast = +e.value; }); bind('fSat', function (o, e) { o.filt.sat = +e.value; }); bind('fHue', function (o, e) { o.filt.hue = +e.value; });
    $('btnFiltReset').addEventListener('click', function () { var it = TG.cur(); if (!it) return; it.o.filt = { bright: 100, contrast: 100, sat: 100, hue: 0 }; sync(); TG.refresh('look'); });
    // цикл і трекер
    $('btnFindLoop').addEventListener('click', findLoop);
    $('btnPickObj').addEventListener('click', function () { var it = TG.cur(); if (!it) return; TG.startPick('obj', runTrack); TG.toast('Клікни по об\'єкту на першому кадрі'); });
    $('btnTrackClear').addEventListener('click', function () { var it = TG.cur(); if (!it) return; it.o.track = null; it.sm = null; sync(); TG.refresh('look'); TG.reseam(); });
    $('trSmooth').addEventListener('input', function () { var it = TG.cur(); if (!it) return; it.o.trackSmooth = +this.value; TG.smoothTrack(it); sync(); TG.refresh('look'); TG.reseam(); });
  }

  async function findLoop() {
    var it = TG.cur(); if (!it || it.kind !== 'video') return; var o = it.o;
    if (o.mode !== 'normal') { TG.toast('Пошук петлі працює в режимі «Звичайно»'); return; }
    var fps = 8, secs = Math.min(it.dur, 30), t0 = Math.max(0, Math.min(it.dur - secs, o.start - secs / 2)), tok = { stop: false };
    var sp = o.dur * o.speed, D = Math.round(sp * fps);
    $('loopRes').innerHTML = '';
    TG.busy(true, 'Шукаю петлю…', 0);
    var gs = await F.grays(it, t0, t0 + secs, fps, 40, TG.rectAt(it, o.start), tok, function (d, n) { TG.busy(true, 'Шукаю петлю: ' + d + ' з ' + n, d / n); });
    TG.busy(false); if (!gs) return;
    if (D >= gs.length - 1) { TG.toast('Відео закоротке для такої довжини: зменш довжину'); return; }
    C.bestLoopStarts(gs, D, 3).forEach(function (r, i) {
      var st = Math.round((t0 + r.s / fps) * 100) / 100, b = el('button', { title: 'Поставити початок на ' + st + ' с. Менше число = кращий збіг кінця з початком' }, (i + 1) + '. з ' + two(st.toFixed(2)) + ' с (різниця ' + r.score.toFixed(1) + ')');
      b.addEventListener('click', function () { TG.setClip({ start: st }); }); $('loopRes').appendChild(b);
    });
    TG.toast('Знайшов варіанти: клікни, щоб поставити початок');
  }

  async function runTrack(fx, fy) {
    var it = TG.cur(); if (!it || it.kind !== 'video') return; var o = it.o, tok = { stop: false };
    var t0 = o.start, t1 = o.start + C.spanSec(o), fps = 15, W = 128;
    TG.busy(true, 'Трекер стежить за об\'єктом…', 0);
    var gs = await F.grays(it, t0, t1, fps, W, null, tok, function (d, n) { TG.busy(true, 'Трекер: ' + d + ' з ' + n, d / n); });
    TG.busy(false); if (!gs) return;
    var raw = TGTrack.track(gs, fx * gs[0].w, fy * gs[0].h, 7, 12);
    o.track = { x0: fx, y0: fy, pts: raw.map(function (p, i) { return { t: t0 + i / fps, x: p.x / gs[0].w, y: p.y / gs[0].h }; }) };
    TG.smoothTrack(it); sync(); TG.refresh('look'); TG.reseam(); TG.toast('Трек готовий: рамка їде за об\'єктом');
  }

  TG.hooks.push(function (what) { if (what === 'select' || what === 'clip' || what === 'sync') sync(); if (what === 'sync') { TG.refresh('look'); TG.reseam(); } });
  document.addEventListener('DOMContentLoaded', init);
})();
