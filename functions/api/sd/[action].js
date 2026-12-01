// API «Віддаленого SD» на Cloudflare Pages Functions + D1.
// Друг: register/login/me/submit/cancel/status/image/ping. Адмін (x-admin): admin-list/admin-set. Воркер на ПК (Bearer WORKER_TOKEN): next/result.
// Налаштування Cloudflare описані в sd-remote/README.md.
import { LIMITS, userOf, cleanParams, b64ToBytes, validLogin, validPass, hashPassword, randomToken } from './sd-core.js';

const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const now = () => Date.now();

export async function onRequest({ request, env, params }) {
  const db = env.DB;
  if (!db) return J({ error: 'Не підключена база D1 (binding DB)' }, 500);
  const url = new URL(request.url), action = params.action, method = request.method;
  try {
    if (action === 'ping' && method === 'GET') return ping(request, db);
    if (action === 'stats' && method === 'POST') return workerOnly(request, env) || workerStats(request, db);
    if (action === 'register' && method === 'POST') return register(request, env, db);
    if (action === 'login' && method === 'POST') return login(request, env, db);
    if (action === 'me' && method === 'GET') return me(request, db);
    if (action === 'submit' && method === 'POST') return submit(request, db);
    if (action === 'cancel' && method === 'POST') return cancel(request, db);
    if (action === 'upload' && method === 'POST') return upload(request, db);
    if (action === 'civ' && method === 'GET') return civ(request, env, db, url);
    if (action === 'loras' && method === 'GET') return loras(request, db);
    if (action === 'loras-refresh' && method === 'POST') return lorasRefresh(request, db);
    if (action === 'loras-sync' && method === 'POST') return workerOnly(request, env) || lorasSync(request, db);
    if (action === 'admin-list' && method === 'GET') return adminOnly(request, env) || adminList(db);
    if (action === 'admin-set' && method === 'POST') return adminOnly(request, env) || adminSet(request, db);
    if (action === 'status' && method === 'GET') return status(url, db);
    if (action === 'image' && method === 'GET') return image(url, db);
    if (action === 'next' && method === 'POST') return workerOnly(request, env) || next(request, db);
    if (action === 'progress' && method === 'POST') return workerOnly(request, env) || progress(request, db);
    if (action === 'result' && method === 'POST') return workerOnly(request, env) || result(request, db);
    return J({ error: 'Невідома дія' }, 404);
  } catch (e) {
    return J({ error: 'Помилка сервера: ' + (e && e.message || e) }, 500);
  }
}

function workerOnly(request, env) {
  const t = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!env.WORKER_TOKEN || t !== env.WORKER_TOKEN) return J({ error: 'Невірний токен воркера' }, 401);
  return null;
}

async function ping(request, db) {
  const a = await db.prepare("SELECT v FROM meta WHERE k='alive'").first();
  const q = await db.prepare("SELECT COUNT(*) n FROM jobs WHERE status IN ('queued','running')").first();
  const out = { online: !!a && now() - a.v < LIMITS.onlineMs, queue: q ? q.n : 0 };
  if (request.headers.get('x-token') && (await authed(request, db))) {   // розширена статистика для залогінених: черга, виконується, готових за добу, стан ПК
    const c = await db.prepare("SELECT SUM(status='queued') queued, SUM(status='running') running FROM jobs WHERE status IN ('queued','running')").first();
    const d = await db.prepare("SELECT COUNT(*) n FROM jobs WHERE status='done' AND updated > ? AND params NOT LIKE '%\"kind\":\"upload\"%' AND params NOT LIKE '%\"kind\":\"tagctl\"%'").bind(now() - 864e5).first();
    const st = await db.prepare("SELECT v FROM meta WHERE k='stats'").first();
    let stats = null; try { stats = st && st.v ? JSON.parse(st.v) : null; } catch { stats = null; }
    out.queued = (c && c.queued) || 0; out.running = (c && c.running) || 0; out.done24 = d ? d.n : 0; out.stats = stats;
  }
  return J(out);
}

// Воркер раз на ~10 с передає стан ПК (відеокарта, пам'ять, Forge, тегер): зберігається одним рядком у meta разом із часом
async function workerStats(request, db) {
  const b = await body(request);
  if (!b || typeof b !== 'object') return J({ error: 'Некоректний запит' }, 400);
  const json = JSON.stringify(Object.assign({}, b, { ts: now() }));
  if (json.length > 8000) return J({ error: 'Завелико' }, 400);
  await db.prepare("INSERT INTO meta (k,v) VALUES ('stats',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(json).run();
  return J({ ok: true });
}

const body = async (request) => { try { return await request.json(); } catch { return null; } };

function adminOnly(request, env) {
  const p = request.headers.get('x-admin') || '';
  if (!env.ADMIN_PASSWORD || p !== env.ADMIN_PASSWORD) return J({ error: 'Невірний пароль адміна' }, 401);
  return null;
}

// Сесія: заголовок x-token → логін активного акаунта (або null)
async function authed(request, db) {
  const t = request.headers.get('x-token') || '';
  if (!/^[0-9a-f]{32}$/.test(t)) return null;
  const r = await db.prepare('SELECT s.login, s.legacy, s.created, u.status FROM sessions s LEFT JOIN users u ON u.login = s.login WHERE s.token=?').bind(t).first();
  if (!r || now() - r.created > LIMITS.sessionDays * 864e5) return null;
  return r.legacy || r.status === 'active' ? r.login : null;
}

async function me(request, db) {
  const u = await authed(request, db);
  return u ? J({ user: u }) : J({ error: 'Потрібно увійти' }, 401);
}

async function register(request, env, db) {
  const b = await body(request);
  if (!b) return J({ error: 'Некоректний запит' }, 400);
  if (b.hp) return J({ ok: true }); // пастка для ботів: приховане поле заповнене
  const login = String(b.login || '').trim().toLowerCase();
  if (!validLogin(login)) return J({ error: 'Логін: 3–20 символів, латиниця, цифри або _' }, 400);
  if (!validPass(b.password)) return J({ error: 'Пароль: від 8 символів' }, 400);
  const legacy = String(env.ACCESS_CODES || '').split(',').some((x) => x.split(':')[0].trim().toLowerCase() === login);
  const taken = await db.prepare('SELECT 1 x FROM users WHERE login=?').bind(login).first();
  if (legacy || taken) return J({ error: 'Цей логін зайнятий' }, 409);
  const n = await db.prepare("SELECT COUNT(*) n FROM users WHERE status='pending'").first();
  if (n && n.n >= LIMITS.maxPending) return J({ error: 'Зараз заявки не приймаються, спробуй пізніше' }, 429);
  const h = await hashPassword(b.password);
  await db.prepare("INSERT INTO users (login,salt,hash,status,created) VALUES (?,?,?, 'pending', ?)").bind(login, h.salt, h.hash, now()).run();
  return J({ ok: true });
}

async function login(request, env, db) {
  const b = await body(request);
  if (!b) return J({ error: 'Некоректний запит' }, 400);
  const name = String(b.login || '').trim().toLowerCase(), t = now();
  let legacy = 0;
  if (userOf(env.ACCESS_CODES, b.login, b.password)) legacy = 1;
  else {
    const u = await db.prepare('SELECT * FROM users WHERE login=?').bind(name).first();
    if (!u) return J({ error: 'Невірний логін або пароль' }, 401);
    if (u.locked > t) return J({ error: 'Забагато спроб. Зачекай 15 хвилин' }, 429);
    const h = await hashPassword(String(b.password || ''), u.salt);
    if (h.hash !== u.hash) {
      const f = u.fails + 1;
      await db.prepare('UPDATE users SET fails=?, locked=? WHERE login=?').bind(f >= LIMITS.maxFails ? 0 : f, f >= LIMITS.maxFails ? t + LIMITS.lockMs : 0, name).run();
      return J({ error: 'Невірний логін або пароль' }, 401);
    }
    if (u.status === 'pending') return J({ error: 'Заявку ще не підтверджено. Зачекай, поки власник відкриє доступ' }, 403);
    if (u.status !== 'active') return J({ error: 'Доступ закрито' }, 403);
    await db.prepare('UPDATE users SET fails=0 WHERE login=?').bind(name).run();
  }
  const token = randomToken(), who = legacy ? String(b.login).trim() : name;
  await db.prepare('DELETE FROM sessions WHERE created < ?').bind(t - LIMITS.sessionDays * 864e5).run();
  await db.prepare('INSERT INTO sessions (token,login,legacy,created) VALUES (?,?,?,?)').bind(token, who, legacy, t).run();
  return J({ token, user: who });
}

async function adminList(db) {
  const r = await db.prepare('SELECT login,status,created FROM users ORDER BY created DESC LIMIT 200').all();
  return J({ users: r.results || [] });
}

async function adminSet(request, db) {
  const b = await body(request);
  const login = String(b && b.login || '').toLowerCase(), act = b && b.action;
  if (!login || !['approve', 'block', 'delete'].includes(act)) return J({ error: 'Некоректний запит' }, 400);
  if (act === 'delete') await db.prepare('DELETE FROM users WHERE login=?').bind(login).run();
  else await db.prepare('UPDATE users SET status=? WHERE login=?').bind(act === 'approve' ? 'active' : 'blocked', login).run();
  if (act !== 'approve') await db.prepare('DELETE FROM sessions WHERE login=?').bind(login).run();
  return J({ ok: true });
}

async function submit(request, db) {
  const user = await authed(request, db);
  if (!user) return J({ error: 'Потрібно увійти' }, 401);
  const b = await body(request);
  if (!b) return J({ error: 'Некоректний запит' }, 400);
  const p = cleanParams(b);
  if (p.kind !== 'tag' && p.kind !== 'tagctl' && !p.prompt) return J({ error: 'Напиши промпт' }, 400);
  if (p.kind === 'inpaint') {   // вихідна картинка має бути твоєю й ще лежати на сервері
    if (!p.mask || !p.srcId) return J({ error: 'Зафарбуй ділянку для перемалювання' }, 400);
    const src = await db.prepare('SELECT user, image IS NOT NULL AS has FROM jobs WHERE id=?').bind(p.srcId).first();
    if (!src || src.user !== user || !src.has) return J({ error: 'Вихідну картинку не знайдено: вона могла бути видалена з сервера (лишаються останні 40)' }, 400);
  }
  if (p.kind === 'tag') {
    if (!p.srcId) return J({ error: 'Спершу обери картинку' }, 400);
    const src = await db.prepare('SELECT user, image IS NOT NULL AS has FROM jobs WHERE id=?').bind(p.srcId).first();
    if (!src || src.user !== user || !src.has) return J({ error: 'Картинку не знайдено: вона могла бути видалена з сервера, завантаж її знову' }, 400);
  }
  if (p.kind === 'facefix') {
    if (!p.srcId) return J({ error: 'Спершу обери картинку' }, 400);
    const src = await db.prepare('SELECT user, image IS NOT NULL AS has FROM jobs WHERE id=?').bind(p.srcId).first();
    if (!src || src.user !== user || !src.has) return J({ error: 'Вихідну картинку не знайдено: вона могла бути видалена з сервера (лишаються останні 40)' }, 400);
  }
  const t = now();
  await db.prepare('DELETE FROM jobs WHERE created < ?').bind(t - LIMITS.keepDays * 864e5).run();
  const c = await db.prepare("SELECT COUNT(*) n FROM jobs WHERE user=? AND status IN ('queued','running')").bind(user).first();
  if (c && c.n >= LIMITS.maxQueuePerUser) return J({ error: `У черзі вже ${c.n} твоїх задач, дочекайся їх` }, 429);
  const id = crypto.randomUUID();
  await db.prepare("INSERT INTO jobs (id,user,status,params,created,updated) VALUES (?,?,'queued',?,?,?)").bind(id, user, JSON.stringify(p), t, t).run();
  return J({ id });
}

// Скасування СВОЄЇ задачі: у черзі (воркер її вже не візьме) або тієї, що виконується (воркер побачить це в progress і перерве Forge).
// Чужу задачу скасувати не можна: для неї відповідь така сама, як для неіснуючої.
async function cancel(request, db) {
  const user = await authed(request, db);
  if (!user) return J({ error: 'Потрібно увійти' }, 401);
  const b = await body(request), id = String((b && b.id) || '');
  if (!/^[0-9a-f-]{36}$/.test(id)) return J({ error: 'Некоректний запит' }, 400);
  const j = await db.prepare('SELECT user, status FROM jobs WHERE id=?').bind(id).first();
  if (!j || j.user !== user) return J({ error: 'Задачі не знайдено (можливо, застаріла)' }, 404);
  if (j.status !== 'queued' && j.status !== 'running') return J({ ok: true, status: j.status });   // вже готова, зі збоєм або скасована: нічого не міняємо
  const r = await db.prepare("UPDATE jobs SET status='cancelled', error='', updated=? WHERE id=? AND user=? AND status IN ('queued','running') RETURNING id").bind(now(), id, user).first();
  if (!r) { const cur = await db.prepare('SELECT status FROM jobs WHERE id=?').bind(id).first(); return J({ ok: true, status: cur ? cur.status : 'cancelled' }); }   // воркер встиг завершити її між двома запитами
  await db.prepare('DELETE FROM meta WHERE k=?').bind('p:' + id).run();
  return J({ ok: true, status: 'cancelled', was: j.status });
}

async function status(url, db) {
  const id = url.searchParams.get('id') || '';
  const r = await db.prepare('SELECT status,error,info,created FROM jobs WHERE id=?').bind(id).first();
  if (!r) return J({ error: 'Задачі не знайдено (можливо, застаріла)' }, 404);
  let position = 0, blocker = '';
  if (r.status === 'queued') {
    const q = await db.prepare("SELECT COUNT(*) n FROM jobs WHERE status='queued' AND created < ?").bind(r.created).first();
    position = (q ? q.n : 0) + 1;
    // чому задача чекає: ПК зараз виконує іншу (генерацію чи розбір), другої одночасно воркер не бере
    const run = await db.prepare("SELECT params FROM jobs WHERE status='running' AND updated >= ? LIMIT 1").bind(now() - LIMITS.jobTimeoutMs).first();
    if (run) blocker = String(run.params).includes('"kind":"tag') ? 'tag' : 'gen';
  }
  let prog = null;
  if (r.status === 'running') { const pr = await db.prepare('SELECT v FROM meta WHERE k=?').bind('p:' + id).first(); prog = pr ? pr.v / 1000 : 0; }
  return J({ status: r.status, position, blocker, progress: prog, error: r.error || '', info: r.info ? JSON.parse(r.info) : null });
}

async function image(url, db) {
  const r = await db.prepare("SELECT image,mime FROM jobs WHERE id=? AND status='done'").bind(url.searchParams.get('id') || '').first();
  if (!r || !r.image) return new Response('Немає картинки', { status: 404 });
  return new Response(b64ToBytes(r.image), { headers: { 'content-type': r.mime || 'image/webp', 'cache-control': 'public, max-age=86400, immutable' } });
}

// Одна важка задача на ПК: поки якась виконується (running, не прострочена), нової воркер не отримує, навіть якщо їх питають двоє воркерів.
// Так генерація й розбір тегером ніколи не йдуть паралельно на одній відеокарті: друга задача чекає в черзі (status: queued, blocker).
// Запит воркера: { wid } — стабільний id воркера (ПК + папка); він просить задачу, лише коли сам вільний.
// { forgeBusy: true } — Forge зайнятий чужою роботою (ручна генерація у вікні Forge): задачі тегера (kind tag/tagctl) пропускаються, вони чекають.
// Запобіжники від вічного блокування: покинута задача (воркер перезапустився, обрив зв'язку) скидається, щойно її воркер знову просить задачу;
// задача без відомого власника (записана до цієї логіки) скидається через ORPHAN_MS; прострочена (jobTimeoutMs) — помилка за таймаутом.
// { hold: true } — воркер лише подає «живий» сигнал (зайнятий у фоні), задачу не просить.
// Відповідь, коли задачі нема: wait { queued, running } — воркер пише у своєму вікні, чому задачі в черзі ще не почались.
const ORPHAN_MS = 60 * 1000;
async function next(request, db) {
  const b = (await body(request)) || {}, t = now();
  const wid = /^[0-9a-f]{8,32}$/.test(String(b.wid)) ? String(b.wid) : '';
  // «живий» сигнал воркера (запис не частіше ніж раз на 20 с, щоб не витрачати ліміт запису D1)
  await db.prepare("INSERT INTO meta (k,v) VALUES ('alive',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v WHERE meta.v < excluded.v - 20000").bind(t).run();
  if (b.hold === true) return J({ job: null, wait: null, hold: true, refresh: false });   // воркер зайнятий (тегер доробляє у фоні): лише «я живий», задачу не віддаємо
  await db.prepare("UPDATE jobs SET status='error', error='Таймаут: ПК не відповів', updated=? WHERE status='running' AND updated < ?").bind(t, t - LIMITS.jobTimeoutMs).run();
  const run = await db.prepare("SELECT v FROM meta WHERE k='run'").first();
  const [rid, rwid = ''] = run && typeof run.v === 'string' ? run.v.split('|') : [];
  const busy = await db.prepare("SELECT id, updated FROM jobs WHERE status='running' LIMIT 5").all();
  for (const j of busy.results || []) {
    // воркер просить нову задачу, отже сам вільний: його «running» покинута. Без відомого власника чекаємо ORPHAN_MS, щоб не зачепити щойно взяту
    const mine = j.id === rid && rwid ? rwid === wid : j.updated < t - ORPHAN_MS;
    if (mine) await db.prepare("UPDATE jobs SET status='error', error='Воркер перезапущено або втратив зв’язок: задачу перервано. Спробуй ще раз', updated=? WHERE id=? AND status='running'").bind(t, j.id).run();
  }
  // Одним запитом (атомарно): беремо найстаршу задачу лише тоді, коли жодна інша не виконується
  const r = await db.prepare("UPDATE jobs SET status='running', updated=? WHERE id=(SELECT id FROM jobs WHERE status='queued' AND (? = 0 OR params NOT LIKE '%\"kind\":\"tag%') ORDER BY created LIMIT 1) AND NOT EXISTS (SELECT 1 FROM jobs WHERE status='running' AND updated >= ?) RETURNING id, params").bind(t, b.forgeBusy === true ? 1 : 0, t - LIMITS.jobTimeoutMs).first();
  if (r) await db.prepare("INSERT INTO meta (k,v) VALUES ('run',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(r.id + '|' + wid).run();
  let wait = null;
  if (!r) { const c = await db.prepare("SELECT SUM(status='queued') q, SUM(status='running' AND updated >= ?) r FROM jobs WHERE status IN ('queued','running')").bind(t - LIMITS.jobTimeoutMs).first(); wait = { queued: (c && c.q) || 0, running: (c && c.r) || 0 }; }
  const rf = await db.prepare("SELECT v FROM meta WHERE k='lora_refresh'").first();   // користувач попросив оновити список LoRA
  if (rf) await db.prepare("DELETE FROM meta WHERE k='lora_refresh'").run();
  return J(Object.assign(r ? { job: { id: r.id, params: JSON.parse(r.params) } } : { job: null, wait }, { refresh: !!rf }));
}

async function result(request, db) {
  let b; try { b = await request.json(); } catch { return J({ error: 'Некоректний запит' }, 400); }
  const id = String(b.id || ''), t = now();
  await db.prepare('DELETE FROM meta WHERE k=?').bind('p:' + id).run();
  if (b.error) {
    await db.prepare("UPDATE jobs SET status='error', error=?, updated=? WHERE id=? AND status <> 'cancelled'").bind(String(b.error).slice(0, 300), t, id).run();
    return J({ ok: true });
  }
  if (b.data && typeof b.data === 'object') {   // службові задачі без картинки (тегер): результат лежить в info
    let json = JSON.stringify(b.data); if (json.length > 60000) { b.data.tags = (b.data.tags || []).slice(0, 120); json = JSON.stringify(b.data); }
    await db.prepare("UPDATE jobs SET status='done', info=?, updated=? WHERE id=? AND status <> 'cancelled'").bind(json.slice(0, 60000), t, id).run();
    return J({ ok: true });
  }
  if (!b.image || b.image.length > 1.5e6) return J({ error: 'Картинка порожня або завелика (макс. ~1 МБ)' }, 400);
  await db.prepare("UPDATE jobs SET status='done', image=?, mime=?, info=?, updated=? WHERE id=? AND status <> 'cancelled'").bind(b.image, b.mime === 'image/png' ? 'image/png' : 'image/webp', safeInfo(b.info), t, id).run();   // скасовану задачу результат не воскрешає
  const j = await db.prepare('SELECT user FROM jobs WHERE id=?').bind(id).first();
  if (j) await pruneImages(db, j.user);
  return J({ ok: true });
}

async function loras(request, db) {
  if (!(await authed(request, db))) return J({ error: 'Потрібно увійти' }, 401);
  const r = await db.prepare('SELECT data FROM sd_loras ORDER BY name').all();
  return J({ loras: (r.results || []).map((x) => { try { return JSON.parse(x.data); } catch { return null; } }).filter(Boolean) });
}

// Воркер надсилає повний список LoRA з папки Forge; відсутні на ПК видаляються
async function lorasSync(request, db) {
  const b = await body(request);
  if (!b || !Array.isArray(b.loras) || b.loras.length > 500) return J({ error: 'Некоректний список' }, 400);
  const MAX = 90000, slim = (l) => { let j = JSON.stringify(l); if (j.length >= MAX && l.thumb) { j = JSON.stringify(Object.assign({}, l, { thumb: '' })); } if (j.length >= MAX) j = JSON.stringify({ name: l.name, title: l.title || l.name, base: l.base || '', folder: l.folder || '', tags: l.tags || [], triggers: l.triggers || [] }); return j; };
  const items = b.loras.filter((l) => l && typeof l.name === 'string' && l.name && l.name.length < 200).map((l) => [l.name, slim(l)]);
  const st = [db.prepare('DELETE FROM sd_loras')].concat(items.map((x) => db.prepare('INSERT OR REPLACE INTO sd_loras (name,data) VALUES (?,?)').bind(x[0], x[1])));
  await db.batch(st);
  return J({ ok: true, count: items.length, received: b.loras.length });
}

// Воркер передає реальний прогрес генерації (0…1) із Forge; зберігається в meta як проміле.
// Без поля p це лише перевірка: у відповіді cancel=true, якщо користувач скасував задачу (воркер тоді перериває Forge).
// Прогрес пишеться лише для задачі, що виконується: після скасування запис не з'являється.
async function progress(request, db) {
  const b = await body(request);
  if (!b || !/^[0-9a-f-]{36}$/.test(String(b.id))) return J({ error: 'Некоректний запит' }, 400);
  if (b.p != null) {
    const v = Math.round(Math.min(1, Math.max(0, Number(b.p) || 0)) * 1000);
    await db.prepare("INSERT INTO meta (k,v) SELECT ?,? WHERE EXISTS (SELECT 1 FROM jobs WHERE id=? AND status='running') ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind('p:' + b.id, v, b.id).run();
  }
  const j = await db.prepare('SELECT status FROM jobs WHERE id=?').bind(b.id).first();
  return J({ ok: true, cancel: !!j && j.status === 'cancelled' });
}

// Лог генерації: seed, підсумок Forge (infotext) і запит воркера; обмежено за розміром
function safeInfo(i) {
  i = i || {};
  const info = { seed: Number.isFinite(+i.seed) ? +i.seed : -1, infotext: String(i.infotext || '').slice(0, 6000), saved: String(i.saved || '').slice(0, 500) };
  if (i.request && typeof i.request === 'object') info.request = i.request;
  let json = JSON.stringify(info);
  if (json.length > 20000) { delete info.request; json = JSON.stringify(info); }
  return json;
}

// Кнопка «Оновити список» на сайті: воркер побачить прапорець при наступному опитуванні й одразу перечитає LoRA
async function lorasRefresh(request, db) {
  if (!(await authed(request, db))) return J({ error: 'Потрібно увійти' }, 401);
  await db.prepare("INSERT INTO meta (k,v) VALUES ('lora_refresh',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(now()).run();
  const a = await db.prepare("SELECT v FROM meta WHERE k='alive'").first();
  return J({ ok: true, online: !!a && now() - a.v < LIMITS.onlineMs });
}

// Ліміт: у кожного користувача зберігається лише останні maxImagesPerUser картинок (старі стираються, щоб не розросталась база)
async function pruneImages(db, user) {
  await db.prepare('UPDATE jobs SET image=NULL WHERE user=? AND image IS NOT NULL AND id NOT IN (SELECT id FROM jobs WHERE user=? AND image IS NOT NULL ORDER BY updated DESC LIMIT ?)').bind(user, user, LIMITS.maxImagesPerUser).run();
}

// Власна картинка користувача для перемалювання: браузер уже зменшив її й стиснув у WebP (або JPEG/PNG); зберігається як звичайна готова картинка
function sniffMime(b64) {
  let h; try { h = atob(b64.slice(0, 24)); } catch { return ''; }
  if (h.slice(0, 4) === 'RIFF' && h.slice(8, 12) === 'WEBP') return 'image/webp';
  if (h.charCodeAt(0) === 0x89 && h.slice(1, 4) === 'PNG') return 'image/png';
  if (h.charCodeAt(0) === 0xff && h.charCodeAt(1) === 0xd8 && h.charCodeAt(2) === 0xff) return 'image/jpeg';
  return '';
}
async function upload(request, db) {
  const user = await authed(request, db);
  if (!user) return J({ error: 'Потрібно увійти' }, 401);
  const b = await body(request), img = String((b && b.image) || '');
  if (!/^[A-Za-z0-9+/=]+$/.test(img) || img.length < 100) return J({ error: 'Картинка пошкоджена' }, 400);
  if (img.length > LIMITS.maxUpload) return J({ error: 'Картинка завелика навіть після стиснення (до ~1 МБ)' }, 413);
  const mime = sniffMime(img);
  if (!mime) return J({ error: 'Підтримуються WebP, PNG і JPEG (сайт сам перетворює картинки)' }, 400);
  const dim = (v) => Math.min(8192, Math.max(16, Math.round(Number(v) || 0)));
  const id = crypto.randomUUID(), t = now(), name = String((b && b.name) || '').slice(0, 80);
  await db.prepare("INSERT INTO jobs (id,user,status,params,image,mime,info,created,updated) VALUES (?,?,'done',?,?,?,?,?,?)")
    .bind(id, user, JSON.stringify({ kind: 'upload', width: dim(b.w), height: dim(b.h), name }), img, mime, JSON.stringify({ seed: -1 }), t, t).run();
  await pruneImages(db, user);
  return J({ id });
}

// Проксі до Civitai з ключем із секрету CIVITAI_KEY (ключ ніколи не йде в браузер). Лише для залогінених.
// kind=model&id= → /api/v1/models/{id}; kind=images&… → /api/v1/images (із 18+, якщо є ключ); kind=meta&id= → промпт картинки.
async function civ(request, env, db, url) {
  if (!(await authed(request, db))) return J({ error: 'Потрібно увійти' }, 401);
  const key = env.CIVITAI_KEY || '', q = url.searchParams, kind = q.get('kind') || '';
  const headers = key ? { authorization: 'Bearer ' + key } : {};
  const digits = (v) => String(v || '').replace(/\D/g, '').slice(0, 12);
  const pass = async (u) => {
    const r = await fetch(u, { headers }); const t = await r.text();
    return new Response(t, { status: r.status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, max-age=300' } });
  };
  if (kind === 'model') { const id = digits(q.get('id')); return id ? pass('https://civitai.com/api/v1/models/' + id) : J({ error: 'Немає id' }, 400); }
  if (kind === 'images') {
    const u = new URL('https://civitai.com/api/v1/images');
    const sorts = ['Most Reactions', 'Most Comments', 'Newest'], periods = ['AllTime', 'Year', 'Month', 'Week', 'Day'];
    const vid = digits(q.get('modelVersionId')); if (!vid) return J({ error: 'Немає modelVersionId' }, 400);
    u.searchParams.set('modelVersionId', vid); u.searchParams.set('limit', String(Math.min(100, Math.max(1, +q.get('limit') || 48))));
    u.searchParams.set('sort', sorts.includes(q.get('sort')) ? q.get('sort') : sorts[0]); u.searchParams.set('period', periods.includes(q.get('period')) ? q.get('period') : periods[0]);
    const c = q.get('cursor'); if (c && c.length < 200) u.searchParams.set('cursor', c);
    if (key) u.searchParams.set('browsingLevel', '31');   // усі рівні, включно з 18+: для стилів
    return pass(u.toString());
  }
  if (kind === 'meta') {
    const id = +digits(q.get('id')); if (!id) return J({ error: 'Немає id' }, 400);
    if (!key) return J({ error: 'nokey' }, 503);
    const trpc = (path, input) => fetch('https://civitai.com/api/trpc/' + path + '?input=' + encodeURIComponent(JSON.stringify({ json: input })), { headers }).then((r) => (r.ok ? r.json() : null)).then((d) => (d && d.result && d.result.data && d.result.data.json) || null).catch(() => null);
    const [g, tg] = await Promise.all([trpc('image.getGenerationData', { id }), trpc('tag.getVotableTags', { id, type: 'image' })]);
    if (!g) return J({ error: 'Civitai не віддав дані картинки' }, 502);
    const m = g.meta || {}, str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
    const info = ['steps', 'sampler', 'cfgScale', 'seed', 'Size'].filter((k) => m[k] != null && m[k] !== '').map((k) => k + ': ' + m[k]).join(' · ');
    const extra = {}; [['CFG', m.cfgScale], ['Кроки', m.steps], ['Семплер', m.sampler], ['Seed', m.seed], ['Розмір', m.width && m.height ? m.width + '×' + m.height : ''], ['Процес', g.process], ['Schedule', m['Schedule type']], ['Denoise', m['Denoising strength']], ['Shift', m.Shift]].forEach(([k, v]) => { if (v != null && v !== '') extra[k] = String(v).slice(0, 60); });
    const resources = (g.resources || []).slice(0, 30).map((x) => ({ name: str(x.modelName, 120), version: str(x.versionName, 80), type: str(x.modelType, 30), strength: typeof x.strength === 'number' ? x.strength : null, modelId: +x.modelId || 0, versionId: +x.versionId || +x.modelVersionId || 0 }));
    const tags = (Array.isArray(tg) ? tg : []).filter((t) => t && t.name && !t.needsReview).sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 40).map((t) => str(t.name, 40));
    return J({ prompt: str(m.prompt, 6000), neg: str(m.negativePrompt, 3000), info, extra, resources, tags });
  }
  if (kind === 'search') {   // пошук картинок за словами/тегами (внутрішній запит сайту Civitai, потребує ключа)
    if (!key) return J({ error: 'nokey' }, 503);
    const sorts = ['Most Reactions', 'Most Comments', 'Newest'], periods = ['AllTime', 'Year', 'Month', 'Week', 'Day'];
    const trpc = (path, inp) => fetch('https://civitai.com/api/trpc/' + path + '?input=' + encodeURIComponent(JSON.stringify({ json: inp })), { headers }).then((r) => (r.ok ? r.json() : null)).then((d) => (d && d.result && d.result.data && d.result.data.json) || null).catch(() => null);
    // «теги» з поля пошуку → id тегів Civitai (пошук Civitai працює лише за його власними тегами, а не за текстом промпта)
    const names = [...new Set(String(q.get('q') || '').split(',').map((t) => t.replace(/\\/g, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase()).filter(Boolean))].slice(0, 5);
    if (!names.length) return J({ error: 'Порожній запит' }, 400);
    const ids = [], used = [], missing = [];
    await Promise.all(names.map(async (n) => {
      for (const cand of [n, n.replace(/\s*\([^)]*\)\s*$/, '').trim()].filter((x, i, a) => x && a.indexOf(x) === i)) {
        const r = await trpc('tag.getAll', { query: cand, limit: 30 });
        const hit = r && (r.items || []).find((x) => String(x.name).toLowerCase() === cand);
        if (hit) { ids.push(hit.id); used.push(cand); return; }
      }
      missing.push(n);
    }));
    if (!ids.length) return J({ items: [], next: '', missing, used });
    const input = { tags: ids, sort: sorts.includes(q.get('sort')) ? q.get('sort') : sorts[0], period: periods.includes(q.get('period')) ? q.get('period') : periods[0], limit: 48, browsingLevel: 31 };
    const c = q.get('cursor'); if (c && c.length < 200) input.cursor = c;
    const j = await trpc('image.getInfinite', input);
    if (!j) return J({ error: 'Civitai не віддав результати' }, 502);
    const bucket = env.CIVITAI_BUCKET || 'xG1nkqKTMzGDvpLrqFT7WA', name = (x) => encodeURIComponent(String(x.name || 'image.jpeg'));
    const items = (j.items || []).filter((x) => x && /^[0-9a-f-]{36}$/.test(x.url || '') && x.type !== 'video').map((x) => {
      const st = x.stats || {};
      return { id: x.id, thumb: 'https://image.civitai.com/' + bucket + '/' + x.url + '/width=450/' + name(x), big: 'https://image.civitai.com/' + bucket + '/' + x.url + '/width=1280/' + name(x), w: x.width || 0, h: x.height || 0, user: (x.user && x.user.username) || '', hasPrompt: x.hasPositivePrompt === undefined ? undefined : !!x.hasPositivePrompt,
        stats: { likeCount: st.likeCountAllTime || 0, heartCount: st.heartCountAllTime || 0, laughCount: st.laughCountAllTime || 0, cryCount: st.cryCountAllTime || 0, commentCount: st.commentCountAllTime || 0 } };
    });
    return J({ items, next: typeof j.nextCursor === 'string' || typeof j.nextCursor === 'number' ? String(j.nextCursor) : '', missing, used });
  }
  return J({ error: 'Невідомий вид' }, 400);
}
