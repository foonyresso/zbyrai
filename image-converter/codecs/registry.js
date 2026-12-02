// Кодеки: реєстр форматів, яких браузер не вміє читати/писати сам. Визначає кодек за початком файлу й розширенням, викликає читання/запис.
// Кодеки-«глобали» (TiffCodec, …) підключаються окремими скриптами; список SCRIPTS однаковий для сторінки (index.html), воркера й тестів.
(function (root) {
  // Метадані: global (ім'я об'єкта кодека), exts (розширення), mime, scripts (які файли потрібні), sniff(u) — перевірка підпису за початком файлу (до 4 КБ), extOnly — визначати лише за розширенням, first — перевіряти раніше за підпис інших.
  var RAW_EXTS = ['cr2', 'cr3', 'crw', 'nef', 'nrw', 'arw', 'sr2', 'srf', 'raf', 'orf', 'rw2', 'pef', 'dng', 'srw', '3fr', 'erf', 'kdc', 'mrw', 'x3f', 'rwl', 'iiq'];
  function str(u, s, n) { var o = ''; for (var i = 0; i < n && s + i < u.length; i++) o += String.fromCharCode(u[s + i]); return o; }
  function find(u, text, from, to) { var t = text.split('').map(function (c) { return c.charCodeAt(0); }); for (var i = from; i < Math.min(to, u.length - t.length); i++) { var ok = true; for (var j = 0; j < t.length; j++) if (u[i + j] !== t[j]) { ok = false; break; } if (ok) return i; } return -1; }
  var HEIC_BRANDS = ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs'];
  var META = {
    raw: { global: 'RawCodec', label: 'RAW (превʼю)', exts: RAW_EXTS, extOnly: true, first: true, scripts: ['codecs/tiff.js', 'codecs/raw.js'] },
    tiff: { global: 'TiffCodec', label: 'TIFF', exts: ['tif', 'tiff'], mime: 'image/tiff', scripts: ['codecs/inflate.js', 'codecs/tiff.js'],
      sniff: function (u) { return (u[0] === 0x49 && u[1] === 0x49 && (u[2] === 42 || u[2] === 43) && u[3] === 0) || (u[0] === 0x4d && u[1] === 0x4d && u[2] === 0 && (u[3] === 42 || u[3] === 43)); } },
    png: { global: 'PngCodec', label: 'APNG', exts: ['png', 'apng'], mime: 'image/png', scripts: ['codecs/inflate.js', 'codecs/png.js'],
      sniff: function (u) { if (u[0] !== 137 || u[1] !== 80 || u[2] !== 78 || u[3] !== 71) return false; var a = find(u, 'acTL', 8, 4096), d = find(u, 'IDAT', 8, 4096); return a > 0 && (d < 0 || a < d); } },
    gif: { global: 'GifCodec', label: 'GIF', exts: ['gif'], mime: 'image/gif', scripts: ['codecs/gif.js'], sniff: function (u) { return u[0] === 71 && u[1] === 73 && u[2] === 70 && u[3] === 56; } },
    bmp: { global: 'BmpCodec', label: 'BMP', exts: ['bmp', 'dib'], mime: 'image/bmp', scripts: ['codecs/bmp.js'],
      sniff: function (u) { return u[0] === 0x42 && u[1] === 0x4d && [12, 40, 52, 56, 64, 108, 124].indexOf(u[14] | (u[15] << 8)) >= 0 && u[15] === 0 && u[16] === 0; } },
    ico: { global: 'IcoCodec', label: 'ICO', exts: ['ico', 'cur'], mime: 'image/x-icon', scripts: ['codecs/inflate.js', 'codecs/pixels.js', 'codecs/png.js', 'codecs/bmp.js', 'codecs/ico.js'],
      sniff: function (u) { return u[0] === 0 && u[1] === 0 && (u[2] === 1 || u[2] === 2) && u[3] === 0 && (u[4] | (u[5] << 8)) > 0; } },
    tga: { global: 'TgaCodec', label: 'TGA', exts: ['tga', 'icb', 'vda', 'vst'], extOnly: true, mime: 'image/x-tga', scripts: ['codecs/tga.js'] },
    pnm: { global: 'PnmCodec', label: 'PNM', exts: ['ppm', 'pgm', 'pbm', 'pnm', 'pam', 'pfm'], mime: 'image/x-portable-anymap', scripts: ['codecs/pnm.js'],
      sniff: function (u) { return u[0] === 80 && ('1234567fF'.indexOf(String.fromCharCode(u[1])) >= 0) && (u[2] === 10 || u[2] === 13 || u[2] === 32 || u[2] === 9); } },
    pcx: { global: 'PcxCodec', label: 'PCX', exts: ['pcx'], mime: 'image/x-pcx', scripts: ['codecs/pcx.js'],
      sniff: function (u) { return u[0] === 10 && [0, 2, 3, 4, 5].indexOf(u[1]) >= 0 && u[2] === 1 && [1, 2, 4, 8].indexOf(u[3]) >= 0 && u[64] === 0; } },
    qoi: { global: 'QoiCodec', label: 'QOI', exts: ['qoi'], mime: 'image/qoi', scripts: ['codecs/qoi.js'], sniff: function (u) { return str(u, 0, 4) === 'qoif'; } },
    dds: { global: 'DdsCodec', label: 'DDS', exts: ['dds'], mime: 'image/vnd-ms.dds', scripts: ['codecs/pixels.js', 'codecs/dds.js'], sniff: function (u) { return str(u, 0, 4) === 'DDS '; } },
    hdr: { global: 'HdrCodec', label: 'HDR', exts: ['hdr'], mime: 'image/vnd.radiance', scripts: ['codecs/pixels.js', 'codecs/hdr.js'], sniff: function (u) { return str(u, 0, 2) === '#?'; } },
    exr: { global: 'ExrCodec', label: 'EXR', exts: ['exr'], mime: 'image/x-exr', scripts: ['codecs/inflate.js', 'codecs/pixels.js', 'codecs/exr.js'], sniff: function (u) { return u[0] === 0x76 && u[1] === 0x2f && u[2] === 0x31 && u[3] === 0x01; } },
    psd: { global: 'PsdCodec', label: 'PSD', exts: ['psd', 'psb'], mime: 'image/vnd.adobe.photoshop', scripts: ['codecs/inflate.js', 'codecs/psd.js'], sniff: function (u) { return str(u, 0, 4) === '8BPS'; } },
    jxl: { global: 'JxlCodec', label: 'JPEG XL', exts: ['jxl'], mime: 'image/jxl', scripts: ['codecs/wasmload.js', 'codecs/jxl.js'],
      sniff: function (u) { return (u[0] === 0xff && u[1] === 0x0a) || (u[0] === 0 && u[1] === 0 && u[2] === 0 && u[3] === 0x0c && str(u, 4, 4) === 'JXL '); } },
    heic: { global: 'HeicCodec', label: 'HEIC', exts: ['heic', 'heif', 'hif'], mime: 'image/heic', scripts: ['codecs/wasmload.js', 'codecs/heic.js'],
      sniff: function (u) { if (str(u, 4, 4) !== 'ftyp') return false; var brand = str(u, 8, 4); if (HEIC_BRANDS.indexOf(brand) >= 0) return true; if (brand !== 'mif1' && brand !== 'msf1') return false; var n = (u[0] << 24 | u[1] << 16 | u[2] << 8 | u[3]) >>> 0; for (var i = 16; i + 4 <= Math.min(n, 64); i += 4) if (HEIC_BRANDS.indexOf(str(u, i, 4)) >= 0) return true; return false; } },
    // лише запис (немає читання): запасні кодувальники для браузерів без підтримки
    avifenc: { global: 'AvifEncCodec', label: 'AVIF (запасний)', mime: 'image/avif', scripts: ['codecs/wasmload.js', 'codecs/avifenc.js'] },
    webpenc: { global: 'WebpEncCodec', label: 'WebP (запасний)', mime: 'image/webp', scripts: ['codecs/wasmload.js', 'codecs/webpenc.js'] }
  };
  var ORDER = ['raw', 'tiff', 'png', 'gif', 'bmp', 'ico', 'tga', 'pnm', 'pcx', 'qoi', 'dds', 'hdr', 'exr', 'psd', 'jxl', 'heic'];

  function allScripts() {
    var out = [];
    Object.keys(META).forEach(function (id) { (META[id].scripts || []).forEach(function (s) { if (out.indexOf(s) < 0) out.push(s); }); });
    return out;
  }
  function ext(name) { var m = /\.([^.\/\\]+)$/.exec(String(name || '')); return m ? m[1].toLowerCase() : ''; }

  // Визначає кодек: за підписом, потім за розширенням. Повертає id або null (тоді файл читає сам браузер).
  async function identify(file) {
    var head = new Uint8Array(await file.slice(0, 4096).arrayBuffer()), i, id, e = ext(file.name);
    for (i = 0; i < ORDER.length; i++) { id = ORDER[i]; if (META[id].first && META[id].exts.indexOf(e) >= 0) return id; }
    for (i = 0; i < ORDER.length; i++) { id = ORDER[i]; if (META[id].sniff && META[id].sniff(head)) return id; }
    for (i = 0; i < ORDER.length; i++) { id = ORDER[i]; if (META[id].extOnly && META[id].exts.indexOf(e) >= 0) return id; }
    return null;
  }

  var loaded = {};
  // Підвантажує скрипти кодека (для lazy-кодеків). У воркері importScripts, на сторінці тег script.
  function ensure(id) {
    var m = META[id], scripts = (m && m.scripts) || [];
    if (root[m.global]) return Promise.resolve(root[m.global]);
    if (typeof importScripts === 'function') { scripts.forEach(function (s) { if (!loaded[s]) { importScripts(root.ConvertCodecs.base + s); loaded[s] = 1; } }); return Promise.resolve(root[m.global]); }
    return Promise.all(scripts.map(function (s) {
      if (loaded[s]) return loaded[s];
      return loaded[s] = new Promise(function (res, rej) { var el = document.createElement('script'); el.src = root.ConvertCodecs.base + s; el.onload = res; el.onerror = function () { rej(new Error('Не вдалося завантажити кодек ' + s)); }; document.head.appendChild(el); });
    })).then(function () { return root[m.global]; });
  }

  // Читає файл кодеком: повертає {width,height,data,pages,srcWidth,srcHeight}. opts: {page, maxSide}.
  async function decode(id, file, opts) {
    var C = await ensure(id), buf = new Uint8Array(await file.arrayBuffer());
    return await C.decode(buf, opts || {});
  }
  // Кодує пікселі {width,height,data} у Blob. opts — налаштування формату (див. FORMATS[..].options).
  async function encode(id, img, opts) {
    var C = await ensure(id), out = await C.encode(img, opts || {});
    return new Blob([out], { type: META[id].mime });
  }
  // Склеює кілька результатів encode() в один багатосторінковий/анімований файл.
  async function merge(id, blobs, opts) {
    var C = await ensure(id), arr = [];
    for (var i = 0; i < blobs.length; i++) arr.push(new Uint8Array(await blobs[i].arrayBuffer()));
    return new Blob([await C.merge(arr, opts || {})], { type: META[id].mime });
  }

  root.ConvertCodecs = { META: META, ORDER: ORDER, SCRIPTS: allScripts(), base: './', identify: identify, ensure: ensure, decode: decode, encode: encode, merge: merge, ext: ext };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.ConvertCodecs;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
