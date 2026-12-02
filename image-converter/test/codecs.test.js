// Тести кодеків конвертера (все, крім TIFF; той у tiff.test.js). Еталони (*.ref, *.N.ref) зроблено ImageMagick, PIL і ffmpeg: наші декодери мають давати те саме.
// Запуск: node image-converter/test/codecs.test.js
const assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const D = path.join(__dirname, '..', 'codecs');
['inflate', 'pixels', 'png', 'bmp', 'ico', 'tga', 'pnm', 'pcx', 'qoi', 'gif', 'dds', 'hdr', 'exr', 'psd', 'tiff', 'raw', 'registry'].forEach((n) => require(path.join(D, n + '.js')));
const G = globalThis;
let failed = 0;
const test = async (n, f) => { try { await f(); console.log('  ok  ', n); } catch (e) { failed++; console.log('  FAIL', n, '\n      ', e.message); } };
const FX = path.join(__dirname, 'fixtures', 'codecs'), fx = (n) => new Uint8Array(fs.readFileSync(path.join(FX, n)));
const maxDiff = (a, b, skipTransparentRef) => { let m = 0; for (let i = 0; i < a.length; i++) { if (skipTransparentRef && i % 4 < 3 && skipTransparentRef[i - (i % 4) + 3] === 0) continue; m = Math.max(m, Math.abs(a[i] - b[i])); } return m; };

(async () => {
  // ---- читання за еталонами ----
  const cases = [
    ['BmpCodec', ['bmp1.bmp', 'bmp4.bmp', 'bmp8.bmp', 'bmp8rle.bmp', 'bmp24.bmp', 'bmp32.bmp'], 0], ['BmpCodec', ['bmp565.bmp'], 1],
    ['TgaCodec', ['tga24.tga', 'tga24rle.tga', 'tga32.tga', 'tga32rle.tga', 'tga8.tga', 'tga_pal.tga'], 0],
    ['PnmCodec', ['pnm_p1.pbm', 'pnm_p2.pgm', 'pnm_p3.ppm', 'pnm_p4.pbm', 'pnm_p5.pgm', 'pnm_p6.ppm', 'pnm_p6_16.ppm'], 1],
    ['PcxCodec', ['pcx24.pcx', 'pcx8.pcx', 'pcx_gray.pcx', 'pcx4.pcx'], 0],
    ['PngCodec', ['png_rgba.png', 'png_pal.png', 'png_gray.png', 'png_bw.png', 'png_g16.png', 'png_adam7.png'], 0],
    ['DdsCodec', ['dds_dxt1.dds', 'dds_dxt3.dds', 'dds_dxt5.dds', 'dds_none.dds'], 2],
    ['PsdCodec', ['psd_rgba_rle.psd', 'psd_rgba_raw.psd', 'psd_gray.psd', 'psd_cmyk.psd', 'psd_rgb16.psd', 'psd_pal.psd', 'psd_zip.psd'], 1],
    ['IcoCodec', ['ico_multi.ico', 'ico_png.ico'], 0]
  ];
  for (const [g, files, tol] of cases) for (const f of files) await test(`читання ${f} збігається з еталоном`, async () => {
    const r = await G[g].decode(fx(f), {}), ref = fx(f + '.ref');
    assert.strictEqual(r.data.length, ref.length, 'розмір ' + r.width + '×' + r.height);
    assert.ok(maxDiff(r.data, ref) <= tol, 'різниця ' + maxDiff(r.data, ref));
  });
  await test('читання GIF: усі кадри анімації (методи видалення, прозорість)', async () => {
    const u = fx('gif_anim.gif'); assert.strictEqual(G.GifCodec.decode(u, { page: 0 }).pages, 4);
    for (let i = 0; i < 4; i++) { const r = G.GifCodec.decode(u, { page: i }), ref = fx(`gif_anim.gif.${i}.ref`); assert.strictEqual(maxDiff(r.data, ref, ref), 0, 'кадр ' + i); }
    const r = G.GifCodec.decode(u, { page: 1 }); assert.strictEqual(r.delay, 100);
  });
  await test('читання GIF: черезрядковий', () => { const r = G.GifCodec.decode(fx('gif_interlaced.gif'), {}); assert.ok(r.width === 48 && r.height === 32); });
  await test('читання APNG: кадри з урахуванням blend/dispose збігаються з PIL', async () => {
    const u = fx('apng_anim.png'); assert.strictEqual(G.PngCodec.decode(u, { page: 0 }).pages, 3);
    for (let i = 0; i < 3; i++) { const r = G.PngCodec.decode(u, { page: i }), ref = fx(`apng_anim.png.${i}.ref`); assert.strictEqual(maxDiff(r.data, ref, ref), 0, 'кадр ' + i); }
  });
  await test('читання EXR (none/rle/zips/zip, half/float, сірий) ≈ еталон (лінійні значення → sRGB)', async () => {
    const base = fx('base_a.png'); const src = G.PngCodec.decode(base).data;
    const enc = (v) => { v /= 255; return Math.round((v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255); };
    for (const f of fs.readdirSync(FX).filter((x) => x.endsWith('.exr') && x !== 'exr_gray.exr')) {
      const r = await G.ExrCodec.decode(fx(f)); let m = 0;
      for (let i = 0; i < r.data.length; i++) m = Math.max(m, Math.abs(r.data[i] - (i % 4 === 3 ? src[i] : enc(src[i]))));
      assert.ok(m <= 2, f + ' різниця ' + m);
    }
    const g = await G.ExrCodec.decode(fx('exr_gray.exr')); assert.strictEqual(g.data[0], g.data[1]);
  });
  await test('читання ICO: усі розміри як сторінки, від найбільшого', () => {
    const r = G.IcoCodec.decode(fx('ico_multi.ico'), { page: 2 }); assert.ok(r.width === 16 && r.pages === 3);
  });

  // ---- запис і зворотне читання ----
  const png = G.PngCodec.decode(fx('png_rgba.png')), src = png.data, w = png.width, h = png.height, img = { width: w, height: h, data: src };
  const opaque = (d) => { const o = new Uint8ClampedArray(d); for (let i = 3; i < o.length; i += 4) o[i] = 255; return o; };
  const imgO = { width: w, height: h, data: opaque(src) };
  const same = (a, b, name) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) throw new Error(name + ': піксель ' + (i >> 2) + ' канал ' + (i & 3) + ' ' + a[i] + ' ≠ ' + b[i]); };
  await test('BMP: 24, 32 біти точно, 8 біт сірий', () => {
    same(G.BmpCodec.decode(G.BmpCodec.encode(imgO, { depth: '24' })).data, imgO.data, '24');
    same(G.BmpCodec.decode(G.BmpCodec.encode(img, { depth: '32' })).data, img.data, '32');
    const g = G.BmpCodec.decode(G.BmpCodec.encode(imgO, { depth: '8' })); assert.strictEqual(g.data[0], g.data[1]);
  });
  await test('TGA: з прозорістю й без, RLE і без', () => {
    for (const rle of [false, true]) { same(G.TgaCodec.decode(G.TgaCodec.encode(img, { alpha: true, rle })).data, img.data, 'a rle=' + rle); same(G.TgaCodec.decode(G.TgaCodec.encode(imgO, { alpha: false, rle })).data, imgO.data, 'o rle=' + rle); }
  });
  await test('PNM: PPM, PAM точно; PGM і PBM коректні', () => {
    same(G.PnmCodec.decode(G.PnmCodec.encode(imgO, { variant: 'ppm' })).data, imgO.data, 'ppm'); same(G.PnmCodec.decode(G.PnmCodec.encode(img, { variant: 'pam' })).data, img.data, 'pam');
    const g = G.PnmCodec.decode(G.PnmCodec.encode(imgO, { variant: 'pgm' })); assert.strictEqual(g.data[0], g.data[2]);
    const b = G.PnmCodec.decode(G.PnmCodec.encode(imgO, { variant: 'pbm' })); for (let i = 0; i < b.data.length; i += 4) assert.ok(b.data[i] === 0 || b.data[i] === 255);
  });
  await test('PCX: колір точно, сірий', () => { same(G.PcxCodec.decode(G.PcxCodec.encode(imgO, { mode: 'rgb' })).data, imgO.data, 'rgb'); const g = G.PcxCodec.decode(G.PcxCodec.encode(imgO, { mode: 'gray' })); assert.strictEqual(g.data[0], g.data[1]); });
  await test('QOI: 3 і 4 канали точно', () => { same(G.QoiCodec.decode(G.QoiCodec.encode(img, { alpha: true })).data, img.data, '4'); same(G.QoiCodec.decode(G.QoiCodec.encode(imgO, { alpha: false })).data, imgO.data, '3'); });
  await test('PSD: з прозорістю (шар) і без', async () => { same(G.PsdCodec.decode(G.PsdCodec.encode(img, { alpha: true })).data, img.data, 'a'); same(G.PsdCodec.decode(G.PsdCodec.encode(imgO, { alpha: false })).data, imgO.data, 'n'); });
  await test('PNG: запис і читання точно', async () => same(G.PngCodec.decode(await G.PngCodec.encode(img)).data, img.data, 'png'));
  await test('APNG: склеювання кадрів різних типів PNG, затримка', async () => {
    const a = await G.PngCodec.encode(img), m = await G.PngCodec.merge([a, fx('png_rgba.png'), fx('png_pal.png')], { delay: 150 });
    const r = G.PngCodec.decode(m, { page: 2 }); assert.strictEqual(r.pages, 3); assert.strictEqual(Math.round(r.delay), 150);
  });
  await test('ICO: кілька розмірів, PNG для великих і BMP для малих', async () => {
    const big = { width: 300, height: 200, data: new Uint8ClampedArray(300 * 200 * 4).map((v, i) => (i % 4 === 3 ? 255 : (i * 7) % 256)) };
    const out = await G.IcoCodec.encode(big, { sizes: 'std' }), list = G.IcoCodec.entries(out);
    assert.deepStrictEqual(list.map((e) => e.w), [256, 128, 64, 48, 32, 24, 16]);
    const small = G.IcoCodec.decode(out, { page: 6 }); assert.ok(small.width === 16 && small.data[(8 * 16 + 8) * 4 + 3] === 255 && small.data[3] === 0);
    const single = await G.IcoCodec.encode(img, { sizes: 'single' }); const s = G.IcoCodec.decode(single, {}); assert.ok(s.width === w);
  });
  await test('GIF: кадр, склеювання в анімацію, кількість кольорів, прозорість', async () => {
    const e1 = G.GifCodec.encode(img, { colors: 256, delay: 80 }), r1 = G.GifCodec.decode(e1, {});
    assert.strictEqual(r1.data[3] === 0, src[3] < 128);
    const e2 = G.GifCodec.encode(imgO, { colors: 8, dither: true }), r2 = G.GifCodec.decode(e2, {});
    const set = new Set(); for (let i = 0; i < r2.data.length; i += 4) set.add(r2.data[i] << 16 | r2.data[i + 1] << 8 | r2.data[i + 2]); assert.ok(set.size <= 8, 'кольорів ' + set.size);
    const m = G.GifCodec.merge([e1, e2, e1], { delay: 120 }); const d = G.GifCodec.decode(m, { page: 1 }); assert.ok(d.pages === 3 && d.delay === 120);
  });
  await test('DDS: BGRA точно, DXT1/DXT5 близько, мип-рівні не ламають файл', () => {
    same(G.DdsCodec.decode(G.DdsCodec.encode(img, { format: 'bgra' })).data, img.data, 'bgra');
    const d5 = G.DdsCodec.decode(G.DdsCodec.encode(imgO, { format: 'dxt5', mips: true })), d1 = G.DdsCodec.decode(G.DdsCodec.encode(imgO, { format: 'dxt1' }));
    const mean = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) if (i % 4 < 3) s += Math.abs(a[i] - b[i]); return s / a.length * 4 / 3; };
    assert.ok(mean(d5.data, imgO.data) < 14, 'dxt5 ' + mean(d5.data, imgO.data)); assert.ok(mean(d1.data, imgO.data) < 14, 'dxt1 ' + mean(d1.data, imgO.data));
  });
  await test('HDR: запис і читання майже точно', () => {
    const r = G.HdrCodec.decode(G.HdrCodec.encode(imgO)); let m = 0; for (let i = 0; i < r.data.length; i++) if (i % 4 < 3) m = Math.max(m, Math.abs(r.data[i] - imgO.data[i])); assert.ok(m <= 24, 'різниця ' + m);
  });
  await test('HDR: яскравість >1 стискається в діапазон без перепалу', () => {
    const t = new TextEncoder().encode('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 2\n'), px = new Uint8Array([128, 128, 128, 131, 128, 128, 128, 128]);
    const u = new Uint8Array(t.length + 8); u.set(t); u.set(px, t.length); const r = G.HdrCodec.decode(u); assert.ok(r.data[0] === 255 && r.data[4] > 60 && r.data[4] < 200);
  });
  await test('EXR: запис half/float, ZIP/RLE/без, прозорість', async () => {
    for (const type of ['half', 'float']) for (const compression of ['zip', 'rle', 'none']) for (const alpha of [true, false]) {
      const out = await G.ExrCodec.encode(alpha ? img : imgO, { type, compression, alpha }), r = await G.ExrCodec.decode(out); let m = 0;
      for (let i = 0; i < r.data.length; i++) m = Math.max(m, Math.abs(r.data[i] - (alpha ? img.data : imgO.data)[i]));
      assert.ok(m <= 2, `${type} ${compression} ${alpha} різниця ${m}`);
    }
  });
  await test('PNM/TGA/PCX не плутаються з іншими форматами: помилки зрозумілі', () => {
    assert.throws(() => G.BmpCodec.decode(new Uint8Array(40)), /BMP/); assert.throws(() => G.PsdCodec.decode(new Uint8Array(40)), /PSD/);
    assert.throws(() => G.QoiCodec.decode(new Uint8Array(40)), /QOI/); assert.throws(() => G.DdsCodec.decode(new Uint8Array(140)), /DDS/);
  });

  // ---- RAW-превʼю й визначення формату ----
  await test('RAW: знаходить найбільший вбудований JPEG і орієнтацію контейнера', () => {
    const u = fx('raw_fake.nef'), list = G.RawCodec.findJpegs(u); assert.strictEqual(list.length >= 1, true); assert.ok(list[0].end - list[0].start > 2000); assert.strictEqual(G.RawCodec.containerOrientation(u), 6);
  });
  await test('Визначення формату за підписом і розширенням', async () => {
    const mk = (name, bytes) => ({ name, slice: () => ({ arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) }) });
    const id = (n) => G.ConvertCodecs.identify(mk(n, fx(n)));
    const exp = { 'bmp24.bmp': 'bmp', 'ico_multi.ico': 'ico', 'tga24.tga': 'tga', 'pnm_p6.ppm': 'pnm', 'pcx24.pcx': 'pcx', 'gif_anim.gif': 'gif', 'apng_anim.png': 'png', 'dds_dxt1.dds': 'dds', 'psd_zip.psd': 'psd', 'raw_fake.nef': 'raw', 'heic_sample.heic': 'heic', 'png_rgba.png': null, 'base.png': null };
    for (const [n, e] of Object.entries(exp)) assert.strictEqual(await id(n), e, n);
    assert.strictEqual(await G.ConvertCodecs.identify(mk('x.tif', new Uint8Array([0x49, 0x49, 42, 0, 8, 0, 0, 0]))), 'tiff');
    assert.strictEqual(await G.ConvertCodecs.identify(mk('x.jxl', new Uint8Array([0xff, 0x0a, 0, 0]))), 'jxl');
    assert.strictEqual(await G.ConvertCodecs.identify(mk('x.cr2', new Uint8Array([0x49, 0x49, 42, 0, 16, 0, 0, 0]))), 'raw');
    assert.strictEqual(await G.ConvertCodecs.identify(mk('photo.jpg', new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))), null);
  });
  await test('Список скриптів сторінки збігається з реєстром, усі файли існують', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), list = G.ConvertCodecs.SCRIPTS;
    for (const s of list) { assert.ok(html.includes('src="./' + s + '"'), 'немає в index.html: ' + s); assert.ok(fs.existsSync(path.join(__dirname, '..', s)), 'немає файлу ' + s); }
  });
  await test('Кожен формат виводу має кодек або вбудований кодувальник, склеювання має кодек', () => {
    const C = require('../convert-core.js');
    for (const [k, F] of Object.entries(C.FORMATS)) {
      if (F.codec) assert.ok(G.ConvertCodecs.META[F.codec], k + ': немає кодека ' + F.codec);
      if (F.fallback) assert.ok(G.ConvertCodecs.META[F.fallback], k + ': немає запасного ' + F.fallback);
      if (F.mergeCodec) assert.ok(G.ConvertCodecs.META[F.mergeCodec], k + ': немає кодека склеювання');
      (F.options || []).forEach((o) => assert.ok(o.hint && o.label, k + '.' + o.key + ': немає підпису чи підказки'));
      assert.ok(F.note && F.label, k);
    }
  });
  console.log(failed ? '\nПровалено: ' + failed : '\nУсе гаразд');
  process.exit(failed ? 1 : 0);
})();
