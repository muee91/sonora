import base64
from contextlib import contextmanager
import io
import json
import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import Mock, patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError

import audiocpp_addons
import flash_native
import server
from ace_native import StepRecipe
from flash_native import Composition, Flash, Launch, adapter_file
from lora_utils import validate_ace_music_lm_lora


def _wav_bytes(frames: int = 8, rate: int = 48000) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setparams((2, 2, rate, 0, "NONE", "not compressed"))
        wf.writeframes(b"\x01\x02\x03\x04" * frames)
    return buf.getvalue()


def _safetensors(path: Path, metadata: dict, tensor: dict | None = None) -> Path:
    header = {
        "__metadata__": metadata,
        "layers/0/q_proj/lora_A": tensor
        or {"dtype": "F16", "shape": [4, 4], "data_offsets": [0, 32]},
    }
    raw = json.dumps(header).encode("utf-8")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(len(raw).to_bytes(8, "little") + raw + b"x" * 32)
    return path


class NativeLaunchAndLoraTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        (self.root / "flash").touch()

    def _launch(self, options):
        flash = Flash(self.root)
        state = {"running": False}
        popen = Mock()
        popen.return_value.poll.return_value = None
        launched = []

        def fake_popen(*_args, **_kwargs):
            launched.append(_args[0])
            state["running"] = True
            return popen.return_value

        with (
            patch.object(flash, "installation", return_value={"installing": False}),
            patch.object(flash, "running", side_effect=lambda: state["running"]),
            patch.object(flash, "check", return_value=None),
            patch.object(flash_native, "runtime_present", return_value=True),
            patch.object(flash_native.FlashRecipe, "inspect", return_value={"ready": True}),
            patch.object(StepRecipe, "inspect", return_value={"ready": True}),
            patch.object(flash_native.YueRecipe, "inspect", return_value={"ready": True}),
            patch.object(flash_native, "location", return_value=self.root),
            patch.object(flash_native, "environment", return_value={}),
            patch.object(flash_native, "configure_executor", return_value=False),
            patch.object(flash_native.subprocess, "Popen", side_effect=fake_popen),
        ):
            result = flash._launch(options)
        return result, launched[-1]

    def test_flash_loop_depth_is_forwarded(self):
        result, args = self._launch(Launch(loop_depth=1))
        self.assertEqual(result, {"port": flash_native.PORT})
        self.assertIn("--loop-depth", args)
        self.assertEqual(args[args.index("--loop-depth") + 1], "1")
        self.assertEqual(args[args.index("--model") + 1], "flash")
        with self.assertRaises(ValidationError):
            Launch(step=StepRecipe(lm="4B", dit="xl-sft", vae="official"), loop_depth=3)
        with self.assertRaises(ValidationError):
            Launch(yue2=True, loop_depth=1)

    def test_step_and_yue2_accept_their_own_lora(self):
        step_file = _safetensors(
            self.root / "loras" / "step" / "adapter_model.safetensors",
            {"target": "dit", "base_model": "acestep-v15-xl-sft"},
        )
        step = StepRecipe(lm="4B", dit="xl-sft", vae="official")
        result, args = self._launch(Launch(step=step, lora=str(step_file), scale=0.7))
        self.assertEqual(result, {"port": flash_native.PORT})
        self.assertEqual(args[args.index("--lora") + 1], str(step_file))
        self.assertEqual(args[args.index("--lora-scale") + 1], "0.7")
        self.assertNotIn("--loop-depth", args)

        yue_file = _safetensors(
            self.root / "loras" / "yue" / "adapter_model.safetensors",
            {"base_model": "yue2-3b"},
        )
        result, args = self._launch(Launch(yue2=True, lora=str(yue_file), scale=0.8))
        self.assertEqual(result, {"port": flash_native.PORT})
        self.assertEqual(args[args.index("--lora") + 1], str(yue_file))
        self.assertEqual(args[args.index("--lora-scale") + 1], "0.8")

    def test_adapter_kind_validation(self):
        flash_file = _safetensors(
            self.root / "loras" / "flash.safetensors",
            {"target": "lm", "base_model": "v1-flash"},
        )
        with self.assertRaises(HTTPException):
            adapter_file(str(flash_file), kind="step")
        with self.assertRaises(HTTPException):
            adapter_file(str(flash_file), kind="yue2")
        self.assertEqual(adapter_file(str(flash_file), kind="flash"), flash_file)

        step_file = _safetensors(
            self.root / "loras" / "step.safetensors",
            {"target": "dit", "base_model": "acestep-v15-xl-sft"},
        )
        with self.assertRaises(HTTPException):
            adapter_file(str(step_file), kind="flash")
        with self.assertRaises(HTTPException):
            adapter_file(str(step_file), kind="step", dit="turbo")
        self.assertEqual(adapter_file(str(step_file), kind="step", dit="xl-sft"), step_file)

        flash_dit_file = _safetensors(
            self.root / "loras" / "flash_dit.safetensors",
            {"target": "dit", "base_model": "v1-flash"},
        )
        with self.assertRaises(HTTPException):
            adapter_file(str(flash_dit_file), kind="flash")
        with self.assertRaises(HTTPException):
            adapter_file(str(flash_file), kind="flash_dit")
        self.assertEqual(adapter_file(str(flash_dit_file), kind="flash_dit"), flash_dit_file)

    def test_flash_dit_lora_flags_forwarded(self):
        flash_dit_file = _safetensors(
            self.root / "loras" / "flash_dit.safetensors",
            {"target": "dit", "base_model": "v1-flash"},
        )
        result, args = self._launch(Launch(dit_lora=str(flash_dit_file), dit_lora_scale=0.75))
        self.assertEqual(result, {"port": flash_native.PORT})
        self.assertEqual(args[args.index("--dit-lora") + 1], str(flash_dit_file))
        self.assertEqual(args[args.index("--dit-lora-scale") + 1], "0.75")
        with self.assertRaises(ValidationError):
            Launch(step=StepRecipe(lm="4B", dit="xl-sft", vae="official"), dit_lora=str(flash_dit_file))
        with self.assertRaises(ValidationError):
            Launch(yue2=True, dit_lora=str(flash_dit_file))


class FlashGgufLoraAndDurationTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.mgr = audiocpp_addons.AudioCppAddonManager(
            self.root, self.root / "work", models_dir=self.root / "models"
        )
        self.lora = _safetensors(
            self.root / "models" / "hoppouai-flash-lm-lora.safetensors",
            {"target": "lm", "base_model": "v1-flash"},
        )

    def test_validate_hoppouai_lora_file_and_dir(self):
        info = validate_ace_music_lm_lora(
            "hoppouai-flash-lm-lora.safetensors", models_root=self.root / "models"
        )
        self.assertEqual(info["path"], str(self.lora.resolve()))
        info_dir = validate_ace_music_lm_lora(
            "hoppouai-flash-lm-lora.safetensors", models_root=self.root / "models"
        )
        self.assertTrue(info_dir["tensor_count"] >= 1)
        with self.assertRaises(ValueError):
            validate_ace_music_lm_lora(
                str(self.root / "missing.safetensors"), models_root=self.root / "models"
            )
        bad = _safetensors(
            self.root / "bad.safetensors",
            {"target": "dit"},
        )
        with self.assertRaises(ValueError):
            validate_ace_music_lm_lora(str(bad), models_root=self.root / "models")

    def test_load_payload_has_session_lora_and_streaming_mode(self):
        fake_bin = self.root / "bin" / "audiocpp_server"
        fake_bin.parent.mkdir(parents=True)
        fake_bin.write_bytes(b"x")
        model_file = self.root / "ace_music.gguf"
        model_file.write_bytes(b"x")
        captured = {}

        def fake_run(load_payload, **kwargs):
            captured.update(load_payload)
            return "addon-ace-music"

        with (
            patch.object(self.mgr, "is_installed", return_value=True),
            patch.object(self.mgr, "addon_file_paths", return_value=[model_file]),
            patch.object(self.mgr, "_resolved_backend_name", return_value="metal"),
            patch.object(audiocpp_addons, "should_use_mem_saver", return_value=False),
            patch.object(audiocpp_addons, "find_audiocpp_binary", return_value=fake_bin),
            patch.object(audiocpp_addons, "probe_binary_version", return_value="v0.9.9-sonora-f259fede"),
            patch.object(self.mgr, "_ensure_server_running_for_model", side_effect=fake_run),
        ):
            self.mgr._ensure_addon_loaded(
                "ace_music",
                flash_lora_info={"path": str(self.lora), "scale": 0.6},
                mode="streaming",
            )
        self.assertEqual(captured["mode"], "streaming")
        opts = captured["session_options"]
        self.assertEqual(opts["lora"], str(self.lora))
        self.assertEqual(opts["lora_scale"], 0.6)
        self.assertNotIn("stage_release", opts)

        with (
            patch.object(self.mgr, "is_installed", return_value=True),
            patch.object(self.mgr, "addon_file_paths", return_value=[model_file]),
            patch.object(self.mgr, "_resolved_backend_name", return_value="metal"),
            patch.object(audiocpp_addons, "should_use_mem_saver", return_value=False),
            patch.object(audiocpp_addons, "find_audiocpp_binary", return_value=fake_bin),
            patch.object(audiocpp_addons, "probe_binary_version", return_value="v0.9.8-legacy"),
        ):
            with self.assertRaises(RuntimeError):
                self.mgr._ensure_addon_loaded(
                    "ace_music",
                    flash_lora_info={"path": str(self.lora), "scale": 1.0},
                )

    def test_official_v0910_preview_capabilities_and_legacy_97ec890(self):
        fake_bin = self.root / "bin" / "audiocpp_server"
        fake_bin.parent.mkdir(parents=True, exist_ok=True)
        fake_bin.write_bytes(b"x")
        model_file = self.root / "ace_music.gguf"
        model_file.write_bytes(b"x")
        captured = {}

        def fake_run(load_payload, **kwargs):
            captured.clear()
            captured.update(load_payload)
            return "addon-ace-music"

        # Official v0.9.10-preview uses dynamic mode and vae_* / Flash LoRA options
        self.mgr._static_server_mode = None
        with (
            patch.object(self.mgr, "is_installed", return_value=True),
            patch.object(self.mgr, "addon_file_paths", return_value=[model_file]),
            patch.object(self.mgr, "_resolved_backend_name", return_value="metal"),
            patch.object(audiocpp_addons, "should_use_mem_saver", return_value=False),
            patch.object(audiocpp_addons, "find_audiocpp_binary", return_value=fake_bin),
            patch.object(audiocpp_addons, "probe_binary_version", return_value="v0.9.10-preview"),
            patch.object(self.mgr, "_ensure_server_running_for_model", side_effect=fake_run),
        ):
            self.assertFalse(self.mgr._prefers_static_server_mode(fake_bin))
            self.mgr._ensure_addon_loaded(
                "ace_music",
                flash_lora_info={"path": str(self.lora), "scale": 0.75},
                mode="offline",
            )
            opts_off = captured["session_options"]
            self.assertEqual(opts_off["lora"], str(self.lora))
            self.assertEqual(opts_off["lora_scale"], 0.75)
            self.assertTrue(opts_off["vae_implicit_gemm"])
            self.assertTrue(opts_off["stage_release"])

            self.mgr._ensure_addon_loaded(
                "ace_music",
                flash_lora_info={"path": str(self.lora), "scale": 0.75},
                mode="streaming",
            )
            opts_str = captured["session_options"]
            self.assertEqual(opts_str["lora"], str(self.lora))
            self.assertTrue(opts_str["vae_implicit_gemm"])
            self.assertNotIn("stage_release", opts_str)

            # natural_duration must stay False on official v0.9.10-preview (pre-load & post-load without param)
            self.mgr._loaded_model_params = {}
            self.assertFalse(self.mgr.supports_ace_music_natural_duration())
            self.mgr._loaded_model_params = {"lyrics": {"name": "lyrics"}}
            self.assertFalse(self.mgr.supports_ace_music_natural_duration())
            # Patched custom builds advertising natural_duration in /v1/models?include_params=true enable it
            self.mgr._loaded_model_params = {"lyrics": {"name": "lyrics"}, "natural_duration": {"name": "natural_duration"}}
            self.assertTrue(self.mgr.supports_ace_music_natural_duration())

        # Legacy 97ec890 stays in static mode and rejects Flash LM LoRA
        self.mgr._static_server_mode = None
        with (
            patch.object(self.mgr, "is_installed", return_value=True),
            patch.object(self.mgr, "addon_file_paths", return_value=[model_file]),
            patch.object(self.mgr, "_resolved_backend_name", return_value="metal"),
            patch.object(audiocpp_addons, "should_use_mem_saver", return_value=False),
            patch.object(audiocpp_addons, "find_audiocpp_binary", return_value=fake_bin),
            patch.object(audiocpp_addons, "probe_binary_version", return_value="v0.9.9-97ec890"),
        ):
            self.assertTrue(self.mgr._prefers_static_server_mode(fake_bin))
            with self.assertRaises(RuntimeError):
                self.mgr._ensure_addon_loaded(
                    "ace_music",
                    flash_lora_info={"path": str(self.lora), "scale": 1.0},
                )

    def test_natural_duration_is_probed_after_model_load(self):
        events = []
        loaded = {"v": False}

        def fake_load(*args, **kwargs):
            events.append("load")
            loaded["v"] = True
            return "addon-ace-music"

        def fake_support():
            events.append("probe")
            return loaded["v"]

        captured = []

        def fake_stream(payload, *, timeout=900, on_audio_chunk=None):
            captured.append((payload, timeout, on_audio_chunk))
            return 200, {"audio": base64.b64encode(_wav_bytes()).decode(), "sample_rate": 48000}

        with (
            patch.object(self.mgr, "_ensure_addon_loaded", side_effect=fake_load),
            patch.object(self.mgr, "supports_ace_music_natural_duration", side_effect=fake_support),
            patch.object(self.mgr, "_loopback_task_stream", side_effect=fake_stream),
        ):
            wav, sr = self.mgr.generate_song_ace_music(
                lyrics="[verse]\nhello",
                style_prompt="warm piano",
                duration_sec=-1.0,
                fallback_duration_sec=123.0,
                on_audio_chunk=lambda _pcm, _sec: None,
            )
        self.assertEqual((events, sr), (["load", "probe"], 48000))
        self.assertTrue(wav.startswith(b"RIFF"))
        payload, timeout, _cb = captured[0]
        self.assertTrue(payload["request"]["options"].get("natural_duration"))
        self.assertNotIn("duration_sec", payload["request"]["options"])
        self.assertEqual(payload["stream_format"], "sse")
        self.assertEqual(payload["request"]["options"]["stream_frames_per_event"], 256)
        self.assertGreaterEqual(timeout, 900)

    def test_legacy_fallback_uses_supplied_estimate(self):
        captured = []

        def fake_run(path, payload=None, method="GET", timeout=30):
            captured.append(payload)
            return 200, {"audio": base64.b64encode(_wav_bytes()).decode(), "sample_rate": 48000}

        with (
            patch.object(self.mgr, "_ensure_addon_loaded", return_value="addon-ace-music"),
            patch.object(self.mgr, "supports_ace_music_natural_duration", return_value=False),
            patch.object(self.mgr, "_loopback_request", side_effect=fake_run),
        ):
            self.mgr.generate_song_ace_music(
                lyrics="[verse]\nhello",
                style_prompt="warm piano",
                duration_sec=-1.0,
                fallback_duration_sec=133.5,
            )
        opts = captured[-1]["request"]["options"]
        self.assertEqual(opts["duration_sec"], 133.5)
        self.assertNotIn("natural_duration", opts)

    def test_stream_timeout_scales_for_long_songs(self):
        captured = []
        with (
            patch.object(self.mgr, "_ensure_addon_loaded", return_value="addon-ace-music"),
            patch.object(self.mgr, "supports_ace_music_natural_duration", return_value=False),
            patch.object(
                self.mgr,
                "_loopback_task_stream",
                side_effect=lambda payload, **kw: (
                    captured.append(kw),
                    (200, {"audio": base64.b64encode(_wav_bytes()).decode(), "sample_rate": 48000}),
                )[1],
            ),
        ):
            self.mgr.generate_song_ace_music(
                lyrics="[verse]\nhello",
                style_prompt="warm piano",
                duration_sec=600.0,
                on_audio_chunk=lambda _pcm, _sec: None,
            )
        self.assertGreaterEqual(captured[0]["timeout"], 4800.0)


class AceMusicStreamingTransportTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.mgr = audiocpp_addons.AudioCppAddonManager(
            self.root, self.root / "work", models_dir=self.root / "models"
        )

    def test_sse_chunks_and_final_result(self):
        pcm = _wav_bytes(8)
        lines = [
            b'data: {"type":"task.stream.event","event":{"audio":"' + base64.b64encode(pcm) + b'","is_final":false}}\n',
            b"\n",
            b'data: {"type":"task.stream.done","result":{"audio":"' + base64.b64encode(pcm) + b'","sample_rate":48000}}\n',
            b"data: [DONE]\n",
        ]
        resp = Mock()
        resp.status = 200
        resp.headers = {"Content-Type": "text/event-stream"}
        resp.__iter__ = Mock(return_value=iter(lines))
        resp.__enter__ = Mock(return_value=resp)
        resp.__exit__ = Mock(return_value=False)
        chunks = []
        with patch.object(audiocpp_addons._LOOPBACK_OPENER, "open", return_value=resp):
            status, result = self.mgr._loopback_task_stream(
                {"model": "m", "stream_format": "sse", "request": {}},
                timeout=30,
                on_audio_chunk=lambda data, sec: chunks.append((data, sec)),
            )
        self.assertEqual(status, 200)
        self.assertEqual(len(chunks), 1)
        self.assertEqual(len(chunks[0][0]), 32)
        self.assertAlmostEqual(chunks[0][1], 8 / 48000, places=6)
        self.assertIn("audio", result)

    def test_sse_error_event_raises(self):
        lines = [b'data: {"type":"error","error":{"message":"boom"}}\n']
        resp = Mock()
        resp.status = 200
        resp.headers = {"Content-Type": "text/event-stream"}
        resp.__iter__ = Mock(return_value=iter(lines))
        resp.__enter__ = Mock(return_value=resp)
        resp.__exit__ = Mock(return_value=False)
        with patch.object(audiocpp_addons._LOOPBACK_OPENER, "open", return_value=resp):
            with self.assertRaises(RuntimeError):
                self.mgr._loopback_task_stream({"model": "m", "stream_format": "sse", "request": {}})


class StepTimesignatureTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.mgr = audiocpp_addons.AudioCppAddonManager(
            Path(temp.name), Path(temp.name) / "work", models_dir=Path(temp.name) / "models"
        )

    def test_server_rejects_invalid_ace_step_timesignature(self):
        with patch.object(server.addon_manager, "resolve_effective_song_model", return_value="ace_step"):
            res = TestClient(server.app).post(
                "/api/music/song",
                json={"lyrics": "[verse]\nhello", "style_prompt": "alt rock", "timesignature": "5"},
            )
        self.assertEqual(res.status_code, 422, res.text)

    def test_generator_rejects_invalid_and_preserves_auto(self):
        captured = []

        def fake_run(path, payload=None, method="GET", timeout=30):
            captured.append(payload)
            return 200, {"audio": base64.b64encode(_wav_bytes()).decode(), "sample_rate": 48000}

        with self.assertRaises(ValueError):
            self.mgr.generate_song_ace_step(
                lyrics="[verse]\nhello",
                style_prompt="alt rock",
                timesignature="5",
            )
        with (
            patch.object(self.mgr, "_ensure_addon_loaded", return_value="addon-ace-step"),
            patch.object(self.mgr, "_loopback_request", side_effect=fake_run),
        ):
            self.mgr.generate_song_ace_step(
                lyrics="[verse]\nhello",
                style_prompt="alt rock",
                keyscale="C major",
                timesignature=None,
                duration_sec=30.0,
            )
        opts = captured[-1]["request"]["options"]
        self.assertNotIn("timesignature", opts)


class FlashAudioCoverTranscriptionTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.flash = Flash(self.root)
        self.sid = "a" * 32
        self.audio = self.root / "source.wav"
        self.audio.write_bytes(_wav_bytes())

    @contextmanager
    def _client(self, transcribe):
        app = FastAPI()
        with patch.object(flash_native, "worker", self.flash):
            app.include_router(
                flash_native.router(
                    self.root,
                    lambda _p: 123.4,
                    Mock(),
                    Mock(),
                    resolve_audio=lambda _u: self.audio,
                    transcribe_score=transcribe,
                )
            )
            yield TestClient(app)

    def test_audio_cover_transcribes_to_score_and_excludes_source_url(self):
        calls = []

        def transcribe(path):
            calls.append(path)
            return {"abc": "X:1\nK:C\nCDEF|"}

        self.flash.check = Mock()
        self.flash.request = Mock(return_value={"id": self.sid, "batch": [self.sid]})
        with self._client(transcribe) as client:
            res = client.post(
                "/api/music/flash/sessions",
                json={
                    "caption": "jazz trio",
                    "lyrics": "hello",
                    "source_song_url": "/workspace_audio/songs/source.wav",
                },
            )
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(calls, [self.audio.resolve()])
        self.flash.request.assert_called_once()
        body = self.flash.request.call_args.kwargs["body"]
        self.assertEqual(body["score"], "X:1\nK:C\nCDEF|")
        self.assertEqual(body["duration"], 123.4)
        self.assertNotIn("source_song_url", body)

    def test_audio_cover_without_sheetsage2_is_409(self):
        self.flash.check = Mock()
        self.flash.request = Mock()
        with self._client(None) as client:
            res = client.post(
                "/api/music/flash/sessions",
                json={
                    "caption": "jazz trio",
                    "source_song_url": "/workspace_audio/songs/source.wav",
                },
            )
        self.assertEqual(res.status_code, 409, res.text)
        self.flash.request.assert_not_called()

    def test_audio_cover_with_existing_score_skips_transcription(self):
        calls = []
        self.flash.check = Mock()
        self.flash.request = Mock(return_value={"id": self.sid, "batch": [self.sid]})
        with self._client(lambda p: calls.append(p) or {"abc": "SHOULD NOT"}) as client:
            res = client.post(
                "/api/music/flash/sessions",
                json={
                    "caption": "jazz trio",
                    "score": "X:1\nK:C\nGABc|",
                    "source_song_url": "/workspace_audio/songs/source.wav",
                },
            )
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(calls, [])
        body = self.flash.request.call_args.kwargs["body"]
        self.assertEqual(body["score"], "X:1\nK:C\nGABc|")


class AudioCppUpgradeStatusTests(unittest.TestCase):
    def test_breeze_status_reports_binary_up_to_date_and_upgrade_endpoint_is_binary_only(self):
        import breeze_engine
        import server

        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            fake_bin = td / "audiocpp_server"
            fake_bin.write_bytes(b"bin")
            fake_bin.chmod(0o755)
            fake_model = td / "breeze-tts-2-q8_0.gguf"
            fake_model.write_bytes(b"gguf")
            mgr = breeze_engine.BreezeTTSManager(td, td / "work")

            with (
                patch.object(breeze_engine, "find_audiocpp_binary", return_value=fake_bin),
                patch.object(breeze_engine, "find_breeze_model", return_value=fake_model),
                patch.object(breeze_engine, "probe_binary_version", return_value="v0.9.9-sonora-f259fede"),
                patch.object(mgr, "is_running", return_value=False),
            ):
                st_old = mgr.get_status(force=True)
                self.assertTrue(st_old["binary_ready"])
                self.assertFalse(st_old["binary_up_to_date"])

            with (
                patch.object(breeze_engine, "find_audiocpp_binary", return_value=fake_bin),
                patch.object(breeze_engine, "find_breeze_model", return_value=fake_model),
                patch.object(breeze_engine, "probe_binary_version", return_value="v0.9.10-preview"),
                patch.object(mgr, "is_running", return_value=False),
            ):
                st_new = mgr.get_status(force=True)
                self.assertTrue(st_new["binary_up_to_date"])

            with (
                patch.object(server.breeze_manager, "start_binary_upgrade", return_value={"binary_up_to_date": False, "install": {"state": "running", "stage": "binary_upgrade"}}) as mock_upg,
                patch.object(server.breeze_manager, "start_install") as mock_full,
                patch.object(server.addon_manager, "get_status", return_value={"binary_ready": True, "binary_v098_ready": False}),
            ):
                res = server.api_audiocpp_upgrade()
                self.assertTrue(res["ok"])
                mock_upg.assert_called_once()
                mock_full.assert_not_called()


if __name__ == "__main__":
    unittest.main()