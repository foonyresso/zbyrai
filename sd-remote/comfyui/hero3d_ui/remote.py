"""Задачі з сайту (zbyrai.pages.dev) на цьому ж ComfyUI.
Той самий протокол, що в sd_worker.py (next, progress, result, stats, loras-sync), але картинки робить ComfyUI, а Forge не потрібен.
Вмикається, коли в worker.json поруч (або в змінній SD_TOKEN) є токен сайту. "remote": false у worker.json вимикає."""
import asyncio
import json
import os
import re
import threading
import time
import urllib.error

from server import PromptServer

from . import sd_worker, sdserver

cfg = sd_worker.cfg
POLL = 4
LORA_EVERY = 300
log = lambda msg, color=None, icon="· ": sd_worker.log(msg, color, icon)
stats = {"avg": []}


def enabled():
    return bool(cfg.get("token")) and cfg.get("remote", True) is not False


def call(path, payload=None, timeout=30):
    return asyncio.to_thread(sd_worker.call, cfg["site"] + path, payload, cfg["token"], timeout)


async def watch(job_id, job, stop):
    """Поки йде задача: передає сайту прогрес і чекає, чи користувач не скасував її."""
    last, last_site = -1.0, 0.0
    while not stop.is_set():
        try:
            await asyncio.wait_for(stop.wait(), 1.0)
            return
        except asyncio.TimeoutError:
            pass
        p = max(last, float(job.get("progress") or 0))
        changed = p - last >= 0.02
        if changed or time.time() - last_site >= 2:
            try:
                r = await call("/api/sd/progress", {"id": job_id, "p": p} if changed else {"id": job_id}, 15)
                last_site = time.time()
                if changed:
                    last = p
                if r.get("cancel") and job["status"] != "cancelled":
                    job["status"] = "cancelled"
                    log("Користувач скасував задачу #%s" % job_id[:8], "yellow", "■ ")
            except Exception:
                pass
        pid = sdserver.state["prompt_id"]
        if job["status"] == "cancelled" and pid:   # повторюється, доки задача не зупиниться: ранє переривання могло не встигнути
            try:
                await sdserver.own("/queue", {"delete": [pid]})
                await sdserver.own("/interrupt", {"prompt_id": pid})
            except Exception:
                pass


async def image_job(job):
    job_id = re.sub(r"[^0-9a-zA-Z-]", "", str(job["id"]))[:40] or "job"
    params = sdserver.clean(job["params"])
    local = {"status": "running", "params": params, "progress": 0.0, "created": time.time()}
    p, t0 = params, time.time()
    log("Нова задача #%s  ·  %s" % (job_id[:8], {"inpaint": "перемалювання", "facefix": "виправлення обличчя"}.get(p.get("kind"), "генерація")), "cyan", "▶ ")
    sd_worker.detail("Промпт", sd_worker.short(p["prompt"], 200))
    out = None
    async with sdserver.gpu:
        sdserver.state["current"], sdserver.state["prompt_id"] = job_id, None
        stop = asyncio.Event()
        watcher = asyncio.create_task(watch(job["id"], local, stop))
        try:
            if not p["prompt"]:
                raise RuntimeError("порожній промпт")
            src = None
            if p.get("kind") in ("inpaint", "facefix"):
                try:
                    src = await asyncio.to_thread(sd_worker.fetch_bytes, cfg["site"] + "/api/sd/image?id=" + p["srcId"])
                except Exception:
                    raise RuntimeError("не вдалося завантажити вихідну картинку з сайту (її могло бути видалено)")
            made = await sdserver.run_image(job_id, local, src)
            if made is None or local["status"] == "cancelled":
                log("Задачу скасовано користувачем через %d с" % (time.time() - t0), "yellow", "■ ")
                return
            name, info = made
            with open(os.path.join(sdserver.data_dir(), name), "rb") as f:
                img, mime = await asyncio.to_thread(sd_worker.pack, f.read())
            stats["avg"] = (stats["avg"] + [time.time() - t0])[-10:]
            log("Готово за %.1f с" % (time.time() - t0), "green", "✔ ")
            out = {"id": job["id"], "image": img, "mime": mime,
                   "info": {"seed": info["seed"], "infotext": info["infotext"][:6000], "request": info["request"], "saved": info["saved"]}}
        except Exception as e:
            if local["status"] == "cancelled":
                return
            log("Помилка генерації через %d с: %s" % (time.time() - t0, sd_worker.short(e, 200)), "red", "✖ ")
            out = {"id": job["id"], "error": "Помилка генерації на ПК: " + str(e)[:200]}
        finally:
            stop.set()
            await watcher
            sdserver.state["current"] = None
    for attempt in range(3):
        try:
            await call("/api/sd/result", out, 60)
            log("Результат передано на сайт", "green", "↑ ")
            return
        except Exception as e:
            log("Не вдалося віддати результат (спроба %d/3): %s" % (attempt + 1, sd_worker.short(e, 100)), "red", "✖ ")
            await asyncio.sleep(5)


async def handle(job):
    if job["params"].get("kind") in ("tag", "tagctl"):
        async with sdserver.gpu:   # тегер ділить пам'ять із генерацією: по черзі
            await asyncio.to_thread(sd_worker.handle_aux, job)
    else:
        await image_job(job)


def own_stats():
    s = sdserver.pc_stats()
    s.pop("ts", None)
    avg = stats["avg"]
    s.update(v=1, avg=round(sum(avg) / len(avg), 1) if avg else None,
             forge={"ok": True, "name": "ComfyUI", "model": os.path.splitext(os.path.basename(sdserver.current_model()))[0]})
    return s


async def stats_loop():
    while True:
        try:
            await call("/api/sd/stats", await asyncio.to_thread(own_stats), 15)
        except Exception:
            pass
        await asyncio.sleep(10)


async def lora_loop(force):
    """Раз на 5 хв (і коли сайт попросить) надсилає список LoRA, якщо він змінився."""
    last_hash, at = None, 0.0
    while True:
        if force.is_set() or time.time() - at >= LORA_EVERY:
            force.clear()
            at = time.time()
            try:
                data = await asyncio.to_thread(sdserver.scan_loras)
                h = hash(json.dumps(data, sort_keys=True))
                if h != last_hash:
                    res = await call("/api/sd/loras-sync", {"loras": data}, 120)
                    last_hash = h
                    log("LoRA на сайті: %s з %d" % (res.get("count"), len(data)), "cyan", "↻ ")
            except Exception as e:
                log("LoRA: не вдалося оновити список (%s)" % sd_worker.short(e, 100), "yellow", "⚠ ")
        await asyncio.sleep(2)


async def run():
    log("Сайт: задачі з %s виконує цей ComfyUI (Forge не потрібен)" % cfg["site"], "green", "● ")
    threading.Thread(target=sd_worker.heartbeat_loop, daemon=True).start()   # «ПК увімкнений» для сайту, навіть поки йде довга робота
    force = asyncio.Event()
    asyncio.create_task(stats_loop())
    asyncio.create_task(lora_loop(force))
    down = False
    while True:
        if sdserver.gpu.locked():   # зайнято власною сторінкою: сайт почекає
            await asyncio.sleep(POLL)
            continue
        try:
            nx = await call("/api/sd/next", {"wid": sd_worker.WORKER_ID, "forgeBusy": False})
            if down:
                log("Зв'язок із сайтом відновлено", "green", "● ")
                down = False
            if nx.get("refresh"):
                force.set()
        except urllib.error.HTTPError as e:
            if not down:
                log("Сайт відповів помилкою %s (перевір токен у worker.json)" % e.code, "red", "✖ ")
                down = True
            await asyncio.sleep(15)
            continue
        except Exception as e:
            if not down:
                log("Немає зв'язку із сайтом: %s. Повторюю…" % sd_worker.short(e, 100), "red", "✖ ")
                down = True
            await asyncio.sleep(10)
            continue
        if nx.get("job"):
            try:
                await handle(nx["job"])
            except Exception as e:
                log("Збій обробки задачі: %s" % sd_worker.short(e, 200), "red", "✖ ")
        else:
            await asyncio.sleep(POLL)


if enabled():
    async def _start(app):
        app["sd_remote"] = asyncio.create_task(run())
    PromptServer.instance.app.on_startup.append(_start)
