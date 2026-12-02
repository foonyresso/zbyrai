// Копіює shared/theme.css у theme.css і shared/tool-chrome.js у tool-chrome.js кожного інструмента (і shared/ui/zb-ui.* там, де підключено кіт).
// Також копіює shared/map у world-map/ і radio-map/.
// Інструмент = підпапка кореня з index.html, окрім shared, assets, tools.
// Запуск: node tools/sync-theme.mjs   (з будь-якої папки)
import { readdirSync, existsSync, copyFileSync, readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'shared', 'theme.css');
const skip = new Set(['shared', 'assets', 'tools', 'node_modules', 'map-measure']);

const src = readFileSync(source);
const chromeSrc = join(root, 'shared', 'tool-chrome.js');
let n = 0;
for (const e of readdirSync(root, { withFileTypes: true })) {
  if (!e.isDirectory() || e.name.startsWith('.') || skip.has(e.name)) continue;
  if (!existsSync(join(root, e.name, 'index.html'))) continue;
  const dest = join(root, e.name, 'theme.css');
  const same = existsSync(dest) && readFileSync(dest).equals(src);
  copyFileSync(source, dest);
  // UI-кіт (shared/ui): лише в інструменти, що підключають zb-ui.css; їм tool-chrome.js не потрібен (кіт має zbKey, довідку «i»)
  const kit = readFileSync(join(root, e.name, 'index.html'), 'utf8').includes('zb-ui.css');
  if (e.name !== 'taste' && !kit) copyFileSync(chromeSrc, join(root, e.name, 'tool-chrome.js'));
  if (kit) for (const f of ['zb-ui.css', 'zb-ui.js']) copyFileSync(join(root, 'shared', 'ui', f), join(root, e.name, f));
  console.log(`${same ? '=' : '✓'} ${e.name}/theme.css${same ? ' (без змін)' : ' оновлено'}`);
  n++;
}
// Спільний код карт (shared/map): Leaflet + джерела карт у інструменти з картою (vendor/ усередині)
for (const t of ['world-map', 'radio-map']) {
  if (!existsSync(join(root, t, 'index.html'))) continue;
  mkdirSync(join(root, t, 'vendor'), { recursive: true });
  copyFileSync(join(root, 'shared', 'map', 'export-core.js'), join(root, t, 'export-core.js'));
  for (const f of ['leaflet.js', 'leaflet.css', 'LEAFLET-LICENSE.txt']) copyFileSync(join(root, 'shared', 'map', f), join(root, t, 'vendor', f));
  console.log(`✓ ${t}: export-core.js, vendor/ (з shared/map)`);
}
console.log(`Готово: ${n} інструмент(и).`);
