"""Тести самооновлення воркера: python3 -m unittest sd-remote/test/test_worker_update.py"""
import importlib.util, io, os, tempfile, unittest
from contextlib import redirect_stdout
spec = importlib.util.spec_from_file_location("sdw", os.path.join(os.path.dirname(__file__), "..", "worker", "sd_worker.py"))
w = importlib.util.module_from_spec(spec); spec.loader.exec_module(w)

RAW, PAGES = "https://raw.example/", "https://pages.example/"


def src(ver, extra=""):
    return ("WORKER_VERSION = %d\n%s\ndef main():\n    pass\n" % (ver, extra)).encode()


def bat(ver):
    return ("@echo off\nrem bat-version: %d\n" % ver).encode()


def fetcher(files):
    def f(url):
        if url not in files:
            raise OSError("down")
        return files[url]
    return f


class Update(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.TemporaryDirectory(); self.dir = self.d.name
        self.path = os.path.join(self.dir, "sd_worker.py")
        with open(self.path, "wb") as f:
            f.write(src(5, "# old"))

    def tearDown(self):
        self.d.cleanup()

    def run_check(self, files, current=5):
        with redirect_stdout(io.StringIO()):
            return w.check_update(fetcher(files), self.dir, current, [RAW, PAGES])

    def text(self):
        with open(self.path, "rb") as f:
            return f.read()

    def test_current_version_is_declared(self):
        self.assertIsInstance(w.WORKER_VERSION, int); self.assertGreaterEqual(w.WORKER_VERSION, 1)
        self.assertEqual(w.parse_version(open(spec.origin, encoding="utf-8").read()), w.WORKER_VERSION)

    def test_takes_newest_source(self):
        v = self.run_check({RAW + "sd_worker.py": src(7), PAGES + "sd_worker.py": src(6)})
        self.assertEqual(v, 7); self.assertEqual(self.text(), src(7))
        with open(self.path + ".bak", "rb") as f:
            self.assertEqual(f.read(), src(5, "# old"))   # стару копію збережено

    def test_stale_primary_newer_fallback(self):
        v = self.run_check({RAW + "sd_worker.py": src(5), PAGES + "sd_worker.py": src(8)})
        self.assertEqual(v, 8)

    def test_never_downgrades(self):
        self.assertEqual(self.run_check({RAW + "sd_worker.py": src(3), PAGES + "sd_worker.py": src(4)}), 0)
        self.assertEqual(self.text(), src(5, "# old"))
        self.assertEqual(self.run_check({RAW + "sd_worker.py": src(5)}), 0)   # рівна версія теж не чіпається

    def test_sources_down(self):
        self.assertEqual(self.run_check({}), 0); self.assertEqual(self.text(), src(5, "# old"))

    def test_broken_or_versionless_file_rejected(self):
        files = {RAW + "sd_worker.py": b"WORKER_VERSION = 9\ndef main(:\n", PAGES + "sd_worker.py": b"def main():\n    pass\n"}
        self.assertEqual(self.run_check(files), 0); self.assertEqual(self.text(), src(5, "# old"))

    def test_rollback_and_bad_version_skipped(self):
        self.run_check({RAW + "sd_worker.py": src(7)})
        self.assertEqual(w.rollback(self.dir), 7); self.assertEqual(self.text(), src(5, "# old"))
        self.assertEqual(self.run_check({RAW + "sd_worker.py": src(7)}), 0)   # погану версію не ставимо знову
        self.assertEqual(self.run_check({RAW + "sd_worker.py": src(8)}), 8)   # а наступну — так

    def test_bat_update_crlf_and_no_downgrade(self):
        with open(os.path.join(self.dir, "start-worker.bat"), "wb") as f:
            f.write(bat(2))
        self.run_check({RAW + "start-worker.bat": bat(3)})
        with open(os.path.join(self.dir, "start-worker.bat.new"), "rb") as f:
            self.assertEqual(f.read(), b"@echo off\r\nrem bat-version: 3\r\n")
        os.remove(os.path.join(self.dir, "start-worker.bat.new"))
        self.run_check({RAW + "start-worker.bat": bat(2), PAGES + "start-worker.bat": bat(1)})
        self.assertFalse(os.path.exists(os.path.join(self.dir, "start-worker.bat.new")))


class Repo(unittest.TestCase):
    def test_repo_bat_has_version_and_crlf(self):
        with open(os.path.join(os.path.dirname(__file__), "..", "worker", "start-worker.bat"), "rb") as f:
            data = f.read()
        self.assertIsNotNone(w.parse_version(data.decode(), "bat")); self.assertNotIn(b"\n", data.replace(b"\r\n", b""))


if __name__ == "__main__":
    unittest.main()
