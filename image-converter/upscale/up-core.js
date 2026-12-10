// Апскейлер: логіка без DOM (каталог варіантів, пресети, налаштування, розміри, каскад проходів, автовизначення стилю, рекомендація за пристроєм).
// Працює в браузері, у воркері й у Node-тестах. Деталі: docs/image-upscaler.md
(function (root) {
  var MAX_PX = 80e6, MAX_SIDE = 16384;

  // Типи зображень (стиль): впливають на вибір моделі в режимі «Авто».
  var CONTENT = [
    ['auto', 'Авто (визначити за картинкою)', 'Програма сама вгадує стиль за кількістю кольорів і різкістю країв; результат видно на картці й у налаштуваннях фото'],
    ['photo', 'Реалістичне фото', 'Фото, скриншоти 3D-ігор, будь-що з природним шумом і текстурами'],
    ['anime', 'Аніме, мультфільм, комікс', 'Чіткі контури, великі однотонні ділянки, мало кольорів'],
    ['art', 'Ілюстрація, фентезі-малюнок', 'Щось середнє: цифровий живопис, обкладинки, концепт-арт'],
    ['pixel', 'Піксель-арт, спрайти, значки', 'Дрібна графіка з видимими квадратиками; потрібні чіткі краї без розмиття']
  ];

  // Варіанти апскейлу. group: simple (без нейромережі) | small (малі нейромережі, швидкі) | mid | heavy.
  // speed і quality: 1..5 (орієнтир), native: масштаби, які модель дає за один прохід (для нейромереж).
  var VARIANTS = [
    { id: 'nearest', short: 'Найближчий сусід', group: 'simple', label: 'Найближчий сусід', speed: 5, quality: 1, kernel: 'nearest', hint: 'Без згладжування: кожен піксель стає квадратиком. Для піксель-арту й значків; цілі кратності (×2, ×3, ×4) дають рівні квадрати. Миттєво.' },
    { id: 'bicubic', short: 'Бікубічний', group: 'simple', label: 'Бікубічний', speed: 5, quality: 2, kernel: 'bicubic', hint: 'Класичне плавне збільшення. Швидко, без нейромереж; трохи м’яке. Годиться для чернеток і дуже великих пачок.' },
    { id: 'lanczos', short: 'Lanczos', group: 'simple', label: 'Lanczos + різкість', speed: 4, quality: 2, kernel: 'lanczos', hint: 'Найчіткіше з простих алгоритмів (Lanczos-3) з м’яким підвищенням різкості. Швидко, на будь-якому пристрої, без завантаження моделей.' },
    { id: 'compact', short: 'Real-ESRGAN compact', group: 'small', label: 'Мала нейромережа: фото (Real-ESRGAN compact)', speed: 3, quality: 3, nn: true, family: 'general', native: [4], hint: 'Компактна Real-ESRGAN (≈2,4 МБ): додає деталі фото, трохи чистить шум. Для великих пачок і слабших відеокарт (GTX 1060/1650). ×4 за прохід, інші кратності зменшуються звідти.' },
    { id: 'compact-anime', short: 'Real-ESRGAN anime', group: 'small', label: 'Мала нейромережа: аніме (Real-ESRGAN anime)', speed: 3, quality: 3, nn: true, family: 'anime', native: [4], hint: 'Компактна Real-ESRGAN для аніме й мультфільмів (≈1,2 МБ): рівні лінії, чисті кольори. Швидка, для великих пачок.' },
    { id: 'cugan', short: 'Real-CUGAN', group: 'mid', label: 'Середня нейромережа: аніме й ілюстрації (Real-CUGAN)', speed: 2, quality: 4, nn: true, family: 'cugan', native: [2, 4], hint: 'Real-CUGAN: найкраща для аніме, комікс і малюнків; є рівні шумозаглушення. Рідний ×2 і ×4. Помітно важча за малі, краще на відеокарті (WebGL/WebGPU).' },
    { id: 'rrdn', short: 'ESRGAN-RRDN', group: 'heavy', label: 'Важка нейромережа: фото (ESRGAN-RRDN)', speed: 1, quality: 5, nn: true, family: 'rrdn', native: [2, 3, 4], cdn: true, hint: 'Велика ESRGAN-подібна мережа (≈20–30 МБ на кожну кратність, вантажиться з CDN і кешується). Рідні ×2, ×3, ×4. Найкраща для фото, але повільна: для потужної відеокарти (RTX 30/40) і невеликих пачок.' }
  ];
  var GROUPS = { simple: 'Прості алгоритми (без нейромереж)', small: 'Малі нейромережі (швидкі)', mid: 'Середні нейромережі', heavy: 'Важкі нейромережі (якість)' };
  function variantById(id) { for (var i = 0; i < VARIANTS.length; i++) if (VARIANTS[i].id === id) return VARIANTS[i]; return null; }

  // Вибір варіанта в режимі «Авто»: тип зображення × пріоритет (швидкість / баланс / якість).
  var PICK = {
    photo: { speed: 'lanczos', balance: 'compact', quality: 'rrdn' },
    anime: { speed: 'lanczos', balance: 'compact-anime', quality: 'cugan' },
    art: { speed: 'bicubic', balance: 'compact', quality: 'cugan' },
    pixel: { speed: 'nearest', balance: 'nearest', quality: 'nearest' }
  };
  var PRIOS = [['speed', 'Швидкість', 'Найшвидше: прості алгоритми, для великих пачок'], ['balance', 'Баланс', 'Мала нейромережа: добра якість за помірний час'], ['quality', 'Якість', 'Найкраща модель під стиль: повільніше, потрібна потужна відеокарта']];

  var ENGINES = [['auto', 'Авто (за пристроєм)', 'Програма сама вибирає найшвидший доступний рушій і відкочується на простіший, якщо щось не підтримується'], ['webgpu', 'WebGPU (потужні відеокарти)', 'Найшвидший на RTX 30/40 і новіших; потрібен свіжий Chrome/Edge'], ['webgl', 'WebGL (більшість відеокарт)', 'Працює майже всюди, швидко на GTX 1060/1650 і вище'], ['wasm', 'WASM (процесор)', 'Без відеокарти: повільно, зате стабільно'], ['cpu', 'JavaScript (резерв)', 'Дуже повільно; лише якщо нічого іншого немає']];

  var DEFAULTS = { on: false, mode: 'scale', scale: 2, side: 2048, content: 'auto', variant: 'auto', prio: 'balance', denoise: 0, deblock: 0, sharp: 25, strength: 100, cons: false, engine: 'auto' };
  var SCALES = [2, 3, 4, 6, 8];

  // Пресети: набір значень (кратність і режим не чіпають).
  var PRESETS = [
    { id: 'draft', label: 'Швидка чернетка', hint: 'Lanczos із легкою різкістю: миттєво, для перегляду й великих пачок', set: { content: 'auto', variant: 'lanczos', prio: 'speed', denoise: 0, deblock: 0, sharp: 30, strength: 100 } },
    { id: 'photo', label: 'Фото: чисто й природно', hint: 'Мала нейромережа для фото, легке шумозаглушення, помірна різкість, трохи тексту оригіналу', set: { content: 'photo', variant: 'compact', prio: 'balance', denoise: 1, deblock: 0, sharp: 15, strength: 85 } },
    { id: 'photo-max', label: 'Фото: максимум якості', hint: 'Важка нейромережа (повільно, потрібна потужна відеокарта); текстури збережені', set: { content: 'photo', variant: 'rrdn', prio: 'quality', denoise: 0, deblock: 0, sharp: 10, strength: 100 } },
    { id: 'anime', label: 'Аніме: чисті лінії', hint: 'Real-CUGAN із шумозаглушенням, без додаткової різкості', set: { content: 'anime', variant: 'cugan', prio: 'quality', denoise: 1, deblock: 0, sharp: 0, strength: 100, cons: false } },
    { id: 'anime-fast', label: 'Аніме: швидко', hint: 'Мала нейромережа для аніме: для великих пачок', set: { content: 'anime', variant: 'compact-anime', prio: 'balance', denoise: 0, deblock: 0, sharp: 0, strength: 100 } },
    { id: 'art', label: 'Фентезі-ілюстрація', hint: 'Real-CUGAN у консервативному режимі: мінімум змін кольору, м’які мазки лишаються', set: { content: 'art', variant: 'cugan', prio: 'quality', denoise: 0, deblock: 0, sharp: 5, strength: 90, cons: true } },
    { id: 'jpeg', label: 'Прибрати JPEG-артефакти', hint: 'Згладжує блочність і «комарів» перед збільшенням, потім мала нейромережа', set: { content: 'auto', variant: 'compact', prio: 'balance', denoise: 1, deblock: 2, sharp: 10, strength: 100 } },
    { id: 'pixel', label: 'Піксель-арт', hint: 'Найближчий сусід: чіткі квадрати без розмиття; краще цілі кратності', set: { content: 'pixel', variant: 'nearest', prio: 'speed', denoise: 0, deblock: 0, sharp: 0, strength: 100 } },
    { id: 'tiny', label: 'Крихітне фото → велике', hint: 'Каскад мережі кілька разів поспіль до потрібного розміру; якісно, але без фанатизму з різкістю', set: { content: 'auto', variant: 'auto', prio: 'quality', denoise: 1, deblock: 0, sharp: 10, strength: 90 } }
  ];

  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
  function ids(list) { return list.map(function (x) { return x[0]; }); }

  // Перевірка налаштувань (з JSON, localStorage чи від користувача).
  function clean(src, base) {
    var o = Object.assign({}, base || DEFAULTS); src = src && typeof src === 'object' ? src : {};
    if (src.on !== undefined) o.on = !!src.on;
    if (src.mode === 'scale' || src.mode === 'side') o.mode = src.mode;
    if (SCALES.indexOf(+src.scale) >= 0) o.scale = +src.scale;
    if (isFinite(+src.side) && src.side !== null) o.side = clamp(Math.round(+src.side), 64, MAX_SIDE);
    if (ids(CONTENT).indexOf(src.content) >= 0) o.content = src.content;
    if (src.variant === 'auto' || variantById(src.variant)) o.variant = src.variant;
    if (ids(PRIOS).indexOf(src.prio) >= 0) o.prio = src.prio;
    if (src.denoise !== undefined) o.denoise = clamp(Math.round(+src.denoise) || 0, 0, 3);
    if (src.deblock !== undefined) o.deblock = clamp(Math.round(+src.deblock) || 0, 0, 3);
    if (src.sharp !== undefined) o.sharp = clamp(Math.round(+src.sharp) || 0, 0, 100);
    if (src.strength !== undefined) o.strength = clamp(Math.round(+src.strength) || 0, 0, 100);
    if (src.cons !== undefined) o.cons = !!src.cons;
    if (ids(ENGINES).indexOf(src.engine) >= 0) o.engine = src.engine;
    return o;
  }

  // Кінцевий розмір і кратність. mode 'scale': ×scale; 'side': довга сторона стає side (не менша за поточну: зменшувати апскейлер не буде).
  function dims(up, w, h) {
    var k = 1;
    if (up && up.on) {
      if (up.mode === 'side') k = Math.max(1, up.side / Math.max(w, h));
      else k = up.scale;
    }
    var fw = Math.max(1, Math.round(w * k)), fh = Math.max(1, Math.round(h * k));
    return { w: fw, h: fh, k: k, tooBig: fw * fh > MAX_PX || Math.max(fw, fh) > MAX_SIDE };
  }

  // Який варіант реально працюватиме: конкретний або вибраний за типом і пріоритетом.
  function resolve(up, cls) {
    var content = up.content === 'auto' ? (cls && PICK[cls] ? cls : 'photo') : up.content;
    var id = up.variant === 'auto' ? PICK[content][up.prio] : up.variant;
    return { content: content, variant: id };
  }

  // Каскад проходів: набір рідних масштабів моделі, добуток яких ≥ k (мінімальне перевищення, потім менше проходів).
  function plan(k, natives) {
    var best = null, nat = natives.slice().sort(function (a, b) { return a - b; });
    function rec(list, prod) {
      if (prod >= k - 1e-9) {
        var over = prod / k;
        if (!best || over < best.over - 1e-9 || (Math.abs(over - best.over) < 1e-9 && list.length < best.list.length)) best = { list: list.slice(), over: over };
        return;
      }
      if (list.length >= 5) return;
      for (var i = 0; i < nat.length; i++) { list.push(nat[i]); rec(list, prod * nat[i]); list.pop(); }
    }
    rec([], 1);
    return best.list.sort(function (a, b) { return b - a; });
  }

  // Повне завдання для воркера: налаштування + вибраний варіант + кінцевий розмір. cls: автовизначений тип. Повертає null, якщо апскейл вимкнений.
  function job(up, cls, w, h) {
    if (!up || !up.on) return null;
    var d = dims(up, w, h); if (d.k <= 1 + 1e-9) return null;
    var r = resolve(up, cls), v = variantById(r.variant);
    return { variant: r.variant, content: r.content, k: d.k, fw: d.w, fh: d.h, tooBig: d.tooBig, denoise: up.denoise, deblock: up.deblock, sharp: up.sharp, strength: up.strength, cons: !!up.cons, engine: up.engine, nn: !!(v && v.nn) };
  }

  // Автовизначення стилю за пікселями (RGBA, до ~500 px з довгої сторони). Повертає {type, colors, flat, edges}.
  function classify(data, w, h) {
    var n = w * h, step = Math.max(1, Math.floor(Math.sqrt(n / 40000))), seen = {}, colors = 0, flat = 0, strong = 0, same = 0, total = 0, cmp = 0;
    for (var y = 0; y < h - 1; y += step) {
      for (var x = 0; x < w - 1; x += step) {
        var i = (y * w + x) * 4, a = data[i + 3]; if (a < 16) continue;
        var key = (data[i] >> 3) << 10 | (data[i + 1] >> 3) << 5 | (data[i + 2] >> 3);
        if (!seen[key]) { seen[key] = 1; colors++; }
        var j = i + 4, k = i + w * 4;
        var dx = Math.abs(data[i] - data[j]) + Math.abs(data[i + 1] - data[j + 1]) + Math.abs(data[i + 2] - data[j + 2]);
        var dy = Math.abs(data[i] - data[k]) + Math.abs(data[i + 1] - data[k + 1]) + Math.abs(data[i + 2] - data[k + 2]);
        var g = Math.max(dx, dy); total++;
        if (g <= 6) flat++; else if (g >= 90) strong++;
        if (step === 1 && dx === 0) same++; cmp++;
      }
    }
    if (!total) return { type: 'photo', colors: 0, flat: 0, edges: 0 };
    var f = flat / total, e = strong / total, tiny = Math.max(w, h) <= 192, type;
    var blocky = cmp ? same / cmp : 0;
    if (colors <= 64 && (tiny || blocky > 0.55) && e > 0.04) type = 'pixel';
    else if (colors <= 900 && f > 0.55) type = 'anime';
    else if (f > 0.35 && colors <= 4000) type = 'art';
    else type = 'photo';
    return { type: type, colors: colors, flat: Math.round(f * 100), edges: Math.round(e * 100) };
  }

  // Рекомендація за можливостями пристрою (орієнтир, не гарантія). caps: {mobile, mem, cores, webgpu, webgl2, arch, renderer}.
  function recommend(caps) {
    caps = caps || {};
    var rend = String(caps.renderer || '') + ' ' + String(caps.arch || '');
    var strong = /RTX\s?[2-5]\d{3}|RX\s?[679]\d{3}|Radeon\s?(RX\s?)?[679]\d{3}|Apple M\d|Arc\s?[AB]\d|ampere|lovelace|\bada\b|blackwell|rdna[234]|apple/i.test(rend);
    var weakGpu = /GTX\s?(9|10|16)\d{2}|GT\s?\d|MX\d{3}|Intel|UHD|Iris|HD Graphics|Vega\s?\d|pascal|turing|maxwell|gen-?\d|SwiftShader|llvmpipe/i.test(rend);
    var tier;
    if (caps.mobile || (caps.mem && caps.mem <= 4) || (!caps.webgl2 && !caps.webgpu)) tier = 'phone';
    else if (caps.webgpu && strong && !weakGpu) tier = 'pc';
    else if (caps.webgl2 && strong && !weakGpu && (caps.mem || 8) >= 8) tier = 'pc';
    else tier = 'laptop';
    var text = {
      phone: 'Слабкий пристрій (телефон чи старий ноутбук): краще прості алгоритми (Lanczos). Малі нейромережі працюватимуть, але повільно.',
      laptop: 'Середній пристрій (слабкий ноутбук, GTX 1060/1650): малі нейромережі через WebGL працюють швидко; важкі будуть повільні.',
      pc: 'Потужний пристрій (RTX 30/40 і подібні): підійде все, включно з важкими моделями через WebGPU.'
    }[tier];
    var engines = tier === 'pc' ? ['webgpu', 'webgl', 'wasm', 'cpu'] : tier === 'laptop' ? ['webgl', 'webgpu', 'wasm', 'cpu'] : ['webgl', 'wasm', 'cpu'];
    var best = { phone: { speed: 'lanczos', balance: 'lanczos', quality: 'compact' }, laptop: { speed: 'lanczos', balance: 'compact', quality: 'cugan' }, pc: { speed: 'lanczos', balance: 'compact', quality: 'rrdn' } }[tier];
    return { tier: tier, text: text, engines: engines, best: best, bigBatch: tier === 'pc' ? 'compact' : 'lanczos' };
  }

  // Порядок рушіїв: вибраний користувачем першим, решта як відкат.
  function engineOrder(pref, rec) {
    var base = (rec && rec.engines) || ['webgl', 'wasm', 'cpu'];
    if (!pref || pref === 'auto') return base.slice();
    return [pref].concat(base.filter(function (e) { return e !== pref; }), ['wasm', 'cpu'].filter(function (e) { return e !== pref && base.indexOf(e) < 0; }));
  }

  root.UpCore = { MAX_PX: MAX_PX, MAX_SIDE: MAX_SIDE, CONTENT: CONTENT, VARIANTS: VARIANTS, GROUPS: GROUPS, PICK: PICK, PRIOS: PRIOS, ENGINES: ENGINES, DEFAULTS: DEFAULTS, SCALES: SCALES, PRESETS: PRESETS, variantById: variantById, clean: clean, dims: dims, resolve: resolve, plan: plan, job: job, classify: classify, recommend: recommend, engineOrder: engineOrder };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.UpCore;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
