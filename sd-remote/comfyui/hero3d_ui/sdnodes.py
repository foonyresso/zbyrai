"""Перемалювання ділянки за маскою, як «Only masked» у Forge: вирізати, збільшити, перемалювати, вклеїти назад."""
import torch
import torchvision.transforms.functional as TF

import comfy.samplers
import comfy.utils
import nodes


def region(mask, padding, aspect, width, height):
    """Рамка зафарбованого з відступом, доведена до пропорцій розміру обробки."""
    ys, xs = torch.nonzero(mask > 0.5, as_tuple=True)
    img_h, img_w = mask.shape
    x0, x1 = max(0, int(xs.min()) - padding), min(img_w, int(xs.max()) + 1 + padding)
    y0, y1 = max(0, int(ys.min()) - padding), min(img_h, int(ys.max()) + 1 + padding)
    w, h = x1 - x0, y1 - y0
    if w / h < aspect:
        w = min(img_w, round(h * aspect))
    else:
        h = min(img_h, round(w / aspect))
    x = min(max(0, (x0 + x1 - w) // 2), img_w - w)
    y = min(max(0, (y0 + y1 - h) // 2), img_h - h)
    return x, y, w, h


def resize(image, width, height, method="lanczos"):
    return comfy.utils.common_upscale(image.movedim(-1, 1), width, height, method, "disabled").movedim(1, -1)


class Hero3DRepaint:
    @classmethod
    def INPUT_TYPES(s):
        return {"required": {
            "image": ("IMAGE",), "mask": ("MASK",), "model": ("MODEL",), "positive": ("CONDITIONING",),
            "negative": ("CONDITIONING",), "vae": ("VAE",),
            "seed": ("INT", {"default": 0, "min": 0, "max": 0xffffffffffffffff}),
            "steps": ("INT", {"default": 8, "min": 1, "max": 100}),
            "cfg": ("FLOAT", {"default": 1.4, "min": 0.0, "max": 30.0}),
            "sampler_name": (comfy.samplers.KSampler.SAMPLERS,), "scheduler": (comfy.samplers.KSampler.SCHEDULERS,),
            "denoise": ("FLOAT", {"default": 0.5, "min": 0.0, "max": 1.0}),
            "width": ("INT", {"default": 1024, "min": 64, "max": 4096}),
            "height": ("INT", {"default": 1024, "min": 64, "max": 4096}),
            "padding": ("INT", {"default": 64, "min": 0, "max": 1024}),
            "blur": ("INT", {"default": 8, "min": 0, "max": 128}),
        }}

    RETURN_TYPES = ("IMAGE",)
    FUNCTION = "repaint"
    CATEGORY = "hero3d"

    def repaint(self, image, mask, model, positive, negative, vae, seed, steps, cfg, sampler_name, scheduler,
                denoise, width, height, padding, blur):
        image = image[..., :3]
        img_h, img_w = image.shape[1:3]
        mask = resize(mask[:1, :, :, None], img_w, img_h, "bilinear")[0, :, :, 0]
        if not (mask > 0.5).any():
            return (image,)
        x, y, w, h = region(mask, padding, width / height, width, height)
        patch = resize(image[:, y:y + h, x:x + w], width, height)
        patch_mask = resize(mask[None, y:y + h, x:x + w, None], width, height, "bilinear")[:, :, :, 0]
        latent = {"samples": vae.encode(patch), "noise_mask": (patch_mask > 0.5).float()}
        sampled = nodes.common_ksampler(model, seed, steps, cfg, sampler_name, scheduler, positive, negative, latent,
                                        denoise=denoise)[0]
        painted = vae.decode(sampled["samples"])
        painted = painted.reshape(-1, *painted.shape[-3:])
        painted = resize(painted, w, h).to(image.device).clamp(0, 1)
        alpha = (mask[y:y + h, x:x + w] > 0.5).float()[None]
        if blur:
            alpha = TF.gaussian_blur(alpha, blur * 4 + 1, blur)
        alpha = alpha[0, :, :, None]
        out = image.clone()
        out[:, y:y + h, x:x + w] = painted * alpha + out[:, y:y + h, x:x + w] * (1 - alpha)
        return (out,)
