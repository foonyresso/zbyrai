// Що тут: тести перевірки координат станцій за країною (swap/знак/сумнівні/нулі) і її підключення в prepareAll та фільтр. Запуск: node radio-map/test/geo.test.js
const assert = require('node:assert'), G = require('../radio-geo.js'), R = require('../radio-core.js');
let failed = 0;
const test = (name, fn) => { try { fn(); console.log('  ok  ', name); } catch (e) { failed++; console.log('  FAIL', name, '\n      ', e.message); } };
const raw = (id, cc, country, lat, lng) => ({ stationuuid: id, name: 'S ' + id, url_resolved: 'https://x/' + id, geo_lat: lat, geo_long: lng, countrycode: cc, country, votes: 1 });
const prep = (list) => R.prepareAll(list.map(R.normalize).filter(Boolean));

test('точка у своїй країні лишається; Аляска, Реюньйон, Мальта (віддалені території й малі країни)', () => {
  assert.strictEqual(G.fix('a', 'NL', 'Netherlands', 52.3, 4.9).g, 0);
  assert.strictEqual(G.fix('a', 'US', '', 64.8, -147.7).g, 0); // Аляска
  assert.strictEqual(G.fix('a', 'FR', '', -21.1, 55.5).g, 0); // Реюньйон
  assert.strictEqual(G.fix('a', 'MT', '', 35.9, 14.4).g, 0);
  assert.strictEqual(G.fix('a', 'RU', '', 62, 95).g, 0); // Сибір: справжня Росія
});
test('переплутані широта й довгота виправляються', () => {
  const r = G.fix('a', 'NL', 'Netherlands', 4.9, 52.3); assert.deepStrictEqual([r.lat, r.lng, r.g], [52.3, 4.9, 1]);
});
test('хибний знак виправляється', () => {
  const r = G.fix('a', 'NL', 'Netherlands', -52.3, 4.9); assert.deepStrictEqual([r.lat, r.lng, r.g], [52.3, 4.9, 2]);
  const q = G.fix('a', 'DO', '', 18.5, 69.9); assert.deepStrictEqual([q.lat, q.lng, q.g], [18.5, -69.9, 2]);
});
test('не збіглось: сумнівна, біля центру країни, повторювано', () => {
  const r = G.fix('a', 'NE', 'The Niger', 62, 95), r2 = G.fix('a', 'NE', 'The Niger', 62, 95);
  assert.strictEqual(r.g, 3); assert.ok(G.inBoxes('NE', r.lat, r.lng)); assert.deepStrictEqual(r, r2);
  const r3 = G.fix('b', 'NE', 'The Niger', 62, 95); assert.notDeepStrictEqual([r.lat, r.lng], [r3.lat, r3.lng]); // розкид за id
});
test('нулі й нісенітниця відкидаються', () => {
  assert.strictEqual(G.fix('a', 'UA', '', 0, 0).g, 4); assert.strictEqual(G.fix('a', 'UA', '', 0.1, 0.2).g, 4);
  assert.strictEqual(G.fix('a', 'UA', '', 120, 10).g, 4); assert.strictEqual(G.fix('a', 'UA', '', NaN, 10).g, 4);
});
test('країна за назвою, коли немає коду («The Dominican Republic», «Russian Federation»)', () => {
  assert.strictEqual(G.resolve('', 'The Dominican Republic'), 'DO'); assert.strictEqual(G.resolve('', 'Russian Federation'), 'RU'); assert.strictEqual(G.resolve('xx', 'Narnia'), '');
  assert.strictEqual(G.fix('a', '', 'The Dominican Republic', 62, 95).g, 3);
});
test('невідома країна: точку не чіпаємо', () => { const r = G.fix('a', 'ZZ', 'Atlantis', 10, 10); assert.deepStrictEqual([r.lat, r.lng, r.g], [10, 10, 0]); });
test('prepareAll: лічильники, відкинуті не повертаються, повторний prepare не псує', () => {
  const all = prep([raw('1', 'NL', 'x', 52.3, 4.9), raw('2', 'NL', 'x', 4.9, 52.3), raw('3', 'NL', 'x', -52.3, 4.9), raw('4', 'NE', 'x', 62, 95), raw('5', 'NL', 'x', 0, 0), raw('6', 'NL', 'x', 1e-3, 1e-3)]);
  assert.deepStrictEqual(all.stats, { swapped: 1, flipped: 1, approx: 1, rejected: 1 }); // (0,0) відсікає normalize, (0.001, 0.001) геоперевірка
  assert.strictEqual(all.length, 4);
  const s2 = all.find(s => s.id === '2'); const lat = s2.lat; R.prepare(s2); assert.strictEqual(s2.lat, lat); assert.strictEqual(s2.olat, 4.9);
});
test('фільтр: сумнівні приховані, доки не ввімкнено', () => {
  const all = prep([raw('1', 'NL', 'x', 52.3, 4.9), raw('4', 'NE', 'x', 62, 95)]);
  assert.deepStrictEqual(R.filter(all, {}).map(s => s.id), ['1']);
  assert.strictEqual(R.filter(all, { approx: true }).length, 2);
});
console.log(failed ? `\n${failed} не пройдено` : '\nУсі перевірки пройдено');
process.exit(failed ? 1 : 0);
