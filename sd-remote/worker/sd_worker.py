#!/usr/bin/env python3
"""Воркер «Віддаленого SD»: працює на твоєму ПК поруч із Forge Neo.
Раз на кілька секунд питає сайт, чи є нові задачі, генерує їх через локальний Forge і віддає картинку на сайт.
Вхідні підключення до ПК не потрібні. Лише стандартна бібліотека Python (+ Pillow, він уже є у venv Forge).

Запуск (з папки Forge, venv-Python):  venv\\Scripts\\python.exe sd_worker.py
Налаштування: змінні середовища SD_SITE, SD_TOKEN, SD_FORGE або файл worker.json поруч зі скриптом.
Самооновлення: при запуску й раз на 30 хв (коли немає задач) воркер перевіряє raw.githubusercontent.com (main) і zbyrai.pages.dev,
бере джерело з більшим WORKER_VERSION (старішою копією ніколи не перезаписує), сам перезапускається. "auto_update": false у worker.json вимикає."""
import base64, hashlib, io, json, os, re, shutil, socket, subprocess, sys, textwrap, threading, time, urllib.request, urllib.error

HERE = os.path.dirname(os.path.abspath(__file__))
WORKER_VERSION = 7   # ПІДНІМАЙ на 1 при кожній зміні воркера: за цим числом воркери на ПК розуміють, що з'явилась новіша версія
RESTART_CODE = 75    # код виходу «оновився, перезапусти мене» (його ловить супервізор нижче)
LOCKED_CODE = 3      # код виходу «у цій папці вже працює інший воркер»: супервізор його не перезапускає й не відкочує оновлення
UPDATE_SOURCES = [   # першим іде GitHub (завжди свіжий main), pages.dev — запасний; бере те, де WORKER_VERSION більший
    "https://raw.githubusercontent.com/foonyresso/zbyrai/main/sd-remote/worker/",
    "https://zbyrai.pages.dev/sd-remote/worker/",
]
cfg = {
    "site": "https://zbyrai.pages.dev", "token": "", "forge": "http://127.0.0.1:7860", "poll": 4,
    # самооновлення: перевіряти при запуску й раз на update_every хвилин
    "auto_update": True, "update_every": 30,
    # чекати, поки Forge закінчить РУЧНУ генерацію у своєму вікні, перш ніж брати розбір тегером (false — не чекати ніколи)
    "wait_forge": True,
    # тегер: вивантажувати моделі з відеопам'яті перед генерацією й після стількох хвилин без тегування (0 — не вивантажувати за простою)
    "tagger_idle_min": 5,
    # тегер: пошук файлів моделі на диску не довший за tagger_search_s с, очікування докачки моделі не довше за tagger_dl_wait с
    "tagger_search_s": 60, "tagger_dl_wait": 90,
    # налаштування генерації за замовчуванням (BONYE_LUST_sem-real: 8 кроків, CFG 1, Euler/Simple); кожне можна змінити в worker.json
    "steps": 8, "cfg": 1.0, "shift": 3, "sampler": "Euler", "scheduler": "Simple",
    # Hires. fix (апскейл): множник приходить із сайту
    "hr_upscaler": "RealESRGAN_x4plus_anime_6B.pth", "hr_steps": 8, "hr_cfg": 1.0, "hr_shift": 8, "hr_denoise": 0.35,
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
    """WebP якості 100 (далі 95, 92, 90 лише якщо не влізає в ліміт). Якщо base64 усе одно не влізає в ліміт сайту (~1.4 МБ), зменшуємо розмір на 10% за крок, але не якість."""
    try:
        from PIL import Image
        im = Image.open(io.BytesIO(png)).convert("RGB")
        for _ in range(8):
            for q in (100, 95, 92, 90):
                buf = io.BytesIO(); im.save(buf, "WEBP", quality=q)
                b64 = base64.b64encode(buf.getvalue()).decode()
                if len(b64) < 1_400_000:
                    return b64, "image/webp"
            log("WebP не влізає в ліміт сайту, зменшую розмір на 10%", "yellow", "⚠ ")
            im = im.resize((max(64, int(im.width * 0.9)), max(64, int(im.height * 0.9))), Image.LANCZOS)
        return b64, "image/webp"
    except Exception:
        return base64.b64encode(png).decode(), "image/png"


class Cancelled(Exception):
    """Користувач скасував задачу на сайті: результат не потрібен, переходимо до наступної."""


# ---------- одна важка задача на відеокарті ----------
# Генерація (Forge) і розбір тегером (onnxruntime) ділять одну відеокарту, тож у кожен момент виконується щось одне.
# Захист у чотири шари: (1) воркер бере задачі по одній у головному циклі; (2) GPU_LOCK: generate() і handle_aux() ніколи не працюють разом;
# (3) замок worker.lock: другий воркер із тієї самої папки (повторний запуск .bat) не стартує; (4) сайт (/api/sd/next) не віддає нову задачу,
# поки виконується інша, а коли Forge зайнятий чужою ручною генерацією, не віддає й розбір (forge_busy). Задача, що чекає, на сайті «У черзі».
GPU_LOCK = threading.Lock()
WORKER_ID = hashlib.sha1((socket.gethostname() + "|" + HERE).encode("utf-8", "replace")).hexdigest()[:16]   # той самий ПК+папка = той самий id: сайт скидає покинуту задачу після перезапуску
FORGE_BUSY = {"sig": None, "changed": 0.0, "since": 0.0}
FORGE_STALE = 15           # стан Forge «зайнятий», але нічого не змінюється стільки секунд: це залишок стану, а не робота (справжня генерація міняє крок щосекунди)
FORGE_BUSY_MAX = 3 * 60    # і в будь-якому разі не чекаємо Forge довше за це без перерви


def forge_busy():
    """Чи Forge зараз зайнятий не нашою роботою (власник ПК генерує вручну у вікні Forge). Воркер питає це, лише коли сам вільний,
    тож будь-яка робота Forge чужа. Запобіжники від вічного очікування: Forge недоступний або мовчить, "wait_forge": false у worker.json,
    стан «зайнятий» без жодної зміни довше за FORGE_STALE с (завис), безперервна зайнятість довше за FORGE_BUSY_MAX с: тоді не зайнятий."""
    def idle():
        FORGE_BUSY.update(sig=None, changed=0.0, since=0.0)
        return False
    if not cfg.get("wait_forge", True):
        return False
    try:
        d = call(cfg["forge"] + "/sdapi/v1/progress?skip_current_image=true", timeout=3) or {}
        st = d.get("state") or {}
    except Exception:
        return idle()
    if not (st.get("job") or st.get("job_count")):
        return idle()
    now = time.time()
    try:
        prog = round(float(d.get("progress") or 0), 3)
    except (TypeError, ValueError):
        prog = 0
    sig = (st.get("job"), st.get("job_count"), st.get("job_no"), st.get("sampling_step"), st.get("job_timestamp"), prog)
    if sig != FORGE_BUSY["sig"]:
        FORGE_BUSY["sig"] = sig; FORGE_BUSY["changed"] = now
    FORGE_BUSY["since"] = FORGE_BUSY["since"] or now
    return now - FORGE_BUSY["changed"] < FORGE_STALE and now - FORGE_BUSY["since"] < FORGE_BUSY_MAX


INSTANCE = {"fh": None}


def acquire_instance_lock(folder=None):
    """Один воркер на папку: замок на файлі worker.lock. Його знімає сама ОС, коли процес завершується (навіть аварійно), тож застарілого замка не буває.
    Повертає False, якщо замок уже тримає інший процес (інше вікно start-worker.bat)."""
    fh = open(os.path.join(folder or HERE, "worker.lock"), "a+")
    try:
        if os.name == "nt":
            import msvcrt
            fh.seek(0); msvcrt.locking(fh.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(fh, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        fh.close()
        return False
    INSTANCE["fh"] = fh   # тримаємо відкритим до кінця процесу
    return True


def poll_next():
    """Спитати сайт про наступну задачу. wid: сайт скидає покинуту задачу цього воркера після перезапуску; forgeBusy: поки Forge зайнятий
    чужою ручною генерацією, сайт не віддає розбір (він чекає в черзі). Нову задачу сайт не віддасть, поки виконується інша (навіть на іншому воркері)."""
    busy = forge_busy()
    nx = call(cfg["site"] + "/api/sd/next", {"wid": WORKER_ID, "forgeBusy": busy}, cfg["token"])
    wait_note(nx.get("wait") if not nx.get("job") else None, busy)
    return nx


HEARTBEAT_S = 15   # як часто окремий потік каже сайту «ПК увімкнений»; сайт вважає воркер вимкненим після 60 с тиші


def heartbeat_loop(stop=None):
    """«Я живий» для сайту з окремого потоку. Сайт вважає ПК увімкненим, лише поки чув /api/sd/next за останню хвилину, а головний цикл під час
    генерації, розбору тегером чи читання LoRA задач не питає: сайт показував «Сервер зараз не доступний», хоча воркер працював.
    hold: лише сигнал, нову задачу сайт не віддає й поточну не чіпає."""
    stop = stop or threading.Event()
    while True:
        try:
            call(cfg["site"] + "/api/sd/next", {"wid": WORKER_ID, "hold": True}, cfg["token"], timeout=15)
        except Exception:
            pass   # про обрив зв'язку пише головний цикл
        if stop.wait(HEARTBEAT_S):
            return


WAIT = {"msg": "", "at": 0.0}


def wait_note(wait, busy, now=None):
    """Коли на сайті є задачі в черзі, а воркер їх не отримує, пише у вікні чому (при зміні причини й не частіше за раз на 2 хв).
    Так «стоїть без діла» завжди має пояснення. Без задач у черзі або коли задачу віддано — мовчить і скидає стан."""
    now = time.time() if now is None else now
    q = int((wait or {}).get("queued") or 0)
    if not q:
        WAIT.update(msg="", at=0.0); return ""
    if (wait or {}).get("running"):
        msg = "У черзі задач: %d. Сайт вважає, що на ПК ще виконується інша задача; якщо воркер її не веде, вона скинеться сама (до 10 хв)" % q
    elif busy:
        msg = "У черзі задач: %d. Чекаю: Forge зайнятий ручною генерацією, розбір почнеться, щойно він звільниться (вимкнути очікування: \"wait_forge\": false у worker.json)" % q
    else:
        msg = "У черзі задач: %d, але сайт їх не віддає. Якщо так триває, перезапусти воркер" % q
    if msg != WAIT["msg"] or now - WAIT["at"] >= 120:
        log(msg, "yellow", "… ")
        WAIT.update(msg=msg, at=now)
    return msg


# Поточна задача воркера (він робить по одній): її id, чи скасована, чи зараз іде її запит у Forge й коли цей запит почався
CUR = {"id": None, "cancelled": False, "inflight": False, "t0": 0.0}
PROGRESS_TICK = 1.0   # як часто читати прогрес Forge, с
CANCEL_CHECK = 2.0    # як часто питати сайт, чи не скасовано задачу (навіть коли прогрес не змінився), с


def forge_runs_ours(d, t0):
    """Чи Forge зараз виконує саме наш запит, а не чужий (наприклад, ручну генерацію власника ПК у вікні Forge).
    d — відповідь /sdapi/v1/progress; t0 — коли воркер надіслав запит. Простоює Forge — нічого переривати.
    Чужою вважається робота, що почалась раніше за наш запит (її мітка job_timestamp старіша). Forge має бути на тому ж ПК (годинник один)."""
    st = (d or {}).get("state") or {}
    if not st.get("job") and not st.get("job_count"):
        return False
    try:
        started = time.mktime(time.strptime(str(st.get("job_timestamp")), "%Y%m%d%H%M%S"))
    except Exception:
        return True   # мітки часу нема: воркер надсилає запити по одному, тож це наш
    return started >= t0 - 2


def interrupt_if_ours(d):
    """Перервати Forge, лише якщо він зараз робить запит поточної задачі. Повертає True, якщо перервали."""
    if not (CUR["cancelled"] and CUR["inflight"] and forge_runs_ours(d, CUR["t0"])):
        return False
    try:
        call(cfg["forge"] + "/sdapi/v1/interrupt", {}, timeout=10)
        return True
    except Exception:
        return False


def watch_progress(job_id, stop):
    """Поки Forge малює, раз на ~1 с читає його справжній прогрес і передає на сайт (лише якщо змінився).
    Заодно раз на ~2 с питає сайт, чи не скасував користувач цю задачу: тоді перериває Forge (лише свій запит)."""
    last, last_site, d = -1.0, 0.0, None
    while not stop.wait(PROGRESS_TICK):
        try:
            d = call(cfg["forge"] + "/sdapi/v1/progress?skip_current_image=true", timeout=10)
        except Exception:
            d = None
        p = max(last, float((d or {}).get("progress") or 0))
        changed = d is not None and p - last >= 0.02
        if changed or time.time() - last_site >= CANCEL_CHECK:
            try:
                r = call(cfg["site"] + "/api/sd/progress", {"id": job_id, "p": p} if changed else {"id": job_id}, cfg["token"], timeout=15)
                last_site = time.time()
                if changed:
                    last = p
                if r.get("cancel") and CUR["id"] == job_id and not CUR["cancelled"]:
                    CUR["cancelled"] = True
                    log("Користувач скасував задачу #%s" % job_id[:8], "yellow", "■ ")
            except Exception:
                pass
        if CUR["id"] == job_id and d is not None:
            interrupt_if_ours(d)   # повторюється щотіку, доки запит не завершиться: раннє переривання Forge міг скинути на старті


def forge_run(path, body):
    """Запит до Forge, який можна скасувати: поки він іде, CUR["inflight"] = True, і watch_progress може його перервати."""
    if CUR["cancelled"]:
        raise Cancelled()
    CUR["t0"] = time.time(); CUR["inflight"] = True
    try:
        return call(cfg["forge"] + path, body, timeout=1800)
    finally:
        CUR["inflight"] = False


def generate(p, job_id=None):
    with GPU_LOCK:   # на відеокарті одна важка задача: розбір тегером чекає, поки це скінчиться
        tag_unload("перед генерацією")   # Forge потребує всю VRAM
        stop = threading.Event()
        CUR.update(id=job_id, cancelled=False, inflight=False, t0=0.0)
        if job_id:
            threading.Thread(target=watch_progress, args=(job_id, stop), daemon=True).start()
        try:
            res = _generate(p)
        except Cancelled:
            raise
        except Exception:
            if CUR["cancelled"]:
                raise Cancelled()   # Forge міг повернути помилку саме через переривання
            raise
        finally:
            stop.set()
        if CUR["cancelled"]:
            raise Cancelled()
        return res


def fetch_bytes(url, timeout=120):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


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
    r = forge_run("/sdapi/v1/img2img", body)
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
    r = forge_run("/sdapi/v1/img2img", body)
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
        r = forge_run("/sdapi/v1/txt2img", body)
    except Exception as e:
        if not adetailer_args(p) or isinstance(e, Cancelled) or CUR["cancelled"]:
            raise
        log("ADetailer не спрацював (%s), пробую без нього" % short(e, 120), "yellow", "⚠ ")
        body = forge_body(p, with_ad=False)
        r = forge_run("/sdapi/v1/txt2img", body)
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
TAGGER = {"sess": {}, "loaded": False, "model": "", "ok": None, "err": "", "dl": None, "found": {}, "miss": {}, "src": {}}
TAG_REPOS = {   # ключ моделі на сайті -> (репозиторій Hugging Face, тип, файли моделі й тегів)
    "eva02": ("SmilingWolf/wd-eva02-large-tagger-v3", "wd", ("model.onnx", "selected_tags.csv")),
    "swinv2": ("SmilingWolf/wd-swinv2-tagger-v3", "wd", ("model.onnx", "selected_tags.csv")),
    "moat": ("SmilingWolf/wd-v1-4-moat-tagger-v2", "wd", ("model.onnx", "selected_tags.csv")),
    "tresnet": ("deepghs/ml-danbooru-onnx", "ml", ("TResnet-D-FLq_ema_6-30000.onnx", "classes.json")),
}
TAG_FOLDER = {"eva02": "wd-eva02-large-tagger-v3", "swinv2": "wd-swinv2-tagger-v3", "moat": "wd-v1-4-moat-tagger-v2", "tresnet": "ml-danbooru-tresnet-d"}


def tagger_dir():
    return cfg.get("tagger_dir") or os.path.join(HERE, "models", "TaggerOnnx")


def tag_roots():
    """Де шукати вже наявні файли моделей: папки Forge, кеш Hugging Face (HF_HOME тощо), свої шляхи з worker.json ("tagger_search")."""
    home = os.path.expanduser("~")
    roots = [os.path.join(HERE, d) for d in ("models", "extensions", "cache", ".cache")]
    for v in ("HF_HUB_CACHE", "HUGGINGFACE_HUB_CACHE"):
        if os.environ.get(v):
            roots.append(os.environ[v])
    if os.environ.get("HF_HOME"):
        roots.append(os.path.join(os.environ["HF_HOME"], "hub"))
    roots += [os.path.join(home, ".cache", "huggingface"), os.path.join(os.environ.get("LOCALAPPDATA", home), "huggingface")]
    roots += list(cfg.get("tagger_search") or [])
    seen, out = set(), []
    for r in roots:
        k = os.path.normcase(os.path.abspath(r))
        if k not in seen and os.path.isdir(r):
            seen.add(k); out.append(r)
    return out


def tag_search(key, roots=None, limit=None):
    """Шукає готові файли моделі на диску: (шляхи, звідки) або None. Підходить і кеш Hugging Face (models--org--repo/snapshots/хеш/), і папки розширення Tagger.
    Пошук не довший за limit секунд ("tagger_search_s", 60 за замовчуванням): повільний або мережевий диск не має тримати воркер."""
    repo, kind, names = TAG_REPOS[key]
    want = norm_name(TAG_FOLDER[key]); want_repo = norm_name(repo.replace("/", "--"))
    end = time.time() + float(limit if limit is not None else cfg.get("tagger_search_s") or 60)
    for root in (roots if roots is not None else tag_roots()):
        for dp, dn, fn in os.walk(root, followlinks=True):
            if time.time() > end:
                log("Тегер: пошук файлів моделі %s перервано через %d с (повільний диск?). Додай папку з моделлю в \"tagger_search\" у worker.json" % (key, float(limit if limit is not None else cfg.get("tagger_search_s") or 60)), "yellow", "⚠ ")
                return None
            if dp[len(root):].count(os.sep) >= 7:
                dn[:] = []; continue
            if not all(n in fn for n in names):
                continue
            paths = [os.path.join(dp, n) for n in names]
            if not all(os.path.isfile(x) and os.path.getsize(x) > 0 for x in paths):
                continue
            tail = norm_name(" ".join(dp.replace("\\", "/").split("/")[-5:]))
            if kind == "ml" or want in tail or want_repo in tail:   # ml-файли мають унікальні назви; wd — за назвою папки/репозиторію
                return paths, ("кеш Hugging Face" if "models--" in dp else "знайдено на ПК") + ": " + dp
    return None


def tag_files(key):
    """Шляхи (модель, теги) на диску або None. Спершу папка воркера, потім уже наявні файли (розширення Tagger, кеш Hugging Face); результат запам'ятовується."""
    repo, kind, names = TAG_REPOS[key]
    own = os.path.join(tagger_dir(), TAG_FOLDER[key]); paths = [os.path.join(own, n) for n in names]
    if all(os.path.isfile(p) for p in paths):
        TAGGER["src"][key] = "папка воркера: " + own
        return paths
    f = TAGGER["found"].get(key)
    if f and all(os.path.isfile(x) for x in f[0]):
        return f[0]
    if time.time() - TAGGER["miss"].get(key, 0) < 120:   # не гортати диск щоразу (стан ПК питає раз на 10 с)
        return None
    r = tag_search(key)
    if r:
        TAGGER["found"][key] = r; TAGGER["src"][key] = r[1]
        return r[0]
    TAGGER["miss"][key] = time.time()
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
            log("Тегер: на ПК файлів нема (шукав у: %s), завантажую %s (%s)…" % ("; ".join(tag_roots()) or "—", n, repo), "cyan", "⇣ ")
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
    """Повертає шляхи до файлів моделі; якщо їх нема — качає з Hugging Face у фоні. Чекає не довше "tagger_dl_wait" с (90 за замовчуванням): далі
    задача завершується підказкою повторити, а скачування триває само (раніше воркер до 8 хв стояв і не брав інших задач)."""
    TAGGER["miss"].pop(key, None)   # перед докачуванням шукаємо ще раз без кешу промахів
    p = tag_files(key)
    if p:
        return p
    th = TAGGER.get("thread")
    if not (th and th.is_alive()):
        TAGGER["thread"] = threading.Thread(target=tag_download, args=(key,), daemon=True); TAGGER["thread"].start()
    t0 = time.time()
    wait = float(cfg.get("tagger_dl_wait") or 90)
    while TAGGER["thread"].is_alive() and time.time() - t0 < wait:
        time.sleep(1)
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


def tag_unload(why=""):
    """Вивантажує моделі тегера (звільняє VRAM). Викликається лише з головного циклу, тож гонки з tag_infer нема."""
    if not TAGGER["sess"]:
        return False
    TAGGER["sess"].clear(); TAGGER["loaded"] = False; TAGGER["model"] = ""
    import gc; gc.collect()
    if why:
        log("Тегер: моделі вивантажено з відеопам'яті (%s)" % why, "cyan", "○ ")
    return True


def tag_providers(avail):
    """Списки провайдерів onnxruntime від кращого до запасного. CUDA: пошук алгоритмів згорток не «вичерпний» (EXHAUSTIVE, типово), а евристичний,
    щоб перший запуск згорткової моделі не тривав довго."""
    cpu = "CPUExecutionProvider"
    out = []
    if "CUDAExecutionProvider" in avail:
        out.append([("CUDAExecutionProvider", {"cudnn_conv_algo_search": "HEURISTIC"}), cpu])
        out.append(["CUDAExecutionProvider", cpu])
    out.append([cpu])
    return out


def prov_name(prov):
    """Коротка назва першого провайдера зі списку (CUDA / CPU) для повідомлень у вікні."""
    first = prov[0][0] if isinstance(prov[0], tuple) else prov[0]
    return first.replace("ExecutionProvider", "")


TINY_WEIGHT = 1e-20   # ваги, менші за це за модулем, на результат не впливають (див. flush_tiny_weights)


def pb_varint(buf, i):
    """Число varint із protobuf: (значення, позиція після нього)."""
    n = shift = 0
    while True:
        b = buf[i]; i += 1
        n |= (b & 0x7F) << shift
        if b < 0x80:
            return n, i
        shift += 7


def pb_fields(buf, i, end):
    """Поля protobuf-повідомлення в buf[i:end]: (номер поля, тип запису, початок значення, кінець значення)."""
    while i < end:
        key, i = pb_varint(buf, i)
        wt = key & 7
        if wt == 0:
            s = i; i = pb_varint(buf, i)[1]
        elif wt == 2:
            n, s = pb_varint(buf, i); i = s + n
        elif wt in (1, 5):
            s = i; i += 8 if wt == 1 else 4
        else:
            raise ValueError("незрозумілий формат файлу моделі (protobuf, тип %d)" % wt)
        if i > end:
            raise ValueError("файл моделі обірваний або пошкоджений")
        yield key >> 3, wt, s, i


def flush_tiny_weights(buf, limit=TINY_WEIGHT):
    """Обнуляє в моделі ONNX (bytearray, на місці) майже нульові ваги float32 і повертає, скільки їх було.
    Навіщо: у ML-Danbooru TResNet-D 30% ваг — «денормальні» числа, менші за 1e-38 (залишок навчання). З ними процесор рахує в десятки разів
    повільніше: розбір однієї картинки тривав від 6 с до понад хвилини з усіма зайнятими ядрами замість 0.1 с. Результат моделі від обнулення
    не міняється. Читаються лише потрібні поля protobuf: модель → graph (7) → initializer (5) → data_type (2), float_data (4) або raw_data (9);
    розмір файлу в пам'яті не міняється. Бібліотека onnx не потрібна."""
    import numpy as np
    count = 0
    for num, wt, s, e in pb_fields(buf, 0, len(buf)):
        if num != 7 or wt != 2:
            continue
        for n2, w2, s2, e2 in pb_fields(buf, s, e):
            if n2 != 5 or w2 != 2:
                continue
            dtype, blocks = 0, []
            for n3, w3, s3, e3 in pb_fields(buf, s2, e2):
                if n3 == 2 and w3 == 0:
                    dtype = pb_varint(buf, s3)[0]
                elif n3 in (4, 9) and w3 == 2:
                    blocks.append((s3, (e3 - s3) // 4))
            if dtype != 1:   # лише float32
                continue
            for start, n in blocks:
                v = np.frombuffer(buf, "<f4", n, start)
                tiny = (v != 0) & (np.abs(v) < limit)
                k = int(np.count_nonzero(tiny))
                if k:
                    v[tiny] = 0; count += k
    return count


def tag_model_source(path, kind):
    """Що віддати onnxruntime: шлях до файлу, а для ML-Danbooru — модель із пам'яті з обнуленими денормальними вагами. Файл на диску не міняється."""
    if kind != "ml":
        return path
    try:
        with open(path, "rb") as f:
            buf = bytearray(os.path.getsize(path))
            f.readinto(buf)
        n = flush_tiny_weights(buf)
    except Exception as e:
        log("Тегер: не вдалося підготувати ваги моделі (%s), відкриваю як є: розбір може бути повільним" % short(e, 100), "yellow", "⚠ ")
        return path
    if not n:
        return path
    log("Тегер: обнулено %d майже нульових ваг моделі (з ними процесор рахував би в десятки разів повільніше)" % n, "dim", "· ")
    return bytes(buf)


def tag_session(key):
    TAGGER["used"] = time.time()
    if key in TAGGER["sess"]:
        return TAGGER["sess"][key]
    ort = ort_module(); mp, tp = tag_ensure(key); repo, kind, names = TAG_REPOS[key]
    sess, model = None, tag_model_source(mp, kind)
    for prov in tag_providers(ort.get_available_providers()):   # від кращих налаштувань до простого CPU: збій одного варіанта не ламає розбір
        try:
            log("Тегер: створюю сесію моделі %s (%s)…" % (key, prov_name(prov)), "dim", "· ")
            sess = ort.InferenceSession(model, providers=prov); break
        except Exception as e:
            log("Тегер: %s не вдалося (%s)" % (prov_name(prov), short(e, 100)), "yellow", "⚠ ")
    if sess is None:
        raise RuntimeError("onnxruntime не зміг відкрити модель " + key)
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
    detail("Файли", TAGGER["src"].get(key) or os.path.dirname(mp), None, wrap=False)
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
    TAGGER["used"] = time.time()
    return {"kind": "tag", "model": p["model"], "name": TAG_FOLDER[p["model"]], "tags": [[t, round(c, 3)] for t, c in tags[:300]], "rating": [[t, round(c, 3)] for t, c in rating[:4]]}


def run_tagctl(p):
    if p.get("action") == "unload":
        tag_unload()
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
        with GPU_LOCK:   # одна важка задача на відеокарті: генерація чекає, поки це скінчиться
            data = (run_tag if p.get("kind") == "tag" else run_tagctl)(p)
        log("Готово за %.1f с%s" % (time.time() - t0, ("  ·  тегів: %d" % len(data["tags"])) if data.get("tags") is not None else ""), "green", "✔ ")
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
    while True:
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


# ---------- самооновлення ----------
def parse_version(text, name="WORKER_VERSION"):
    """Число з рядка `WORKER_VERSION = N` (або `rem bat-version: N` для .bat); None, якщо нема."""
    m = re.search(r"^(?:%s\s*=|rem\s+bat-version:)\s*(\d+)" % re.escape(name), text, re.M | re.I)
    return int(m.group(1)) if m else None


def fetch_bytes(url, timeout=20):
    req = urllib.request.Request(url + ("&" if "?" in url else "?") + "t=%d" % time.time(), headers={"User-Agent": UA, "Cache-Control": "no-cache"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read(3_000_000)


def bad_version(folder):
    """Остання версія, що впала при запуску й була відкочена (sd_worker.bad): її не ставимо знову."""
    try:
        with open(os.path.join(folder, "sd_worker.bad")) as f:
            return int(f.read().strip() or 0)
    except Exception:
        return 0


def update_bat(fetch, folder, sources):
    """Новіший start-worker.bat кладе поруч як start-worker.bat.new: сам .bat підміниться при наступному запуску (запущений файл не чіпаємо)."""
    path = os.path.join(folder, "start-worker.bat")
    if not os.path.exists(path):
        return False
    with open(path, encoding="utf-8", errors="replace") as f:
        local = parse_version(f.read(), "bat") or 0
    best = None
    for base in sources:
        try:
            data = fetch(base + "start-worker.bat")
            ver = parse_version(data.decode("utf-8-sig"), "bat")
        except Exception:
            continue
        if ver and (best is None or ver > best[0]):
            best = (ver, data)
    if not best or best[0] <= local:
        return False
    data = best[1].replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")   # .bat мусить мати CRLF
    with open(path + ".new", "wb") as f:
        f.write(data)
    return best[0]


def check_update(fetch=fetch_bytes, folder=None, current=None, sources=None, name="sd_worker.py"):
    """Бере з джерел файл із найбільшим WORKER_VERSION; якщо він більший за поточний — атомарно замінює скрипт (стара копія → .bak).
    Повертає нову версію або 0. Недоступне/зіпсоване джерело пропускає; старішою копією не перезаписує."""
    folder = folder or HERE
    current = WORKER_VERSION if current is None else current
    sources = sources or cfg.get("update_sources") or UPDATE_SOURCES
    best, errors = None, []
    for base in sources:
        try:
            data = fetch(base + name)
            text = data.decode("utf-8-sig")
            ver = parse_version(text)
            if ver is None:
                raise ValueError("у файлі немає WORKER_VERSION")
            compile(text, name, "exec")   # зіпсований/обрізаний файл не ставимо
        except Exception as e:
            errors.append("%s: %s" % (base.split("/")[2], short(e, 60))); continue
        if best is None or ver > best[0]:
            best = (ver, data, base)
    if best is None:
        log("Оновлення: воркер із джерел недоступний (%s)" % "; ".join(errors), "yellow", "↻ ")
    updated = 0
    ver, data, base = best or (0, b"", "")
    if best and ver > current and ver > bad_version(folder):
        path = os.path.join(folder, name)
        if os.path.exists(path):
            shutil.copyfile(path, path + ".bak")
        with open(path + ".new", "wb") as f:
            f.write(data)
        os.replace(path + ".new", path)
        log("Знайдено новішу версію воркера: %d → %d (%s)" % (current, ver, base.split("/")[2]), "green", "↻ ")
        updated = ver
    try:
        nb = update_bat(fetch, folder, sources)
        if nb:
            log("Новіший start-worker.bat (версія %d) підставиться при наступному запуску" % nb, "cyan", "↻ ")
    except Exception as e:
        log("start-worker.bat не оновлено: " + short(e, 80), "yellow", "↻ ")
    return updated


def rollback(folder=None, name="sd_worker.py"):
    """Нова версія впала одразу після оновлення: повертає .bak і запам'ятовує, що ця версія погана."""
    folder = folder or HERE
    path = os.path.join(folder, name)
    if not os.path.exists(path + ".bak"):
        return 0
    with open(path, encoding="utf-8", errors="replace") as f:
        bad = parse_version(f.read()) or 0
    with open(os.path.join(folder, "sd_worker.bad"), "w") as f:
        f.write(str(bad))
    os.replace(path + ".bak", path)
    return bad


def auto_update():
    """Перевірка оновлення; якщо оновилось — вихід із кодом перезапуску (супервізор запустить нову версію)."""
    try:
        if check_update():
            log("Перезапускаюсь у нову версію…", "green", "↻ ")
            sys.exit(RESTART_CODE)
    except SystemExit:
        raise
    except Exception as e:
        log("Оновлення не вдалося: " + short(e, 100), "yellow", "↻ ")


def supervise():
    """Батьківський процес: запускає сам воркер дочірнім і перезапускає його, коли той оновився (код 75).
    Якщо щойно оновлена версія одразу падає — відкочує попередню."""
    env = dict(os.environ, SD_WORKER_CHILD="1")
    fast, after_update = 0, False
    while True:
        t0 = time.time()
        try:
            code = subprocess.call([sys.executable, os.path.abspath(__file__)] + sys.argv[1:], env=env)
        except KeyboardInterrupt:
            return 0
        lived = time.time() - t0
        if code == RESTART_CODE:
            fast = fast + 1 if lived < 20 else 0
            if fast >= 5:
                log("Забагато перезапусків підряд, зупиняюсь", "red", "✖ "); return 1
            after_update = True
            continue
        if after_update and lived < 30 and code not in (0, 2, LOCKED_CODE):
            bad = rollback()
            if bad:
                log("Нова версія %d одразу впала (код %s), повернув попередню" % (bad, code), "red", "✖ ")
                after_update = False
                continue
        return code


AUTO_UPDATE = bool(cfg.get("auto_update", True)) and not os.environ.get("SD_NO_UPDATE")


def main():
    if not cfg["token"]:
        sys.stderr.write("Не задано токен: SD_TOKEN або worker.json {\"token\": \"...\"}\n"); sys.exit(2)
    if not acquire_instance_lock():
        log("У цій папці вже працює інший воркер (інше вікно start-worker.bat). Закрий це вікно: два воркери на одну відеокарту не потрібні.", "red", "✖ ")
        sys.exit(LOCKED_CODE)
    updating = AUTO_UPDATE and os.environ.get("SD_WORKER_CHILD") == "1"   # оновлюємось лише під супервізором, який нас перезапустить
    if updating:
        auto_update()
    threading.Thread(target=heartbeat_loop, daemon=True).start()   # «ПК увімкнений» для сайту, навіть поки йде довга робота
    log("Воркер запущено (Ctrl+C щоб зупинити)", "green", "● ")
    detail("Версія", "%d%s" % (WORKER_VERSION, "  ·  самооновлення раз на %s хв" % cfg["update_every"] if updating else "  ·  самооновлення вимкнено"))
    detail("Черга", "одна важка задача за раз: генерація й розбір тегером не йдуть разом, друга чекає" + ("" if cfg.get("wait_forge", True) else "  ·  ручну генерацію у Forge не чекаю"), "dim", wrap=False)
    detail("Сайт", cfg["site"]); detail("Forge", cfg["forge"])
    d = forge_outdir()
    detail("Збереження", (d or "(не вдалося дізнатися; перевір, що Forge запущений з --api)") + ("" if cfg["forge_save"] else "  [вимкнено]"))
    detail("Налаштування", "кроки %s · CFG %s · %s/%s · Shift %s  ·  Hires: %s, %s кр., denoise %s" % (cfg["steps"], cfg["cfg"], cfg["sampler"], cfg["scheduler"], cfg["shift"], cfg["hr_upscaler"], cfg["hr_steps"], cfg["hr_denoise"]))
    detail("Civitai", "ввімкнено (метадані LoRA)" if cfg.get("civitai") else "вимкнено")
    sync_loras(force=True)
    try:
        have = [k for k in TAG_REPOS if tag_files(k)]
        detail("Тегер", "локально готові моделі: " + (", ".join(have) or "жодної (докачаються з Hugging Face при першому запуску)") + "  ·  папка для нових: " + tagger_dir())
        for k in have:
            detail("", "%s ← %s" % (k, TAGGER["src"].get(k, "?")), "dim", wrap=False)
        if len(have) < len(TAG_REPOS):
            detail("Шукав у", "; ".join(tag_roots()) or "(папок для пошуку нема)", "dim")
    except Exception as e:
        detail("Тегер", "помилка перевірки: " + short(e, 120), "yellow")
    threading.Thread(target=stats_loop, daemon=True).start()   # стан ПК для сайту (кнопка «Стан ПК»)
    print()
    down, last, next_idle = False, None, time.time() + 300
    next_update = time.time() + cfg["update_every"] * 60
    while True:
        sync_loras()
        try:
            nx = poll_next()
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
            if updating and time.time() >= next_update:   # лише коли немає задач
                auto_update(); next_update = time.time() + cfg["update_every"] * 60
            idle = cfg.get("tagger_idle_min") or 0
            if idle and TAGGER["sess"] and time.time() - TAGGER.get("used", 0) > idle * 60:
                tag_unload("простій %s хв" % idle)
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
        except Cancelled:
            log("Задачу скасовано користувачем через %d с, беру наступну" % (time.time() - t0), "yellow", "■ ")
            print(); last = stamp(); next_idle = time.time() + 300
            continue   # сайт уже знає, що задачу скасовано: результат не передаємо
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
    if AUTO_UPDATE and os.environ.get("SD_WORKER_CHILD") != "1":
        sys.exit(supervise())
    try:
        main()
    except KeyboardInterrupt:
        log("Воркер зупинено", "yellow", "■ ")
