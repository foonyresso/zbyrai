"""Прибирає «модель у моделі»: після Remesh (udf) поверхня подвійна, зовнішній шар і такий самий усередині.
Простір заливається ззовні по вокселях; лишаються тільки грані, що дивляться в залите."""
import itertools

import numpy as np
import torch
import torch.nn.functional as F
from scipy.ndimage import label
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

import comfy.model_management
from comfy_api.latest import Types


def outer_faces(vertices, faces, grid, seal):
    """vertices (N,3) і faces (M,3) на пристрої обчислень -> булева маска зовнішніх граней."""
    tri = vertices[faces]
    low = vertices.amin(0) - 8 / grid
    size = ((vertices.amax(0) - low).max() + 8 / grid).item()
    voxel = size / grid
    wall = torch.zeros((grid, grid, grid), dtype=torch.bool, device=vertices.device)
    # поверхня у вокселі: точки на кожному трикутнику не рідше, ніж через пів вокселя
    edge = torch.stack([tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 1], tri[:, 0] - tri[:, 2]], 1).norm(dim=2).amax(1)
    steps = (edge / (voxel * 0.5)).ceil().long().clamp(1, 64)
    for n in steps.unique().tolist():
        i, j = torch.meshgrid(torch.arange(n + 1), torch.arange(n + 1), indexing="ij")
        keep = i + j <= n
        weights = torch.stack([n - i[keep] - j[keep], i[keep], j[keep]], 1).to(vertices) / n
        for chunk in tri[steps == n].split(max(1, 2_000_000 // len(weights))):
            cells = ((torch.einsum("pk,tkc->tpc", weights, chunk) - low) / voxel).long().clamp(0, grid - 1).reshape(-1, 3)
            wall[cells[:, 0], cells[:, 1], cells[:, 2]] = True

    def grow(mask, radius):
        x = mask[None, None].half()
        return F.max_pool3d(x, 2 * radius + 1, 1, radius)[0, 0] > 0

    # стінка трохи товщає, щоб заливка не пролізла всередину крізь дрібні дірки, а потім залите розширюється назад
    empty = (~grow(wall, seal)).cpu().numpy()
    parts, _ = label(empty)
    outside = grow(torch.from_numpy(parts == parts[0, 0, 0]).to(vertices.device), seal + 1)

    normal = F.normalize(torch.linalg.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]), dim=1)
    center = tri.mean(1)
    seen = torch.zeros(len(faces), dtype=torch.bool, device=vertices.device)
    for distance in (1.0, 2.0):
        cells = ((center + normal * distance * voxel - low) / voxel).long().clamp(0, grid - 1)
        seen |= outside[cells[:, 0], cells[:, 1], cells[:, 2]]
    return seen


def visible_faces(vertices, faces, resolution=512):
    """Грані, які видно ззовні хоч з одного з 26 боків: їх не можна вирізати (око за пасмом волосся, глибокі складки)."""
    tri = vertices[faces]
    normal = F.normalize(torch.linalg.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]), dim=1)
    center = tri.mean(1)
    points = torch.cat([center, vertices])
    pixel = (vertices.amax(0) - vertices.amin(0)).amax() / resolution
    seen = torch.zeros(len(faces), dtype=torch.bool, device=vertices.device)
    for direction in itertools.product((-1.0, 0.0, 1.0), repeat=3):
        if not any(direction):
            continue
        d = F.normalize(vertices.new_tensor(direction), dim=0)
        u = F.normalize(torch.linalg.cross(d, vertices.new_tensor((0.3, 0.5, 0.8))), dim=0)
        screen = points @ torch.stack([u, torch.linalg.cross(d, u)], 1)
        cell = ((screen - screen.amin(0)) / pixel).long()
        index = cell[:, 0] * (cell[:, 1].amax() + 1) + cell[:, 1]
        depth = points @ d
        front = depth.new_full((int(index.amax()) + 1,), -torch.inf).scatter_reduce(0, index, depth, "amax")
        # лицьові грані біля самого переду свого пікселя; внутрішній шар за зовнішнім дивиться від глядача
        seen |= (normal @ d > 0.3) & (depth[:len(faces)] >= front[index[:len(faces)]] - 2 * pixel)
    return seen


def patch(vertices, faces, keep):
    """У вузьких складках заливка не дістає, тому вирізані дрібні клапті повертаються; дрібні залишки всередині прибираються."""
    tri = vertices[faces]
    area = torch.linalg.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]).norm(dim=1).cpu().numpy()
    edges = faces[:, [[0, 1], [1, 2], [2, 0]]].reshape(-1, 2).sort(1).values
    key, order = (edges[:, 0] * len(vertices) + edges[:, 1]).sort()
    same = key[1:] == key[:-1]
    pairs = torch.stack([order[:-1][same], order[1:][same]], 1).div(3, rounding_mode="floor").cpu().numpy()
    keep = keep.cpu().numpy()
    for value, share in ((False, 0.002), (True, 0.0002)):
        a, b = pairs[(keep[pairs[:, 0]] == value) & (keep[pairs[:, 1]] == value)].T
        count, part = connected_components(coo_matrix((np.ones(len(a)), (a, b)), (len(keep), len(keep))), directed=False)
        size = np.bincount(part, area * (keep == value), count)
        keep[(keep == value) & (size[part] < share * area.sum())] = not value
    return torch.from_numpy(keep).to(faces.device)


class Hero3DOuterShell:
    @classmethod
    def INPUT_TYPES(s):
        return {"required": {
            "mesh": ("MESH",),
            "grid": ("INT", {"default": 384, "min": 64, "max": 512}),
            "seal": ("INT", {"default": 2, "min": 0, "max": 8, "tooltip": "Дірки до 2×seal вокселів вважаються закритими."}),
        }}

    RETURN_TYPES = ("MESH",)
    FUNCTION = "clean"
    CATEGORY = "hero3d"

    def clean(self, mesh, grid, seal):
        device = comfy.model_management.get_torch_device()
        comfy.model_management.free_memory(grid ** 3 * 8, device)
        vertices, faces = mesh.vertices[0].to(device).float(), mesh.faces[0].to(device).long()
        faces = faces[patch(vertices, faces, outer_faces(vertices, faces, grid, seal) | visible_faces(vertices, faces))]
        used, faces = faces.unique(return_inverse=True)
        colors = mesh.vertex_colors
        if colors is not None:
            colors = colors[0][used.to(colors[0].device)][None]
        print(f"[hero3d] зовнішня оболонка: {len(mesh.faces[0])} -> {len(faces)} граней", flush=True)
        return (Types.MESH(vertices[used].to(mesh.vertices[0].device)[None],
                           faces.to(mesh.faces[0].device, mesh.faces[0].dtype)[None], vertex_colors=colors),)
