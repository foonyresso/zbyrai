"""«Доробити модель»: перевірка Direct3D-V3 і збереження картинки, з якої зроблено модель (вона потрібна для доробки)."""
import os

from aiohttp import web

import folder_paths
from server import PromptServer

from .forge import from_page

routes = PromptServer.instance.routes
NODE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "ComfyUI-Direct3D-V3")
STAGES = (512, 1024, 1536)
IMAGES = {b"\x89PNG": "png", b"\xff\xd8\xff": "jpg", b"RIFF": "webp"}


def out_dir():
    return os.path.join(folder_paths.get_output_directory(), "3d")


def problems(node=NODE):
    """Чого бракує, щоб Direct3D-V3 запрацював (той самий перелік, що й install.py --refine-check)."""
    if not os.path.isfile(os.path.join(node, "nodes.py")):
        return ["нема вузлів Direct3D-V3"]
    lost = []
    if not os.path.isfile(os.path.join(node, ".runtime", "Scripts", "python.exe")):
        lost.append("нема середовища Python для Direct3D-V3")
    models = os.path.join(node, "models", "Direct3D-V3")
    if not os.path.isfile(os.path.join(models, "model_index.json")):
        lost.append("нема моделей Direct3D-V3")
    else:
        for n in STAGES:
            folder = os.path.join(models, "shape_transformers_%d" % n)
            if not (os.path.isdir(folder) and any(f.endswith(".safetensors") for f in os.listdir(folder))):
                lost.append("нема моделі етапу %d" % n)
        if not os.path.isdir(os.path.join(models, "image_encoder")):
            lost.append("нема image_encoder")
    return lost


def source_of(name):
    """Розширення збереженої картинки моделі або None."""
    base = os.path.join(out_dir(), name[:-4])
    for ext in ("png", "jpg", "webp"):
        if os.path.isfile(f"{base}.src.{ext}"):
            return ext
    return None


def model_name(request):
    name = request.query.get("name", "")
    if os.path.basename(name) != name or not name.lower().endswith(".glb") or not os.path.isfile(os.path.join(out_dir(), name)):
        return None
    return name


@routes.get("/3d/api/refine/info")
async def info(request):
    name = model_name(request)
    if not name:
        return web.Response(status=404, text="Модель не знайдено")
    return web.json_response({"problems": problems(), "path": os.path.join(out_dir(), name), "src": source_of(name)})


@routes.post("/3d/api/source")
async def save_source(request):
    """Картинка, з якої зроблено модель, лягає поруч: <модель>.src.png. Наявне не перезаписується."""
    if not from_page(request):
        return web.Response(status=403)
    name = model_name(request)
    if not name:
        return web.Response(status=404, text="Модель не знайдено")
    data = await request.read()
    if len(data) > 40 * 1024 * 1024:
        return web.Response(status=413)
    ext = next((e for magic, e in IMAGES.items() if data.startswith(magic)), None)
    if not ext or (ext == "webp" and data[8:12] != b"WEBP"):
        return web.Response(status=400, text="not an image")
    if source_of(name):
        return web.json_response({"ok": True, "kept": True})
    with open(f"{os.path.join(out_dir(), name[:-4])}.src.{ext}", "xb") as f:
        f.write(data)
    return web.json_response({"ok": True, "src": ext})
