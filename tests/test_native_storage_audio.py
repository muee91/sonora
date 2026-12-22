from pathlib import Path
from unittest import TestCase
from unittest.mock import patch
import hashlib
import tempfile
import wave
import numpy as np
from fastapi import HTTPException
from native_audio import preview, validate_wav
from native_storage import StorageJob, location, summary


class NativeTests(TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.src = self.root / "models"
        self.dst = self.root / "destination"
        self.src.mkdir()
        self.dst.mkdir()
        (self.src / "a").write_bytes(b"abc")
        (self.src / "custom").write_bytes(b"keep")
        row = ["a", 3, hashlib.sha256(b"abc").hexdigest()]
        mock = patch(
            "ace_native.inventory", return_value={"shared": [row], "again": [row]}
        )
        mock.start()
        self.addCleanup(mock.stop)

    def test_move(self):
        job = StorageJob(self.root, self.dst, True)
        job.run()
        self.assertFalse(job.error)
        self.assertEqual(location(self.root), self.dst)
        self.assertEqual(summary(self.root)["bytes"], 3)
        self.assertTrue((self.src / "a").exists())
        self.assertFalse((self.dst / "custom").exists())

    def test_reuse_and_offline(self):
        (self.dst / "a").write_bytes(b"abc")
        StorageJob(self.root, self.dst, False).run()
        self.dst.rename(self.root / "gone")
        self.assertTrue(summary(self.root)["offline"])

    def test_conflict(self):
        (self.dst / "a").write_bytes(b"bad")
        job = StorageJob(self.root, self.dst, True)
        job.run()
        self.assertTrue(job.error)
        self.assertEqual(location(self.root), self.src)
        self.assertEqual((self.dst / "a").read_bytes(), b"bad")

    def test_cancel(self):
        job = StorageJob(self.root, self.dst, True)
        job.cancel.set()
        job.run()
        self.assertEqual(location(self.root), self.src)

    def test_gaps(self):
        a = np.ones((12000, 2), dtype="<f4")
        a[1:4801, 0] = np.inf
        a[6000:10800, 0] = np.nan
        a[4500, 1] = 33
        result = preview(a.tobytes(), 48000, 60000)
        self.assertTrue((np.frombuffer(result, dtype="<f4") == 1).all())
        a[4801, 0] = 33
        with self.assertRaises(HTTPException) as ctx:
            preview(a.tobytes(), 48000, 60000)
        self.assertIn("1.0000", ctx.exception.detail)
        with self.assertRaises(HTTPException):
            preview(b"", 0, 1)

    def test_truncated(self):
        path = self.root / "sample.wav"
        with wave.open(str(path), "wb") as f:
            f.setparams((2, 3, 48000, 0, "NONE", "not compressed"))
            f.writeframes(bytes(600))
        validate_wav(path)
        path.write_bytes(path.read_bytes()[:-1])
        with self.assertRaises(HTTPException):
            validate_wav(path)

    def test_move_falls_back_when_hardlink_unsupported(self):
        import errno

        with patch("native_storage.os.link", side_effect=OSError(errno.ENOTSUP, "Operation not supported")):
            job = StorageJob(self.root, self.dst, True)
            job.run()
        self.assertFalse(job.error)
        self.assertEqual(location(self.root), self.dst)
        self.assertEqual((self.dst / "a").read_bytes(), b"abc")
