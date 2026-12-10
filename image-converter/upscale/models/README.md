# Що тут: моделі нейромереж апскейлера (формат TensorFlow.js)

Конвертовані з офіційних PyTorch-ваг авторами пакета `@plotdb/upscaler` 0.0.5 (npm, ISC; самі ваги зберігають ліцензію оригіналу), ваги у float16. Фіксований вхід 64×64, вихід 128/256. Вхід і вихід у межах 0..1.

| Каталог | Оригінал | Ліцензія |
|---|---|---|
| `realesrgan/general_fast-64` | realesr-general-x4v3 разом із realesr-general-wdn-x4v3 (усереднення 0,5/0,5: помірне шумозаглушення), ×4 | BSD-3-Clause, `realesrgan/LICENSE` (Xintao Wang, 2021) |
| `realesrgan/anime_fast-64` | realesr-animevideov3, ×4 | BSD-3-Clause, `realesrgan/LICENSE` |
| `realcugan/2x-{no-denoise,conservative,denoise1x,denoise2x,denoise3x}-64` | Real-CUGAN up2x-latest-*, ×2 | MIT, `realcugan/LICENSE` (bilibili, 2022) |
| `realcugan/4x-{no-denoise,conservative,denoise3x}-64` | Real-CUGAN up4x-latest-*, ×4 | MIT, `realcugan/LICENSE` |

Джерела: https://github.com/xinntao/Real-ESRGAN, https://github.com/bilibili/ailab/tree/main/Real-CUGAN, https://www.npmjs.com/package/@plotdb/upscaler. Важка модель RRDN (`@upscalerjs/esrgan-thick` 1.0.0, MIT, на основі idealo ISR, Apache-2.0) у репозиторії не лежить: вантажиться з CDN jsDelivr при виборі варіанта й кешується (див. `docs/image-upscaler.md`).
