// Тести «Доробити модель» на сторінці 3D: node sd-remote/test/refine-graph.test.js
const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path');
const WEB = path.join(__dirname, '..', 'comfyui', 'hero3d_ui', 'web');
const R = require(path.join(WEB, 'refine.js')); let failed = 0;
const test = (n, f) => { try { f(); console.log('  ok  ', n); } catch (e) { failed++; console.log('  FAIL', n, '\n      ', e.message); } };
const read = f => fs.readFileSync(path.join(WEB, f), 'utf8');
const base = { image: 'hero3d/a.png', meshPath: 'E:\\out\\3d\\hero_00001_.glb', strength: 2, resolution: 1024, faces: 150000, seed: 7, name: 'hero_00001_.glb', run: 'ab12cd34' };

test('усі посилання графа ведуть на наявні вузли', () => {
  const g = R.graph(base);
  for (const [id, node] of Object.entries(g)) for (const v of Object.values(node.inputs))
    if (Array.isArray(v)) assert.ok(g[v[0]], `вузол ${id} посилається на ${v[0]}`);
  assert.deepEqual(Object.keys(g).sort(), Object.values(R.NODES).sort());
});
test('вузол Direct3D-V3 має всі обов’язкові входи (за nodes.py збірки cu130)', () => {
  const need = ['coarse_mesh_path', 'image', 'resolution', 'steps', 'guidance', 'max_tokens', 'token_fit', 'seed', 'model', 'dtype', 'offline', 'use_alpha', 'output_prefix', 'file_format', 'stage_mode'];
  const inputs = R.graph(base)[R.NODES.refine].inputs;
  for (const k of need) assert.ok(k in inputs, k);
  assert.equal(R.graph(base)[R.NODES.refine].class_type, 'Direct3DRefineFileClean');
  assert.ok([512, 1024, 1536].includes(inputs.resolution)); assert.ok(['shrink_to_fit', 'preserve_scale'].includes(inputs.token_fit));
  assert.ok(inputs.max_tokens <= 170000 && inputs.max_tokens >= 1000);
});
test('сила 1 = один етап, 2 = старт з 1024, 3 = повний каскад', () => {
  const at = s => R.graph({ ...base, strength: s })[R.NODES.refine].inputs;
  assert.deepEqual([at(1).stage_mode, at(1).start_resolution], ['single_stage', 'auto']);
  assert.deepEqual([at(2).stage_mode, at(2).start_resolution], ['cascade', '1024']);
  assert.deepEqual([at(3).stage_mode, at(3).start_resolution], ['cascade', '512']);
  assert.deepEqual([at(99).stage_mode, at(99).start_resolution], ['cascade', '1024']);   // невідоме значення = помірно
});
test('результат Direct3D-V3 (текстовий шлях) іде у читання, далі зменшення й збереження в 3d/', () => {
  const g = R.graph(base);
  assert.deepEqual(g[R.NODES.load].inputs.path, [R.NODES.refine, 1]);
  assert.deepEqual(g[R.NODES.decimate].inputs.mesh, [R.NODES.load, 0]);
  assert.equal(g[R.NODES.decimate].inputs.target_face_count, 150000);
  assert.deepEqual(g[R.NODES.save].inputs.mesh, [R.NODES.decimate, 0]);
  assert.equal(g[R.NODES.save].class_type, 'SaveGLB');
  assert.equal(g[R.NODES.save].inputs.filename_prefix, '3d/hero_refined');
});
test('назва результату без номерів і «_refined» від минулих доробок', () => {
  assert.equal(R.prefix('character_00007_.glb'), 'character_refined');
  assert.equal(R.prefix('character_refined_00001_.glb'), 'character_refined');
  assert.equal(R.prefix('Лицар_face_00003.glb'), 'Лицар_face_refined');
  assert.equal(R.prefix('..\\..\\x.glb').includes('/'), false);
  assert.equal(R.prefix('.glb'), 'model_refined');
});
test('проміжний файл Direct3D-V3 має безпечну унікальну назву', () => {
  const p = R.graph({ ...base, run: '../../x y' })[R.NODES.refine].inputs.output_prefix;
  assert.match(p, /^hero_[A-Za-z0-9_-]*$/);
});
test('сторінка: кнопка, повзунки, порядок скриптів, статичні файли вузла', () => {
  const html = read('index.html'), app = read('app.js');
  for (const id of ['refine', 'refineHint', 'refinePanel']) assert.ok(html.includes(`id="${id}"`), id);
  for (const key of ['rStrength', 'rDetail']) { assert.ok(html.includes(`data-s="${key}"`), key); assert.ok(new RegExp(`\\b${key}:`).test(app), key); }
  assert.ok(html.indexOf('refine.js') < html.indexOf('app.js'), 'refine.js має вантажитись до app.js');
  assert.ok(fs.readFileSync(path.join(WEB, '..', '__init__.py'), 'utf8').includes('"refine.js"'));
  assert.ok(app.includes('Refine.graph(') && app.includes('Refine.NODES.save'));
});
if (failed) { console.log(failed + ' тест(ів) не пройшло'); process.exit(1); }
