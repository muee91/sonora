from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

from fastapi import HTTPException

from flash_native import Flash
from native_install import FlashRecipe, NativeInstall, resource
from song_dispatch import SongDispatch


class NativeInstallTests(unittest.TestCase):
    def test_manifest(self):
        files = list(FlashRecipe().sources())
        self.assertEqual(len(files), 19)
        for name, size, digest, url in files:
            self.assertTrue(url.endswith("/" + name))
            self.assertRegex(url, "/resolve/[0-9a-f]{40}/")
            self.assertIn(len(digest), (40, 64))
            self.assertGreater(size, 0)

    def test_frozen_resource_and_corrupt_archive(self):
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch("sys.frozen", True, create=True),
            patch("sys.executable", str(Path(tmp) / "MacOS/sonora-backend")),
        ):
            self.assertEqual(
                resource(), Path(tmp) / "Resources/resources/ace-native.tar.gz"
            )
            resource().parent.mkdir(parents=True)
            resource().write_bytes(b"bad")
            worker = Flash(Path(tmp))
            worker.job = NativeInstall(worker.root, Mock())
            with patch.object(Path, "read_text", return_value="0" * 64):
                worker.job.run()
            self.assertIn("校验失败", worker.installation()["error"])
            self.assertIsNone(worker.installation()["stepTask"])
            self.assertFalse((worker.root / "flash").exists())

    def test_output_alias_and_port_conflict(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "alias").symlink_to(root, target_is_directory=True)
            worker = Flash(root)
            worker.request = Mock(return_value={"out": str(root / "alias/outputs")})
            worker.check()
            worker.request.return_value = {"out": str(root / "another")}
            with self.assertRaises(HTTPException):
                worker.check()

    def test_eviction_does_not_interrupt_launch_or_leak_after_exception(self):
        dispatch = SongDispatch()
        with (
            dispatch.admission(),
            self.assertRaises(HTTPException),
            dispatch.eviction(),
        ):
            self.fail()

        def render():
            with dispatch.eviction():
                raise RuntimeError("interrupted")

        with self.assertRaises(RuntimeError):
            dispatch.run_audio_cpp(Mock(), render)
        with (
            dispatch.admission(),
            self.assertRaises(HTTPException),
            dispatch.eviction(),
        ):
            self.fail()

    def test_repair_rollback_preserves_previous_runtime_and_user_files(self):
        from native_install import RUNTIME, publish

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            stage = root / "stage"
            for folder in (stage, root):
                (folder / RUNTIME).mkdir(parents=True)
                (folder / RUNTIME / "ready").write_text(folder.name)
                (folder / "flash").write_text(folder.name)
                (folder / "examples.json").write_text(folder.name)
                (folder / "LICENSE-ACE-Music").write_text(folder.name)
            (root / "outputs").mkdir()
            (root / "outputs/song").write_text("keep")
            with self.assertRaises(FileNotFoundError):
                publish(stage, root)
            self.assertEqual((root / "flash").read_text(), root.name)
            self.assertEqual((root / RUNTIME / "ready").read_text(), root.name)
            self.assertEqual((root / "outputs/song").read_text(), "keep")

    def test_interrupted_repair_recovers_intent(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / ".native-pending").write_text("repair")
            status = Flash(root).installation()
            self.assertFalse(status["installing"])
            self.assertTrue(status["nativeTask"]["paused"])
            self.assertTrue(status["nativeTask"]["repair"])

    def test_wrong_task_cannot_be_cancelled_from_song_view(self):
        import server

        with (
            patch.object(
                server.addon_manager,
                "get_task_status",
                return_value={"active": True, "task_type": "asr"},
            ),
            patch.object(server.addon_manager, "cancel_active_task") as cancel,
        ):
            self.assertFalse(server.api_addons_task_cancel("song")["cancelled"])
            cancel.assert_not_called()

    def test_inference_snapshot(self):
        import server

        status = server.inference_status()
        for engine in ("flash", "addons", "breeze", "sfx"):
            self.assertIn("rssMiB", status[engine])
            self.assertIn("busy", status[engine])

    def test_selective_install_and_resume_without_flash(self):
        from ace_native import StepRecipe, YueRecipe
        from native_install import RuntimeOnly, maintenance_state
        from model_download import ModelJob

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for recipe in (
                StepRecipe(lm="0.6B", dit="turbo"),
                YueRecipe(model="yue2"),
                RuntimeOnly(),
            ):
                self.assertNotIn("flash", recipe.components())
                job = NativeInstall(root, Mock(), recipe=recipe)
                with (
                    patch.object(job, "_runtime"),
                    patch.object(
                        ModelJob, "_run_files", side_effect=OSError("interrupted")
                    ),
                ):
                    job.run()
                self.assertEqual(maintenance_state(root)["recipe"], recipe.model_dump())
                self.assertFalse((root / "models/dit").exists())

    def test_recover_killed_publish(self):
        from native_install import recover_stage

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            stage = root / ".sonora-runtime-stage"
            (stage / "previous").mkdir(parents=True)
            (stage / ".publishing").touch()
            (stage / "previous/flash").write_text("old")
            (root / "flash").write_text("new")
            (root / "models").mkdir()
            recover_stage(stage, root)
            self.assertEqual((root / "flash").read_text(), "old")
            self.assertTrue((root / "models").is_dir())

    def test_async_switch_failure(self):
        from flash_native import Launch

        worker = Flash()
        worker.running = Mock(return_value=True)
        worker.request = Mock(return_value={"readiness": "failed"})
        previous = Launch(yue2=True)
        worker.fallback = previous
        worker.close = Mock()
        worker._launch = Mock()
        self.assertEqual(worker.poll_engine()["readiness"], "failed")
        worker._launch.assert_called_once_with(previous)

    def test_edit_damage_preserves_source(self):
        import io
        import numpy as np
        from flash_native import write_edit_wav

        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "audio.f32"
            frames = np.zeros((50000, 2), dtype="<f4")
            frames[47990:48010, 0] = np.nan
            frames.tofile(path)
            write_edit_wav(path, io.BytesIO())
            self.assertEqual(path.read_bytes(), frames.tobytes())
            frames[:4801, 1] = np.inf
            frames.tofile(path)
            with self.assertRaises(HTTPException):
                write_edit_wav(path, io.BytesIO())
