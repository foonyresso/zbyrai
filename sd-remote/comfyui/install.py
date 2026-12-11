#!/usr/bin/env python3
"""Ставить (і оновлює) вузол hero3d_ui у ComfyUI: сторінки /sd (усі вкладки сайту) і /3d, задачі з сайту без Forge.
Запуск:  python install.py <папка ComfyUI>
Що робить: копіює код вузла в <ComfyUI>\\custom_nodes\\hero3d_ui, збирає сторінку /sd із файлів сайту (sync_site.py) і,
якщо там ще нема worker.json, бере сайт і токен із worker.json Forge поруч (Packages\\forge-neo). Свої файли (worker.json,
sd_model.json, lora_cache.json, face_yolov8n.torchscript) не перезаписує."""
import json
import os
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
NODE = os.path.join(HERE, "hero3d_ui")
KEEP = ("worker.json", "sd_model.json", "lora_cache.json", "face_yolov8n.torchscript")


def copy_node(target):
    for root, dirs, files in os.walk(NODE):
        dirs[:] = [d for d in dirs if d not in ("__pycache__", "sd")]
        dest = os.path.join(target, os.path.relpath(root, NODE))
        os.makedirs(dest, exist_ok=True)
        for name in files:
            if name not in KEEP:
                shutil.copy(os.path.join(root, name), os.path.join(dest, name))


def migrate_token(comfy, target):
    """Токен сайту з worker.json Forge (Packages\\forge-neo) -> worker.json вузла. Ніщо більше не переноситься."""
    mine = os.path.join(target, "worker.json")
    old = os.path.join(os.path.dirname(os.path.abspath(comfy)), "forge-neo", "worker.json")
    if os.path.isfile(mine) or not os.path.isfile(old):
        return False
    with open(old, encoding="utf-8") as f:
        data = json.load(f)
    keep = {k: data[k] for k in ("site", "token") if data.get(k)}
    if not keep.get("token"):
        return False
    with open(mine, "w", encoding="utf-8") as f:
        json.dump(keep, f, ensure_ascii=False, indent=2)
    return True


def install(comfy):
    target = os.path.join(comfy, "custom_nodes", "hero3d_ui")
    copy_node(target)
    sys.path.insert(0, NODE)
    import sync_site
    count = sync_site.sync(os.path.dirname(HERE), target)   # sd-remote цього ж репозиторію
    return target, count, migrate_token(comfy, target), os.path.isfile(os.path.join(target, "face_yolov8n.torchscript"))


if __name__ == "__main__":
    if len(sys.argv) < 2 or not os.path.isdir(os.path.join(sys.argv[1], "custom_nodes")):
        sys.exit(__doc__)
    target, count, migrated, face = install(os.path.abspath(sys.argv[1]))
    print("Вузол оновлено: %s (файлів сайту: %d)" % (target, count))
    if migrated:
        print("Токен сайту взято з worker.json Forge: задачі з сайту тепер виконує ComfyUI. Старий воркер Forge вимкни.")
    if not face:
        print("Нема face_yolov8n.torchscript (виправлення облич): запусти make_face_model.py, див. README.")
