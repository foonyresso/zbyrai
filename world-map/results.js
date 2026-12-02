// Що тут: одна картка результатів для лінії, фігури й кола: головна величина, решта величин з підказками, кнопки «копіювати» і таблиця відрізків. Чиста розмітка без DOM-залежностей (потрібен MeasureCore).
(function (root) {
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const row = (label, val, hint, big) => `<div class="rrow${big ? ' big' : ''}" title="${esc(hint)}"><span class="rl">${esc(label)}</span><b class="rv">${esc(val)}</b><button type="button" class="cp" data-copy="${esc(label + ': ' + val)}" title="Копіювати: ${esc(label)}">⧉</button></div>`;

  // a — фігура {type, pts, circle?}; S — налаштування одиниць {uLen, uArea}; C — MeasureCore
  function html(a, S, C) {
    const L = m => C.fmtLen(m, S.uLen), A = m2 => C.fmtArea(m2, S.uArea), d = C.describe(a), ll = p => C.fmtCoord(p);
    const more = [], main = [];
    const allArea = m2 => ['m2', 'ha', 'km2', 'ac'].map(u => C.fmtArea(m2, u)).join(' · '), allLen = m => ['m', 'km', 'mi', 'ft'].map(u => C.fmtLen(m, u)).join(' · ');
    if (d.kind === 'circle') {
      main.push(row('Радіус', L(d.radius), 'Радіус кола від центру до краю', true), row('Діаметр', L(d.diameter), 'Діаметр: подвійний радіус'), row('Довжина кола', L(d.circumference), 'Довжина лінії кола (по поверхні Землі)'), row('Площа', A(d.area), 'Площа всередині кола'));
      more.push(row('Центр', ll(d.center), 'Координати центру кола: широта, довгота'), row('Площа в інших одиницях', allArea(d.area), 'Площа в м², га, км² і акрах'), row('Радіус в інших одиницях', allLen(d.radius), 'Радіус у метрах, кілометрах, милях і футах'));
    } else if (d.kind === 'polygon') {
      main.push(row('Площа', A(d.area), 'Площа фігури по поверхні Землі (кругла Земля)', true), row('Периметр', L(d.perimeter), 'Довжина всіх сторін, разом із замикальною'), row('Точок', String(d.points), 'Скільки точок у фігурі'));
      more.push(row('Найдовша сторона', `${L(d.longest.m)} (${d.longest.i + 1}→${(d.longest.i + 1) % d.points + 1})`, 'Найдовший відрізок між сусідніми точками'), row('Центр', ll(d.center), 'Приблизний центр фігури: широта, довгота'), row('Рамка, розмір', `${L(d.bbox.widthM)} × ${L(d.bbox.heightM)}`, 'Розмір охоплюючого прямокутника: схід–захід × північ–південь'), row('Рамка, кути', `${d.bbox.n.toFixed(5)}, ${d.bbox.w.toFixed(5)} — ${d.bbox.s.toFixed(5)}, ${d.bbox.e.toFixed(5)}`, 'Північно-західний і південно-східний кути охоплюючого прямокутника'), row('Площа в інших одиницях', allArea(d.area), 'Площа в м², га, км² і акрах'), row('Периметр в інших одиницях', allLen(d.perimeter), 'Периметр у метрах, кілометрах, милях і футах'));
    } else if (d.kind === 'line') {
      main.push(row('Довжина', L(d.length), 'Сума всіх відрізків лінії', true), row('Пряма відстань', L(d.direct), 'Відстань між першою й останньою точкою по прямій'), row('Азимут', `${Math.round(d.bearing)}° ${d.compass}`, 'Напрямок від першої до останньої точки: 0° північ, 90° схід, 180° південь, 270° захід'), row('Точок', String(d.points), 'Скільки точок у лінії'));
      more.push(row('Найдовший відрізок', `${L(d.longest.m)} (${d.longest.i + 1}→${d.longest.i + 2})`, 'Найдовший відрізок між сусідніми точками'), row('Центр', ll(d.center), 'Приблизний центр лінії: широта, довгота'), row('Рамка, розмір', `${L(d.bbox.widthM)} × ${L(d.bbox.heightM)}`, 'Розмір охоплюючого прямокутника: схід–захід × північ–південь'), row('Довжина в інших одиницях', allLen(d.length), 'Довжина в метрах, кілометрах, милях і футах'));
      if (a.type === 'polygon') main.unshift(`<div class="sub">Постав ще ${3 - d.points} точк(и) для площі.</div>`);
    } else return '';
    let t = '';
    if (d.kind !== 'circle') {
      const closing = d.kind === 'polygon', n = a.pts.length + (closing ? 1 : 0);
      let acc = 0, rows = '<table><tr><th>№</th><th>Відрізок</th><th>Разом</th></tr>';
      for (let i = 1; i < n; i++) { const m = C.dist(a.pts[i - 1], a.pts[i % a.pts.length]); acc += m; rows += `<tr><td>${i}→${i === a.pts.length ? 1 : i + 1}</td><td>${L(m)}</td><td>${L(acc)}</td></tr>`; }
      t = `<details class="segs" open><summary title="Довжина кожного відрізка й накопичена відстань">Відрізки (${n - 1})</summary>${rows}<tr class="tot"><td>Σ</td><td colspan="2">${L(acc)}</td></tr></table></details>`;
    }
    return main.join('') + `<details class="more"><summary title="Додаткові величини: центр, рамка, інші одиниці">Ще величини</summary>${more.join('')}</details>` + t + '<button type="button" class="cpall" title="Скопіювати всі величини текстом">Копіювати все</button>';
  }
  const api = { html, row };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.ResultsView = api;
})(typeof self !== 'undefined' ? self : this);
