// Telegram-стікери: смужка обрізки під переглядом: вікно (початок і довжина до 3 с) над кадрами відео, мітка програвання.
(function () {
  var C = TGCore, TG = window.TG, $ = TG.$;
  var fmt = function (s) { return Math.floor(s / 60) + ':' + (s % 60).toFixed(1).padStart(4, '0'); };
  function span(o) { return o.mode === 'pingpong' ? o.dur / 2 * o.speed : o.dur * o.speed; }
  function draw() {
    var it = TG.cur(), tr = $('trim'), show = !!it && it.kind === 'video';
    tr.hidden = !show; if (!show) return;
    var cv = $('stripCv'), w = tr.clientWidth, h = 56;
    if (cv.width !== w) { cv.width = w; cv.height = h; }
    var x = cv.getContext('2d'); x.fillStyle = '#0c0c10'; x.fillRect(0, 0, w, h);
    if (it.strip) x.drawImage(it.strip, 0, 0, w, h);
    var o = it.o, sp = span(o), tail = o.mode === 'normal' ? (o.xfade || 0) * o.speed : 0;
    var win = $('win'); win.style.left = (o.start / it.dur * 100) + '%'; win.style.width = (sp / it.dur * 100) + '%';
    $('tmeta').textContent = fmt(o.start) + ' – ' + fmt(o.start + sp) + ' в оригіналі → стікер ' + o.dur.toFixed(2).replace('.', ',') + ' с' + (tail ? ', плюс хвіст кросфейду ' + tail.toFixed(2).replace('.', ',') + ' с' : '');
  }
  function playhead() {
    var it = TG.cur(); if (!it || it.kind !== 'video') return;
    var p = TG.S.plan[TG.S.idx]; if (p) $('ph').style.left = (p.t / it.dur * 100) + '%';
  }
  TG.hooks.push(function (what) { if (what === 'frame') playhead(); else draw(); });
  window.addEventListener('resize', draw);

  var drag = null;
  function down(mode) {
    return function (e) {
      var it = TG.cur(); if (!it) return; e.preventDefault(); e.stopPropagation();
      drag = { mode: mode, x: e.clientX, start: it.o.start, span: span(it.o), w: $('trim').clientWidth };
      e.target.setPointerCapture(e.pointerId);
    };
  }
  function move(e) {
    if (!drag) return; var it = TG.cur(), o = it.o, dt = (e.clientX - drag.x) / drag.w * it.dur, pp = o.mode === 'pingpong';
    var toDur = function (s) { return pp ? 2 * s / o.speed : s / o.speed - (o.mode === 'normal' ? o.xfade || 0 : 0); };
    if (drag.mode === 'move') TG.setClip({ start: Math.max(0, drag.start + dt) });
    else if (drag.mode === 'r') TG.setClip({ dur: toDur(Math.max(0.1, drag.span + dt)) });
    else { var s = Math.max(0, Math.min(drag.start + dt, drag.start + drag.span - 0.2)); TG.setClip({ start: s, dur: toDur(drag.span - (s - drag.start)) }); }
  }
  document.addEventListener('DOMContentLoaded', function () {
    $('win').addEventListener('pointerdown', down('move')); $('hl').addEventListener('pointerdown', down('l')); $('hr').addEventListener('pointerdown', down('r'));
    ['win', 'hl', 'hr'].forEach(function (id) { $(id).addEventListener('pointermove', move); $(id).addEventListener('pointerup', function () { drag = null; }); });
    $('stripCv').addEventListener('pointerdown', function (e) { // клік по смужці ставить вікно туди
      var it = TG.cur(); if (!it) return; var b = this.getBoundingClientRect(), t = (e.clientX - b.left) / b.width * it.dur;
      TG.setClip({ start: Math.max(0, t - span(it.o) / 2) });
    });
  });
})();
