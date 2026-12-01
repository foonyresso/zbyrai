// Тести логіки тегера: node sd-remote/test/tagger-core.test.js
const assert = require('node:assert'); const T = require('../tagger.js'); let failed = 0;
const test = (n, f) => { try { f(); console.log('  ok  ', n); } catch (e) { failed++; console.log('  FAIL', n, '\n      ', e.message); } };
const raw = [['1girl', 0.99], ['full body', 0.95], ['long hair', 0.9], ['smile', 0.5], ['painting (medium)', 0.45], ['blue eyes', 0.2]];
const o = { threshold: 0.35, banned: true, sort: 'conf', weights: false, escape: false };
test('4 моделі з рекомендованим порогом у межах діапазону й описами', () => {
  assert.deepEqual(T.MODELS.map(m => m.key), ['eva02', 'swinv2', 'moat', 'tresnet']);
  T.MODELS.forEach(m => { assert.ok(m.rec >= m.range[0] && m.rec <= m.range[1], m.key); assert.ok(m.desc.length > 40 && m.advice.length > 40 && m.size && m.name, m.key); });
  assert.equal(T.MODELS.find(m => m.key === 'tresnet').rec, 0.7);
});
test('поріг за замовчуванням окремий для кожної моделі', () => {
  const rec = k => T.MODELS.find(m => m.key === k).rec;
  assert.deepEqual([rec('eva02'), rec('swinv2'), rec('moat'), rec('tresnet')], [0.15, 0.3, 0.35, 0.7]);
  assert.equal(T.DEF.threshold, rec(T.DEF.model)); assert.equal(T.DEF.thrUser, false);
  T.MODELS.forEach(m => assert.ok(m.advice.includes(m.rec.toFixed(2)), 'порада називає поріг ' + m.key));
});
test('перемикання моделі: стандартний поріг переходить у нову модель, свій лишається', () => {
  assert.equal(T.thrOnSwitch({ threshold: 0.15, thrUser: false }, 'tresnet'), 0.7);   // не чіпав: у нової моделі свій стандартний
  assert.equal(T.thrOnSwitch({ threshold: 0.7, thrUser: false }, 'eva02'), 0.15);
  assert.equal(T.thrOnSwitch({ threshold: 0.5, thrUser: true }, 'swinv2'), 0.5);      // змінив сам: не затираємо
  assert.equal(T.thrUserOf(0.15, 'eva02'), false); assert.equal(T.thrUserOf(0.16, 'eva02'), true);
  assert.equal(T.thrUserOf(0.3, 'swinv2'), false); assert.equal(T.thrUserOf(0.35, 'swinv2'), true);   // 0.35 — стандартне вже не для swinv2
});
test('старі збережені налаштування: нічого не змінював → нові стандартні, змінював → лишається', () => {
  assert.deepEqual(T.thrLoad({ model: 'eva02', threshold: 0.4 }), { threshold: 0.15, thrUser: false });   // було старе стандартне
  assert.deepEqual(T.thrLoad({ model: 'swinv2', threshold: 0.35 }), { threshold: 0.3, thrUser: false });
  assert.deepEqual(T.thrLoad({ model: 'tresnet', threshold: 0.7 }), { threshold: 0.7, thrUser: false });
  assert.deepEqual(T.thrLoad({ model: 'moat', threshold: 0.5 }), { threshold: 0.5, thrUser: true });      // власне значення
  assert.deepEqual(T.thrLoad({ model: 'eva02', threshold: 0.4, thrUser: true }), { threshold: 0.4, thrUser: true });   // прапорець поважаємо
  assert.deepEqual(T.thrLoad({ model: 'eva02', threshold: 0.4, thrUser: false }), { threshold: 0.15, thrUser: false });
  assert.deepEqual(T.thrLoad({ model: 'moat', threshold: 'abc' }), { threshold: 0.35, thrUser: false });  // зіпсоване → стандартне
  assert.deepEqual(T.thrLoad({ model: 'moat', threshold: 7 }), { threshold: 0.35, thrUser: false });
  assert.deepEqual(T.thrLoad({}), { threshold: 0.3, thrUser: false });                                    // нічого не збережено: swinv2
});
test('build: поріг, заборонені, сортування', () => {
  assert.equal(T.build(raw, o), '1girl, long hair, smile');
  assert.equal(T.build(raw, Object.assign({}, o, { banned: false })), '1girl, full body, long hair, smile, painting (medium)');
  assert.equal(T.build(raw, Object.assign({}, o, { sort: 'alpha' })), '1girl, long hair, smile');
  assert.equal(T.build(raw, Object.assign({}, o, { threshold: 0.8 })), '1girl, long hair');
});
test('build: вага й екранування дужок', () => {
  assert.equal(T.build(raw, Object.assign({}, o, { weights: true })), '(1girl:0.99), (long hair:0.9), (smile:0.5)');
  assert.equal(T.build([['painting (medium)', 0.9]], { threshold: 0.3, banned: false, sort: 'conf', weights: false, escape: true }), 'painting \\(medium\\)');
  assert.equal(T.build(null, o), '');
});
test('build: власний список заборонених', () => {
  assert.equal(T.build(raw, Object.assign({}, o, { banList: ['smile'] })), '1girl, full body, long hair, painting (medium)');
  assert.equal(T.build(raw, Object.assign({}, o, { banList: [] })), '1girl, full body, long hair, smile, painting (medium)');
  assert.equal(T.build(raw, Object.assign({}, o, { banList: null })), '1girl, long hair, smile');
});
const mk = (id, extra) => Object.assign({ id: id, ts: 1, srcId: 's', thumb: '', model: 'swinv2', thr: 0.35, n: 1, text: 'a', tags: [['a', 0.9]], rating: [] }, extra);
test('історія: нові зверху, ліміт кількості, повторний id замінює запис', () => {
  let l = [];
  for (let i = 0; i < 5; i++) l = T.histAdd(l, mk('t' + i), 3);
  assert.deepEqual(l.map(x => x.id), ['t4', 't3', 't2']);
  l = T.histAdd(l, mk('t3', { n: 9 }), 3);
  assert.deepEqual(l.map(x => x.id), ['t3', 't4', 't2']); assert.equal(l[0].n, 9);
});
test('історія: ліміт розміру викидає найстаріші, але лишає найновіший запис', () => {
  const big = i => mk('b' + i, { thumb: 'x'.repeat(3000) });
  let l = []; for (let i = 0; i < 10; i++) l = T.histAdd(l, big(i), 20, 10000);
  assert.ok(JSON.stringify(l).length <= 10000 && l.length >= 2 && l[0].id === 'b9');
  assert.equal(T.histAdd([], mk('z', { thumb: 'x'.repeat(50000) }), 20, 1000).length, 1);
});
test('історія: histClean відкидає зіпсовані записи, histTags — теги нижче 0.05', () => {
  assert.deepEqual(T.histClean(null), []);
  assert.deepEqual(T.histClean([mk('ok'), { id: 1 }, null, { id: 'x', tags: 'no', text: '', ts: 1 }]).map(x => x.id), ['ok']);
  assert.deepEqual(T.histTags([['a', 0.91234], ['b', 0.1], ['c', 0.15], ['d', 0.04], null]), [['a', 0.912], ['b', 0.1], ['c', 0.15]]);
});
console.log(failed ? `\n${failed} не пройдено` : '\nУсі перевірки пройдено'); process.exit(failed ? 1 : 0);
