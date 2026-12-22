#!/usr/bin/env python3
"""Згенерувати картинку через «Віддалений SD» і зберегти у файл. Для нейронок і скриптів (лише стандартна бібліотека).

За замовчуванням робить те саме, що кнопка «Згенерувати» на сайті: ті самі три LoRA (на початку промпта), той самий негативний промпт,
пропорція 9:16 з довгою стороною 1536 (кратно 64, тобто 896×1536), апскейл 1.5×, ADetailer вимкнено. Усе змінюється прапорцями нижче.

Приклади:
  python3 sd_generate.py --prompt "masterpiece, 1girl, castle, dragon" --out covers/book1.webp --ratio 3:4
  python3 sd_generate.py --prompt "scenery, forest" --out img/forest.webp --landscape --upscale 1
  python3 sd_generate.py --prompt "..." --out x.webp --dry-run      # лише показати, що буде відправлено

Вхід: змінна середовища SD_KEY=логін:пароль (акаунт, підтверджений в адмінці), або SD_LOGIN + SD_PASSWORD. Сайт: SD_SITE (типово https://zbyrai.pages.dev).
Код виходу: 0 готово, 2 ПК вимкнений, 3 помилка входу/генерації, 4 таймаут."""
import argparse, base64, json, math, os, re, struct, sys, time, urllib.request, urllib.error, zlib

SITE = os.environ.get("SD_SITE", "https://zbyrai.pages.dev").rstrip("/")
KEY = os.environ.get("SD_KEY") or (os.environ.get("SD_LOGIN", "") + ":" + os.environ.get("SD_PASSWORD", ""))
TOKEN = ""

# Ті самі значення за замовчуванням, що й на сайті (sd-remote/app.js)
NEG_DEFAULT = ("bad quality, worst quality, low quality, lowres, score_1, score_2, jpeg artifacts, logo, watermark,\n"
               "bad anatomy, bad hands, fewer fingers, missing fingers,\nflat color, 2d, anime, monochrome,\n(abs, muscular),")
LORAS_DEFAULT = [("Epistail_0.1", 0.6), ("PFT_ASH_0.1", 0.5)]
RATIOS = ["1:1", "2:3", "3:4", "4:5", "5:7", "9:16", "9:21"]


def size_for(ratio, landscape=False, long_side=1536):
    """Розмір за пропорцією: довга сторона = long_side, коротка кратна 64 (як на сайті)."""
    a, b = (int(x) for x in ratio.split(":"))
    lo, hi = min(a, b), max(a, b)
    short = max(64, round(long_side * lo / hi / 64) * 64)
    return (long_side, short) if landscape else (short, long_side)


def fmt_w(w):
    return ("%g" % round(w, 2))


def lora_tags(loras):
    return ", ".join("<lora:%s:%s>" % (n, fmt_w(w)) for n, w in loras)


def build_prompt(text, loras):
    """LoRA спочатку, потім теги (так само, як на сайті)."""
    text = re.sub(r",\s*$", "", text.strip())
    return ", ".join(x for x in (lora_tags(loras), text) if x)


def parse_lora(spec):
    name, _, w = spec.partition(":")
    if not name.strip():
        raise argparse.ArgumentTypeError("очікується назва:сила, напр. Epistail_0.1:0.2")
    try:
        return name.strip(), float(w) if w else 0.8
    except ValueError:
        raise argparse.ArgumentTypeError("сила LoRA має бути числом: " + spec)


def build_request(a):
    """Тіло запиту до сайту за аргументами (чиста функція, без мережі)."""
    if a.width and a.height:
        w, h = int(round(a.width / 64) * 64), int(round(a.height / 64) * 64)
    else:
        w, h = size_for(a.ratio, a.landscape, a.long)
    loras = [] if (a.no_lora or "<lora:" in a.prompt) else ((a.lora or []) if a.replace_lora else LORAS_DEFAULT + (a.lora or []))  # лори вже в промпті: типові не додавати (без дубля)
    neg = a.negative if a.negative is not None else NEG_DEFAULT
    if a.negative_add:
        neg = neg.rstrip().rstrip(",") + ", " + a.negative_add.strip()
    return {"prompt": build_prompt(a.prompt, loras), "negative": neg, "width": w, "height": h, "steps": a.steps, "seed": a.seed,
            "upscale": a.upscale, "adFace": a.adetailer and not a.no_adetailer, "adPrompt": a.ad_prompt, "adNeg": a.ad_negative}


def describe(body, loras_used):
    up = body["upscale"]
    lines = ["LoRA: " + (", ".join(re.findall(r"<lora:[^>]+>", body["prompt"])) or "НЕМАЄ (вимкнено)"), "Промпт: " + body["prompt"], "Негативний: " + " ".join(body["negative"].split()),
             "Розмір: %dx%d" % (body["width"], body["height"]) + (" -> апскейл %s×" % fmt_w(up) if up > 1 else ""),
             "ADetailer: " + ("обличчя" if body["adFace"] else "вимкнено"), "Seed: " + ("випадковий" if body["seed"] < 0 else str(body["seed"]))]
    return "\n".join(lines)


def call(path, payload=None, raw=False):
    req = urllib.request.Request(SITE + "/api/sd/" + path, data=None if payload is None else json.dumps(payload).encode(),
                                 headers={"x-token": TOKEN, "Content-Type": "application/json", "User-Agent": "zbyrai-sd-cli/1.1"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.read() if raw else json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        try:
            msg = json.loads(e.read().decode()).get("error", "")
        except Exception:
            msg = ""
        sys.exit("Помилка %s: %s" % (e.code, msg or "запит відхилено"))


def save_image(data, out, quality=100):
    """Результат ЗАВЖДИ зберігається як WebP, незалежно від розширення в --out (воно підміняється на .webp).
    Сайт зазвичай віддає WebP. Якщо прийшов PNG, конвертуємо через Pillow; без Pillow збережемо PNG із розширенням .png і попередимо."""
    base = os.path.splitext(out)[0]
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        path = base + ".webp"
    else:
        try:
            import io
            from PIL import Image
            buf = io.BytesIO(); Image.open(io.BytesIO(data)).convert("RGB").save(buf, "WEBP", quality=quality)
            data, path = buf.getvalue(), base + ".webp"
        except Exception:
            path = base + ".png"
            print("УВАГА: сервер віддав не WebP, а Pillow недоступний (pip install pillow), тому збережено PNG: " + path)
    if path != out:
        print("Файл збережено як " + path)
    with open(path, "wb") as f:
        f.write(data)
    return path



# ---- Інпейнт / виправлення обличчя: картинка-джерело, маска, розмір
def img_size(d):
    """Розмір (w, h) PNG/WebP/JPEG без Pillow."""
    if d[:8] == b"\x89PNG\r\n\x1a\n":
        return struct.unpack(">II", d[16:24])
    if d[:4] == b"RIFF" and d[8:12] == b"WEBP":
        t = d[12:16]
        if t == b"VP8 ":
            return struct.unpack("<HH", d[26:30])[0] & 0x3FFF, struct.unpack("<HH", d[26:30])[1] & 0x3FFF
        if t == b"VP8L":
            b = d[21:25]
            return 1 + (((b[1] & 0x3F) << 8) | b[0]), 1 + (((b[3] & 0xF) << 10) | (b[2] << 2) | ((b[1] & 0xC0) >> 6))
        if t == b"VP8X":
            return 1 + int.from_bytes(d[24:27], "little"), 1 + int.from_bytes(d[27:30], "little")
    if d[:2] == b"\xff\xd8":
        i = 2
        while i + 9 < len(d):
            if d[i] != 0xFF:
                i += 1; continue
            m = d[i + 1]
            if m in (0xC0, 0xC1, 0xC2):
                return struct.unpack(">HH", d[i + 5:i + 9])[::-1]
            i += 2 + struct.unpack(">H", d[i + 2:i + 4])[0]
    raise SystemExit("Не вдалося визначити розмір картинки (потрібен PNG/WebP/JPEG)")


def make_mask(w, h, box=None, circle=None):
    """Чорно-біла PNG-маска розміру w×h (біле = перемалювати), без Pillow. box=(x,y,w,h), circle=(cx,cy,r)."""
    rows = []
    for y in range(h):
        row = bytearray(w)
        if box and box[1] <= y < box[1] + box[3]:
            row[max(0, box[0]):max(0, min(w, box[0] + box[2]))] = b"\xff" * max(0, min(w, box[0] + box[2]) - max(0, box[0]))
        if circle:
            dy = y - circle[1]
            if abs(dy) <= circle[2]:
                dx = int(math.sqrt(circle[2] ** 2 - dy ** 2))
                a, b = max(0, circle[0] - dx), min(w, circle[0] + dx + 1)
                if b > a:
                    row[a:b] = b"\xff" * (b - a)
        rows.append(b"\0" + bytes(row))
    def chunk(t, c):
        return struct.pack(">I", len(c)) + t + c + struct.pack(">I", zlib.crc32(t + c) & 0xFFFFFFFF)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 0, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(b"".join(rows), 9)) + chunk(b"IEND", b"")
    return base64.b64encode(png).decode()


def fit_upload(data, limit=1400000):
    """Завантаження на сервер до ~1 МБ: якщо більше, перекодуємо в WebP (якість 90+), потім зменшуємо розмір (потрібен Pillow)."""
    if len(base64.b64encode(data)) <= limit:
        return data
    try:
        import io
        from PIL import Image
        im = Image.open(io.BytesIO(data)).convert("RGB")
        for _ in range(8):
            for q in (100, 95, 92, 90):
                buf = io.BytesIO(); im.save(buf, "WEBP", quality=q)
                if len(base64.b64encode(buf.getvalue())) <= limit:
                    return buf.getvalue()
            im = im.resize((int(im.width * 0.9), int(im.height * 0.9)))
    except ImportError:
        pass
    sys.exit("Файл завеликий для завантаження (до ~1 МБ). Встанови Pillow або дай id готової картинки.")


def source_of(src):
    """src: id картинки на сервері або шлях до файлу (завантажується). Повертає (id, байти, (w, h))."""
    if os.path.isfile(src):
        data = fit_upload(open(src, "rb").read())
        w, h = img_size(data)
        sid = call("upload", {"image": base64.b64encode(data).decode(), "w": w, "h": h, "name": os.path.basename(src)[:80]})["id"]
        return sid, data, (w, h)
    data = call("image?id=" + src, raw=True)
    return src, data, img_size(data)


def parse_nums(txt, n):
    try:
        v = [int(float(x)) for x in txt.replace("x", ",").split(",")]
    except ValueError:
        v = []
    if len(v) != n:
        raise argparse.ArgumentTypeError("очікується %d числа через кому, напр. 120,80,200,200" % n)
    return v


def edit_request(a, size):
    """Тіло submit для --inpaint / --facefix (чиста функція). size: розмір вихідної картинки (w, h) або None."""
    loras = [] if (a.no_lora or "<lora:" in a.prompt) else ((a.lora or []) if a.replace_lora else LORAS_DEFAULT + (a.lora or []))
    neg = a.negative if a.negative is not None else NEG_DEFAULT
    if a.negative_add:
        neg = neg.rstrip().rstrip(",") + ", " + a.negative_add.strip()
    base = {"prompt": build_prompt(a.prompt, loras), "negative": neg, "steps": a.steps, "seed": a.seed}
    if a.facefix:
        return dict(base, kind="facefix", adPrompt=a.ad_prompt, adNeg=a.ad_negative)
    side = max(512, min(1536, int(round(a.proc / 64) * 64)))
    if a.mask:
        mask = base64.b64encode(open(a.mask, "rb").read()).decode()
    elif size:
        mask = make_mask(size[0], size[1], a.box, a.circle)
    else:
        mask = "(буде створена за розміром картинки)"
    return dict(base, kind="inpaint", mask=mask, denoise=a.denoise, width=side, height=side, padding=a.padding, blur=a.blur)


def run_edit(a):
    src = a.facefix or a.inpaint
    if not a.facefix and not (a.mask or a.box or a.circle):
        sys.exit("Для --inpaint потрібна область: --box x,y,w,h, --circle cx,cy,r або --mask файл.png")
    size = None
    if os.path.isfile(src):
        size = img_size(open(src, "rb").read())
    if a.dry_run:
        body = edit_request(a, size)
        print(json.dumps(dict(body, mask=str(body.get("mask", ""))[:40] + "…"), ensure_ascii=False)); return
    login_ping()
    if a.facefix and not os.path.isfile(src):
        sid, size = src, None
    else:
        sid, _data, size = source_of(src)
    body = edit_request(a, size)
    body["srcId"] = sid
    print(describe_edit(body, size), flush=True)
    wait_and_save(call("submit", body)["id"], a, body)


def describe_edit(b, size):
    lines = ["Режим: " + b["kind"], "LoRA: " + (", ".join(re.findall(r"<lora:[^>]+>", b["prompt"])) or "НЕМАЄ"), "Промпт: " + b["prompt"],
             "Негативний: " + " ".join(b["negative"].split())]
    if b["kind"] == "inpaint":
        lines.append("Картинка %dx%d, denoise %s, обробка %dx%d, padding %d" % (size[0], size[1], b["denoise"], b["width"], b["height"], b["padding"]))
    return "\n".join(lines)


def login_ping():
    if len(KEY) < 3:
        sys.exit("Не задано SD_KEY (логін:пароль)")
    global TOKEN
    login, _, password = KEY.partition(":")
    TOKEN = call("login", {"login": login, "password": password})["token"]
    if not call("ping").get("online"):
        print("ПК із Stable Diffusion зараз вимкнений. Попроси користувача увімкнути ПК і воркер."); sys.exit(2)


def verify(info, body):
    """Звіряє те, що Forge записав у метадані, з тим, що ми відправили (LoRA, негативний, ADetailer, апскейл). Лише попередження."""
    t = (info or {}).get("infotext") or ""
    if not t or body.get("kind") in ("inpaint", "facefix"):
        return
    sent = re.findall(r"<lora:([^:>]+)", body.get("prompt", ""))
    got = re.search(r'Lora hashes: "([^"]*)"', t)
    got_names = [x.split(":")[0].strip() for x in got.group(1).split(",")] if got else []
    probs = []
    miss = [n for n in sent if n not in got_names]
    if miss:
        probs.append("LoRA відправлено, але немає в метаданих Forge: " + ", ".join(miss))
    if body.get("negative", "").strip() and "Negative prompt:" not in t:
        probs.append("негативного промпта немає в метаданих Forge")
    if body.get("adFace") and "ADetailer model" not in t:
        probs.append("ADetailer увімкнено, але в метаданих його немає")
    if body.get("upscale", 1) > 1 and "Hires upscale" not in t:
        probs.append("апскейл відправлено, але Hires у метаданих немає")
    print("Перевірка метаданих Forge: " + ("ок (LoRA: %s)" % (", ".join(got_names) or "немає") if not probs else "; ".join(probs)))


def wait_and_save(job, a, body=None):
    end = time.time() + a.timeout
    while time.time() < end:
        time.sleep(4)
        st = call("status?id=" + job)
        if st["status"] == "done":
            path = save_image(call("image?id=" + job, raw=True), a.out, a.quality)
            print("Готово: %s (seed %s, id %s)" % (path, (st.get("info") or {}).get("seed", "?"), job))
            if body:
                verify(st.get("info"), body)
            return
        if st["status"] == "error":
            print("Помилка генерації:", st.get("error")); sys.exit(3)
    print("Таймаут очікування"); sys.exit(4)


def parser():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("--prompt", required=True, help="теги/опис англійською")
    a.add_argument("--out", required=True, help="куди зберегти; результат завжди WebP (розширення підміняється на .webp)")
    a.add_argument("--negative", default=None, help="ПОВНІСТЮ замінити негативний промпт (небажано; краще --negative-add)")
    a.add_argument("--negative-add", default="", help="додати до типового негативного промпта")
    a.add_argument("--ratio", default="9:16", choices=RATIOS, help="пропорції (типово 9:16)")
    a.add_argument("--landscape", action="store_true", help="горизонтально (типово вертикально)")
    a.add_argument("--long", type=int, default=1536, help="довга сторона до апскейлу, кратна 64 (640–1536)")
    a.add_argument("--width", type=int, default=0, help="точна ширина (разом із --height; перекриває --ratio)")
    a.add_argument("--height", type=int, default=0)
    a.add_argument("--upscale", type=float, default=1.5, help="апскейл 1–2× (1 = вимкнено; типово 1.5)")
    a.add_argument("--adetailer", action="store_true", help="увімкнути ADetailer для обличчя (типово вимкнено)")
    a.add_argument("--no-adetailer", action="store_true", help="вимкнути ADetailer (типово й так вимкнено; лишено для сумісності)")
    a.add_argument("--ad-prompt", default="", help="позитивний промпт ADetailer"); a.add_argument("--ad-negative", default="", help="негативний промпт ADetailer")
    a.add_argument("--lora", action="append", type=parse_lora, help="додаткова LoRA назва:сила (можна кілька; типові LoRA лишаються)")
    a.add_argument("--replace-lora", action="store_true", help="--lora ЗАМІНЮЄ типові LoRA (за замовчуванням додаються до них)")
    a.add_argument("--no-lora", action="store_true", help="без LoRA")
    a.add_argument("--steps", type=int, default=0, help="2–12; 0 = як налаштовано на ПК")
    a.add_argument("--seed", type=int, default=-1); a.add_argument("--timeout", type=int, default=900)
    a.add_argument("--quality", type=int, default=100, choices=range(90, 101), metavar="90-100", help="якість WebP при конвертації з PNG (типово 100; WebP із сервера зберігається як є, його якість задає воркер ≥90)")
    a.add_argument("--inpaint", default="", metavar="ID|ФАЙЛ", help="перемалювати ділянку готової картинки (id з рядка «Готово» або файл); потрібна область і --prompt")
    a.add_argument("--facefix", default="", metavar="ID|ФАЙЛ", help="лише перегенерувати обличчя (ADetailer) готової картинки")
    a.add_argument("--box", type=lambda t: parse_nums(t, 4), help="область x,y,ширина,висота (у пікселях вихідної картинки)")
    a.add_argument("--circle", type=lambda t: parse_nums(t, 3), help="область-коло cx,cy,радіус")
    a.add_argument("--mask", default="", help="своя PNG-маска (біле = перемалювати), розміром як картинка")
    a.add_argument("--denoise", type=float, default=0.5, help="сила зміни 0.05–1 (вираз обличчя 0.4–0.6, поза/зброя 0.6–0.8, підтяжка деталей 0.2–0.35)")
    a.add_argument("--padding", type=int, default=64, help="поле навколо області для контексту (0–256)")
    a.add_argument("--blur", type=int, default=8, help="розмиття краю маски (0–64)")
    a.add_argument("--proc", type=int, default=1024, help="розмір обробки області 512–1536 (більше = дрібніші деталі)")
    a.add_argument("--dry-run", action="store_true", help="показати, що буде відправлено, і вийти")
    return a


def update():
    """Оновити SKILL.md і сам скрипт з сайту однією командою: python3 sd_generate.py --update"""
    here = os.path.dirname(os.path.abspath(__file__))
    for name in ("SKILL.md", "sd_generate.py"):
        req = urllib.request.Request(SITE + "/docs/claude-skill-sdxl/sd-image/" + name, headers={"User-Agent": "zbyrai-sd-cli/1.1"})
        data = urllib.request.urlopen(req, timeout=60).read()
        if name.endswith(".py") and b"def main" not in data:
            sys.exit("Оновлення відхилено: отримано не скрипт")
        with open(os.path.join(here, name), "wb") as f:
            f.write(data)
        print("Оновлено " + name)


def main():
    if "--update" in sys.argv:
        return update()
    a = parser().parse_args()
    if a.inpaint or a.facefix:
        return run_edit(a)
    body = build_request(a)
    if a.no_lora or a.negative is not None:
        print("УВАГА: типові LoRA або негативний промпт змінено вручну. Це не те саме, що кнопка на сайті.", flush=True)
    print(describe(body, None), flush=True)
    if a.dry_run:
        print(json.dumps(body, ensure_ascii=False)); return
    login_ping()
    wait_and_save(call("submit", body)["id"], a, body)

if __name__ == "__main__":
    main()
