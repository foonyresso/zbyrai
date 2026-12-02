# Сторонні бібліотеки (wasm) конвертера зображень

Що тут: локальні копії готових wasm-кодеків (без CDN і ключів). Вантажаться лише коли формат потрібен. Власні кодеки сайту лежать у `codecs/*.js` (не вендорні).

| Папка | Що | Версія / джерело | Ліцензія | Де використовується |
|---|---|---|---|---|
| `jxl/` | JPEG XL (читання й запис), libjxl у wasm | npm `@jsquash/jxl` 1.3.0 (github.com/jamsinclair/jSquash), libjxl github.com/libjxl/libjxl | обгортка Apache-2.0, libjxl BSD-3-Clause | `codecs/jxl.js` |
| `avif/` | запасний кодувальник AVIF (для браузерів без AVIF у `canvas`), libavif + aom у wasm | npm `@jsquash/avif` 2.1.1, libavif 1.0.1 (github.com/AOMediaCodec/libavif) | обгортка Apache-2.0, libavif BSD-2-Clause, aom BSD-2-Clause + патентна ліцензія AOMedia | `codecs/avifenc.js` |
| `webp/` | запасний кодувальник WebP (Safari), libwebp у wasm | npm `@jsquash/webp` 1.5.0, libwebp 1.0.2 (github.com/webmproject/libwebp) | обгортка Apache-2.0, libwebp BSD-3-Clause | `codecs/webpenc.js` |
| `heif/` | HEIC/HEIF (лише читання), libheif + libde265 у wasm | npm `libheif-js` 1.23.5 (github.com/catdad-experiments/libheif-js), libheif github.com/strukturag/libheif | **LGPL-3.0** (libheif, libde265); текст у `heif/LICENSE-LGPL-3.0` | `codecs/heic.js` |

Примітки:
- Файли взято з npm без змін (з `@jsquash/*` лише потрібні варіанти без багатопотокових збірок, щоб працювало без спеціальних заголовків сервера).
- LGPL (HEIC): `libheif.js` і `libheif.wasm` лежать окремими файлами й підключаються лише під час виконання, тому їх можна замінити власною збіркою з вихідного коду libheif. Код сайту з ними не зливається.
- HEVC (кодек усередині HEIC) може бути запатентований у деяких країнах; це відповідальність того, хто вмикає читання HEIC. Щоб прибрати підтримку, видаліть `heif/` і запис `heic` у `codecs/registry.js`.
- Оновлення: `npm pack <пакет>@<версія>`, замінити файли, оновити версію в цій таблиці й `docs/image-converter.md`.
