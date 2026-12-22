"""API сайту (functions/api/sd) на цьому ПК: той самий інтерфейс sd-remote, а картинки робить ComfyUI."""
import asyncio
import base64
import json
import os
import re
import struct
import time
import uuid

import aiohttp
import psutil
from aiohttp import web

import folder_paths
from comfy.cli_args import args
from server import PromptServer

from . import forgesave, sd_worker, sdengine

HERE = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.join(HERE, "sd")
ID = re.compile(r"^[0-9a-f-]{36}$")
routes = PromptServer.instance.routes

jobs = {}        # id -> стан; готові задачі також лежать на диску
pending = []     # id у черзі
gpu = asyncio.Lock()   # одна важка задача за раз: і для цієї сторінки, і для задач із сайту
state = {"current": None, "prompt_id": None, "consumer": None, "loras": None, "lora_scan": None}


def data_dir():
    return os.path.join(folder_paths.get_output_directory(), "gen")


def read_json(path, default=None):
    if not os.path.isfile(path):
        return default
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def write_json(path, value):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(value, f, ensure_ascii=False)


def find_job(job_id):
    if not ID.match(job_id or ""):
        return None
    return jobs.get(job_id) or read_json(os.path.join(data_dir(), job_id + ".json"))


def image_path(job_id):
    job = find_job(job_id)
    if not job or job["status"] != "done" or not job.get("file"):
        return None
    path = os.path.join(data_dir(), os.path.basename(job["file"]))
    return path if os.path.isfile(path) else None


def current_model():
    available = sdengine.models()
    saved = read_json(os.path.join(HERE, "sd_model.json"), {}).get("model")
    if saved in available:
        return saved
    preferred = next((m for m in available if sdengine.DEFAULT_MODEL.lower() in m.lower()), None)
    return preferred or next((m for m in available if "turbo" in m.lower() and sdengine.family(m) == "anima"), available[0] if available else "")


def number(value, default, low, high):
    try:
        value = float(value)
    except (TypeError, ValueError):
        return default
    return min(high, max(low, value))


def clean(p):
    """Те саме, що cleanParams на сайті, але без його обмеження на 12 кроків."""
    kind = p.get("kind")
    out = {
        "prompt": str(p.get("prompt") or "")[:6000].strip(), "negative": str(p.get("negative") or "")[:2000].strip(),
        "steps": int(number(p.get("steps"), 0, 0, 60)), "cfg": number(p.get("cfg"), 0, 0, 15),
        "seed": int(number(p.get("seed"), -1, -1, 4294967295)),
    }
    side = lambda v, d: int(round(number(v, d, 256, 1536) / 8) * 8)
    if kind in ("tag", "tagctl"):
        model = str(p.get("model"))
        return {"kind": kind, "model": model if model in sd_worker.TAG_REPOS else "swinv2",
                "action": "unload" if p.get("action") == "unload" else "load", "srcId": str(p.get("srcId") or "")}
    face = {k: str(p.get(k) or "")[:1000].strip() for k in ("adPrompt", "adNeg")}
    if kind == "facefix":
        out.update(face, kind=kind, srcId=str(p.get("srcId") or ""))
        return out
    if kind == "inpaint":
        out.update(kind=kind, srcId=str(p.get("srcId") or ""), mask=str(p.get("mask") or ""),
                   width=side(p.get("width"), 1024), height=side(p.get("height"), 1024),
                   denoise=number(p.get("denoise"), 0.5, 0.05, 1), blur=int(number(p.get("blur"), 8, 0, 64)),
                   padding=int(number(p.get("padding"), 64, 0, 256)))
        return out
    out.update(width=side(p.get("width"), 512), height=side(p.get("height"), 512), adFace=bool(p.get("adFace")), **face)
    limit = max(1.0, int(2800 / max(out["width"], out["height"]) * 20) / 20)
    out["upscale"] = min(limit, round(number(p.get("upscale"), 1, 1, 2) * 20) / 20)
    return out


async def own(path, body=None):
    """Запит до цього ж ComfyUI."""
    async with aiohttp.ClientSession() as session:
        async with session.request("GET" if body is None else "POST", f"http://127.0.0.1:{args.port}{path}", json=body) as r:
            text = await r.text()
            if r.status >= 400:
                raise RuntimeError(text[:600])
            return json.loads(text) if text.startswith(("{", "[")) else None


def sniff_ext(data):
    return {b"RIFF": ".webp", b"\x89PNG": ".png"}.get(data[:4]) or (".jpg" if data[:3] == b"\xff\xd8\xff" else None)


async def run_image(job_id, job, src_bytes=None):
    """Одна картинка через ComfyUI. src_bytes: вихідна картинка, якщо вона не лежить у цій папці (задача з сайту)."""
    p = job["params"]
    source = mask = None
    if p.get("kind") in ("inpaint", "facefix"):
        if src_bytes is None:
            src = image_path(p["srcId"])
            if not src:
                raise RuntimeError("Вихідну картинку не знайдено.")
            with open(src, "rb") as f:
                src_bytes = f.read()
        folder = os.path.join(folder_paths.get_input_directory(), "sdlocal")
        os.makedirs(folder, exist_ok=True)
        source, mask = f"sdlocal/{job_id}_src{sniff_ext(src_bytes) or '.png'}", f"sdlocal/{job_id}_mask.png"
        with open(os.path.join(folder_paths.get_input_directory(), source), "wb") as out:
            out.write(src_bytes)
        if "mask" in p:
            with open(os.path.join(folder_paths.get_input_directory(), mask), "wb") as out:
                out.write(base64.b64decode(p["mask"].split(",")[-1]))
    sd_worker.tag_unload()   # тегер займає кілька ГБ пам'яті, а Windows тут і так на межі
    model = current_model()
    graph, info = sdengine.build(p, model, job_id, source, mask)
    two_passes = sdengine.HIRES_NODE in graph
    client = "sdlocal-" + job_id
    async with aiohttp.ClientSession() as session:
        async with session.ws_connect(f"http://127.0.0.1:{args.port}/ws?clientId={client}", max_msg_size=0) as ws:
            state["prompt_id"] = (await own("/prompt", {"prompt": graph, "client_id": client}))["prompt_id"]
            node = None
            async for msg in ws:
                if msg.type != aiohttp.WSMsgType.TEXT:
                    continue
                event = json.loads(msg.data)
                kind, data = event["type"], event.get("data") or {}
                if data.get("prompt_id") != state["prompt_id"]:
                    continue
                if kind == "executing":
                    node = data.get("node")
                elif kind == "progress":
                    part = data["value"] / data["max"]
                    if node == sdengine.HIRES_NODE:
                        job["progress"] = 0.45 + 0.52 * part
                    elif node == sdengine.BASE_NODE:
                        job["progress"] = (0.4 if two_passes else 0.95) * part
                    elif node == sdengine.FACE_NODE:
                        job["progress"] = 0.98 if p.get("kind") != "facefix" else 0.95 * part
                elif kind == "execution_error":
                    raise RuntimeError(data.get("exception_message", "помилка ComfyUI")[:300])
                elif kind == "execution_interrupted":
                    return None
                elif kind == "execution_success":
                    break
    # «успіх» приходить трохи раніше, ніж задача потрапляє в історію
    while state["prompt_id"] not in (history := await own("/history/" + state["prompt_id"])):
        await asyncio.sleep(0.3)
    outputs = history[state["prompt_id"]]["outputs"]
    name = outputs[sdengine.SAVE_NODE]["images"][0]["filename"]
    note = ""
    if outputs.get(sdengine.FACE_NODE, {}).get("faces") == [0]:
        if p.get("kind") == "facefix":
            raise RuntimeError("Обличчя на картинці не знайдено.")
        note = "\nADetailer: обличчя не знайдено."
    saved = os.path.join(data_dir(), name)
    root = forgesave.images_root(sd_worker.cfg.get("images_dir"), folder_paths.get_output_directory(), folder_paths.base_path)
    if root and sd_worker.cfg.get("forge_save", True):   # копія в Images\Text2Img або Img2Img, як раніше в Forge
        try:
            saved = await asyncio.to_thread(forgesave.save, saved, root, p.get("kind"), p["seed"], info + note)
        except Exception as e:
            print(f"[hero3d] не вдалося зберегти копію в {root}: {e}", flush=True)
    return name, {"seed": p["seed"], "infotext": info + note, "saved": saved,
                  "request": dict(p, mask="<маска>") if "mask" in p else p}


def run_tagger(p):
    """Розбір картинки на теги й керування моделлю тегера: код воркера сайту, моделі з папки Forge."""
    if p["kind"] == "tagctl":
        return sd_worker.run_tagctl(p)
    with open(image_path(p["srcId"]), "rb") as f:
        tags, rating = sd_worker.tag_infer(p["model"], f.read())
    return {"kind": "tag", "model": p["model"], "name": sd_worker.TAG_FOLDER[p["model"]],
            "tags": [[t, round(c, 3)] for t, c in tags[:300]], "rating": [[t, round(c, 3)] for t, c in rating[:4]]}


def pc_stats():
    ram = psutil.virtual_memory()
    tagger = sd_worker.TAGGER
    return {"ts": int(time.time() * 1000), "up": int(time.time() - sd_worker.START), "gpu": sd_worker.gpu_stats(),
            "cpu": round(psutil.cpu_percent()), "ram": {"used": ram.used >> 20, "total": ram.total >> 20},
            "tagger": {"ok": True, "loaded": tagger["loaded"], "model": tagger["model"], "dl": tagger["dl"],
                       "models": {k: bool(sd_worker.tag_files(k)) for k in sd_worker.TAG_REPOS}}}


async def consume():
    while pending:
        job_id = pending.pop(0)
        job = jobs[job_id]
        await gpu.acquire()
        state["current"], state["prompt_id"] = job_id, None
        if job["status"] == "cancelled":   # скасували, поки чекав на відеокарту
            state["current"] = None
            gpu.release()
            continue
        job.update(status="running", progress=0.0)
        try:
            if job["params"].get("kind") in ("tag", "tagctl"):
                data = await asyncio.to_thread(run_tagger, job["params"])
                if job["status"] != "cancelled":
                    job.update(status="done", info=data)
                continue
            made = await run_image(job_id, job)
            if made is None or job["status"] == "cancelled":
                job["status"] = "cancelled"
            else:
                job.update(status="done", file=made[0], info=made[1], updated=time.time())
                write_json(os.path.join(data_dir(), job_id + ".json"),
                           {k: job[k] for k in ("status", "file", "info", "created", "updated")})
        except Exception as e:
            if job["status"] != "cancelled":
                job.update(status="error", error=str(e)[:300] or type(e).__name__)
                print(f"[hero3d] помилка генерації: {job['error']}", flush=True)
        finally:
            state["current"] = None
            gpu.release()


def reply(value, status=200):
    return web.json_response(value, status=status, headers={"Cache-Control": "no-store"})


def fail(text, status=400):
    return reply({"error": text}, status)


def local(request):
    return request.remote in ("127.0.0.1", "::1")


async def ping(request):
    running = 1 if state["current"] else 0
    done = sum(1 for j in jobs.values() if j["status"] == "done")
    return reply({"online": True, "queue": len(pending) + running, "queued": len(pending), "running": running,
                  "done24": done, "stats": await asyncio.to_thread(pc_stats)})


async def me(request):
    return reply({"user": "цей ПК", "token": "0" * 32})


async def submit(request):
    p = clean(await request.json())
    tagger = p.get("kind") in ("tag", "tagctl")
    if p.get("kind") in ("tag", "facefix") and not image_path(p["srcId"]):
        return fail("Вихідну картинку не знайдено.")
    if not tagger and not p["prompt"]:
        return fail("Напиши промпт")
    if p.get("kind") == "inpaint" and (not p["mask"] or not image_path(p["srcId"])):
        return fail("Зафарбуй ділянку на наявній картинці.")
    job_id = str(uuid.uuid4())
    jobs[job_id] = {"status": "queued", "params": p, "created": time.time()}
    pending.append(job_id)
    if not state["consumer"] or state["consumer"].done():
        state["consumer"] = asyncio.create_task(consume())
    return reply({"id": job_id})


async def cancel(request):
    job_id = str((await request.json()).get("id") or "")
    job = jobs.get(job_id)
    if not job:
        return fail("Задачі не знайдено (можливо, застаріла)", 404)
    if job["status"] not in ("queued", "running"):
        return reply({"ok": True, "status": job["status"]})
    was, job["status"] = job["status"], "cancelled"
    if job_id in pending:
        pending.remove(job_id)
    elif state["current"] == job_id and state["prompt_id"]:
        await own("/queue", {"delete": [state["prompt_id"]]})
        await own("/interrupt", {"prompt_id": state["prompt_id"]})
    return reply({"ok": True, "status": "cancelled", "was": was})


async def status(request):
    job = find_job(request.query.get("id"))
    if not job:
        return fail("Задачі не знайдено (можливо, застаріла)", 404)
    position = pending.index(request.query["id"]) + 1 if job["status"] == "queued" else 0
    return reply({"status": job["status"], "position": position, "blocker": "gen" if position and state["current"] else "",
                  "progress": job.get("progress") if job["status"] == "running" else None,
                  "error": job.get("error", ""), "info": job.get("info")})


async def image(request):
    path = image_path(request.query.get("id"))
    if not path:
        return web.Response(status=404, text="Немає картинки")
    return web.FileResponse(path, headers={"Cache-Control": "private, max-age=86400"})


async def upload(request):
    body = await request.json()
    data = base64.b64decode(str(body.get("image") or ""))
    ext = {b"RIFF": ".webp", b"\x89PNG": ".png"}.get(data[:4]) or (".jpg" if data[:3] == b"\xff\xd8\xff" else None)
    if not ext:
        return fail("Підтримуються WebP, PNG і JPEG")
    job_id = str(uuid.uuid4())
    os.makedirs(data_dir(), exist_ok=True)
    with open(os.path.join(data_dir(), job_id + ext), "wb") as f:
        f.write(data)
    write_json(os.path.join(data_dir(), job_id + ".json"),
               {"status": "done", "file": job_id + ext, "info": {"seed": -1}, "created": time.time()})
    return reply({"id": job_id})


def safetensors_metadata(path):
    with open(path, "rb") as f:
        size = struct.unpack("<Q", f.read(8))[0]
        return json.loads(f.read(size)).get("__metadata__") or {}


def scan_loras():
    items = []
    for name in folder_paths.get_filename_list("loras"):
        path = folder_paths.get_full_path("loras", name)
        if path and path.endswith(".safetensors"):
            items.append({"name": os.path.splitext(os.path.basename(path))[0], "path": os.path.normpath(path),
                          "metadata": safetensors_metadata(path)})
    folders = [os.path.normpath(f) for f in folder_paths.get_folder_paths("loras")]
    out = []
    for item in items:
        root = next((f for f in folders if item["path"].startswith(f + os.sep) and "lora" in os.path.basename(f).lower()), "")
        out.append(sd_worker.lora_info(item, root))
    sd_worker.ensure_civitai(items)   # у фоні дізнається з Civitai назви й тригер-слова нових файлів
    return sorted(out, key=lambda x: x["name"].lower())


async def loras(request):
    if state["loras"] is None:
        state["lora_scan"] = state["lora_scan"] or asyncio.create_task(asyncio.to_thread(scan_loras))
        state["loras"] = await state["lora_scan"]
        state["lora_scan"] = None
    return reply({"loras": state["loras"]})


async def loras_refresh(request):
    state["loras"] = None
    return reply({"ok": True, "online": True})


async def civ(request):
    """Проксі до Civitai: картки моделей і галереї. Пошук за словами потребує ключа, якого тут немає."""
    q = request.query
    digits = lambda k: re.sub(r"\D", "", q.get(k, ""))[:12]
    if q.get("kind") == "model" and digits("id"):
        url, params = "https://civitai.com/api/v1/models/" + digits("id"), {}
    elif q.get("kind") == "images" and digits("modelVersionId"):
        url = "https://civitai.com/api/v1/images"
        params = {k: q[k] for k in ("limit", "sort", "period", "cursor") if k in q}
        params["modelVersionId"] = digits("modelVersionId")
    else:
        return fail("nokey", 503)
    key = sd_worker.cfg.get("civitai_key")
    headers = {"Authorization": "Bearer " + key} if key else {}
    async with aiohttp.ClientSession() as session:
        async with session.get(url, params=params, headers=headers) as r:
            return web.Response(status=r.status, body=await r.read(), content_type="application/json")


async def model_get(request):
    available = sdengine.models()
    return reply({"models": available, "current": current_model(),
                  "settings": {m: sdengine.settings(m) for m in available}})


async def model_set(request):
    model = (await request.json()).get("model")
    if model not in sdengine.models():
        return fail("Невідома модель")
    write_json(os.path.join(HERE, "sd_model.json"), {"model": model})
    return reply({"ok": True})


def register(method, action, handler):
    async def guarded(request):
        if not local(request):
            return web.Response(status=403)
        return await handler(request)
    getattr(routes, method)("/api/sd/" + action)(guarded)


for _method, _action, _handler in (
        ("get", "ping", ping), ("get", "me", me), ("post", "submit", submit), ("post", "cancel", cancel),
        ("get", "status", status), ("get", "image", image), ("post", "upload", upload), ("get", "loras", loras),
        ("post", "loras-refresh", loras_refresh), ("get", "civ", civ), ("get", "model", model_get), ("post", "model", model_set)):
    register(_method, _action, _handler)


@routes.get("/sd")
async def site_root(request):
    raise web.HTTPFound("/sd/index.html")


@routes.get("/sd/{path:.*}")
async def site_file(request):
    path = os.path.normpath(os.path.join(SITE, request.match_info["path"] or "index.html"))
    if os.path.commonpath([SITE, path]) != SITE or not os.path.isfile(path):
        return web.Response(status=404)
    return web.FileResponse(path, headers={"Cache-Control": "no-store"})


# список LoRA бере з кешу Civitai, а свій воркер сайту нікуди не надсилає
sd_worker.CACHE_FILE = os.path.join(HERE, "lora_cache.json")
# тегер бере вже завантажені моделі з Forge
sd_worker.cfg["tagger_search"] = [os.path.join(folder_paths.base_path, "..", "forge-neo", "models")]
sd_worker.sync_loras = lambda force=False: state.update(loras=None)
