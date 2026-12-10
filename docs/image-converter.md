# Конвертер зображень: формати й кодеки

Апскейл (збільшення) описаний окремо: [image-upscaler.md](image-upscaler.md).

Що тут: карта кодеків конвертера (`image-converter/codecs/`), як додати формат, джерела й ліцензії.

## Як це влаштовано
- Те, що браузер читає й пише сам (JPEG, PNG, WebP, AVIF, GIF/BMP/ICO на вхід), іде через `createImageBitmap` і `canvas.toBlob` (`convert-render.js`).
- Решта форматів: кодеки в `codecs/`. Піксель скрізь `{width, height, data: Uint8ClampedArray RGBA}` (без попереднього множення). Кодек експортує `decode(u8, {page, maxSide})`, `encode(img, opts)`, за потреби `merge([u8…], opts)`.
- `codecs/registry.js`: метадані (підпис, розширення, mime, скрипти) і виклики `identify / decode / encode / merge`. Список скриптів `ConvertCodecs.SCRIPTS` однаковий для воркера (`importScripts`) і тестів; на сторінці ті самі файли підключені в `index.html`.
- Мініатюри теж робить воркер (`kind: 'thumb'`): великі файли читаються зменшено, без повної копії; багатосторінкові файли розкладаються на окремі фото «ім'я (стор. N)».
- Налаштування формату описані в `convert-core.js` (`FORMATS[..].options`), інтерфейс їх малює сам; значення в JSON/localStorage: `opt[формат]`.

## Файли кодеків
| Файл | Що |
|---|---|
| `codecs/registry.js` | метадані форматів, `identify / decode / encode / merge`, `SCRIPTS` |
| `codecs/inflate.js` | синхронна розпаковка deflate/zlib (власний код) |
| `codecs/pixels.js` | спільне: зміна розміру, вписування, пошук прозорості, тонмапінг |
| `codecs/tiff.js`, `png.js` (з APNG), `gif.js`, `bmp.js`, `ico.js`, `tga.js`, `pnm.js`, `pcx.js`, `qoi.js`, `dds.js`, `hdr.js`, `exr.js`, `psd.js` | власні кодеки (читання й запис) |
| `codecs/raw.js` | RAW камер: лише вбудований JPEG-прев'ю (великий), орієнтація з контейнера |
| `codecs/wasmload.js` | ліниве завантаження wasm з `codecs/vendor/` |
| `codecs/jxl.js`, `avifenc.js`, `webpenc.js` | JPEG XL (читання й запис), AVIF і WebP запис там, де браузер сам не вміє |
| `codecs/heic.js` | HEIC/HEIF лише читання (libheif) |
| `codecs/vendor/` | wasm-бібліотеки з ліцензіями; джерела й версії в `vendor/README.md` |

## Формати: що вміє
| Формат | Читання | Запис | Примітки |
|---|---|---|---|
| WebP, AVIF, JPEG, PNG | браузер | браузер (WebP/AVIF: wasm, якщо браузер не вміє) | анімований WebP/AVIF читається першим кадром |
| APNG | так, усі кадри | так, склеювання кадрів («усі фото в один файл») | |
| GIF | усі кадри | палітра до 256 кольорів, дізеринг, 1-бітна прозорість, анімація | |
| TIFF | див. нижче | див. нижче | багатосторінковий |
| BMP | 1–32 біти, RLE, маски | 24/32 біти | |
| ICO | усі розміри окремими фото | набори розмірів; PNG від 128 px, менші BMP | |
| TGA, PCX, QOI | так | так | |
| PNM (PPM/PGM/PBM/PAM, PFM) | так | PPM/PGM/PBM/PAM | файли великі (без стиснення) |
| DDS | BC1–BC5, без стиснення, частина DX10 | BGRA, DXT1, DXT5 ± мип-рівні | BC6H/BC7 не читаються |
| HDR (Radiance) | так, з тонмапінгом | так | |
| EXR | без стиснення/RLE/ZIPS/ZIP, half/float | half/float, ZIP/RLE/без | PIZ/PXR24/B44/DWA і плитки не читаються |
| PSD/PSB | плоский склеєний образ | RGB(A), один шар | шари не розбираються |
| JPEG XL | wasm | wasm | |
| HEIC/HEIF | libheif (wasm) | ні | перевірено на одному зібраному зразку; HEVC під патентами |
| RAW (CR2, NEF, ARW, DNG…) | лише вбудований JPEG-прев'ю | ні | не повний прояв RAW |
| SVG | розтеризація на головному потоці (довга сторона ≥2048, до 8192) | ні | |

## Ліцензії й джерела
Власні кодеки написані з відкритих специфікацій. Wasm-файли в `codecs/vendor/`: jSquash (Apache-2.0: libjxl BSD-3, libavif/aom BSD-2, libwebp BSD-3) і libheif/libde265 (LGPL-3.0, окремі файли, які можна замінити). Деталі й версії: `codecs/vendor/README.md`. Ключів чи мережі не потрібно, усе лежить у репозиторії; вантажиться лише в разі потреби формату.

## TIFF
- Читання: класичний і BigTIFF, II/MM, смуги й плитки, багато сторінок, стиснення без/LZW/PackBits/Deflate, предиктор 2, глибина 1–32 біти (ціле й дробове, дробове обрізається в 0..1), сірий, RGB, палітра, CMYK (просте перетворення без профілю), прозорість (звичайна й попередньо помножена), орієнтація, планарний режим.
- Не читається (помилка з поясненням): JPEG/JPEG 2000/ZSTD/LZMA/CCITT усередині TIFF, YCbCr і Lab, предиктор 3, зворотний порядок бітів.
- Запис: 8 або 16 біт (вихід браузера 8-бітний, 16 біт лише для сумісності), сірий/RGB, прозорість, LZW/Deflate/PackBits/без, багато сторінок. Пам'ять: файл читається цілим (`arrayBuffer`), ліміт зображення 400 Мпікс.
- Перевірено на libtiff (ImageMagick, PIL): тести `image-converter/test/tiff.test.js`, еталони в `test/fixtures/`.

## Тести
`node image-converter/test/codecs.test.js`: читання за еталонами ImageMagick/PIL/ffmpeg (`test/fixtures/codecs/*.ref`), запис і читання назад для кожного кодека. wasm-формати перевірені лише в браузері (Playwright).
