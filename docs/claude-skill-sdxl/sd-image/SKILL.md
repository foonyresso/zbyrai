---
name: sd-image
description: Генерація й правка картинок (обкладинки, портрети, арти) через Stable Diffusion на ПК користувача (сайт «Віддалений SD»). Читай, коли потрібна картинка. Скрипт sd_generate.py не відкривай.
---

# Картинки через SD користувача
Скрипт `sd_generate.py` (лише Python 3) шле запит на `zbyrai.pages.dev` (не Stability AI), ПК користувача генерує, скрипт зберігає WebP. Картинки в чат не надсилай. Потрібні `SD_KEY=логін:пароль` (не друкуй, не коміть) і дозволений хост `zbyrai.pages.dev` (інакше 403).

## Запуск
`python3 .claude/skills/sd-image/sd_generate.py --prompt "<промпт>" --out img/a.webp --ratio 3:4 --long 1216`
Оновити skill і скрипт: `python3 .claude/skills/sd-image/sd_generate.py --update` (беруться з сайту).
- `--ratio 1:1|2:3|3:4|4:5|5:7|9:16|9:21` (типово 9:16), `--landscape`, `--long` 640–1536 кратно 64, `--seed N`, `--dry-run` (показати запит без відправки; зроби перед першою генерацією).
- `--no-adetailer` без облич; `--upscale` (типово 1.65, 1 = вимкнути); `--quality 90-100` (WebP, типово 95; розширення в `--out` стає `.webp`; PNG конвертується через Pillow).
- LoRA й базовий негатив скрипт додає сам (у виводі рядок `LoRA: <lora:…>`). Свій негатив: `--negative-add "…"`. Не вживай `--no-lora`, `--negative` без прохання користувача.
- Після «Готово … (seed N, id X)» іде «Перевірка метаданих Forge»; попередження (немає LoRA, негативного, ADetailer, Hires) не ігноруй, скажи користувачу.
- Коди виходу: 0 готово; 2 ПК вимкнений (повтори один запит, потім скажи користувачу, не вигадуй); 3 помилка входу/генерації (перевір SD_KEY); 4 таймаут.
- **Лише по одному запиту** (30–60 с): паралельні втрачаються. Готове не перегенеровуй без прохання. Зберігай промпт і seed.

## Промпт: жива мова + теги
Англійською, теги Danbooru малими літерами, пробіли замість `_`, без ваг, дужок, слів-похвал, якісних тегів (`masterpiece`), імен персонажів/художників, заперечень (`no bangs`; виняток `no humans`). `<lora:…>` не писати. Без тексту на картинці, один персонаж на кадр.

Формат: 3–5 простих речень (хто, що робить, де, яке світло), порожній рядок, потім 6 блоків тегів, кожен одним рядком, між ними порожній рядок; усього 40–70 тегів. Теги підкреслюють важливе (риси, одяг, поза, зброя, світло); ключове (волосся, очі, роги, крила) підсилюй 1–2 близькими тегами.
1. Персонаж: `1girl, solo`, особливості, волосся (довжина, чубок, колір), очі, вираз, тіло (`slender, thin arms`, розмір грудей, якщо видно).
2. Носимі аксесуари. 3. Одяг: кожна деталь з кольором і кроєм.
4. Поза й дія (конкретно: сидить, нахилилась, тримає; не просто «standing, looking at viewer»), ракурс, кадр (`upper body`, `cowboy shot`, `full body`).
5. Фон: багато загальних тегів (місце, поверхні, простір), без дрібниць і без людей. Без людей: `scenery, no humans`.
6. Світло й 3–5 тегів колірної гами.
Не тегуй невидиме (спина без очей, портрет без ніг), без суперечностей і повторів; поза й одяг із завдання. Негативи: не-ельфам `--negative-add "pointy ears, elf, elf ears, long ears"`; обкладинкам ще `text, letters, words, title, caption`; юним `sfw, safe` у промпті й `--negative-add "nsfw, explicit, nude, sexual, suggestive"`. Багаторядковий промпт: `--prompt "$(cat prompt.txt)"`.

Приклад:
```
An adult elf woman with long silver hair and green eyes sits on a mossy log and turns to look at the viewer, smiling gently. She wears a white and green dress and a leaf hair ornament. Warm sunlight comes through the trees.

1girl, solo, elf, pointy ears, long silver hair, blunt bangs, green eyes, gentle smile, medium breasts, slender, thin arms.

leaf hair ornament.

white dress, green dress, sleeveless dress, long skirt, green sash.

sitting on log, turning head, looking at viewer, hand on knee, three-quarter view, upper body.

forest, trees, grass, nature, blurry background.

dappled sunlight, soft light, warm light, green theme.
```

## Правка готової картинки
`python3 .claude/skills/sd-image/sd_generate.py --inpaint <id|файл> --box x,y,w,h --denoise 0.5 --prompt "<теги того, що має бути в ділянці + ключові теги персонажа>" --out new.webp` або `… --facefix <id|файл> --prompt "<теги персонажа>"` (лише обличчя). Джерело: id з «Готово» (на сервері лишається 40 останніх, до 7 днів) або файл (до ~1 МБ).
- Область: `--box x,y,w,h` чи `--circle cx,cy,r` у пікселях вихідної картинки, або `--mask файл.png` (біле = перемалювати). Відкрий картинку й задай координати із запасом; `--padding` 64, `--blur` 8, `--proc` 1024.
- `--denoise`: вираз обличчя 0.4–0.6; поза руки, зброя 0.6–0.8; підтяжка деталей 0.2–0.35. Починай з меншого, той самий `--seed`.
- Перевір результат, перегенеровуй лише невдалу область.

## Ігрові ассети
Прозорого фону SD не дає: скрипт віддає картинку без альфа-каналу (WebP RGB). Прозорість і вирізання роби окремо:
- У промпті: `simple background, white background` (або однотонний колір, якого нема на предметі), `full body`, один предмет/персонаж, без тіней на фоні (`no shadow`), без обрізання по краях.
- Вирізання фону: інструмент сайту «Чистильник спрайтів» (`https://zbyrai.pages.dev/sprite-cleaner/`, у браузері, ручний; логіку в `sprite-cleaner/sprite-core.js` можна запускати в Node). Автоматичної команди для нейронки в скрипті поки нема: скажи користувачу, що фон треба прибрати там.
- Спрайт-листи SD не гарантує (кадри не вирівняні): генеруй кадри окремо з тим самим `--seed` і змінюй лише позу.
