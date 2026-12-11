"""Запускається всередині Blender: відкриває .glb у чистій сцені, готовим до роботи.
blender --python blender_open.py -- шлях_до_моделі.glb
"""
import sys

import bpy

path = sys.argv[sys.argv.index("--") + 1]

# прибираємо стартовий кубик (лише в пам'яті нового вікна, файли не чіпаються)
for obj in list(bpy.data.objects):
    if obj.type == "MESH":
        bpy.data.objects.remove(obj)

# merge_vertices зшиває розрізані шви, щоб згладжування не рвало сітку
bpy.ops.import_scene.gltf(filepath=path, merge_vertices=True)

meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
for obj in meshes:
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

# текстури всередину .blend, щоб малювання по них зберігалось разом із файлом
bpy.ops.file.pack_all()


def show():
    """Вмикає перегляд з кольорами і наближає камеру до моделі."""
    for window in bpy.context.window_manager.windows:
        for area in window.screen.areas:
            if area.type != "VIEW_3D":
                continue
            area.spaces.active.shading.type = "MATERIAL"
            region = next(r for r in area.regions if r.type == "WINDOW")
            with bpy.context.temp_override(window=window, area=area, region=region):
                bpy.ops.view3d.view_selected()


if not bpy.app.background:
    bpy.app.timers.register(show, first_interval=0.5)

print("HERO3D", [(o.name, len(o.data.vertices), len(o.data.polygons)) for o in meshes], bpy.app.version_string)
