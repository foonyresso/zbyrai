# Skill «sd-image» для Claude Code

Що тут: готовий глобальний skill, щоб будь-який проєкт у Claude Code вмів генерувати картинки через SD користувача («Віддалений SD», `sd-remote/`) і знав, як писати промпти. Скрипт тут дублює `sd-remote/tools/sd_generate.py` (оновлюй обидва).

Публічний вхід на сайті: `https://zbyrai.pages.dev/llms.txt`. Почни з [START.md](START.md). Простий варіант для будь-якого проєкту: [CONNECT.md](CONNECT.md). Опис для проєкту, що розвиває SD: [FOR-SD-PROJECT.md](FOR-SD-PROJECT.md).

## Встановлення (один раз на машину)
```
git clone https://github.com/foonyresso/zbyrai.git   # або git pull
mkdir -p ~/.claude/skills && cp -r zbyrai/docs/claude-skill-sdxl/sd-image ~/.claude/skills/
export SD_KEY='логін:пароль'      # додай у ~/.bashrc / ~/.zshrc
```
Для хмарних сесій Claude Code: додай `SD_KEY` у секрети середовища, а skill поклади в `.claude/skills/sd-image/` потрібного репозиторію (там немає вашого `~`).

## Перевірка
`python3 ~/.claude/skills/sd-image/sd_generate.py --prompt "1girl, castle" --out /tmp/t.webp --dry-run`

## Потрібно від користувача
- Окремий акаунт для нейронки в `/sd-remote/admin.html` (див. `sd-remote/README.md`, п. 4).
- ПК із Forge і воркером має бути ввімкнений (інакше код виходу 2).
