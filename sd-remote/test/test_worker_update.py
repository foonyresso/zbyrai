# Тест самооновлення воркера: python3 -m unittest sd-remote/test/test_worker_update.py
import importlib.util, os, shutil, tempfile, unittest

SRC = os.path.join(os.path.dirname(__file__), "..", "worker", "sd_worker.py")


class Update(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp(); self.f = os.path.join(self.d, "sd_worker.py"); shutil.copyfile(SRC, self.f)
        spec = importlib.util.spec_from_file_location("w", self.f); self.m = importlib.util.module_from_spec(spec); spec.loader.exec_module(self.m)
        self.cur = open(self.f, "rb").read()

    def tearDown(self):
        shutil.rmtree(self.d, ignore_errors=True)

    def test_same_version_does_nothing(self):
        self.m.fetch_bytes = lambda u, timeout=30: self.cur
        self.m.try_update()

    def test_new_version_replaces_file_and_asks_restart(self):
        new = self.cur + b"\n# new\n"; self.m.fetch_bytes = lambda u, timeout=30: new
        with self.assertRaises(self.m.Restart):
            self.m.try_update()
        self.assertEqual(open(self.f, "rb").read(), new); self.assertEqual(open(self.f + ".bak", "rb").read(), self.cur)

    def test_broken_or_offline_or_disabled_keeps_file(self):
        self.m.fetch_bytes = lambda u, timeout=30: b"def main(:\n" + b"x" * 30000; self.m.try_update()
        def boom(u, timeout=30): raise OSError("no net")
        self.m.fetch_bytes = boom; self.m.try_update()
        self.m.cfg["auto_update"] = False; self.m.fetch_bytes = lambda u, timeout=30: self.cur + b"#"; self.m.try_update()
        self.assertEqual(open(self.f, "rb").read(), self.cur)


if __name__ == "__main__":
    unittest.main()
