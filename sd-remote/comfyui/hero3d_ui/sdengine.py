"""Задача сайту (генерація чи перемалювання) -> граф ComfyUI. Значення за замовчуванням такі, як у воркера сайту."""
import os
import random
import re

import folder_paths

LORA_TAG = re.compile(r"<lora:([^:>]+):(-?[\d.]+)>")
UPSCALER = "2x-AnimeSharpV4_RCAN"   # як у reComfyUI; якщо файлу нема, беремо RealESRGAN
UPSCALER_FALLBACK = "RealESRGAN_x4plus_anime_6B"
HIRES_DENOISE = 0.35
DEFAULT_MODEL = "BONYE_LUST_sem-real"   # типова модель сайту (частина назви файлу)
SAVE_NODE = "90"
BASE_NODE, HIRES_NODE, FACE_NODE = "10", "23", "50"
# значення ADetailer із воркера сайту
FACE = {"confidence": 0.75, "dilate": 4, "denoise": 0.27, "width": 1024, "height": 1024, "padding": 56, "blur": 8}


def family(name):
    t = name.lower()
    if "anima" in t or "bonye" in t:
        return "anima"
    if "zturbo" in t or "zimage" in t or "z_image" in t:
        return "zit"
    return None


def models():
    return [n for n in folder_paths.get_filename_list("diffusion_models") if family(n)]


def settings(model):
    """Кроки, CFG, семплер і розклад під модель: BONYE, turbo, Z-Image, звичайна Anima."""
    if "bonye" in model.lower():
        return {"steps": 8, "cfg": 1.0, "sampler": "euler", "scheduler": "simple"}
    if family(model) == "zit":
        return {"steps": 9, "cfg": 1.0, "sampler": "euler", "scheduler": "beta"}
    if "turbo" in model.lower():
        return {"steps": 8, "cfg": 1.4, "sampler": "euler_ancestral", "scheduler": "beta"}
    return {"steps": 30, "cfg": 4.0, "sampler": "er_sde", "scheduler": "beta"}


def upscaler_name():
    """Файл апскейлера для Hires: 2x-AnimeSharpV4_RCAN, інакше RealESRGAN."""
    try:
        return pick("upscale_models", UPSCALER)
    except RuntimeError:
        return pick("upscale_models", UPSCALER_FALLBACK)


def pick(kind, *wanted):
    names = folder_paths.get_filename_list(kind)
    for w in wanted:
        for n in names:
            if w.lower() in n.lower():
                return n
    raise RuntimeError(f"Не знайшов файл {wanted[0]} у папці моделей {kind}.")


def loaders(graph, model, prompt):
    """Модель, енкодер, VAE та LoRA з тегів <lora:назва:сила>. Повертає посилання на model, clip, vae і промпт без тегів."""
    zit = family(model) == "zit"
    graph["1"] = {"class_type": "UNETLoader", "inputs": {"unet_name": model, "weight_dtype": "default"}}
    graph["2"] = {"class_type": "CLIPLoader", "inputs": {
        "clip_name": pick("text_encoders", "qwen3_4b" if zit else "qwen_3_06b"),
        "type": "lumina2" if zit else "stable_diffusion"}}
    graph["3"] = {"class_type": "VAELoader", "inputs": {
        "vae_name": pick("vae", "flux1ae", "z-image") if zit else pick("vae", "qwen_image_vae")}}
    unet, clip = add_loras(graph, ["1", 0], ["2", 0], prompt, 100)
    return unet, clip, ["3", 0], untag(prompt)


def add_loras(graph, unet, clip, prompt, first):
    files = {os.path.splitext(os.path.basename(f))[0].lower(): f for f in folder_paths.get_filename_list("loras")}
    for i, (name, weight) in enumerate(LORA_TAG.findall(prompt)):
        found = files.get(os.path.basename(name).lower())
        if not found:
            raise RuntimeError(f"Не знайшов LoRA «{name}».")
        node = str(first + i)
        graph[node] = {"class_type": "LoraLoader", "inputs": {
            "model": unet, "clip": clip, "lora_name": found,
            "strength_model": float(weight), "strength_clip": float(weight)}}
        unet, clip = [node, 0], [node, 1]
    return unet, clip


def untag(text):
    return re.sub(r"(,\s*){2,}", ", ", LORA_TAG.sub("", text)).strip(" ,\n")


def encode(graph, node, clip, text):
    graph[node] = {"class_type": "CLIPTextEncode", "inputs": {"clip": clip, "text": text}}
    return [node, 0]


def sampler_inputs(p, s, model, positive, negative):
    return {"model": model, "positive": positive, "negative": negative, "seed": p["seed"], "steps": p["steps"] or s["steps"],
            "cfg": p.get("cfg") or s["cfg"], "sampler_name": s["sampler"], "scheduler": s["scheduler"]}


def face_fix(graph, p, s, model, clip, positive, negative, vae, image):
    """Прохід по обличчях. Власні теги ADetailer, якщо задані, замінюють промпт (LoRA з них додаються)."""
    if p.get("adPrompt") or p.get("adNeg"):
        model, clip = add_loras(graph, model, clip, p.get("adPrompt", ""), 200)
        if p.get("adPrompt"):
            positive = encode(graph, "51", clip, untag(p["adPrompt"]))
        if p.get("adNeg"):
            negative = encode(graph, "52", clip, untag(p["adNeg"]))
    graph[FACE_NODE] = {"class_type": "Hero3DFaceFix", "inputs": dict(
        sampler_inputs(p, s, model, positive, negative), **FACE, image=image, vae=vae)}
    return [FACE_NODE, 0]


def build(p, model, job_id, source=None, mask=None):
    """p: перевірені параметри сайту; source і mask: назви файлів у input/ (лише для перемалювання)."""
    if p["seed"] < 0:
        p["seed"] = random.randrange(2 ** 32)
    s = settings(model)
    graph = {}
    unet, clip, vae, text = loaders(graph, model, p["prompt"])
    positive = encode(graph, "4", clip, text)
    negative = encode(graph, "5", clip, LORA_TAG.sub("", p.get("negative", "")))
    common = sampler_inputs(p, s, unet, positive, negative)
    if p.get("kind") == "facefix":
        graph["30"] = {"class_type": "LoadImage", "inputs": {"image": source}}
        image = face_fix(graph, p, s, unet, clip, positive, negative, vae, ["30", 0])
    elif p.get("kind") == "inpaint":
        graph["30"] = {"class_type": "LoadImage", "inputs": {"image": source}}
        graph["31"] = {"class_type": "LoadImageMask", "inputs": {"image": mask, "channel": "red"}}
        graph[BASE_NODE] = {"class_type": "Hero3DRepaint", "inputs": dict(
            common, image=["30", 0], mask=["31", 0], vae=vae, denoise=p["denoise"], width=p["width"], height=p["height"],
            padding=p["padding"], blur=p["blur"])}
        image = [BASE_NODE, 0]
    else:
        latent = "EmptySD3LatentImage" if family(model) == "zit" else "EmptyLatentImage"
        graph["6"] = {"class_type": latent, "inputs": {"width": p["width"], "height": p["height"], "batch_size": 1}}
        graph[BASE_NODE] = {"class_type": "KSampler", "inputs": dict(common, latent_image=["6", 0], denoise=1.0)}
        graph["11"] = {"class_type": "VAEDecode", "inputs": {"samples": [BASE_NODE, 0], "vae": vae}}
        image = ["11", 0]
        if p["upscale"] > 1:   # як Hires. fix: апскейл RealESRGAN і другий прохід
            width, height = (round(p[k] * p["upscale"] / 8) * 8 for k in ("width", "height"))
            hires_upscaler = upscaler_name()
            graph["20"] = {"class_type": "UpscaleModelLoader", "inputs": {"model_name": hires_upscaler}}
            graph["21"] = {"class_type": "ImageUpscaleWithModel", "inputs": {"upscale_model": ["20", 0], "image": image}}
            graph["22"] = {"class_type": "ImageScale", "inputs": {
                "image": ["21", 0], "upscale_method": "lanczos", "width": width, "height": height, "crop": "disabled"}}
            graph["24"] = {"class_type": "VAEEncode", "inputs": {"pixels": ["22", 0], "vae": vae}}
            graph[HIRES_NODE] = {"class_type": "KSampler", "inputs": dict(common, latent_image=["24", 0], denoise=HIRES_DENOISE)}
            graph["25"] = {"class_type": "VAEDecode", "inputs": {"samples": [HIRES_NODE, 0], "vae": vae}}
            image = ["25", 0]
        if p["adFace"]:
            image = face_fix(graph, p, s, unet, clip, positive, negative, vae, image)
    graph[SAVE_NODE] = {"class_type": "SaveImage", "inputs": {"images": image, "filename_prefix": "gen/" + job_id}}
    used = graph[FACE_NODE if p.get("kind") == "facefix" else BASE_NODE]["inputs"]
    info = (f"{p['prompt']}\nNegative prompt: {p.get('negative', '')}\nSteps: {used['steps']}, Sampler: {used['sampler_name']}, "
            f"Schedule type: {used['scheduler']}, CFG scale: {used['cfg']}, Seed: {p['seed']}, "
            f"Model: {os.path.splitext(os.path.basename(model))[0]}")
    if "width" in p:
        info += f", Size: {p['width']}x{p['height']}"
    if p.get("upscale", 1) > 1:
        info += (f", Hires upscale: {p['upscale']}, Hires steps: {used['steps']}, Hires upscaler: {os.path.splitext(hires_upscaler)[0]}, "
                 f"Denoising strength: {HIRES_DENOISE}")
    if FACE_NODE in graph:
        info += f", ADetailer model: face_yolov8n, ADetailer confidence: {FACE['confidence']}, ADetailer denoising strength: {FACE['denoise']}"
    return graph, info
