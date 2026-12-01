# Для розробки SD (для генерації картинок НЕ читати)

Що тут: службові матеріали. Генерації вони не потрібні; проєкт для картинок читає лише `../sd-image/SKILL.md`. Публічний вхід на сайті: `/llms.txt` у корені.

- `FOR-SD-PROJECT.md`: архітектура (сайт → черга D1 → воркер → Forge), параметри, доступ, слабкі місця й ідеї.
- Встановлення skill локально: `cp -r docs/claude-skill-sdxl/sd-image ~/.claude/skills/`, `SD_KEY` у `~/.bashrc`. У хмарних сесіях `~/.claude` нема: клади в `.claude/skills/sd-image/` репозиторію, `SD_KEY` у секрети середовища, хост `zbyrai.pages.dev` у дозволені.
- Джерела скрипта: `sd-remote/tools/sd_generate.py` і копія `sd-image/sd_generate.py` (оновлюй обидва). Перевірка: `--dry-run`.
- Від власника потрібно: окремий акаунт для нейронки в `/sd-remote/admin.html` (`sd-remote/README.md`, п. 4), ПК із Forge (`--api`) і воркером увімкнений.
