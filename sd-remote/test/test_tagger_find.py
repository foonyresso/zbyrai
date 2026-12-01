"""Тести пошуку вже наявних моделей тегера: python3 -m unittest sd-remote/test/test_tagger_find.py"""
import importlib.util, os, tempfile, unittest
spec = importlib.util.spec_from_file_location("sdw", os.path.join(os.path.dirname(__file__), "..", "worker", "sd_worker.py"))
w = importlib.util.module_from_spec(spec); spec.loader.exec_module(w)


def touch(*parts):
    p = os.path.join(*parts); os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "wb") as f:
        f.write(b"x")
    return p


class Find(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.TemporaryDirectory(); self.r = self.d.name

    def tearDown(self):
        self.d.cleanup()

    def test_hf_cache_ml(self):
        base = os.path.join(self.r, "models--deepghs--ml-danbooru-onnx", "snapshots", "abc123")
        touch(base, "TResnet-D-FLq_ema_6-30000.onnx"); touch(base, "classes.json")
        paths, src = w.tag_search("tresnet", [self.r])
        self.assertTrue(paths[0].endswith("TResnet-D-FLq_ema_6-30000.onnx")); self.assertIn("кеш Hugging Face", src)

    def test_forge_models_diffusers_layout(self):   # реальний шлях користувача: <Forge>/models/diffusers/models--deepghs--ml-danbooru-onnx/snapshots/<хеш>/
        forge = os.path.join(self.r, "forge-neo")
        base = os.path.join(forge, "models", "diffusers", "models--deepghs--ml-danbooru-onnx", "snapshots", "eb905832abc")
        touch(base, "TResnet-D-FLq_ema_6-30000.onnx"); touch(base, "classes.json")
        old_here, old = w.HERE, dict(w.TAGGER)
        try:
            w.HERE = forge; w.TAGGER.update(found={}, miss={}, src={})
            paths = w.tag_files("tresnet")   # повний шлях: tag_roots() -> models/ -> рекурсивний пошук
            self.assertEqual(os.path.dirname(paths[0]), base); self.assertIn("кеш Hugging Face", w.TAGGER["src"]["tresnet"])
        finally:
            w.HERE = old_here; w.TAGGER.update(old)

    @unittest.skipIf(os.name == "nt", "симлінки потребують прав на Windows")
    def test_hf_cache_symlinks_to_blobs(self):   # справжній кеш HF: snapshots/<хеш>/файл -> ../../blobs/<хеш>
        repo = os.path.join(self.r, "models--deepghs--ml-danbooru-onnx")
        snap = os.path.join(repo, "snapshots", "eb905832"); os.makedirs(snap)
        for n, b in (("TResnet-D-FLq_ema_6-30000.onnx", "b1"), ("classes.json", "b2")):
            touch(repo, "blobs", b); os.symlink(os.path.join("..", "..", "blobs", b), os.path.join(snap, n))
        paths, src = w.tag_search("tresnet", [self.r])
        self.assertEqual(os.path.dirname(paths[0]), snap)

    def test_hf_cache_wd_by_repo_name(self):
        base = os.path.join(self.r, "models--SmilingWolf--wd-eva02-large-tagger-v3", "snapshots", "h")
        touch(base, "model.onnx"); touch(base, "selected_tags.csv")
        self.assertIsNotNone(w.tag_search("eva02", [self.r])); self.assertIsNone(w.tag_search("swinv2", [self.r]))   # інші wd-моделі не плутаються

    def test_extension_folder_wd(self):
        base = os.path.join(self.r, "TaggerOnnx", "wd-swinv2-tagger-v3")
        touch(base, "model.onnx"); touch(base, "selected_tags.csv")
        self.assertIsNotNone(w.tag_search("swinv2", [self.r]))

    def test_nothing_found(self):
        touch(self.r, "a", "model.onnx"); touch(self.r, "a", "selected_tags.csv")   # невідома папка
        self.assertIsNone(w.tag_search("moat", [self.r])); self.assertIsNone(w.tag_search("tresnet", [self.r]))

    def test_empty_file_ignored(self):
        base = os.path.join(self.r, "models--deepghs--ml-danbooru-onnx", "snapshots", "a")
        for n in ("TResnet-D-FLq_ema_6-30000.onnx", "classes.json"):
            os.makedirs(base, exist_ok=True); open(os.path.join(base, n), "wb").close()
        self.assertIsNone(w.tag_search("tresnet", [self.r]))


if __name__ == "__main__":
    unittest.main()
