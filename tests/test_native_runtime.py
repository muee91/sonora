import hashlib
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from flash_native import RUNTIME_ID, native_adapter
from scripts.flash.flash_warmup import install
from scripts.flash.step_edit import Prefix, PrefixCache


class RuntimeTests(unittest.TestCase):
    def test_only_private_warmup_uses_four_steps(self):
        class Flash:
            def run(self, session, *args, **kwargs):
                return session.options["steps"], args

        flash_mod = SimpleNamespace(Flash=Flash)
        install(flash_mod)
        pipe = flash_mod.Flash()
        for warm, expected in [(False, 16), (True, 4), (False, 16)]:
            pipe.warmup = warm
            self.assertEqual(pipe.run(SimpleNamespace(options={"steps": 16}), 7), (expected, (7,)))

    def test_adapter_checks_runtime_and_isolates_incompatible_step(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            runtime = root / "Library/Application Support/acemusic/runtime" / RUNTIME_ID
            python = runtime / "venv/bin/python"
            python.parent.mkdir(parents=True)
            python.touch(mode=0o700)
            package = runtime / "venv/lib/python3.13/site-packages/acemusic"
            (package / "backend").mkdir(parents=True)
            (runtime / "ready").write_text(RUNTIME_ID)
            pins = {n: hashlib.sha256(b"ok").hexdigest() for n in ("engine.py", "backend/test.py")}
            with patch("flash_native.RUNTIME_FILES", pins):
                for name in pins:
                    (package / name).write_bytes(b"ok")
                self.assertIsNotNone(native_adapter(root, True))
                (package / "backend/test.py").write_bytes(b"changed")
                self.assertIsNone(native_adapter(root, True))
                self.assertIsNotNone(native_adapter(root, False))
                (runtime / "ready").unlink()
                self.assertIsNone(native_adapter(root, False))

    def test_checkpoint_budget_and_lru(self):
        def item(key, n):
            array = SimpleNamespace(nbytes=10)
            return Prefix(key, tuple(range(n)), (array,), array, array, 0)
        cache = PrefixCache(500, capacity=2)
        cache.put(item("a", 1))
        cache.put(item("a", 2))
        self.assertEqual(cache.best("a", [0, 1, 2], 48000).codes, (0, 1))
        self.assertEqual(cache.best("a", [0, 1, 2], 9600).codes, (0,))
        cache.put(item("b", 1))
        self.assertEqual(cache.best("a", [0, 1, 2], 48000).codes, (0,))
        cache.put(item("c", 30))
        self.assertEqual(cache.used, 142)
        cache.put(item("d", 10))
        self.assertEqual(cache.used, 431)
        self.assertEqual(len(cache.entries), 1)
