import hashlib
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from native_lifecycle import RemovalJob, choices


class LifecycleTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.base = self.root / "models"
        self.trash = self.root / "trash"
        self.base.mkdir()
        self.trash.mkdir()
        rows = []
        for key in ["shared", "turbo", "sft", "official-vae", "flash", "yue2"]:
            raw = key.encode()
            (self.base / key).write_bytes(raw)
            rows.append((key, key, len(raw), hashlib.sha256(raw).hexdigest()))
        mock = patch("native_lifecycle.entries", return_value=rows)
        mock.start()
        self.addCleanup(mock.stop)

    def job(self, label):
        item = next(i for i in choices(self.root) if i["label"] == label)
        return RemovalJob(self.root, item["token"], self.trash)

    def test_isolation(self):
        for label in ["Step turbo", "Step sft", "Step unused"]:
            job = self.job(label)
            job.run()
            self.assertEqual(job.progress["stage"], "removed", job.error)
            if label == "Step turbo":
                self.assertTrue((self.base / "sft").exists())
                self.assertTrue((self.base / "shared").exists())
        self.assertEqual({p.name for p in self.base.iterdir()}, {"flash", "yue2"})

    def test_stale_and_bad_digest(self):
        old = self.job("Flash")
        path = self.base / "flash"
        path.write_bytes(b"wrong")
        old.run()
        self.assertTrue(old.error)
        job = self.job("Flash")
        job.run()
        self.assertIn("清单", job.error)
        self.assertTrue(path.exists())

    def test_cancel_during_move(self):
        job = self.job("Step 1.5")
        rename = Path.rename

        def interrupt(path, target):
            result = rename(path, target)
            job.cancel.set()
            return result

        with patch.object(Path, "rename", interrupt):
            job.run()
        self.assertEqual(len(list(self.base.iterdir())), 6)

    def test_link(self):
        path = self.base / "flash"
        path.rename(self.root / "outside")
        path.symlink_to(self.root / "outside")
        self.assertNotIn("Flash", [p["label"] for p in choices(self.root)])

    def test_api_blocks_active_and_paused_sessions(self):
        import json
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        import flash_native

        worker = flash_native.Flash(self.root)
        app = FastAPI()
        sid = "a" * 32
        with (
            patch.object(flash_native, "worker", worker),
            patch.object(flash_native, "RemovalJob") as removal,
        ):
            app.include_router(flash_native.router(self.root, float, None, None))
            client = TestClient(app)
            route = "/api/music/flash/models/trash"
            payload = {"token": self.job("Flash").token}
            worker.sessions.add(sid)
            self.assertEqual(client.post(route, json=payload).status_code, 409)
            worker.sessions.clear()
            folder = self.root / "outputs/versions" / sid
            folder.mkdir(parents=True)
            checkpoint = "compute-ab.npz"
            (folder / checkpoint).touch()
            (folder / "session.json").write_text(
                json.dumps(
                    dict(id=sid, options={}, status="paused", checkpoint=checkpoint)
                )
            )
            response = client.post(route, json=payload)
            self.assertEqual(response.status_code, 409, response.text)
            self.assertIn("暂停", response.text)
            removal.assert_not_called()

    def test_stale_download_only(self):
        import os
        import time

        parts = []
        for key in ["flash", "sft"]:
            part = self.base / f"{key}.{hashlib.sha256(key.encode()).hexdigest()}.part"
            part.write_bytes(b"partial")
            parts.append(part)
        old = time.time() - 8 * 86400
        os.utime(parts[0], (old, old))
        job = self.job("Stale downloads")
        job.run()
        self.assertEqual(job.progress["stage"], "removed", job.error)
        self.assertFalse(parts[0].exists())
        self.assertTrue(parts[1].exists())

    def test_recover_interruption(self):
        import json
        from native_lifecycle import recover_moves, RestoreJob

        dest = self.trash / "Sonora-Native-qa"
        dest.mkdir()
        (self.base / "sft").rename(dest / "sft")
        journal = self.root / (dest.name + ".pending")
        journal.write_text(
            json.dumps(
                dict(
                    base=str(self.base.resolve()),
                    files=["sft", "flash", "../unrelated"],
                )
            )
        )
        token, _, rows = recover_moves(self.root, self.trash)[0]
        self.assertEqual(len(rows), 1)
        job = RestoreJob(self.root, token, self.trash)
        job.run()
        self.assertEqual(job.progress["stage"], "restored", job.error)
        self.assertEqual((self.base / "sft").read_bytes(), b"sft")
        self.assertFalse(journal.exists())

    def test_repair_downloads_only_invalid(self):
        from native_lifecycle import RepairJob
        from unittest.mock import Mock

        recipe = Mock()
        rows = [
            (k, len(k), hashlib.sha256(k.encode()).hexdigest())
            for k in ("flash", "sft", "missing")
        ]
        recipe.files.return_value = rows
        recipe.sources.return_value = [(*r, "fixture") for r in rows]
        (self.base / "sft").write_bytes(b"bad")

        def fetch(url, target, *args):
            target.write_bytes(target.name.encode())

        with patch("model_download.download", side_effect=fetch) as download:
            job = RepairJob(self.root, recipe)
            job.run()
            self.assertEqual(job.progress["stage"], "verified", job.error)
            self.assertEqual(
                [c.args[1].name for c in download.call_args_list], ["sft", "missing"]
            )

    def test_alternate_component_must_be_intact(self):
        rows = []
        for key in ["4B", "0.6B", "turbo"]:
            raw = key.encode()
            (self.base / key).write_bytes(raw)
            rows.append((key, key, len(raw), hashlib.sha256(raw).hexdigest()))
        with patch("native_lifecycle.entries", return_value=rows):
            (self.base / "4B").write_bytes(b"xx")
            job = self.job("Step 0.6B")
            job.run()
            self.assertIn("替代", job.error)
            self.assertTrue((self.base / "0.6B").exists())
            (self.base / "4B").write_bytes(b"4B")
            job = self.job("Step 0.6B")
            job.run()
            self.assertEqual(job.progress["stage"], "removed", job.error)
            self.assertNotIn("Step 4B", [item["label"] for item in choices(self.root)])
