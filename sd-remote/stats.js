'use strict';
// Кнопка «📊 Стан ПК»: панель зі станом комп'ютера, черги й тегера. Дані приходять з /api/sd/ping (SDStats.onPing), воркер оновлює їх раз на ~10 с.
(function () {
  var $ = function (id) { return document.getElementById(id); };
  function el(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
  var last = null, open = false;
  function dur(s) { s = Math.round(s); if (s < 60) return s + ' с'; if (s < 3600) return Math.floor(s / 60) + ' хв'; return Math.floor(s / 3600) + ' год ' + Math.floor(s % 3600 / 60) + ' хв'; }
  function gb(mb) { return (mb / 1024).toFixed(1) + ' ГБ'; }
  function bar(p, hot) { var b = el('div', 'st-bar'), i = el('i'); i.style.width = Math.max(0, Math.min(100, p)) + '%'; if (p >= (hot || 90)) i.className = 'hot'; b.appendChild(i); return b; }
  function row(box, k, v, extra) { var r = el('div', 'st-row'); r.appendChild(el('span', null, k)); r.appendChild(el('b', null, v)); box.appendChild(r); if (extra) box.appendChild(extra); }
  function render() {
    var box = $('statsBody'); if (!box) return; box.textContent = ''; var p = last;
    if (!p) { box.appendChild(el('p', 'hint', 'Дані ще не отримано…')); return; }
    row(box, 'Сервер', p.online ? '🟢 увімкнений' : '🔴 вимкнений');
    if (p.queued === undefined) { box.appendChild(el('p', 'hint', 'Докладна статистика доступна після входу.')); return; }
    box.appendChild(el('h4', null, 'Черга'));
    row(box, 'Чекає в черзі', String(p.queued)); row(box, 'Виконується зараз', String(p.running)); row(box, 'Готово за 24 год', String(p.done24));
    var s = p.stats; if (!s) { box.appendChild(el('p', 'hint', p.online ? 'Воркер ще не передав стан ПК: онови start-worker.bat і перезапусти воркер.' : 'ПК вимкнено.')); return; }
    var age = Math.max(0, Math.round((Date.now() - s.ts) / 1000));
    if (s.avg != null) row(box, 'Середній час генерації', s.avg + ' с');
    box.appendChild(el('h4', null, 'Комп’ютер'));
    if (s.gpu) { row(box, 'Відеокарта', s.gpu.name); row(box, 'Завантаження GPU', s.gpu.util + '%', bar(s.gpu.util)); row(box, 'Відеопам’ять', gb(s.gpu.mem) + ' / ' + gb(s.gpu.memTotal), bar(s.gpu.mem / s.gpu.memTotal * 100)); row(box, 'Температура', s.gpu.temp + ' °C', bar(s.gpu.temp, 80)); }
    else box.appendChild(el('p', 'hint', 'Відеокарту не видно (потрібен nvidia-smi з драйвера NVIDIA).'));
    if (s.cpu != null) row(box, 'Процесор', s.cpu + '%', bar(s.cpu));
    if (s.ram) row(box, 'Пам’ять (RAM)', gb(s.ram.used) + ' / ' + gb(s.ram.total), bar(s.ram.used / s.ram.total * 100));
    else box.appendChild(el('p', 'hint', 'Для процесора й RAM: у вікні воркера виконай pip install psutil.'));
    box.appendChild(el('h4', null, 'Програми'));
    var be = (s.forge && s.forge.name) || 'Forge'; row(box, be, s.forge && s.forge.ok === false ? '🔴 не відповідає' : '🟢 працює'); if (s.forge && s.forge.model) row(box, 'Модель ' + be, s.forge.model);   // воркер на ComfyUI передає name: 'ComfyUI'
    var tg = s.tagger; row(box, 'Тегер', !tg || tg.ok === false ? '🔴 розширення не відповідає' : tg.loaded ? '🟢 завантажено: ' + tg.model : '⚪ модель не завантажена');
    row(box, 'Воркер працює', dur(s.up)); row(box, 'Дані оновлено', age + ' с тому');
  }
  window.SDStats = {
    onPing: function (p) { last = p; if (open) render(); },
    init: function (host) {
      var btn = $('statsBtn'), panel = $('statsPanel'); if (!btn) return;
      try { open = localStorage.getItem('sd_stats') === '1'; } catch (e) { /* не критично */ }
      function sync() { panel.hidden = !open; btn.classList.toggle('on', open); btn.setAttribute('aria-expanded', String(open)); try { localStorage.setItem('sd_stats', open ? '1' : '0'); } catch (e) { /* не критично */ } if (open) { render(); host.refreshPing(); } }
      btn.addEventListener('click', function () { open = !open; sync(); });
      $('statsClose').addEventListener('click', function () { open = false; sync(); });
      sync();
      setInterval(function () { if (open) host.refreshPing(); }, 5000);   // поки панель відкрита, оновлюємо частіше за звичайні 15 с
    }
  };
})();
