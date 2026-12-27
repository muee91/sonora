import unittest
from unittest.mock import patch, Mock

from fastapi import HTTPException
from pydantic import ValidationError

from ace_native import StepRecipe, step_payload
from flash_native import Composition, Launch, Flash


class StepTests(unittest.TestCase):
    def test_exact_checkpoint_needs_matching_condition_and_complete_prefix(self):
        from types import SimpleNamespace
        from scripts.flash.step_edit import Prefix, decoder_key

        session = SimpleNamespace(options=dict(seed=42), state=dict(
            metadata=dict(duration=50, caption="piano"), lyrics="verse"))
        key = decoder_key(session)
        saved = Prefix(key, (1, 2, 3), (), None, None, 0)
        self.assertTrue(saved.matches(key, [1, 2, 3, 5], 28800))
        self.assertFalse(saved.matches(key, [1, 2, 3, 5], 28799))
        self.assertFalse(saved.matches(key, [1, 2, 0, 5], 28800))
        self.assertFalse(saved.matches(key, [1, 2, 3], 28800))
        for obj, field, value in [(session.options, "seed", 7),
                                  (session.state["metadata"], "duration", 60),
                                  (session.state["metadata"], "caption", "bass"),
                                  (session.state, "lyrics", "chorus")]:
            with patch.dict(obj, {field: value}):
                self.assertFalse(saved.matches(decoder_key(session), [1, 2, 3, 5], 28800))

    def test_mlx_device_policy(self):
        from ace_native import mlx_budget, flash_parallelism, environment
        from pathlib import Path

        for gib, limits, parallel in [(16, (768, 512), 1), (24, (1536, 1024), 2),
                                      (32, (2048, 2048), 4), (0, (2048, 2048), 4)]:
            with patch("ace_native.physical_gib", return_value=gib):
                self.assertEqual(mlx_budget(gib), limits)
                self.assertEqual(flash_parallelism(), parallel)
                env = environment(Path("/example"))
                self.assertEqual(int(env["ACEMUSIC_MLX_CACHE_LIMIT_MB"]), limits[0])
                self.assertEqual(int(env["ACEMUSIC_MLX_LM_CACHE_LIMIT_MB"]), limits[1])

    def test_memory_sample_is_scoped_to_resident_worker(self):
        worker = Flash()
        stats = dict(active=3000, cache=0, peak=4053)
        events = [dict(mlx_memory_mib=stats)]
        worker.sessions.add("current")
        worker.observe_memory("old", events)
        self.assertIsNone(worker.memory)
        worker.observe_memory("current", events)
        worker.observe_memory("current", [dict(mlx_memory_mib=dict(stats, peak=-1))])
        self.assertEqual(worker.memory, stats)
        worker.close()
        self.assertIsNone(worker.memory)

    def test_local_decode_is_opt_in_and_patch_aligned(self):
        from scripts.flash.step_edit import local_origin

        self.assertEqual(local_origin(dict(start=540)), 0)
        for start, expected in [(0, 0), (21.9, 0), (22, 2), (43.5, 22), (599, 578)]:
            self.assertEqual(local_origin(dict(start=start, local_decode=True)), expected)
        payload = step_payload(Composition(step={}, caption="jazz", source_song_url="/test.wav",
                               edit=dict(kind="extend", start=42, local_decode=True)))
        self.assertTrue(payload["edit"]["local_decode"])

    def test_close_clears_stale_engine_and_reference_state(self):
        service = Flash()
        service.references["old"] = "temporary"
        service.sessions.add("old")
        service.options = Launch(step=StepRecipe())
        service.editable = True
        service.close()
        self.assertFalse(service.references or service.sessions or service.editable)
        self.assertIsNone(service.options)

    def test_extension_encodes_only_prefix_tiles_with_context(self):
        from types import SimpleNamespace
        from scripts.flash.step_edit import edit_codes

        options = dict(duration=600, edit=dict(kind="extend", start=11.5))
        session = SimpleNamespace(options=options, directory=None, cancelled=None)
        encode = Mock(return_value=list(range(105)))
        codes = edit_codes(session, None, "mlx", encode)
        self.assertEqual(encode.call_args.args[0].options["duration"], 21)
        self.assertEqual(options["duration"], 600)
        self.assertEqual(len(codes), 3000)
        self.assertEqual(codes[:57], list(range(57)))
        fallback = Mock(side_effect=[ValueError("Silent or invalid reference audio"), [1] * 3000])
        self.assertEqual(len(edit_codes(session, None, "mlx", fallback)), 3000)
        self.assertIsNone(session.cover_latent)

    def test_custom_edit_fade(self):
        import numpy as np
        from scripts.flash.step_edit import blend
        from flash_native import StepEdit

        with self.assertRaises(ValidationError):
            StepEdit(kind="extend", start=1, fade_ms=-1)
        src = np.ones((48000, 2), dtype=np.float32)
        generated = np.zeros_like(src)
        result = blend(src, 0, generated, 1000, 45000, 20)
        self.assertAlmostEqual(result[1480, 0], 0.5)
        self.assertAlmostEqual(result[44519, 0], 0.5)
        np.testing.assert_array_equal(result[:1000], src[:1000])
        np.testing.assert_array_equal(result[45000:], src[45000:])
        np.testing.assert_array_equal(result[1960:44040], generated[1960:44040])

    def test_step_status_is_scoped_to_recipe(self):
        from model_download import ModelJob

        service = Flash()
        recipe = StepRecipe(lm="0.6B")
        service.job = ModelJob(service.root, recipe)
        service.job.cancel.set()
        state = service.installation()
        self.assertTrue(state["stepTask"]["paused"])
        self.assertIsNone(state["download"])
        self.assertEqual(state["stepTask"]["recipe"], recipe.model_dump())
        service.job.error = "download failed"
        state = service.installation()
        self.assertEqual(state["error"], "")
        self.assertEqual(state["stepTask"]["error"], "download failed")

    def test_command(self):
        for lm in ("0.6B", "4B"):
            for dit in ("turbo", "sft", "xl-turbo", "xl-sft"):
                recipe = StepRecipe(lm=lm, dit=dit)
                self.assertEqual(
                    recipe.flags()[-8:-2],
                    ["--model", "ace-step-1.5", "--step-lm", lm, "--step-dit", dit],
                )
        with self.assertRaises(ValidationError):
            StepRecipe(lm="1.7B")

    def test_vae_recipes(self):
        self.assertEqual(StepRecipe().vae, "official")
        for lm in ("0.6B", "4B"):
            for dit in ("turbo", "sft", "xl-turbo", "xl-sft"):
                for vae in ("official", "scragvae"):
                    recipe = StepRecipe(lm=lm, dit=dit, vae=vae)
                    self.assertEqual(recipe.flags()[-2:], ["--step-vae", vae])
                    files = [r for r in recipe.sources() if "vae/" in r[0]]
                    self.assertEqual(len(files), 2)
                    self.assertEqual(
                        sum(r[1] for r in files),
                        674822281 if vae == "scragvae" else 337431813,
                    )
                    if vae == "scragvae":
                        self.assertTrue(
                            all(
                                "/scragnog/Ace-Step-1.5-ScragVAE/" in r[-1]
                                for r in files
                            )
                        )
        with self.assertRaises(ValidationError):
            StepRecipe(vae="unknown")

    def test_options(self):
        song = Composition(caption="jazz", step={}, duration=600, seed=0)
        self.assertEqual(
            step_payload(song),
            dict(
                caption="jazz", lyrics="", duration=600, seed=0, batch=1, streaming=True
            ),
        )
        for change in (
            dict(duration=9),
            dict(duration=30.5),
            dict(abc=True),
            dict(score="abc"),
            dict(music=False),
        ):
            with self.assertRaises(HTTPException):
                step_payload(Composition(caption="jazz", **change))

    def test_missing_recipe_does_not_evict_flash(self):
        service = Flash()
        service.process = Mock()
        service.process.poll.return_value = None
        service.options = Launch()
        with (
            patch("pathlib.Path.is_file", return_value=True),
            patch.object(StepRecipe, "inspect", return_value={"ready": False}),
            self.assertRaises(HTTPException),
        ):
            service.start(Launch(step={}))
        service.process.terminate.assert_not_called()

    def test_partial_download_not_ready_even_when_all_bytes_arrived(self):
        import tempfile
        from pathlib import Path
        from ace_native import inventory

        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "flash").touch()
            self.assertEqual(StepRecipe().inspect(root)["remaining"], 19947675968)
            files = {k: [[k, 2, "digest"]] for k in inventory()}
            with patch("ace_native.inventory", return_value=files):
                models = root / "models"
                models.mkdir()
                for key in ["shared", "4B", "official-vae"]:
                    (models / key).write_bytes(b"ok")
                part = models / "xl-sft.digest.part"
                part.write_bytes(b"bad")
                self.assertEqual(
                    StepRecipe().inspect(root),
                    dict(ready=False, remaining=2, partial=0),
                )
                part.write_bytes(b"o")
                self.assertEqual(
                    StepRecipe().inspect(root),
                    dict(ready=False, remaining=1, partial=1),
                )
                part.write_bytes(b"ok")
                self.assertEqual(
                    StepRecipe().inspect(root),
                    dict(ready=False, remaining=0, partial=2),
                )
                part.rename(models / "xl-sft")
                self.assertTrue(StepRecipe().inspect(root)["ready"])
                self.assertEqual(StepRecipe(lm="0.6B").inspect(root)["remaining"], 2)

    def test_admission_blocks_cross_engine_jobs_and_recovers(self):
        from song_dispatch import SongDispatch

        dispatcher = SongDispatch()
        native = Mock()
        with dispatcher.admission(), self.assertRaises(HTTPException):
            dispatcher.run_audio_cpp(native, lambda: None)
        native.require_idle.assert_not_called()
        native.require_idle.side_effect = HTTPException(409, "busy")
        with self.assertRaises(HTTPException):
            dispatcher.run_audio_cpp(native, lambda: None)
        native.require_idle.side_effect = None

        def render():
            with self.assertRaises(HTTPException):
                with dispatcher.admission():
                    self.fail("admitted a concurrent task")
            return "done"

        self.assertEqual(dispatcher.run_audio_cpp(native, render), "done")


class OfflineVerification(unittest.TestCase):
    def test_renamed_duplicate_corrupt_and_partial(self):
        import tempfile
        from pathlib import Path
        from scripts.dev.flash.verify_step import match_files

        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "renamed").write_bytes(b"hello")
            (root / "wrong").write_bytes(b"abd")
            (root / "unfinished.part").write_bytes(b"abc")
            git = "b6fc4c620b67d95f953a5c1c1230aaab5db5a1b0"
            sha = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
            rows = [("a/config", 5, git), ("b/config", 5, git), ("weights", 3, sha)]
            found, missing = match_files([root], rows)
            self.assertEqual(set(found), {"a/config", "b/config"})
            self.assertEqual(missing, ["weights"])
            (root / "wrong").write_bytes(b"abc")
            self.assertFalse(match_files([root], rows)[1])

    def test_pinned_sources(self):
        for dit in ("sft", "turbo", "xl-sft", "xl-turbo"):
            for lm in ("4B", "0.6B"):
                recipe = StepRecipe(dit=dit, lm=lm)
                rows = list(recipe.sources())
                self.assertEqual(
                    [row[:3] for row in rows], [tuple(row) for row in recipe.files()]
                )
                for *_, url in rows:
                    self.assertRegex(
                        url,
                        r"^https://huggingface\.co/ACE-Music/[^/]+/resolve/[0-9a-f]{40}/",
                    )


class StepCoverTests(unittest.TestCase):
    def setUp(self):
        import tempfile
        from pathlib import Path

        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.source = self.root / "source.wav"
        self.source.write_bytes(b"fixture")
        self.service = Flash(self.root)
        self.key = "a" * 32
        self.service.request = Mock()

    def test_native_cache_never_owns_parent(self):
        from flash_native import wav_digest, attach_codes

        root = self.root.resolve()
        versions = root / "outputs/versions"
        parent = versions / ("d" * 32)
        upload = versions / self.key
        parent.mkdir(parents=True)
        upload.mkdir()
        song = root / f"flash_{parent.name}.wav"
        song.write_bytes(b"original")
        (parent / "sonora.sha256").write_text(wav_digest(song))
        self.service.root = root
        self.service.editable = True

        def request(route, **kwargs):
            if route == "library/upload":
                kwargs["audio"].read()
                return {"id": self.key}
            return {"id": "b" * 32}

        self.service.request.side_effect = request
        self.service.create_cover({}, song, 12)
        marker = upload / "sonora-source"
        self.assertEqual(marker.read_text(), parent.name)
        self.service.finish("b" * 32)
        self.assertEqual(self.service.request.call_args.kwargs["body"]["id"], self.key)
        marker.unlink()
        song.write_bytes(b"modified")
        attach_codes(root, song, self.key, wav_digest(song))
        self.assertFalse(marker.exists())

    def test_cached_codes_fallback_and_extension(self):
        import json
        from scripts.flash.step_edit import cached_codes

        cover = Mock()
        parent = self.root / ("d" * 32)
        parent.mkdir()
        original = parent / "audio.f32"
        original.write_bytes(self.source.read_bytes())
        cover.source_path.return_value = original
        cover.source_seconds.return_value = 12
        (self.root / "sonora-source").write_text(parent.name)
        options = dict(duration=600, edit=dict(kind="extend"))
        self.assertIsNone(cached_codes(self.source, options, cover))
        meta = dict(
            id=parent.name,
            status="complete",
            options=dict(model="ace-step-1.5"),
            checkpoint="compute-" + "e" * 32 + ".npz",
        )
        (parent / "session.json").write_text(json.dumps(meta))
        cover.saved_codes.side_effect = [
            FileNotFoundError(),
            ValueError(),
            [7] * 60,
            [7] * 60,
        ]
        self.assertIsNone(cached_codes(self.source, options, cover))
        self.assertIsNone(cached_codes(self.source, options, cover))
        self.assertIsNone(cached_codes(self.source, dict(duration=13), cover))
        self.assertEqual(
            cached_codes(self.source, options, cover), [7] * 60 + [0] * 2940
        )

    def test_batch_keeps_reference_until_last_terminal_session(self):
        first, second = "b" * 32, "c" * 32
        request = self.service.request
        request.side_effect = [
            {"id": self.key},
            {"id": first, "batch": [first, second]},
            {},
        ]
        self.service.create_cover({"batch": 2}, self.source, 12)
        self.assertEqual(request.call_args.kwargs["body"]["reference_id"], self.key)
        self.service.finish(second)
        self.service.finish(second)
        self.assertEqual(request.call_count, 2)
        self.service.finish(first)
        request.assert_called_with(
            "library", post=True, body={"action": "delete_song", "id": self.key}
        )
        self.assertTrue(self.source.exists())

    def test_rejected_submission_removes_only_temporary_upload(self):
        request = self.service.request
        request.side_effect = [{"id": self.key}, HTTPException(422, "invalid"), {}]
        with self.assertRaises(HTTPException):
            self.service.create_cover({}, self.source, 12)
        request.assert_called_with(
            "library", post=True, body={"action": "delete_song", "id": self.key}
        )
        self.assertTrue(self.source.exists())

    def test_invalid_length_rejected_before_upload(self):
        for duration in [0, -1, 601, float("nan"), 11]:
            with self.assertRaises(HTTPException):
                self.service.create_cover({"duration": 12}, self.source, duration)
        self.service.request.assert_not_called()

    def test_idle_cleanup_preserves_paused_batch_member(self):
        first, second = "b" * 32, "c" * 32
        self.service.sessions.update([first, second])
        self.service.references.update({first: self.key, second: self.key})
        states = {first: "stopped", second: "paused"}

        def respond(path, **kwargs):
            if path == "library":
                return {}
            return {"status": states[path.split("/")[-1]]}

        self.service.request.side_effect = respond
        self.service.collect_finished()
        self.assertEqual(self.service.references, {second: self.key})
        states[second] = "failed"
        self.service.collect_finished()
        self.assertEqual(self.service.references, {})
        self.service.request.assert_called_with(
            "library", post=True, body={"action": "delete_song", "id": self.key}
        )

    def test_edit_boundaries_and_runtime_gate(self):
        cases = [
            (dict(kind="repaint", start=4, end=4), 12),
            (dict(kind="repaint", start=5, end=13), 12),
            (dict(kind="repaint", start=4), 12),
            (dict(kind="extend", start=12), 12),
            (dict(kind="extend", start=13), 16),
            (dict(kind="extend", start=5, end=9), 16),
            (dict(kind="extend", start=0), 16),
        ]
        with self.assertRaises(HTTPException) as error:
            self.service.create_cover(
                dict(edit=dict(kind="extend", start=10), duration=16), self.source, 12
            )
        self.assertEqual(error.exception.status_code, 409)
        self.service.editable = True
        for edit, target in cases:
            with self.subTest(edit=edit), self.assertRaises(HTTPException) as error:
                self.service.create_cover(
                    dict(edit=edit, duration=target), self.source, 12
                )
            self.assertEqual(error.exception.status_code, 422)
        self.service.request.assert_not_called()

    def test_edit_payload_keeps_reference_path_private(self):
        for kind in ("extend", "repaint"):
            edit = dict(kind=kind, start=4)
            if kind == "repaint":
                edit["end"] = 8
            song = Composition(
                step={},
                caption="jazz",
                source_song_url="/workspace_audio/songs/test.wav",
                edit=edit,
            )
            payload = step_payload(song)
            self.assertEqual(payload["edit"], edit)
            self.assertNotIn("source_song_url", payload)

    def test_repaint_boundaries_are_independent_of_packet_sizes(self):
        import numpy as np
        from scripts.flash.step_edit import blend

        src = np.ones((30000, 2), dtype=np.float32)
        generated = -src
        expected = blend(src, 0, generated, 4000, 25000)
        actual = np.concatenate(
            [
                blend(src, offset, generated[offset : offset + 1000], 4000, 25000)
                for offset in range(0, len(src), 1000)
            ]
        )
        np.testing.assert_array_equal(actual, expected)
        np.testing.assert_array_equal(actual[:4000], src[:4000])
        np.testing.assert_array_equal(actual[25000:], src[25000:])
        np.testing.assert_array_equal(actual[9000:20000], generated[9000:20000])

    def test_eof_extension_fades_across_packet_boundary(self):
        import numpy as np
        from scripts.flash.step_edit import blend

        source = np.ones((1200, 2), dtype=np.float32)
        generated = np.zeros((3000, 2), dtype=np.float32)
        whole = blend(source, 0, generated, 1200)
        packets = np.concatenate(
            [
                blend(source, off, generated[off : off + 100], 1200)
                for off in range(0, 3000, 100)
            ]
        )
        np.testing.assert_array_equal(whole, packets)
        np.testing.assert_array_equal(packets[:1200], source)
        self.assertEqual(packets[1200, 0], 1)
        self.assertEqual(packets[1680, 0], 0)
