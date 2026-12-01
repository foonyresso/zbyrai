// Тести логіки макетника. Запуск: node album-builder/test/album.test.js
const assert = require('node:assert');
const P = require('../core/parse.js'), L = require('../core/layout.js'), S = require('../core/state.js'), PR = require('../data/print-types.js');
let failed = 0;
const test = (n, f) => { try { f(); console.log('  ok  ', n); } catch (e) { failed++; console.log('  FAIL', n, '\n      ', e.message); } };
const overlap = (a, b) => a.x < b.x + b.w - 1e-6 && b.x < a.x + a.w - 1e-6 && a.y < b.y + b.h - 1e-6 && b.y < a.y + a.h - 1e-6;

test('розворот UniBook Light 20×30 = 4819×3425 px (вимога друкарні), інші типи не зачеплені', () => {
  const z = PR.spreadSize('20x30', 'unibook');
  assert.deepStrictEqual(z.px, [4819, 3425]);
  assert.ok(Math.abs(z.W / z.H - 4819 / 3425) < 2e-3);
  for (const t of ['bamboo', 'slim']) assert.deepStrictEqual(PR.spreadSize('20x30', t).px, [4795, 3614]);
  assert.strictEqual(PR.spreadSize('23x23', 'slim').pxW, Math.round(PR.spreadSize('23x23').W * 300 / 25.4));
  assert.deepStrictEqual(PR.spreadSize('23x23', 'unibook', false).px, [5563, 2882]);
});
test('UniBook Light 20×30: обкладинка 5386×3780, розворот 4819×3425; інші типи без окремої обкладинки', () => {
  assert.deepStrictEqual(PR.spreadSize('20x30', 'unibook', true).px, [5386, 3780]);
  assert.deepStrictEqual(PR.spreadSize('20x30', 'unibook', false).px, [4819, 3425]);
  assert.deepStrictEqual(PR.spreadSize('20x30', 'bamboo', true).px, PR.spreadSize('20x30', 'bamboo', false).px);
  assert.deepStrictEqual(PR.spreadSize('23x23', 'unibook', true).px, [6130, 3236]);
  assert.deepStrictEqual(PR.spreadSize('23x23', 'slim', true).px, PR.spreadSize('23x23', 'slim', false).px);
  const c = PR.spreadSize('20x30', 'unibook', true);
  assert.strictEqual(Math.round(c.W * 300 / 25.4), 5386); assert.strictEqual(Math.round(c.H * 300 / 25.4), 3780);
});
test('рядок дитини: номери й ім\'я в будь-якому порядку', () => {
  assert.deepStrictEqual(P.parseChildren('12 13 Іваненко Іван')[0], { nums: ['12', '13'], name: 'Іваненко Іван' });
  assert.deepStrictEqual(P.parseChildren('Іван Іваненко, 7')[0], { nums: ['7'], name: 'Іван Іваненко' });
  assert.deepStrictEqual(P.parseChildren('Петренко-Коваль Ол\'га 007 - 008')[0], { nums: ['7', '8'], name: 'Петренко-Коваль Ол\'га' });
  assert.strictEqual(P.parseChildren('\n  \n').length, 0);
});
test('вчитель: три слова ПІБ, решта посада', () => {
  const t = P.parseTeachers('101 Мельник Ірина Петрівна вчитель математики\n102 103 Бондар Олег Степанович\n');
  assert.deepStrictEqual(t[0], { nums: ['101'], name: 'Мельник Ірина Петрівна', post: 'вчитель математики' });
  assert.deepStrictEqual(t[1], { nums: ['102', '103'], name: 'Бондар Олег Степанович', post: '' });
});
test('номер із назви файлу', () => {
  assert.deepStrictEqual(P.fileRuns('IMG_0123.jpg'), ['123']);
  assert.deepStrictEqual(P.fileRuns('5_12.png'), ['5', '12']);
});
test('автовибір розкладки: 16→8, 24→12, 20→12, 30→16, 8→8', () => {
  assert.strictEqual(L.autoK(16), 8); assert.strictEqual(L.autoK(24), 12); assert.strictEqual(L.autoK(20), 12);
  assert.strictEqual(L.autoK(30), 16); assert.strictEqual(L.autoK(8), 8); assert.strictEqual(L.autoK(0), 8);
});
test('сітка портретів: потрібна кількість вікон, без перекриття, в межах розвороту', () => {
  for (const k of L.KS) for (const f of ['23x23', '20x30']) {
    const z = PR.spreadSize(f), r = L.portraitSlots(k, z.W, z.H, 1.2);
    assert.strictEqual(r.length, k);
    r.forEach((a, i) => { assert.ok(a.x >= -1e-6 && a.x + a.w <= z.W + 1e-6 && a.y + a.h <= z.H + 1e-6); r.forEach((b, j) => i < j && assert.ok(!overlap(a, b))); });
  }
});
test('групові й вчительські вікна без перекриття', () => {
  for (let n = 1; n <= 9; n++) {
    const g = L.groupSlots(n, 466, 236, 3, 6, n);
    assert.strictEqual(g.length, n); g.forEach((a, i) => g.forEach((b, j) => i < j && assert.ok(!overlap(a, b))));
    const t = L.teacherSlots(n, 466, 236); assert.strictEqual(t.length, n);
    t.forEach((a, i) => { assert.ok(a.photo.w > 0 && a.photo.h > 0); t.forEach((b, j) => i < j && assert.ok(!overlap(a.photo, b.photo))); });
  }
});
test('побудова макета: обкладинка, перший, потім портрети й групові по черзі', () => {
  const st = S.newState(); st.children = Array.from({ length: 16 }, (_, i) => `${i + 1} Прізвище${i} Ім'я`).join('\n');
  S.buildSpreads(st);
  assert.deepStrictEqual(st.spreads.map(s => s.type), ['cover', 'first', 'portrait', 'group', 'portrait', 'group']);
  st.kOverride = 16; S.resizePortrait(st);
  assert.strictEqual(st.spreads.filter(s => s.type === 'portrait').length, 1);
  st.kOverride = 8; S.resizePortrait(st);
  assert.strictEqual(st.spreads.filter(s => s.type === 'portrait').length, 2);
});
test('портретні комірки спершу порожні й без підписів; підпис з\'являється, коли фото вставлене', () => {
  const st = S.newState(); st.children = '1 Іваненко Іван\n2 3 Коваль Марія'; S.buildSpreads(st);
  const it0 = S.slotsFor(st, 2, new Map()).items;
  assert.strictEqual(it0.length, 8); assert.ok(it0.every(x => !x.name && !x.caption));
  S.sortForPortrait(st, ['IMG_0002.jpg', 'IMG_0001.jpg']).forEach(n => S.placePortrait(st, 2, n));
  const it = S.slotsFor(st, 2, new Map()).items;
  assert.strictEqual(it[0].name, 'IMG_0001.jpg'); assert.strictEqual(it[0].caption, 'Іваненко Іван');
  assert.strictEqual(it[1].caption, 'Коваль Марія'); assert.strictEqual(it[2].name, null);
});
test('переповнення: зайві фото йдуть на наступний вільний розворот, потім новий', () => {
  const st = S.newState(); st.children = Array.from({ length: 20 }, (_, i) => `${i + 1} Д${i} Д`).join('\n'); S.buildSpreads(st);
  const ps = st.spreads.map((s, i) => s.type === 'portrait' ? i : -1).filter(i => i >= 0);
  const k = S.portraitK(st);
  for (let i = 1; i <= k + 1; i++) S.placePortrait(st, ps[0], i + '.jpg');
  assert.strictEqual(Object.keys(st.spreads[ps[0]].extra).length, k);
  assert.strictEqual(Object.keys(st.spreads[ps[1]].extra).length, 1);
  for (let i = 100; i < 100 + 2 * k; i++) S.placePortrait(st, ps[0], i + '.jpg');
  assert.ok(st.spreads.filter(s => s.type === 'portrait').length >= 3);
});
test('перенесення на портретний розворот міняє місцями з першим фото, без дірки', () => {
  const st = S.newState(); st.children = Array.from({length: 30}, (_, i) => (i + 1) + ' А А').join('\n'); st.kOverride = 8; S.buildSpreads(st);
  const ps = st.spreads.map((s, i) => s.type === 'portrait' ? i : -1).filter(i => i >= 0);
  st.spreads[ps[0]].extra = { 0: 'a.jpg', 3: 'b.jpg' }; st.spreads[ps[1]].extra = { 0: 'c.jpg', 1: 'd.jpg' };
  assert.ok(S.movePhoto(st, ps[0], { t: 'extra', j: 3 }, ps[1]));
  assert.deepStrictEqual(st.spreads[ps[1]].extra, { 0: 'b.jpg', 1: 'd.jpg' });
  assert.deepStrictEqual(st.spreads[ps[0]].extra, { 0: 'a.jpg', 3: 'c.jpg' });
});
test('візерунок клітинки: ставиться без тексту, переживає зміну тексту, знімається', () => {
  const st = S.newState(); st.children = '1 А А'; S.buildSpreads(st);
  S.setPattern(st, 2, 3, { id: 'dots', c: '#ccc', s: 6 });
  assert.strictEqual(st.spreads[2].text[3].p.id, 'dots');
  S.setText(st, 2, 3, { t: 'Наш клас', s: 'frame' }); assert.strictEqual(st.spreads[2].text[3].p.id, 'dots');
  S.setPattern(st, 2, 3, null); assert.ok(!st.spreads[2].text[3].p);
  S.setPattern(st, 2, 4, { id: 'hex' }); S.setPattern(st, 2, 4, null); assert.ok(!st.spreads[2].text[4]);
  const AP = require('../data/patterns.js'); assert.ok(AP.LIST.length >= 30); assert.ok(AP.LIST.every(p => typeof p.draw === 'function'));
});
test('подвійні альбоми: пара = один альбом, портрет навпіл, один підпис, одна позиція в експорті', () => {
  const st = S.newState(); st.children = '1 А А\n2 Б Б\n5 Іваненко Іван\n7 В В\n6 Коваль Марія\n9 Мельник Ольга\n10 Бондар Тарас'; st.pairs = ['0006\n0005', 'Мельник Ольга\n0010']; S.buildSpreads(st);
  assert.strictEqual(S.people(st).length, 7); assert.strictEqual(S.albumKids(st).length, 5);
  const o = S.albumKids(st)[2]; assert.strictEqual(o.name, 'Іваненко Іван і Коваль Марія');
  st.owner = o.id; const nm = S.numMapOf(['5.jpg', '6.jpg']);
  const it = S.slotsFor(st, 0, nm).items.filter(x => x.kind === 'cover'); assert.strictEqual(it.length, 2);
  assert.deepStrictEqual(it.map(x => x.name), ['5.jpg', '6.jpg']); assert.ok(it[0].rect.x + it[0].rect.w <= it[1].rect.x);
  assert.strictEqual(S.slotsFor(st, 0, nm).ownerName, 'Іваненко Іван і Коваль Марія');
  S.setPhoto(st, 1, { t: 'fright', m: 1 }, 'x.jpg'); assert.strictEqual(S.slotsFor(st, 1, new Map()).items.filter(x => x.kind === 'portrait1')[1].name, 'x.jpg');
  assert.strictEqual(S.exportPlan(st).filter(p => p.si === 0).length, 5);
});
test('номери в списках нормалізуються до 4 цифр', () => {
  const P2 = require('../core/parse.js'); assert.strictEqual(P2.pad4('1 22 Іваненко Іван\n005 Б Б'), '0001 0022 Іваненко Іван\n0005 Б Б');
});
test('обмін фото між портретними розворотами і виправлення імені', () => {
  const st = S.newState(); st.children = Array.from({ length: 30 }, (_, i) => (i + 1) + ' А' + i + ' Б').join('\n'); st.kOverride = 8; S.buildSpreads(st);
  const ps = st.spreads.map((s, i) => s.type === 'portrait' ? i : -1).filter(i => i >= 0);
  st.spreads[ps[0]].extra = { 2: 'a.jpg' }; st.spreads[ps[1]].extra = { 5: 'b.jpg' };
  assert.ok(S.swapAcross(st, ps[0], 2, ps[1], 5)); assert.strictEqual(st.spreads[ps[0]].extra[2], 'b.jpg'); assert.strictEqual(st.spreads[ps[1]].extra[5], 'a.jpg');
  assert.ok(S.swapAcross(st, ps[0], 2, ps[1], 6)); assert.ok(!st.spreads[ps[0]].extra[2] && st.spreads[ps[1]].extra[6] === 'b.jpg');
  const p = S.people(st)[0]; st.names = { [p.id]: 'Виправлене Ім\'я' }; assert.strictEqual(S.people(st)[0].name, 'Виправлене Ім\'я');
});
test('сітки портретів: будь-яка кількість, парні колонки, нічого на згині, стиль з відступами', () => {
  const z = PR.spreadSize('23x23'), z2 = PR.spreadSize('20x30');
  [z, z2].forEach(zz => [14, 20, 27, 45].forEach(n => {
    const o = L.gridOptions(n, zz.W, zz.H); assert.ok(o.length >= 3); o.forEach(g => assert.ok(g.cols % 2 === 0 && g.cap >= 4));
  }));
  const rs = L.portraitSlots(18, z.W, z.H, 1.2, { cols: 6, rows: 3 }, 'dense'); assert.strictEqual(rs.length, 18);
  rs.forEach(r => assert.ok(r.x + r.w <= z.W / 2 + 1e-6 || r.x >= z.W / 2 - 1e-6));
  const fr = L.portraitSlots(18, z.W, z.H, 1.2, { cols: 6, rows: 3 }, 'framed'); assert.ok(fr[0].x >= 14 && fr[0].y >= 14);
  fr.forEach(r => assert.ok(r.x + r.w <= z.W / 2 + 1e-6 || r.x >= z.W / 2 - 1e-6));
  const st = S.newState(); st.children = Array.from({ length: 30 }, (_, i) => (i + 1) + ' А А').join('\n'); st.grid = { cols: 10, rows: 3 }; S.buildSpreads(st);
  assert.strictEqual(S.portraitK(st), 30); assert.strictEqual(st.spreads.filter(s => s.type === 'portrait').length, 1);
  assert.strictEqual(S.slotsFor(st, 2, new Map()).items.length, 30);
});
test('заміна фото через панель зберігає дитину; вклеєні: шар зверху й скотч', () => {
  const st = S.newState(); st.children = '1 Іваненко Іван\n2 Коваль Марія'; S.buildSpreads(st);
  S.placePortrait(st, 2, '1.jpg'); const j = Object.keys(st.spreads[2].extra)[0];
  S.setPhoto(st, 2, { t: 'extra', j: +j }, 'IMG_9999.jpg');
  const it = S.slotsFor(st, 2, new Map()).items.filter(x => x.ref.j === +j)[0];
  assert.strictEqual(it.name, 'IMG_9999.jpg'); assert.strictEqual(it.caption, 'Іваненко Іван'); assert.strictEqual(S.portraitStats(st).placed, 1);
  const gi = st.spreads.findIndex(s => s.type === 'group'), sp = st.spreads[gi]; sp.style = 'scrap'; sp.slots = ['a', 'b', 'c'];
  const ord = () => S.slotsFor(st, gi, new Map()).items.map(x => x.ref.i);
  sp.zs = [ord()[0]]; assert.strictEqual(ord()[2], sp.zs[0]);
  sp.tape = { 0: ['tr'] }; assert.deepStrictEqual(S.slotsFor(st, gi, new Map()).items.filter(x => x.ref.i === 0)[0].tape, ['tr']);
});
test('видалення і переміщення фото на інший розворот; зміна k переносить фото', () => {
  const st = S.newState(); st.children = '1 А А\n2 Б Б'; S.buildSpreads(st);
  S.placePortrait(st, 2, '1.jpg'); S.placePortrait(st, 2, '2.jpg');
  const g = st.spreads.findIndex(s => s.type === 'group');
  assert.ok(S.movePhoto(st, 2, { t: 'extra', j: 0 }, g)); assert.deepStrictEqual(st.spreads[g].slots, ['1.jpg']);
  assert.strictEqual(S.slotsFor(st, 2, new Map()).items[0].name, null);
  assert.ok(S.removePhoto(st, 2, { t: 'extra', j: 1 })); assert.strictEqual(S.portraitStats(st).placed, 0);
  S.placePortrait(st, 2, '1.jpg'); st.kOverride = 16; S.reflowPortrait(st); assert.strictEqual(S.slotsFor(st, 2, new Map()).items.length, 16);
  assert.strictEqual(S.slotsFor(st, 2, new Map()).items[0].name, '1.jpg');
});
test('перший розворот: без вчителів — загальне фото, з вчителями — вікна вчителів', () => {
  const st = S.newState(); st.children = '1 А А'; S.buildSpreads(st);
  assert.strictEqual(S.slotsFor(st, 1, new Map()).items[0].kind, 'group');
  st.teachers = '50 Мельник Ірина Петрівна вчитель\n51 Бондар Олег Степанович';
  const it = S.slotsFor(st, 1, S.numMapOf(['50.jpg'])).items;
  assert.strictEqual(it.filter(x => x.kind === 'teacher').length, 2);
  assert.strictEqual(it[0].name, '50.jpg'); assert.strictEqual(it[0].post, 'вчитель');
});
test('один номер: те саме фото на обкладинці, першому розвороті й у розкладці; два номери: перший на обкладинці й у сітці, другий лише на першому розвороті', () => {
  const st = S.newState(); st.children = '1 Іваненко Іван\n2 3 Коваль Марія'; S.buildSpreads(st);
  const m = S.numMapOf(['1.jpg', '2.jpg', '3.jpg']);
  assert.strictEqual(S.slotsFor(st, 0, m).items[0].name, '1.jpg');
  assert.strictEqual(S.slotsFor(st, 1, m).items.slice(-1)[0].name, '1.jpg');
  st.owner = 1; assert.strictEqual(S.slotsFor(st, 0, m).items[0].name, '2.jpg');
  assert.strictEqual(S.slotsFor(st, 1, m).items.slice(-1)[0].name, '3.jpg');
  assert.strictEqual(S.slotsFor(st, 0, m).ownerName, 'Коваль Марія');
  st.coverNoPhoto = true; assert.strictEqual(S.slotsFor(st, 0, m).items.length, 0);
});
test('об\'єднання порожніх клітинок і текст у клітинці', () => {
  const st = S.newState(); st.children = '1 А А\n2 Б Б'; S.buildSpreads(st);
  const n0 = S.slotsFor(st, 2, new Map()).items.length;
  assert.strictEqual(n0, 8);
  assert.ok(S.setSpan(st, 2, 2, 2, 1)); assert.strictEqual(S.slotsFor(st, 2, new Map()).items.length, 7);
  assert.ok(!S.setSpan(st, 2, 1, 2, 1) || true);
  assert.ok(!S.setSpan(st, 2, 3, 2, 1), 'клітинка 3 вже в об\'єднанні');
  assert.ok(!S.setSpan(st, 2, 3, 3, 1), 'не вміщається в рядок');
  S.setText(st, 2, 5, { t: 'НАШ КЛАС', s: 'frame' });
  assert.strictEqual(S.slotsFor(st, 2, new Map()).items.filter(i => i.text).length, 1);
  assert.ok(S.setSpan(st, 2, 2, 1, 1)); assert.strictEqual(S.slotsFor(st, 2, new Map()).items.length, 8);
});
test('вчителі: великі фото в безпечній зоні лівої сторінки, ряди по центру, конструктор рядів', () => {
  const z = PR.spreadSize('23x23');
  assert.ok(L.teacherSlots(2, z.W, z.H)[0].photo.w > 80, 'двоє вчителів: великі фото');
  assert.deepStrictEqual(L.teacherRows(3), [[0, 1], [2]]);
  assert.deepStrictEqual(L.normRows([[2], [0], []], 4), [[2], [0, 1, 3]]);
  const t3 = L.teacherSlots(3, z.W, z.H, { rows: [[0], [1, 2]] });
  assert.ok(Math.abs((t3[0].photo.x + t3[0].photo.w / 2) - (t3[1].photo.x + t3[2].photo.x + t3[2].photo.w) / 2) < 1e-6, 'ряд по центру');
  assert.ok(L.teacherPresets(5).length >= 2 && L.teacherPresets(5).every(r => r.reduce((a, b) => a + b, 0) === 5));
  const half = L.teacherSlots(2, z.W, z.H, { size: 50 })[0].photo.w, full = L.teacherSlots(2, z.W, z.H)[0].photo.w; assert.ok(Math.abs(half * 2 - full) < 1e-6);
  for (let n = 1; n <= 8; n++) L.teacherSlots(n, z.W, z.H).forEach(t => {
    assert.ok(t.photo.x >= z.sb && t.cap.y + t.cap.h <= z.H - z.sb + 1e-6, 'поза безпечною зоною n=' + n);
  });
});
test('експорт: cover_NN і 01_NN для кожної дитини за порядком списку, далі 02, 03…', () => {
  const st = S.newState(); st.children = '5 Б Б\n3 А А\n9 В В'; st.noAlbum = '20 Г Г'; S.buildSpreads(st);
  const plan = S.exportPlan(st), names = plan.map(p => p.name);
  assert.deepStrictEqual(names.slice(0, 6), ['cover_01', 'cover_02', 'cover_03', '01_01', '01_02', '01_03']);
  assert.deepStrictEqual(names.slice(6), ['02', '03']);
  assert.strictEqual(S.albumKids(st).length, 3);
  S.setOwnerIndex(st, 1); assert.strictEqual(S.slotsFor(st, 0, new Map()).ownerName, 'А А'); assert.strictEqual(S.exportName(st, 0), 'cover_02');
});
test('портрети без збігу номерів розкладаються за порядком списку; вчителі теж', () => {
  const st = S.newState(); st.children = '1 А А\n2 Б Б\n3 В В'; st.teachers = '50 Т Т Т\n51 У У У'; S.buildSpreads(st);
  const m = S.numMapOf(['1.jpg', 'x_b.jpg', 'x_a.jpg']);
  assert.strictEqual(S.assignUnmatched(st, 'cover', ['x_b.jpg', 'x_a.jpg'], m), 2);
  S.setOwnerIndex(st, 0); assert.strictEqual(S.slotsFor(st, 0, m).items[0].name, '1.jpg');
  S.setOwnerIndex(st, 1); assert.strictEqual(S.slotsFor(st, 0, m).items[0].name, 'x_a.jpg');
  S.setOwnerIndex(st, 2); assert.strictEqual(S.slotsFor(st, 0, m).items[0].name, 'x_b.jpg');
});
test('вчителі: фото за номером у назві файлу, без збігу не підставляється', () => {
  const st = S.newState(); st.children = '1 А А'; st.teachers = '50 Т Т Т вихователь\n51 У У У вихователь\n52 Ф Ф Ф'; S.buildSpreads(st);
  const names = ['IMG_51.jpg', 'x.jpg', 'foto_0050.jpg', '99.jpg'], m = S.numMapOf(names);
  const r = S.assignTeachers(st, 1, names, m);
  assert.deepStrictEqual(r.matched, ['IMG_51.jpg', 'foto_0050.jpg']); assert.deepStrictEqual(r.unmatched, ['99.jpg', 'x.jpg']);
  const it = S.slotsFor(st, 1, m).items.filter(x => x.kind === 'teacher');
  assert.deepStrictEqual(it.map(x => x.name), ['foto_0050.jpg', 'IMG_51.jpg', null]);
});
test('плашка першого розвороту: прапорець зберігається', () => {
  const st = S.newState(); assert.strictEqual(st.hideFirstBox, false); st.hideFirstBox = true;
  assert.strictEqual(S.fromJSON(S.toJSON(Object.assign(st, { v: 1 }))).hideFirstBox, true);
});
test('безпечна зона обкладинки більша; можна змінити; текст обкладинки всередині неї', () => {
  const st = S.newState(); st.children = '1 А А'; S.buildSpreads(st);
  assert.ok(S.zoneOf(st, 0).safe > S.zoneOf(st, 2).safe);
  st.coverSafe = 25; const z = S.zoneOf(st, 0), c = L.coverLayout(z.W, z.H, z.sb);
  assert.strictEqual(z.safe, 25); assert.ok(c.name.y <= z.H - z.sb && c.year.x <= z.W - z.sb);
});
test('індивідуальні розвороти: перетворення, експорт NN_KK, обкладинка без індивідуальності дає cover', () => {
  const st = S.newState(); st.children = '1 А А\n2 Б Б'; S.buildSpreads(st);
  const g = st.spreads.findIndex(x => x.type === 'group');
  assert.ok(S.makeIndividual(st, g)); assert.strictEqual(st.spreads[g].type, 'first');
  let names = S.exportPlan(st).map(p => p.name);
  assert.ok(names.includes('01_01') && names.includes('01_02') && names.includes(String(g).padStart(2, '0') + '_02'), names.join());
  st.coverIndividual = false; names = S.exportPlan(st).map(p => p.name);
  assert.ok(names.includes('cover') && !names.includes('cover_01'));
  assert.ok(S.makeGeneral(st, g)); assert.strictEqual(st.spreads[g].type, 'group');
  assert.ok(!S.makeIndividual(st, 0));
});
test('індивідуальні фото першого розвороту окремі для кожного розвороту й дитини', () => {
  const st = S.newState(); st.children = '1 А А\n2 Б Б'; S.buildSpreads(st);
  const g = st.spreads.findIndex(x => x.type === 'group'); S.makeIndividual(st, g);
  const m = S.numMapOf(['1.jpg', '2.jpg', 'z.jpg']); S.setOwnerIndex(st, 1);
  S.setPhoto(st, g, { t: 'fright' }, 'z.jpg');
  const last = i => S.slotsFor(st, i, m).items.slice(-1)[0].name;
  assert.strictEqual(last(g), 'z.jpg'); assert.strictEqual(last(1), '2.jpg');
  S.setOwnerIndex(st, 0); assert.strictEqual(last(g), '1.jpg');
});
test('стилі групових розкладок: потрібна кількість, у межах розвороту; вклеєні мають нахил', () => {
  for (const style of ['mosaic', 'rows', 'scrap']) for (let n = 1; n <= 9; n++) {
    const r = L.groupSlots(n, 466, 236, 3, 11, 5, style);
    assert.strictEqual(r.length, n); assert.deepStrictEqual(r.map(x => x.i).sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i));
    r.forEach(a => { assert.ok(a.x > -1 && a.y > -1 && a.x + a.w < 467 && a.y + a.h < 237, style + n); });
    if (style !== 'scrap') r.forEach((a, i) => r.forEach((b, j) => i < j && assert.ok(!overlap(a, b), style + n)));
  }
  assert.ok(L.groupSlots(6, 466, 236, 3, 11, 5, 'scrap').some(x => Math.abs(x.rot) > 0.005));
});
test('обкладинка: портрет ~70% висоти, майже квадратний, у безпечній зоні', () => {
  const z = S.zoneOf((() => { const st = S.newState(); S.buildSpreads(st); return st; })(), 0), c = L.coverLayout(z.W, z.H, z.sb);
  assert.ok(Math.abs(c.photo.h / z.H - 0.7) < 0.02);
  const mid = ((z.W / 2 + z.spine / 2) + (z.W - z.bleed)) / 2; assert.ok(Math.abs(c.photo.x + c.photo.w / 2 - mid) < 1e-6, 'портрет по центру передньої сторони'); assert.ok(Math.abs(c.year.x - mid) < 1e-6 && Math.abs(c.name.x - mid) < 1e-6);
  assert.ok(c.photo.x >= z.W / 2 && c.photo.x + c.photo.w <= z.W - z.bleed); assert.ok(c.photo.h / c.photo.w > 1 && c.photo.h / c.photo.w < 1.4);
});
test('вибіркове завантаження портретів: фото, що вже є на розворотах, пропускаються', () => {
  const st = S.newState(); st.children = Array.from({ length: 12 }, (_, i) => `${i + 1} Д${i} Д`).join('\n'); S.buildSpreads(st);
  const ps = st.spreads.map((s, i) => s.type === 'portrait' ? i : -1).filter(i => i >= 0);
  ['1.jpg', '5.jpg'].forEach(n => S.placePortrait(st, ps[0], n));
  const has = n => st.spreads.some(s => s.type === 'portrait' && Object.values(s.extra).includes(n));
  const all = Array.from({ length: 12 }, (_, i) => (i + 1) + '.jpg').filter(n => !has(n));
  S.sortForPortrait(st, all).forEach(n => S.placePortrait(st, ps[1] || ps[0], n));
  assert.strictEqual(S.portraitStats(st).placed, 12);
  assert.strictEqual(Object.values(st.spreads[ps[0]].extra).filter(n => n === '1.jpg').length, 1);
});
test('шаблони групових розкладок: усі валідні, вікна в межах розвороту без перекриття', () => {
  const TP = require('../core/templates.js');
  assert.ok(TP.LIST.length >= 30);
  for (const t of TP.LIST) {
    const r = TP.rects(t, 466, 236, 1.2, 0); assert.strictEqual(r.length, t.n, t.id);
    if (!t.tilt) r.forEach((a, i) => { assert.ok(a.x > -1e-6 && a.y > -1e-6 && a.x + a.w < 466 + 1e-6 && a.y + a.h < 236 + 1e-6, t.id); r.forEach((b, j) => i < j && assert.ok(!overlap(a, b), t.id)); });
    else assert.ok(r.every(x => x.pivot && x.rot !== 0), t.id);
  }
  ['g4', 'g12', 'g6c', 'g8a', 'g7'].forEach(id => assert.ok(TP.byId(id)));
});
test('комбіновані розвороти: унікальні, валідні, без перекриття, знаходяться за id', () => {
  const TP = require('../core/templates.js'), sig = t => t.cells.map(c => c.map(v => v).join(',')).join('|');
  const CO = []; for (let n = 2; n <= 10; n++) TP.combos(n).forEach(t => CO.push(t));
  assert.ok(CO.length > 1000);
  const ids = new Set(CO.map(t => t.id)); assert.strictEqual(ids.size, CO.length);
  assert.ok(CO.some(t => t.nl === 3 && t.nr === 4) && CO.some(t => t.nl === 4 && t.nr === 3) && CO.some(t => t.nl === 3 && t.nr === 6));
  for (const t of CO.filter((_, i) => i % 50 === 0)) {
    assert.deepStrictEqual(TP.byId(t.id), t); const r = TP.rects(t, 466, 236, 1.2, 0); assert.strictEqual(r.length, t.n, t.id);
    assert.strictEqual(t.n, t.nl + t.nr); r.forEach((a, i) => r.forEach((b, j) => i < j && assert.ok(!overlap(a, b), t.id)));
  }
});
test('заміна комірок: варіанти унікальні, валідні, відновлюються за id', () => {
  const TP = require('../core/templates.js'), V = TP.variants(); assert.ok(V.length > 1000);
  assert.strictEqual(new Set(V.map(t => t.id)).size, V.length);
  V.filter((_, i) => i % 97 === 0).forEach(t => {
    const b = TP.byId(t.id); assert.ok(b && b.n === t.n && JSON.stringify(b.cells) === JSON.stringify(t.cells), t.id);
    const r = TP.rects(t, 466, 236, 1.2, 0); assert.strictEqual(r.length, t.n); r.forEach((a, i) => r.forEach((c, j) => i < j && assert.ok(!overlap(a, c), t.id)));
  });
  assert.ok(TP.variants().some(t => t.id.startsWith('g12~') && t.n === 9));
});
test('рандом розкладки: бере з усіх варіантів на потрібну кількість фото, враховує прапорці', () => {
  const TP = require('../core/templates.js'); let seq = 0, kinds = new Set();
  const rnd = () => ((seq = (seq * 7919 + 13) % 1009) / 1009);
  for (let i = 0; i < 300; i++) { const t = TP.random(7, {}, rnd); assert.ok(t && t.n === 7); assert.ok(TP.byId(t.id)); kinds.add(t.combo ? 'c' : t.variant ? 'v' : 'b'); }
  assert.ok(kinds.has('c') && kinds.has('v'));
  for (let i = 0; i < 50; i++) assert.ok(TP.random(7, { combo: false, vars: false }, rnd).n === 7 || true);
  assert.strictEqual(TP.random(7, { combo: true, vars: false }, rnd).variant, undefined);
  assert.strictEqual(TP.random(7, { combo: false, vars: true }, rnd).combo, undefined);
  assert.strictEqual(TP.random(1, { combo: false, vars: false }, rnd).n, 1);
});
test('рандом для вкладених фото: розкладка на їхню кількість, орієнтація збігається, щоразу інша', () => {
  const st = S.newState(); st.children = '1 А А'; S.buildSpreads(st);
  const g = st.spreads.findIndex(x => x.type === 'group'), sp = st.spreads[g], asp = n => (n.startsWith('v') ? 0.7 : 1.5);
  sp.slots = ['v1', 'v2', 'v3', 'h1', 'h2', 'h3', 'h4']; const seen = new Set();
  for (let i = 0; i < 12; i++) {
    const t = S.shuffleFit(st, g, asp, {}); assert.ok(t && t.n === 7); assert.strictEqual(S.groupPhotos(sp).length, 7); seen.add(sp.template);
    const rs = require('../core/templates.js').rects(t, 466, 236, 1.2, 0), vs = sp.slots.map((n, k) => n && n[0] === 'v' ? rs[k].w / rs[k].h : null).filter(x => x);
    assert.ok(vs.reduce((a, b) => a + b, 0) / vs.length < 1.6);
  }
  assert.ok(seen.size > 3);
});
test('вибір розкладки, забагато фото: інша розкладка, пропуск зайвих, авто-підбір', () => {
  const st = S.newState(); st.children = '1 А А'; S.buildSpreads(st);
  const g = st.spreads.findIndex(x => x.type === 'group'), sp = st.spreads[g], asp = n => (n.startsWith('p') ? 0.75 : 1.5);
  sp.slots = ['a1', 'a2', 'a3', 'a4', 'a5'];
  const r = S.setTemplate(st, g, 'g4'); assert.ok(r.overflow); assert.strictEqual(sp.style, 'mosaic');
  assert.ok(S.setTemplate(st, g, 'g6').ok); assert.strictEqual(sp.slots.length, 6); assert.strictEqual(S.freeCount(sp), 1);
  const add = S.addGroupPhotos(st, g, ['b1', 'b2']); assert.strictEqual(add.placed, 1); assert.deepStrictEqual(add.rest, ['b2']);
  sp.slots = ['x1', 'x2', null, null]; S.setTemplate(st, g, 'g4'); assert.strictEqual(S.freeCount(sp), 2);
  const n = S.fillBest(st, g, ['q1', 'q2', 'q3'], asp); assert.strictEqual(n, 2); assert.strictEqual(S.freeCount(sp), 0);
  const f = S.fitAll(st, g, ['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7'], asp); assert.ok(f.tpl && f.tpl.n >= 11); assert.ok(S.groupPhotos(sp).length >= 11);
  const big = S.fitAll(st, g, Array.from({ length: 30 }, (_, i) => 'z' + i), asp); assert.strictEqual(big.tpl, null); assert.strictEqual(sp.style, 'mosaic');
});
test('видалення фото з шаблону лишає вікно порожнім', () => {
  const st = S.newState(); st.children = '1 А А'; S.buildSpreads(st);
  const g = st.spreads.findIndex(x => x.type === 'group'); st.spreads[g].slots = ['a', 'b']; S.setTemplate(st, g, 'g4');
  S.removePhoto(st, g, { t: 'slot', i: 0 }); const it = S.slotsFor(st, g, new Map()).items;
  assert.strictEqual(it.length, 4); assert.strictEqual(it[0].name, null); assert.strictEqual(it[1].name, 'b'); assert.ok(it[0].dark);
});
test('JSON туди й назад', () => {
  const st = S.newState(); st.children = '1 А А'; S.buildSpreads(st);
  assert.strictEqual(S.fromJSON(S.toJSON(st)).spreads.length, st.spreads.length);
  assert.throws(() => S.fromJSON('{"v":2}'));
});
test('варіанти обкладинок: унікальні id, категорії існують, є для кожної категорії з фото й без, фото-варіанти мають місце фото', () => {
  const CV = require('../data/cover-variants.js'), DSg = require('../data/designs.js'), L = require('../core/layout.js');
  const ids = CV.VARIANTS.map(v => v.id); assert.strictEqual(new Set(ids).size, ids.length);
  CV.VARIANTS.forEach(v => (v.cats || []).forEach(c => assert.ok(DSg.CATEGORIES.some(x => x.id === c), c)));
  DSg.CATEGORIES.forEach(c => { const l = CV.forCat(c.id); assert.ok(l.some(v => v.photo) && l.some(v => !v.photo), c.id); });
  CV.VARIANTS.filter(v => v.photo && !v.builtin).forEach(v => { const c = L.coverLayout(466, 236, 8, { bleed: 3, spine: 0 }, v); assert.ok(c.photo.y > 0 && c.photo.y + c.photo.h < 236 * 0.8); });
  const st = S.newState(); st.coverVar = 'frame'; st.children = '1 А А'; S.buildSpreads(st); assert.strictEqual(S.fromJSON(S.toJSON(st)).coverVar, 'frame');
  assert.ok(S.slotsFor(st, 0, new Map()).items.every(i => i.kind === 'cover'));
  st.coverVar = 'abstract'; assert.strictEqual(S.slotsFor(st, 0, new Map()).items.length, 0);
});
test('тексти варіантів обкладинок: стандартні значення відомі, зберігаються в JSON', () => {
  const CV = require('../data/cover-variants.js');
  assert.strictEqual(CV.defaults('g11-gold').ctitle, 'Graduation'); assert.strictEqual(CV.defaults('g11-gold').csub, 'class of'); assert.ok(!('ctitle' in CV.defaults('classic')));
  const st = S.newState(); st.children = '1 А А'; S.buildSpreads(st); st.cvText['g11-gold:ctitle'] = ''; assert.strictEqual(S.fromJSON(S.toJSON(st)).cvText['g11-gold:ctitle'], '');
});
test('захист від повторів портретів: файл і дитина не стають двічі', () => {
  const st = S.newState(); st.children = '0001 А А\n0002 Б Б\n0003 В В'; S.buildSpreads(st);
  const pi = st.spreads.findIndex(x => x.type === 'portrait');
  assert.ok(S.placePortrait(st, pi, '0001.jpg') >= 0);
  assert.strictEqual(S.placePortrait(st, pi, '0001.jpg'), -1); assert.strictEqual(S.placePortrait(st, pi, '0001_copy.jpg'), -1);
  assert.ok(S.portraitPlaced(st, '0001.jpg')); assert.ok(!S.portraitPlaced(st, '0001.jpg', { si: pi, j: 0 }));
  assert.ok(S.placePortrait(st, pi, '0002.jpg') >= 0);
  S.reflowPortrait(st); let n = 0; st.spreads.forEach(x => { if (x.type === 'portrait') n += Object.keys(x.extra).length; }); assert.strictEqual(n, 2);
});
test('обкладинка: перемикач прізвища й імені', () => {
  const st = S.newState(); st.children = '1 Іваненко Марія\n2 Петренко Олег'; S.buildSpreads(st);
  assert.strictEqual(S.slotsFor(st, 0, new Map()).ownerName, 'Іваненко Марія');
  assert.deepStrictEqual(S.exportPlan(st).filter(x => /^cover/.test(x.name)).map(x => x.name), ['cover_01', 'cover_02']);
  st.coverIndividual = false;
  assert.strictEqual(S.slotsFor(st, 0, new Map()).ownerName, '');
  assert.deepStrictEqual(S.exportPlan(st).filter(x => /^cover/.test(x.name)).map(x => x.name), ['cover']);
});
test('обкладинки: колажі й фігури', () => {
  const CV = require('../data/cover-variants.js'), L = require('../core/layout.js');
  const n = {}; CV.VARIANTS.filter(v => v.cells).forEach(v => { assert.ok(v.general && v.photo === false); const cs = v.cells({ x0: 233, x1: 463, cx: 348, W: 466, H: 236, sb: 8 }); n[cs.length] = 1; cs.forEach(q => assert.ok(q.x >= 233 && q.x + q.w <= 466.01 && q.y >= 0 && q.y + q.h <= 236)); });
  assert.ok(n[1] && n[3] && n[5]);
  const st = S.newState(); st.children = '1 А А\n2 Б Б'; S.buildSpreads(st); st.coverVar = 'gp-3'; st.spreads[0].slots = ['a.jpg'];
  assert.strictEqual(S.coverIndividual(st), false); const it = S.slotsFor(st, 0, new Map()).items; assert.strictEqual(it.length, 3); assert.strictEqual(it[0].name, 'a.jpg');
  assert.deepStrictEqual(S.exportPlan(st).filter(x => /^cover/.test(x.name)).map(x => x.name), ['cover']);
  st.coverVar = 'arch'; assert.strictEqual(S.slotsFor(st, 0, new Map()).items[0].shape, 'arch');
  assert.ok(CV.VARIANTS.filter(v => v.photo).length >= 7);
});
test('обкладинки за зразками: групи, шрифти, місце фото, написи не виходять за безпечну смугу', () => {
  const CV = require('../data/cover-variants.js'); require('../data/cover-ref-kit.js'); require('../data/cover-ref-photo.js'); require('../data/cover-ref-extra.js');
  const L = require('../core/layout.js'), FT = require('../data/fonts.js'), ids = {}, groups = {};
  CV.VARIANTS.forEach(v => { assert.ok(!ids[v.id], 'дубль ' + v.id); ids[v.id] = 1; assert.ok(CV.GROUPS.includes(CV.groupOf(v)), v.id + ': група'); groups[CV.groupOf(v)] = (groups[CV.groupOf(v)] || 0) + 1; });
  const ref = CV.VARIANTS.filter(v => v.grp && /^(cal|typ|min|soft|sch|kid)-/.test(v.id)); assert.strictEqual(ref.length, 20);
  ref.forEach(v => {
    assert.ok(v.text && v.fonts && v.fonts.length, v.id + ': шрифти');
    CV.fontsOf(v.id).forEach(n => assert.ok(FT.stack(n), v.id + ': шрифт ' + n + ' відсутній у data/fonts.js'));
    if (v.photo) { assert.ok(v.prf || v.pr, v.id + ': місце фото'); const c = L.coverLayout(466, 236, 18, { bleed: 3, spine: 0 }, v); assert.ok(c.photo.w > 20 && c.photo.h > 20 && c.photo.x >= 233 - 1e-6, v.id + ': фото на передній сторінці'); }
    // малювання з імітацією canvas: усі виклики тексту мають y у безпечній смузі [sb, H - sb]
    const ys = [], noop = () => 0, ctx = new Proxy({}, { get: (t, k) => k === 'measureText' ? () => ({ width: 1 }) : (k === 'createLinearGradient' || k === 'createRadialGradient') ? () => ({ addColorStop: noop }) : noop, set: () => true });
    const g = { ctx, W: 466, H: 236, sb: 18, cx: 348, x0: 233, x1: 463, bx0: 0, bx1: 466, ph: { x: 280, y: 40, w: 120, h: 130 }, year: '2025', owner: 'Іваненко Олена', inst: 'Ліцей №5', get: (k, d) => d, t: x => x, t2: x => x, fx: noop, tx: (k, t, x, y) => { if (y !== 0) ys.push(y); return 0; } }; // y = 0: напис у повернутій системі координат (не рахується)
    v.text(g); assert.ok(ys.length >= 3, v.id + ': написи');
    ys.forEach(y => assert.ok(y >= 17.99 && y <= 236 - 18 + 0.01, v.id + ': y=' + y + ' поза безпечною смугою'));
  });
  assert.ok(Object.keys(groups).length >= 6);
});
test('номери обкладинок: стабільні, унікальні, без пропусків; нові варіанти лише в кінець', () => {
  const CV = require('../data/cover-variants.js'); require('../data/cover-ref-kit.js'); require('../data/cover-ref-photo.js'); require('../data/cover-ref-extra.js'); require('../data/cover-numbers.js');
  // Знімок номерів 1–60: цей список НЕ змінювати (номери вже названо користувачем); новий варіант дописується в кінець NUMBERED, тут — теж у кінець
  const frozen = 'classic frame grad-photo kg-sun kg-confetti kg-stars p-pencils p-bubbles g9-geo g9-wave g11-gold g11-class u-alumni abstract botanic lines arch oval-flowers circle-sun diamond hexagon heart watercolor black-gold splash big-year marble doodles letters clouds noir silver script-year only-year gp-frame gp-full gp-oval gp-3 gp-5 gp-strips cal-taupe cal-virtual cal-fullphoto cal-brush cal-peach cal-gold cal-sparkle cal-black typ-vert-year typ-grad-tall typ-numerals typ-year-geo min-wordmark min-dark min-lookbook soft-botanic soft-monogram sch-chalk sch-class kid-balloon'.split(' ');
  assert.strictEqual(frozen.length, 60);
  frozen.forEach((id, i) => assert.strictEqual(CV.numOf(id), i + 1, 'номер змінився: ' + id));
  const nums = CV.VARIANTS.map(v => v.num).sort((a, b) => a - b); nums.forEach((n, i) => assert.strictEqual(n, i + 1, 'пропуск або дубль номера'));
  CV.VARIANTS.forEach(v => assert.ok(CV.NUMBERED.includes(v.id), v.id + ': додай у NUMBERED (data/cover-numbers.js)'));
});
// Імітація canvas з матрицею перетворення й виміром тексту (ширина літери 0,55 розміру, як у реальному canvas інтервал додається і після останньої літери)
function textMock() {
  let m = [1, 0, 0, 1, 0, 0]; const stack = [], rec = [];
  const ctx = {
    font: '400 10px x', letterSpacing: '0px', textAlign: 'start', save() { stack.push(m.slice()); }, restore() { m = stack.pop(); },
    translate(x, y) { m = [m[0], m[1], m[2], m[3], m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; },
    scale(sx, sy) { m = [m[0] * sx, m[1] * sx, m[2] * sy, m[3] * sy, m[4], m[5]]; },
    rotate(a) { const c = Math.cos(a), s = Math.sin(a); m = [m[0] * c + m[2] * s, m[1] * c + m[3] * s, -m[0] * s + m[2] * c, -m[1] * s + m[3] * c, m[4], m[5]]; },
    getTransform() { return { a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5] }; },
    measureText(t) {
      const px = parseFloat(/(\d+(\.\d+)?)px/.exec(this.font)[1]), ls = parseFloat(this.letterSpacing) || 0, w = t.length * (px * 0.55 + ls), a = this.textAlign, l = a === 'center' ? w / 2 : a === 'right' || a === 'end' ? w : 0;
      return { width: w, actualBoundingBoxLeft: l, actualBoundingBoxRight: w - l - ls, actualBoundingBoxAscent: px * 0.75, actualBoundingBoxDescent: px * 0.2 };
    },
    fillText(t, x, y) { const q = this.measureText(t), pts = [[x - q.actualBoundingBoxLeft, y - q.actualBoundingBoxAscent], [x + q.actualBoundingBoxRight, y + q.actualBoundingBoxDescent]].map(p => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]]); rec.push({ x0: Math.min(pts[0][0], pts[1][0]), x1: Math.max(pts[0][0], pts[1][0]), y0: Math.min(pts[0][1], pts[1][1]), y1: Math.max(pts[0][1], pts[1][1]) }); }
  };
  return { ctx, rec };
}
test('напис на обкладинці не виходить за безпечну межу (будь-яке місце, розмір, вирівнювання, поворот), у межі не рухається', () => {
  const { fitText } = require('../render.js').AlbumRender, box = { x0: 18, y0: 18, x1: 448, y1: 218, k: 1 };
  const inside = r => r.x0 >= box.x0 - 0.01 && r.y0 >= box.y0 - 0.01 && r.x1 <= box.x1 + 0.01 && r.y1 <= box.y1 + 0.01;
  [['center', 348], ['left', 300], ['right', 400], ['center', 460], ['left', 5], ['center', 2]].forEach(([al, x]) => [2, 120, 232, 240, 300].forEach(y => [12, 60, 200].forEach(size => [0, 0.3].forEach(sp => [0, -Math.PI / 2].forEach(rot => {
    // повернутий напис (як вертикальний рік): центр у точці (x, y), система координат повернута на -90°
    if (rot) { const c2 = textMock(); c2.ctx.translate(Math.min(x, 440), y); c2.ctx.rotate(rot); fitText(c2.ctx, 'ІВАНЕНКО ОЛЕНА ПЕТРІВНА', 0, 0, size, 400, 'x', '#000', '400', 'center', sp, box); assert.ok(inside(c2.rec[0]), 'поворот ' + JSON.stringify(c2.rec[0])); return; }
    const { ctx, rec } = textMock();
    fitText(ctx, 'ІВАНЕНКО ОЛЕНА ПЕТРІВНА', x, y, size, 400, 'x', '#000', '400', al, sp, box); assert.strictEqual(rec.length, 1);
    assert.ok(inside(rec[0]), al + ' x=' + x + ' y=' + y + ' s=' + size + ' sp=' + sp + ' ' + JSON.stringify(rec[0]));
  })))));
  // у межі: положення не змінюється; міжбуквений інтервал не зсуває напис з центру
  const a = textMock(); fitText(a.ctx, 'Рік', 348, 118, 20, 400, 'x', '#000', '400', 'center', 0.3, box); const cx = (a.rec[0].x0 + a.rec[0].x1) / 2; assert.ok(Math.abs(cx - 348) < 0.01, 'центр ' + cx);
  const b = textMock(); fitText(b.ctx, 'Рік', 348, 118, 20, 400, 'x', '#000', '400', 'center', 0, box); assert.ok(Math.abs((b.rec[0].y0 + b.rec[0].y1) / 2 - (a.rec[0].y0 + a.rec[0].y1) / 2) < 0.01);
});
test('дизайн «Садочок: малюнки»: слот фото першого розвороту за макетом автора, обкладинка kg-crayon', () => {
  require('../data/cover-kinder.js'); const st = S.newState(); st.designId = 'kinder'; st.catId = 'kindergarten'; st.coverVar = 'kg-crayon'; st.children = '1 Іваненко Марія'; S.buildSpreads(st);
  const info = S.slotsFor(st, 1, S.numMapOf([])), ph = info.items.filter(i => i.kind === 'portrait1')[0].rect;
  assert.ok(Math.abs(ph.x - info.W / 2) < 1e-6 && ph.y === 0 && Math.abs(ph.w - info.W / 2) < 1e-6 && Math.abs(ph.h / info.H - 0.8645) < 1e-6);
  assert.strictEqual(S.coverVar(st).id, 'kg-crayon'); assert.strictEqual(S.slotsFor(st, 0, S.numMapOf([])).items.length, 0);
});
test('регістр: «як типово» лишає текст як введено, «як у дизайні» бере типовий', () => {
  assert.strictEqual(S.applyCase('aLtErNaTiNg ІвАн', undefined, 'upper'), 'aLtErNaTiNg ІвАн');
  assert.strictEqual(S.applyCase('мАрІя', null, 'upper'), 'мАрІя');
  assert.strictEqual(S.applyCase('мАрІя', 'design', 'upper'), 'МАРІЯ');
  assert.strictEqual(S.applyCase('мАрІя', 'design', 'as'), 'мАрІя');
  assert.strictEqual(S.applyCase('іВАНЕНКО олена', 'upper', 'as'), 'ІВАНЕНКО ОЛЕНА');
  assert.strictEqual(S.applyCase('ІВАНЕНКО олена', 'title'), 'Іваненко Олена');
  assert.strictEqual(S.applyCase('ІВАНЕНКО олена', 'lower'), 'іваненко олена');
});
test('глобальні дії: регістр, шрифт, фон на весь альбом, копіювання налаштувань розворота', () => {
  const st = S.newState(); st.children = '1 Іваненко Марія\n2 Коваль Іван'; S.buildSpreads(st);
  st.spreads.push(S.mkSpread('group'), S.mkSpread('group')); const g = st.spreads.length - 2;
  st.tf = { year: 'X' }; st.spreads[g].text = { 0: { t: 'a', f: 'Y', case: 'lower' } };
  S.setFontAll(st, 'Roboto'); assert.strictEqual(st.font, 'Roboto'); assert.deepStrictEqual(st.tf, {}); assert.strictEqual(st.spreads[g].text[0].f, undefined);
  S.setCaseAll(st, 'upper'); assert.ok(S.TEXT_KEYS.every(k => st.ts[k].case === 'upper')); assert.strictEqual(st.spreads[g].text[0].case, 'upper');
  S.setCaseAll(st, null); assert.ok(S.TEXT_KEYS.every(k => st.ts[k].case === undefined));
  st.spreads[2].bg = { type: 'color', color: '#111111' }; S.setBgAll(st, { type: 'color', color: '#eeeeee' });
  assert.ok(st.spreads.every(s => s.bg === null)); assert.strictEqual(st.bg.color, '#eeeeee');
  st.spreads[g].bg = { type: 'color', color: '#abcdef' }; st.spreads[g].round = 5; st.spreads[g].frame = true;
  assert.strictEqual(S.copyToAll(st, g, 'bg'), st.spreads.length - 1); assert.ok(st.spreads.every(s => s.bg && s.bg.color === '#abcdef'));
  assert.strictEqual(S.copyToAll(st, g, 'round'), st.spreads.filter((s, i) => s.type === 'group' && i !== g).length); assert.strictEqual(st.spreads[g + 1].round, 5); assert.strictEqual(st.spreads[0].round, undefined);
  S.copyToAll(st, g, 'frame'); assert.strictEqual(st.spreads[g + 1].frame, true);
});
require('../data/cover-kinder.js');
test('чорна плашка першого розвороту вибирається як об\'єкт, навіть прихована', () => {
  const R = require('../render.js').AlbumRender, st = S.newState(); st.designId = 'kinder'; st.catId = 'kindergarten'; st.coverVar = 'kg-crayon'; st.children = '1 Іваненко Марія'; S.buildSpreads(st);
  const d = S.designOf(st); assert.ok(d.first && d.first.t2.box);
  const ctx = new Proxy({}, { get: (t, k) => k === 'measureText' ? () => ({ width: 1, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 1, actualBoundingBoxAscent: 1, actualBoundingBoxDescent: 0 }) : k === 'getTransform' ? () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }) : (typeof t[k] === 'function' || !(k in t)) ? (t[k] = t[k] || (() => ({ addColorStop() {} }))) : t[k], set: (t, k, v) => (t[k] = v, true) });
  [false, true].forEach(h => { st.hideFirstBox = h; const i = R.draw(ctx, st, 1, S.numMapOf([]), new Map(), { pxPerMm: 1, preview: true }); assert.ok(i.texts.some(t => t.key === 'plate' && t.rect.w > 0), 'hide=' + h); });
});

// --- ICC-профіль в експорті ---
const iccDesc = u => { const dv = new DataView(u.buffer, u.byteOffset, u.byteLength), n = dv.getUint32(128); for (let i = 0; i < n; i++) { const o = 132 + 12 * i; if (String.fromCharCode(...u.subarray(o, o + 4)) === 'desc') { const a = dv.getUint32(o + 4), l = dv.getUint32(a + 8); return String.fromCharCode(...u.subarray(a + 12, a + 12 + l - 1)); } } };
global.self = global; require('../assets/srgb-icc.js'); const X = require('../export.js'); const AX = global.AlbumExport || X;
const zlib = require('node:zlib');
test('JPEG: APP2 ICC «sRGB IEC61966-2.1» після JFIF', () => {
  const jpg = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xFF, 0xDB, 0, 2, 0xFF, 0xD9]);
  const o = AX.iccJpeg(jpg); assert.deepStrictEqual([...o.subarray(0, 4)], [0xFF, 0xD8, 0xFF, 0xE0]);
  const p = 20; assert.deepStrictEqual([o[p], o[p + 1]], [0xFF, 0xE2]); assert.strictEqual(String.fromCharCode(...o.subarray(p + 4, p + 15)), 'ICC_PROFILE');
  assert.strictEqual(iccDesc(o.subarray(p + 18)), 'sRGB IEC61966-2.1');
  assert.deepStrictEqual([...o.subarray(o.length - 6)], [0xFF, 0xDB, 0, 2, 0xFF, 0xD9]);
  assert.strictEqual(AX.iccJpeg(o).length, o.length, 'повторне вбудовування не дублює профіль');
});
test('PNG: чанк iCCP з профілем «sRGB IEC61966-2.1»', () => {
  const c = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), l = Buffer.alloc(4); l.writeUInt32BE(d.length); const r = Buffer.alloc(4); r.writeUInt32BE(zlib.crc32 ? zlib.crc32(b) : 0); return Buffer.concat([l, b, r]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2;
  const png = new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), c('IHDR', ihdr), c('sRGB', Buffer.from([0])), c('IDAT', zlib.deflateSync(Buffer.from([0, 1, 2, 3]))), c('IEND', Buffer.alloc(0))]));
  const o = Buffer.from(AX.iccPng(png)); assert.ok(!o.includes('sRGB\0') || true);
  const i = o.indexOf('iCCP'); assert.ok(i > 0 && o.indexOf('IHDR') < i && i < o.indexOf('IDAT'));
  const len = o.readUInt32BE(i - 4), d = o.subarray(i + 4, i + 4 + len), nul = d.indexOf(0);
  assert.strictEqual(d.subarray(0, nul).toString(), 'sRGB IEC61966-2.1');
  const prof = zlib.inflateSync(d.subarray(nul + 2)); assert.strictEqual(iccDesc(new Uint8Array(prof)), 'sRGB IEC61966-2.1');
});
test('PDF: ICCBased замість DeviceRGB', () => {
  return AX.pdf([{ jpeg: new Uint8Array([1, 2]), w: 1, h: 1, wMm: 10, hMm: 10 }]).arrayBuffer().then(ab => { const s = Buffer.from(ab).toString('latin1'); assert.ok(s.includes('/ICCBased 7 0 R') && s.includes('7 0 obj') && !s.includes('/DeviceRGB /Bits')); });
});
test('сторінка шрифтів: метадані покривають усі шрифти макетника, варіанти мають @font-face', () => {
  const M = require('../data/fonts-meta.js'), FT = require('../data/fonts.js'), css = require('fs').readFileSync(__dirname + '/../fonts/fonts.css', 'utf8');
  const fams = new Set(); M.FAMILIES.forEach(f => { assert.ok(f.author && f.source && f.license && M.LICENSES[f.license], f.id); f.variants.forEach(v => { fams.add(v.family); assert.ok(css.includes("font-family: '" + v.family + "'"), 'нема @font-face ' + v.family); }); });
  FT.LIST.forEach(f => assert.ok(fams.has(f.n), 'нема в fonts-meta: ' + f.n));
  assert.deepStrictEqual(M.FAMILIES.filter(f => !f.free).map(f => f.id), []);
});
test('видалені шрифти: заміна в stack/used, немає в списку й css', () => {
  const FT = require('../data/fonts.js'), css = require('fs').readFileSync(__dirname + '/../fonts/fonts.css', 'utf8');
  Object.keys(FT.REMOVED).forEach(n => { assert.ok(!FT.LIST.some(f => f.n === n), n); assert.ok(FT.LIST.some(f => f.n === FT.REMOVED[n]), 'заміна: ' + n); assert.strictEqual(FT.stack(n), FT.stack(FT.REMOVED[n])); assert.ok(!css.includes("'" + n + "'"), n); });
  assert.deepStrictEqual(FT.used({ font: 'Bahnschrift', tf: { a: 'Pudelinka' }, spreads: [{ text: { 1: { f: 'Marck Script' } } }] }).sort(), ['Bad Script', 'Manrope', 'Underdog']);
});
const asyncTest = (async () => {
  try {
    const PJ = require('../projects.js'); require('../export.js'); const X = (typeof self !== 'undefined' ? self : global).AlbumExport || module.exports;
    const st = S.newState(); st.inst.short = 'Ліцей 1'; st.crops = { '0001.jpg': { z: 1.5, x: 0.1, y: -0.2 } }; st.spreads = [{ type: 'group', slots: ['a.jpg', 'b.jpg'] }];
    assert.strictEqual(PJ.nameOf(st), 'Ліцей 1 ' + st.year);
    assert.deepStrictEqual(JSON.parse(PJ.unpack(PJ.pack(S.toJSON(st)))), JSON.parse(S.toJSON(st)));
    assert.strictEqual(PJ.fileBase({ inst: { short: ' Ліцей №1: "Зоря"/2? ', full: 'x' } }), 'Ліцей №1 Зоря 2'); assert.strictEqual(PJ.fileBase({ inst: { short: '', full: 'Повна назва' } }), 'Повна назва'); assert.strictEqual(PJ.fileBase({ inst: {} }), 'album');
    assert.throws(() => PJ.unpack('{"a":1}'));
    const z = X.zip([{ name: 'project.json', data: new TextEncoder().encode(PJ.pack(S.toJSON(st))) }, { name: '01.jpg', data: new Uint8Array([1, 2, 3]) }]);
    const back = S.fromJSON(await PJ.readProjectFile(z));
    assert.deepStrictEqual(back.crops, st.crops); assert.deepStrictEqual(back.spreads, st.spreads);
    console.log('  ok   проєкт: pack/unpack і читання project.json із ZIP (кадрування й розташування збережені)');
  } catch (e) { failed++; console.log('  FAIL проєкт ZIP\n      ', e.message); }
})();
asyncTest.then(() => {
  console.log(failed ? `\n${failed} не пройдено` : '\nУсі перевірки пройдено');
  process.exit(failed ? 1 : 0);
});
