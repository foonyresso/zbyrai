#!/usr/bin/env python3
"""Ставить (і оновлює) вузол hero3d_ui у ComfyUI: сторінки /sd (усі вкладки сайту) і /3d, задачі з сайту без Forge.
Запуск:  python install.py <папка ComfyUI> [--models | --download]
  --models    лише перевіряє моделі 3D (код виходу 2, якщо щось можна докачати)
  --download  докачує відсутні моделі TRELLIS.2 з huggingface.co (з продовженням, якщо обірвалось)
Що робить: копіює код вузла в <ComfyUI>\\custom_nodes\\hero3d_ui, збирає сторінку /sd із файлів сайту (sync_site.py) і,
якщо там ще нема worker.json, бере сайт і токен із worker.json Forge поруч (Packages\\forge-neo). Свої файли (worker.json,
sd_model.json, lora_cache.json, face_yolov8n.torchscript) не перезаписує."""
import json
import os
import shutil
import sys
import urllib.request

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


HF = "https://huggingface.co/Comfy-Org/TRELLIS.2/resolve/main/"
# Вузли TRELLIS.2 вбудовані в ComfyUI з версії 0.34, окремі custom nodes не потрібні: потрібні лише файли моделей.
# (файл, папка в Matrix\\Models, посилання, розмір). Без посилання: лише повідомляємо.
MODELS = [
    ("trellis_2_int8_convrot.safetensors", os.path.join("DiffusionModels", "trellis2"), HF + "diffusion_models/trellis_2_int8_convrot.safetensors", "5,3 ГБ"),
    ("trellis_2_shape_vae_bf16.safetensors", "VAE", HF + "vae/trellis_2_shape_vae_bf16.safetensors", "1,1 ГБ"),
    ("trellis_2_texture_vae_bf16.safetensors", "VAE", HF + "vae/trellis_2_texture_vae_bf16.safetensors", "0,9 ГБ"),
    ("dino_v3_L_naf_fp32.safetensors", "ClipVision", None, "1,2 ГБ"),
    ("birefnet.safetensors", "BackgroundRemoval", None, "0,4 ГБ"),
]
MIN_VERSION = (0, 34)


def model_dirs(comfy):
    """Де шукати моделі: Matrix\\Models (поруч із Packages) і ComfyUI\\models."""
    root = os.path.dirname(os.path.dirname(os.path.abspath(comfy)))
    return [d for d in (os.path.join(root, "Models"), os.path.join(comfy, "models")) if os.path.isdir(d)]


def has_model(dirs, name):
    name = name.lower()
    for base in dirs:
        for _, _, files in os.walk(base):
            if any(f.lower() == name for f in files):
                return True
    return False


def comfy_version(comfy):
    try:
        with open(os.path.join(comfy, "comfyui_version.py"), encoding="utf-8") as f:
            text = f.read()
        import re
        m = re.search(r'__version__\s*=\s*"(\d+)\.(\d+)', text)
        return (int(m.group(1)), int(m.group(2))) if m else None
    except OSError:
        return None


def missing_models(comfy):
    dirs = model_dirs(comfy)
    return [m for m in MODELS if not has_model(dirs, m[0])]


def target_path(comfy, model):
    dirs = model_dirs(comfy)
    base = dirs[0] if dirs else os.path.join(comfy, "models")
    return os.path.join(base, model[1], model[0])


def report_models(comfy):
    """Друкує, чого не вистачає для 3D. Повертає, чи є що докачати."""
    version = comfy_version(comfy)
    if version and version < MIN_VERSION:
        print("ComfyUI %d.%d старий: вузли TRELLIS.2 є з версії 0.34. Онови ComfyUI в Stability Matrix." % version)
    lost = missing_models(comfy)
    for m in lost:
        print("Нема моделі 3D: %s (%s)" % (m[0], m[3]))
        print("   куди покласти: %s" % target_path(comfy, m))
        print("   звідки: %s" % (m[2] or "https://huggingface.co/Comfy-Org/TRELLIS.2 (папки vae, clip_vision, background_removal)"))
    return any(m[2] for m in lost)


def download(url, dest):
    """Качає у dest.part і продовжує обірване; готовий файл перейменовує."""
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    part = dest + ".part"
    have = os.path.getsize(part) if os.path.isfile(part) else 0
    req = urllib.request.Request(url, headers={"User-Agent": "zbyrai-install", **({"Range": "bytes=%d-" % have} if have else {})})
    with urllib.request.urlopen(req, timeout=60) as r:
        if have and r.status != 206:
            have = 0
        total = have + int(r.headers.get("Content-Length") or 0)
        with open(part, "ab" if have else "wb") as f:
            done, last = have, 0
            while True:
                chunk = r.read(1 << 20)
                if not chunk:
                    break
                f.write(chunk)
                done += len(chunk)
                if total and done * 100 // total >= last + 5:
                    last = done * 100 // total
                    print("   %d%% (%d з %d МБ)" % (last, done >> 20, total >> 20), flush=True)
    if total and os.path.getsize(part) != total:
        raise OSError("файл докачано не повністю, запусти ще раз")
    os.replace(part, dest)


def download_missing(comfy):
    for m in missing_models(comfy):
        if not m[2]:
            continue
        dest = target_path(comfy, m)
        print("Качаю %s (%s) у %s" % (m[0], m[3], dest), flush=True)
        try:
            download(m[2], dest)
        except Exception as e:
            print("Не вийшло: %s. Запусти ще раз (докачає з місця зупинки) або скачай вручну: %s" % (e, m[2]))
            return False
    print("Готово. У ComfyUI натисни R (або перезапусти його).")
    return True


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
    comfy = os.path.abspath(sys.argv[1])
    if "--models" in sys.argv:
        sys.exit(2 if report_models(comfy) else 0)
    if "--download" in sys.argv:
        sys.exit(0 if download_missing(comfy) else 1)
    target, count, migrated, face = install(comfy)
    print("Вузол оновлено: %s (файлів сайту: %d)" % (target, count))
    if migrated:
        print("Токен сайту взято з worker.json Forge: задачі з сайту тепер виконує ComfyUI. Старий воркер Forge вимкни.")
    if not face:
        print("Нема face_yolov8n.torchscript (виправлення облич): запусти make_face_model.py, див. README.")
    if report_models(comfy):
        print("Докачати моделі 3D: python install.py <папка ComfyUI> --download (або через Запуск_SD_і_3D.bat).")
