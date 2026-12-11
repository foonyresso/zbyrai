"""Ручна наскрізна перевірка: імітація сайту + справжній ComfyUI із вузлом hero3d_ui (потрібні відеокарта й модель Anima).
Сценарій: генерація, виправлення обличчя за srcId, перемалювання, скасування, продовження після скасування, heartbeat, stats, LoRA.
1) Запусти тестовий ComfyUI на вільному порту з токеном і адресою імітації:
   set SD_SITE=http://127.0.0.1:9911 & set SD_TOKEN=test & venv\\Scripts\\python.exe main.py --port 8189
2) Запусти цей файл тим самим python: venv\\Scripts\\python.exe custom_nodes\\hero3d_ui\\..\\..\\..\\..\\zbyrai\\sd-remote\\comfyui\\test\\e2e_site.py
   Має надрукувати «ALL OK». Картинки лишаються в Images\\Text2Img\\gen: видали їх після перевірки."""
import asyncio, base64, io, json, sys, time, uuid
from aiohttp import web
from PIL import Image, ImageDraw

jobs, results, progress, cancel, log = [], {}, {}, set(), []
images = {}
state = {"loras": None, "stats": None, "hold": 0}

async def nxt(r):
    b = await r.json()
    if b.get("hold"):
        state["hold"] += 1
        return web.json_response({"ok": True})
    return web.json_response({"job": jobs.pop(0)} if jobs else {})
async def prog(r):
    b = await r.json(); progress[b["id"]] = b.get("p", progress.get(b["id"], 0))
    return web.json_response({"cancel": b["id"] in cancel})
async def result(r):
    b = await r.json(); results[b["id"]] = b
    if b.get("image"): images[b["id"]] = base64.b64decode(b["image"])
    return web.json_response({"ok": True})
async def stats(r): state["stats"] = await r.json(); return web.json_response({"ok": True})
async def loras(r): d = await r.json(); state["loras"] = d["loras"]; return web.json_response({"count": len(d["loras"])})
async def image(r):
    i = r.query["id"]
    return web.Response(body=images[i], content_type="image/webp")

async def wait_for(i, t=300):
    end = time.time() + t
    while i not in results and time.time() < end: await asyncio.sleep(1)
    return results.get(i)

async def scenario():
    await asyncio.sleep(8)
    ok = True
    def check(name, cond, extra=""):
        nonlocal ok; ok &= bool(cond); print(("OK   " if cond else "FAIL ") + name, extra, flush=True)
    a = str(uuid.uuid4())
    jobs.append({"id": a, "params": {"prompt": "1girl, red hair, portrait", "negative": "bad", "width": 512, "height": 768, "steps": 8, "seed": 5, "upscale": 1, "adFace": False}})
    r = await wait_for(a); check("generate", r and r.get("image"), (r or {}).get("error", ""))
    if r and r.get("image"):
        check("info seed", r["info"]["seed"] == 5, str(r["info"].get("infotext", ""))[-80:])
        sz = Image.open(io.BytesIO(images[a])).size; check("size 512x768", sz == (512, 768), str(sz))
        b = str(uuid.uuid4())
        jobs.append({"id": b, "params": {"kind": "facefix", "srcId": a, "prompt": "1girl, red hair", "negative": "", "steps": 8, "seed": 1, "adPrompt": "", "adNeg": ""}})
        r2 = await wait_for(b); check("facefix (картинка з сайту)", r2 and (r2.get("image") or "обличчя" in r2.get("error", "")), (r2 or {}).get("error", ""))
        m = Image.new("RGB", (512, 768), "black"); ImageDraw.Draw(m).rectangle((150, 200, 350, 400), fill="white")
        buf = io.BytesIO(); m.save(buf, "PNG")
        c = str(uuid.uuid4())
        jobs.append({"id": c, "params": {"kind": "inpaint", "srcId": a, "mask": "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode(), "prompt": "red scarf", "negative": "", "width": 512, "height": 512, "denoise": 0.6, "blur": 8, "padding": 32, "steps": 8, "seed": 3}})
        r3 = await wait_for(c); check("inpaint", r3 and r3.get("image"), (r3 or {}).get("error", ""))
    d = str(uuid.uuid4())
    jobs.append({"id": d, "params": {"prompt": "landscape", "negative": "", "width": 768, "height": 768, "steps": 40, "seed": 9, "upscale": 1, "adFace": False}})
    for _ in range(60):
        if progress.get(d, 0) > 0.05 or d in progress: break
        await asyncio.sleep(1)
    cancel.add(d); t = time.time()
    await asyncio.sleep(10)
    check("cancel: результат не надіслано", d not in results, "progress=%s" % progress.get(d))
    e = str(uuid.uuid4())
    jobs.append({"id": e, "params": {"prompt": "after cancel", "negative": "", "width": 512, "height": 512, "steps": 8, "seed": 2, "upscale": 1, "adFace": False}})
    r4 = await wait_for(e); check("після скасування працює далі", r4 and r4.get("image"), (r4 or {}).get("error", ""))
    check("heartbeat", state["hold"] > 0); check("stats", state["stats"] and state["stats"].get("forge", {}).get("name") == "ComfyUI", str(state["stats"] and state["stats"].get("forge")))
    check("loras-sync", state["loras"] is not None, str(len(state["loras"] or [])))
    print("ALL OK" if ok else "SOME FAILED", flush=True)

async def main():
    app = web.Application(client_max_size=64 << 20)
    app.add_routes([web.post("/api/sd/next", nxt), web.post("/api/sd/progress", prog), web.post("/api/sd/result", result),
                    web.post("/api/sd/stats", stats), web.post("/api/sd/loras-sync", loras), web.get("/api/sd/image", image)])
    runner = web.AppRunner(app); await runner.setup(); await web.TCPSite(runner, "127.0.0.1", 9911).start()
    await scenario()
asyncio.run(main())
