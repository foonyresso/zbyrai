"""Виправлення облич, як ADetailer у Forge: знайти обличчя (face_yolov8n) і перемалювати кожне окремо крупним планом."""
import os

import torch
import torch.nn.functional as F
from torchvision.ops import nms

from .sdnodes import Hero3DRepaint

# face_yolov8n.pt із Models/AfterDetailer, переведений у TorchScript, щоб ComfyUI не потребував ultralytics
DETECTOR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "face_yolov8n.torchscript")


def find_faces(image, confidence):
    """image (H,W,3) 0..1 -> рамки (x0, y0, x1, y1) зліва направо."""
    detector = torch.jit.load(DETECTOR, map_location="cpu")
    height, width = image.shape[:2]
    scale = 640 / max(height, width)
    h, w = round(height * scale), round(width * scale)
    top, left = (640 - h) // 2, (640 - w) // 2
    canvas = torch.full((1, 3, 640, 640), 114 / 255)
    canvas[:, :, top:top + h, left:left + w] = F.interpolate(
        image.movedim(-1, 0)[None].float().cpu(), (h, w), mode="bilinear", antialias=True)
    found = detector(canvas)[0].T
    found = found[found[:, 4] >= confidence]
    center, half = found[:, :2], found[:, 2:4] / 2
    boxes = torch.cat([center - half, center + half], 1)
    boxes = boxes[nms(boxes, found[:, 4], 0.45)]
    boxes = (boxes - torch.tensor([left, top, left, top])) / scale
    boxes = boxes.clamp(min=0).minimum(torch.tensor([width, height, width, height]))
    return sorted(boxes.round().int().tolist())


class Hero3DFaceFix:
    @classmethod
    def INPUT_TYPES(s):
        repaint = Hero3DRepaint.INPUT_TYPES()["required"]
        inputs = {k: v for k, v in repaint.items() if k != "mask"}
        inputs["confidence"] = ("FLOAT", {"default": 0.75, "min": 0.05, "max": 1.0})
        inputs["dilate"] = ("INT", {"default": 4, "min": 0, "max": 64})
        return {"required": inputs}

    RETURN_TYPES = ("IMAGE",)
    FUNCTION = "fix"
    CATEGORY = "hero3d"

    def fix(self, image, confidence, dilate, **repaint):
        image = image[..., :3]
        boxes = find_faces(image[0], confidence)
        for x0, y0, x1, y1 in boxes:
            mask = torch.zeros((1, *image.shape[1:3]))
            mask[:, max(0, y0 - dilate):y1 + dilate, max(0, x0 - dilate):x1 + dilate] = 1
            image = Hero3DRepaint().repaint(image=image, mask=mask, **repaint)[0]
        return {"ui": {"faces": [len(boxes)]}, "result": (image,)}
