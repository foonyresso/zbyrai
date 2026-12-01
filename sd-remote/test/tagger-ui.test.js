// Перевірки розмітки вкладки «Тегер» без браузера: значки ⓘ (власна підказка, без рідного title) і блок «Заборонені теги» просто на сторінці.
// Запуск: node sd-remote/test/tagger-ui.test.js
const assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const dir = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), css = fs.readFileSync(path.join(dir, 'style.css'), 'utf8'), js = fs.readFileSync(path.join(dir, 'tagger.js'), 'utf8');
const T = require('../tagger.js');
let failed = 0;
const test = (n, f) => { try { f(); console.log('  ok  ', n); } catch (e) { failed++; console.log('  FAIL', n, '\n      ', e.message); } };
const tagger = html.slice(html.indexOf('<section class="view" id="vTagger"'), html.indexOf('<section class="view" id="vIdeas"'));

test('значки ⓘ: чотири, без рідного title і без символу «ⓘ», з aria-label, aria-expanded і значком з набору', () => {
  const btns = [...tagger.matchAll(/<button\b[^>]*class="tg-i\b[^>]*>[\s\S]*?<\/button>/g)].map((m) => m[0]);
  assert.equal(btns.length, 4);
  btns.forEach((b) => {
    assert.ok(!/\btitle=/.test(b), 'рідна підказка title перекриває власну: ' + b.slice(0, 90));
    assert.ok(/aria-label="[^"]{5,}"/.test(b), 'немає aria-label: ' + b.slice(0, 90));
    assert.ok(/aria-expanded="false"/.test(b), 'немає aria-expanded');
    assert.ok(b.includes('href="#tgi-info"') && !/[ⓘℹ]/.test(b), 'має бути значок з набору, а не символ');
  });
  assert.ok(/<symbol id="tgi-info"/.test(html), 'у наборі значків нема tgi-info');
  assert.ok(!/[ⓘ]/.test(html), 'у розмітці лишився символ ⓘ');
});
test('значки ⓘ: кожен у .tg-info разом зі схованою підказкою, у якої є текст', () => {
  assert.equal((tagger.match(/<span class="tg-info">/g) || []).length, 4, 'обгорток .tg-info');
  assert.equal((tagger.match(/<div class="tg-pop"[^>]*\bhidden\b/g) || []).length, 4, 'у кожного значка схована підказка');
  assert.ok(/<div class="tg-pop" id="tgInfoPop" hidden>[\s\S]*id="tgStatus"/.test(tagger), 'підказка стану тегера');
});
test('підказка: position fixed (не обрізається картками), стрілка, не ширша за екран; на телефоні значок має велику зону натискання', () => {
  const pop = css.match(/\.tg-pop \{[^}]*\}/)[0];
  assert.ok(/position: fixed/.test(pop) && /z-index: \d+/.test(pop) && /calc\(100vw - 24px\)/.test(pop));
  assert.ok(/\.tg-pop::before/.test(css) && /\.tg-pop\.up::before/.test(css), 'стрілка до значка');
  assert.ok(!/overflow: (auto|hidden)/.test(pop), 'overflow обрізав би стрілку');
  assert.ok(/@media[^{]*max-width: 860px[\s\S]*\.tg-i::after \{ inset: -9px; \}/.test(css), 'на телефоні зона натискання ≥ 40 px');
});
test('tagger.js: власна підказка закривається кліком/дотиком поза нею, Esc, прокруткою; рідні title значків не ставляться', () => {
  assert.ok(/addEventListener\('pointerdown'/.test(js) && /e\.key !== 'Escape'/.test(js), 'закриття поза підказкою і Esc');
  assert.ok(/capture: true/.test(js), 'перерахунок місця при прокрутці');
  assert.ok(!/ib\.title\s*=/.test(js), 'ib.title повертає рідну підказку');
});
test('блок «Заборонені теги»: на самій сторінці під результатом і над історією, не у вікні', () => {
  const out = tagger.indexOf('id="tgOutT"'), ban = tagger.indexOf('id="tgBanBox"'), hist = tagger.indexOf('id="tgHistBox"');
  assert.ok(out > 0 && ban > out && hist > ban, 'порядок: результат → заборонені теги → історія');
  const box = tagger.slice(ban, hist);
  ['tgBanned', 'tgBanCount', 'tgBanIn', 'tgBanAdd', 'tgBanChips', 'tgBanReset'].forEach((id) => assert.ok(box.includes('id="' + id + '"'), 'у блоці нема #' + id));
  assert.ok(!/<dialog[^>]*tgBan/.test(html) && !html.includes('tgBanDlg') && !html.includes('tgBanBtn'), 'вікно й кнопка відкриття прибрані');
  assert.ok(!/showModal\(\)/.test(js.slice(js.indexOf('function drawBan'))) || !/tgBanDlg/.test(js), 'tagger.js не відкриває вікно');
});
test('розкладка: область ban у сітці на широкому екрані й на телефоні, між результатом і історією', () => {
  const areas = [...css.matchAll(/grid-template-areas:\s*([^;]+);/g)].map((m) => m[1]).filter((a) => a.includes('hist'));
  assert.equal(areas.length, 2, 'дві розкладки (широка й вузька)');
  areas.forEach((a) => { const rows = [...a.matchAll(/"([^"]+)"/g)].map((m) => m[1].split(' ')[0]); assert.deepEqual(rows.slice(-3), ['out', 'ban', 'hist']); });
  assert.ok(/\.tg-a-ban \{ grid-area: ban; \}/.test(css));
});
test('кожен id, який бере tagger.js за літералом, є в index.html (нічого не лишилось від прибраного вікна)', () => {
  const ids = [...new Set([...js.matchAll(/\$\('([A-Za-z0-9_]+)'\)/g)].map((m) => m[1]))];
  const missing = ids.filter((id) => !html.includes('id="' + id + '"'));
  assert.deepEqual(missing, []);
});
test('в index.html немає повторних id (чипи й елементи керування не зливаються)', () => {
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]), seen = {}, dup = [];
  ids.forEach((i) => { if (seen[i]) dup.push(i); seen[i] = 1; });
  assert.deepEqual(dup, []);
});

// ---- Чиста функція місця підказки
const A = (left, top, size = 20) => ({ left, top, width: size, height: size, right: left + size, bottom: top + size });
const S = { w: 340, h: 170 };
test('popPos: під значком по центру, стрілка під значком', () => {
  const p = T.popPos(A(500, 200), S, 1280, 900);
  assert.equal(p.up, false); assert.equal(p.top, 200 + 20 + 8); assert.equal(p.left, 510 - 170); assert.equal(p.ax, 170);
});
test('popPos: біля лівого краю не виходить за екран, стрілка лишається на значку', () => {
  const p = T.popPos(A(20, 200), S, 390, 844);
  assert.equal(p.left, 12); assert.equal(p.ax, 30 - 12);
});
test('popPos: біля правого краю не виходить за екран', () => {
  const p = T.popPos(A(360, 200), S, 390, 844);
  assert.equal(p.left, 390 - 12 - 340); assert.equal(p.ax, 340 - 16);   // стрілка не виходить за краї підказки
  assert.ok(p.left + 340 <= 390 - 12);
});
test('popPos: знизу немає місця, а зверху є: показується над значком', () => {
  const p = T.popPos(A(500, 800), S, 1280, 900);
  assert.equal(p.up, true); assert.equal(p.top, 800 - 8 - 170);
});
test('popPos: ніде не вміщається повністю: притискається до краю й не виходить за верх', () => {
  const p = T.popPos(A(100, 150), { w: 340, h: 500 }, 390, 400);
  assert.equal(p.top, 12);
});
test('popPos: вузький екран: ширина підказки стискається, лівий край у межах поля', () => {
  const p = T.popPos(A(100, 100), { w: 340, h: 100 }, 300, 600);
  assert.equal(p.left, 12); assert.ok(p.ax >= 16 && p.ax <= 300 - 24 - 16);
});
test('popPos: вибір сторони: нижче, поки вистачає місця; вище, лише якщо воно там більше', () => {
  assert.equal(T.popPos(A(100, 440), { w: 340, h: 300 }, 800, 900).up, false);   // знизу 900-460-8-12=420 вистачає
  assert.equal(T.popPos(A(100, 600), { w: 340, h: 300 }, 800, 900).up, true);
});

console.log(failed ? `\n${failed} не пройдено` : '\nУсі перевірки пройдено');
process.exit(failed ? 1 : 0);
