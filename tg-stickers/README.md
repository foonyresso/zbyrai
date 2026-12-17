# Telegram-стікери

Конструктор паку стікерів для Telegram у браузері: відео й картинки → WebM VP9 (≤3 с, 512 px, ≤256 КБ) і PNG/WebP (≤512 КБ), цикл (пінг-понг, кросфейд, пошук петлі), трекер, обводка, текст, видалення фону, ZIP паку. Детально: [../docs/tg-stickers.md](../docs/tg-stickers.md).

Запуск: відкрити через http(s) (`python3 -m http.server` у корені репозиторію → `/tg-stickers/`). Тести логіки: `node tg-stickers/test/tg.test.js`. Ключі localStorage: `tg_` (`tg_pack`, `tg_panel`).
