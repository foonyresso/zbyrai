#!/usr/bin/env python3
"""Воркер «Віддаленого SD»: працює на твоєму ПК поруч із Forge Neo.
Раз на кілька секунд питає сайт, чи є нові задачі, генерує їх через локальний Forge і віддає картинку на сайт.
Вхідні підключення до ПК не потрібні. Лише стандартна бібліотека Python (+ Pillow, він уже є у venv Forge).

Запуск (з папки Forge, venv-Python):  venv\\Scripts\\python.exe sd_worker.py
Налаштування: змінні середовища SD_SITE, SD_TOKEN, SD_FORGE або файл worker.json поруч зі скриптом."""
import base64, hashlib, io, json, os, re, shutil, subprocess, sys, textwrap, threading, time, urllib.request, urllib.error

HERE = os.path.dirname(os.path.abspath(__file__))
cfg = {
    "site": "https://zbyrai.pages.dev", "token": "", "forge": "http://127.0.0.1:7860", "poll": 4,
    # налаштування генерації за замовчуванням (модель anima_turbo); кожне можна змінити в worker.json
    "steps": 8, "cfg": 1.4, "shift": 3, "sampler": "Euler a", "scheduler": "Beta",
    # Hires. fix (апскейл): множник приходить із сайту
    "hr_upscaler": "RealESRGAN_x4plus_anime_6B.pth", "hr_steps": 8, "hr_cfg": 1.4, "hr_shift": 8, "hr_denoise": 0.4,
    # ADetailer
    "ad_face_model": "face_yolov8n.pt",
    # збереження на ПК: Forge сам кладе картинки у свої звичайні папки (Images/Text2Img/ДАТА) за своїми налаштуваннями
    "forge_save": True,
    # додаткова власна копія PNG із метаданами (параметри + запит сайту) у папці save_dir поруч зі скриптом; типово вимкнена
    "save_png": False, "save_dir": "site_outputs",
    # метадані LoRA з Civitai (категорії, теги, тригер-слова, картинки): знаходить за хешем файлу, кеш у lora_cache.json; civitai_key (необов'язково) — ключ API Civitai
    "civitai": True, "civitai_key": "",
    "ad": {"ad_confidence": 0.75, "ad_dilate_erode": 4, "ad_mask_blur": 8, "ad_denoising_strength": 0.27,
           "ad_inpaint_only_masked": True, "ad_inpaint_only_masked_padding": 56,
           "ad_use_inpaint_width_height": True, "ad_inpaint_width": 1024, "ad_inpaint_height": 1024},
}
try:
    with open(os.path.join(HERE, "worker.json"), encoding="utf-8") as f:
        cfg.update(json.load(f))
except FileNotFoundError:
    pass
cfg["site"] = os.environ.get("SD_SITE", cfg["site"]).rstrip("/")
cfg["token"] = os.environ.get("SD_TOKEN", cfg["token"])
cfg["forge"] = os.environ.get("SD_FORGE", cfg["forge"]).rstrip("/")
try:   # кирилиця й символи в консолі Windows
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass
if os.name == "nt":
    os.system("")   # вмикає кольори ANSI у консолі Windows
USE_COLOR = sys.stdout.isatty() and not os.environ.get("NO_COLOR")
CLR = {"dim": "90", "green": "92", "red": "91", "yellow": "93", "cyan": "96", "bold": "1"}


def paint(t, c):
    return "\x1b[%sm%s\x1b[0m" % (CLR[c], t) if (USE_COLOR and c) else str(t)


def stamp():
    return time.strftime("%Y-%m-%d %H:%M:%S")


def log(msg, color=None, icon="· "):
    """Рядок із датою й часом: [час] значок текст."""
    print("%s %s%s" % (paint(stamp(), "dim"), icon, paint(msg, color)), flush=True)


def detail(label, value, color=None, wrap=True):
    """Рядок-деталь під подією: довгий текст переноситься за шириною вікна з відступом, а не на початок рядка."""
    pad, lw = " " * 22, 13
    width = max(40, shutil.get_terminal_size((120, 30)).columns - len(pad) - lw - 2)
    lines = (textwrap.wrap(str(value), width=width, break_long_words=True, break_on_hyphens=False) if wrap else [str(value)]) or [""]
    print("%s %s %s" % (pad, paint(label.ljust(lw), "dim"), paint(lines[0], color)), flush=True)
    for extra in lines[1:]:
        print("%s %s %s" % (pad, " " * lw, paint(extra, color)), flush=True)


def short(t, n=110):
    t = " ".join(str(t).split())
    return t if len(t) <= n else t[:n - 1] + "…"


UA = "zbyrai-sd-worker/1.0"  # без User-Agent Cloudflare може відхилити запит


def call(url, payload=None, token=None, timeout=30):
    headers = {"User-Agent": UA, "Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(url, data=data, headers=headers, method="POST" if data is not None else "GET")
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode())


def adetailer_args(p):
    if not p.get("adFace"):
        return None
    unit = dict(cfg["ad"], ad_model=cfg["ad_face_model"], ad_prompt=p.get("adPrompt", ""), ad_negative_prompt=p.get("adNeg", ""))
    return [True, False, unit]


def forge_body(p, with_ad=True):
    body = {"prompt": p["prompt"], "negative_prompt": p.get("negative", ""), "width": p["width"], "height": p["height"],
            "steps": p.get("steps") or cfg["steps"], "cfg_scale": p.get("cfg") or cfg["cfg"], "distilled_cfg_scale": cfg["shift"],
            "sampler_name": p.get("sampler") or cfg["sampler"], "scheduler": p.get("scheduler") or cfg["scheduler"],
            "seed": p.get("seed", -1), "batch_size": 1, "n_iter": 1, "save_images": bool(cfg["forge_save"]),
            "hr_additional_modules": ["Use same choices"]}   # завжди: інакше Forge падає (NoneType) під час Hires fix
    if p.get("upscale", 1) > 1:  # апскейл = Hires. fix із потрібним множником
        body.update({"enable_hr": True, "hr_scale": p["upscale"], "hr_upscaler": cfg["hr_upscaler"],
                     "hr_second_pass_steps": cfg["hr_steps"], "hr_cfg": cfg["hr_cfg"], "hr_distilled_cfg": cfg["hr_shift"],
                     "denoising_strength": cfg["hr_denoise"]})
    ad = adetailer_args(p) if with_ad else None
    if ad:
        body["alwayson_scripts"] = {"ADetailer": {"args": ad}}
    return body


def pack(png):
    """WebP якості не нижче 90 (95, 92, 90). Якщо base64 усе одно не влізає в ліміт сайту (~1.4 МБ), зменшуємо розмір на 10% за крок, але не якість."""
    try:
        from PIL import Image
        im = Image.open(io.BytesIO(png)).convert("RGB")
        for _ in range(8):
            for q in (95, 92, 90):
                buf = io.BytesIO(); im.save(buf, "WEBP", quality=q)
                b64 = base64.b64encode(buf.getvalue()).decode()
                if len(b64) < 1_400_000:
                    return b64, "image/webp"
            log("WebP не влізає в ліміт сайту, зменшую розмір на 10%", "yellow", "⚠ ")
            im = im.resize((max(64, int(im.width * 0.9)), max(64, int(im.height * 0.9))), Image.LANCZOS)
        return b64, "image/webp"
    except Exception:
        return base64.b64encode(png).decode(), "image/png"


def watch_progress(job_id, stop):
    """Поки Forge малює, раз на ~1 с читає його справжній прогрес і передає на сайт (лише якщо змінився)."""
    last = -1.0
    while not stop.wait(1.0):
        try:
            d = call(cfg["forge"] + "/sdapi/v1/progress?skip_current_image=true", timeout=10)
            p = max(last, float(d.get("progress") or 0))
            if p - last >= 0.02:
                call(cfg["site"] + "/api/sd/progress", {"id": job_id, "p": p}, cfg["token"], timeout=15)
                last = p
        except Exception:
            pass


def generate(p, job_id=None):
    stop = threading.Event()
    if job_id:
        threading.Thread(target=watch_progress, args=(job_id, stop), daemon=True).start()
    try:
        return _generate(p)
    finally:
        stop.set()


def fetch_bytes(url, timeout=120):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


# ---- Самооновлення: воркер сам порівнює себе з найсвіжішим файлом (GitHub, запасний — сайт) і перезапускається
STOP = threading.Event()
UPDATE_URLS = ["https://raw.githubusercontent.com/foonyresso/zbyrai/main/sd-remote/worker/sd_worker.py", "https://zbyrai.pages.dev/sd-remote/worker/sd_worker.py"]


class Restart(Exception):
    pass


def try_update():
    """Якщо на GitHub інший (новіший) sd_worker.py: перевіряє його, робить копію .bak, замінює файл і просить перезапуск."""
    if not cfg.get("auto_update", True):
        return
    me = os.path.abspath(__file__)
    for url in UPDATE_URLS:
        try:
            new = fetch_bytes(url, timeout=30)
        except Exception:
            continue
        try:
            src = new.decode("utf-8"); compile(src, "sd_worker.py", "exec")
            if len(new) < 20000 or "def main" not in src:
                raise ValueError("файл виглядає неповним")
        except Exception as e:
            log("Оновлення воркера пропущено: отриманий файл не пройшов перевірку (%s)" % short(e, 80), "yellow", "⚠ ")
            return
        with open(me, "rb") as f:
            cur = f.read()
        if hashlib.sha256(cur).hexdigest() == hashlib.sha256(new).hexdigest():
            return
        try:
            shutil.copyfile(me, me + ".bak")
            with open(me + ".new", "wb") as f:
                f.write(new)
            os.replace(me + ".new", me)
        except Exception as e:
            log("Не вдалося записати оновлення воркера: %s" % short(e, 100), "yellow", "⚠ ")
            return
        log("Знайдено нову версію воркера, оновлено. Перезапускаюсь…", "green", "↻ ")
        raise Restart()


def inpaint_body(p, init_b64):
    """img2img із маскою: лише зафарбована ділянка (Only masked), без ADetailer і апскейлу; інше як при генерації."""
    return {"init_images": [init_b64], "mask": p["mask"], "mask_blur": p.get("blur", 8), "inpainting_fill": 1, "inpaint_full_res": True,
            "inpaint_full_res_padding": p.get("padding", 64), "inpainting_mask_invert": 0, "resize_mode": 0, "denoising_strength": p.get("denoise", 0.5),
            "prompt": p["prompt"], "negative_prompt": p.get("negative", ""), "width": p["width"], "height": p["height"],
            "steps": p.get("steps") or cfg["steps"], "cfg_scale": p.get("cfg") or cfg["cfg"], "distilled_cfg_scale": cfg["shift"],
            "sampler_name": p.get("sampler") or cfg["sampler"], "scheduler": p.get("scheduler") or cfg["scheduler"],
            "seed": p.get("seed", -1), "batch_size": 1, "n_iter": 1, "save_images": bool(cfg["forge_save"])}


def _facefix(p):
    """Лише ADetailer по готовій картинці: img2img із вимкненою основною обробкою (skip img2img), далі виправлення обличчя."""
    try:
        src = fetch_bytes(cfg["site"] + "/api/sd/image?id=" + p["srcId"])
    except Exception:
        raise RuntimeError("не вдалося завантажити вихідну картинку з сайту (її могло бути видалено)")
    try:
        from PIL import Image
        w, h = Image.open(io.BytesIO(src)).size
    except Exception:
        w, h = 1024, 1024
    unit = dict(cfg["ad"], ad_model=cfg["ad_face_model"], ad_prompt=p.get("adPrompt", ""), ad_negative_prompt=p.get("adNeg", ""))
    body = {"init_images": [base64.b64encode(src).decode()], "resize_mode": 0, "denoising_strength": 0.01, "prompt": p["prompt"], "negative_prompt": p.get("negative", ""),
            "width": w, "height": h, "steps": p.get("steps") or cfg["steps"], "cfg_scale": cfg["cfg"], "distilled_cfg_scale": cfg["shift"],
            "sampler_name": cfg["sampler"], "scheduler": cfg["scheduler"], "seed": p.get("seed", -1), "batch_size": 1, "n_iter": 1,
            "save_images": bool(cfg["forge_save"]), "alwayson_scripts": {"ADetailer": {"args": [True, True, unit]}}}
    r = call(cfg["forge"] + "/sdapi/v1/img2img", body, timeout=1800)
    png = base64.b64decode(r["images"][0])
    try:
        info = json.loads(r.get("info", "{}"))
    except Exception:
        info = {}
    texts = info.get("infotexts") or [""]
    img, mime = pack(png)
    return img, mime, info.get("seed", -1), str(texts[0])[:6000], dict(body, init_images=["<%d байт>" % len(src)]), png


def _inpaint(p):
    try:
        src = fetch_bytes(cfg["site"] + "/api/sd/image?id=" + p["srcId"])
    except Exception:
        raise RuntimeError("не вдалося завантажити вихідну картинку з сайту (її могло бути видалено)")
    body = inpaint_body(p, base64.b64encode(src).decode())
    r = call(cfg["forge"] + "/sdapi/v1/img2img", body, timeout=1800)
    png = base64.b64decode(r["images"][0])
    try:
        info = json.loads(r.get("info", "{}"))
    except Exception:
        info = {}
    texts = info.get("infotexts") or [""]
    img, mime = pack(png)
    light = dict(body, init_images=["<%d байт>" % len(src)], mask="<маска %d символів>" % len(p["mask"]))   # у лог без великих полів
    return img, mime, info.get("seed", -1), str(texts[0])[:6000], light, png


def _generate(p):
    if p.get("kind") == "inpaint":
        return _inpaint(p)
    if p.get("kind") == "facefix":
        return _facefix(p)
    body = forge_body(p)
    try:
        r = call(cfg["forge"] + "/sdapi/v1/txt2img", body, timeout=1800)
    except Exception as e:
        if not adetailer_args(p):
            raise
        log("ADetailer не спрацював (%s), пробую без нього" % short(e, 120), "yellow", "⚠ ")
        body = forge_body(p, with_ad=False)
        r = call(cfg["forge"] + "/sdapi/v1/txt2img", body, timeout=1800)
    png = base64.b64decode(r["images"][0])
    try:
        info = json.loads(r.get("info", "{}"))
    except Exception:
        info = {}
    texts = info.get("infotexts") or [""]
    img, mime = pack(png)
    return img, mime, info.get("seed", -1), str(texts[0])[:6000], body, png


# ---- Тегер (розширення Tagger у Forge) і стан ПК для сайту
START = time.time()
DUR = []   # тривалості останніх генерацій, с (для середнього часу на сайті)
TAGGER = {"sess": {}, "loaded": False, "model": "", "ok": None, "err": "", "dl": None}
TAG_REPOS = {   # ключ моделі на сайті -> (репозиторій Hugging Face, тип, файли моделі й тегів)
    "eva02": ("SmilingWolf/wd-eva02-large-tagger-v3", "wd", ("model.onnx", "selected_tags.csv")),
    "swinv2": ("SmilingWolf/wd-swinv2-tagger-v3", "wd", ("model.onnx", "selected_tags.csv")),
    "moat": ("SmilingWolf/wd-v1-4-moat-tagger-v2", "wd", ("model.onnx", "selected_tags.csv")),
    "tresnet": ("deepghs/ml-danbooru-onnx", "ml", ("TResnet-D-FLq_ema_6-30000.onnx", "classes.json")),
}
TAG_FOLDER = {"eva02": "wd-eva02-large-tagger-v3", "swinv2": "wd-swinv2-tagger-v3", "moat": "wd-v1-4-moat-tagger-v2", "tresnet": "ml-danbooru-tresnet-d"}


def tagger_dir():
    return cfg.get("tagger_dir") or os.path.join(HERE, "models", "TaggerOnnx")


def tag_files(key):
    """Шляхи (модель, теги) на диску або None. Спершу своя папка воркера, потім пошук готових файлів розширення Tagger у папці Forge."""
    repo, kind, names = TAG_REPOS[key]
    own = os.path.join(tagger_dir(), TAG_FOLDER[key]); paths = [os.path.join(own, n) for n in names]
    if all(os.path.isfile(p) for p in paths):
        return paths
    if kind == "wd":   # розширення Tagger кладе моделі як <папка>/model.onnx + selected_tags.csv: шукаємо за назвою папки
        want = norm_name(TAG_FOLDER[key])
        for root in (os.path.join(HERE, "models"), os.path.join(HERE, "extensions")):
            for dp, dn, fn in os.walk(root):
                if dp.count(os.sep) - root.count(os.sep) > 4:
                    dn[:] = []; continue
                if "model.onnx" in fn and "selected_tags.csv" in fn and want in norm_name(os.path.basename(dp) + os.path.basename(os.path.dirname(dp))):
                    return [os.path.join(dp, "model.onnx"), os.path.join(dp, "selected_tags.csv")]
    return None


def norm_name(n):
    return re.sub(r"[^a-z0-9]+", "", str(n).lower())


def tag_download(key):
    """Завантажує файли моделі з Hugging Face в папку воркера (у фоні; прогрес у TAGGER['dl'])."""
    repo, kind, names = TAG_REPOS[key]; own = os.path.join(tagger_dir(), TAG_FOLDER[key]); os.makedirs(own, exist_ok=True)
    TAGGER["dl"] = {"key": key, "pct": 0, "err": ""}
    try:
        for i, n in enumerate(names):
            dst = os.path.join(own, n)
            if os.path.isfile(dst):
                continue
            url = "https://huggingface.co/%s/resolve/main/%s" % (repo, n)
            log("Тегер: завантажую %s (%s)…" % (n, repo), "cyan", "⇣ ")
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=60) as r, open(dst + ".part", "wb") as f:
                total = int(r.headers.get("Content-Length") or 0); got = 0; shown = -1
                while True:
                    chunk = r.read(1 << 20)
                    if not chunk:
                        break
                    f.write(chunk); got += len(chunk)
                    if total:
                        TAGGER["dl"]["pct"] = int((i + got / total) / len(names) * 100)
                        if got * 10 // total != shown:
                            shown = got * 10 // total; detail("Прогрес", "%d%% (%d МБ з %d)" % (got * 100 // total, got >> 20, total >> 20), None, wrap=False)
            os.replace(dst + ".part", dst)
        TAGGER["dl"] = None
    except Exception as e:
        TAGGER["dl"] = {"key": key, "pct": 0, "err": short(e, 120)}
        log("Тегер: не вдалося завантажити модель: %s" % short(e, 160), "red", "✖ ")


def tag_ensure(key):
    """Повертає шляхи до файлів моделі; якщо їх нема — качає з Hugging Face (чекає до 8 хв, потім просить повторити)."""
    p = tag_files(key)
    if p:
        return p
    th = TAGGER.get("thread")
    if not (th and th.is_alive()):
        TAGGER["thread"] = threading.Thread(target=tag_download, args=(key,), daemon=True); TAGGER["thread"].start()
    t0 = time.time()
    while TAGGER["thread"].is_alive() and time.time() - t0 < 480:
        time.sleep(2)
    p = tag_files(key)
    if p:
        return p
    dl = TAGGER.get("dl")
    if dl and dl.get("err"):
        raise RuntimeError("не вдалося завантажити модель з Hugging Face: " + dl["err"])
    raise RuntimeError("модель ще завантажується (%s%%): повтори трохи пізніше, прогрес видно у вікні воркера" % ((dl or {}).get("pct", 0)))


def ort_module():
    try:
        import onnxruntime as ort
        return ort
    except ImportError:
        log("Тегер: встановлюю onnxruntime (один раз)…", "cyan", "⇣ ")
        r = subprocess.run([sys.executable, "-m", "pip", "install", "onnxruntime", "-q", "--disable-pip-version-check"], capture_output=True, text=True, timeout=600)
        if r.returncode != 0:
            raise RuntimeError("немає onnxruntime і pip не зміг його встановити: " + short(r.stderr or r.stdout, 140))
        import onnxruntime as ort
        return ort


def tag_session(key):
    if key in TAGGER["sess"]:
        return TAGGER["sess"][key]
    ort = ort_module(); mp, tp = tag_ensure(key); repo, kind, names = TAG_REPOS[key]
    prov = [x for x in ("CUDAExecutionProvider", "CPUExecutionProvider") if x in ort.get_available_providers()] or ["CPUExecutionProvider"]
    try:
        sess = ort.InferenceSession(mp, providers=prov)
    except Exception:
        sess = ort.InferenceSession(mp, providers=["CPUExecutionProvider"])
    if kind == "wd":
        import csv
        with open(tp, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        tags = [(r["name"], int(r["category"])) for r in rows]
    else:
        with open(tp, encoding="utf-8") as f:
            cls = json.load(f)
        tags = [(str(t), 0) for t in (cls if isinstance(cls, list) else list(cls.values()))]
    TAGGER["sess"][key] = {"sess": sess, "tags": tags, "kind": kind, "prov": sess.get_providers()[0]}
    TAGGER["loaded"] = True; TAGGER["model"] = key; TAGGER["ok"] = True; TAGGER["err"] = ""
    log("Тегер: модель %s завантажена (%s)" % (key, TAGGER["sess"][key]["prov"].replace("ExecutionProvider", "")), "green", "● ")
    return TAGGER["sess"][key]


def tag_prep(im, kind, shape):
    import numpy as np
    from PIL import Image
    im = im.convert("RGBA"); bg = Image.new("RGBA", im.size, "white"); bg.alpha_composite(im); im = bg.convert("RGB")
    if kind == "wd":   # квадрат із білими полями, розмір із моделі, канали BGR, значення 0..255, NHWC
        size = int(shape[1]); w, h = im.size; m = max(w, h); sq = Image.new("RGB", (m, m), "white"); sq.paste(im, ((m - w) // 2, (m - h) // 2))
        return np.expand_dims(np.asarray(sq.resize((size, size), Image.BICUBIC), dtype=np.float32)[:, :, ::-1], 0)
    size = int(shape[2]) if len(shape) > 2 and isinstance(shape[2], int) else 448   # ML-Danbooru: RGB 0..1, NCHW
    arr = np.asarray(im.resize((size, size), Image.BICUBIC), dtype=np.float32) / 255.0
    return np.expand_dims(arr.transpose(2, 0, 1), 0)


def tag_infer(key, png_bytes):
    import numpy as np
    from PIL import Image
    s = tag_session(key); inp = s["sess"].get_inputs()[0]
    out = np.asarray(s["sess"].run(None, {inp.name: tag_prep(Image.open(io.BytesIO(png_bytes)), s["kind"], inp.shape)})[0][0], dtype=np.float64)
    if out.min() < 0 or out.max() > 1:
        out = 1 / (1 + np.exp(-out))   # логіти -> ймовірності (ML-Danbooru)
    tags, rating = [], []
    for (name, cat), p in zip(s["tags"], out):
        k = name.replace("_", " ") if re.search(r"[a-z]{2,}", name) else name
        if cat == 9:
            rating.append((k, float(p)))
        elif p >= 0.05:
            tags.append((k, float(p)))
    return sorted(tags, key=lambda x: -x[1]), sorted(rating, key=lambda x: -x[1])


def run_tag(p):
    try:
        src = fetch_bytes(cfg["site"] + "/api/sd/image?id=" + p["srcId"])
    except Exception:
        raise RuntimeError("не вдалося завантажити картинку з сайту (її могло бути видалено)")
    tags, rating = tag_infer(p["model"], src)
    return {"kind": "tag", "model": p["model"], "name": TAG_FOLDER[p["model"]], "tags": [[t, round(c, 3)] for t, c in tags[:300]], "rating": [[t, round(c, 3)] for t, c in rating[:4]]}


def run_tagctl(p):
    if p.get("action") == "unload":
        TAGGER["sess"].clear(); TAGGER["loaded"] = False; TAGGER["model"] = ""
        import gc; gc.collect()
        return {"kind": "tagctl", "action": "unload"}
    tag_session(p["model"])
    return {"kind": "tagctl", "action": "load", "model": p["model"], "name": TAG_FOLDER[p["model"]]}


def handle_aux(job):
    """Службові задачі без картинки: розбір на теги (tag) і керування моделлю тегера (tagctl)."""
    p = job["params"]; t0 = time.time()
    print(paint("─" * max(40, min(110, shutil.get_terminal_size((100, 30)).columns - 1)), "dim"), flush=True)
    log("Нова задача #%s  ·  %s" % (job["id"][:8], "тегер" if p.get("kind") == "tag" else "модель тегера: " + ("вивантаження" if p.get("action") == "unload" else "завантаження")), "cyan", "▶ ")
    detail("Модель", "%s%s" % (p.get("model", "—"), ("  ·  поріг %s" % p["threshold"]) if p.get("threshold") else ""))
    try:
        data = run_tag(p) if p.get("kind") == "tag" else run_tagctl(p)
        log("Готово за %d с%s" % (time.time() - t0, ("  ·  тегів: %d" % len(data["tags"])) if data.get("tags") is not None else ""), "green", "✔ ")
        out = {"id": job["id"], "data": data}
    except Exception as e:
        log("Помилка тегера через %d с: %s" % (time.time() - t0, short(e, 200)), "red", "✖ ")
        out = {"id": job["id"], "error": "Помилка тегера на ПК: " + str(e)[:200]}
    for attempt in range(3):
        try:
            call(cfg["site"] + "/api/sd/result", out, cfg["token"], timeout=60)
            log("Результат передано на сайт", "green", "↑ "); print(); return
        except Exception as e:
            log("Не вдалося віддати результат (спроба %d/3): %s" % (attempt + 1, short(e, 100)), "red", "✖ "); time.sleep(5)


def gpu_stats():
    try:
        out = subprocess.run(["nvidia-smi", "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu", "--format=csv,noheader,nounits"], capture_output=True, text=True, timeout=4).stdout.strip().splitlines()[0]
        n, u, mu, mt, t = [x.strip() for x in out.split(",")]
        return {"name": n, "util": int(float(u)), "mem": int(float(mu)), "memTotal": int(float(mt)), "temp": int(float(t))}
    except Exception:
        return None


FORGE_ST = {"at": 0, "ok": None, "model": ""}


def collect_stats():
    s = {"v": 1, "up": int(time.time() - START), "gpu": gpu_stats(), "avg": round(sum(DUR) / len(DUR), 1) if DUR else None}
    try:
        import psutil
        s["cpu"] = int(psutil.cpu_percent(None)); vm = psutil.virtual_memory(); s["ram"] = {"used": vm.used >> 20, "total": vm.total >> 20}
    except Exception:
        pass
    if time.time() - FORGE_ST["at"] > 30:   # назву моделі Forge питаємо не частіше за раз на 30 с
        FORGE_ST["at"] = time.time()
        try:
            FORGE_ST["model"] = str(call(cfg["forge"] + "/sdapi/v1/options", timeout=4).get("sd_model_checkpoint", "")); FORGE_ST["ok"] = True
        except Exception:
            FORGE_ST["ok"] = False
    s["forge"] = {"ok": FORGE_ST["ok"], "model": FORGE_ST["model"]}
    have = {}
    try:
        for k in TAG_REPOS:
            have[k] = bool(tag_files(k))
    except Exception:
        have = None
    dl = TAGGER.get("dl")
    s["tagger"] = {"ok": TAGGER["ok"] is not False, "err": TAGGER["err"], "loaded": TAGGER["loaded"], "model": TAGGER["model"], "models": have, "dl": ({"key": dl["key"], "pct": dl["pct"], "err": dl["err"]} if dl else None)}
    return s


def stats_loop():
    while not STOP.is_set():
        try:
            call(cfg["site"] + "/api/sd/stats", collect_stats(), cfg["token"], timeout=15)
        except Exception:
            pass
        time.sleep(10)


def save_copy(png, infotext, job, request):
    """Копія результату на ПК: PNG із метаданими «parameters» (читається у PNG Info) + що саме надіслав сайт."""
    if not cfg.get("save_png"):
        return
    try:
        from PIL import Image
        from PIL.PngImagePlugin import PngInfo
        im = Image.open(io.BytesIO(png))
        meta = PngInfo()
        meta.add_text("parameters", im.info.get("parameters") or infotext)
        meta.add_text("sd_site", json.dumps({"job": job["id"], "site_params": {k: v for k, v in job["params"].items() if k != "mask"}, "forge_request": request}, ensure_ascii=False))
        d = os.path.join(HERE, cfg["save_dir"], time.strftime("%Y-%m-%d"))
        os.makedirs(d, exist_ok=True)
        path = os.path.join(d, "%s_%s.png" % (time.strftime("%H%M%S"), job["id"][:8]))
        im.save(path, "PNG", pnginfo=meta)
        detail("Копія PNG", path, "dim")
    except Exception as e:
        log("Не вдалося зберегти копію PNG: %s" % e, "yellow", "⚠ ")


def forge_outdir(inpaint=False):
    """Папка, куди Forge зберігає результати (з його налаштувань)."""
    try:
        o = call(cfg["forge"] + "/sdapi/v1/options", timeout=20)
        return o.get("outdir_img2img_samples" if inpaint else "outdir_txt2img_samples") or ""
    except Exception:
        return ""


def find_saved(outdir, since):
    """Найновіший файл у папці виводу Forge, створений не раніше since (щоб показати, де лежить результат)."""
    if not outdir:
        return ""
    for base in (outdir, os.path.join(HERE, outdir)):
        if not os.path.isdir(base):
            continue
        best, bt = "", 0
        for root, dirs, files in os.walk(base):
            if root[len(base):].count(os.sep) > 2:
                dirs[:] = []
                continue
            for f in files:
                if f.lower().endswith((".png", ".jpg", ".jpeg", ".webp")):
                    pth = os.path.join(root, f)
                    m = os.path.getmtime(pth)
                    if m >= since - 2 and m > bt:
                        best, bt = pth, m
        if best:
            return os.path.abspath(best)
    return ""


def read_json(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


def top_tags(meta, n=8):
    """Найчастіші теги навчання зі службових полів LoRA (запасний варіант, коли немає тригер-слів)."""
    try:
        freq = json.loads(meta.get("ss_tag_frequency") or "{}")
        total = {}
        for d in freq.values():
            for t, c in d.items():
                total[t] = total.get(t, 0) + c
        return [t for t, _ in sorted(total.items(), key=lambda x: -x[1])[:n]]
    except Exception:
        return []


def thumb_b64(im):
    """WebP-мініатюра до ~60 КБ (base64): якщо більше, знижується якість."""
    for q in (72, 60, 48, 36):
        buf = io.BytesIO(); im.save(buf, "WEBP", quality=q)
        b64 = base64.b64encode(buf.getvalue()).decode()
        if len(b64) < 60000:
            break
    return b64


def lora_thumb(stem):
    for ext in (".preview.png", ".preview.jpg", ".preview.jpeg", ".preview.webp", ".png", ".jpg", ".jpeg", ".webp"):
        if os.path.isfile(stem + ext):
            try:
                from PIL import Image
                im = Image.open(stem + ext).convert("RGB"); im.thumbnail((400, 600))
                return thumb_b64(im)
            except Exception:
                return ""
    return ""


def as_list(v):
    if isinstance(v, list):
        return [str(x).strip() for x in v if str(x).strip()]
    return [x.strip() for x in str(v or "").split(",") if x.strip()]


ADULT_TAGS = {"nsfw", "sexy", "porn", "hentai", "explicit", "adult", "erotic", "lewd", "18+"}


def lora_flags(ci, um):
    """Теги, тип і позначка 18+ з метаданих Civitai/Forge."""
    model = ci.get("model") or {}
    tags = [str(t) for t in (model.get("tags") or ci.get("tags") or [])][:16]
    lvl = ci.get("nsfwLevel") or model.get("nsfwLevel") or 0
    adult = bool(model.get("nsfw") or ci.get("nsfw") or um.get("nsfw") or (isinstance(lvl, int) and lvl >= 4) or any(t.lower() in ADULT_TAGS for t in tags))
    return tags, str(model.get("type") or ""), adult


# ---- Civitai: знаходимо LoRA за SHA256 файлу, беремо категорії/теги/тригери/картинку; результат кешується на диск
CACHE_FILE = os.path.join(HERE, "lora_cache.json")
CIV = {"cache": None, "lock": threading.Lock(), "thread": None}


def civ_cache():
    with CIV["lock"]:
        if CIV["cache"] is None:
            CIV["cache"] = read_json(CACHE_FILE) or {}
        return CIV["cache"]


def civ_save():
    with CIV["lock"]:
        try:
            with open(CACHE_FILE, "w", encoding="utf-8") as f:
                json.dump(CIV["cache"], f, ensure_ascii=False)
        except Exception as e:
            log("Не вдалося записати кеш LoRA: %s" % e, "yellow", "⚠ ")


def file_sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(8 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def civ_get(url, binary=False):
    headers = {"User-Agent": UA}
    if cfg.get("civitai_key"):
        headers["Authorization"] = "Bearer " + cfg["civitai_key"]
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=40) as r:
        data = r.read()
    return data if binary else json.loads(data.decode("utf-8"))


def strip_html(t):
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", str(t or ""))).strip()


def civ_parse(ver, model):
    """Потрібні поля з відповідей Civitai (версія за хешем + сама модель)."""
    vm = ver.get("model") or {}
    tags = [t if isinstance(t, str) else str(t.get("name", "")) for t in (model.get("tags") or [])]
    img = next((i for i in (ver.get("images") or []) if i.get("url") and str(i.get("type", "image")) == "image"), None)
    return {"modelId": ver.get("modelId") or model.get("id"), "versionId": ver.get("id"), "title": vm.get("name") or model.get("name") or "", "version": ver.get("name") or "",
            "base": ver.get("baseModel") or "", "triggers": [str(x) for x in (ver.get("trainedWords") or []) if str(x).strip()], "tags": [t for t in tags if t][:20],
            "type": vm.get("type") or model.get("type") or "", "nsfw": bool(vm.get("nsfw") or model.get("nsfw")),
            "image": re.sub(r"/width=\d+", "/width=450", img["url"]) if img else "", "note": strip_html(model.get("description"))[:400]}


def civ_thumb(url):
    try:
        from PIL import Image
        im = Image.open(io.BytesIO(civ_get(url, binary=True))).convert("RGB"); im.thumbnail((400, 600))
        return thumb_b64(im)
    except Exception:
        return ""


def civitai_pass(items):
    """У фоні: для LoRA без запису в кеші рахує хеш і питає Civitai (повільно й обережно; без інтернету тихо завершується)."""
    cache, changed = civ_cache(), False
    try:
        for it in items:
            path = it.get("path") or ""
            if not os.path.isfile(path):
                continue
            st, key = os.stat(path), it["name"]
            ent = cache.get(key)
            if ent and ent.get("size") == st.st_size and ent.get("mtime") == int(st.st_mtime) and (ent.get("data") is not None or time.time() - ent.get("t", 0) < 7 * 86400):
                continue
            ent = {"size": st.st_size, "mtime": int(st.st_mtime), "t": time.time(), "data": None}
            try:
                ver = civ_get("https://civitai.com/api/v1/model-versions/by-hash/" + file_sha256(path))
                try:
                    model = civ_get("https://civitai.com/api/v1/models/%s" % ver.get("modelId"))
                except Exception:
                    model = {}
                data = civ_parse(ver, model)
                data["thumb"] = civ_thumb(data["image"]) if data["image"] and not lora_thumb(os.path.splitext(path)[0]) else ""
                ent["data"] = data
                log("Civitai: знайдено «%s» (%s)" % (data["title"] or key, data["base"] or "?"), "dim", "◆ ")
            except urllib.error.HTTPError as e:
                if e.code != 404:
                    raise
            with CIV["lock"]:
                cache[key] = ent
            civ_save(); changed = True; time.sleep(0.7)
    except Exception as e:
        log("Civitai: зупинено (%s). Спробую пізніше." % short(e, 100), "yellow", "⚠ ")
    CIV["thread"] = None
    if changed:
        sync_loras(force=True)


def ensure_civitai(items):
    if not cfg.get("civitai") or (CIV["thread"] and CIV["thread"].is_alive()):
        return
    cache = civ_cache()
    todo = [i for i in items if i.get("path") and os.path.isfile(i["path"]) and i["name"] not in cache]
    if todo:
        CIV["thread"] = threading.Thread(target=civitai_pass, args=(items,), daemon=True); CIV["thread"].start()


def lora_folder(it, root):
    try:
        rel = os.path.relpath(os.path.dirname(it.get("path") or ""), root)
        return "" if rel in (".", "") else rel.replace("\\", "/")
    except Exception:
        return ""


def lora_info(it, root=""):
    """Метадані LoRA: Civitai (.civitai.info), Forge (.json), службові поля safetensors, прев'ю поруч."""
    stem = os.path.splitext(it.get("path") or "")[0]
    meta = it.get("metadata") or {}
    ci = read_json(stem + ".civitai.info") or {}
    um = read_json(stem + ".json") or {}
    model = ci.get("model") or {}
    weight = um.get("preferred weight") or 0
    try:
        weight = float(weight)
    except Exception:
        weight = 0
    tags, mtype, adult = lora_flags(ci, um)
    cv = ((civ_cache().get(it["name"]) or {}).get("data")) or {}   # дані з Civitai за хешем (якщо знайдено)
    if cv:
        tags = tags or cv.get("tags", []); mtype = mtype or cv.get("type", ""); adult = adult or bool(cv.get("nsfw"))
    return {
        "folder": lora_folder(it, root), "tags": tags, "type": mtype, "nsfw": adult,
        "name": it["name"], "title": model.get("name") or cv.get("title") or meta.get("ss_output_name") or it["name"],
        "version": ci.get("name") or cv.get("version") or "", "base": ci.get("baseModel") or cv.get("base") or um.get("sd version") or meta.get("ss_base_model_version") or "",
        "triggers": as_list(ci.get("trainedWords") or um.get("activation text") or cv.get("triggers")), "hints": top_tags(meta),
        "versionId": ci.get("id") or cv.get("versionId") or 0,
        "weight": weight, "civitai": ("https://civitai.com/models/%s" % (ci.get("modelId") or cv.get("modelId"))) if (ci.get("modelId") or cv.get("modelId")) else "",
        "note": str(um.get("description") or um.get("notes") or cv.get("note") or "")[:400], "thumb": lora_thumb(stem) or cv.get("thumb", ""),
    }


LORA_STATE = {"hash": None, "at": 0}


def sync_loras(force=False):
    """Раз на 5 хв (і на старті) надсилає список LoRA із папки Forge на сайт, якщо він змінився."""
    if not force and time.time() - LORA_STATE["at"] < 300:
        return
    LORA_STATE["at"] = time.time()
    try:
        try:   # Forge тримає список у пам'яті: просимо перечитати папку (інакше нові файли не видно)
            call(cfg["forge"] + "/sdapi/v1/refresh-loras", {}, timeout=60)
        except Exception:
            pass
        items = call(cfg["forge"] + "/sdapi/v1/loras", timeout=60)
        try:   # спільна коренева папка LoRA: від неї рахуються підпапки-групи
            root = os.path.commonpath([os.path.dirname(i["path"]) for i in items if i.get("path")])
        except Exception:
            root = ""
        data = sorted((lora_info(i, root) for i in items), key=lambda x: x["name"].lower())
        ensure_civitai(items)
        h = hash(json.dumps(data, sort_keys=True))
        if h != LORA_STATE["hash"]:
            res = call(cfg["site"] + "/api/sd/loras-sync", {"loras": data}, cfg["token"], timeout=120)
            LORA_STATE["hash"] = h
            log("LoRA на сайті: %s з %d (знайдено у Forge)" % (res.get("count"), len(data)), "cyan", "↻ ")
    except Exception as e:
        log("LoRA: не вдалося оновити список (%s)" % short(e, 100), "yellow", "⚠ ")


def job_start(job):
    """Блок «Нова задача»: тип, промпт, LoRA, розмір, кроки, апскейл, ADetailer."""
    prm = job["params"]; inp = prm.get("kind") == "inpaint"; ff = prm.get("kind") == "facefix"
    print(paint("─" * max(40, min(110, shutil.get_terminal_size((100, 30)).columns - 1)), "dim"), flush=True)   # розділювач між задачами
    log("Нова задача #%s  ·  %s" % (job["id"][:8], "перемалювання" if inp else "виправлення обличчя" if ff else "генерація"), "cyan", "▶ ")
    detail("Промпт", short(prm["prompt"], 120))
    loras = re.findall(r"<lora:([^:>]+):(-?[\d.]+)>", prm["prompt"])
    if loras:
        detail("LoRA", ", ".join("%s %s" % l for l in loras))
    if prm.get("negative"):
        detail("Негатив", short(prm["negative"], 80), "dim")
    steps = prm.get("steps") or cfg["steps"]
    base = "кроки %s · CFG %s · %s/%s · Shift %s" % (steps, prm.get("cfg") or cfg["cfg"], prm.get("sampler") or cfg["sampler"], prm.get("scheduler") or cfg["scheduler"], cfg["shift"])
    if ff:
        detail("ADetailer", "лише обличчя" + (" · +" + short(prm["adPrompt"], 40) if prm.get("adPrompt") else ""))
    elif inp:
        detail("Інпейнт", "сила зміни %s · обробка %d×%d · відступ %s · розмиття %s" % (prm.get("denoise"), prm["width"], prm["height"], prm.get("padding"), prm.get("blur")))
    else:
        up = prm.get("upscale", 1) or 1
        size = "%d×%d" % (prm["width"], prm["height"]) + (" → %d×%d (апскейл %s×)" % (round(prm["width"] * up), round(prm["height"] * up), up) if up > 1 else "")
        detail("Розмір", size)
        detail("ADetailer", "обличчя" + (" · +" + short(prm["adPrompt"], 40) if prm.get("adPrompt") else "") if prm.get("adFace") else "вимкнено")
    detail("Параметри", base + "  ·  seed " + ("випадковий" if prm.get("seed", -1) < 0 else str(prm["seed"])))


def job_done(job, t0, img, mime, seed, infotext, saved, outdir):
    log("Готово за %d с  ·  seed %s" % (time.time() - t0, seed), "green", "✔ ")
    detail("Файл", saved or "не знайдено (папка Forge: %s)" % (outdir or "невідома"), None if saved else "yellow", wrap=False)
    detail("На сайт", "%d КБ · %s" % (len(img) * 3 // 4 // 1024, mime.split("/")[-1].upper()))
    lines = [l for l in str(infotext).strip().splitlines() if l.strip()]
    if lines:
        detail("Forge", short(lines[-1], 150), "dim")


def main():
    if not cfg["token"]:
        sys.exit("Не задано токен: SD_TOKEN або worker.json {\"token\": \"...\"}")
    log("Воркер запущено (Ctrl+C щоб зупинити)", "green", "● ")
    detail("Сайт", cfg["site"]); detail("Forge", cfg["forge"])
    d = forge_outdir()
    detail("Збереження", (d or "(не вдалося дізнатися; перевір, що Forge запущений з --api)") + ("" if cfg["forge_save"] else "  [вимкнено]"))
    detail("Налаштування", "кроки %s · CFG %s · %s/%s · Shift %s  ·  Hires: %s, %s кр., denoise %s" % (cfg["steps"], cfg["cfg"], cfg["sampler"], cfg["scheduler"], cfg["shift"], cfg["hr_upscaler"], cfg["hr_steps"], cfg["hr_denoise"]))
    detail("Civitai", "ввімкнено (метадані LoRA)" if cfg.get("civitai") else "вимкнено")
    try_update()   # на старті: підтягнути найсвіжішу версію, навіть якщо .bat узяв застарілу копію з сайту
    sync_loras(force=True)
    try:
        have = [k for k in TAG_REPOS if tag_files(k)]
        detail("Тегер", "локально готові моделі: " + (", ".join(have) or "жодної (докачаються з Hugging Face при першому запуску)") + "  ·  папка: " + tagger_dir())
    except Exception as e:
        detail("Тегер", "помилка перевірки: " + short(e, 120), "yellow")
    threading.Thread(target=stats_loop, daemon=True).start()   # стан ПК для сайту (кнопка «Стан ПК»)
    print()
    down, last, next_idle = False, None, time.time() + 300
    next_upd = time.time() + 1800
    while True:
        sync_loras()
        try:
            nx = call(cfg["site"] + "/api/sd/next", {}, cfg["token"])
            job = nx.get("job")
            if down:
                log("Зв'язок із сайтом відновлено", "green", "● "); down = False
            if nx.get("refresh"):
                log("Сайт попросив оновити список LoRA", "cyan", "↻ ")
                sync_loras(force=True)
        except urllib.error.HTTPError as e:
            if not down:
                log("Сайт відповів помилкою %s (перевір токен у worker.json)" % e.code, "red", "✖ "); down = True
            time.sleep(15); continue
        except Exception as e:
            if not down:
                log("Немає зв'язку із сайтом: %s. Повторюю…" % short(e, 100), "red", "✖ "); down = True
            time.sleep(10); continue
        if not job:
            if time.time() >= next_upd:   # раз на 30 хв, коли немає задач
                next_upd = time.time() + 1800; try_update()
            if time.time() >= next_idle:   # раз на 5 хв: воркер живий, коли була остання дія
                log("Очікую задач…  остання дія: %s" % (last or "ще не було"), "dim", "· "); next_idle = time.time() + 300
            time.sleep(cfg["poll"]); continue
        if job["params"].get("kind") in ("tag", "tagctl"):
            handle_aux(job); last = stamp(); next_idle = time.time() + 300; continue
        job_start(job)
        t0 = time.time()
        try:
            img, mime, seed, infotext, request, png = generate(job["params"], job["id"])
            save_copy(png, infotext, job, request)
            outdir = forge_outdir(job["params"].get("kind") in ("inpaint", "facefix"))
            saved = find_saved(outdir, t0) if cfg["forge_save"] else ""
            job_done(job, t0, img, mime, seed, infotext, saved, outdir)
            DUR.append(time.time() - t0); del DUR[:-10]
            out = {"id": job["id"], "image": img, "mime": mime, "info": {"seed": seed, "infotext": infotext, "request": request, "saved": saved or ("папка Forge: " + outdir)}}
        except Exception as e:
            log("Помилка генерації через %d с: %s" % (time.time() - t0, short(e, 200)), "red", "✖ ")
            out = {"id": job["id"], "error": "Помилка генерації на ПК: " + str(e)[:200]}
        for attempt in range(3):
            try:
                call(cfg["site"] + "/api/sd/result", out, cfg["token"], timeout=60)
                log("Результат передано на сайт", "green", "↑ "); print(); last = stamp(); next_idle = time.time() + 300; break
            except Exception as e:
                log("Не вдалося віддати результат (спроба %d/3): %s" % (attempt + 1, short(e, 100)), "red", "✖ "); time.sleep(5)


if __name__ == "__main__":
    try:
        try:
            main()
        except Restart:
            STOP.set()
            rc = subprocess.call([sys.executable, os.path.abspath(__file__)] + sys.argv[1:])   # нова версія працює дочірнім процесом; цей лише чекає
            sys.exit(rc)
    except KeyboardInterrupt:
        STOP.set(); log("Воркер зупинено", "yellow", "■ ")
