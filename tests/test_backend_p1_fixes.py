import os
import unittest
from unittest.mock import Mock, patch

from fastapi import HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError

import flash_native
import server
from ace_native import step_payload, yue_payload
from flash_native import Composition


class BackendP1ValidationTests(unittest.TestCase):
    def _client(self):
        return TestClient(server.app)

    def _assert_422(self, payload, model):
        with patch.object(server.addon_manager, "resolve_effective_song_model", return_value=model):
            res = self._client().post("/api/music/song", json=payload)
        self.assertEqual(res.status_code, 422, res.text)
        return res

    def test_ace_music_rejects_silently_dropped_fields(self):
        base = {"lyrics": "[verse]\nhello", "style_prompt": "warm piano ballad"}
        self._assert_422({**base, "bpm": 90}, "ace_music")
        self._assert_422({**base, "keyscale": "C major"}, "ace_music")
        self._assert_422({**base, "timesignature": "4"}, "ace_music")
        self._assert_422({**base, "route": "cover"}, "ace_music")
        self._assert_422({**base, "source_song_url": "/workspace_audio/songs/nope.wav"}, "ace_music")
        self._assert_422({**base, "abc_score": "X:1\nK:C\nC|"}, "ace_music")
        self._assert_422({**base, "stop_after": "abc"}, "ace_music")
        self._assert_422({**base, "negative_prompt": "noise"}, "ace_music")
        self._assert_422({**base, "lora_path": "/tmp/a.safetensors"}, "ace_music")
        self._assert_422({**base, "reference_voice_audio_url": "/workspace_audio/songs/nope.wav"}, "ace_music")
        self._assert_422({**base, "sampler_mode": "heun"}, "ace_music")
        self._assert_422({**base, "temperature": 1.2}, "ace_music")
        self._assert_422({**base, "retake_seed": 12}, "ace_music")

    def test_yue2_rejects_audio_edit_fields_and_accepts_meta(self):
        base = {"lyrics": "[verse]\nhello", "style_prompt": "indie pop"}
        self._assert_422({**base, "route": "repaint"}, "yue2")
        self._assert_422({**base, "negative_prompt": "noise"}, "yue2")
        self._assert_422({**base, "lora_path": "/tmp/a.safetensors"}, "yue2")
        self._assert_422({**base, "generate_score": True}, "yue2")
        self._assert_422({**base, "sampler_mode": "euler"}, "yue2")

        captured = {}
        def fake_yue(**kwargs):
            captured.update(kwargs)
            return {"wav_bytes": b"RIFF", "sample_rate": 48000, "abc": ""}

        with (
            patch.object(server.addon_manager, "resolve_effective_song_model", return_value="yue2"),
            patch.object(server.addon_manager, "generate_song_yue2", side_effect=fake_yue),
            patch.object(server, "_measure_wav_loudness_metrics", return_value=None),
            patch.object(server, "normalize_wav_loudness"),
            patch.object(server, "_write_wav_metadata_inplace"),
            patch.object(server, "probe_duration", return_value=30.0),
            patch("audio_mastering.detect_and_guard_song_tail", return_value=(False, None)),
        ):
            res = self._client().post(
                "/api/music/song",
                json={**base, "model_id": "yue2", "bpm": 96, "keyscale": "C major", "timesignature": "4"},
            )
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(captured["style"], "indie pop, 96 BPM, C major, 4/4")
        out = server.SONGS_DIR / res.json()["audio_url"].split("/")[-1]
        out.unlink(missing_ok=True)

    def test_ace_step_keeps_lora_but_rejects_score_fields(self):
        base = {"lyrics": "[verse]\nhello", "style_prompt": "alt rock"}
        self._assert_422({**base, "generate_score": True}, "ace_step_xl_sft_q8dit")
        self._assert_422({**base, "abc_score": "X:1\nK:C\nC|"}, "ace_step_xl_sft_q8dit")
        self._assert_422({**base, "stop_after": "abc"}, "ace_step_xl_sft_q8dit")

        captured = {}
        def fake_step(**kwargs):
            captured.update(kwargs)
            return b"RIFF", 48000

        with (
            patch.object(server.addon_manager, "resolve_effective_song_model", return_value="ace_step_xl_sft_q8dit"),
            patch.object(server.addon_manager, "generate_song_ace_step", side_effect=fake_step),
            patch.object(server, "_measure_wav_loudness_metrics", return_value=None),
            patch.object(server, "normalize_wav_loudness"),
            patch.object(server, "_write_wav_metadata_inplace"),
            patch.object(server, "probe_duration", return_value=30.0),
            patch("audio_mastering.detect_and_guard_song_tail", return_value=(False, None)),
        ):
            res = self._client().post(
                "/api/music/song",
                json={**base, "model_id": "ace_step_xl_sft_q8dit", "lora_path": "/tmp/adapter", "lora_scale": 0.8},
            )
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(captured.get("lora_path"), "/tmp/adapter")
        out = server.SONGS_DIR / res.json()["audio_url"].split("/")[-1]
        out.unlink(missing_ok=True)

    def test_prompt_budget_422_for_ace_music_and_yue2(self):
        long_lyrics = "[verse]\n" + ("啊" * 5000)
        self._assert_422(
            {"lyrics": long_lyrics, "style_prompt": "indie pop"},
            "ace_music",
        )
        self._assert_422(
            {"lyrics": long_lyrics, "style_prompt": "indie pop", "bpm": 96, "keyscale": "C major", "timesignature": "4"},
            "yue2",
        )


class AiComposeBudgetTests(unittest.TestCase):
    def _compose(self, model_id, style_len=0, lyrics_text=None):
        captured = {}

        def fake_llm(user_prompt, sys_prompt, llm_config=None, json_schema=None):
            captured["sys_prompt"] = sys_prompt
            return {
                "title": "长夜",
                "style_prompt": "warm indie pop, guitar" + (", neon" * style_len),
                "lyrics": lyrics_text or ("[verse]\n" + ("夜的呼吸\n" * 900)),
                "bpm": 96,
                "keyscale": "C major",
                "timesignature": "4",
                "duration_sec": 180,
            }

        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}, clear=False),
            patch.object(server, "call_llm_json", side_effect=fake_llm),
        ):
            res = TestClient(server.app).post(
                "/api/music/song/ai-compose",
                json={"idea": "雨夜长歌", "language": "zh", "model_id": model_id},
            )
        self.assertEqual(res.status_code, 200, res.text)
        return res.json(), captured

    def test_ai_compose_trims_ace_music_and_yue2(self):
        out, _ = self._compose("ace_music")
        self.assertLessEqual(len(out["style_prompt"]) + len(out["lyrics"]), 4096)

        out_y, _ = self._compose("yue2")
        caption = server._song_caption_for_engine(
            "yue2",
            out_y["style_prompt"],
            bpm=out_y["bpm"],
            keyscale=out_y["keyscale"],
            timesignature=out_y["timesignature"],
        )
        self.assertLessEqual(len(caption) + len(out_y["lyrics"]), 4096)

    def test_fit_prompt_budget_handles_long_style(self):
        style, lyrics = server._fit_song_prompt_budget(
            "yue2", "jazz " * 800, "[verse]\n" + "la " * 3000, bpm=90, keyscale="C major", timesignature="4"
        )
        caption = server._song_caption_for_engine(
            "yue2", style, bpm=90, keyscale="C major", timesignature="4"
        )
        self.assertLessEqual(len(caption) + len(lyrics), 4096)


class CapabilityContractTests(unittest.TestCase):
    def test_engine_contracts_match_runtime(self):
        gguf_step_name, gguf_step = server._build_song_engine_prompt_context(
            "ace_step_xl_sft_q8dit", server.SONG_REGISTRY["ace_step_xl_sft_q8dit"], 600
        )
        self.assertIn("LoRA", gguf_step)
        self.assertNotIn("ABC score input, LoRA", gguf_step)
        self.assertIn("ACE-Step 1.5", gguf_step_name)
        self.assertIn("GGUF", gguf_step)

        _, mlx_step = server._build_song_engine_prompt_context(
            "ace_step_xl_sft_q8dit", {**server.SONG_REGISTRY["ace_step_xl_sft_q8dit"], "runtime": "native"}, 600
        )
        self.assertIn("Does NOT support ABC score input", mlx_step)
        self.assertNotIn("ABC score input, LoRA", mlx_step)
        self.assertIn("LoRA", mlx_step)

        _, flash_gguf = server._build_song_engine_prompt_context(
            "ace_music", server.SONG_REGISTRY["ace_music"], 600
        )
        self.assertIn("4096", flash_gguf)
        self.assertIn("does NOT support explicit bpm/keyscale/timesignature", flash_gguf)

        prompt = server._build_music_agent_system_prompt("test-status")
        self.assertIn("ACE-Step 1.5 GGUF does editing/re-voice and supports LoRA adapters", prompt)
        self.assertIn("Flash GGUF", prompt)

    def test_native_status_summary_is_safe(self):
        with patch.object(flash_native, "runtime_present", return_value=False):
            self.assertIn("Native MLX runtime=missing", server._native_engine_status_summary())
        with (
            patch.object(flash_native, "runtime_present", return_value=True),
            patch.object(flash_native.FlashRecipe, "inspect", return_value={"ready": True}),
            patch.object(flash_native.YueRecipe, "inspect", return_value={"ready": False}),
            patch.object(flash_native.StepRecipe, "inspect", return_value={"ready": False}),
        ):
            summary = server._native_engine_status_summary()
        self.assertIn("Flash MLX=ready", summary)
        self.assertIn("YuE2 MLX=missing", summary)


class NativeFlashControlTests(unittest.TestCase):
    def test_new_controls_validate_and_dump(self):
        song = Composition(
            caption="warm piano",
            lyrics="la la",
            max_duration=120,
            plan_caption="soft piano ballad",
            plan_caption_prompt=True,
            cfg_scale=7.5,
            redo=32,
            score_batch=8,
            score="X:1\nK:C\nC|",
            score_semitones=2,
            score_octaves=-1,
            sampling={"plan": {"temperature": 0.7, "top_k": 20}, "music": {"top_p": 0.9, "window": 30}},
            steps=100,
            sampler="euler50",
        )
        dump = song.model_dump(exclude_none=True)
        self.assertEqual(dump["steps"], 100)
        self.assertEqual(dump["sampler"], "euler50")
        self.assertEqual(dump["redo"], 32)
        self.assertEqual(dump["score_batch"], 8)
        self.assertEqual(dump["sampling"]["plan"]["top_k"], 20)
        self.assertEqual(dump["sampling"]["music"]["window"], 30)
        self.assertEqual(dump["plan_caption_prompt"], True)

        self.assertEqual(Composition(caption="x", steps=1, sampler="euler").steps, 1)
        with self.assertRaises(ValidationError):
            Composition(caption="x", steps=101)
        with self.assertRaises(ValidationError):
            Composition(caption="x", redo=24)
        with self.assertRaises(ValidationError):
            Composition(caption="x", score_semitones=2)
        with self.assertRaises(ValidationError):
            Composition(caption="x", plan_caption_prompt=True)
        for bad_sampling in (
            {"bad": {"temperature": 0.8}},
            {"music": {"top_k": 1.5}},
            {"music": {"temperature": 3}},
            {"music": {"unknown": 1}},
        ):
            with self.assertRaises(ValidationError):
                Composition(caption="x", sampling=bad_sampling)

    def test_flash_prompt_budget_and_plan_caption_strict(self):
        with self.assertRaises(ValidationError):
            Composition(caption="a" * 4096, lyrics="x")
        with self.assertRaises(ValidationError):
            Composition(caption="a" * 100, lyrics="x" * 3997)
        # Headings add 21 chars; strict plan_caption_prompt rejects 4097 and accepts 4096.
        with self.assertRaises(ValidationError):
            Composition(caption="a", plan_caption="p" * 100, plan_caption_prompt=True, lyrics="x" * 3976)
        ok = Composition(
            caption="a", plan_caption="p" * 100, plan_caption_prompt=True, lyrics="x" * 3975
        )
        self.assertTrue(ok.plan_caption_prompt)
        # Retake is exempt from the generation prompt budget.
        Composition(caption="a", retake="a" * 32, seconds=5, lyrics="x" * 5000)
        with self.assertRaises(ValidationError):
            Composition(caption="a", plan_caption="N/A")

    def test_step_yue_payloads_and_router_forward(self):
        with self.assertRaises(HTTPException) as ctx:
            step_payload(Composition(caption="jazz", step={}, cfg_scale=5))
        self.assertEqual(ctx.exception.status_code, 422)
        with self.assertRaises(HTTPException):
            yue_payload(Composition(caption="jazz", yue2=True, sampling={"music": {"temperature": 0.8}}))
        self.assertEqual(
            step_payload(Composition(caption="jazz", step={}, duration=30, max_duration=60))["max_duration"],
            60,
        )
        with self.assertRaises(HTTPException):
            step_payload(Composition(caption="jazz", step={}, max_duration=30.5))

        import tempfile
        from pathlib import Path
        from fastapi import FastAPI

        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        worker = flash_native.Flash(root)
        worker.check = Mock()
        sid = "b" * 32
        worker.request = Mock(return_value={"id": sid, "batch": [sid]})
        app = FastAPI()
        with patch.object(flash_native, "worker", worker):
            app.include_router(flash_native.router(root, float, Mock(), Mock()))
            client = TestClient(app)
            res = client.post(
                "/api/music/flash/sessions",
                json={
                    "caption": "warm piano",
                    "lyrics": "[verse]\nla",
                    "max_duration": 120,
                    "cfg_scale": 5,
                    "redo": 32,
                    "score_batch": 8,
                    "steps": 100,
                    "sampler": "euler50",
                    "sampling": {"plan": {"temperature": 0.7, "top_k": 20}},
                },
            )
        self.assertEqual(res.status_code, 200, res.text)
        sent = worker.request.call_args.kwargs["body"]
        self.assertEqual(sent["max_duration"], 120)
        self.assertEqual(sent["cfg_scale"], 5)
        self.assertEqual(sent["redo"], 32)
        self.assertEqual(sent["score_batch"], 8)
        self.assertEqual(sent["steps"], 100)
        self.assertEqual(sent["sampler"], "euler50")
        self.assertEqual(sent["sampling"], {"plan": {"temperature": 0.7, "top_k": 20}})


class Batch2CancelAndBoundsTests(unittest.TestCase):
    def test_addons_task_cancel_accepts_comma_separated_expected(self):
        client = TestClient(server.app)
        with (
            patch.object(
                server.addon_manager,
                "get_task_status",
                return_value={"active": True, "task_type": "separate"},
            ),
            patch.object(
                server.addon_manager,
                "cancel_active_task",
                return_value={"ok": True, "cancelled": True, "was_busy": True},
            ) as mock_cancel,
        ):
            r_miss = client.post("/api/local/addons/task-cancel?expected=score")
            self.assertEqual(r_miss.status_code, 200)
            self.assertFalse(r_miss.json()["cancelled"])
            mock_cancel.assert_not_called()

            r_hit = client.post("/api/local/addons/task-cancel?expected=cover,separate")
            self.assertEqual(r_hit.status_code, 200)
            self.assertTrue(r_hit.json()["cancelled"])
            mock_cancel.assert_called_once()

    def test_sfx_cancel_endpoint_cancels_active_mlx_or_addon(self):
        client = TestClient(server.app)
        with (
            patch.object(
                server.addon_manager,
                "get_task_status",
                return_value={"active": True, "task_type": "sfx"},
            ),
            patch.object(
                server.addon_manager,
                "cancel_active_task",
                return_value={"ok": True, "cancelled": True, "was_busy": True},
            ) as mock_addon_cancel,
            patch.object(server, "_sfx_is_apple_silicon", return_value=True),
            patch.object(server.sfx_manager, "is_busy", return_value=True),
            patch.object(server.sfx_manager, "unload", return_value={"ok": True}) as mock_unload,
        ):
            res = client.post("/api/local/sfx/cancel")
        self.assertEqual(res.status_code, 200, res.text)
        body = res.json()
        self.assertTrue(body["ok"])
        self.assertTrue(body["cancelled"])
        self.assertTrue(body["was_busy"])
        mock_addon_cancel.assert_called_once()
        mock_unload.assert_called_once_with(fast=True, force=True)

    def test_cover_vocal_gain_db_bounds_match_remix(self):
        from audiocpp_addons import AudioCppAddonManager
        self.assertIn("volume=9.00dB", AudioCppAddonManager.build_cover_mix_filter(9.0, vocal_polish=False))
        client = TestClient(server.app)
        # ±10 dB must be rejected with 400 (range is -9..9 dB).
        with patch.object(server.addon_manager, "is_installed", return_value=True):
            res = client.post(
                "/api/music/cover",
                data={
                    "source_song_url": "/demo_audio/casting/v01.wav",
                    "target_voice_id": "breeze_preset_01",
                    "vocal_gain_db": "10.0",
                },
            )
        self.assertEqual(res.status_code, 400)
        self.assertIn("-9 到 9 dB", res.text)


class ReleaseAuditP0P1RegressionTests(unittest.TestCase):
    def test_agent_run_native_song_releases_admission_validates_payload_and_normalizes(self):
        import tempfile
        import threading
        from pathlib import Path
        from types import SimpleNamespace
        from agent_server_backend import SonoraAgentBackend
        from song_dispatch import SongDispatch

        dispatch = SongDispatch()
        sid = "c" * 32
        observed = {"poll_admission_free": False, "finished": None, "normalized": False}
        worker = Mock()
        worker.lock = threading.RLock()
        worker.root = Path(tempfile.gettempdir())
        worker.options = None
        worker.sessions = set()
        worker.running.return_value = True
        worker.poll_engine.return_value = {"readiness": "ready"}
        worker.check = Mock()

        def fake_request(path, post=False, body=None):
            if path == "sessions" and post:
                observed["submit_body"] = body
                return {"id": sid, "status": "running"}
            if path == f"sessions/{sid}":
                # Eviction lock must succeed during polling (admission is NOT held).
                with dispatch.eviction():
                    observed["poll_admission_free"] = True
                return {"status": "complete"}
            raise AssertionError(f"unexpected path: {path}")

        worker.request.side_effect = fake_request
        worker.finish.side_effect = lambda s: observed.__setitem__("finished", s)

        def fake_save(s, folder, probe, normalize=None):
            self.assertIsNotNone(normalize)
            normalize(Path("/tmp/fake.wav"))
            return {"id": f"flash-{s}", "audioUrl": f"/workspace_audio/songs/flash_{s}.wav", "duration": 20.0}

        worker.save.side_effect = fake_save
        fake_fn = SimpleNamespace(
            worker=worker,
            Launch=flash_native.Launch,
            Composition=flash_native.Composition,
            step_payload=step_payload,
            yue_payload=yue_payload,
            StepRecipe=flash_native.StepRecipe,
        )
        fake_srv = SimpleNamespace(
            flash_native=fake_fn,
            song_dispatch=dispatch,
            SONGS_DIR=Path(tempfile.gettempdir()),
            SONG_TARGET_LUFS=-9.5,
            SONG_LIMIT_DB=-1.0,
            probe_duration=lambda _p: 20.0,
            normalize_wav_loudness=lambda p, target_lufs, limit_db, deess: observed.__setitem__(
                "normalized", (target_lufs, limit_db, deess)
            ),
        )
        backend = SonoraAgentBackend(fake_srv)
        with patch("agent_server_backend.time.sleep"):
            out = backend._run_native_song(
                "flash_native",
                {
                    "title": "Test Song",
                    "style_prompt": "warm acoustic",
                    "lyrics": "[verse]\nhello",
                    "instrumental": False,
                    "language": "zh",
                    "keyscale": "C major",
                    "timesignature": "4/4",
                    "duration_sec": 20,
                },
            )
        self.assertTrue(out["ok"])
        self.assertTrue(observed["poll_admission_free"])
        self.assertEqual(observed["finished"], sid)
        self.assertEqual(observed["normalized"], (-9.5, -1.0, False))
        self.assertEqual(observed["submit_body"]["keyscale"], "C major")
        self.assertEqual(observed["submit_body"]["timesignature"], 4)
        self.assertNotIn("key", observed["submit_body"])
        self.assertNotIn("title", observed["submit_body"])
        self.assertNotIn("instrumental", observed["submit_body"])

    def test_remote_capabilities_native_and_cancel_tts_shutdown(self):
        from remote_control import ServerBackendBridge, sanitize_remote_text

        bridge = ServerBackendBridge(server)
        self.assertNotIn("23861", sanitize_remote_text("worker port :23861 down"))
        assets_file = server.WORK_DIR / "assets" / "sample.wav"
        assets_file.parent.mkdir(parents=True, exist_ok=True)
        assets_file.write_bytes(b"RIFF")
        try:
            self.assertTrue(bridge.is_allowed_media_path(assets_file, "media"))
        finally:
            assets_file.unlink(missing_ok=True)

        fake_breeze = Mock()
        fake_breeze.is_busy.return_value = True
        fake_breeze.get_status.return_value = {"ready": False}
        fake_breeze.shutdown = Mock()
        del fake_breeze.cancel
        with (
            patch.object(server, "breeze_manager", fake_breeze),
            patch.object(server.addon_manager, "get_task_status", return_value={"active": False}),
        ):
            res = bridge.cancel_tts_task()
        self.assertTrue(res["cancelled"])
        self.assertTrue(res["was_busy"])
        fake_breeze.shutdown.assert_called_once_with(fast=True)

        with (
            patch.object(server.breeze_manager, "get_status", return_value={"ready": False}),
            patch.object(server.sfx_manager, "get_status", return_value={"ready": False}),
            patch.object(
                server.addon_manager,
                "get_status",
                return_value={
                    "song_ready": False,
                    "song_model": "ace_step",
                    "addons": [
                        {"id": "ace_step", "label_zh": "ACE-Step", "label_en": "ACE-Step", "ready": True},
                        {"id": "qwen3_asr", "label_zh": "ASR", "label_en": "ASR", "ready": True},
                    ],
                },
            ),
            patch.object(server.addon_manager, "is_installed", return_value=False),
            patch.object(bridge, "_native_song_models", return_value=[{"id": "flash_native", "label_zh": "Flash MLX", "label_en": "Flash MLX", "ready": True}]),
        ):
            caps = bridge.get_capabilities()
        self.assertTrue(caps["song"])
        self.assertEqual([m["id"] for m in caps["song_models"]], ["ace_step", "flash_native"])

    def test_paths_config_distinguishes_probe_error_from_zero_free(self):
        import tempfile
        from pathlib import Path
        import paths_config

        with tempfile.TemporaryDirectory() as td:
            src = Path(td) / "src"
            dst = Path(td) / "dst"
            src.mkdir()
            dst.mkdir()
            (src / "f.bin").write_bytes(b"hello")
            with patch.object(paths_config.shutil, "disk_usage", side_effect=OSError("boom")):
                self.assertIsNone(paths_config.disk_free_bytes(dst))
                cnt, _ = paths_config.copy_directory_verified(src, dst, label="测试目录")
                self.assertEqual(cnt, 1)
            with patch.object(paths_config, "disk_free_bytes", return_value=0):
                with self.assertRaises(ValueError):
                    paths_config.copy_directory_verified(src, dst, label="测试目录")

    def test_sfx_revision_lookup_and_uv_guidance(self):
        import tempfile
        from pathlib import Path
        import sfx_engine

        spec = sfx_engine.SFX_MODEL_CATALOG[0]
        with tempfile.TemporaryDirectory() as td:
            cache_dir = Path(td) / "hub" / f"models--{spec['repo_id'].replace('/', '--')}" / "snapshots"
            pinned = cache_dir / spec["revision"]
            (pinned / "t5gemma-b-b-ul2").mkdir(parents=True)
            (pinned / "model.safetensors").write_bytes(b"a")
            (pinned / "t5gemma-b-b-ul2" / "model.safetensors").write_bytes(b"b")
            other = cache_dir / "zzzz_other"
            (other / "t5gemma-b-b-ul2").mkdir(parents=True)
            (other / "model.safetensors").write_bytes(b"c")
            (other / "t5gemma-b-b-ul2" / "model.safetensors").write_bytes(b"d")
            with (
                patch.object(sfx_engine, "is_apple_silicon", return_value=True),
                patch.object(sfx_engine, "_hf_repo_cache_dir", return_value=cache_dir.parent),
            ):
                snap, _, _ = sfx_engine._scan_hf_repo_snapshot(spec["repo_id"])
            self.assertEqual(snap, pinned)

            mgr = sfx_engine.SfxEngineManager(Path(td), Path(td) / "work")
            with (
                patch.object(sfx_engine, "is_apple_silicon", return_value=True),
                patch("breeze_engine.find_audiocpp_binary", return_value=None),
            ):
                mgr._install_worker("medium")
            self.assertIn("audiocpp_server", mgr._install_state["error"])

    def test_server_upload_limits_update_field_and_migration_lock(self):
        self.assertEqual(server.MAX_UPLOAD_AUDIO_BYTES, 300 * 1024 * 1024)
        client = TestClient(server.app)
        with patch.object(server, "_fetch_latest_github_version", return_value={"latest_version": "2.0.1", "release_url": "https://example.com"}):
            with server._UPDATE_CACHE_LOCK:
                server._UPDATE_CACHE = None
            res = client.get("/api/app/check-update?force=true")
        self.assertEqual(res.status_code, 200)
        self.assertIn("is_git_repo", res.json())

        import os
        import tempfile

        self.assertTrue(server._STORAGE_MIGRATION_LOCK.acquire(blocking=False))
        try:
            r_lock = client.post(
                "/api/storage/paths",
                json={"models_dir": os.path.join(tempfile.gettempdir(), "sonora_other_models_lock_test"), "migrate": True},
            )
            self.assertEqual(r_lock.status_code, 409)
        finally:
            server._STORAGE_MIGRATION_LOCK.release()

    def test_agent_tool_exception_strips_class_name(self):
        from agent_tools import ToolContext, ToolRegistry, ToolSpec
        from agent_store import AgentStore
        import tempfile
        from pathlib import Path

        with tempfile.TemporaryDirectory() as td:
            store = AgentStore(Path(td))
            reg = ToolRegistry()
            reg.register(
                ToolSpec(
                    "boom",
                    "boom tool",
                    {"type": "object", "properties": {}},
                    lambda _ctx, _args: (_ for _ in ()).throw(KeyError("internal_secret_key")),
                )
            )
            res = reg.execute("boom", {}, ToolContext(store=store))
            self.assertFalse(res["ok"])
            self.assertNotIn("KeyError:", res["summary"])


if __name__ == "__main__":
    unittest.main()
