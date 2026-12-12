"""Тести збирання сторінки /sd для ComfyUI: python3 -m unittest sd-remote/test/test_comfy_sync.py
Перевіряють, що патчі застосовуються до актуального index.html сайту (інакше після зміни сайту вони мовчки зламали б сторінку),
що local.js знаходить потрібні елементи, а install не чіпає чужі файли й бере з Forge лише сайт і токен."""
import importlib.util, json, os, re, shutil, sys, tempfile, unittest

SD = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
COMFY = os.path.join(SD, "comfyui")
NODE = os.path.join(COMFY, "hero3d_ui")
sys.path.insert(0, NODE)
import sync_site  # noqa: E402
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


if __name__ == "__main__":
    unittest.main()
