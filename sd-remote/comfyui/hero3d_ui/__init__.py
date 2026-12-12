"""Окрема сторінка «Картинка в 3D» поверх ComfyUI: http://127.0.0.1:<порт>/3d"""
import os
import re
import shutil
import string
import subprocess

from aiohttp import web

import folder_paths
from comfy.cli_args import args
from server import PromptServer

from . import sdserver  # noqa: F401  (реєструє сторінку генерації та її API)
from . import remote  # noqa: F401  (задачі з сайту, якщо є токен)
from . import refine  # noqa: F401  (перевірка й картинка для «Доробити модель»)
from .forge import from_page
from .meshload import Hero3DLoadMesh
from .outer_shell import Hero3DOuterShell
from .sdface import Hero3DFaceFix
from .sdnodes import Hero3DRepaint

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(HERE, "web")
STATIC = ("app.js", "face.js", "refine.js", "viewer.js", "style.css", "theme.css", "workflow_api.json")

routes = PromptServer.instance.routes


def out_dir():
    return os.path.join(folder_paths.get_output_directory(), "3d")


@routes.get("/3d")
async def page(request):
    return web.FileResponse(os.path.join(WEB, "index.html"), headers={"Cache-Control": "no-store"})


def static_route(name):
    async def handler(request):
        return web.FileResponse(os.path.join(WEB, name), headers={"Cache-Control": "no-store"})
    routes.get(f"/3d/static/{name}")(handler)


for _name in STATIC:
    static_route(_name)


@routes.get("/3d/api/models")
async def models(request):
    items = []
    if os.path.isdir(out_dir()):
        for entry in os.scandir(out_dir()):
            if entry.is_file() and entry.name.lower().endswith(".glb"):
                st = entry.stat()
                items.append({"name": entry.name, "size": st.st_size, "time": st.st_mtime,
                              "thumb": os.path.isfile(entry.path[:-4] + ".png"), "src": refine.source_of(entry.name)})
    items.sort(key=lambda m: m["time"], reverse=True)
    return web.json_response(items)


@routes.post("/3d/api/save")
async def save_model(request):
    """Зберігає відредаговану на сторінці модель новим файлом, нічого не перезаписуючи."""
    if not from_page(request):
        return web.Response(status=403)
    data = await request.read()
    if data[:4] != b"glTF":
        return web.Response(status=400, text="not a glb")
    base = re.sub(r"[^\w-]+", "_", request.query.get("name", "model"))[:60] or "model"
    os.makedirs(out_dir(), exist_ok=True)
    for i in range(1, 100000):
        name = f"{base}_face_{i:05}.glb"
        try:
            with open(os.path.join(out_dir(), name), "xb") as f:
                f.write(data)
            return web.json_response({"name": name, "size": len(data)})
        except FileExistsError:
            continue
    return web.Response(status=500)


@routes.post("/3d/api/thumb")
async def save_thumb(request):
    """Картинка-прев'ю з тією ж назвою поруч із моделлю; наявні файли не перезаписуються."""
    if not from_page(request):
        return web.Response(status=403)
    name = request.query.get("name", "")
    model = os.path.join(out_dir(), name)
    if os.path.basename(name) != name or not name.lower().endswith(".glb") or not os.path.isfile(model):
        return web.Response(status=404)
    data = await request.read()
    if data[1:4] != b"PNG":
        return web.Response(status=400, text="not a png")
    if not os.path.exists(model[:-4] + ".png"):
        with open(model[:-4] + ".png", "xb") as f:
            f.write(data)
    return web.json_response({"ok": True})


def find_blender():
    """Шлях до blender.exe: з blender_path.txt поруч, із PATH, Program Files або бібліотек Steam."""
    custom = os.path.join(HERE, "blender_path.txt")
    if os.path.isfile(custom):
        with open(custom, encoding="utf-8-sig") as f:
            path = f.read().strip().strip('"')
        if os.path.isfile(path):
            return path
    found = shutil.which("blender")
    if found:
        return found
    foundation = os.path.join(os.environ.get("ProgramFiles", r"C:\Program Files"), "Blender Foundation")
    if os.path.isdir(foundation):
        for version in sorted(os.listdir(foundation), reverse=True):
            path = os.path.join(foundation, version, "blender.exe")
            if os.path.isfile(path):
                return path
    for drive in string.ascii_uppercase:
        for library in (r"SteamLibrary", r"Steam", r"games\steam", r"Program Files (x86)\Steam"):
            path = os.path.join(f"{drive}:\\", library, "steamapps", "common", "Blender", "blender.exe")
            if os.path.isfile(path):
                return path
    return None


@routes.post("/3d/api/blender")
async def open_in_blender(request):
    if not from_page(request):
        return web.Response(status=403)
    name = request.query.get("name", "")
    model = os.path.join(out_dir(), name)
    if os.path.basename(name) != name or not name.lower().endswith(".glb") or not os.path.isfile(model):
        return web.Response(status=404, text="Модель не знайдено")
    blender = find_blender()
    if not blender:
        return web.Response(status=404, text="Не знайшов Blender. Впиши шлях до blender.exe у файл blender_path.txt у папці custom_nodes/hero3d_ui.")
    # Blender має свій Python: змінні середовища ComfyUI йому заважають
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith("PYTHON") and k.upper() != "VIRTUAL_ENV"}
    subprocess.Popen([blender, "--python", os.path.join(HERE, "blender_open.py"), "--", model], env=env, close_fds=True)
    return web.json_response({"ok": True})


def clear_stages():
    """Прибирає проміжні кадри минулих запусків (лише наші stage_*.glb)."""
    folder = os.path.join(out_dir(), "_stages")
    if os.path.isdir(folder):
        for entry in os.scandir(folder):
            if entry.is_file() and entry.name.startswith("stage_") and entry.name.endswith(".glb"):
                os.remove(entry.path)


clear_stages()


@routes.post("/3d/api/open-folder")
async def open_folder(request):
    # лише сама сторінка на цьому ПК; шлях фіксований
    if not from_page(request):
        return web.Response(status=403)
    os.makedirs(out_dir(), exist_ok=True)
    os.startfile(out_dir())
    return web.json_response({"ok": True})


print(f"\n  >>> Картинки: http://127.0.0.1:{args.port}/sd\n  >>> Картинка в 3D: http://127.0.0.1:{args.port}/3d\n", flush=True)

NODE_CLASS_MAPPINGS = {"Hero3DRepaint": Hero3DRepaint, "Hero3DOuterShell": Hero3DOuterShell, "Hero3DFaceFix": Hero3DFaceFix,
                      "Hero3DLoadMesh": Hero3DLoadMesh}
__all__ = ["NODE_CLASS_MAPPINGS"]
