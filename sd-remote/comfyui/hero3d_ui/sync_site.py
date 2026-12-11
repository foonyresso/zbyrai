#!/usr/bin/env python3
"""Збирає сторінку /sd для ComfyUI з файлів сайту (sd-remote): ті самі вкладки, черга, скасування, заборонені теги.
Запуск:  python sync_site.py            (бере свіжий main із GitHub)
         python sync_site.py <папка sd-remote>   (бере файли з локальної копії репозиторію)
Результат: папка sd/ поруч, плюс свіжий sd_worker.py (код тегера й метаданих LoRA). Свої зміни: local/local.js і local/local.css."""
import os
import re
import shutil
import sys
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = "https://raw.githubusercontent.com/foonyresso/zbyrai/main/sd-remote/"
EXTRA = ("data/danbooru.txt", "data/e621.txt")

# (що було на сайті, що стало, обов'язково). Не знайдено обов'язкове — сайт змінився, патч треба оновити.
PATCHES = {
    "index.html": [
        ("<title>Віддалений SD</title>", "<title>Картинки ComfyUI</title>", True),
        ('<link rel="stylesheet" href="./style.css">', '<link rel="stylesheet" href="./style.css">\n<link rel="stylesheet" href="./local.css">', True),
        ('<div class="brand">Віддалений <span>SD</span></div>', '<div class="brand">Картинки <span>ComfyUI</span></div>', True),
        ('id="steps" min="2" max="12"', 'id="steps" min="2" max="60"', True),   # ComfyUI без обмеження сайту в 12 кроків
        ("</body>", '<script src="./local.js"></script>\n</body>', True),
        ("Завантажити вибрану модель у відеокарту наперед", "Завантажити вибрану модель у пам’ять наперед", False),
        ("Вивантажити модель тегера з відеокарти, щоб звільнити пам’ять для генерації", "Вивантажити модель тегера, щоб звільнити пам’ять", False),
        ("Вивантажити з GPU", "Вивантажити", False),
    ],
    "tagger.js": [   # тегер тут працює на процесорі, не у відеокарті
        ("Модель у відеокарті: ", "Модель у пам’яті: ", False),
        ("У GPU інша модель: ", "У пам’яті інша модель: ", False),
        ("● у GPU", "● у пам’яті", False),
        ("Завантажую модель у відеокарту…", "Завантажую модель у пам’ять…", False),
        ("Модель вивантажено, відеопам’ять звільнено.", "Модель вивантажено, пам’ять звільнено.", False),
        (" + ' · дані воркера ' + age + ' с тому',", " + '',", False),
    ],
}


def patch(name, text):
    """Застосовує PATCHES[name]. Повертає (новий текст, список обов'язкових замін, яких не знайшлося)."""
    missing = []
    for old, new, required in PATCHES.get(name, ()):
        if old in text:
            text = text.replace(old, new, 1)
        elif required:
            missing.append(old)
    return text, missing


def site_files(index_html):
    names = re.findall(r'(?:src|href)="\./([^"]+)"', index_html)
    return sorted({n for n in names if not n.startswith("local.")} | set(EXTRA))


def fetch(source, name):
    if source:
        with open(os.path.join(source, name), "rb") as f:
            return f.read()
    req = urllib.request.Request(RAW + name, headers={"User-Agent": "zbyrai-comfyui-sync/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def sync(source=None, target=HERE):
    out = os.path.join(target, "sd")
    index = fetch(source, "index.html").decode("utf-8")
    names = ["index.html"] + site_files(index)
    staging = out + ".new"
    shutil.rmtree(staging, ignore_errors=True)
    for name in names:
        data = fetch(source, name)
        if name in PATCHES:
            text, missing = patch(name, data.decode("utf-8"))
            if missing:
                raise SystemExit("Сайт змінився, патч для %s не знайшов: %s" % (name, missing[0][:60]))
            data = text.encode("utf-8")
        os.makedirs(os.path.dirname(os.path.join(staging, name)), exist_ok=True)
        with open(os.path.join(staging, name), "wb") as f:
            f.write(data)
    for name in ("local.js", "local.css"):
        shutil.copy(os.path.join(target, "local", name), os.path.join(staging, name))
    shutil.rmtree(out, ignore_errors=True)
    os.replace(staging, out)
    with open(os.path.join(target, "sd_worker.py"), "wb") as f:
        f.write(fetch(source, "worker/sd_worker.py"))
    return len(names)


if __name__ == "__main__":
    print("Готово: %d файлів сайту у %s" % (sync(sys.argv[1] if len(sys.argv) > 1 else None), os.path.join(HERE, "sd")))
