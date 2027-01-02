import hashlib
import re
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError

import ace_native
import flash_native
from ace_native import (
    FlashPrecisionRecipe,
    StepRecipe,
    read_flash_precision,
    write_flash_precision,
)
from native_lifecycle import choices


class TestFlashPrecision(unittest.TestCase):
    def test_manifest_flash_precision_recipes(self):
        rev = "24af681c6be59f85cca8213a898de2e0b854ea04"
        for bits, prefix, min_bytes, max_bytes in (
            (8, "lm-mlx-8bit/", 2_000_000_000, 2_200_000_000),
            (16, "lm/", 3_800_000_000, 4_100_000_000),
        ):
            recipe = FlashPrecisionRecipe(flash_bits=bits)
            sources = list(recipe.sources())
            self.assertEqual(len(sources), 9)
            total = 0
            for name, size, digest, url in sources:
                self.assertTrue(name.startswith(prefix), name)
                self.assertGreater(size, 0)
                self.assertRegex(digest, r"^([a-f0-9]{40}|[a-f0-9]{64})$")
                self.assertTrue(
                    url.startswith(f"https://huggingface.co/ACE-Music/ACE-Music-V1-Flash/resolve/{rev}/{name}")
                )
                self.assertTrue(re.fullmatch(r"[a-f0-9]+", digest))
                total += size
            self.assertGreaterEqual(total, min_bytes)
            self.assertLessEqual(total, max_bytes)

    def test_read_write_flash_precision_fallback(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            self.assertEqual(read_flash_precision(root), 4)
            write_flash_precision(root, 8)
            # Falls back to 4 when lm-mlx-8bit is not installed
            self.assertEqual(read_flash_precision(root), 4)
            with patch.object(
                FlashPrecisionRecipe,
                "inspect",
                autospec=True,
                side_effect=lambda self, _root: {"ready": self.flash_bits == 8, "remaining": 0, "partial": 0},
            ):
                self.assertEqual(read_flash_precision(root), 8)
                write_flash_precision(root, 16)
                # 16 not ready -> falls back to 4
                self.assertEqual(read_flash_precision(root), 4)
            with patch.object(
                FlashPrecisionRecipe,
                "inspect",
                return_value={"ready": True, "remaining": 0, "partial": 0},
            ):
                self.assertEqual(read_flash_precision(root), 16)
            with self.assertRaises(ValueError):
                write_flash_precision(root, 32)

    def test_launch_forwards_bits_and_validates(self):
        with self.assertRaises(ValidationError):
            flash_native.Launch(step=StepRecipe(), bits=8)
        with self.assertRaises(ValidationError):
            flash_native.Launch(yue2=True, bits=16)

        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "flash").write_text("")
            flash = flash_native.Flash(root)
            launched = []
            state = {"running": False}
            popen = MagicMock()
            popen.return_value.poll.return_value = None

            def fake_popen(args, **_kwargs):
                launched.append(args)
                state["running"] = True
                return popen.return_value

            with (
                patch.object(flash, "installation", return_value={"installing": False}),
                patch.object(flash, "running", side_effect=lambda: state["running"]),
                patch.object(flash, "check", return_value=None),
                patch.object(flash, "release", side_effect=lambda: state.update(running=False)),
                patch.object(flash_native, "runtime_present", return_value=True),
                patch.object(flash_native.FlashRecipe, "inspect", return_value={"ready": True, "remaining": 0}),
                patch.object(flash_native, "location", return_value=root),
                patch.object(flash_native, "environment", return_value={}),
                patch.object(flash_native, "configure_executor", return_value=False),
                patch.object(flash_native.subprocess, "Popen", side_effect=fake_popen),
            ):
                # Uninstalled 8-bit must reject with 409
                with patch.object(FlashPrecisionRecipe, "inspect", return_value={"ready": False, "remaining": 10}):
                    with self.assertRaises(HTTPException) as ctx:
                        flash._launch(flash_native.Launch(bits=8))
                    self.assertEqual(ctx.exception.status_code, 409)

                # Installed 4/8/16 must forward exact --bits
                with patch.object(FlashPrecisionRecipe, "inspect", return_value={"ready": True, "remaining": 0}):
                    for bits in (4, 8, 16):
                        state["running"] = False
                        flash._launch(flash_native.Launch(bits=bits))
                        cmd = launched[-1]
                        self.assertEqual(cmd[cmd.index("--model") + 1], "flash")
                        self.assertEqual(cmd[cmd.index("--bits") + 1], str(bits))
                        self.assertEqual(flash.options.bits, bits)

    def test_precision_endpoint_switches_and_releases(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            worker = flash_native.Flash(root)
            worker.options = flash_native.Launch(bits=4)
            app = FastAPI()
            ready_map = {4: True, 8: False, 16: True}
            with (
                patch.object(flash_native, "worker", worker),
                patch.object(flash_native, "runtime_present", return_value=True),
                patch.object(
                    flash_native.FlashRecipe,
                    "inspect",
                    return_value={"ready": True, "remaining": 0, "partial": 0},
                ),
                patch.object(
                    FlashPrecisionRecipe,
                    "inspect",
                    autospec=True,
                    side_effect=lambda self, _r: {
                        "ready": ready_map[self.flash_bits],
                        "remaining": 0 if ready_map[self.flash_bits] else 2105317762,
                        "partial": 0,
                    },
                ),
                patch.object(worker, "running", return_value=True),
                patch.object(worker, "poll_engine", return_value={"readiness": "ready", "lm_backend": "mlx"}),
                patch.object(worker, "release", return_value={"ok": True}) as mock_release,
            ):
                app.include_router(flash_native.router(root, float, None, None))
                client = TestClient(app)

                # Uninstalled 8-bit -> 409
                self.assertEqual(client.post("/api/music/flash/precision", json={"bits": 8}).status_code, 409)

                # Busy session -> 409
                worker.sessions.add("a" * 32)
                self.assertEqual(client.post("/api/music/flash/precision", json={"bits": 16}).status_code, 409)
                worker.sessions.clear()

                # Installed 16-bit while running 4-bit -> succeeds and releases worker
                res = client.post("/api/music/flash/precision", json={"bits": 16})
                self.assertEqual(res.status_code, 200, res.text)
                self.assertEqual(res.json(), {"ok": True, "bits": 16, "released": True})
                mock_release.assert_called_once()
                self.assertEqual(ace_native.read_flash_precision(root), 16)

                # Status reflects persisted precision and plans
                st = client.get("/api/music/flash/status")
                self.assertEqual(st.status_code, 200)
                body = st.json()
                self.assertEqual(body["flashPrecision"], 16)
                self.assertTrue(body["flashPrecisionPlans"]["4"]["ready"])
                self.assertFalse(body["flashPrecisionPlans"]["8"]["ready"])
                self.assertTrue(body["flashPrecisionPlans"]["16"]["ready"])

    def test_lifecycle_independent_removal_groups(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            base = root / "models"
            base.mkdir()
            rows = []
            for key in ("flash", "flash-lm-8bit", "flash-lm-bf16"):
                raw = key.encode()
                (base / key).write_bytes(raw)
                rows.append((key, key, len(raw), hashlib.sha256(raw).hexdigest()))
            with patch("native_lifecycle.entries", return_value=rows):
                labels = {item["label"] for item in choices(root)}
            self.assertIn("Flash", labels)
            self.assertIn("Flash 8-bit", labels)
            self.assertIn("Flash BF16", labels)


if __name__ == "__main__":
    unittest.main()
