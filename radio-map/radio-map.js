// Що тут: карта «Радіокарти»: Leaflet, вибір джерела й типу карти (спільний список shared/map), шар точок на canvas з кластеризацією, клік по точці й кластеру.
(function () {
  var R = RadioCore, X = ExportCore, SRC = X.SOURCES;
  var map, tiles = {}, cur = '', items = [], list = [], favs = {}, playingId = '', canvas, ctx, pad = 0.12, cCenter, cZoom, queued = false, loadCb = function () {}, cw = 0, ch = 0, cdpr = 0, handlers = { pick: function () {}, hover: function () {} };
  var BASE = Object.keys(SRC).filter(function (k) { return !SRC[k].overlay && !SRC[k].exportOnly && !SRC[k].body; });

  function init(el, view, layer) {
    map = L.map(el, { zoomControl: false, minZoom: 2, maxZoom: 19, zoomAnimation: true, markerZoomAnimation: false, worldCopyJump: false, attributionControl: true,
      maxBounds: [[-85, -180], [85, 180]], maxBoundsViscosity: 1 }).setView([view[0], view[1]], view[2]);
    BASE.forEach(function (k) { tiles[k] = L.tileLayer(SRC[k].url, { maxZoom: 19, maxNativeZoom: SRC[k].native, subdomains: SRC[k].subdomains || 'abc', attribution: SRC[k].credit, noWrap: true, updateWhenZooming: false, keepBuffer: 3 });
      tiles[k].on('loading', function () { if (cur === k) loadCb(true); }).on('load', function () { if (cur === k) loadCb(false); }); });
    map.attributionControl.setPosition('topright');
    L.control.zoom({ position: 'bottomright', zoomInTitle: 'Наблизити', zoomOutTitle: 'Віддалити' }).addTo(map);
    canvas = L.DomUtil.create('canvas', 'rm-canvas leaflet-zoom-animated', map.getPanes().overlayPane); ctx = canvas.getContext('2d');
    map.on('zoomend', function () { if (map.getZoom() > map.getMaxZoom()) map.setZoom(map.getMaxZoom()); }); // якщо зум дійшов після зміни джерела
    map.on('moveend resize', schedule); // zoomend теж дає moveend: один перемал на рух
    canvas.addEventListener('animationend', function () { canvas.classList.remove('rm-fade'); });
    map.on('zoom', function () { if (!map._animatingZoom) animateZoom(map.getCenter(), map.getZoom()); }); // pinch і зум без анімації
    map.on('zoomanim', function (e) { animateZoom(e.center, e.zoom); }); // під час плавного зуму полотно масштабується ціле, без перемалювання
    map.on('click', function (e) { var it = hit(e.containerPoint); if (it) handlers.pick(it); });
    map.on('mousemove', function (e) { var it = hit(e.containerPoint); map.getContainer().style.cursor = it ? 'pointer' : ''; handlers.hover(it, e.containerPoint); });
    map.on('mouseout', function () { handlers.hover(null); });
    setBase(layer);
    redraw();
    return map;
  }
  // меню джерела й типу: беремо ті самі функції, що й «Карта світу»
  function setBase(k) {
    if (!tiles[k]) k = 'street';
    Object.keys(tiles).forEach(function (t) { if (map.hasLayer(tiles[t])) map.removeLayer(tiles[t]); });
    cur = k; loadCb(false); tiles[k].addTo(map).bringToBack();
    map.setMaxZoom(SRC[k].native || 19); // не даємо наблизити далі за те, що віддає джерело: без порожніх плиток; зум знижується сам
    return SRC[k];
  }
  function setStations(l) { list = l; schedule(); }
  function dpr() { return window.devicePixelRatio || 1; }

  // малює точки й кластери для поточного вигляду (з запасом навколо, щоб край не порожнів під час перетягування)
  // перемал не частіше за кадр: кілька подій руху за кадр дають один перемал
  function schedule() { if (queued) return; queued = true; requestAnimationFrame(function () { queued = false; redraw(); }); }
  function animateZoom(center, zoom) {
    if (!cCenter) return;
    var scale = map.getZoomScale(zoom, cZoom), half = map.getSize().multiplyBy(0.5 + pad), cp = map.project(cCenter, zoom);
    L.DomUtil.setTransform(canvas, half.multiplyBy(-scale).add(cp).subtract(map._getNewPixelOrigin(center, zoom)).round(), scale);
  }
  function redraw() {
    if (!map || !canvas) return;
    var size = map.getSize(), px = Math.round(size.x * pad), py = Math.round(size.y * pad), w = size.x + 2 * px, h = size.y + 2 * py, r = dpr();
    if (w !== cw || h !== ch || r !== cdpr) { cw = w; ch = h; cdpr = r; canvas.width = Math.round(w * r); canvas.height = Math.round(h * r); canvas.style.width = w + 'px'; canvas.style.height = h + 'px'; } // полотно виділяємо лише при зміні розміру
    cCenter = map.getCenter(); cZoom = map.getZoom();
    var tl = map.containerPointToLayerPoint([-px, -py]); L.DomUtil.setPosition(canvas, tl);
    ctx.setTransform(r, 0, 0, r, 0, 0); ctx.clearRect(0, 0, w, h);
    var z = map.getZoom(), pane = map.getPixelBounds(), cell = z >= 14 ? 22 : 46;
    // світові пікселі лівого верхнього кута полотна
    var wx = pane.min.x - px, wy = pane.min.y - py;
    var cl = R.cluster(list, z, cell, [wx, wy, wx + w, wy + h]);
    items = [];
    cl.forEach(function (c) {
      var x = c.px - wx, y = c.py - wy, isFav = false, isPlay = false;
      if (c.n === 1) { isFav = !!favs[c.st.id]; isPlay = c.st.id === playingId; }
      else { for (var i = 0; i < c.items.length; i++) { if (favs[c.items[i].id]) isFav = true; if (c.items[i].id === playingId) isPlay = true; } }
      var rad = c.n === 1 ? 5 : Math.min(26, 10 + Math.log(c.n) * 3.2);
      items.push({ x: x - px, y: y - py, r: rad, c: c }); // позиція в контейнері карти (полотно зсунуте на відступ): від неї рахує hit()
      ctx.beginPath(); ctx.arc(x, y, rad, 0, 6.2832);
      ctx.fillStyle = c.n === 1 ? (isFav ? '#f6d365' : '#e8a05a') : 'rgba(232,160,90,.82)'; ctx.fill();
      ctx.lineWidth = c.n === 1 ? 1.5 : 2; ctx.strokeStyle = 'rgba(20,12,4,.85)'; ctx.stroke();
      if (isPlay) { ctx.beginPath(); ctx.arc(x, y, rad + 5, 0, 6.2832); ctx.lineWidth = 3; ctx.strokeStyle = '#ffffff'; ctx.stroke(); }
      else if (isFav && c.n > 1) { ctx.beginPath(); ctx.arc(x, y, rad + 3, 0, 6.2832); ctx.lineWidth = 2; ctx.strokeStyle = '#f6d365'; ctx.stroke(); }
      if (c.n > 1) { ctx.fillStyle = '#1a1006'; ctx.font = '700 ' + (rad > 16 ? 12 : 11) + 'px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(c.n > 9999 ? Math.round(c.n / 1000) + 'k' : String(c.n), x, y + .5); }
    });
  }
  function hit(pt) {
    var best = null, bd = 1e9;
    for (var i = items.length - 1; i >= 0; i--) { var it = items[i], dx = it.x - pt.x, dy = it.y - pt.y, d = Math.sqrt(dx * dx + dy * dy); if (d <= it.r + 5 && d < bd) { bd = d; best = it; } }
    return best ? best.c : null;
  }
  // перейти до станції чи групи
  function flyTo(s, z) { map.setView([s.lat, s.lng], Math.max(map.getZoom(), z || 8)); }
  function fitCluster(c) {
    var a = [R.yToLat(c.maxY), R.xToLng(c.minX)], b = [R.yToLat(c.minY), R.xToLng(c.maxX)];
    if (Math.abs(c.maxX - c.minX) < 1e-6 && Math.abs(c.maxY - c.minY) < 1e-6) return false; // усі в одній точці: масштаб не допоможе
    map.fitBounds([a, b], { padding: [60, 60], maxZoom: map.getMaxZoom() });
    return true;
  }
  window.RadioMap = {
    init: init, setBase: setBase, setStations: setStations, redraw: redraw, flyTo: flyTo, fitCluster: fitCluster,
    setFavs: function (f) { favs = f || {}; schedule(); }, setPlaying: function (id) { playingId = id || ''; schedule(); },
    onLoading: function (f) { loadCb = f; },
    fadeIn: function () { canvas.classList.remove('rm-fade'); void canvas.offsetWidth; canvas.classList.add('rm-fade'); }, // CSS-анімація, а не inline transition: вона зламала б плавний зум полотна
    on: function (n, f) { handlers[n] = f; }, base: function () { return cur; }, baseKeys: BASE,
    view: function () { var c = map.getCenter(); return [+c.lat.toFixed(4), +c.lng.toFixed(4), map.getZoom()]; }, map: function () { return map; }
  };
})();
