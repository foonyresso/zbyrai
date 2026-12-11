// Те, чим локальна версія відрізняється від сайту: без входу, вибір моделі ComfyUI, місток у 3D.
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var el = function (tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  // вхід не потрібен: сервер на цьому ж ПК
  try {
    var saved = JSON.parse(localStorage.getItem('sd_state2') || '{}');
    if (!saved.token) { saved.token = '00000000000000000000000000000000'; localStorage.setItem('sd_state2', JSON.stringify(saved)); }
  } catch (e) { /* зіпсований стан сторінка скине сама */ }

  // 3D живе у тій самій сторінці: вкладка «3D» показує сторінку /3d у кадрі поверх центральної області
  var pane, frame, tab3d;
  function place() {
    if (!pane || pane.hidden) return;
    var tabs = $('ctabs'), main = tabs.parentNode.getBoundingClientRect(), t = tabs.getBoundingClientRect(), cs = getComputedStyle(tabs);
    var top = cs.display !== 'none' && cs.position !== 'fixed' ? t.bottom + 8 : Math.max(main.top, $('top').getBoundingClientRect().bottom);
    pane.style.cssText = 'left:' + main.left + 'px;top:' + top + 'px;width:' + main.width + 'px;height:' + (innerHeight - top) + 'px';
  }
  function show3d(input) {
    if (!pane) {
      pane = el('div', 'pane3d'); frame = el('iframe'); frame.title = '3D-модель';
      pane.appendChild(frame); document.body.appendChild(pane);
      addEventListener('resize', place);
    }
    if (input || !frame.getAttribute('src')) frame.src = '/3d?embed=1' + (input ? '&input=' + encodeURIComponent(input) : '');
    pane.hidden = false; place();
    document.querySelectorAll('#ctabs button').forEach(function (b) { b.classList.toggle('on', b === tab3d); });
    if ($('menuCur')) $('menuCur').textContent = tab3d.textContent;
  }
  function hide3d() { if (pane) pane.hidden = true; tab3d.classList.remove('on'); }

  async function toThreeD(url) {
    var blob = await (await fetch(url)).blob(), form = new FormData();
    form.append('image', blob, 'sd-' + Date.now() + '.' + (blob.type.split('/')[1] || 'png'));
    form.append('subfolder', 'hero3d');
    var up = await (await fetch('/upload/image', { method: 'POST', body: form })).json();
    document.querySelectorAll('.vw').forEach(function (v) { v.remove(); });   // закрити перегляд картинки
    show3d(up.name);
  }

  var open = window.SDViewer.open;
  window.SDViewer.open = function (o) {
    var view = open(o), tops = document.querySelectorAll('.vw .vtop'), top = tops[tops.length - 1];
    top.insertBefore(window.SDViewer.btn('🧊 У 3D', 'Зробити з цієї картинки 3D-модель', function () { toThreeD(o.url); }), top.lastChild);
    return view;
  };

  addEventListener('DOMContentLoaded', function () {
    var head = $('top');
    var link = el('a', 'to3d', 'Окрема сторінка 3D ↗'); link.href = '/3d'; link.target = '_blank';
    head.appendChild(link);

    tab3d = el('button', '', '🧊 3D'); tab3d.type = 'button'; tab3d.title = 'Зробити з картинки 3D-модель: TRELLIS.2 і Pixal3D';
    $('ctabs').appendChild(tab3d);
    tab3d.addEventListener('click', function () { show3d(); });
    document.querySelectorAll('#ctabs button').forEach(function (b) { if (b !== tab3d) b.addEventListener('click', hide3d); });

    var bar = $('btnInp').parentNode, make = el('button', '', '🧊 У 3D');
    make.type = 'button'; make.title = 'Зробити з цієї картинки 3D-модель';
    make.addEventListener('click', function () { var img = $('pvIn').querySelector('img'); if (img) toThreeD(img.src); });
    bar.appendChild(make);

    var box = el('div', 'field'), select = el('select'), note = el('p', 'hint');
    box.append(el('span', 'lbl', 'Модель'), select, note);
    $('left').insertBefore(box, $('left').firstChild);
    fetch('/api/sd/model').then(function (r) { return r.json(); }).then(function (m) {
      m.models.forEach(function (name) { select.add(new Option(name.replace(/\.safetensors$/, ''), name)); });
      select.value = m.current;
      select.addEventListener('change', function () {
        fetch('/api/sd/model', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: select.value }) });
        var s = m.settings[select.value];
        $('steps').value = s.steps; $('steps').dispatchEvent(new Event('input'));
        note.textContent = 'Виставив для неї ' + s.steps + ' кроків, CFG ' + s.cfg + ', ' + s.sampler + '.';
      });
    });
  });
})();
