#!/usr/bin/env python3
"""Ставить (і оновлює) вузол hero3d_ui у ComfyUI: сторінки /sd (усі вкладки сайту) і /3d, задачі з сайту без Forge.
Запуск:  python install.py <папка ComfyUI> [--models | --download]
  --models    лише перевіряє моделі 3D (код виходу 2, якщо щось можна докачати)
  --download  докачує відсутні моделі TRELLIS.2 з huggingface.co (з продовженням, якщо обірвалось)
  --refine-check  перевіряє «Доробити модель» (Direct3D-V3), код виходу 2, якщо її можна встановити
  --refine    ставить Direct3D-V3 (вузли, окреме середовище Python 3.13 з torch, моделі INT8, близько 12 ГБ)
Що робить: копіює код вузла в <ComfyUI>\\custom_nodes\\hero3d_ui, збирає сторінку /sd із файлів сайту (sync_site.py) і,
якщо там ще нема worker.json, бере сайт і токен із worker.json Forge поруч (Packages\\forge-neo). Свої файли (worker.json,
sd_model.json, lora_cache.json, face_yolov8n.torchscript) не перезаписує."""
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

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
    ("trellis_2_int8_convrot.safetensors", os.path.join("DiffusionModels", "3D"), HF + "diffusion_models/trellis_2_int8_convrot.safetensors", "5,3 ГБ"),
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


# «Доробити модель»: Direct3D-V3 бере готову модель і картинку та перебудовує форму детальніше (512, 1024, 1536).
# Вузли й моделі INT8 зробив Mostafa Awad (MIT): https://github.com/Mstafa-awad/Direct3D-V3_Comfyui_Nodes
# Беремо збірку cu130 (Python 3.13, torch 2.12): у збірці cu128 розширення cudavoxelize зібране лише для RTX 50 (sm_120),
# а в cu130 є sm_75, sm_86 (RTX 3080), sm_89 і sm_120. Посилання закріплене на комміт, архів звіряється за SHA-256.
REFINE_COMMIT = "bb4cdc9ef50b00e5278b9755cb777c4a46a017ad"
REFINE_ZIP = "ComfyUI-Direct3D-V3-Windows-cu130_int8_v2.zip"
REFINE_URL = "https://raw.githubusercontent.com/Mstafa-awad/Direct3D-V3_Comfyui_Nodes/%s/%s" % (REFINE_COMMIT, REFINE_ZIP)
REFINE_SHA256 = "1478e370dd15f8b8ed2978c2c5a6c4c0e36f420112fad302b0d68bef80419434"
REFINE_DIR = "ComfyUI-Direct3D-V3"
REFINE_STAGES = (512, 1024, 1536)


def refine_path(comfy):
    return os.path.join(comfy, "custom_nodes", REFINE_DIR)


def refine_problems(comfy):
    """Чого бракує для «Доробити модель». Порожній список: усе встановлено."""
    node = refine_path(comfy)
    if not os.path.isfile(os.path.join(node, "nodes.py")):
        return ["нема вузлів Direct3D-V3 (%s)" % node]
    lost = []
    if not os.path.isfile(os.path.join(node, ".runtime", "Scripts", "python.exe")):
        lost.append("нема середовища Python (%s)" % os.path.join(node, ".runtime"))
    models = os.path.join(node, "models", "Direct3D-V3")
    if not os.path.isfile(os.path.join(models, "model_index.json")):
        lost.append("нема моделей Direct3D-V3 (%s)" % models)
    else:
        for n in REFINE_STAGES:
            folder = os.path.join(models, "shape_transformers_%d" % n)
            if not (os.path.isdir(folder) and any(f.endswith(".safetensors") for f in os.listdir(folder))):
                lost.append("нема моделі етапу %d (%s)" % (n, folder))
        if not os.path.isdir(os.path.join(models, "image_encoder")):
            lost.append("нема image_encoder у %s" % models)
    return lost


def unpack_refine(archive, comfy):
    """Розпаковує код вузла в custom_nodes\\ComfyUI-Direct3D-V3. Нічого не видаляє; .runtime і models лишаються."""
    base = os.path.realpath(os.path.join(comfy, "custom_nodes"))
    count = 0
    with zipfile.ZipFile(archive) as z:
        for info in z.infolist():
            name = info.filename.replace("\\", "/")
            if not name.startswith(REFINE_DIR + "/"):
                raise ValueError("у архіві несподіваний шлях: " + name)
            dest = os.path.realpath(os.path.join(base, *name.split("/")))
            if os.path.commonpath([base, dest]) != base:
                raise ValueError("у архіві шлях поза папкою: " + name)
            if info.is_dir():
                os.makedirs(dest, exist_ok=True)
                continue
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            with z.open(info) as src, open(dest, "wb") as out:
                shutil.copyfileobj(src, out)
            count += 1
    return count


def python313(comfy):
    """Команда запуску Python 3.13: py -3.13 або uv (є у venv ComfyUI, сам докачає Python 3.13)."""
    for cmd in (["py", "-3.13"], ["python3.13"]):
        try:
            if subprocess.run(cmd + ["-c", "import sys;sys.exit(sys.version_info[:2]!=(3,13))"], capture_output=True).returncode == 0:
                return cmd
        except OSError:
            pass
    uv = os.path.join(comfy, "venv", "Scripts", "uv.exe")
    uv = uv if os.path.isfile(uv) else shutil.which("uv")
    return [uv, "run", "--no-project", "--python", "3.13"] if uv else None


def install_refine(comfy):
    if sys.platform != "win32":
        print("«Доробити модель» ставиться лише на Windows (збірка вузлів для Windows).")
        return False
    lost = refine_problems(comfy)
    if not lost:
        print("«Доробити модель» уже встановлена.")
        return True
    runner = python313(comfy)
    if not runner:
        print("Не знайшов ні Python 3.13, ні uv. Встанови Python 3.13 (https://www.python.org/downloads/windows/) і запусти ще раз.")
        return False
    node = refine_path(comfy)
    if not os.path.isfile(os.path.join(node, "nodes.py")):
        tmp = tempfile.mkdtemp(prefix="d3d-")
        try:
            archive = os.path.join(tmp, REFINE_ZIP)
            print("Качаю вузли Direct3D-V3 (1,3 МБ): " + REFINE_URL, flush=True)
            download(REFINE_URL, archive)
            digest = hashlib.sha256(open(archive, "rb").read()).hexdigest()
            if digest != REFINE_SHA256:
                print("Архів не збігається з очікуваним (SHA-256 %s). Не ставлю." % digest)
                return False
            print("Розпаковано файлів: %d" % unpack_refine(archive, comfy))
        except Exception as e:
            print("Не вийшло скачати вузли: %s" % e)
            return False
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
    print("Ставлю середовище й моделі (torch ~3 ГБ, моделі INT8 ~7 ГБ). Це довго, обірване докачується повторним запуском.", flush=True)
    code = subprocess.run(runner + [os.path.join(node, "setup_windows.py"), "--stage", "all"], cwd=node).returncode
    lost = refine_problems(comfy)
    if code or lost:
        for m in lost:
            print("Ще бракує: " + m)
        print("Запусти ще раз: python install.py <папка ComfyUI> --refine")
        return False
    print("Готово. Перезапусти ComfyUI: у вкладці 3D з'явиться «Доробити модель».")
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
    if "--refine-check" in sys.argv:
        sys.exit(2 if refine_problems(comfy) else 0)
    if "--refine" in sys.argv:
        sys.exit(0 if install_refine(comfy) else 1)
    target, count, migrated, face = install(comfy)
    print("Вузол оновлено: %s (файлів сайту: %d)" % (target, count))
    if migrated:
        print("Токен сайту взято з worker.json Forge: задачі з сайту тепер виконує ComfyUI. Старий воркер Forge вимкни.")
    if not face:
        print("Нема face_yolov8n.torchscript (виправлення облич): запусти make_face_model.py, див. README.")
    if report_models(comfy):
        print("Докачати моделі 3D: python install.py <папка ComfyUI> --download (або через Запуск_SD_і_3D.bat).")
    if refine_problems(comfy):
        print("Нема «Доробити модель» (Direct3D-V3, ~12 ГБ): python install.py <папка ComfyUI> --refine (або через Запуск_SD_і_3D.bat).")
