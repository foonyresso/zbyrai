// Що тут: шари поверх основної карти (кордони й місця, дороги, назви морів, назви морів): перемикачі в меню «Шари» і на кнопках карти. Адреси плиток беруться з ExportCore.SOURCES. Стан: S.ov (ключі шарів), S.ovV = 2.
(function () {
  const X = ExportCore, $ = id => document.getElementById(id), { map, S, save } = window.MM;
  const KEYS = Object.keys(X.SOURCES).filter(k => X.SOURCES[k].overlay);
  const HINT = {
    bnd: 'Кордони країн і областей разом з назвами країн, областей і міст (одна готова картинка Esri: розділити на окремі шари не можна), підписи англійською',
    road: 'Дороги й залізниці з назвами вулиць (Esri), видно від середнього масштабу',
    sea: 'Назви морів, океанів, заток і проток (Esri)',
    rail: 'Залізниці світу з OpenRailwayMap (волонтерський сервер). Показуються лише на карті, у знімок не додаються: сервіс забороняє масові запити'
  };
  // нові типові значення: кордони увімкнено, зайві шари вимкнено (старі збережені налаштування переписуємо один раз)
  if (S.ovV !== 2) { S.ov = { bnd: true, road: false, sea: false }; S.ovV = 2; }
  if (!S.ov || typeof S.ov !== 'object') S.ov = {};
  const layers = {};
  KEYS.forEach((k, i) => { layers[k] = L.tileLayer(X.SOURCES[k].url, { subdomains: 'abcd', maxZoom: 19, zIndex: 10 + i, attribution: X.SOURCES[k].credit }); });
  const box = $('ovList');
  KEYS.forEach(k => {
    const l = document.createElement('label'), c = document.createElement('input'); l.className = 'row'; l.title = HINT[k]; c.type = 'checkbox'; c.dataset.ov = k; c.title = HINT[k];
    c.onchange = () => { S.ov[k] = c.checked; apply(); };
    l.append(c, ' ' + X.SOURCES[k].name); box.appendChild(l);
  });
  function apply() {
    KEYS.forEach(k => {
      const on = !!S.ov[k], c = box.querySelector(`[data-ov="${k}"]`); if (c) c.checked = on;
      if (S.body !== 'earth') { if (map.hasLayer(layers[k])) map.removeLayer(layers[k]); } else if (on && !map.hasLayer(layers[k])) layers[k].addTo(map); else if (!on && map.hasLayer(layers[k])) map.removeLayer(layers[k]);
    });

    save(); if (window.MM.onOverlays) window.MM.onOverlays();
  }
  window.MM.overlayKeys = () => S.body !== 'earth' ? [] : KEYS.filter(k => S.ov[k]);
  // шари поверх карти є лише для Землі: на інших тілах знімаємо, при поверненні на Землю повертаємо
  (window.MM.bodyHooks = window.MM.bodyHooks || []).push((b, before) => { if (before) KEYS.forEach(k => map.hasLayer(layers[k]) && map.removeLayer(layers[k])); else if (b === 'earth') apply(); if (ZB.panel === 'layers' && b !== 'earth') ZB.showPanel('map'); });
  // панелі, яких більше немає (старий збережений вибір «Файли»), замінюємо на «Вимір»
  document.addEventListener('DOMContentLoaded', () => { if (window.ZB && !document.querySelector(`#drawer section[data-panel="${ZB.panel}"]`) && ZB.panel) ZB.showPanel('measure'); });
  apply();
})();
