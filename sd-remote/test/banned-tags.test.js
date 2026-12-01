// Тести заборонених тегів: node sd-remote/test/banned-tags.test.js
const assert = require('node:assert'); const B = require('../banned-tags.js'); let failed = 0;
const test = (n, f) => { try { f(); console.log('  ok  ', n); } catch (e) { failed++; console.log('  FAIL', n, '\n      ', e.message); } };
test('список унікальний, нормалізований (малі літери, без підкреслень)', () => {
  assert.equal(new Set(B.LIST).size, B.LIST.length); B.LIST.forEach(t => { assert.equal(t, t.toLowerCase()); assert.ok(!t.includes('_') && t === t.trim() && !t.includes('  '), t); });
  ['full body', 'cowboy shot', 'portrait', 'watermark', 'painting (medium)', 'looking at camera', 'name tag', 'transparent background', 'iphone', 'phone', 'bar censor', 'highleg leotard'].forEach(t => assert.ok(B.LIST.includes(t), t));
});
test('isBanned: регістр і підкреслення не мають значення', () => {
  assert.ok(B.isBanned('Full_Body') && B.isBanned('iPhone') && B.isBanned('mole_under_eye') && B.isBanned(' Simple  Background '));
  assert.ok(!B.isBanned('1girl') && !B.isBanned('long hair') && !B.isBanned('smile'));
});
test('filter працює зі списком рядків і пар [тег, впевненість]', () => {
  assert.deepEqual(B.filter(['1girl', 'full_body', 'solo']), ['1girl', 'solo']);
  assert.deepEqual(B.filter([['1girl', 0.9], ['portrait', 0.8], ['smile', 0.5]]), [['1girl', 0.9], ['smile', 0.5]]);
});
console.log(failed ? `\n${failed} не пройдено` : '\nУсі перевірки пройдено'); process.exit(failed ? 1 : 0);
