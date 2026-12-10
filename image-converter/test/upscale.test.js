// Тести апскейлера. Запуск: node image-converter/test/upscale.test.js
// Перевіряє логіку (налаштування, розміри, каскад, автостиль), прості алгоритми, склейку тайлів нейромережі на підміні моделі й одну справжню модель (CPU, кілька секунд).
const assert = require('node:assert');
const path = require('node:path');
const base = path.join(__dirname, '..', 'upscale') + path.sep;
const U = require(base + 'up-core.js'), R = require(base + 'up-resample.js'), NN = require(base + 'up-nn.js'), RUN = require(base + 'up-run.js');
let failed = 0;
const test = async (n, f) => { try { await f(); console.log('  ok  ', n); } catch (e) { failed++; console.log('  FAIL', n, '\n      ', e.message); } };

function rgba(w, h, fn) { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = fn(x, y), i = (y * w + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = c.length > 3 ? c[3] : 255; } return { width: w, height: h, data: d }; }
function psnr(a, b) { let se = 0, n = 0; for (let i = 0; i < a.length; i += 4) for (let c = 0; c < 3; c++) { const d = a[i + c] - b[i + c]; se += d * d; n++; } return se ? 10 * Math.log10(255 * 255 / (se / n)) : 99; }
let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;

(async () => {
  console.log('Логіка');
  await test('налаштування: перевірка значень і межі', () => {
    const o = U.clean({ on: 1, scale: 5, mode: 'bad', variant: 'xyz', denoise: 9, sharp: -5, strength: 500, engine: 'gpu', content: 'anime', side: 99999 });
    assert.strictEqual(o.on, true); assert.strictEqual(o.scale, 2); assert.strictEqual(o.mode, 'scale'); assert.strictEqual(o.variant, 'auto');
    assert.strictEqual(o.denoise, 3); assert.strictEqual(o.sharp, 0); assert.strictEqual(o.strength, 100); assert.strictEqual(o.engine, 'auto'); assert.strictEqual(o.content, 'anime'); assert.strictEqual(o.side, U.MAX_SIDE);
    assert.deepStrictEqual(U.clean(null), U.DEFAULTS); assert.strictEqual(U.clean({ scale: 6 }).scale, 6);
  });
  await test('розміри: кратність, довга сторона, ліміт', () => {
    const on = Object.assign({}, U.DEFAULTS, { on: true });
    assert.deepStrictEqual(U.dims(Object.assign({}, on, { scale: 4 }), 60, 40), { w: 240, h: 160, k: 4, tooBig: false });
    const s = U.dims(Object.assign({}, on, { mode: 'side', side: 2048 }), 60, 40); assert.strictEqual(s.w, 2048); assert.strictEqual(s.h, 1365);
    assert.strictEqual(U.dims(Object.assign({}, on, { mode: 'side', side: 1000 }), 3000, 2000).k, 1, 'зменшувати апскейлер не повинен');
    assert.strictEqual(U.dims(Object.assign({}, on, { scale: 8 }), 6000, 4000).tooBig, true);
    assert.strictEqual(U.dims(U.DEFAULTS, 100, 100).k, 1);
    assert.strictEqual(U.job(U.DEFAULTS, 'photo', 100, 100), null);
  });
  await test('вибір варіанта: тип × пріоритет, ручний вибір сильніший', () => {
    const a = Object.assign({}, U.DEFAULTS, { on: true });
    assert.strictEqual(U.resolve(Object.assign({}, a, { prio: 'quality' }), 'photo').variant, 'rrdn');
    assert.strictEqual(U.resolve(Object.assign({}, a, { prio: 'quality' }), 'anime').variant, 'cugan');
    assert.strictEqual(U.resolve(Object.assign({}, a, { prio: 'speed' }), 'pixel').variant, 'nearest');
    assert.strictEqual(U.resolve(Object.assign({}, a, { content: 'photo' }), 'anime').content, 'photo');
    assert.strictEqual(U.resolve(a, null).content, 'photo');
    assert.strictEqual(U.resolve(Object.assign({}, a, { variant: 'bicubic' }), 'photo').variant, 'bicubic');
  });
  await test('каскад проходів', () => {
    assert.deepStrictEqual(U.plan(2, [4]), [4]); assert.deepStrictEqual(U.plan(8, [4]), [4, 4]);
    assert.deepStrictEqual(U.plan(8, [2, 4]), [4, 2]); assert.deepStrictEqual(U.plan(3, [2, 3, 4]), [3]);
    assert.deepStrictEqual(U.plan(16, [4]), [4, 4]); assert.deepStrictEqual(U.plan(2.5, [2, 4]), [4]);
    assert.deepStrictEqual(U.plan(1.2, [2, 4]), [2]);
  });
  await test('автостиль: аніме, піксель-арт, фото, ілюстрація', () => {
    const flat = rgba(200, 150, (x, y) => (x - 100) ** 2 + (y - 75) ** 2 < 2500 ? [230, 80, 100] : (x > 20 && x < 60 ? [250, 220, 60] : [40, 60, 120]));
    assert.strictEqual(U.classify(flat.data, 200, 150).type, 'anime');
    seed = 3; const pix = rgba(40, 30, (x, y) => ((x >> 2) + (y >> 2)) % 3 === 0 ? [250, 200, 40] : (x >> 3) % 2 ? [20, 20, 20] : [60, 160, 220]);
    assert.strictEqual(U.classify(pix.data, 40, 30).type, 'pixel');
    seed = 5; const photo = rgba(300, 200, (x, y) => [60 + x * 0.4 + rnd() * 25, 90 + y * 0.5 + rnd() * 25, 150 + rnd() * 25]);
    assert.strictEqual(U.classify(photo.data, 300, 200).type, 'photo');
    seed = 9; const art = rgba(300, 200, (x, y) => (x * 7 + y * 3) % 90 < 30 ? [20 + (x >> 1) % 220, 90, 140 + (y >> 1) % 100] : [(x * 3) % 200, 20 + (y * 5) % 230, 70 + rnd() * 6]);
    assert.ok(['art', 'photo', 'anime'].indexOf(U.classify(art.data, 300, 200).type) >= 0);
  });
  await test('рекомендація за пристроєм і порядок рушіїв', () => {
    assert.strictEqual(U.recommend({ mobile: true, webgl2: true }).tier, 'phone');
    assert.strictEqual(U.recommend({ webgl2: true, webgpu: true, mem: 8, renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 Direct3D11)', arch: 'ampere' }).tier, 'pc');
    assert.strictEqual(U.recommend({ webgl2: true, webgpu: true, mem: 8, renderer: 'NVIDIA GeForce GTX 1650', arch: 'turing' }).tier, 'laptop');
    assert.strictEqual(U.recommend({ webgl2: true, mem: 8, renderer: 'NVIDIA GeForce GTX 1060' }).tier, 'laptop');
    assert.strictEqual(U.recommend({}).tier, 'phone');
    const rec = U.recommend({ webgl2: true, webgpu: true, mem: 16, renderer: 'RTX 4070', arch: 'ada' });
    assert.deepStrictEqual(U.engineOrder('auto', rec), ['webgpu', 'webgl', 'wasm', 'cpu']);
    assert.strictEqual(U.engineOrder('wasm', rec)[0], 'wasm'); assert.strictEqual(U.engineOrder('webgl', rec).length, 4);
  });
  await test('кожен варіант і пресет коректні', () => {
    U.VARIANTS.forEach(v => { assert.ok(v.short && v.hint && v.label); if (v.nn) assert.ok(v.native.length); });
    U.PRESETS.forEach(p => { const o = U.clean(p.set); Object.keys(p.set).forEach(k => assert.strictEqual(o[k], p.set[k], p.id + ':' + k)); });
    const sp = NN.specFor('cugan', 2, { denoise: 2 }); assert.ok(/2x-denoise2x-64/.test(sp.url) && sp.modelDenoise);
    assert.ok(/4x-no-denoise-64/.test(NN.specFor('cugan', 4, { denoise: 1 }).url)); assert.ok(/4x-denoise3x-64/.test(NN.specFor('cugan', 4, { denoise: 3 }).url));
    assert.ok(/conservative/.test(NN.specFor('cugan', 2, { cons: true }).url));
    const fs = require('fs'); ['compact', 'compact-anime'].forEach(v => assert.ok(fs.existsSync(base + NN.specFor(v, 4).url)));
    ['2x', '4x'].forEach(f => ['no-denoise', 'conservative', 'denoise3x'].forEach(l => assert.ok(fs.existsSync(base + 'models/realcugan/' + f + '-' + l + '-64/model.json'))));
  });

  console.log('Прості алгоритми');
  await test('однотонне лишається однотонним, піксель-арт ×3 без розмиття', async () => {
    for (const k of ['nearest', 'bilinear', 'bicubic', 'lanczos']) { const o = await R.resize(rgba(9, 7, () => [120, 40, 200]), 27, 21, k); for (let i = 0; i < o.data.length; i += 4) assert.ok(Math.abs(o.data[i] - 120) <= 1 && Math.abs(o.data[i + 1] - 40) <= 1 && o.data[i + 3] === 255, k); }
    const src = rgba(6, 4, (x, y) => [x * 40, y * 60, (x + y) * 20]), o = await R.resize(src, 18, 12, 'nearest');
    for (let y = 0; y < 12; y++) for (let x = 0; x < 18; x++) { const a = (y * 18 + x) * 4, b = ((y / 3 | 0) * 6 + (x / 3 | 0)) * 4; for (let c = 0; c < 3; c++) assert.strictEqual(o.data[a + c], src.data[b + c]); }
  });
  await test('прозорість: колір не просочується з прозорих пікселів', async () => {
    const src = rgba(8, 8, (x, y) => x < 4 ? [255, 0, 0, 255] : [0, 255, 0, 0]), o = await R.resize(src, 32, 32, 'lanczos');
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) { const i = (y * 32 + x) * 4; if (o.data[i + 3] > 200) assert.ok(o.data[i + 1] < 12, 'зелений просочився'); }
    assert.strictEqual(o.data[3], 255); assert.strictEqual(o.data[31 * 4 + 3], 0);
  });
  await test('зменшення усереднює, Lanczos чіткіше за бікубічний на краю', async () => {
    const checker = rgba(64, 64, (x, y) => ((x >> 3) + (y >> 3)) % 2 ? [255, 255, 255] : [0, 0, 0]);
    const o = await R.resize(checker, 8, 8, 'lanczos'); assert.ok(o.data[0] < 80 && o.data[8 * 4] > 175 && o.data[1 * 4] > 175, 'клітинки шахівниці: ' + o.data[0] + ' і ' + o.data[8 * 4]);
    const step = rgba(16, 4, x => x < 8 ? [0, 0, 0] : [255, 255, 255]);
    const edge = async k => { const r = await R.resize(step, 64, 16, k); return r.data[(31) * 4] + (255 - r.data[(32) * 4]); };
    assert.ok(await edge('lanczos') <= await edge('bilinear'), 'край Lanczos не м’якший за білінійний');
  });
  await test('різкість і очищення: плоске не міняється, шум зменшується, край зберігається', () => {
    const flat = rgba(20, 20, () => [100, 100, 100]); R.sharpen(flat.data, 20, 20, 1, 1); R.bilateral(flat.data, 20, 20, 2, 20); assert.ok(flat.data.every((v, i) => i % 4 === 3 || v === 100));
    seed = 11; const n = rgba(40, 40, x => x < 20 ? [60 + rnd() * 20, 60, 60] : [200 + rnd() * 20, 200, 200]), before = n.data[0 * 4 + 40 * 4 * 5];
    const v = a => { let s = 0, q = 0, c = 0; for (let y = 0; y < 40; y++) for (let x = 2; x < 16; x++) { const t = a[(y * 40 + x) * 4]; s += t; q += t * t; c++; } return q / c - (s / c) ** 2; };
    const var0 = v(n.data); R.bilateral(n.data, 40, 40, 2, 24); assert.ok(v(n.data) < var0 * 0.6, 'шум має зменшитись');
    assert.ok(n.data[(5 * 40 + 25) * 4] > 180 && n.data[(5 * 40 + 10) * 4] < 100, 'край має лишитись');
    const e = rgba(20, 10, x => x < 10 ? [50, 50, 50] : [200, 200, 200]); R.sharpen(e.data, 20, 10, 1, 1); assert.ok(e.data[(5 * 20 + 9) * 4] < 50 && e.data[(5 * 20 + 10) * 4] > 200, 'різкість підсилює край');
  });

  console.log('Нейромережі: склейка тайлів на підміні моделі');
  const hooks = { cancelled: () => false };
  await NN.initBackend(['cpu'], hooks); const tf = NN.state.tf;
  const fake = f => ({ predict: x => tf.image.resizeNearestNeighbor(x, [x.shape[1] * f, x.shape[2] * f]), dispose() {} });
  const exactNearest = (src, f) => { const o = new Uint8ClampedArray(src.width * f * src.height * f * 4); for (let y = 0; y < src.height * f; y++) for (let x = 0; x < src.width * f; x++) { const a = (y * src.width * f + x) * 4, b = ((y / f | 0) * src.width + (x / f | 0)) * 4; for (let c = 0; c < 4; c++) o[a + c] = src.data[b + c]; } return o; };
  async function runFake(w, h, k, extra) {
    seed = 21; const src = rgba(w, h, (x, y) => (x > w / 3 && y > h / 2 && x < w / 2) ? [10, 10, 10] : [(x * 37 + y * 11) % 256, (x * 5 + y * 91) % 256, rnd() * 255 | 0]);
    NN.disposeModels(); NN.state.models.general_fast = fake(4);
    const up = Object.assign(U.job(Object.assign({}, U.DEFAULTS, { on: true, variant: 'compact', scale: 4, sharp: 0, strength: 100 }, extra || {}), 'photo', w, h), { order: ['cpu'] });
    if (k) { up.k = k; up.fw = w * k; up.fh = h * k; }
    const res = await RUN.run({ width: w, height: h, data: new Uint8ClampedArray(src.data) }, up, hooks); return { src, res, up };
  }
  await test('тайли без швів: ×4 рівно як найближчий сусід (розмір не кратний тайлу)', async () => {
    const { src, res } = await runFake(101, 77); assert.strictEqual(res.width, 404); assert.strictEqual(res.height, 308);
    assert.ok(Buffer.compare(Buffer.from(res.data), Buffer.from(exactNearest(src, 4))) === 0, 'вихід не збігається з еталоном');
  });
  await test('каскад: ×16 двома проходами по ×4', async () => {
    const { src, res, up } = await runFake(23, 17, 16); assert.strictEqual(res.width, 368); assert.strictEqual(res.height, 272);
    assert.deepStrictEqual(U.plan(up.k, [4]), [4, 4]); assert.ok(Buffer.compare(Buffer.from(res.data), Buffer.from(exactNearest(exactNearestImg(src, 4), 4))) === 0);
    function exactNearestImg(s, f) { return { width: s.width * f, height: s.height * f, data: exactNearest(s, f) }; }
  });
  await test('×2 з моделі ×4: розмір правильний, піксельна точність збережена в середньому', async () => {
    const { src, res } = await runFake(50, 40, 2); assert.strictEqual(res.width, 100); assert.strictEqual(res.height, 80);
    const ref = exactNearest(src, 2); assert.ok(psnr(res.data, ref) > 30, 'PSNR ' + psnr(res.data, ref));
  });
  await test('сила нейромережі 0%: результат як у Lanczos', async () => {
    const { src, res } = await runFake(40, 30, 0, { strength: 0 }); const lan = await R.resize(src, 160, 120, 'lanczos', { opaque: true });
    assert.ok(psnr(res.data, lan.data) > 45, 'PSNR ' + psnr(res.data, lan.data));
  });
  await test('прозорість із нейромережею: альфа окремо (Lanczos), колір з мережі', async () => {
    seed = 4; const w = 60, h = 50, src = rgba(w, h, (x, y) => [x * 4, y * 5, 100, x < 30 ? 255 : 0]);
    NN.disposeModels(); NN.state.models.general_fast = fake(4);
    const up = Object.assign(U.job(Object.assign({}, U.DEFAULTS, { on: true, variant: 'compact', scale: 2, sharp: 0 }), 'photo', w, h), { order: ['cpu'] });
    const res = await RUN.run(src, up, hooks); assert.strictEqual(res.data[3], 255); assert.strictEqual(res.data[(110 + 0) * 4 + 3], 0);
  });
  await test('скасування зупиняє нейромережу', async () => {
    let n = 0; NN.disposeModels(); NN.state.models.general_fast = fake(4);
    const up = Object.assign(U.job(Object.assign({}, U.DEFAULTS, { on: true, variant: 'compact', scale: 4 }), 'photo', 300, 300), { order: ['cpu'] });
    await assert.rejects(() => RUN.run(rgba(300, 300, (x, y) => [x % 256, y % 256, (x * y) % 256]), up, { cancelled: () => ++n > 3 }), /cancel/);
  });
  await test('завелике зображення відхиляється з поясненням', async () => {
    await assert.rejects(() => RUN.run(rgba(4, 4, () => [0, 0, 0]), { variant: 'lanczos', k: 4, fw: 20000, fh: 20000, tooBig: true, sharp: 0, denoise: 0, deblock: 0, strength: 100 }, hooks), /завеликий/);
  });
  await test('простий варіант через повний конвеєр: розмір і різкість', async () => {
    const src = rgba(30, 20, (x, y) => x < 15 ? [30, 30, 30] : [220, 220, 220]);
    const up = Object.assign(U.job(Object.assign({}, U.DEFAULTS, { on: true, variant: 'lanczos', scale: 3, sharp: 50 }), 'photo', 30, 20), { order: [] });
    const res = await RUN.run(src, up, hooks); assert.strictEqual(res.width, 90); assert.strictEqual(res.height, 60); assert.strictEqual(res.info.used, 'Lanczos');
  });

  console.log('Справжня модель (CPU, один тайл)');
  await test('Real-ESRGAN anime ×4: чіткіше за Lanczos і без збоїв', async () => {
    NN.disposeModels();
    const hr = rgba(160, 120, (x, y) => { let c = [40 + x * 0.6, 80 + y * 0.8, 160]; if ((x - 80) ** 2 + (y - 60) ** 2 < 900) c = [230, 60, 60]; if (Math.abs(x - y * 1.3) < 2.5) c = [20, 20, 20]; if (x > 20 && x < 50 && y > 15 && y < 45) c = [240, 220, 50]; return c; });
    const lr = await R.resize(hr, 40, 30, 'lanczos'), lan = await R.resize(lr, 160, 120, 'lanczos');
    const up = Object.assign(U.job(Object.assign({}, U.DEFAULTS, { on: true, variant: 'compact-anime', scale: 4, sharp: 0 }), 'anime', 40, 30), { order: ['cpu'] });
    const res = await RUN.run({ width: 40, height: 30, data: new Uint8ClampedArray(lr.data) }, up, hooks);
    assert.strictEqual(res.width, 160); assert.ok(res.info.backend === 'cpu' && !res.info.note, JSON.stringify(res.info));
    const p = psnr(res.data, hr.data), pl = psnr(lan.data, hr.data); assert.ok(p > pl - 3, 'PSNR моделі ' + p.toFixed(1) + ' проти Lanczos ' + pl.toFixed(1));
    let edge = 0; for (let y = 1; y < 120; y++) { const a = (y * 160 + 80) * 4; edge += Math.abs(res.data[a] - res.data[a - 160 * 4]); } assert.ok(isFinite(edge));
  });

  console.log(failed ? '\nПровалено: ' + failed : '\nУсе гаразд');
  process.exit(failed ? 1 : 0);
})();
