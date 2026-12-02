// Конвертер зображень: логіка без DOM (формати, пропорції, розмір, кадр, імена файлів). Працює і в браузері, і в Node-тестах.
(function (root) {
  // Формати: mime, розширення, чи є прозорість, чи стискається з втратами, значення якості «мала вага / рекомендовано / максимум».
  var FORMATS = {
    webp: { label: 'WebP', mime: 'image/webp', ext: 'webp', alpha: true, lossy: true, q: [65, 80, 92], fallback: 'webpenc', note: 'Найкращий вибір для сайтів і архівів: у 2–4 рази менше за JPEG, підтримує прозорість. Рекомендовано 80.' },
    jpeg: { label: 'JPEG', mime: 'image/jpeg', ext: 'jpg', alpha: false, lossy: true, q: [70, 82, 92], note: 'Найсумісніший формат для фото. Прозорості немає (замість неї колір фону). Рекомендовано 82.' },
    png: { label: 'PNG', mime: 'image/png', ext: 'png', alpha: true, lossy: false, q: [], merge: 'анімований PNG (APNG)', mergeCodec: 'png', note: 'Без втрат, з прозорістю; для скриншотів з текстом і графіки. Файли найбільші, якості немає. Можна зібрати всі фото в анімацію APNG.',
      options: [
        { key: 'multi', type: 'check', label: 'Усі фото в одну анімацію (APNG)', def: false, merge: true, hint: 'Замість окремих файлів у ZIP зібрати всі фото кадрами в один анімований PNG; кадри йдуть у порядку на полотні' },
        { key: 'delay', type: 'num', label: 'Тривалість кадру, мс', def: 100, min: 10, max: 10000, step: 10, hint: 'Скільки мілісекунд показується кожен кадр анімації (лише для «в одну анімацію»)' }
      ] },
    avif: { label: 'AVIF', mime: 'image/avif', ext: 'avif', alpha: true, lossy: true, q: [40, 55, 75], fallback: 'avifenc', note: 'Найменші файли, але кодування повільніше. Якщо браузер не вміє зберігати AVIF, використовується вбудований кодувальник (повільніше). Рекомендовано 55.' },
    jxl: { label: 'JPEG XL', mime: 'image/jxl', ext: 'jxl', codec: 'jxl', alpha: true, lossy: true, q: [60, 75, 90], note: 'Сучасний формат: менші файли за JPEG і WebP, є режим без втрат. Багато програм і браузерів його ще не відкривають. Кодування й читання через вбудовану бібліотеку (вантажиться за потреби). Рекомендовано 75.',
      options: [
        { key: 'lossless', type: 'check', label: 'Без втрат', def: false, hint: 'Зберегти без втрати якості (файл більший; повзунок якості не діє)' },
        { key: 'effort', type: 'select', label: 'Зусилля кодувальника', def: '7', hint: 'Вище зусилля: менший файл, але кодування набагато повільніше', choices: [['3', 'Швидко (3)'], ['5', 'Помірно (5)'], ['7', 'Стандартно (7)'], ['9', 'Максимально (9, повільно)']] }
      ] },
    gif: { label: 'GIF', mime: 'image/gif', ext: 'gif', codec: 'gif', alpha: true, lossy: false, q: [], merge: 'анімований GIF', note: 'Не більше 256 кольорів і прозорість «є/немає». Підходить для простої графіки й анімацій; фото виглядають гірше. Можна зібрати всі фото в анімацію.',
      options: [
        { key: 'colors', type: 'select', label: 'Кольорів у палітрі', def: '256', hint: 'Менше кольорів дає менший файл, але грубішу картинку', choices: [['256', '256'], ['128', '128'], ['64', '64'], ['32', '32'], ['16', '16'], ['8', '8']] },
        { key: 'dither', type: 'check', label: 'Розсіювання кольору', def: true, hint: 'Робить плавніші переходи між кольорами за рахунок дрібного шуму; файл трохи більший' },
        { key: 'multi', type: 'check', label: 'Усі фото в одну анімацію', def: false, merge: true, hint: 'Замість окремих файлів у ZIP зібрати всі фото кадрами в один анімований GIF; кадри йдуть у порядку на полотні' },
        { key: 'delay', type: 'num', label: 'Тривалість кадру, мс', def: 100, min: 10, max: 10000, step: 10, hint: 'Скільки мілісекунд показується кожен кадр анімації (кадри вимірюються з точністю до 10 мс)' }
      ] },
    tiff: { label: 'TIFF', mime: 'image/tiff', ext: 'tif', codec: 'tiff', alpha: true, lossy: false, q: [], merge: 'багатосторінковий TIFF', note: 'Для друку, сканів і архівів: без втрат, 8 або 16 біт, прозорість, багато сторінок в одному файлі. Файли великі; стиснення LZW чи Deflate зменшує їх без втрат.',
      options: [
        { key: 'compression', type: 'select', label: 'Стиснення', def: 'lzw', hint: 'Усі варіанти без втрат якості. LZW найсумісніший, Deflate найменший, PackBits швидкий і простий, «Без стиснення» читається будь-чим.', choices: [['lzw', 'LZW'], ['deflate', 'Deflate (ZIP)'], ['packbits', 'PackBits'], ['none', 'Без стиснення']] },
        { key: 'depth', type: 'select', label: 'Глибина кольору', def: '8', hint: '8 біт на канал підходить майже всім. 16 біт потрібні лише деяким програмам друку; вихідні пікселі в браузері 8-бітні, тож файл буде вдвічі більший без виграшу в точності.', choices: [['8', '8 біт'], ['16', '16 біт']] },
        { key: 'gray', type: 'check', label: 'Чорно-білий (сірий)', def: false, hint: 'Зберегти лише яскравість, без кольору: файл у три рази менший' },
        { key: 'alpha', type: 'check', label: 'Зберігати прозорість', def: true, hint: 'Якщо вимкнути, прозорі місця заповняться кольором фону' },
        { key: 'multi', type: 'check', label: 'Усі фото в один файл (сторінки)', def: false, merge: true, hint: 'Замість окремих файлів у ZIP зібрати всі фото в один багатосторінковий TIFF; сторінки йдуть у порядку на полотні' }
      ] },
    bmp: { label: 'BMP', mime: 'image/bmp', ext: 'bmp', codec: 'bmp', alpha: true, alphaOf: function (o) { return o.depth === '32'; }, lossy: false, q: [], note: 'Простий нестиснений формат Windows. Файли великі. 32 біти зберігають прозорість, 24 біти ні, 8 біт це сірий.',
      options: [{ key: 'depth', type: 'select', label: 'Глибина', def: '24', hint: '24 біти: звичайні кольори без прозорості. 32 біти: з прозорістю. 8 біт: лише відтінки сірого', choices: [['24', '24 біти (без прозорості)'], ['32', '32 біти (з прозорістю)'], ['8', '8 біт (сірий)']] }] },
    ico: { label: 'ICO', mime: 'image/x-icon', ext: 'ico', codec: 'ico', alpha: true, lossy: false, q: [], note: 'Значок Windows і сайтів (favicon): кілька розмірів в одному файлі, з прозорістю. Найбільший розмір 256 px; для кількох розмірів фото вписується в квадрат.',
      options: [{ key: 'sizes', type: 'select', label: 'Набір розмірів', def: 'std', hint: 'Скільки розмірів покласти в один значок. Розміри більші за саме фото пропускаються', choices: [['std', 'Стандартний (256…16)'], ['web', 'Для сайту (48, 32, 16)'], ['win', 'Windows (256…16)'], ['single', 'Один розмір (як фото, до 256)']] }] },
    tga: { label: 'TGA', mime: 'image/x-tga', ext: 'tga', codec: 'tga', alpha: true, lossy: false, q: [], note: 'Targa: формат ігор і 3D-програм, без втрат, з прозорістю; за бажанням стиснутий RLE.',
      options: [
        { key: 'alpha', type: 'check', label: 'Зберігати прозорість', def: true, hint: 'Якщо вимкнути, прозорі місця заповняться кольором фону (24 біти)' },
        { key: 'rle', type: 'check', label: 'Стиснення RLE', def: true, hint: 'Простий стиск без втрат: дає виграш на картинках з однотонними ділянками' }
      ] },
    pnm: { label: 'PNM', mime: 'image/x-portable-anymap', ext: 'ppm', extFn: function (o) { return o.variant || 'ppm'; }, codec: 'pnm', alpha: true, alphaOf: function (o) { return o.variant === 'pam'; }, lossy: false, q: [], note: 'Дуже простий нестиснений формат для обробки програмами (PPM, PGM, PBM, PAM).',
      options: [{ key: 'variant', type: 'select', label: 'Різновид', def: 'ppm', hint: 'PPM: кольорове. PGM: сіре. PBM: чорно-біле (кожен піксель 0 або 1). PAM: кольорове з прозорістю', choices: [['ppm', 'PPM (колір)'], ['pgm', 'PGM (сірий)'], ['pbm', 'PBM (чорно-білий)'], ['pam', 'PAM (з прозорістю)']] }] },
    pcx: { label: 'PCX', mime: 'image/x-pcx', ext: 'pcx', codec: 'pcx', alpha: false, lossy: false, q: [], note: 'Старий формат (DOS, Paintbrush), з простим RLE-стисненням, без прозорості.',
      options: [{ key: 'mode', type: 'select', label: 'Режим', def: 'rgb', hint: 'Повний колір (24 біти) або 256 відтінків сірого', choices: [['rgb', 'Колір (24 біти)'], ['gray', 'Сірий (8 біт)']] }] },
    qoi: { label: 'QOI', mime: 'image/qoi', ext: 'qoi', codec: 'qoi', alpha: true, lossy: false, q: [], note: 'Сучасний простий формат без втрат: пишеться й читається дуже швидко, файли менші за нестиснені, але більші за PNG.',
      options: [{ key: 'alpha', type: 'check', label: 'Зберігати прозорість', def: true, hint: 'Якщо вимкнути, прозорі місця заповняться кольором фону' }] },
    dds: { label: 'DDS', mime: 'image/vnd-ms.dds', ext: 'dds', codec: 'dds', alpha: true, lossy: false, q: [], note: 'Текстури для ігор (DirectX). DXT1/DXT5 стискають із втратою якості для відеокарти, «Без стиснення» точне.',
      options: [
        { key: 'format', type: 'select', label: 'Формат текстури', def: 'dxt5', hint: 'DXT5: стиснення з плавною прозорістю. DXT1: найменше, прозорість лише «є/немає». Без стиснення: точно, але файл у кілька разів більший', choices: [['dxt5', 'DXT5 (BC3)'], ['dxt1', 'DXT1 (BC1)'], ['bgra', 'Без стиснення (BGRA)']] },
        { key: 'mips', type: 'check', label: 'Мип-рівні', def: false, hint: 'Додати зменшені копії текстури для малювання на відстані (файл більший на третину)' }
      ] },
    hdr: { label: 'HDR', mime: 'image/vnd.radiance', ext: 'hdr', codec: 'hdr', alpha: false, lossy: false, q: [], note: 'Radiance RGBE: формат для дробових яркостей. Із 8-бітного фото виходить звичайна картинка в цьому контейнері; точність у темних місцях трохи менша.' },
    exr: { label: 'EXR', mime: 'image/x-exr', ext: 'exr', codec: 'exr', alpha: true, lossy: false, q: [], note: 'OpenEXR: лінійні дробові значення (кіно, 3D). Із 8-бітного фото значення переводяться в лінійні. Half (16 біт) вдвічі менший за float (32 біти).',
      options: [
        { key: 'type', type: 'select', label: 'Точність', def: 'half', hint: 'Half: 16 біт на канал (стандарт); Float: 32 біти, файл удвічі більший', choices: [['half', 'Half (16 біт)'], ['float', 'Float (32 біти)']] },
        { key: 'compression', type: 'select', label: 'Стиснення', def: 'zip', hint: 'ZIP: найменший файл без втрат. RLE простіший. Без стиснення: найбільший', choices: [['zip', 'ZIP'], ['rle', 'RLE'], ['none', 'Без стиснення']] },
        { key: 'alpha', type: 'check', label: 'Зберігати прозорість', def: true, hint: 'Якщо вимкнути, прозорі місця заповняться кольором фону' }
      ] },
    psd: { label: 'PSD', mime: 'image/vnd.adobe.photoshop', ext: 'psd', codec: 'psd', alpha: true, lossy: false, q: [], note: 'Документ Photoshop: одне зображення (з шаром, якщо є прозорість), 8 біт, RGB. Відкривається в Photoshop, GIMP, Krita.',
      options: [{ key: 'alpha', type: 'check', label: 'Зберігати прозорість', def: true, hint: 'Якщо вимкнути, прозорі місця заповняться кольором фону' }] }
  };

  // Чи зберігає формат прозорість із цими налаштуваннями.
  function alphaOf(fmt, o) {
    var F = FORMATS[fmt]; if (!F || !F.alpha) return false;
    if (F.alphaOf) return !!F.alphaOf(o || {});
    return (o || {}).alpha !== false;
  }
  function extFor(fmt, o) { var F = FORMATS[fmt]; return F.extFn ? F.extFn(o || {}) : F.ext; }

  // Налаштування формату: значення за замовчуванням і перевірка прийнятого (з JSON чи localStorage).
  function optDefaults(fmt) { var o = {}; ((FORMATS[fmt] && FORMATS[fmt].options) || []).forEach(function (d) { o[d.key] = d.def; }); return o; }
  function cleanOpts(fmt, src) {
    var o = optDefaults(fmt); if (!src || typeof src !== 'object') return o;
    ((FORMATS[fmt] && FORMATS[fmt].options) || []).forEach(function (d) {
      var v = src[d.key]; if (v === undefined) return;
      if (d.type === 'check') o[d.key] = !!v;
      else if (d.type === 'num') { v = +v; if (isFinite(v)) o[d.key] = Math.min(d.max, Math.max(d.min, Math.round(v))); }
      else if (d.type === 'select' && d.choices.some(function (c) { return c[0] === String(v); })) o[d.key] = String(v);
    });
    return o;
  }

  // Пропорції: ключ, підпис, відношення ширина/висота (0 = оригінал, -1 = своя).
  var RATIOS = [
    ['orig', 'Оригінал', 0], ['1:1', '1:1 квадрат', 1], ['4:3', '4:3', 4 / 3], ['3:2', '3:2', 3 / 2], ['16:9', '16:9', 16 / 9], ['21:9', '21:9', 21 / 9],
    ['3:4', '3:4', 3 / 4], ['2:3', '2:3', 2 / 3], ['4:5', '4:5', 4 / 5], ['9:16', '9:16', 9 / 16], ['custom', 'Своя пропорція', -1]
  ];

  var DEFAULTS = { fmt: 'webp', q: { webp: 80, jpeg: 82, avif: 55, jxl: 75 }, maxKB: 0, bg: '#ffffff', ratio: 'orig', ca: 16, cb: 9, w: 1920, maxSide: 0, noUp: true, suffix: '-web', opt: {} };

  // Розширення, які конвертер приймає на вхід (разом із тим, що браузер читає сам).
  var INPUT_EXTS = ['jpg', 'jpeg', 'jpe', 'jfif', 'png', 'apng', 'webp', 'avif', 'gif', 'bmp', 'dib', 'ico', 'cur', 'tif', 'tiff', 'jxl', 'heic', 'heif', 'hif', 'svg', 'tga', 'icb', 'vda', 'vst', 'ppm', 'pgm', 'pbm', 'pnm', 'pam', 'pfm', 'pcx', 'qoi', 'dds', 'hdr', 'exr', 'psd', 'psb',
    'cr2', 'cr3', 'crw', 'nef', 'nrw', 'arw', 'sr2', 'srf', 'raf', 'orf', 'rw2', 'pef', 'dng', 'srw', '3fr', 'erf', 'kdc', 'mrw', 'x3f', 'rwl', 'iiq'];
  function isImageName(name) { var m = /\.([^.\/\\]+)$/.exec(String(name || '')); return !!m && INPUT_EXTS.indexOf(m[1].toLowerCase()) >= 0; }

  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }

  // Відношення ширина/висота рамки для фото з пропорцією a.
  function frameAspect(s, a) {
    if (s.ratio === 'orig') return a;
    if (s.ratio === 'custom') return clamp((+s.ca || 1) / (+s.cb || 1), 0.05, 20);
    for (var i = 0; i < RATIOS.length; i++) if (RATIOS[i][0] === s.ratio) return RATIOS[i][2];
    return a;
  }

  // Кадр: фото a=iw/ih у рамці r (cover), наближення z>=1, зсув fx,fy у 0..1. Повертає видиму частку (vw,vh) і прямокутник у пікселях джерела.
  function cropRect(iw, ih, r, z, fx, fy) {
    var a = iw / ih, vw, vh;
    z = Math.max(1, z || 1);
    if (a > r) { vw = r / a / z; vh = 1 / z; } else { vw = 1 / z; vh = a / r / z; }
    var left = (1 - vw) * clamp(fx, 0, 1), top = (1 - vh) * clamp(fy, 0, 1);
    return { vw: vw, vh: vh, left: left, top: top, sx: left * iw, sy: top * ih, sw: vw * iw, sh: vh * ih };
  }

  // Розмір результату. Оригінал: довга сторона обмежена maxSide (0 = без зміни). Інакше: ширина s.w, висота за пропорцією.
  // noUp не дає збільшувати: якщо кадр менший за потрібне, результат зменшується до кадру.
  function outSize(s, r, sw, sh) {
    var w, h, f;
    if (s.ratio === 'orig') {
      f = 1;
      if (s.maxSide > 0) { f = s.maxSide / Math.max(sw, sh); if (s.noUp) f = Math.min(1, f); }
      w = sw * f; h = sh * f;
    } else {
      w = s.w; h = s.w / r;
      if (s.noUp) { f = Math.min(1, sw / w, sh / h); w *= f; h *= f; }
    }
    return { w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)) };
  }

  // Зв'язані поля: з однієї сторони другу за пропорцією r.
  function heightFor(w, r) { return Math.max(1, Math.round(w / r)); }
  function widthFor(h, r) { return Math.max(1, Math.round(h * r)); }

  // Ім'я результату: назва без розширення + суфікс + нове розширення; повтори отримують (2), (3)…; used — об'єкт-лічильник імен.
  function outName(name, suffix, ext, used) {
    var base = String(name).replace(/\.[^.\/\\]+$/, '').replace(/[\\\/:*?"<>|]+/g, '_') || 'image';
    var n = base + (suffix || ''), full = n + '.' + ext, k = 1, low = full.toLowerCase();
    while (used[low]) { k++; full = n + ' (' + k + ').' + ext; low = full.toLowerCase(); }
    used[low] = 1;
    return full;
  }

  function fmtBytes(b) {
    if (b < 1024) return Math.round(b) + ' Б';
    if (b < 1048576) return (b / 1024).toFixed(b < 10240 ? 1 : 0) + ' КБ';
    if (b < 1073741824) return (b / 1048576).toFixed(1) + ' МБ';
    return (b / 1073741824).toFixed(2) + ' ГБ';
  }

  // Економія у відсотках (додатне = менше за оригінал).
  function saving(before, after) { return before > 0 ? Math.round((1 - after / before) * 100) : 0; }

  root.ConvertCore = { alphaOf: alphaOf, extFor: extFor, INPUT_EXTS: INPUT_EXTS, isImageName: isImageName, optDefaults: optDefaults, cleanOpts: cleanOpts, FORMATS: FORMATS, RATIOS: RATIOS, DEFAULTS: DEFAULTS, clamp: clamp, frameAspect: frameAspect, cropRect: cropRect, outSize: outSize, heightFor: heightFor, widthFor: widthFor, outName: outName, fmtBytes: fmtBytes, saving: saving };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.ConvertCore;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
