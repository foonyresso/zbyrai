// Тести API «Віддаленого SD» на справжньому SQL (node:sqlite замість D1): скасування задач.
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
const take = () => api('next', { worker: true, body: {} });   // воркер бере наступну задачу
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

console.log(failed ? `\n${failed} не пройдено` : '\nУсі перевірки пройдено');
process.exit(failed ? 1 : 0);
