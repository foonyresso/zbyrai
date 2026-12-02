// Що тут: тести логіки «Радіокарти» (запис станції, фільтри, кластеризація, ICY, проксі, файл обраного). Запуск: node radio-map/test/radio.test.js
const assert = require('node:assert'), R = require('../radio-core.js');
let failed = 0;
const test = (name, fn) => { try { fn(); console.log('  ok  ', name); } catch (e) { failed++; console.log('  FAIL', name, '\n      ', e.message); } };
const raw = (o) => Object.assign({ stationuuid: 'u1', name: ' Радіо Тест ', url: 'http://a/b', url_resolved: 'https://a/b', geo_lat: 50.4, geo_long: 30.5, country: 'Ukraine', countrycode: 'ua', tags: 'Rock, Pop ,', language: 'Ukrainian', bitrate: 128, codec: 'mp3', votes: 5 }, o || {});
const mk = (o) => R.prepare(R.normalize(raw(o)));

test('normalize: стискає запис, бере url_resolved, теги в нижньому регістрі', () => {
  const s = R.normalize(raw());
  assert.strictEqual(s.n, 'Радіо Тест'); assert.strictEqual(s.u, 'https://a/b'); assert.strictEqual(s.t, 'rock,pop'); assert.strictEqual(s.cc, 'UA'); assert.strictEqual(s.k, 'MP3');
});
test('normalize: відкидає без координат, з (0,0), без uuid, не http(s)', () => {
  assert.strictEqual(R.normalize(raw({ geo_lat: null })), null);
  assert.strictEqual(R.normalize(raw({ geo_lat: 0, geo_long: 0 })), null);
  assert.strictEqual(R.normalize(raw({ stationuuid: '' })), null);
  assert.strictEqual(R.normalize(raw({ url_resolved: 'rtmp://x', url: 'rtmp://x' })), null);
  assert.strictEqual(R.normalize(raw({ geo_lat: 123 })), null);
});
test('mercator: центр світу й межі', () => {
  const c = R.mercator(0, 0); assert.ok(Math.abs(c.x - .5) < 1e-9 && Math.abs(c.y - .5) < 1e-9);
  assert.ok(Math.abs(R.mercator(85.05112878, -180).y) < 1e-6); assert.ok(Math.abs(R.yToLat(R.mercator(50, 10).y) - 50) < 1e-9);
});
test('filter: пошук за назвою, країною, жанром, мовою, https, бітрейтом, обраним', () => {
  const a = mk(), b = mk({ stationuuid: 'u2', name: 'Jazz FM', countrycode: 'DE', tags: 'jazz', language: 'german', url_resolved: 'http://x/y', bitrate: 64 });
  const L = [a, b];
  assert.deepStrictEqual(R.filter(L, { q: 'тест' }).map(s => s.id), ['u1']);
  assert.deepStrictEqual(R.filter(L, { q: 'jazz fm' }).map(s => s.id), ['u2']);
  assert.deepStrictEqual(R.filter(L, { cc: 'DE' }).map(s => s.id), ['u2']);
  assert.deepStrictEqual(R.filter(L, { tag: 'pop' }).map(s => s.id), ['u1']);
  assert.deepStrictEqual(R.filter(L, { tag: 'po' }).map(s => s.id), []);
  assert.deepStrictEqual(R.filter(L, { lang: 'german' }).map(s => s.id), ['u2']);
  assert.deepStrictEqual(R.filter(L, { httpsOnly: true }).map(s => s.id), ['u1']);
  assert.deepStrictEqual(R.filter(L, { minBr: 100 }).map(s => s.id), ['u1']);
  assert.deepStrictEqual(R.filter(L, { favOnly: true, favSet: { u2: 1 } }).map(s => s.id), ['u2']);
  assert.deepStrictEqual(R.filter(L, { hideBad: true, bad: { u1: 1 } }).map(s => s.id), ['u2']);
});
test('countBy: рахує країни й теги', () => {
  const L = [mk(), mk({ stationuuid: 'u2', tags: 'rock' }), mk({ stationuuid: 'u3', tags: 'jazz', countrycode: 'DE', country: 'Germany' })];
  assert.deepStrictEqual(R.countBy(L, 't', true).slice(0, 2).map(e => [e.key, e.n]), [['rock', 2], ['jazz', 1]]);
  const c = R.countBy(L, 'cc', false, 'c'); assert.strictEqual(c[0].key, 'UA'); assert.strictEqual(c[0].label, 'Ukraine'); assert.strictEqual(c[0].n, 2);
});
test('cluster: близькі зливаються, далекі ні; поза вікном відкидаються', () => {
  const a = mk({ stationuuid: 'a', geo_lat: 50, geo_long: 30 }), b = mk({ stationuuid: 'b', geo_lat: 50.01, geo_long: 30.01, votes: 99 }), c = mk({ stationuuid: 'c', geo_lat: -30, geo_long: 100 });
  const W = 256 * 4, all = [0, 0, W, W];
  const cl = R.cluster([a, b, c], 2, 48, all); assert.strictEqual(cl.length, 2);
  const big = cl.find(x => x.n === 2); assert.ok(big && big.st.id === 'b');
  assert.strictEqual(R.cluster([a, b, c], 12, 24, [0, 0, 10, 10]).length, 0);
  assert.strictEqual(R.cluster([a, b], 18, 24, [0, 0, 256 * Math.pow(2, 18), 256 * Math.pow(2, 18)]).length, 2);
});
test('ICY: витягує назву треку, чекає на дані, пусті блоки', () => {
  const meta = Buffer.from("StreamTitle='Artist - Пісня';StreamUrl='';"), pad = Buffer.alloc(Math.ceil(meta.length / 16) * 16); meta.copy(pad);
  const metaint = 10, buf = Buffer.concat([Buffer.alloc(metaint, 1), Buffer.from([pad.length / 16]), pad]);
  assert.deepStrictEqual(R.icyExtract(new Uint8Array(buf), metaint), { title: 'Artist - Пісня' });
  assert.strictEqual(R.icyExtract(new Uint8Array(buf.subarray(0, 15)), metaint), null);
  assert.deepStrictEqual(R.icyExtract(new Uint8Array(Buffer.concat([Buffer.alloc(metaint), Buffer.from([0])])), metaint), { title: '' });
  assert.strictEqual(R.icyExtract(new Uint8Array(5), 0), null);
});
test('проксі: шаблон потрібен https і {url}; playable', () => {
  assert.ok(R.proxyValid('')); assert.ok(R.proxyValid('https://p.example/?u={url}')); assert.ok(!R.proxyValid('https://p.example/')); assert.ok(!R.proxyValid('http://p/?u={url}'));
  assert.strictEqual(R.proxied('https://p.example/?u={url}', 'http://a/b?c=d'), 'https://p.example/?u=http%3A%2F%2Fa%2Fb%3Fc%3Dd');
  assert.strictEqual(R.proxied('', 'http://a'), 'http://a');
  const h = mk({ url_resolved: 'http://a/b' }), s = mk();
  assert.ok(!R.playable(h, true, '')); assert.ok(R.playable(h, true, 'https://p/?u={url}')); assert.ok(R.playable(h, false, '')); assert.ok(R.playable(s, true, ''));
});
test('файл обраного: збереження, розбір, злиття без дублів, чужий файл', () => {
  const a = mk(), b = mk({ stationuuid: 'u2' });
  const back = R.parseFav(R.favFile([a, b])); assert.strictEqual(back.length, 2); assert.strictEqual(back[0].x, undefined); assert.strictEqual(back[0].id, 'u1');
  assert.strictEqual(R.mergeFav(back, R.parseFav(R.favFile([b]))).length, 2);
  assert.throws(() => R.parseFav('{"a":1}')); assert.throws(() => R.parseFav('нісенітниця'));
  assert.strictEqual(R.parseFav(JSON.stringify([{ id: 'z', n: 'Z', u: 'https://z', lat: 1, lng: 2 }, { id: 'bad' }])).length, 1);
});
console.log(failed ? `\n${failed} не пройдено` : '\nУсі перевірки пройдено');
process.exit(failed ? 1 : 0);
