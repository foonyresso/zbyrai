# vendor: сторонні бібліотеки Telegram-стікерів

Що тут: обгортка ffmpeg.wasm, та сама, що у Відео редакторі. Нічого не змінено.

| Що | Версія | Ліцензія | Звідки |
|---|---|---|---|
| `ffmpeg/*.js` (клас `FFmpeg`, воркер) | `@ffmpeg/ffmpeg` 0.12.15 | MIT (проєкт ffmpegwasm) | https://www.npmjs.com/package/@ffmpeg/ffmpeg |
| `ffmpeg-core.js` + `ffmpeg-core.wasm` (не в репозиторії, ≈32 МБ) | `@ffmpeg/core` 0.12.10 | GPL-2.0-or-later (збірка FFmpeg з libvpx тощо) | CDN `cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm/` (запасний `unpkg.com`); браузер користувача вантажить без змін |

Воркер мусить бути з того ж походження, тому обгортка лежить тут окремою копією (інструмент не залежить від інших папок). Оновлення: змінити `CORE_VERSION` у `tg-engine.js` і замінити `ffmpeg/*.js`.
