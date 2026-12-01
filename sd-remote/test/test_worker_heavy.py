"""Тести захисту «одна важка задача на ПК» у воркері: python3 -m unittest sd-remote/test/test_worker_heavy.py
Генерація й розбір тегером не йдуть разом (GPU_LOCK), другий воркер у папці не стартує (worker.lock),
розбір не бере задачу, поки Forge зайнятий чужою генерацією, а в запиті до сайту є wid і forgeBusy."""
import importlib.util, io, os, subprocess, sys, tempfile, threading, time, unittest
from contextlib import redirect_stdout
HERE = os.path.dirname(os.path.abspath(__file__))
WORKER = os.path.join(HERE, "..", "worker", "sd_worker.py")
spec = importlib.util.spec_from_file_location("sdw_heavy", WORKER)
w = importlib.util.module_from_spec(spec); spec.loader.exec_module(w)

JOB = "12345678-1234-1234-1234-123456789abc"
TAGJOB = {"id": "abcdef12-1234-1234-1234-123456789abc", "params": {"kind": "tag", "model": "swinv2", "threshold": 0.2, "srcId": JOB}}


class Gpu(unittest.TestCase):
    """Розбір і генерація з двох потоків: у кожен момент працює лише одна з них."""

    def setUp(self):
        self.saved = (w._generate, w.run_tag, w.call, w.tag_unload)
        self.log = []; self.go = threading.Event(); self.inside = threading.Event()
        w.tag_unload = lambda why="": False
        w.call = lambda url, payload=None, token=None, timeout=30: {"ok": True}   # передача результату на сайт

    def tearDown(self):
        self.go.set()
        w._generate, w.run_tag, w.call, w.tag_unload = self.saved

    def fake_gen(self, p):
        self.log.append("gen:start"); self.inside.set(); self.go.wait(5); self.log.append("gen:end")
        return ("b64", "image/webp", 1, "info", {}, b"png")

    def fake_tag(self, p):
        self.log.append("tag:start"); self.inside.set(); self.go.wait(5); self.log.append("tag:end")
        return {"kind": "tag", "model": "swinv2", "name": "x", "tags": [], "rating": []}

    def run_both(self, first, second):
        w._generate, w.run_tag = self.fake_gen, self.fake_tag
        quiet = io.StringIO()
        def gen(): 
            with redirect_stdout(quiet): w.generate({"prompt": "cat"}, None)
        def aux():
            with redirect_stdout(quiet): w.handle_aux(TAGJOB)
        t1 = threading.Thread(target=gen if first == "gen" else aux); t1.start()
        self.assertTrue(self.inside.wait(5)); self.inside.clear()
        t2 = threading.Thread(target=gen if second == "gen" else aux); t2.start()
        time.sleep(0.3)   # друга задача мала б устигнути стартувати, якби замка не було
        during = list(self.log)
        self.go.set(); t1.join(5); t2.join(5)
        return during, list(self.log)

    def test_tag_waits_for_generation(self):
        during, full = self.run_both("gen", "tag")
        self.assertEqual(during, ["gen:start"])   # поки йде генерація, розбір не стартував
        self.assertEqual(full, ["gen:start", "gen:end", "tag:start", "tag:end"])

    def test_generation_waits_for_tag(self):
        during, full = self.run_both("tag", "gen")
        self.assertEqual(during, ["tag:start"])
        self.assertEqual(full, ["tag:start", "tag:end", "gen:start", "gen:end"])

    def test_lock_released_after_error(self):
        def boom(p): raise RuntimeError("збій Forge")
        w._generate = boom
        with redirect_stdout(io.StringIO()):
            with self.assertRaises(RuntimeError): w.generate({"prompt": "cat"}, None)
        self.assertTrue(w.GPU_LOCK.acquire(False)); w.GPU_LOCK.release()   # після збою замок вільний, воркер не завис

    def test_generation_unloads_tagger_first(self):
        calls = []; w.tag_unload = lambda why="": calls.append(why); w._generate = lambda p: "ok"
        with redirect_stdout(io.StringIO()): self.assertEqual(w.generate({"prompt": "cat"}, None), "ok")
        self.assertEqual(calls, ["перед генерацією"])   # Forge отримує всю відеопам'ять


def progress(state):
    return lambda url, payload=None, token=None, timeout=30: {"progress": 0.5, "state": state}


class ForgeBusy(unittest.TestCase):
    def setUp(self):
        self.saved = (w.call, dict(w.FORGE_BUSY), dict(w.cfg)); w.FORGE_BUSY.update(sig=None, changed=0.0, since=0.0)

    def tearDown(self):
        w.call = self.saved[0]; w.FORGE_BUSY.clear(); w.FORGE_BUSY.update(self.saved[1]); w.cfg.clear(); w.cfg.update(self.saved[2])

    def test_idle_and_busy(self):
        w.call = progress({"job": "", "job_count": 0}); self.assertFalse(w.forge_busy())
        w.call = progress({"job": "scripts_txt2img", "job_count": 1}); self.assertTrue(w.forge_busy())
        w.call = progress({"job": "", "job_count": 2}); self.assertTrue(w.forge_busy())
        w.call = progress({"job": "", "job_count": 0}); self.assertFalse(w.forge_busy())
        self.assertEqual(w.FORGE_BUSY["since"], 0.0)   # відлік зайнятості скинуто
        self.assertIsNone(w.FORGE_BUSY["sig"])

    def test_forge_down_or_odd_answer_is_not_busy(self):
        def down(*a, **k): raise OSError("refused")
        w.call = down; self.assertFalse(w.forge_busy())
        w.call = lambda *a, **k: None; self.assertFalse(w.forge_busy())
        w.call = lambda *a, **k: {"progress": 0}; self.assertFalse(w.forge_busy())

    def test_busy_for_too_long_does_not_block_forever(self):
        step = [0]
        def moving(url, payload=None, token=None, timeout=30):   # Forge справді малює: крок міняється
            step[0] += 1; return {"progress": 0.5, "state": {"job": "x", "job_count": 1, "sampling_step": step[0]}}
        w.call = moving
        self.assertTrue(w.forge_busy())
        w.FORGE_BUSY["since"] = time.time() - w.FORGE_BUSY_MAX - 5   # «зайнятий» без перерви надто довго: не чекаємо далі
        self.assertFalse(w.forge_busy())

    def test_frozen_busy_state_is_not_work(self):
        """Залишок стану Forge (job_count > 0, але нічого не міняється) не має вічно блокувати розбір: так сайт «зависав» у черзі."""
        w.call = progress({"job": "x", "job_count": 1, "sampling_step": 7, "job_timestamp": "20260101000000"})
        self.assertTrue(w.forge_busy())                                   # перший раз: ще не знаємо, чи це робота
        w.FORGE_BUSY["changed"] = time.time() - w.FORGE_STALE - 1
        self.assertFalse(w.forge_busy())                                  # стоїть на місці довше за FORGE_STALE: це не робота
        self.assertFalse(w.forge_busy())

    def test_changing_state_keeps_waiting(self):
        n = [0]
        def moving(url, payload=None, token=None, timeout=30):
            n[0] += 1; return {"progress": n[0] / 100, "state": {"job": "x", "job_count": 1, "sampling_step": n[0]}}
        w.call = moving
        for _ in range(5):
            w.FORGE_BUSY["changed"] = time.time() - w.FORGE_STALE + 5     # поки стан міняється, «changed» щоразу свіжий
            self.assertTrue(w.forge_busy())

    def test_wait_forge_can_be_switched_off(self):
        w.call = progress({"job": "x", "job_count": 1}); w.cfg["wait_forge"] = False
        self.assertFalse(w.forge_busy())


class PollNext(unittest.TestCase):
    def test_request_has_worker_id_and_forge_state(self):
        saved = (w.call, w.forge_busy); sent = []
        w.call = lambda url, payload=None, token=None, timeout=30: sent.append((url, payload, token)) or {"job": None}
        try:
            w.forge_busy = lambda: True
            w.poll_next()
            w.forge_busy = lambda: False
            w.poll_next()
        finally:
            w.call, w.forge_busy = saved
        self.assertTrue(sent[0][0].endswith("/api/sd/next"))
        self.assertEqual(sent[0][1], {"wid": w.WORKER_ID, "forgeBusy": True})
        self.assertEqual(sent[1][1], {"wid": w.WORKER_ID, "forgeBusy": False})

    def test_poll_next_explains_waiting(self):
        saved = (w.call, w.forge_busy); w.WAIT.update(msg="", at=0.0); out = io.StringIO()
        w.call = lambda url, payload=None, token=None, timeout=30: {"job": None, "wait": {"queued": 2, "running": 0}}
        w.forge_busy = lambda: True
        try:
            with redirect_stdout(out): nx = w.poll_next()
        finally:
            w.call, w.forge_busy = saved
        self.assertIsNone(nx["job"]); self.assertIn("Forge зайнятий", out.getvalue())

    def test_worker_id_is_stable_hex(self):
        self.assertRegex(w.WORKER_ID, r"^[0-9a-f]{16}$")   # такий формат приймає сайт


class Heartbeat(unittest.TestCase):
    """Поки йде довга задача, головний цикл сайт не питає, тож «ПК увімкнений» каже окремий потік: інакше сайт пише «Сервер зараз не доступний»."""

    def setUp(self):
        self.saved = (w.call, w.run_tag, w.HEARTBEAT_S); w.HEARTBEAT_S = 0.05; self.stop = threading.Event(); self.sent = []

    def tearDown(self):
        self.stop.set(); w.call, w.run_tag, w.HEARTBEAT_S = self.saved

    def beats(self):
        return [p for u, p in self.sent if u.endswith("/api/sd/next")]

    def start(self):
        th = threading.Thread(target=w.heartbeat_loop, args=(self.stop,), daemon=True); th.start()
        return th

    def test_beats_while_tag_job_is_running(self):
        w.call = lambda url, payload=None, token=None, timeout=30: self.sent.append((url, payload)) or {"ok": True}
        seen = []
        def slow(p):
            n = len(self.beats()); time.sleep(0.5); seen.append(len(self.beats()) - n)
            return {"kind": "tag", "model": "swinv2", "name": "x", "tags": [], "rating": []}
        w.run_tag = slow; th = self.start()
        with redirect_stdout(io.StringIO()): w.handle_aux(TAGJOB)
        self.stop.set(); th.join(2)
        self.assertGreaterEqual(seen[0], 3)
        for p in self.beats():
            self.assertEqual(p, {"wid": w.WORKER_ID, "hold": True})   # лише сигнал: нову задачу не просимо

    def test_survives_network_errors_and_stops(self):
        def down(url, payload=None, token=None, timeout=30):
            self.sent.append((url, payload)); raise OSError("нема зв'язку")
        w.call = down; th = self.start(); time.sleep(0.3); self.stop.set(); th.join(2)
        self.assertFalse(th.is_alive()); self.assertGreaterEqual(len(self.beats()), 3)

    def test_interval_fits_site_online_window(self):
        # сайт: офлайн після 60 с тиші, а «живий» записує не частіше ніж раз на 20 с; тож навіть один пропущений сигнал не робить ПК вимкненим
        self.assertLessEqual(self.saved[2] * 3, 59)

    def test_main_starts_it_before_long_startup_work(self):
        saved = (w.heartbeat_loop, w.sync_loras, w.acquire_instance_lock, w.forge_outdir, dict(w.cfg))
        beat = threading.Event(); order = []

        class Enough(Exception): pass

        def sync(force=False):
            order.append(beat.wait(2)); raise Enough()
        w.heartbeat_loop = lambda stop=None: beat.set()
        w.sync_loras, w.acquire_instance_lock, w.forge_outdir = sync, lambda folder=None: True, lambda inpaint=False: ""
        w.cfg["token"] = "t"
        try:
            with redirect_stdout(io.StringIO()):
                with self.assertRaises(Enough): w.main()
        finally:
            w.heartbeat_loop, w.sync_loras, w.acquire_instance_lock, w.forge_outdir = saved[:4]; w.cfg.clear(); w.cfg.update(saved[4])
        self.assertEqual(order, [True])


class WaitNote(unittest.TestCase):
    """Коли задачі на сайті є, а воркер їх не отримує, у вікні має бути пояснення, а не тиша."""

    def setUp(self):
        self.out = io.StringIO(); w.WAIT.update(msg="", at=0.0)

    def note(self, *a, **k):
        with redirect_stdout(self.out): return w.wait_note(*a, **k)

    def test_silent_without_queue(self):
        self.assertEqual(self.note({"queued": 0, "running": 0}, False), "")
        self.assertEqual(self.note(None, True), "")
        self.assertEqual(self.out.getvalue(), "")

    def test_reasons(self):
        self.assertIn("виконується інша задача", self.note({"queued": 2, "running": 1}, False))
        self.assertIn("Forge зайнятий ручною генерацією", self.note({"queued": 1, "running": 0}, True))
        self.assertIn("не віддає", self.note({"queued": 1, "running": 0}, False))
        self.assertEqual(self.out.getvalue().count("У черзі задач"), 3)       # причина змінилась: кожна записана

    def test_not_repeated_every_poll(self):
        for i in range(10): self.note({"queued": 1, "running": 1}, False, now=1000 + i * 4)
        self.assertEqual(self.out.getvalue().count("У черзі задач"), 1)         # опитування щ4 с не засмічує вікно
        self.note({"queued": 1, "running": 1}, False, now=1000 + 130)
        self.assertEqual(self.out.getvalue().count("У черзі задач"), 2)         # нагадування раз на 2 хв
        self.note({"queued": 0, "running": 0}, False, now=2000)                 # черга розійшлась: стан скинуто
        self.note({"queued": 1, "running": 1}, False, now=2004)
        self.assertEqual(self.out.getvalue().count("У черзі задач"), 3)


class Instance(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.TemporaryDirectory(); self.saved = w.INSTANCE["fh"]; w.INSTANCE["fh"] = None

    def tearDown(self):
        if w.INSTANCE["fh"]: w.INSTANCE["fh"].close()
        w.INSTANCE["fh"] = self.saved; self.d.cleanup()

    def try_other_process(self):
        code = ("import importlib.util, sys; s = importlib.util.spec_from_file_location('w', sys.argv[1]); m = importlib.util.module_from_spec(s); s.loader.exec_module(m); "
                "sys.exit(0 if m.acquire_instance_lock(sys.argv[2]) else 7)")
        return subprocess.run([sys.executable, "-I", "-c", code, os.path.abspath(WORKER), self.d.name], capture_output=True, timeout=30).returncode

    def test_second_worker_in_same_folder_is_refused(self):
        self.assertTrue(w.acquire_instance_lock(self.d.name))
        self.assertFalse(w.acquire_instance_lock(self.d.name))       # той самий процес другим дескриптором теж не проходить
        self.assertEqual(self.try_other_process(), 7)                 # інший процес (друге вікно .bat) замок не отримує

    def test_lock_is_free_after_first_worker_exits(self):
        self.assertTrue(w.acquire_instance_lock(self.d.name))
        w.INSTANCE["fh"].close()                                      # перший воркер завершився (ОС знімає замок)
        self.assertEqual(self.try_other_process(), 0)

    def test_other_folder_is_independent(self):
        with tempfile.TemporaryDirectory() as other:
            self.assertTrue(w.acquire_instance_lock(self.d.name)); first = w.INSTANCE["fh"]
            self.assertTrue(w.acquire_instance_lock(other)); second = w.INSTANCE["fh"]
            first.close(); second.close()


class Supervisor(unittest.TestCase):
    def test_locked_exit_is_final_and_does_not_roll_back_update(self):
        codes = iter([w.RESTART_CODE, w.LOCKED_CODE]); rolled = []
        saved = (w.subprocess.call, w.rollback)
        w.subprocess.call = lambda *a, **k: next(codes); w.rollback = lambda *a, **k: rolled.append(1) or 5
        try:
            with redirect_stdout(io.StringIO()):
                self.assertEqual(w.supervise(), w.LOCKED_CODE)       # оновився, а в папці вже є інший воркер: просто виходимо
        finally:
            w.subprocess.call, w.rollback = saved
        self.assertEqual(rolled, [])                                 # добру версію не відкочуємо


if __name__ == "__main__":
    unittest.main()
