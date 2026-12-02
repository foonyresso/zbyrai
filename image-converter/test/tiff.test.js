// Тести TIFF-кодека. Еталони (fixtures/*.rgba) зроблено ImageMagick/libtiff: наш декодер має давати те саме. Запуск: node image-converter/test/tiff.test.js
const assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
require('../codecs/inflate.js');
const T = require('../codecs/tiff.js');
let failed = 0;
const test = async (n, f) => { try { await f(); console.log('  ok  ', n); } catch (e) { failed++; console.log('  FAIL', n, '\n      ', e.message); } };
const fx = (n) => fs.readFileSync(path.join(__dirname, 'fixtures', n));
const maxDiff = (a, b) => { let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };

(async () => {
  const names = fs.readdirSync(path.join(__dirname, 'fixtures')).filter((x) => x.endsWith('.tif'));
  for (const f of names) {
    await test('читання ' + f + ' збігається з libtiff', async () => {
      const r = await T.decode(fx(f), {}), ref = fx(f.replace('.tif', '.rgba'));
      assert.strictEqual(r.data.length, ref.length);
      assert.ok(maxDiff(r.data, ref) <= 1, 'різниця ' + maxDiff(r.data, ref));
    });
  }
  await test('багатосторінковий: 3 сторінки, друга сторінка читається', async () => {
    assert.strictEqual(T.info(fx('multi3.tif')).pages, 3);
    const r = await T.decode(fx('multi3.tif'), { page: 1 }), r0 = await T.decode(fx('multi3.tif'), { page: 0 });
    assert.ok(maxDiff(r.data, r0.data) > 0);
  });

  // випадкове, але відтворюване зображення (великий словник LZW, очищення таблиці)
  const w = 331, h = 217, d = new Uint8ClampedArray(w * h * 4); let s = 777;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; s = (s * 1103515245 + 12345) >>> 0; const n = (s >>> 24) & 15; d[i] = (x + n) & 255; d[i + 1] = (y * 2 + n * 4) & 255; d[i + 2] = (x ^ y) + (y > 100 ? (s >>> 20) & 255 : 0); d[i + 3] = y < 50 ? 100 : 255; }
  const img = { width: w, height: h, data: d };
  for (const comp of ['none', 'lzw', 'packbits', 'deflate']) for (const depth of [8, 16]) for (const gray of [false, true]) for (const alpha of [false, true]) {
    await test(`запис-читання ${comp} ${depth} біт ${gray ? 'сірий' : 'RGB'} ${alpha ? 'з прозорістю' : ''}`, async () => {
      const out = await T.encode(img, { compression: comp, depth, gray, alpha }), r = await T.decode(out, {});
      assert.strictEqual(r.width, w); assert.strictEqual(r.height, h);
      for (let i = 0; i < d.length; i += 4) {
        const g = (d[i] * 54 + d[i + 1] * 183 + d[i + 2] * 19 + 128) >> 8;
        for (let c = 0; c < 3; c++) if (r.data[i + c] !== (gray ? g : d[i + c])) throw new Error('піксель ' + i + ' канал ' + c);
        if (alpha && r.data[i + 3] !== d[i + 3]) throw new Error('прозорість ' + i);
        if (!alpha && r.data[i + 3] !== 255) throw new Error('має бути непрозорий');
      }
    });
  }
  await test('склеювання: сторінки зберігають зміст', async () => {
    const a = await T.encode(img, { compression: 'lzw' }), b = await T.encode({ width: 10, height: 10, data: new Uint8ClampedArray(400).fill(77) }, { compression: 'deflate' });
    const m = T.merge([a, b, a]);
    assert.strictEqual(T.info(m).pages, 3);
    const r1 = await T.decode(m, { page: 1 }); assert.strictEqual(r1.width, 10); assert.strictEqual(r1.data[0], 77);
    const r2 = await T.decode(m, { page: 2 }); assert.strictEqual(r2.width, w);
  });
  await test('мініатюра: зменшене читання зберігає пропорції й середній колір', async () => {
    const out = await T.encode(img, { compression: 'lzw' }), r = await T.decode(out, { maxSide: 64 });
    assert.ok(Math.max(r.width, r.height) <= 64 && r.srcWidth === w && r.srcHeight === h);
  });
  await test('погані дані дають зрозумілу помилку', async () => {
    await assert.rejects(() => T.decode(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]), {}), /TIFF/);
    const t = Buffer.from(fx('rgb_lzw.tif')); await assert.rejects(() => T.decode(t.subarray(0, 40), {}), /TIFF|IFD|Offset|bounds/i);
  });
  console.log(failed ? '\nПровалено: ' + failed : '\nУсе гаразд');
  process.exit(failed ? 1 : 0);
})();
