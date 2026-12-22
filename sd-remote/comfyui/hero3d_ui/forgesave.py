"""Копія готової картинки там, де її клав Forge: Images\\Text2Img\\ДАТА\\00000-сід.webp (з перемалювання й виправлення обличчя: Images\\Img2Img).
Нумерація як у Forge: наступний номер після найбільшого в папці дати. Файл WebP якості 100; параметри лежать в EXIF UserComment (так їх пише reComfyUI, читає й PNG Info Forge).
Папка Images: "images_dir" у worker.json, інакше батько папки output ComfyUI з назвою Text2Img, інакше Matrix\\Images поруч із Packages."""
import os
import re
import shutil
import threading
import time

FOLDERS = {"txt2img": "Text2Img", "img2img": "Img2Img"}   # сітки (Text2ImgGrids) сайт не робить
NUMBER = re.compile(r"^(\d+)-")
EXT = ".webp"
lock = threading.Lock()


def mode(kind):
    return "img2img" if kind in ("inpaint", "facefix") else "txt2img"


def images_root(configured, output_dir, base_path):
    """Папка Images або None, якщо її не знайти."""
    candidates = [configured] if configured else []
    if os.path.basename(os.path.normpath(output_dir)) in FOLDERS.values():
        candidates.append(os.path.dirname(os.path.normpath(output_dir)))
    candidates.append(os.path.join(base_path, "..", "..", "Images"))
    for c in candidates:
        if c and os.path.isdir(c):
            return os.path.normpath(c)
    return None


def exif_bytes(infotext):
    """EXIF з параметрами генерації в UserComment (юнікод), як у reComfyUI."""
    from PIL import Image
    exif = Image.Exif()
    exif.get_ifd(0x8769)[0x9286] = b"UNICODE\x00" + infotext.encode("utf-16-be")
    return exif.tobytes()


def next_number(folder):
    """Як get_next_sequence_number у Forge: найбільший номер у папці + 1."""
    best = -1
    for name in os.listdir(folder) if os.path.isdir(folder) else ():
        m = NUMBER.match(name)
        if m:
            best = max(best, int(m.group(1)))
    return best + 1


def save(src, root, kind, seed, infotext, now=None):
    """Зберігає копію src; повертає шлях нового файлу."""
    folder = os.path.join(root, FOLDERS[mode(kind)], time.strftime("%Y-%m-%d", now or time.localtime()))
    with lock:
        os.makedirs(folder, exist_ok=True)
        dest = os.path.join(folder, "%05d-%s%s" % (next_number(folder), seed, EXT))
        try:
            from PIL import Image
            with Image.open(src) as im:
                im.convert("RGB").save(dest, "WEBP", quality=100, method=6, exif=exif_bytes(infotext))
        except Exception:
            dest = os.path.splitext(dest)[0] + os.path.splitext(src)[1]   # без Pillow копія лишається в оригінальному форматі
            shutil.copyfile(src, dest)
    return dest
