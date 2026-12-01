"""Тести тегера у воркері (ML-Danbooru TResNet-D): python3 -m unittest sd-remote/test/test_tagger_ml.py
Денормальні ваги моделі обнуляються перед відкриттям (інакше процесор рахує в десятки разів повільніше), результат моделі не міняється;
довгий розбір не обривається таймаутом; пошук файлів і докачка моделі мають ліміт часу; CUDA має запасні варіанти.
Тести з numpy та onnx/onnxruntime пропускаються, якщо цих бібліотек нема (на ПК запускати venv-Python із Forge)."""
import importlib.util, io, os, struct, tempfile, threading, time, types, unittest
from contextlib import redirect_stdout
HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("sdw_ml", os.path.join(HERE, "..", "worker", "sd_worker.py"))
w = importlib.util.module_from_spec(spec); spec.loader.exec_module(w)

HAS_NUMPY = importlib.util.find_spec("numpy") is not None
HAS_ORT = HAS_NUMPY and importlib.util.find_spec("onnxruntime") is not None and importlib.util.find_spec("onnx") is not None
TAGJOB = {"id": "abcdef12-1234-1234-1234-123456789abc", "params": {"kind": "tag", "model": "tresnet", "threshold": 0.2, "srcId": "x"}}
DENORMAL = 1e-40


def put(path, data=b"x"):
    with open(path, "wb") as f:
        f.write(data)


def read(path):
    with open(path, "rb") as f:
        return f.read()


# ---- мінімальний запис protobuf, щоб зібрати «модель» без бібліотеки onnx
def varint(n):
    out = b""
    while True:
        b, n = n & 0x7F, n >> 7
        out += bytes([b | (0x80 if n else 0)])
        if not n:
            return out


def vfield(num, n):
    return varint(num << 3) + varint(n)


def bfield(num, data):
    return varint(num << 3 | 2) + varint(len(data)) + data


def floats(values):
    return struct.pack("<%df" % len(values), *values)


def tensor(name, dtype, data, field=9):
    return vfield(1, 300) + vfield(2, dtype) + bfield(8, name.encode()) + bfield(field, data)


def model(*tensors):
    graph = bfield(1, b"node" * 100) + b"".join(bfield(5, t) for t in tensors) + bfield(2, b"graph")
    return vfield(1, 7) + bfield(2, b"pytorch") + bfield(7, graph) + bfield(8, vfield(2, 14))


class Base(unittest.TestCase):
    def setUp(self):
        self.cfg = dict(w.cfg); self.out = io.StringIO(); self.redir = redirect_stdout(self.out); self.redir.__enter__()

    def tearDown(self):
        self.redir.__exit__(None, None, None); w.cfg.clear(); w.cfg.update(self.cfg)


@unittest.skipUnless(HAS_NUMPY, "нема numpy")
class FlushWeights(Base):
    RAW = [1.5, DENORMAL, -DENORMAL, 1e-30, -2e-3, 0.0, 1e-12]
    LISTED = [DENORMAL, 4.0, -1e-25]
    INTS = struct.pack("<3q", 1, 2, 3)

    def make(self):
        return model(tensor("raw", 1, floats(self.RAW)), tensor("listed", 1, floats(self.LISTED), field=4), tensor("ints", 7, self.INTS))

    def test_only_tiny_float_weights_become_zero(self):
        src = self.make(); buf = bytearray(src)
        self.assertEqual(w.flush_tiny_weights(buf), 5)
        self.assertEqual(len(buf), len(src))
        want = model(tensor("raw", 1, floats([1.5, 0.0, 0.0, 0.0, -2e-3, 0.0, 1e-12])),
                     tensor("listed", 1, floats([0.0, 4.0, 0.0]), field=4), tensor("ints", 7, self.INTS))
        self.assertEqual(bytes(buf), want)   # звичайні ваги, цілі числа й решта файлу не змінені

    def test_second_pass_finds_nothing(self):
        buf = bytearray(self.make()); w.flush_tiny_weights(buf)
        self.assertEqual(w.flush_tiny_weights(buf), 0)

    def test_truncated_file_is_an_error(self):
        with self.assertRaises((ValueError, IndexError)):
            w.flush_tiny_weights(bytearray(self.make()[:-20]))

    def test_ml_model_is_loaded_from_memory_and_file_stays(self):
        with tempfile.TemporaryDirectory() as d:
            mp = os.path.join(d, "m.onnx"); put(mp, self.make())
            src = w.tag_model_source(mp, "ml")
            self.assertEqual(read(mp), self.make())   # файл у кеші Hugging Face не переписуємо
        self.assertIsInstance(src, bytes); self.assertEqual(w.flush_tiny_weights(bytearray(src)), 0)
        self.assertIn("обнулено 5", self.out.getvalue())

    def test_path_is_kept_when_nothing_to_fix(self):
        with tempfile.TemporaryDirectory() as d:
            mp = os.path.join(d, "m.onnx"); put(mp, model(tensor("ok", 1, floats([1.0, 2.0]))))
            self.assertEqual(w.tag_model_source(mp, "ml"), mp)
            self.assertEqual(w.tag_model_source(mp, "wd"), mp)

    def test_odd_file_falls_back_to_path_with_warning(self):
        with tempfile.TemporaryDirectory() as d:
            mp = os.path.join(d, "m.onnx"); put(mp, b"\x3a\xff\x7f")
            self.assertEqual(w.tag_model_source(mp, "ml"), mp)
        self.assertIn("не вдалося підготувати ваги", self.out.getvalue())


@unittest.skipUnless(HAS_ORT, "нема numpy, onnx або onnxruntime")
class RealModel(Base):
    def test_same_answer_without_denormals(self):
        import numpy as np, onnx, onnxruntime as ort
        from onnx import TensorProto, helper, numpy_helper
        rnd = np.random.RandomState(1)
        weights = rnd.rand(64, 32).astype(np.float32)
        weights[:, ::3] = np.float32(DENORMAL)   # як у TResNet-D: близько третини ваг «денормальні»
        graph = helper.make_graph([helper.make_node("MatMul", ["input", "w"], ["output"])], "g",
                                  [helper.make_tensor_value_info("input", TensorProto.FLOAT, [1, 64])],
                                  [helper.make_tensor_value_info("output", TensorProto.FLOAT, [1, 32])],
                                  [numpy_helper.from_array(weights, "w")])
        m = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 14)]); m.ir_version = 7
        x = rnd.rand(1, 64).astype(np.float32)
        with tempfile.TemporaryDirectory() as d:
            mp = os.path.join(d, "m.onnx"); put(mp, m.SerializeToString())
            fixed = w.tag_model_source(mp, "ml")
            a = ort.InferenceSession(mp, providers=["CPUExecutionProvider"]).run(None, {"input": x})[0]
        b = ort.InferenceSession(fixed, providers=["CPUExecutionProvider"]).run(None, {"input": x})[0]
        left = np.abs(numpy_helper.to_array(onnx.load_from_string(fixed).graph.initializer[0]))
        self.assertEqual(int(((left > 0) & (left < w.TINY_WEIGHT)).sum()), 0)
        np.testing.assert_allclose(a, b, rtol=1e-6, atol=1e-30)


class AuxJob(Base):
    def run_job(self, run_tag):
        sent = []
        orig = (w.run_tag, w.call)
        w.run_tag = run_tag
        w.call = lambda url, payload=None, token=None, timeout=30: sent.append((url, payload)) or {"ok": True}
        try:
            w.handle_aux(TAGJOB)
        finally:
            w.run_tag, w.call = orig
        (url, payload), = sent
        self.assertTrue(url.endswith("/api/sd/result")); self.assertEqual(payload["id"], TAGJOB["id"])
        self.assertTrue(w.GPU_LOCK.acquire(False)); w.GPU_LOCK.release()   # замок відеокарти не залишився зайнятим
        return payload

    def test_result_is_sent(self):
        data = {"kind": "tag", "model": "tresnet", "name": "x", "tags": [["cat", 0.9]], "rating": []}
        self.assertEqual(self.run_job(lambda p: data)["data"], data)

    def test_error_is_sent(self):
        def boom(p): raise RuntimeError("модель зламана")
        self.assertIn("модель зламана", self.run_job(boom)["error"])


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
        orig = (w.tag_files, w.tag_download); stop = threading.Event()
        w.tag_files = lambda key: None
        w.tag_download = lambda key: stop.wait(30)
        w.cfg["tagger_dl_wait"] = 0.3; w.TAGGER["thread"] = None; w.TAGGER["dl"] = {"key": "tresnet", "pct": 42, "err": ""}
        try:
            t0 = time.time()
            with self.assertRaises(RuntimeError) as cm:
                w.tag_ensure("tresnet")
        finally:
            stop.set(); w.tag_files, w.tag_download = orig; w.TAGGER["dl"] = None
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
            mp, tp = os.path.join(d, "m.onnx"), os.path.join(d, "t.json"); put(mp, model()); put(tp, b'["a", "b"]')
            orig = (w.ort_module, w.tag_ensure); w.ort_module = lambda: fake; w.tag_ensure = lambda key: (mp, tp)
            w.TAGGER["sess"].pop("tresnet", None)
            try:
                s = w.tag_session("tresnet")
            finally:
                w.ort_module, w.tag_ensure = orig; w.TAGGER["sess"].pop("tresnet", None)
        self.assertEqual(len(tried), 2); self.assertEqual(s["tags"], [("a", 0), ("b", 0)])
        self.assertIn("CUDA не вдалося", self.out.getvalue())


if __name__ == "__main__":
    unittest.main()
