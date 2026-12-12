"""Вузол «Hero3D Load Mesh»: читає .glb з папки output у MESH, щоб результат Direct3D-V3 (мільйони трикутників)
зменшили вбудованим DecimateMesh. Файл має лежати в папці output ComfyUI."""
import os

import torch

import folder_paths
from comfy_api.latest import Types

from .glbmesh import read_glb


def inside(path, base):
    path, base = os.path.realpath(path), os.path.realpath(base)
    return os.path.commonpath([path, base]) == base


class Hero3DLoadMesh:
    @classmethod
    def INPUT_TYPES(s):
        return {"required": {"path": ("STRING", {"default": "", "tooltip": "Шлях до .glb усередині папки output ComfyUI."})}}

    RETURN_TYPES = ("MESH",)
    FUNCTION = "load"
    CATEGORY = "hero3d"

    def load(self, path):
        full = os.path.realpath(str(path).strip().strip('"'))
        if not full.lower().endswith(".glb") or not inside(full, folder_paths.get_output_directory()):
            raise ValueError("Hero3DLoadMesh: дозволені лише .glb з папки output ComfyUI: " + full)
        if not os.path.isfile(full):
            raise FileNotFoundError("Hero3DLoadMesh: нема файла " + full)
        try:
            from comfy_extras.nodes_mesh_io import Get3DComponents
            return (Get3DComponents.execute(Types.File3D(full)).args[0],)
        except Exception as e:
            print(f"[hero3d] Get3DComponents не прочитав {os.path.basename(full)} ({e}); читаю власним читачем", flush=True)
        with open(full, "rb") as f:
            vertices, faces = read_glb(f.read())
        print(f"[hero3d] {os.path.basename(full)}: {len(vertices)} вершин, {len(faces)} трикутників", flush=True)
        return (Types.MESH(vertices=torch.from_numpy(vertices)[None], faces=torch.from_numpy(faces)[None]),)
