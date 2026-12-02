// Що тут: тести логіки вимірювань (відстань, площа, формати, GeoJSON). Запуск: node world-map/test/measure.test.js
const assert = require('node:assert'), C = require('../measure-core.js');
let failed = 0;
const test = (n, f) => { try { f(); console.log('  ok  ', n); } catch (e) { failed++; console.log('  FAIL', n, '\n      ', e.message); } };
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, (m || '') + ` ${a} ≠ ${b}`);
test('градус довготи на екваторі ≈ 111,2 км', () => near(C.dist({ lat: 0, lng: 0 }, { lat: 0, lng: 1 }), 111195, 50));
test('Київ — Львів ≈ 470 км', () => near(C.dist({ lat: 50.45, lng: 30.52 }, { lat: 49.84, lng: 24.03 }) / 1000, 468, 6));
test('квадрат 1 км × 1 км ≈ 1 км²', () => {
  const dLat = 1000 / 111195, dLng = dLat / Math.cos(50 * Math.PI / 180);
  const sq = [{ lat: 50, lng: 30 }, { lat: 50, lng: 30 + dLng }, { lat: 50 + dLat, lng: 30 + dLng }, { lat: 50 + dLat, lng: 30 }];
  near(C.polyArea(sq), 1e6, 6000); near(C.pathLength(sq, true), 4000, 20);
});
test('менше 3 точок: площа 0', () => assert.strictEqual(C.polyArea([{ lat: 1, lng: 1 }]), 0));
test('формати відстані', () => { assert.ok(/^250 м$/.test(C.fmtLen(250))); assert.ok(C.fmtLen(2500).endsWith('км')); assert.ok(C.fmtLen(1609.344, 'mi').startsWith('1 ')); });
test('формати площі', () => { assert.ok(C.fmtArea(500).endsWith('м²')); assert.ok(C.fmtArea(50000).endsWith('га')); assert.ok(C.fmtArea(5e6).endsWith('км²')); assert.ok(C.fmtArea(10000, 'ha').startsWith('1 ')); });
test('GeoJSON туди й назад', () => {
  const s = [{ type: 'line', pts: [{ lat: 1, lng: 2 }, { lat: 3, lng: 4 }] }, { type: 'polygon', pts: [{ lat: 0, lng: 0 }, { lat: 0, lng: 1 }, { lat: 1, lng: 1 }] }];
  const g = C.toGeoJSON(s), back = C.fromGeoJSON(JSON.stringify(g));
  assert.strictEqual(g.features.length, 2); assert.deepStrictEqual(back, s);
});
test('помилки імпорту зрозумілі', () => { assert.throws(() => C.fromGeoJSON('abc'), /JSON/); assert.throws(() => C.fromGeoJSON({ type: 'FeatureCollection', features: [] }), /немає/); });
test('коло радіуса 1 км має площу ≈ π км²', () => near(C.polyArea(C.circlePts({ lat: 50, lng: 30 }, 1000, 180)), Math.PI * 1e6, 3e4));
test('антипод Києва в Тихому океані', () => { const a = C.antipode({ lat: 50.45, lng: 30.52 }); near(a.lat, -50.45, 1e-9); near(a.lng, -149.48, 1e-6); });
test('перенесення фігури зберігає площу', () => {
  const sq = [{ lat: 50, lng: 30 }, { lat: 50, lng: 31 }, { lat: 51, lng: 31 }, { lat: 51, lng: 30 }];
  const m = C.moveShape(sq, { lat: 0, lng: 20 }); near(C.polyArea(m) / C.polyArea(sq), 1, 0.01); near(C.centroid(m).lat, 0, 0.1);
});
test('describe: квадрат 1×1 км', () => {
  const dLat = 1000 / 111195, dLng = dLat / Math.cos(50 * Math.PI / 180);
  const d = C.describe({ type: 'polygon', pts: [{ lat: 50, lng: 30 }, { lat: 50, lng: 30 + dLng }, { lat: 50 + dLat, lng: 30 + dLng }, { lat: 50 + dLat, lng: 30 }] });
  assert.strictEqual(d.kind, 'polygon'); near(d.area, 1e6, 6000); near(d.perimeter, 4000, 20); near(d.longest.m, 1000, 6); near(d.bbox.widthM, 1000, 6); near(d.bbox.heightM, 1000, 6); assert.strictEqual(d.points, 4); near(d.center.lat, 50 + dLat / 2, 1e-4);
});
test('describe: лінія на схід має азимут ≈ 90° (Сх), на північ ≈ 0° (Пн)', () => {
  const e = C.describe({ type: 'line', pts: [{ lat: 0, lng: 0 }, { lat: 0, lng: 1 }] }), n = C.describe({ type: 'line', pts: [{ lat: 0, lng: 0 }, { lat: 1, lng: 0 }, { lat: 1, lng: 0.5 }] });
  assert.strictEqual(e.kind, 'line'); near(e.bearing, 90, 1e-6); assert.strictEqual(e.compass, 'Сх'); near(e.direct, 111195, 50);
  near(n.bearing, 26.7, 0.5); assert.strictEqual(n.compass, 'ПнСх'); assert.ok(n.length > n.direct); near(n.longest.m, 111195, 50);
  assert.strictEqual(C.compass(350), 'Пн'); assert.strictEqual(C.compass(-90), 'Зх');
});
test('describe: коло радіуса 1 км (площа π км², довжина 2π км)', () => {
  const c = { lat: 50, lng: 30, r: 1000 }, d = C.describe({ type: 'polygon', circle: c, pts: C.circlePts(c, c.r, 120) });
  assert.strictEqual(d.kind, 'circle'); near(d.area, Math.PI * 1e6, 100); near(d.circumference, 2000 * Math.PI, 1); near(d.diameter, 2000, 1e-9); near(C.polyArea(C.circlePts(c, c.r, 360)), d.area, 400);
});
test('описи фігур без точок не падають', () => { assert.strictEqual(C.describe({ type: 'line', pts: [] }).kind, 'empty'); assert.strictEqual(C.describe({ type: 'line', pts: [{ lat: 1, lng: 1 }] }).kind, 'empty'); });
test('посилання, зсув і місцевий час', () => {
  assert.ok(C.mapLink({ lat: 50.45, lng: 30.52 }, 14).includes('mlat=50.450000&mlon=30.520000#map=14/50.45000/30.52000'));
  assert.strictEqual(C.fmtUtc(7200), 'UTC+2'); assert.strictEqual(C.fmtUtc(19800), 'UTC+5:30'); assert.strictEqual(C.fmtUtc(-10800), 'UTC−3');
  assert.strictEqual(C.localClock(7200, Date.UTC(2026, 11, 2, 10, 5)), '12:05'); assert.strictEqual(C.localClock(-3600, Date.UTC(2026, 11, 2, 0, 30)), '23:30');
});
test('антипод: двічі повертає в ту саму точку', () => { const p = { lat: 50.45, lng: 30.52 }, b = C.antipode(C.antipode(p)); near(b.lat, p.lat, 1e-9); near(b.lng, p.lng, 1e-9); near(C.dist(p, C.antipode(p)), Math.PI * 6371008.8, 1); });
test('радіус тіла: відстань на Місяці менша, площа теж, скидання повертає Землю', () => {
  const a = { lat: 0, lng: 0 }, b = { lat: 0, lng: 90 }, e = C.dist(a, b); C.setRadius(1737400); const m = C.dist(a, b);
  assert.ok(Math.abs(m / e - 1737400 / 6371008.8) < 1e-9); assert.ok(Math.abs(m - Math.PI / 2 * 1737400) < 1);
  C.setRadius(0); assert.ok(Math.abs(C.dist(a, b) - e) < 1e-6);
});
console.log(failed ? `\n${failed} не пройдено` : '\nУсі перевірки пройдено'); process.exit(failed ? 1 : 0);
