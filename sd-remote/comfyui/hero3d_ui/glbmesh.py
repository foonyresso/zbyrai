"""Мінімальне читання геометрії з .glb (лише numpy): позиції й трикутники. Запасний шлях, якщо Get3DComponents не впорався."""
import json
import struct

import numpy as np

COMPONENT = {5121: "<u1", 5123: "<u2", 5125: "<u4", 5126: "<f4"}
WIDTH = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}


def _accessor(doc, blob, index):
    acc = doc["accessors"][index]
    view = doc["bufferViews"][acc["bufferView"]]
    dtype, width, count = np.dtype(COMPONENT[acc["componentType"]]), WIDTH[acc["type"]], acc["count"]
    start = view.get("byteOffset", 0) + acc.get("byteOffset", 0)
    stride = view.get("byteStride") or dtype.itemsize * width
    need = stride * (count - 1) + dtype.itemsize * width
    if count <= 0 or start < 0 or start + need > len(blob):
        raise ValueError("glb: акцесор виходить за межі буфера")
    raw = np.frombuffer(blob, dtype=np.uint8, count=need, offset=start)
    rows = np.lib.stride_tricks.as_strided(raw, shape=(count, dtype.itemsize * width), strides=(stride, 1))
    return np.ascontiguousarray(rows).view(dtype).reshape(count, width)


def read_glb(data):
    """-> (vertices float32 (N,3), faces int32 (M,3)). Усі примітиви-трикутники сцени зливаються, трансформації вузлів не застосовуються."""
    if data[:4] != b"glTF":
        raise ValueError("це не glb")
    pos, doc, blob = 12, None, b""
    while pos + 8 <= len(data):
        size, kind = struct.unpack_from("<I4s", data, pos)
        chunk = data[pos + 8:pos + 8 + size]
        if kind == b"JSON":
            doc = json.loads(chunk)
        elif kind == b"BIN\0":
            blob = chunk
        pos += 8 + size + (-size % 4)
    if doc is None:
        raise ValueError("glb без JSON")
    verts, faces, offset = [], [], 0
    for mesh in doc.get("meshes", []):
        for prim in mesh["primitives"]:
            if prim.get("mode", 4) != 4:
                continue
            v = _accessor(doc, blob, prim["attributes"]["POSITION"]).astype(np.float32)
            if "indices" in prim:
                f = _accessor(doc, blob, prim["indices"]).astype(np.int64).reshape(-1)
            else:
                f = np.arange(len(v), dtype=np.int64)
            if len(f) % 3 or (len(f) and (f.max() >= len(v))):
                raise ValueError("glb: некоректні індекси трикутників")
            verts.append(v)
            faces.append((f.reshape(-1, 3) + offset).astype(np.int32))
            offset += len(v)
    if not verts:
        raise ValueError("у glb нема трикутників")
    return np.concatenate(verts), np.concatenate(faces)
