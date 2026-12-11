#!/usr/bin/env python3
"""Робить face_yolov8n.torchscript для виправлення облич (аналог ADetailer) у ComfyUI.
Потрібен пакет ultralytics (є у venv Forge). Приклад:
  Packages\\forge-neo\\venv\\Scripts\\python.exe make_face_model.py Models\\AfterDetailer\\face_yolov8n.pt
Результат кладеться поруч із цим скриптом або у вказану другим параметром папку (наприклад, custom_nodes\\hero3d_ui)."""
import os
import shutil
import sys
import tempfile


def main(pt, out_dir):
    from ultralytics import YOLO
    with tempfile.TemporaryDirectory() as tmp:
        work = os.path.join(tmp, "face_yolov8n.pt")
        shutil.copy(pt, work)   # експорт пише поруч із моделлю: не чіпаємо оригінал
        made = YOLO(work).export(format="torchscript", imgsz=640, batch=1)
        target = os.path.join(out_dir, "face_yolov8n.torchscript")
        shutil.copy(made, target)
    print("Готово:", target)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else os.path.dirname(os.path.abspath(__file__)))
