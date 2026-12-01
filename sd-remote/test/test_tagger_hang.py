"""Тести проти зависання воркера на тегері (ML-Danbooru TResNet-D): python3 -m unittest sd-remote/test/test_tagger_hang.py
Довгий розбір завершується помилкою, а не тримає воркер; поки фонова робота жива, нових задач не беремо, а завислий тегер перезапускає воркер;
пошук файлів і докачка моделі мають ліміт часу; CUDA отримує евристичний пошук алгоритмів згорток із запасними варіантами."""
import importlib.util, io, os, sys, tempfile, threading, time, types, unittest
from contextlib import redirect_stdout
HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("sdw_hang", os.path.join(HERE, "..", "worker", "sd_worker.py"))
w = importlib.util.module_from_spec(spec); spec.loader.exec_module(w)

TAGJOB = {"id": "abcdef12-1234-1234-1234-123456789abc", "params": {"kind": "tag", "model": "tresnet", "threshold": 0.2, "srcId": "x"}}


def put(path, data=b"x"):
    with open(path, "wb") as f:
        f.write(data)


class Base(unittest.TestCase):
    def setUp(self):
        self.cfg = dict(w.cfg); self.job = dict(w.TAG_JOB); self.stop = threading.Event()
        w.TAG_JOB.update(thread=None, t0=0.0, warned=0.0)
        self.out = io.StringIO(); self.redir = redirect_stdout(self.out); self.redir.__enter__()

    def tearDown(self):
        self.stop.set(); self.redir.__exit__(None, None, None)
        w.cfg.clear(); w.cfg.update(self.cfg); w.TAG_JOB.update(self.job)
        th = w.TAG_JOB.get("thread")
        if th: th.join(2)
        w.TAG_JOB.update(thread=None)


class TagWork(Base):
    def test_fast_result(self):
        self.assertEqual(w.tag_work(lambda p: {"ok": p}, 5, soft=5), {"ok": 5})
        self.assertIsNone(w.TAG_JOB["thread"])

    def test_error_is_passed_on(self):
        def boom(p): raise ValueError("зламано")
        with self.assertRaises(ValueError):
            w.tag_work(boom, 1, soft=5)

    def test_timeout_instead_of_hang(self):
        t0 = time.time()
        with self.assertRaises(w.TagTimeout) as cm:
            w.tag_work(lambda p: self.stop.wait(30), 1, soft=0.3, tick=0.1)
        self.assertLess(time.time() - t0, 3)   # не чекає, поки потік закінчить
        self.assertIn("повтори", str(cm.exception))
        self.assertTrue(w.TAG_JOB["thread"].is_alive())   # а потік доробляє у фоні

    def test_heartbeat_in_window(self):
        with self.assertRaises(w.TagTimeout):
            w.tag_work(lambda p: self.stop.wait(30), 1, soft=0.6, tick=0.2)
        self.assertIn("працює вже", self.out.getvalue())


class Background(Base):
    def start_stuck(self):
        with self.assertRaises(w.TagTimeout):
            w.tag_work(lambda p: self.stop.wait(30), 1, soft=0.1, tick=0.05)

    def test_no_job_no_busy(self):
        self.assertFalse(w.tag_background_busy())

    def test_busy_while_thread_alive_then_free(self):
        self.start_stuck()
        self.assertTrue(w.tag_background_busy())
        self.stop.set(); w.TAG_JOB["thread"].join(2)
        self.assertFalse(w.tag_background_busy())
        self.assertIsNone(w.TAG_JOB["thread"])

    def test_hard_restart_when_too_long(self):
        self.start_stuck(); w.cfg["tagger_kill"] = 600
        calls = []
        orig = w.hard_restart; w.hard_restart = lambda why: calls.append(why)
        try:
            w.tag_background_busy(now=time.time() + 100)
            self.assertEqual(calls, [])   # ще в межах
            w.tag_background_busy(now=time.time() + 601)
            self.assertEqual(len(calls), 1)
        finally:
            w.hard_restart = orig

    def test_hard_restart_exit_code(self):
        codes = []
        orig = w.os._exit; w.os._exit = lambda c: codes.append(c)
        try:
            os.environ["SD_WORKER_CHILD"] = "1"; w.hard_restart("тест"); self.assertEqual(codes, [w.RESTART_CODE])
            os.environ.pop("SD_WORKER_CHILD"); w.hard_restart("тест"); self.assertEqual(codes[-1], 1)
        finally:
            w.os._exit = orig; os.environ.pop("SD_WORKER_CHILD", None)


class AuxJob(Base):
    def test_timeout_ends_job_with_error_and_frees_gpu(self):
        sent = []
        orig = (w.run_tag, w.call)
        w.run_tag = lambda p: self.stop.wait(30)
        w.call = lambda url, payload=None, token=None, timeout=30: sent.append((url, payload)) or {"ok": True}
        w.cfg["tagger_timeout"] = 0.3
        orig_work = w.tag_work; w.tag_work = lambda fn, p, soft=None, tick=15.0: orig_work(fn, p, soft=0.3, tick=0.1)
        try:
            t0 = time.time(); w.handle_aux(TAGJOB)
        finally:
            w.run_tag, w.call, w.tag_work = orig[0], orig[1], orig_work
        self.assertLess(time.time() - t0, 3)
        (url, payload), = sent
        self.assertTrue(url.endswith("/api/sd/result"))
        self.assertEqual(payload["id"], TAGJOB["id"]); self.assertIn("Помилка тегера", payload["error"])
        self.assertTrue(w.GPU_LOCK.acquire(False)); w.GPU_LOCK.release()   # замок відеокарти не залишився зайнятим


class Limits(Base):
    def test_search_stops_at_limit(self):
        with tempfile.TemporaryDirectory() as d:
            for i in range(5): os.makedirs(os.path.join(d, "a%d" % i, "b"))
            self.assertIsNone(w.tag_search("tresnet", [d], limit=-1))
        self.assertIn("перервано", self.out.getvalue())

    def test_search_still_finds_file(self):
        names = w.TAG_REPOS["tresnet"][2]
        with tempfile.TemporaryDirectory() as d:
            sub = os.path.join(d, "models--deepghs--ml-danbooru-onnx", "snapshots", "abc"); os.makedirs(sub)
            for n in names: put(os.path.join(sub, n))
            r = w.tag_search("tresnet", [d])
        self.assertTrue(r and r[1].startswith("кеш Hugging Face"))

    def test_ensure_does_not_wait_for_long_download(self):
        orig = (w.tag_files, w.tag_download); stop = self.stop
        w.tag_files = lambda key: None
        w.tag_download = lambda key: stop.wait(30)
        w.cfg["tagger_dl_wait"] = 0.3; w.TAGGER["thread"] = None; w.TAGGER["dl"] = {"key": "tresnet", "pct": 42, "err": ""}
        try:
            t0 = time.time()
            with self.assertRaises(RuntimeError) as cm:
                w.tag_ensure("tresnet")
        finally:
            w.tag_files, w.tag_download = orig; w.TAGGER["dl"] = None
        self.assertLess(time.time() - t0, 3)
        self.assertIn("завантажується (42%)", str(cm.exception))


class Providers(Base):
    def test_cuda_uses_heuristic_search_with_fallbacks(self):
        lst = w.tag_providers(["CUDAExecutionProvider", "CPUExecutionProvider"])
        self.assertEqual(lst[0][0], ("CUDAExecutionProvider", {"cudnn_conv_algo_search": "HEURISTIC"}))
        self.assertEqual(lst[1][0], "CUDAExecutionProvider")
        self.assertEqual(lst[-1], ["CPUExecutionProvider"])

    def test_cpu_only(self):
        self.assertEqual(w.tag_providers(["CPUExecutionProvider"]), [["CPUExecutionProvider"]])

    def test_session_falls_back_when_provider_fails(self):
        tried = []
        class Sess:
            def __init__(self, path, providers=None):
                tried.append(providers)
                if len(tried) == 1: raise RuntimeError("cuDNN не знайдено")
            def get_providers(self): return ["CPUExecutionProvider"]
        fake = types.SimpleNamespace(get_available_providers=lambda: ["CUDAExecutionProvider", "CPUExecutionProvider"], InferenceSession=Sess)
        with tempfile.TemporaryDirectory() as d:
            mp, tp = os.path.join(d, "m.onnx"), os.path.join(d, "t.json"); put(mp); put(tp, b'["a", "b"]')
            orig = (w.ort_module, w.tag_ensure); w.ort_module = lambda: fake; w.tag_ensure = lambda key: (mp, tp)
            w.TAGGER["sess"].pop("tresnet", None)
            try:
                s = w.tag_session("tresnet")
            finally:
                w.ort_module, w.tag_ensure = orig; w.TAGGER["sess"].pop("tresnet", None)
        self.assertEqual(len(tried), 2); self.assertEqual(s["tags"], [("a", 0), ("b", 0)])
        self.assertIn("не вдалося", self.out.getvalue())


if __name__ == "__main__":
    unittest.main()
