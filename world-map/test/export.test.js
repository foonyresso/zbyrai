// Що тут: тести математики експорту ділянки (пікселі, плитки, розбиття на файли, назви). Запуск: node world-map/test/export.test.js
const assert = require('node:assert'), X = require('../export-core.js');
let failed = 0;
const test = (n, f) => { try { f(); console.log('  ok  ', n); } catch (e) { failed++; console.log('  FAIL', n, '\n      ', e.message); } };
const world = { south: -85, north: 85, west: -180, east: 180 };
test('весь світ на масштабі 3 = 2048 пкс і 64 плитки', () => { const a = X.area(world, 3); assert.strictEqual(a.w, 2048); assert.ok(a.h >= 2040 && a.h <= 2048); assert.strictEqual(a.tx0, 0); assert.strictEqual(a.tx1, 7); });
test('координати туди й назад', () => { const z = 19, x = X.lngToX(30.5, z), y = X.latToY(50.4, z); assert.ok(Math.abs(X.xToLng(x, z) - 30.5) < 1e-9); assert.ok(Math.abs(X.yToLat(y, z) - 50.4) < 1e-9); });
test('кожен крок масштабу подвоює розмір', () => { const b = { south: 50, north: 50.01, west: 30, east: 30.02 }, a = X.area(b, 17), c = X.area(b, 18); assert.ok(Math.abs(c.w - 2 * a.w) <= 1); assert.ok(Math.abs(c.h - 2 * a.h) <= 1); });
test('розбиття: сторона й площа в межах, покриття повне без накладання', () => {
  const g = X.grid(20000, 9000, 8192); assert.strictEqual(g.cols, 3); assert.strictEqual(g.rows, 2);
  let sum = 0; g.parts.forEach(p => { assert.ok(p.w <= 8192 && p.h <= 8192 && p.w * p.h <= 8192 * 8192); sum += p.w * p.h; });
  assert.strictEqual(sum, 20000 * 9000);
});
test('розбиття: дрібна картинка = 1 частина', () => assert.strictEqual(X.grid(500, 300, 4096).parts.length, 1));
test('розбиття: вузька смуга не дає порожніх частин', () => { const g = X.grid(100000, 10, 4096); g.parts.forEach(p => assert.ok(p.w > 0 && p.h > 0)); assert.strictEqual(g.parts.reduce((s, p) => s + p.w * p.h, 0), 1e6); });
test('плитки частини покривають усі її пікселі', () => {
  const a = X.area({ south: 50.4, north: 50.5, west: 30.4, east: 30.6 }, 16), g = X.grid(a.w, a.h, 1000);
  g.parts.forEach(p => { const t = X.tilesOf(a, p); const xs = t.map(q => q.tx), ys = t.map(q => q.ty); assert.ok(t.every(q => q.dx > -256 && q.dx < p.w && q.dy > -256 && q.dy < p.h)); assert.ok(Math.max(...xs) >= Math.min(...xs)); });
  assert.strictEqual(X.tilesOf(a, g.parts[0]).length, ((Math.floor((a.px0 + g.parts[0].w - 1) / 256)) - a.tx0 + 1) * (Math.floor((a.py0 + g.parts[0].h - 1) / 256) - a.ty0 + 1));
});
test('перетин антимеридіана: індекси плиток загортаються', () => { assert.strictEqual(X.wrapX(-1, 3), 7); assert.strictEqual(X.wrapX(8, 3), 0); const a = X.area({ south: 0, north: 1, west: 179, east: 181 }, 5); assert.ok(a.tx1 >= 32 || a.tx0 < 0 || a.w > 0); });
test('нормалізація: ширина ≤ 360°, широта в межах Mercator', () => { const b = X.normBounds({ south: -90, north: 90, west: -400, east: 400 }); assert.ok(b.east - b.west <= 360); assert.ok(b.north <= 85.06 && b.south >= -85.06); });
test('авто-масштаб вміщує ділянку в один файл', () => { const b = { south: 50, north: 50.2, west: 30, east: 30.3 }, z = X.fitZoom(b, 8, 19, 4096), a = X.area(b, z); assert.ok(a.w <= 4096 && a.h <= 4096); if (z < 19) { const n = X.area(b, z + 1); assert.ok(n.w > 4096 || n.h > 4096); } });
test('план: WebP не більший за 16383, назви файлів з нулями', () => {
  const pl = X.plan({ south: 49, north: 51, west: 30, east: 33 }, { src: 'sat', zoom: 19, fmt: 'webp', side: 16384 });
  assert.ok(pl.grid.pw <= 16383 && pl.grid.ph <= 16383); assert.ok(pl.pieces > 9);
  assert.ok(/^a_z19_r\d{2}c\d{2}\.webp$/.test(X.fileName('a', pl, pl.grid.parts[0])));
  assert.strictEqual(X.fileName('a', X.plan({ south: 50, north: 50.001, west: 30, east: 30.001 }, { src: 'osm', zoom: 17, fmt: 'png' }), {}), 'a_z17.png');
});
test('запобіжник OSM менший, ніж Esri; адреса плитки', () => {
  assert.ok(X.SOURCES.osm.maxTiles < X.SOURCES.sat.maxTiles);
  assert.strictEqual(X.tileUrl('sat', 5, 3, 7), 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/5/7/3');
  assert.strictEqual(X.tileUrl('osm', 5, 3, 7), 'https://tile.openstreetmap.org/5/3/7.png');
});
test('формат розмірів', () => { assert.strictEqual(X.fmtBytes(500 * 1048576), '500 МБ'); assert.strictEqual(X.fmtBytes(1.5 * 1073741824), '1,5 ГБ'); assert.ok(X.fmtPx(64e6).includes('Мпкс')); });
test('масштаб «max»: схема OSM у межах запобіжника, супутник бере 19', () => {
  const b = { south: 50.44, north: 50.46, west: 30.50, east: 30.54 };
  const o = X.plan(b, { src: 'osm', zoom: 'max', fmt: 'png' }), s = X.plan(b, { src: 'sat', zoom: 'max', fmt: 'png' });
  assert.ok(o.zoom < 19 && !o.overLimit && o.tilesUnique <= 2000); assert.ok(X.area(b, o.zoom + 1).tiles > 2000);
  assert.strictEqual(s.zoom, 19); assert.ok(!s.overLimit);
  const huge = X.plan({ south: 40, north: 55, west: 20, east: 45 }, { src: 'sat', zoom: 'max', fmt: 'png' }); assert.ok(!huge.overLimit && huge.zoom < 19);
});
test('плитки ×2: картинка вдвічі більша, плиток стільки ж', () => {
  const b = { south: 50.44, north: 50.45, west: 30.50, east: 30.52 };
  const one = X.area(b, 17), two = X.area(b, 17, 2);
  assert.ok(Math.abs(two.w - 2 * one.w) <= 1 && Math.abs(two.h - 2 * one.h) <= 1); assert.strictEqual(two.tiles, one.tiles); assert.strictEqual(two.ts, 512);
  const g = X.grid(two.w, two.h, 4096), t = X.tilesOf(two, g.parts[0]); assert.ok(t.every(q => q.dx > -512 && q.dx < two.w && q.dy > -512 && q.dy < two.h));
});
test('без CARTO: жодне джерело не вимагає ключа', () => { Object.values(X.SOURCES).forEach(s => assert.ok(!/cartocdn|carto\.com/.test(s.url))); });
test('схема «Вулиці» (Esri) вміщується з масштабом max', () => assert.ok(!X.plan({ south: 50.44, north: 50.46, west: 30.50, east: 30.54 }, { src: 'street', zoom: 'max' }).overLimit));
test('типова ділянка (екран 1300×800 на масштабі 17): z18 і z19 дозволені для Esri-карт', () => {
  const dLng = 1300 / (256 * Math.pow(2, 17)) * 360, dLat = 800 / (256 * Math.pow(2, 17)) * 360 * Math.cos(50.45 * Math.PI / 180);
  const b = { south: 50.45 - dLat / 2, north: 50.45 + dLat / 2, west: 30.52 - dLng / 2, east: 30.52 + dLng / 2 };
  ['sat', 'street', 'topo'].forEach(src => [17, 18, 19].forEach(z => { const p = X.plan(b, { src, zoom: z, fmt: 'png', overlays: ['bnd', 'road'] }); assert.ok(!p.overLimit, src + ' z' + z + ' заблоковано: ' + p.tilesUnique + ' > ' + p.maxTiles); assert.strictEqual(p.pieces, 1); }));
  const o18 = X.plan(b, { src: 'osm', zoom: 18, fmt: 'png' }), o19 = X.plan(b, { src: 'osm', zoom: 19, fmt: 'png' });
  assert.ok(!o18.overLimit && !o18.soft);
  assert.ok(!o19.overLimit && o19.soft); // OSM: понад 300 плиток лише м'яке попередження й підтвердження, не блокування
  assert.ok(X.plan({ south: 40, north: 55, west: 20, east: 45 }, { src: 'osm', zoom: 19, fmt: 'png' }).overLimit); // запобіжник 2000
  assert.ok(!X.plan(b, { src: 'street', zoom: 19, fmt: 'png' }).soft);
  assert.strictEqual(X.plan(b, { src: 'street', zoom: 'max', fmt: 'png' }).zoom, 19);
});
test('джерела карт: групи, найбільший масштаб, адреси без ключів', () => {
  const base = Object.keys(X.SOURCES).filter(k => !X.SOURCES[k].overlay);
  assert.ok(base.length >= 8); base.forEach(k => { const o = X.SOURCES[k]; assert.ok(X.KINDS[o.kind] && X.PROVIDERS[o.provider] && o.native >= 5 && o.desc && o.credit, k); assert.ok(/^https:\/\//.test(o.url) && !/key|token|apikey/i.test(o.url), k); });
  const b = { south: 50.45, north: 50.46, west: 30.5, east: 30.52 };
  const r = X.plan(b, { src: 'relief', zoom: 19, fmt: 'png' }); assert.strictEqual(r.zoom, 13); assert.strictEqual(r.zClamped, 13);
  assert.strictEqual(X.plan(b, { src: 'otm', zoom: 'max', fmt: 'png' }).zoom, 17);
  assert.strictEqual(X.plan(b, { src: 'sat', zoom: 19, fmt: 'png', overlays: ['bnd'] }).zClamped, 0);
  assert.ok(X.plan(b, { src: 'cyclo', zoom: 19, fmt: 'png' }).polite); assert.ok(!X.plan(b, { src: 'natgeo', zoom: 16, fmt: 'png' }).polite);
  assert.ok(X.tileUrl('osmfr', 3, 1, 2).startsWith('https://a.tile.openstreetmap.fr/osmfr/3/1/2'));
});
test('джерело × тип: пара однозначна, типи залежать від джерела, зміна джерела тримає тип', () => {
  const base = Object.keys(X.SOURCES).filter(k => !X.SOURCES[k].overlay);
  const pairs = base.map(k => X.SOURCES[k].provider + '/' + X.SOURCES[k].kind); assert.strictEqual(new Set(pairs).size, pairs.length); // жодних двох шарів з однаковою парою
  base.forEach(k => assert.strictEqual(X.layerFor(X.SOURCES[k].provider, X.SOURCES[k].kind), k));
  assert.deepStrictEqual(X.kindsOf('esri'), ['sat', 'scheme', 'topo', 'relief']); assert.deepStrictEqual(X.kindsOf('usgs'), ['sat', 'topo']); assert.deepStrictEqual(X.kindsOf('eox'), ['sat', 'relief']); assert.deepStrictEqual(X.kindsOf('osm'), ['scheme']); assert.ok(X.kindsOf('cyclo').length === 1);
  assert.strictEqual(X.nearestKind('esri', 'topo'), 'topo'); assert.strictEqual(X.nearestKind('osm', 'sat'), 'scheme'); assert.strictEqual(X.nearestKind('otm', 'sat'), 'topo'); assert.strictEqual(X.nearestKind('cyclo', 'topo'), 'bike');
  assert.strictEqual(X.layerFor('osmfr', X.nearestKind('osmfr', 'scheme')), 'osmfr');
  assert.ok(X.providersList().length >= 10);
  const b = { south: 50.45, north: 50.46, west: 30.5, east: 30.52 };
  assert.deepStrictEqual(X.plan(b, { src: 'sat', zoom: 15, fmt: 'png', overlays: ['bnd', 'rail'] }).layers, ['sat', 'bnd']); // OpenRailwayMap лише на карті
  assert.strictEqual(X.plan(b, { src: 'eox', zoom: 'max', fmt: 'png' }).zoom, 14); assert.ok(X.plan(b, { src: 'hot', zoom: 17, fmt: 'png' }).polite);
});
test('кожне джерело має ліцензію й підпис для інтерфейсу', () => { Object.keys(X.SOURCES).forEach(k => { const o = X.SOURCES[k]; assert.ok(o.credit, k); if (!o.overlay) assert.ok(o.license, k); }); });
test('небесні тіла: рівнопрозірна проєкція, плитки Trek, радіуси, звичайна Земля не змінилась', () => {
  assert.deepStrictEqual(X.providersList('moon'), ['trek_moon']); assert.ok(X.providersList().every(p => !/^trek_/.test(p)));
  assert.deepStrictEqual(X.kindsOf('trek_mercury').sort(), ['color', 'mosaic']);
  assert.ok(Math.abs(X.BODIES.moon.R - 1737400) < 1 && Math.abs(X.BODIES.mars.R - 3389500) < 1 && X.BODIES.earth.crs === 'merc');
  assert.strictEqual(X.lngToX(180, 0, 'eq'), 512); assert.strictEqual(X.latToY(-90, 0, 'eq'), 256); assert.strictEqual(X.lngToX(180, 0), 256);
  assert.ok(Math.abs(X.yToLat(X.latToY(33, 4, 'eq'), 4, 'eq') - 33) < 1e-9 && Math.abs(X.xToLng(X.lngToX(-100, 4, 'eq'), 4, 'eq') + 100) < 1e-9);
  assert.strictEqual(X.wrapX(-1, 3, 'eq'), 15); assert.strictEqual(X.wrapX(-1, 3), 7);
  assert.strictEqual(X.tileUrl('marsviking', 3, 5, 2), 'https://trek.nasa.gov/tiles/Mars/EQ/Mars_Viking_MDIM21_ClrMosaic_global_232m/1.0.0/default/default028mm/3/2/5.jpg');
  const b = { south: -10, north: 10, west: 20, east: 50 };
  const p = X.plan(b, { src: 'moonlola', zoom: 'max', fmt: 'png', overlays: ['bnd'] });
  assert.strictEqual(p.zoom, 5); assert.deepStrictEqual(p.layers, ['moonlola']); assert.strictEqual(p.crs, 'eq'); assert.strictEqual(p.body, 'moon');
  assert.strictEqual(X.plan(b, { src: 'ceres', zoom: 19, fmt: 'png' }).zClamped, 5);
  assert.ok(X.plan({ south: -90, north: 90, west: -180, east: 180 }, { src: 'marsmola', zoom: 'auto', fmt: 'jpg' }).area.h > 0);
});
console.log(failed ? `\n${failed} не пройдено` : '\nУсі перевірки пройдено');
process.exit(failed ? 1 : 0);
