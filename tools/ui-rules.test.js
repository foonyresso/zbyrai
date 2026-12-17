// Перевірка єдиних правил інтерфейсу для інструментів: довідка, верхня панель збереження, підказки, єдина тема.
// Запуск: node tools/ui-rules.test.js
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert');
const root = path.join(__dirname, '..');
const TOOLS = ['medieval-world'];
// інструменти зі старою довідкою details.about: перевіряємо лише кнопку «Інфо» (tool-chrome.js)
const ABOUT_TOOLS = [];
// інструменти на UI-кіті (shared/ui, docs/ui-kit.md): довідка «i» у dialog#help, шапка .top, кіт підключено
const KIT_TOOLS = ['atlas2', 'tessera', 'pattern-maker', 'photo-collage', 'voxel-lab', 'planet-forge', 'dungeon-sim', 'image-converter', 'video-editor', 'tg-stickers', 'audio-editor', 'skill-tree', 'skill-forge', 'sprite-cleaner', 'balance-curves', 'loot-forge', 'production-planner', 'idea-mixer', 'character-roller', 'colonist-foundry', 'album-builder', 'zakladyny', 'settlement-sim', 'prompt-dice', 'sd-remote', 'world-map', 'radio-map'];
let failed = 0;
const test = (name, fn) => { try { fn(); console.log('  ok  ', name); } catch (e) { failed++; console.log('  FAIL', name, '\n      ', e.message); } };
for (const t of TOOLS) {
  const html = fs.readFileSync(path.join(root, t, 'index.html'), 'utf8');
  const header = (html.match(/<header class="top">[\s\S]*?<\/header>/) || [''])[0];
  test(`${t}: згорнута довідка «Що це, для чого, як користуватися»`, () => {
    assert.ok(/<details class="how"(?![^>]*\bopen\b)[^>]*>/.test(html), 'немає <details class="how"> або він розгорнутий');
    for (const w of ['Що це', 'Для чого', 'Як користуватися']) assert.ok(html.includes(w), 'немає розділу «' + w + '»');
  });
  test(`${t}: збереження й обмін у верхній панелі`, () => {
    assert.ok(header.includes('class="top-actions"'), 'у шапці немає блоку top-actions');
    assert.ok(/Зберегти|Копіювати/.test(header), 'у шапці немає кнопок збереження');
    assert.ok(t === 'album-builder' || /id="(btnImport|customImport)"/.test(header), 'у шапці немає кнопки «Імпорт»');
  });
  test(`${t}: кожна кнопка шапки має підказку`, () => {
    for (const m of header.matchAll(/<button\b[^>]*>/g)) assert.ok(/\btitle="/.test(m[0]), 'кнопка без title: ' + m[0].slice(0, 80));
  });
  test(`${t}: єдина тема`, () => assert.ok(/href="\.\/theme\.css"|href="theme\.css"/.test(html), 'не підключено theme.css'));
}
for (const t of KIT_TOOLS) {
  const html = fs.readFileSync(path.join(root, t, 'index.html'), 'utf8');
  const header = (html.match(/<header class="top"[^>]*>[\s\S]*?<\/header>/) || [''])[0];
  test(`${t}: кіт підключено (zb-ui.css, zb-ui.js, копії актуальні)`, () => {
    assert.ok(html.includes('zb-ui.css') && html.includes('zb-ui.js'), 'не підключено zb-ui.css/zb-ui.js');
    for (const f of ['css', 'js']) assert.ok(fs.readFileSync(path.join(root, t, 'zb-ui.' + f), 'utf8') === fs.readFileSync(path.join(root, 'shared', 'ui', 'zb-ui.' + f), 'utf8'), 'копія застаріла: node tools/sync-theme.mjs');
  });
  test(`${t}: значок «i» і довідка «Що це, для чого, як користуватися»`, () => {
    assert.ok(/id="btnHelp"/.test(header) && /<dialog id="help"/.test(html), 'немає #btnHelp або dialog#help');
    for (const w of ['Що це', 'Для чого', 'Як користуватися']) assert.ok(html.includes(w), 'немає розділу «' + w + '»');
  });
  test(`${t}: кожна кнопка шапки має підказку`, () => {
    for (const m of header.matchAll(/<button\b[^>]*>/g)) assert.ok(/\btitle="/.test(m[0]), 'кнопка без title: ' + m[0].slice(0, 80));
  });
  test(`${t}: без універсальних кнопок збереження/обміну у шапці`, () => {
    assert.ok(t === 'album-builder' || t === 'image-converter' || t === 'tg-stickers' || !header.includes('top-actions'), 'у шапці не має бути top-actions'); // Макетник і Конвертер зображень: за правилом автора збереження й обмін у верхній панелі
    assert.ok(!/id="(btnImport|fileImport|btnCopyJson|btnJson|btnLink|btnPrint)"/.test(html), 'універсальні Імпорт/JSON/посилання/друк не потрібні');
  });
}
for (const t of TOOLS.concat(ABOUT_TOOLS)) {
  test(`${t}: кнопка «Інфо» (tool-chrome.js) після назви`, () => {
    const html = fs.readFileSync(path.join(root, t, 'index.html'), 'utf8');
    assert.ok(html.includes('<script src="./tool-chrome.js">'), 'не підключено tool-chrome.js');
    assert.ok(fs.existsSync(path.join(root, t, 'tool-chrome.js')), 'немає копії tool-chrome.js (node tools/sync-theme.mjs)');
  });
}
for (const t of ['world-map', 'radio-map']) {
  test(`${t}: копії shared/map актуальні (export-core.js, Leaflet)`, () => {
    const same = (a, b) => assert.ok(fs.readFileSync(path.join(root, a)).equals(fs.readFileSync(path.join(root, b))), 'копія застаріла: node tools/sync-theme.mjs (' + b + ')');
    same('shared/map/export-core.js', t + '/export-core.js');
    for (const f of ['leaflet.js', 'leaflet.css', 'LEAFLET-LICENSE.txt']) same('shared/map/' + f, t + '/vendor/' + f);
  });
}
console.log(failed ? `\n${failed} не пройдено` : '\nУсі перевірки пройдено');
process.exit(failed ? 1 : 0);
