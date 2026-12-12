"""Тести збирання сторінки /sd для ComfyUI: python3 -m unittest sd-remote/test/test_comfy_sync.py
Перевіряють, що патчі застосовуються до актуального index.html сайту (інакше після зміни сайту вони мовчки зламали б сторінку),
що local.js знаходить потрібні елементи, а install не чіпає чужі файли й бере з Forge лише сайт і токен."""
import hashlib, importlib.util, json, os, re, shutil, struct, sys, tempfile, unittest, zipfile

SD = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
COMFY = os.path.join(SD, "comfyui")
NODE = os.path.join(COMFY, "hero3d_ui")
sys.path.insert(0, NODE)
import sync_site  # noqa: E402
import glbmesh  # noqa: E402
spec = importlib.util.spec_from_file_location("comfy_install", os.path.join(COMFY, "install.py"))
install = importlib.util.module_from_spec(spec); spec.loader.exec_module(install)


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


class Sync(unittest.TestCase):
    def test_patches_fit_current_site(self):
        for name in sync_site.PATCHES:
            _, missing = sync_site.patch(name, read(os.path.join(SD, name)))
            self.assertEqual(missing, [], "сайт змінився, онови PATCHES для " + name)

    def test_sync_builds_page(self):
        tmp = tempfile.mkdtemp()
        try:
            shutil.copytree(os.path.join(NODE, "local"), os.path.join(tmp, "local"))
            count = sync_site.sync(SD, tmp)
            html = read(os.path.join(tmp, "sd", "index.html"))
            self.assertGreater(count, 25)
            self.assertIn('./local.js', html); self.assertIn('max="60"', html)
            for ref in re.findall(r'(?:src|href)="\./([^"]+)"', html):
                self.assertTrue(os.path.isfile(os.path.join(tmp, "sd", ref)), ref)
            for name in sync_site.EXTRA:
                self.assertTrue(os.path.isfile(os.path.join(tmp, "sd", name)), name)
            self.assertTrue(os.path.isfile(os.path.join(tmp, "sd_worker.py")))
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_local_js_finds_its_elements(self):
        html = read(os.path.join(SD, "index.html"))
        for el_id in re.findall(r"\$\('([A-Za-z0-9_]+)'\)", read(os.path.join(NODE, "local", "local.js"))):
            if el_id not in ("menuCur",):
                self.assertIn('id="%s"' % el_id, html, el_id)


class Install(unittest.TestCase):
    def test_copy_keeps_user_files_and_migrates_only_token(self):
        tmp = tempfile.mkdtemp()
        try:
            comfy = os.path.join(tmp, "ComfyUI"); node = os.path.join(comfy, "custom_nodes", "hero3d_ui")
            os.makedirs(node); os.makedirs(os.path.join(tmp, "forge-neo"))
            with open(os.path.join(node, "sd_model.json"), "w") as f: f.write('{"model": "mine"}')
            with open(os.path.join(tmp, "forge-neo", "worker.json"), "w") as f:
                json.dump({"site": "https://s", "token": "t", "forge": "http://127.0.0.1:7860", "steps": 99}, f)
            install.copy_node(node)
            self.assertEqual(read(os.path.join(node, "sd_model.json")), '{"model": "mine"}')
            self.assertTrue(os.path.isfile(os.path.join(node, "remote.py")))
            self.assertTrue(install.migrate_token(comfy, node))
            self.assertEqual(json.loads(read(os.path.join(node, "worker.json"))), {"site": "https://s", "token": "t"})
            self.assertFalse(install.migrate_token(comfy, node))   # вже є: не перезаписує
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_models_found_in_any_subfolder_and_missing_reported(self):
        tmp = tempfile.mkdtemp()
        try:
            comfy = os.path.join(tmp, "Packages", "ComfyUI"); os.makedirs(os.path.join(comfy, "custom_nodes"))
            models = os.path.join(tmp, "Models")
            for rel in ("DiffusionModels/x/TRELLIS_2_int8_convrot.safetensors", "VAE/trellis_2_shape_vae_bf16.safetensors"):
                os.makedirs(os.path.dirname(os.path.join(models, rel)), exist_ok=True)
                open(os.path.join(models, rel), "w").close()
            lost = [m[0] for m in install.missing_models(comfy)]
            self.assertNotIn("trellis_2_int8_convrot.safetensors", lost)   # регістр і підпапка не важливі
            self.assertNotIn("trellis_2_shape_vae_bf16.safetensors", lost)
            self.assertIn("trellis_2_texture_vae_bf16.safetensors", lost)
            self.assertIn("birefnet.safetensors", lost)
            self.assertTrue(install.target_path(comfy, install.MODELS[0]).startswith(models))
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_download_resumes_partial_file(self):
        import http.server, threading
        data = bytes(range(256)) * 4000

        class H(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                start = int((self.headers.get("Range") or "bytes=0-").split("=")[1].split("-")[0])
                self.send_response(206 if start else 200)
                self.send_header("Content-Length", str(len(data) - start)); self.end_headers()
                self.wfile.write(data[start:])
            def log_message(self, *a): pass

        server = http.server.HTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        tmp = tempfile.mkdtemp()
        try:
            dest = os.path.join(tmp, "a", "m.safetensors")
            os.makedirs(os.path.dirname(dest))
            with open(dest + ".part", "wb") as f: f.write(data[:5000])
            install.download("http://127.0.0.1:%d/m" % server.server_port, dest)
            with open(dest, "rb") as f: self.assertEqual(f.read(), data)
            self.assertFalse(os.path.exists(dest + ".part"))
        finally:
            server.shutdown(); shutil.rmtree(tmp, ignore_errors=True)


def make_glb(parts):
    """glb із кількох примітивів: [(вершини, індекси, тип індексів)]."""
    import numpy as np
    blob, views, accessors, prims = b"", [], [], []
    def add(arr, comp, kind):
        nonlocal blob
        blob += b"\0" * (-len(blob) % 4)
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": arr.nbytes})
        accessors.append({"bufferView": len(views) - 1, "componentType": comp, "count": len(arr) if kind == "VEC3" else arr.size, "type": kind})
        blob += arr.tobytes()
        return len(accessors) - 1
    for verts, idx, dtype in parts:
        v = np.asarray(verts, dtype="<f4"); i = np.asarray(idx, dtype=dtype).reshape(-1)
        prims.append({"attributes": {"POSITION": add(v, 5126, "VEC3")}, "indices": add(i, {"<u2": 5123, "<u4": 5125}[dtype], "SCALAR")})
    doc = json.dumps({"asset": {"version": "2.0"}, "meshes": [{"primitives": prims}], "accessors": accessors,
                      "bufferViews": views, "buffers": [{"byteLength": len(blob)}]}).encode()
    doc += b" " * (-len(doc) % 4); blob += b"\0" * (-len(blob) % 4)
    body = struct.pack("<I4s", len(doc), b"JSON") + doc + struct.pack("<I4s", len(blob), b"BIN\0") + blob
    return b"glTF" + struct.pack("<II", 2, 12 + len(body)) + body


class Glb(unittest.TestCase):
    def test_reads_primitives_and_offsets_indices(self):
        data = make_glb([([[0, 0, 0], [1, 0, 0], [0, 1, 0]], [0, 1, 2], "<u2"),
                         ([[0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]], [0, 1, 2, 2, 1, 3], "<u4")])
        v, f = glbmesh.read_glb(data)
        self.assertEqual(v.shape, (7, 3)); self.assertEqual(f.shape, (3, 3))
        self.assertEqual(f.tolist(), [[0, 1, 2], [3, 4, 5], [5, 4, 6]])   # другий примітив зсунуто на 3 вершини
        self.assertEqual(v.dtype.name, "float32"); self.assertEqual(f.dtype.name, "int32")

    def test_rejects_bad_files(self):
        with self.assertRaises(ValueError): glbmesh.read_glb(b"not a glb at all")
        with self.assertRaises(ValueError): glbmesh.read_glb(make_glb([([[0, 0, 0], [1, 0, 0], [0, 1, 0]], [0, 1, 7], "<u4")]))


class Refine(unittest.TestCase):
    def test_pinned_download(self):
        self.assertRegex(install.REFINE_COMMIT, r"^[0-9a-f]{40}$")
        self.assertRegex(install.REFINE_SHA256, r"^[0-9a-f]{64}$")
        self.assertIn(install.REFINE_COMMIT, install.REFINE_URL)
        self.assertTrue(install.REFINE_URL.startswith("https://raw.githubusercontent.com/Mstafa-awad/"))
        self.assertIn("cu130", install.REFINE_ZIP)   # cu128: cudavoxelize лише для sm_120, на RTX 3080 не працює

    def test_problems_reported_until_everything_is_there(self):
        tmp = tempfile.mkdtemp()
        try:
            comfy = os.path.join(tmp, "ComfyUI"); node = install.refine_path(comfy)
            self.assertEqual(len(install.refine_problems(comfy)), 1)   # нема вузлів
            os.makedirs(node); open(os.path.join(node, "nodes.py"), "w").close()
            self.assertEqual(len(install.refine_problems(comfy)), 2)   # нема середовища й моделей
            os.makedirs(os.path.join(node, ".runtime", "Scripts")); open(os.path.join(node, ".runtime", "Scripts", "python.exe"), "w").close()
            models = os.path.join(node, "models", "Direct3D-V3"); os.makedirs(os.path.join(models, "image_encoder"))
            open(os.path.join(models, "model_index.json"), "w").close()
            self.assertEqual(len(install.refine_problems(comfy)), 3)   # бракує трьох етапів
            for n in install.REFINE_STAGES:
                os.makedirs(os.path.join(models, "shape_transformers_%d" % n))
                open(os.path.join(models, "shape_transformers_%d" % n, "model.safetensors"), "w").close()
            self.assertEqual(install.refine_problems(comfy), [])
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_unpack_keeps_runtime_and_refuses_paths_outside(self):
        tmp = tempfile.mkdtemp()
        try:
            comfy = os.path.join(tmp, "ComfyUI"); os.makedirs(os.path.join(comfy, "custom_nodes"))
            keep = os.path.join(install.refine_path(comfy), ".runtime", "mine.txt")
            os.makedirs(os.path.dirname(keep)); open(keep, "w").write("моє")
            good = os.path.join(tmp, "good.zip")
            with zipfile.ZipFile(good, "w") as z:
                z.writestr(install.REFINE_DIR + "/nodes.py", "x = 1"); z.writestr(install.REFINE_DIR + "/accel/a.py", "y = 2")
            self.assertEqual(install.unpack_refine(good, comfy), 2)
            self.assertEqual(read(keep), "моє")
            self.assertEqual(read(os.path.join(install.refine_path(comfy), "accel", "a.py")), "y = 2")
            for bad_name in ("../evil.py", install.REFINE_DIR + "/../../evil.py", "other/x.py"):
                bad = os.path.join(tmp, "bad.zip")
                with zipfile.ZipFile(bad, "w") as z: z.writestr(bad_name, "boom")
                with self.assertRaises(ValueError): install.unpack_refine(bad, comfy)
            self.assertFalse(os.path.exists(os.path.join(tmp, "evil.py")))
            self.assertFalse(os.path.exists(os.path.join(comfy, "evil.py")))
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
