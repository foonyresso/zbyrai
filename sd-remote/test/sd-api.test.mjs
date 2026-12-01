// Тести API «Віддаленого SD» на справжньому SQL (node:sqlite замість D1): скасування задач і правило «одна важка задача на ПК».
// Запуск: node sd-remote/test/sd-api.test.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const { onRequest } = await import(pathToFileURL(path.join(here, '../../functions/api/sd/[action].js')).href);
const schema = fs.readFileSync(path.join(here, '../../functions/schema.sql'), 'utf8');

// Мінімальна подоба D1: prepare().bind().first()/run()/all(), batch()
function fakeD1() {
  const sql = new DatabaseSync(':memory:'); sql.exec(schema);
  const stmt = (q, args = []) => ({
    bind: (...a) => stmt(q, a),
    first: async () => sql.prepare(q).get(...args) || null,
    run: async () => ({ meta: { changes: sql.prepare(q).run(...args).changes } }),
    all: async () => ({ results: sql.prepare(q).all(...args) }),
  });
  return { prepare: (q) => stmt(q), batch: async (list) => { for (const s of list) await s.run(); }, sql };
}

const db = fakeD1();
const env = { DB: db, WORKER_TOKEN: 'worker-secret', ADMIN_PASSWORD: 'admin' };
const T = { anya: 'a'.repeat(32), vasya: 'b'.repeat(32) };
for (const [login, token] of Object.entries(T)) db.sql.prepare('INSERT INTO sessions (token,login,legacy,created) VALUES (?,?,1,?)').run(token, login, Date.now());

async function api(action, { method = 'POST', user, worker, body, query = '' } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (user) headers['x-token'] = T[user] || user;
  if (worker) headers.authorization = 'Bearer ' + env.WORKER_TOKEN;
  const request = new Request('https://x.test/api/sd/' + action + query, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const r = await onRequest({ request, env, params: { action } });
  return Object.assign(await r.json(), { http: r.status });
}
const submit = (user, prompt = 'cat') => api('submit', { user, body: { prompt, width: 512, height: 512 } }).then((r) => r.id);
const status = (id) => api('status', { method: 'GET', query: '?id=' + id });
const take = (body = {}) => api('next', { worker: true, body });   // воркер бере наступну задачу
const row = (id) => db.sql.prepare('SELECT status, image, user FROM jobs WHERE id=?').get(id);
const prog = (id) => db.sql.prepare('SELECT v FROM meta WHERE k=?').get('p:' + id);
const reset = () => { db.sql.exec('DELETE FROM jobs; DELETE FROM meta'); };

let failed = 0;
const test = async (n, f) => { reset(); try { await f(); console.log('  ok  ', n); } catch (e) { failed++; console.log('  FAIL', n, '\n      ', e.stack.split('\n').slice(0, 3).join('\n       ')); } };
const IMG = 'A'.repeat(200);

await test('скасування в черзі: задача зникає з черги, воркер її не бере', async () => {
  const id = await submit('anya');
  assert.equal((await status(id)).status, 'queued');
  const r = await api('cancel', { user: 'anya', body: { id } });
  assert.equal(r.http, 200); assert.equal(r.status, 'cancelled'); assert.equal(r.was, 'queued');
  assert.equal((await status(id)).status, 'cancelled');
  assert.equal((await take()).job, null);                                  // воркер не отримує скасовану
  assert.equal((await api('ping', { method: 'GET' })).queue, 0);           // у лічильнику черги її нема
});

await test('скасування в черзі не зачіпає запити інших людей: наступним іде чужий', async () => {
  const a = await submit('anya', 'anya prompt'), b = await submit('vasya', 'vasya prompt');
  await api('cancel', { user: 'anya', body: { id: a } });
  const nx = await take();
  assert.equal(nx.job.id, b); assert.equal(nx.job.params.prompt, 'vasya prompt');
  assert.equal(row(b).status, 'running');
});

await test('скасування під час виконання: воркер бачить cancel у progress, результат не воскрешає задачу', async () => {
  const id = await submit('anya');
  assert.equal((await take()).job.id, id);                                 // воркер узяв: running
  let p = await api('progress', { worker: true, body: { id, p: 0.3 } });
  assert.equal(p.cancel, false); assert.equal(prog(id).v, 300);
  const r = await api('cancel', { user: 'anya', body: { id } });
  assert.equal(r.status, 'cancelled'); assert.equal(r.was, 'running');
  assert.equal(prog(id), undefined);                                       // запис прогресу прибрано
  p = await api('progress', { worker: true, body: { id } });               // перевірка без прогресу
  assert.equal(p.cancel, true);
  await api('progress', { worker: true, body: { id, p: 0.5 } });           // запізнілий прогрес нічого не пише
  assert.equal(prog(id), undefined);
  const res = await api('result', { worker: true, body: { id, image: IMG, mime: 'image/webp', info: { seed: 1 } } });   // воркер усе одно віддав картинку
  assert.equal(res.ok, true);
  assert.equal(row(id).status, 'cancelled'); assert.equal(row(id).image, null);
  await api('result', { worker: true, body: { id, error: 'збій' } });
  assert.equal((await status(id)).status, 'cancelled');
  assert.equal((await take()).job, null);                                  // і до черги не повертається
});

await test('progress без поля p лише питає про скасування і нічого не пише', async () => {
  const id = await submit('anya'); await take();
  const p = await api('progress', { worker: true, body: { id } });
  assert.equal(p.ok, true); assert.equal(p.cancel, false); assert.equal(prog(id), undefined);
});

await test('чужу задачу скасувати не можна: у черзі й під час виконання', async () => {
  const q = await submit('anya', 'queued one'), run = await submit('anya', 'running one');
  // задачу q воркер ще не взяв; run беремо вручну, щоб вона була running
  db.sql.prepare("UPDATE jobs SET status='running' WHERE id=?").run(run);
  for (const id of [q, run]) {
    const r = await api('cancel', { user: 'vasya', body: { id } });
    assert.equal(r.http, 404); assert.match(r.error, /не знайдено/);
  }
  assert.equal(row(q).status, 'queued'); assert.equal(row(run).status, 'running');
  assert.equal((await api('progress', { worker: true, body: { id: run } })).cancel, false);
  assert.equal((await take()).job, null);                                  // поки run виконується, друга задача чекає
  db.sql.prepare("UPDATE jobs SET status='done' WHERE id=?").run(run);
  assert.equal((await take()).job.id, q);                                  // чергу це не зламало
  // неіснуюча задача відповідає так само, як чужа (id не підказується)
  const none = await api('cancel', { user: 'vasya', body: { id: '00000000-0000-0000-0000-000000000000' } });
  assert.equal(none.http, 404); assert.equal(none.error, 'Задачі не знайдено (можливо, застаріла)');
});

await test('скасування без входу й із поганим id відхиляється', async () => {
  const id = await submit('anya');
  assert.equal((await api('cancel', { body: { id } })).http, 401);
  assert.equal((await api('cancel', { user: 'f'.repeat(32), body: { id } })).http, 401);
  assert.equal((await api('cancel', { user: 'anya', body: { id: "x'; DROP TABLE jobs;--" } })).http, 400);
  assert.equal((await api('cancel', { user: 'anya', body: {} })).http, 400);
  assert.equal(row(id).status, 'queued');
});

await test('готову задачу скасувати не можна: лишається готовою з картинкою', async () => {
  const id = await submit('anya'); await take();
  await api('result', { worker: true, body: { id, image: IMG, mime: 'image/webp', info: { seed: 7 } } });
  const r = await api('cancel', { user: 'anya', body: { id } });
  assert.equal(r.ok, true); assert.equal(r.status, 'done');
  assert.equal(row(id).status, 'done'); assert.notEqual(row(id).image, null);
});

await test('повторне скасування безпечне, а місце в ліміті черги звільняється', async () => {
  const ids = [await submit('anya'), await submit('anya'), await submit('anya')];
  assert.equal((await api('submit', { user: 'anya', body: { prompt: 'more' } })).http, 429);   // ліміт 3 на людину
  await api('cancel', { user: 'anya', body: { id: ids[0] } });
  const again = await api('cancel', { user: 'anya', body: { id: ids[0] } });
  assert.equal(again.status, 'cancelled'); assert.equal(again.was, undefined);
  assert.ok((await api('submit', { user: 'anya', body: { prompt: 'more' } })).id);
  assert.equal(row(ids[1]).status, 'queued'); assert.equal(row(ids[2]).status, 'queued');
});

await test('скасування однієї задачі не торкається чужої, що виконується', async () => {
  const mine = await submit('anya', 'mine'), his = await submit('vasya', 'his');
  db.sql.prepare("UPDATE jobs SET status='running' WHERE id=?").run(his);
  await api('cancel', { user: 'anya', body: { id: mine } });
  assert.equal(row(his).status, 'running');
  assert.equal((await api('progress', { worker: true, body: { id: his, p: 0.4 } })).cancel, false);
  assert.equal(prog(his).v, 400);
});


// ---- Одна важка задача на ПК: генерація й розбір тегером не йдуть паралельно
const submitTag = (user, extra = {}) => api('submit', { user, body: Object.assign({ kind: 'tag', model: 'swinv2', threshold: 0.35, srcId: SRC }, extra) }).then((r) => r.id);
let SRC = '';
const prepSrc = () => { SRC = crypto.randomUUID(); db.sql.prepare("INSERT INTO jobs (id,user,status,params,image,mime,created,updated) VALUES (?,?,'done','{}','AAAA','image/webp',?,?)").run(SRC, 'anya', Date.now(), Date.now()); };
const finish = (id) => api('result', { worker: true, body: { id, data: { kind: 'tag', tags: [] } } });
const done = (id) => api('result', { worker: true, body: { id, image: IMG, mime: 'image/webp', info: { seed: 1 } } });

await test('поки йде генерація, розбір не стартує: чекає в черзі з поясненням, потім стартує', async () => {
  prepSrc();
  const gen = await submit('anya'), tag = await submitTag('anya');
  assert.equal((await take()).job.id, gen);
  assert.equal((await take()).job, null);                                  // воркер питає, а ПК зайнятий
  assert.equal(row(tag).status, 'queued');
  const st = await status(tag);
  assert.equal(st.status, 'queued'); assert.equal(st.position, 1); assert.equal(st.blocker, 'gen');
  await done(gen);
  assert.equal((await take()).job.id, tag);                                // генерація скінчилась: розбір іде
  assert.equal((await status(tag)).blocker, '');
});

await test('поки йде розбір, генерація не стартує і навпаки; у відповіді видно, хто блокує', async () => {
  prepSrc();
  const tag = await submitTag('anya'), gen = await submit('vasya');
  assert.equal((await take()).job.id, tag);
  assert.equal((await take()).job, null);
  const st = await status(gen);
  assert.equal(st.status, 'queued'); assert.equal(st.blocker, 'tag');
  await finish(tag);
  assert.equal((await take()).job.id, gen);
  assert.equal((await take()).job, null);                                  // і розбір теж чекав би за генерацією
});

await test('керування моделлю тегера (tagctl) теж важке: чекає за генерацією', async () => {
  const gen = await submit('anya'), ctl = await api('submit', { user: 'anya', body: { kind: 'tagctl', action: 'load', model: 'swinv2' } }).then((r) => r.id);
  await take();
  assert.equal((await take()).job, null); assert.equal((await status(ctl)).blocker, 'gen');
  await done(gen);
  assert.equal((await take()).job.id, ctl);
});

await test('помилка, скасування чи готовність звільняють ПК одразу', async () => {
  for (const end of [(id) => api('result', { worker: true, body: { id, error: 'збій' } }), done, (id) => api('cancel', { user: 'anya', body: { id } })]) {
    reset();
    const a = await submit('anya'), b = await submit('vasya');
    assert.equal((await take()).job.id, a); assert.equal((await take()).job, null);
    await end(a);
    assert.equal((await take()).job.id, b);
  }
});

await test('прострочена задача (ПК не відповів 10 хв) не блокує чергу', async () => {
  const a = await submit('anya'), b = await submit('vasya');
  await take();
  db.sql.prepare('UPDATE jobs SET updated=? WHERE id=?').run(Date.now() - 11 * 60 * 1000, a);
  const nx = await take();
  assert.equal(nx.job.id, b); assert.equal(row(a).status, 'error');
});

await test('двоє воркерів питають одночасно: задачу отримує лише один, друга чекає', async () => {
  await submit('anya'); await submit('vasya');
  const got = await Promise.all([take({ wid: 'a'.repeat(16) }), take({ wid: 'b'.repeat(16) }), take({ wid: 'c'.repeat(16) })]);
  assert.equal(got.filter((g) => g.job).length, 1);
  assert.equal(db.sql.prepare("SELECT COUNT(*) n FROM jobs WHERE status='running'").get().n, 1);
});

await test('Forge зайнятий чужою роботою: розбір чекає, генерація йде далі', async () => {
  prepSrc();
  const tag = await submitTag('anya'), gen = await submit('vasya');
  const nx = await take({ forgeBusy: true });
  assert.equal(nx.job.id, gen);                                            // тег пропущено, генерацію Forge поставить у свою чергу
  assert.equal(row(tag).status, 'queued');
  await done(gen);
  assert.equal((await take({ forgeBusy: true })).job, null);               // лишився лише розбір: чекає
  assert.equal((await status(tag)).status, 'queued');
  assert.equal((await take({ forgeBusy: false })).job.id, tag);            // Forge звільнився: розбір іде
});

await test('воркер перезапустився: його покинута задача стає помилкою, черга не стоїть 10 хв', async () => {
  const wid = 'd'.repeat(16);
  const a = await submit('anya'), b = await submit('vasya');
  assert.equal((await take({ wid })).job.id, a);                           // воркер узяв a і «впав»
  assert.equal((await take({ wid: 'e'.repeat(16) })).job, null);           // інший воркер чужу задачу не чіпає
  assert.equal(row(a).status, 'running');
  assert.equal((await take()).job, null);                                  // воркер без wid (старий) теж
  const nx = await take({ wid });                                          // той самий воркер знову питає: сам він вільний
  assert.equal(nx.job.id, b);
  assert.equal(row(a).status, 'error');
  assert.match((await status(a)).error, /перезапущено/);
});

await test('воркер, що завершив задачу, нічого не скидає: готова лишається готовою', async () => {
  const wid = 'f'.repeat(16);
  const a = await submit('anya'), b = await submit('vasya');
  await take({ wid }); await done(a);
  assert.equal((await take({ wid })).job.id, b);
  assert.equal(row(a).status, 'done'); assert.notEqual(row(a).image, null);
});

await test('hold: воркер зайнятий у фоні лише подає «живий» сигнал, задачу не отримує і нічого не скидає', async () => {
  const wid = 'a'.repeat(16);
  const a = await submit('anya'), b = await submit('vasya');
  assert.equal((await take({ wid })).job.id, a);                           // a у роботі
  const h = await take({ wid, hold: true });                               // той самий воркер каже «зайнятий»: його задачу не скидаємо
  assert.equal(h.job, null); assert.equal(h.hold, true);
  assert.equal(row(a).status, 'running'); assert.equal(row(b).status, 'queued');
  await done(a);
  assert.equal((await take({ wid, hold: true })).job, null);               // навіть вільного воркера hold не годує задачами
  assert.equal(row(b).status, 'queued');
  assert.equal((await take({ wid })).job.id, b);                           // звичайне питання працює як раніше
  db.sql.prepare("UPDATE meta SET v=? WHERE k='alive'").run(Date.now() - 50000);
  await take({ wid, hold: true });                                         // hold оновлює «живий» сигнал, і сайт не вважає ПК вимкненим
  assert.ok(Date.now() - db.sql.prepare("SELECT v FROM meta WHERE k='alive'").get().v < 5000);
});

await test('wid і forgeBusy з поганими значеннями ігноруються, але чергу не ламають', async () => {
  await submit('anya');
  const nx = await take({ wid: "x'; DROP TABLE jobs;--", forgeBusy: 'yes' });
  assert.ok(nx.job); assert.equal(db.sql.prepare("SELECT COUNT(*) n FROM jobs").get().n, 1);
});


// ---- Запобіжники від вічного блокування черги
const ago = (id, ms) => db.sql.prepare('UPDATE jobs SET updated=? WHERE id=?').run(Date.now() - ms, id);

await test('задача, взята до цієї логіки (нема запису про воркера), не тримає чергу довше хвилини', async () => {
  const a = await submit('anya'), b = await submit('vasya');
  db.sql.prepare("UPDATE jobs SET status='running', updated=? WHERE id=?").run(Date.now() - 5000, a);   // воркер старої версії взяв і зник
  assert.equal((await take({ wid: 'a'.repeat(16) })).job, null);           // щойно взяту не чіпаємо
  ago(a, 90 * 1000);
  const nx = await take({ wid: 'a'.repeat(16) });                          // хвилина минула: покинута
  assert.equal(nx.job.id, b); assert.equal(row(a).status, 'error');
  assert.match((await status(a)).error, /перезапущено/);
});

await test('старий воркер без wid: його покинута задача скидається, коли він знову просить задачу (після хвилини)', async () => {
  const a = await submit('anya'), b = await submit('vasya');
  assert.equal((await take()).job.id, a);                                  // воркер без wid взяв a і був перезапущений
  assert.equal((await take()).job, null);                                  // хвилини ще не минуло
  ago(a, 90 * 1000);
  assert.equal((await take()).job.id, b); assert.equal(row(a).status, 'error');
});

await test('задачу іншого воркера (відомий власник) не скидаємо, поки не спливе таймаут 10 хв', async () => {
  const A = 'a'.repeat(16), B = 'b'.repeat(16);
  const a = await submit('anya'), b = await submit('vasya');
  assert.equal((await take({ wid: A })).job.id, a);
  ago(a, 5 * 60 * 1000);                                                   // іде довго, але воркер A живий (генерація може тривати)
  assert.equal((await take({ wid: B })).job, null); assert.equal(row(a).status, 'running');
  ago(a, 11 * 60 * 1000);
  assert.equal((await take({ wid: B })).job.id, b); assert.equal(row(a).status, 'error');
});

await test('wait: сайт каже воркеру, скільки задач чекає і чи є виконувана', async () => {
  assert.deepEqual((await take()).wait, { queued: 0, running: 0 });        // порожня черга
  const a = await submit('anya'), b = await submit('vasya');
  const first = await take({ wid: 'c'.repeat(16) });
  assert.equal(first.job.id, a); assert.equal(first.wait, undefined);      // задачу віддано: пояснення не потрібне
  const second = await take({ wid: 'd'.repeat(16) });
  assert.equal(second.job, null); assert.deepEqual(second.wait, { queued: 1, running: 1 });
  await done(a);
  assert.equal((await take({ wid: 'd'.repeat(16) })).job.id, b);
});

await test('wait при forgeBusy: у черзі лише розбір, нічого не виконується: queued 1, running 0', async () => {
  prepSrc(); await submitTag('anya');
  const nx = await take({ forgeBusy: true });
  assert.equal(nx.job, null); assert.deepEqual(nx.wait, { queued: 1, running: 0 });
});

console.log(failed ? `\n${failed} не пройдено` : '\nУсі перевірки пройдено');
process.exit(failed ? 1 : 0);
