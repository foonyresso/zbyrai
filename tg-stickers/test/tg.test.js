// Тести логіки Telegram-стікерів. Запуск: node tg-stickers/test/tg.test.js
const assert = require('node:assert');
const C = require('../tg-core.js'), T = require('../tg-track.js');
let failed = 0;
const test = (n, f) => { try { f(); console.log('  ok  ', n); } catch (e) { failed++; console.log('  FAIL', n, '\n      ', e.message); } };

test('розмір: довша сторона 512, парні', () => {
  assert.deepStrictEqual(C.outSize(1, 1), { w: 512, h: 512 });
  assert.deepStrictEqual(C.outSize(16, 9), { w: 512, h: 288 });
  assert.deepStrictEqual(C.outSize(9, 16), { w: 288, h: 512 });
  const s = C.outSize(7, 3); assert.ok(s.w === 512 && s.h % 2 === 0);
});
test('кадрування: пропорції й межі', () => {
  const r = C.cropRect(1920, 1080, 1, 1, 0.5, 0.5);
  assert.strictEqual(r.w, 1080); assert.strictEqual(r.h, 1080); assert.strictEqual(r.x, 420);
  const z = C.cropRect(1920, 1080, 1, 2, 0, 0); assert.strictEqual(z.x, 0); assert.strictEqual(z.w, 540);
  const e = C.cropRect(1920, 1080, 1, 1, 5, 5); assert.ok(e.x + e.w <= 1920 && e.y + e.h <= 1080);
});
test('fitClip: не більше 3 с і вкладається у відео', () => {
  const r = C.fitClip({ start: 5, dur: 10, speed: 1, mode: 'normal', xfade: 0, fps: 60 }, 8);
  assert.ok(r.dur <= 3 && r.fps === 30 && r.start + r.dur <= 8);
  const s = C.fitClip({ start: 0, dur: 3, speed: 1, mode: 'normal', xfade: 0.5, fps: 30 }, 2);
  assert.ok(s.dur <= 2 && C.spanSec(s) <= 2.001);
});
test('план: звичайний, кількість кадрів і час', () => {
  const p = C.framePlan({ start: 1, dur: 1, speed: 2, mode: 'normal', xfade: 0, fps: 10 });
  assert.strictEqual(p.length, 10); assert.strictEqual(p[0].t, 1); assert.ok(Math.abs(p[9].t - 2.8) < 1e-9);
});
test('план: пінг-понг іде вперед і назад і зациклюється', () => {
  const p = C.framePlan({ start: 0, dur: 3, speed: 1, mode: 'pingpong', xfade: 0, fps: 10 });
  const mx = Math.max(...p.map(x => x.t)); assert.ok(Math.abs(mx - 1.5) < 1e-9);
  assert.strictEqual(p[0].t, 0); assert.ok(p[p.length - 1].t <= 0.11);
});
test('план: назад', () => {
  const p = C.framePlan({ start: 0, dur: 1, speed: 1, mode: 'reverse', xfade: 0, fps: 10 });
  assert.ok(p[0].t > p[9].t && p[9].t === 0);
});
test('план: кросфейд змішує початок з хвостом, вага спадає до нуля', () => {
  const p = C.framePlan({ start: 1, dur: 2, speed: 1, mode: 'normal', xfade: 0.5, fps: 10 });
  assert.ok(p[0].w2 === 1 && Math.abs(p[0].t2 - 3) < 1e-9); // перший кадр = продовження останнього
  assert.ok(p[4].w2 > 0 && p[5].w2 === 0);
});
test('шов: однакові кадри добре, різні погано', () => {
  const a = new Uint8Array(100).fill(10), b = new Uint8Array(100).fill(200);
  const ok = [a, a, a, a, a], bad = [a, a, a, a, b];
  assert.ok(C.seamRatio(ok) < 1.6); assert.ok(C.seamRatio(bad) > 3);
  assert.strictEqual(C.seamLabel(0.5)[1], 'ok'); assert.strictEqual(C.seamLabel(10)[1], 'bad');
});
test('пошук петлі знаходить період', () => {
  const g = []; for (let i = 0; i < 40; i++) g.push(new Uint8Array(16).fill(Math.round(128 + 100 * Math.sin(2 * Math.PI * i / 10))));
  const best = C.bestLoopStarts(g, 10, 2); assert.ok(best[0].score < 1);
});
test('підбір бітрейту збільшує/зменшує', () => {
  assert.ok(C.nextKbps(500, 400000, 262144) < 500); assert.ok(C.nextKbps(500, 100000, 262144) > 500);
  assert.ok(C.startKbps(262144, 3) > 600);
});
test('імена файлів', () => {
  assert.strictEqual(C.fileName('Мій пак/1', 2, 'webm'), 'Мій_пак1_03.webm'); assert.strictEqual(C.fileName('', 0, 'png'), 'pack_01.png');
});
test('траса й згладжування', () => {
  const pts = [{ t: 0, x: 0, y: 0 }, { t: 1, x: 1, y: 2 }];
  assert.deepStrictEqual(C.trackAt(pts, 0.5), { x: 0.5, y: 1 });
  assert.deepStrictEqual(C.trackAt(pts, 5), { x: 1, y: 2 });
  assert.strictEqual(C.smoothPts([{ t: 0, x: 0, y: 0 }, { t: 1, x: 10, y: 0 }, { t: 2, x: 20, y: 0 }], 1)[1].x, 10);
});
test('трекер іде за яскравою плямою', () => {
  const w = 64, h = 48, frames = [];
  for (let k = 0; k < 12; k++) {
    const d = new Uint8Array(w * h).fill(20), px = 12 + k * 3, py = 20 + (k % 3);
    for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) d[(py + y) * w + px + x] = 40 + (x + 4) * 15 + (y + 4) * 8;
    frames.push({ d, w, h });
  }
  const p = T.track(frames, 12, 20, 6, 8);
  assert.ok(Math.abs(p[11].x - 45) <= 2 && Math.abs(p[11].y - 21) <= 2, JSON.stringify(p[11]));
});
console.log(failed ? `\n${failed} не пройдено` : '\nУсі тести пройдено'); process.exit(failed ? 1 : 0);
