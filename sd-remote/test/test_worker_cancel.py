"""Тести скасування задач у воркері: python3 -m unittest sd-remote/test/test_worker_cancel.py
Forge і сайт підмінені: перевіряємо, що воркер перериває Forge лише для своєї скасованої задачі й не віддає результат."""
import base64, importlib.util, io, os, threading, time, unittest
from contextlib import redirect_stdout
spec = importlib.util.spec_from_file_location("sdw_cancel", os.path.join(os.path.dirname(__file__), "..", "worker", "sd_worker.py"))
w = importlib.util.module_from_spec(spec); spec.loader.exec_module(w)

JOB = "12345678-1234-1234-1234-123456789abc"
PARAMS = {"prompt": "a cat", "width": 512, "height": 512, "adFace": True}
OK_BODY = {"images": [base64.b64encode(b"png-bytes").decode()], "info": "{\"seed\": 5, \"infotexts\": [\"x\"]}"}


def stamp(ago=0):
    return time.strftime("%Y%m%d%H%M%S", time.localtime(time.time() - ago))


class Fake:
    """Підміна w.call: Forge (progress, interrupt, txt2img) і сайт (progress)."""

    def __init__(self, cancel_after_start=True, state_age=0, busy=True, run_for=5.0):
        self.cancel_after_start = cancel_after_start   # сайт повідомляє «скасовано», щойно Forge почав наш запит
        self.state_age = state_age                     # вік мітки часу роботи, яку показує Forge (0 = наша, 60 = чужа)
        self.busy, self.run_for = busy, run_for
        self.started, self.interrupted = threading.Event(), threading.Event()
        self.interrupts, self.txt2img_calls, self.site_calls = 0, 0, []

    def __call__(self, url, payload=None, token=None, timeout=30):
        if "/sdapi/v1/progress" in url:
            if not self.busy:
                return {"progress": 0, "state": {"job": "", "job_count": 0}}
            return {"progress": 0.5, "state": {"job": "scripts_txt2img", "job_count": 1, "job_timestamp": stamp(self.state_age)}}
        if url.endswith("/sdapi/v1/interrupt"):
            self.interrupts += 1; self.interrupted.set(); return None
        if url.endswith("/sdapi/v1/txt2img"):
            self.txt2img_calls += 1; self.started.set()
            if self.interrupted.wait(self.run_for):
                return {"images": []}   # Forge після переривання віддає порожній або неповний результат
            return OK_BODY
        if url.endswith("/api/sd/progress"):
            self.site_calls.append(payload)
            return {"ok": True, "cancel": bool(self.cancel_after_start and self.started.is_set())}
        raise AssertionError("несподіваний запит: " + url)


class Cancel(unittest.TestCase):
    def setUp(self):
        self.saved = (w.call, w.PROGRESS_TICK, w.CANCEL_CHECK, dict(w.CUR))
        w.PROGRESS_TICK = w.CANCEL_CHECK = 0.01
        w.CUR.update(id=None, cancelled=False, inflight=False, t0=0.0)

    def tearDown(self):
        w.call, w.PROGRESS_TICK, w.CANCEL_CHECK = self.saved[:3]
        w.CUR.clear(); w.CUR.update(self.saved[3])

    def run_generate(self, fake, params=PARAMS):
        w.call = fake
        with redirect_stdout(io.StringIO()):
            return w.generate(params, JOB)

    def test_forge_runs_ours(self):
        t0 = time.time()
        self.assertFalse(w.forge_runs_ours({"state": {"job": "", "job_count": 0}}, t0))                                   # Forge простоює
        self.assertFalse(w.forge_runs_ours({}, t0))
        self.assertTrue(w.forge_runs_ours({"state": {"job": "x", "job_count": 1, "job_timestamp": stamp()}}, t0))         # почалась після нашого запиту
        self.assertFalse(w.forge_runs_ours({"state": {"job": "x", "job_count": 1, "job_timestamp": stamp(60)}}, t0))      # чужа: почалась раніше
        self.assertTrue(w.forge_runs_ours({"state": {"job": "x", "job_count": 1}}, t0))                                   # мітки нема: лишаємось при своєму
        self.assertTrue(w.forge_runs_ours({"state": {"job": "x", "job_count": 1, "job_timestamp": "???"}}, t0))

    def test_cancel_while_running_interrupts_forge_and_drops_result(self):
        f = Fake()
        with self.assertRaises(w.Cancelled):
            self.run_generate(f)
        self.assertTrue(f.interrupted.is_set()); self.assertGreaterEqual(f.interrupts, 1)
        self.assertEqual(f.txt2img_calls, 1)   # ADetailer-повтор після скасування не запускається
        self.assertFalse(w.CUR["inflight"])

    def test_not_cancelled_finishes_normally_without_interrupt(self):
        f = Fake(cancel_after_start=False, run_for=0.15)
        res = self.run_generate(f)
        self.assertEqual(res[2], 5)   # seed із відповіді Forge
        self.assertEqual(f.interrupts, 0)
        self.assertTrue(any(c == {"id": JOB} or "p" in c for c in f.site_calls))   # сайт опитувався (з прогресом або лише на скасування)

    def test_site_is_asked_even_when_progress_does_not_change(self):
        f = Fake(cancel_after_start=False, run_for=0.2)
        self.run_generate(f)
        self.assertTrue(any(c == {"id": JOB} for c in f.site_calls))   # запит без p: лише перевірка скасування

    def test_foreign_forge_job_is_never_interrupted(self):
        f = Fake(state_age=60, run_for=0.3)   # Forge зайнятий чужою (старішою) роботою, наш запит чекає в його черзі
        with self.assertRaises(w.Cancelled):
            self.run_generate(f)
        self.assertEqual(f.interrupts, 0)     # чужу роботу не чіпаємо; результат нашої скасованої відкидається

    def test_idle_forge_is_not_interrupted(self):
        f = Fake(busy=False, run_for=0.2)
        with self.assertRaises(w.Cancelled):
            self.run_generate(f)
        self.assertEqual(f.interrupts, 0)

    def test_cancelled_before_forge_request_never_reaches_forge(self):
        f = Fake(); w.call = f
        w.CUR.update(id=JOB, cancelled=True)
        with self.assertRaises(w.Cancelled):
            w.forge_run("/sdapi/v1/txt2img", {})
        self.assertEqual(f.txt2img_calls, 0)

    def test_interrupt_requires_inflight_request_of_current_job(self):
        f = Fake(); w.call = f
        busy = {"progress": 0.5, "state": {"job": "x", "job_count": 1, "job_timestamp": stamp()}}
        w.CUR.update(id=JOB, cancelled=True, inflight=False, t0=time.time() - 1)
        self.assertFalse(w.interrupt_if_ours(busy))                        # запит у Forge ще не йде
        w.CUR.update(inflight=True, cancelled=False)
        self.assertFalse(w.interrupt_if_ours(busy))                        # не скасовано
        w.CUR.update(cancelled=True)
        self.assertTrue(w.interrupt_if_ours(busy)); self.assertEqual(f.interrupts, 1)

    def test_new_job_starts_clean(self):
        w.CUR.update(id="old", cancelled=True, inflight=True)
        f = Fake(cancel_after_start=False, run_for=0.05)
        self.run_generate(f)
        self.assertEqual(f.interrupts, 0)


if __name__ == "__main__":
    unittest.main()
