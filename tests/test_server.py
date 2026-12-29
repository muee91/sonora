import array
import base64
import io
import json
import math
import os
import pathlib
import re
import shutil
import subprocess
import tempfile
import time
import unittest
import wave
import zipfile
from unittest.mock import patch

from fastapi import HTTPException, UploadFile
from fastapi.testclient import TestClient
from pydantic import ValidationError

os.environ.setdefault("SONORA_DISABLE_ENGINE_ATEXIT", "1")
os.environ.setdefault("SONORA_REMOTE_AUTORESTORE", "0")
os.environ.setdefault("SONORA_REMOTE_STATE_FILE", os.path.join(__import__("tempfile").mkdtemp(prefix="sonora-test-remote-"), "remote_state.json"))
os.environ.setdefault("BREEZE_PORT", "27868")
os.environ.setdefault("SFX_PORT", "27869")
os.environ.setdefault("AUDIOCPP_ADDON_PORT", "27871")
import breeze_engine
import server

_MOD_TMP_WORK = None
_MOD_ORIG_PATHS = None


def setUpModule():
    """Isolate every TestCase in this module from the user's real Sonora workspace and runtime state."""
    global _MOD_TMP_WORK, _MOD_ORIG_PATHS
    _MOD_TMP_WORK = tempfile.TemporaryDirectory()
    root = server.Path(_MOD_TMP_WORK.name)
    work_root = root / "workspace"
    runtime_root = root / "runtime"
    _MOD_ORIG_PATHS = (
        server.WORK_DIR,
        server.RUNTIME_DIR,
        server.TAKES_DIR,
        server.VOICES_DIR,
        server.EXPORTS_DIR,
        server.ADR_DIR,
        server.SFX_DIR,
        server.SONGS_DIR,
        server.COVERS_DIR,
        server.ARTWORK_DIR,
        server.VC_DIR,
        server.STUDIO_STATE_FILE,
        server.WORKSPACE_TRASH_DIR,
        server.ENV_FILE,
    )
    server.WORK_DIR = work_root
    server.RUNTIME_DIR = runtime_root
    server.TAKES_DIR = work_root / "takes"
    server.VOICES_DIR = work_root / "voices"
    server.EXPORTS_DIR = runtime_root / "exports_tmp"
    server.ADR_DIR = work_root / "adr"
    server.SFX_DIR = work_root / "sfx"
    server.SONGS_DIR = work_root / "songs"
    server.COVERS_DIR = work_root / "covers"
    server.ARTWORK_DIR = work_root / "artwork"
    server.VC_DIR = work_root / "vc"
    server.STUDIO_STATE_FILE = runtime_root / "studio_state.json"
    server.WORKSPACE_TRASH_DIR = runtime_root / "workspace_trash"
    server.ENV_FILE = runtime_root / ".env"
    for d in (
        server.WORK_DIR,
        server.RUNTIME_DIR,
        server.TAKES_DIR,
        server.VOICES_DIR,
        server.EXPORTS_DIR,
        server.ADR_DIR,
        server.SFX_DIR,
        server.SONGS_DIR,
        server.COVERS_DIR,
        server.ARTWORK_DIR,
        server.VC_DIR,
    ):
        d.mkdir(parents=True, exist_ok=True)


def tearDownModule():
    global _MOD_TMP_WORK, _MOD_ORIG_PATHS
    if _MOD_ORIG_PATHS is not None:
        (
            server.WORK_DIR,
            server.RUNTIME_DIR,
            server.TAKES_DIR,
            server.VOICES_DIR,
            server.EXPORTS_DIR,
            server.ADR_DIR,
            server.SFX_DIR,
            server.SONGS_DIR,
            server.COVERS_DIR,
            server.ARTWORK_DIR,
            server.VC_DIR,
            server.STUDIO_STATE_FILE,
            server.WORKSPACE_TRASH_DIR,
            server.ENV_FILE,
        ) = _MOD_ORIG_PATHS
        _MOD_ORIG_PATHS = None
    if _MOD_TMP_WORK is not None:
        _MOD_TMP_WORK.cleanup()
        _MOD_TMP_WORK = None


class ServerUnitTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp_work = tempfile.TemporaryDirectory()
        root = server.Path(cls._tmp_work.name)
        cls._orig_dirs = (
            server.WORK_DIR,
            server.TAKES_DIR,
            server.VOICES_DIR,
            server.EXPORTS_DIR,
            server.ADR_DIR,
            server.SFX_DIR,
            server.SONGS_DIR,
            server.COVERS_DIR,
            server.VC_DIR,
        )
        server.WORK_DIR = root
        server.TAKES_DIR = root / "takes"
        server.VOICES_DIR = root / "voices"
        server.EXPORTS_DIR = root / "exports"
        server.ADR_DIR = root / "adr"
        server.SFX_DIR = root / "sfx"
        server.SONGS_DIR = root / "songs"
        server.COVERS_DIR = root / "covers"
        server.VC_DIR = root / "vc"
        for d in (
            server.TAKES_DIR,
            server.VOICES_DIR,
            server.EXPORTS_DIR,
            server.ADR_DIR,
            server.SFX_DIR,
            server.SONGS_DIR,
            server.COVERS_DIR,
            server.VC_DIR,
        ):
            d.mkdir(parents=True, exist_ok=True)
        # CI runners have no local Breeze-TTS-2 runtime/model; unit tests mock synthesis itself.
        cls._breeze_ready_patch = patch.object(server, "_breeze_ready_or_raise", return_value=None)
        cls._breeze_ready_patch.start()

    @classmethod
    def tearDownClass(cls):
        cls._breeze_ready_patch.stop()
        (
            server.WORK_DIR,
            server.TAKES_DIR,
            server.VOICES_DIR,
            server.EXPORTS_DIR,
            server.ADR_DIR,
            server.SFX_DIR,
            server.SONGS_DIR,
            server.COVERS_DIR,
            server.VC_DIR,
        ) = cls._orig_dirs
        cls._tmp_work.cleanup()
    def test_health_fields(self):
        res = server.api_health()
        self.assertTrue(res["ok"])
        self.assertIn("has_gemini_key", res)
        self.assertIn("ffmpeg_ready", res)
        self.assertNotIn("whisper_ready", res)
        self.assertNotIn("whisper", res)
        self.assertIn("qwen3_asr_ready", res)
        self.assertIn("gemini_transcribe_ready", res)
        self.assertIn("asr_default", res)
        self.assertEqual(res["tts_models"], ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts", "breeze-tts-2", "cosyvoice3-tts"])

    def test_resolve_local_audio_security(self):
        with self.assertRaises(HTTPException) as ctx1:
            server.resolve_local_audio(None)
        self.assertEqual(ctx1.exception.status_code, 400)

        with self.assertRaises(HTTPException) as ctx2:
            server.resolve_local_audio("../server.py")
        self.assertEqual(ctx2.exception.status_code, 403)

        with self.assertRaises(HTTPException) as ctx3:
            server.resolve_local_audio("/server.py")
        self.assertEqual(ctx3.exception.status_code, 403)

        with self.assertRaises(HTTPException) as ctx4:
            server.resolve_local_audio("/demo_audio/casting")
        self.assertEqual(ctx4.exception.status_code, 404)

        ok_path = server.resolve_local_audio("/demo_audio/casting/v06.wav")
        self.assertTrue(ok_path.is_file())

    def test_fx_config_validation(self):
        with self.assertRaises(ValidationError):
            server.FxConfig(lufs="-14,aevalsrc=0")
        with self.assertRaises(ValidationError):
            server.FxConfig(hpfFreq=9999)
        fx = server.FxConfig(hpfOn=True, hpfFreq=85, deessOn=True, deessAmt=25, eqOn=False, levelOn=True, lufs="-16")
        af = server.build_ffmpeg_filter(fx)
        self.assertIn("highpass=f=85", af)
        self.assertIn("loudnorm=I=-16", af)

    def test_fmt_srt_ts_no_millisecond_overflow(self):
        self.assertEqual(server.fmt_srt_ts(1.9996), "00:00:02,000")
        self.assertEqual(server.fmt_srt_ts(0.0), "00:00:00,000")

    def test_call_llm_json_schema_and_ssrf_guard(self):
        with self.assertRaises(HTTPException) as ctx:
            server.call_llm_json(
                "hi",
                "sys",
                {"provider": "openai_compat", "base_url": "http://169.254.169.254/latest"},
            )
        self.assertEqual(ctx.exception.status_code, 400)

        captured = {}

        def fake_http_json(url, payload=None, method="POST", headers=None, timeout=120):
            captured["url"] = url
            captured["payload"] = payload
            return {"steps": [{"type": "model_output", "content": [{"type": "text", "text": '{"persona": "Warm"}'}]}]}

        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}):
            with patch.object(server, "http_json", side_effect=fake_http_json):
                out = server.call_llm_json("hi", "sys", {"provider": "gemini", "model": "gemini-4-hydrogen"}, json_schema=server.PERSONA_SCHEMA)
        self.assertEqual(out, {"persona": "Warm"})
        self.assertNotIn("temperature", captured["payload"])
        self.assertEqual(captured["payload"]["response_format"]["mime_type"], "application/json")
        self.assertEqual(captured["payload"]["response_format"]["schema"], server.PERSONA_SCHEMA)

    def test_voice_remix_native_base_voice(self):
        captured = {}

        def fake_http_json(url, payload=None, method="POST", headers=None, timeout=120):
            captured["payload"] = payload
            return {"id": "voice_rmx_123", "sample_audio": {"data": base64.b64encode(b"RIFF0000").decode()}}

        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}):
            with patch.object(server, "http_json", side_effect=fake_http_json):
                res = server.api_voice_remix(server.RemixReq(base_voice="Puck", age_shift="older", warmth="warmer", note="calmer"))
        self.assertTrue(res["ok"])
        self.assertEqual(res["voice_id"], "voice_rmx_123")
        voice_obj = captured["payload"]["voice"]
        self.assertEqual(voice_obj["prompted"]["base_voice"], "Puck")
        self.assertNotIn("gender", voice_obj)
        self.assertNotIn("language_code", voice_obj)

    def test_tts_dialogue_native_vs_per_turn(self):
        captured = {}

        def fake_http_json(url, payload=None, method="POST", headers=None, timeout=120):
            captured["payload"] = payload
            return {"steps": [{"type": "model_output", "content": [{"type": "audio", "data": base64.b64encode(b"RIFF0000").decode()}]}]}

        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}):
            with patch.object(server, "http_json", side_effect=fake_http_json):
                res = server.api_tts_dialogue(
                    server.DialogueSynthesizeReq(
                        turns=[
                            server.DialogueTurn(id="1", speaker="Joe", voice_id="Puck", text="Hi", style="cheerful"),
                            server.DialogueTurn(id="2", speaker="Jane", voice_id="Kore", text="Hello", style="calm"),
                        ]
                    )
                )
        self.assertEqual(res["mode"], "native_multi_speaker")
        self.assertEqual(
            captured["payload"]["generation_config"]["speech_config"]["speakers"],
            [{"speaker": "Joe", "voice": "Puck"}, {"speaker": "Jane", "voice": "Kore"}],
        )

    def test_voice_delete_validation(self):
        with self.assertRaises(HTTPException) as ctx:
            server.api_voice_delete("Puck")
        self.assertEqual(ctx.exception.status_code, 400)

        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}):
            with patch.object(server, "http_json", return_value={}) as mock_http:
                res = server.api_voice_delete("voice_abc123")
        self.assertTrue(res["ok"])
        mock_http.assert_called_once()

    def test_group_word_annotations(self):
        words = [
            {"text": "Hello", "start_offset": "0.100s", "end_offset": "0.400s"},
            {"text": "world.", "start_offset": "0.450s", "end_offset": "0.800s"},
            {"text": "Next", "start_offset": "1.500s", "end_offset": "1.800s"},
        ]
        segs = server.group_word_annotations(words)
        self.assertEqual(len(segs), 2)
        self.assertEqual(segs[0]["text"], "Hello world.")
        self.assertEqual(segs[0]["start"], 0.1)
        self.assertEqual(segs[1]["text"], "Next")

    def test_export_master_rejects_missing_audio(self):
        with self.assertRaises(HTTPException) as ctx:
            server.api_export_master(server.ExportMasterReq(items=[{"title": "01", "audio_url": None}]))
        self.assertEqual(ctx.exception.status_code, 400)

    def test_compute_adr_timestamps_continuity(self):
        segs = [
            {"start": 0.0, "end": 2.0, "text": "a", "patched": False},
            {"start": 2.0, "end": 4.0, "text": "b", "patched": False},
            {"start": 4.0, "end": 6.0, "text": "c", "patched": False},
        ]
        out = server.compute_adr_timestamps(segs, 1, "b2", 2.5, True, True, 0.035)
        self.assertEqual(out[1]["start"], 1.965)
        self.assertEqual(out[1]["end"], 4.465)
        self.assertEqual(out[2]["start"], 4.43)

    def test_breeze_adapt_text_and_payload(self):
        txt_zh, sty_zh = breeze_engine.adapt_text_for_breeze("<short pause>你好<sigh><throat-clearing><whispers>", "calm")
        self.assertEqual(txt_zh, "，你好[叹气][清嗓子]")
        self.assertIn("whisper", sty_zh.lower())

        txt_en, _ = breeze_engine.adapt_text_for_breeze("Hello<long pause><laugh><throat-clearing> |mhm|", "")
        self.assertEqual(txt_en, "Hello... (laugh)(clears throat) mhm")

        txt_native, _ = breeze_engine.adapt_text_for_breeze("[清嗓子] 大家好", "")
        self.assertEqual(txt_native, "[清嗓子] 大家好")

        ref_path = server.Path("/tmp/ref.wav")
        p = breeze_engine.build_speech_payload(
            "breeze-tts-2-local",
            "你好",
            instructions="warm",
            ref_audio_path=ref_path,
            ref_text="参考",
            seed=42,
        )
        self.assertEqual(p["model"], "breeze-tts-2-local")
        self.assertEqual(p["voice_ref"], {"type": "path", "path": str(ref_path)})
        self.assertEqual(p["reference_text"], "参考")
        self.assertEqual(p["seed"], 42)

    def test_breeze_parse_devices_metal(self):
        out = breeze_engine.parse_devices_output('MTL:0 "Apple M1 Max" [GPU]\nCPU:0 "Apple M1 Max" [CPU]\n')
        self.assertEqual(out["backend"], "metal")
        self.assertEqual(out["device_name"], "Apple M1 Max")

    def test_breeze_synthesize_route_without_gemini_key(self):
        fake_wav = b"RIFF" + b"\x00" * 40
        with patch.dict(os.environ, {"GEMINI_API_KEY": ""}):
            with patch.object(server.breeze_manager, "synthesize", return_value=fake_wav) as mock_syn:
                res = server.api_synthesize(
                    server.SynthesizeReq(
                        model="breeze-tts-2",
                        voice_id="breeze_local",
                        text="测试本地合成",
                        voice_persona="Warm studio voice",
                    )
                )
        self.assertTrue(res["ok"])
        self.assertTrue(res["audio_url"].startswith("/workspace_audio/takes/"))
        mock_syn.assert_called_once()

    def test_breeze_probe_devices_caching_and_running_status(self):
        breeze_engine._DEVICE_PROBE_CACHE.clear()
        with tempfile.TemporaryDirectory() as td:
            fake_bin = server.Path(td) / "audiocpp_server"
            fake_bin.write_text("#!/bin/sh\n", encoding="utf-8")
            fake_bin.chmod(0o755)
            fake_proc = type("P", (), {"returncode": 0, "stdout": 'MTL:0 "Apple M1 Max" [GPU]\n', "stderr": ""})()
            with patch.object(breeze_engine.subprocess, "run", return_value=fake_proc) as mock_run:
                d1 = breeze_engine.probe_devices(fake_bin)
                d2 = breeze_engine.probe_devices(fake_bin)
                self.assertEqual(d1["backend"], "metal")
                self.assertEqual(d2["device_name"], "Apple M1 Max")
                self.assertEqual(mock_run.call_count, 1)

            mgr = breeze_engine.BreezeTTSManager(server.BASE_DIR, server.Path(td))
            mgr._device_info = {"backend": "metal", "device": 0, "device_name": "Apple M1 Max", "devices": []}
            with patch.object(mgr, "is_running", return_value=True):
                with patch.object(breeze_engine, "probe_devices") as mock_probe:
                    st = mgr.get_status()
            self.assertEqual(st["backend"], "metal")
            self.assertEqual(st["device_name"], "Apple M1 Max")
            mock_probe.assert_not_called()

            mgr2 = breeze_engine.BreezeTTSManager(server.BASE_DIR, server.Path(td))
            with patch.object(mgr2, "_loopback_request", return_value=(200, {"status": "ok"})):
                with patch.object(breeze_engine, "probe_devices") as mock_probe2:
                    st2 = mgr2.get_status()
            self.assertTrue(st2["running"])
            self.assertIn("model_loaded", st2)
            self.assertIn("memory_mb", st2)
            mock_probe2.assert_not_called()

    def test_breeze_status_memory_and_adopted_unload(self):
        with tempfile.TemporaryDirectory() as td:
            mgr = breeze_engine.BreezeTTSManager(server.BASE_DIR, server.Path(td))
            if breeze_engine.IS_WINDOWS:
                with patch.object(mgr, "is_running", return_value=True), \
                     patch.object(mgr, "_loopback_request", return_value=(200, {})) as mock_req, \
                     patch.object(mgr, "_find_managed_pids", side_effect=[[99999], []]), \
                     patch.object(breeze_engine.subprocess, "run") as mock_run:
                    mgr.unload()
                mock_req.assert_called_once()
                mock_run.assert_called_once()
                self.assertEqual(mock_run.call_args.args[0], ["taskkill", "/PID", "99999", "/T", "/F"])
            else:
                with patch.object(mgr, "is_running", return_value=True), \
                     patch.object(mgr, "_loopback_request", return_value=(200, {})) as mock_req, \
                     patch.object(mgr, "_find_managed_pids", side_effect=[[99999], []]), \
                     patch("os.kill") as mock_kill:
                    mgr.unload()
                mock_req.assert_called_once()
                mock_kill.assert_called_once_with(99999, breeze_engine.signal.SIGTERM)

    def test_breeze_remix_arena_and_design_without_gemini_key(self):
        fake_wav = b"RIFF" + b"\x00" * 40
        with patch.dict(os.environ, {"GEMINI_API_KEY": ""}):
            with patch.object(server.breeze_manager, "synthesize", return_value=fake_wav):
                des = server.api_voice_design(
                    server.VoiceDesignReq(
                        display_name="LocalNarrator",
                        language_code="zh-CN",
                        persona="Warm studio voice",
                        sample_text="你好世界",
                        model="breeze-tts-2",
                    )
                )
                self.assertTrue(des["ok"])
                self.assertTrue(des["local"])
                self.assertTrue(des["ref_audio"].startswith("/workspace_audio/voices/"))
                self.assertEqual(des["ref_text"], "你好世界")

                rmx = server.api_voice_remix(
                    server.RemixReq(
                        base_voice="breeze_design_123",
                        base_persona="Warm studio voice",
                        pitch_shift="deeper",
                        model="breeze-tts-2",
                        audition_text="测试微调",
                    )
                )
                self.assertTrue(rmx["ok"])
                self.assertTrue(rmx["local"])
                self.assertTrue(rmx["voice_id"].startswith("breeze_remix_"))

                arena = server.api_cast_arena(
                    server.CastArenaReq(
                        brief="沉稳男声",
                        language_code="zh-CN",
                        audition_text="试听文本",
                        model="breeze-tts-2",
                    )
                )
                self.assertEqual(len(arena["candidates"]), 4)
                winner = arena["candidates"][0]["voice_id"]
                rejects = [c["voice_id"] for c in arena["candidates"][1:]]
                pick = server.api_arena_pick(server.ArenaPickReq(winner_id=winner, reject_ids=rejects))
                self.assertEqual(pick["deleted"], 3)

    def test_gemini_adapt_breeze_tags_and_breeze_smart_cfg(self):
        self.assertEqual(server.adapt_text_for_gemini("[叹气] 你好 [清嗓子]"), "<sigh> 你好 <throat-clearing>")
        self.assertEqual(server.adapt_text_for_gemini("(laugh) Hi (clears throat)"), "<laugh> Hi <throat-clearing>")

        with patch.object(server.breeze_manager, "synthesize", return_value=b"RIFF0000") as mock_syn:
            server.breeze_tts_call("你好世界", style="", voice_persona="沉稳男声", ref_audio_url=None, guidance_scale=None)
            self.assertEqual(mock_syn.call_args.kwargs["guidance_scale"], 2.4)

        with patch.object(server, "prepare_breeze_ref", return_value=(server.Path("/tmp/r.wav"), "参考")):
            with patch.object(server.breeze_manager, "synthesize", return_value=b"RIFF0000") as mock_syn2:
                server.breeze_tts_call("你好世界", style="", ref_audio_url="/demo_audio/casting/v06.wav", ref_text="参考", guidance_scale=None)
                self.assertEqual(mock_syn2.call_args.kwargs["guidance_scale"], 1.2)
            with patch.object(server.breeze_manager, "synthesize", return_value=b"RIFF0000") as mock_syn3:
                server.breeze_tts_call("你好世界", style="语速稍缓", ref_audio_url="/demo_audio/casting/v06.wav", ref_text="参考", guidance_scale=None)
                self.assertEqual(mock_syn3.call_args.kwargs["guidance_scale"], 1.3)

    def test_breeze_tts_retries_on_premature_eos(self):
        import io
        import wave

        def make_wav_bytes(duration_sec: float, sr: int = 24000) -> bytes:
            buf = io.BytesIO()
            with wave.open(buf, "wb") as wf:
                wf.setnchannels(1)
                wf.setsampwidth(2)
                wf.setframerate(sr)
                wf.writeframes(b"\x00\x00" * int(round(sr * duration_sec)))
            return buf.getvalue()

        sentence = "今年，也非常，隆重的正式的推出给大家，这是我们的四个版型。"
        short_wav = make_wav_bytes(2.064)
        good_wav = make_wav_bytes(4.865)
        mid_wav = make_wav_bytes(2.6)

        with patch.object(server, "_breeze_ready_or_raise"), \
             patch.object(server, "prepare_breeze_ref", return_value=(server.Path("/tmp/r.wav"), "参考台词")):
            # 1) Retries with a new seed and returns the full healthy take
            with patch.object(server.breeze_manager, "synthesize", side_effect=[short_wav, good_wav]) as mock_syn:
                out = server.breeze_tts_call(sentence, ref_audio_url="/tmp/r.wav", ref_text="参考台词", seed=1234)
                self.assertEqual(mock_syn.call_count, 2)
                seeds = [c.kwargs["seed"] for c in mock_syn.call_args_list]
                self.assertEqual(seeds[0], 1234)
                self.assertNotEqual(seeds[1], 1234)
                self.assertAlmostEqual(server._wav_duration_from_bytes(out), 4.865, places=2)

            # 2) If all attempts stay short, keeps the longest WAV candidate
            with patch.object(server.breeze_manager, "synthesize", side_effect=[short_wav, mid_wav, short_wav]) as mock_syn2:
                out2 = server.breeze_tts_call(sentence, ref_audio_url="/tmp/r.wav", ref_text="参考台词")
                self.assertEqual(mock_syn2.call_count, 3)
                self.assertAlmostEqual(server._wav_duration_from_bytes(out2), 2.6, places=2)

            # 3) Normal-length takes and very short lines never trigger unnecessary retries
            with patch.object(server.breeze_manager, "synthesize", return_value=good_wav) as mock_syn3:
                server.breeze_tts_call(sentence, ref_audio_url="/tmp/r.wav", ref_text="参考台词")
                self.assertEqual(mock_syn3.call_count, 1)
            with patch.object(server.breeze_manager, "synthesize", return_value=make_wav_bytes(0.8)) as mock_syn4:
                server.breeze_tts_call("你好", ref_audio_url="/tmp/r.wav", ref_text="参考台词")
                self.assertEqual(mock_syn4.call_count, 1)

    def test_denoise_filter_and_endpoint(self):
        af_std, lbl_std = server.build_denoise_filter("standard")
        self.assertIn("afftdn=", af_std)
        self.assertEqual(lbl_std, "FFT 棚录降噪")

        af_fb, lbl_fb = server.build_denoise_filter("strong")
        self.assertIn("anlmdn=", af_fb)
        self.assertEqual(lbl_fb, "强力双阶降噪")

        with self.assertRaises(HTTPException) as ctx:
            server.api_audio_denoise(server.DenoiseAudioReq(audio_url="../server.py"))
        self.assertEqual(ctx.exception.status_code, 403)

        res = server.api_audio_denoise(server.DenoiseAudioReq(audio_url="/demo_audio/casting/v06.wav", strength="standard", re_transcribe=False))
        self.assertTrue(res["ok"])
        self.assertGreater(res["duration"], 0.0)
        out_file = server.VOICES_DIR / server.Path(res["clean_audio"]).name
        self.assertTrue(out_file.is_file())
        out_file.unlink(missing_ok=True)

    def test_audio_transcribe_endpoint(self):
        fake_segs = [
            {"start": 0.0, "end": 2.0, "text": "第一句参考台词。"},
            {"start": 2.0, "end": 4.2, "text": "第二句参考台词。"},
        ]
        with patch.object(server, "transcribe_audio", return_value=(fake_segs, "qwen3_asr")) as mock_asr:
            res = server.api_audio_transcribe(
                server.TranscribeAudioReq(
                    audio_url="/demo_audio/casting/v06.wav",
                    language_code="zh-CN",
                    asr_engine="auto",
                )
            )
        self.assertTrue(res["ok"])
        self.assertEqual(res["asr_engine"], "qwen3_asr")
        self.assertEqual(res["ref_text"], "第一句参考台词。 第二句参考台词。")
        self.assertEqual(len(res["segments"]), 2)
        mock_asr.assert_called_once()

    def test_normalize_wav_loudness(self):
        with tempfile.TemporaryDirectory() as td:
            quiet_wav = server.Path(td) / "quiet.wav"
            subprocess.run(
                [
                    "ffmpeg", "-hide_banner", "-y",
                    "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
                    "-af", "volume=-10dB",
                    "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le",
                    str(quiet_wav),
                ],
                check=True,
                capture_output=True,
            )
            gain = server.normalize_wav_loudness(quiet_wav)
            self.assertIsNotNone(gain)
            self.assertGreater(gain, 6.0)
            vol = subprocess.run(
                ["ffmpeg", "-hide_banner", "-i", str(quiet_wav), "-af", "volumedetect", "-f", "null", "-"],
                capture_output=True, text=True,
            )
            max_m = re.search(r"max_volume:\s*([-\d.]+)\s*dB", vol.stderr)
            mean_m = re.search(r"mean_volume:\s*([-\d.]+)\s*dB", vol.stderr)
            self.assertIsNotNone(max_m)
            self.assertIsNotNone(mean_m)
            self.assertLessEqual(float(max_m.group(1)), -1.0)
            self.assertGreater(float(mean_m.group(1)), -22.0)

            tiny_wav = server.Path(td) / "tiny.wav"
            tiny_wav.write_bytes(b"RIFF" + b"\x00" * 40)
            self.assertIsNone(server.normalize_wav_loudness(tiny_wav))

            # Regression test: even when integrated LUFS is already within 0.8 dB of target
            # (-14.0 LUFS), a hot/clipping true peak must still pass through alimiter.
            hot_wav = server.Path(td) / "hot_transient.wav"
            subprocess.run(
                [
                    "ffmpeg", "-hide_banner", "-y",
                    "-f", "lavfi",
                    "-i", "aevalsrc='if(lt(mod(t,0.5),0.02),0.999*sin(2*PI*1000*t),0.24*sin(2*PI*440*t))':s=48000:d=3",
                    "-c:a", "pcm_s16le",
                    str(hot_wav),
                ],
                check=True,
                capture_output=True,
            )
            pre_metrics = server._measure_wav_loudness_metrics(hot_wav, target_lufs=-14.0)
            self.assertIsNotNone(pre_metrics)
            pre_i, pre_tp = pre_metrics
            self.assertLess(abs(-14.0 - pre_i), 0.8, f"Expected near-target LUFS, got {pre_i}")
            self.assertIsNotNone(pre_tp)
            self.assertGreater(pre_tp, -1.2)
            hot_gain = server.normalize_wav_loudness(hot_wav, target_lufs=-14.0)
            self.assertIsNotNone(hot_gain)
            vol_hot = subprocess.run(
                ["ffmpeg", "-hide_banner", "-i", str(hot_wav), "-af", "volumedetect", "-f", "null", "-"],
                capture_output=True, text=True,
            )
            max_hot = re.search(r"max_volume:\s*([-\d.]+)\s*dB", vol_hot.stderr)
            self.assertIsNotNone(max_hot)
            self.assertLessEqual(float(max_hot.group(1)), -1.0)

            # Verify peak-aware + loudness-aware SFX normalizer lifts very quiet clips (-31 dB mean / -28 dB peak) cleanly
            quiet_sfx = server.Path(td) / "quiet_sfx.wav"
            subprocess.run(
                [
                    "ffmpeg", "-hide_banner", "-y",
                    "-f", "lavfi", "-i", "sine=frequency=660:duration=2",
                    "-af", "volume=-10dB",
                    "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le",
                    str(quiet_sfx),
                ],
                check=True,
                capture_output=True,
            )
            sfx_gain = server.normalize_sfx_wav(quiet_sfx)
            self.assertIsNotNone(sfx_gain)
            self.assertGreater(sfx_gain, 10.0)
            vol2 = subprocess.run(
                ["ffmpeg", "-hide_banner", "-i", str(quiet_sfx), "-af", "volumedetect", "-f", "null", "-"],
                capture_output=True, text=True,
            )
            max_m2 = re.search(r"max_volume:\s*([-\d.]+)\s*dB", vol2.stderr)
            mean_m2 = re.search(r"mean_volume:\s*([-\d.]+)\s*dB", vol2.stderr)
            self.assertIsNotNone(max_m2)
            self.assertIsNotNone(mean_m2)
            self.assertLessEqual(float(max_m2.group(1)), -1.0)
            self.assertGreater(float(mean_m2.group(1)), -20.0)

            # Verify 24-bit stereo WAV bit depth is preserved and quiet song (~-20 LUFS) lifts to SONG_TARGET_LUFS (-12.0 LUFS)
            quiet_24 = server.Path(td) / "quiet_24.wav"
            subprocess.run(
                [
                    "ffmpeg", "-hide_banner", "-y",
                    "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
                    "-af", "volume=-2dB",
                    "-ar", "48000", "-ac", "2", "-c:a", "pcm_s24le",
                    str(quiet_24),
                ],
                check=True,
                capture_output=True,
            )
            song_gain = server.normalize_wav_loudness(quiet_24, target_lufs=server.SONG_TARGET_LUFS)
            self.assertIsNotNone(song_gain)
            self.assertGreater(song_gain, 5.0)
            import wave
            with wave.open(str(quiet_24), "rb") as w:
                self.assertEqual(w.getsampwidth(), 3)
            after_metrics = server._measure_wav_loudness_metrics(quiet_24, target_lufs=server.SONG_TARGET_LUFS)
            self.assertIsNotNone(after_metrics)
            after_i, after_tp = after_metrics
            self.assertAlmostEqual(after_i, server.SONG_TARGET_LUFS, delta=1.0)
            self.assertIsNotNone(after_tp)
            self.assertLessEqual(after_tp, -1.0)

    def test_rt2_roll_overlaps_rests_and_bounds(self):
        req = server.RollReq(bpm=120, beats=4, style="piano", notes=[
            dict(midi=60, startBeat=0, durationBeats=2),
            dict(midi=60, startBeat=1, durationBeats=0.1),
            dict(midi=64, startBeat=1, durationBeats=0.001),
        ])
        rows = server._roll_frames(req)
        self.assertEqual(len(rows), 50)
        self.assertEqual(len(rows[0]), 128)
        self.assertEqual([rows[i][60] for i in [0, 1, 12, 24, 25]], [2, 1, 2, 1, 0])
        self.assertEqual([rows[i][64] for i in [11, 12, 13]], [0, 2, 0])
        with self.assertRaises(HTTPException):
            server._roll_frames(req.model_copy(update={"beats": 800}))

    def test_backing_mix_keeps_originals(self):
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td).resolve()
            src, backing = root / "source.wav", root / "bass.wav"
            for path in (src, backing):
                with wave.open(str(path), "wb") as w:
                    w.setparams((2, 2, 48000, 0, "NONE", ""))
                    w.writeframes(array.array("h", [30000, 30000] * 48000).tobytes())
            before = src.read_bytes()
            with (patch.object(server, "resolve_local_audio", side_effect=[src, backing]),
                  patch.object(server, "SONGS_DIR", root), patch.object(server, "SFX_DIR", root)):
                res = server.api_sfx_mix(server.BackingMixReq(source_url="src", backing_url="bass",
                                                           source_db=6, backing_db=6))
            self.assertEqual(src.read_bytes(), before)
            self.assertEqual(backing.read_bytes(), before)
            with wave.open(str(root / (res["id"] + ".wav")), "rb") as w:
                self.assertEqual(w.getnframes(), 48000)
                self.assertLess(max(array.array("h", w.readframes(48000))), 32767)

    def test_rt3_partial_frame_and_priming(self):
        def simulate_codec(path, *_):
            buf = io.BytesIO()
            with wave.open(str(path), "rb") as src, wave.open(buf, "wb") as dst:
                self.assertEqual(src.getnframes(), 3 * 1920)
                dst.setparams(src.getparams())
                dst.writeframes(src.readframes(2 * 1920))
            return buf.getvalue()

        with tempfile.TemporaryDirectory() as td:
            path = pathlib.Path(td) / "in.wav"
            with wave.open(str(path), "wb") as src:
                src.setparams((2, 2, 48000, 0, "NONE", ""))
                src.writeframes(bytes(1921 * 4))
            req = server.AccompanimentReq(source_url="test", role="drums")
            with patch.object(server.addon_manager, "generate_accompaniment", side_effect=simulate_codec):
                data = server._render_accompaniment(path, req, 0)
            with wave.open(io.BytesIO(data), "rb") as result:
                self.assertEqual(result.getnframes(), 1921)

    def test_accompaniment_keeps_source_timing_and_role(self):
        manager = server.addon_manager
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            src = root / "input.wav"
            with wave.open(str(src), "wb") as stream:
                stream.setparams((2, 2, 48000, 0, "NONE", ""))
                stream.writeframes(bytes(48000 * 4))
            req = server.AccompanimentReq(source_url="test", role="bass+drums", seed=0, style=" funk ")
            with (
                patch.object(server, "resolve_local_audio", return_value=src),
                patch.object(server, "SFX_DIR", root),
                patch.object(manager, "_ensure_addon_loaded", return_value="rt3"),
                patch.object(manager, "_loopback_request", return_value=(
                    200, {"audio": base64.b64encode(src.read_bytes()).decode()}
                )) as run,
            ):
                result = server.api_sfx_accompany(req)
                self.assertEqual(result["duration"], 1)
                self.assertEqual(result["model_id"], "magenta_rt3")
                payload = run.call_args.kwargs["payload"]["request"]
                self.assertFalse(pathlib.Path(payload["audio"]).exists())
                self.assertEqual(payload, {
                    "audio": payload["audio"], "text": "funk",
                    "options": {"target_role": "bass+drums", "seed": 0},
                })
                with patch.object(server, "probe_duration", return_value=381), self.assertRaises(HTTPException):
                    server.api_sfx_accompany(req)
                self.assertEqual(run.call_count, 1)
        with self.assertRaises(ValidationError):
            server.AccompanimentReq(source_url="test", role="vocals")

    def test_sfx_status_and_generate_endpoint(self):
        health = server.api_health()
        self.assertIn("sfx_ready", health)
        self.assertIn("sfx", health)
        self.assertEqual(
            health["sfx_models"],
            ["stable-audio-3-medium", "stable-audio-3-small-sfx", "stable-audio-3-small-music"],
        )

        with self.assertRaises(ValidationError):
            server.SfxGenerateReq(prompt="", duration=5.0)
        with self.assertRaises(ValidationError):
            server.SfxGenerateReq(prompt="rain", duration=381.0)
        req_380 = server.SfxGenerateReq(prompt="cinematic ambient pad", duration=380.0, track_type="music")
        self.assertEqual(req_380.duration, 380.0)
        self.assertEqual(req_380.track_type, "music")
        self.assertFalse(req_380.auto_translate)
        self.assertTrue(req_380.normalize)

        captured_kwargs = {}

        def fake_sfx_gen(**kwargs):
            captured_kwargs.update(kwargs)
            out_p = kwargs["out_path"]
            subprocess.run(
                ["ffmpeg", "-hide_banner", "-y", "-f", "lavfi", "-i", "sine=frequency=520:duration=2", "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", str(out_p)],
                check=True,
                capture_output=True,
            )
            return {
                "ok": True,
                "sample_rate": 44100,
                "duration": 2.0,
                "elapsed_sec": 0.42,
                "seed": 12345,
                "steps": kwargs["steps"],
                "cfg_scale": kwargs["cfg_scale"],
                "effective_prompt": f"TrackType: SFX, {kwargs['prompt']}",
                "track_type": kwargs["track_type"],
                "normalized": kwargs["normalize"],
                "peak_db": -1.5,
            }

        with patch.object(server.sfx_manager, "generate", side_effect=fake_sfx_gen):
            res = server.api_sfx_generate(
                server.SfxGenerateReq(prompt="crisp sci-fi chime", duration=2.0, steps=8, cfg_scale=1.0, seed=12345)
            )
        self.assertTrue(res["ok"])
        self.assertTrue(res["audio_url"].startswith("/workspace_audio/sfx/sfx_"))
        self.assertEqual(res["seed"], 12345)
        self.assertEqual(res["effective_prompt"], "TrackType: SFX, crisp sci-fi chime")
        self.assertEqual(res["track_type"], "sfx")
        self.assertTrue(res["normalized"])
        self.assertEqual(res["peak_db"], -1.5)
        self.assertIn("model_id", res)
        self.assertFalse(res["translated"])
        self.assertEqual(captured_kwargs["track_type"], "sfx")
        self.assertTrue(captured_kwargs["normalize"])
        out_file = server.resolve_local_audio(res["audio_url"])
        self.assertTrue(out_file.is_file())
        out_file.unlink(missing_ok=True)

    def test_stable_audio_3_catalog_tracktype_normalization_and_routes(self):
        import numpy as np
        import sfx_engine
        import sfx_worker

        # 1. Catalog defaults to medium (5.83 GB, all 3 capabilities)
        self.assertEqual(sfx_engine.DEFAULT_SFX_MODEL_KEY, "medium")
        self.assertEqual([m["id"] for m in sfx_engine.SFX_MODEL_CATALOG], ["medium", "small-sfx", "small-music"])
        med = sfx_engine.SFX_MODEL_MAP["medium"]
        self.assertEqual(med["repo_id"], "mlx-community/stable-audio-3-medium")
        self.assertEqual(med["size_gb"], 5.83)
        self.assertTrue(med["recommended"])
        self.assertEqual(med["capabilities"], ["sfx", "music", "instrument"])

        # 2. TrackType auto-prefix and no double-prefix
        self.assertEqual(sfx_worker.format_track_prompt("雨夜窗檐", "sfx"), "TrackType: SFX, 雨夜窗檐")
        self.assertEqual(sfx_worker.format_track_prompt("温暖胶片配乐", "music"), "TrackType: Music, 温暖胶片配乐")
        self.assertEqual(sfx_worker.format_track_prompt("指弹木吉他", "instrument"), "TrackType: Instrument, 指弹木吉他")
        self.assertEqual(
            sfx_worker.format_track_prompt("TrackType: Music, already prefixed", "sfx"),
            "TrackType: Music, already prefixed",
        )
        self.assertEqual(
            sfx_worker.format_track_prompt("tracktype: SFX, lowercase ok", "music"),
            "tracktype: SFX, lowercase ok",
        )

        # 3. Smart peak normalization (-1.5 dBFS target, +18 dB cap, clean clip, normalize=False passthrough)
        quiet_24db = np.array([0.063, -0.063, 0.03], dtype=np.float32)  # ~ -24 dBFS
        norm_q, did_q, peak_q = sfx_worker.normalize_audio_peak(quiet_24db, normalize=True)
        self.assertTrue(did_q)
        # +18 dB cap on -24 dBFS -> ~ -6 dBFS (peak ~0.50), never distorted
        self.assertAlmostEqual(float(np.max(np.abs(norm_q))), 0.063 * (10.0 ** (18.0 / 20.0)), places=3)
        self.assertGreater(peak_q, -7.0)
        self.assertLessEqual(float(np.max(np.abs(norm_q))), 0.98)

        mid_10db = np.array([0.316, -0.316, 0.1], dtype=np.float32)  # ~ -10 dBFS
        norm_m, did_m, peak_m = sfx_worker.normalize_audio_peak(mid_10db, normalize=True)
        self.assertTrue(did_m)
        self.assertAlmostEqual(float(np.max(np.abs(norm_m))), 10.0 ** (-1.5 / 20.0), places=3)
        self.assertAlmostEqual(peak_m, -1.5, delta=0.05)

        raw_m, did_raw, _ = sfx_worker.normalize_audio_peak(mid_10db, normalize=False)
        self.assertFalse(did_raw)
        self.assertAlmostEqual(float(np.max(np.abs(raw_m))), 0.316, places=4)

        # 4. Native Chinese direct pass-through (auto_translate=False -> zero warning) vs explicit auto_translate=True without key
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("GEMINI_API_KEY", None)
            p_direct, tr_direct, note_direct = server._translate_sfx_prompt_if_needed("雨夜窗檐滴水声", False, None, "sfx")
            self.assertEqual(p_direct, "雨夜窗檐滴水声")
            self.assertFalse(tr_direct)
            self.assertEqual(note_direct, "")

            p_opt, tr_opt, note_opt = server._translate_sfx_prompt_if_needed("雨夜窗檐滴水声", True, None, "sfx")
            self.assertEqual(p_opt, "雨夜窗檐滴水声")
            self.assertFalse(tr_opt)
            self.assertEqual(note_opt, "未配置翻译模型，已直接使用中文原文生成")

        # 5. Manager select / install / delete routes & HF snapshot status
        client = TestClient(server.app)
        with tempfile.TemporaryDirectory() as td:
            td_path = server.Path(td)
            fake_hf = td_path / "hf"
            # Populate a valid small-sfx unified GGUF weight file
            gguf_small = td_path / "models" / "sfx" / "gguf" / "stable-audio-3-small-sfx-q8_0.gguf"
            gguf_small.parent.mkdir(parents=True, exist_ok=True)
            gguf_small.write_bytes(b"0" * 1024)
            fake_bin = td_path / "audiocpp_server"
            fake_bin.write_bytes(b"bin")

            mgr = sfx_engine.SfxEngineManager(td_path, td_path / "work", models_dir=td_path / "models")
            with (
                patch.dict(os.environ, {"HF_HOME": str(fake_hf)}),
                patch.object(sfx_engine, "is_apple_silicon", return_value=True),
                patch("breeze_engine.find_audiocpp_binary", return_value=fake_bin),
                patch("breeze_engine.probe_binary_version", return_value="v0.9.9-97ec890"),
                patch("breeze_engine.is_binary_at_least", return_value=True),
                patch.object(server, "sfx_manager", mgr),
            ):
                # Default active model is medium (not installed), while small-sfx IS installed
                st0 = client.get("/api/local/sfx/status").json()
                self.assertEqual(st0["active_model_id"], "medium")
                self.assertFalse(st0["active_model_ready"])
                self.assertFalse(st0["ready"])
                self.assertTrue(st0["any_model_installed"])
                self.assertEqual(st0["installed_models"], ["small-sfx"])
                self.assertEqual(len(st0["models"]), 3)

                # Invalid select -> 400
                self.assertEqual(client.post("/api/local/sfx/select", json={"model_id": "invalid"}).status_code, 400)

                # Select installed small-sfx -> persists active_model.txt and ready=True
                r_sel = client.post("/api/local/sfx/select", json={"model_id": "small-sfx"})
                self.assertEqual(r_sel.status_code, 200)
                d_sel = r_sel.json()
                self.assertEqual(d_sel["active_model_id"], "small-sfx")
                self.assertTrue(d_sel["active_model_ready"])
                self.assertTrue(d_sel["ready"])
                self.assertEqual((td_path / "work" / "active_model.txt").read_text(encoding="utf-8").strip(), "small-sfx")

                # Install route accepts optional model_id
                with patch.object(mgr, "_install_worker"):
                    r_inst = client.post("/api/local/sfx/install", json={"model_id": "medium"})
                    self.assertEqual(r_inst.status_code, 200)
                    self.assertEqual(mgr.get_active_model_id(), "medium")
                    # Mark install done so delete test is not blocked by 409
                    mgr._set_install("idle", "", 0, "", "medium")

                # Delete small-sfx cache cleanly removes HF directory
                self.assertEqual(client.delete("/api/local/sfx/model/unknown").status_code, 400)
                r_del = client.delete("/api/local/sfx/model/small-sfx")
                self.assertEqual(r_del.status_code, 200)
                self.assertFalse((fake_hf / "hub" / "models--mlx-community--stable-audio-3-small-sfx").exists())
                self.assertEqual(r_del.json()["installed_models"], [])
                self.assertFalse(r_del.json()["any_model_installed"])

    def test_gemini_key_dotenv_persistence_and_custom_preview(self):
        with tempfile.TemporaryDirectory() as td:
            fake_env = server.Path(td) / ".env"
            with patch.object(server, "ENV_FILE", fake_env), patch.dict(os.environ, {}, clear=False):
                os.environ.pop("GEMINI_API_KEY", None)
                res_set = server.api_set_gemini_key(server.GeminiKeyReq(api_key="AIzaSyTestSecret9876"))
                self.assertTrue(res_set["ok"])
                self.assertTrue(res_set["has_gemini_key"])
                self.assertEqual(res_set["masked_gemini_key"], "••••••••9876")
                self.assertEqual(os.environ.get("GEMINI_API_KEY"), "AIzaSyTestSecret9876")
                self.assertIn('GEMINI_API_KEY="AIzaSyTestSecret9876"', fake_env.read_text(encoding="utf-8"))

                res_clr = server.api_set_gemini_key(server.GeminiKeyReq(api_key=""))
                self.assertFalse(res_clr["has_gemini_key"])
                self.assertNotIn("GEMINI_API_KEY", os.environ)

        captured = {}

        def fake_tts(key, model, text, style, voice_id, **kwargs):
            captured["text"] = text
            captured["voice_id"] = voice_id
            return b"RIFF" + b"\x00" * 64

        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}), patch.object(server, "gemini_tts_call", side_effect=fake_tts):
            prev = server.api_cloud_voice_preview("Puck", lang="zh-CN", text="你好，这是自定义试听测试。")
        self.assertTrue(prev["ok"])
        self.assertEqual(captured["text"], "你好，这是自定义试听测试。")
        self.assertEqual(captured["voice_id"], "Puck")
        p = server.resolve_local_audio(prev["audio_url"])
        self.assertTrue(p.is_file())
        p.unlink(missing_ok=True)

    def test_export_master_gaps_mp3_and_role_stems(self):
        items = [
            {
                "title": "01_旁白",
                "text": "夜色压低了老屋的瓦檐。",
                "audio_url": "demo_audio/takes/dlg_01.wav",
                "pause_after": 0.5,
                "role_id": "narrator",
                "role_name": "旁白",
            },
            {
                "title": "02_主角",
                "text": "没事，我就在偏屋凑合一晚。",
                "audio_url": "demo_audio/takes/dlg_02.wav",
                "pause_after": 0.0,
                "role_id": "protagonist",
                "role_name": "主角",
            },
        ]
        d1 = server.probe_duration(server.resolve_local_audio(items[0]["audio_url"]))
        d2 = server.probe_duration(server.resolve_local_audio(items[1]["audio_url"]))
        expected_total = d1 + 0.5 + d2

        # 1. WAV with 0.5s gap silence
        fx_off = server.FxConfig(hpfOn=False, deessOn=False, eqOn=False, levelOn=False, fadeInMs=0)
        resp_wav = server.api_export_master(server.ExportMasterReq(items=items, fx=fx_off, format="wav_voice"))
        wav_path = server.Path(resp_wav.path)
        try:
            self.assertTrue(wav_path.is_file())
            actual_dur = server.probe_duration(wav_path)
            self.assertAlmostEqual(actual_dur, expected_total, delta=0.12)
        finally:
            shutil.rmtree(wav_path.parent, ignore_errors=True)

        # 2. MP3 master export
        resp_mp3 = server.api_export_master(server.ExportMasterReq(items=items, fx=fx_off, format="mp3_voice"))
        mp3_path = server.Path(resp_mp3.path)
        try:
            self.assertTrue(mp3_path.is_file())
            self.assertEqual(resp_mp3.media_type, "audio/mpeg")
            self.assertGreater(mp3_path.stat().st_size, 1000)
        finally:
            shutil.rmtree(mp3_path.parent, ignore_errors=True)

        # 3. ZIP with timeline-aligned per-role stems + gap-aware SRT
        def fake_transcribe(p, lang, eng):
            return ([{"start": 0.0, "end": 1.0, "text": p.stem}], "mock_asr")

        with patch.object(server, "transcribe_audio", side_effect=fake_transcribe):
            resp_zip = server.api_export_master(
                server.ExportMasterReq(items=items, fx=fx_off, format="zip_stems", include_role_stems=True)
            )
        zip_path = server.Path(resp_zip.path)
        try:
            with zipfile.ZipFile(zip_path, "r") as zf:
                names = zf.namelist()
                self.assertIn("master_voice.wav", names)
                self.assertIn("subtitles.srt", names)
                role_stems = [n for n in names if n.startswith("stems_by_role/")]
                self.assertEqual(len(role_stems), 2)
                srt_txt = zf.read("subtitles.srt").decode("utf-8")
                # Second subtitle starts after d1 + 0.5s gap (>= 3.0s)
                self.assertIn("00:00:03,", srt_txt)
            # Verify each role stem matches master duration (frame-0 aligned)
            for stem_f in zip_path.parent.glob("role_*.wav"):
                self.assertAlmostEqual(server.probe_duration(stem_f), expected_total, delta=0.15)
        finally:
            shutil.rmtree(zip_path.parent, ignore_errors=True)

    def test_breeze_30s_ref_and_qwen3_asr_routing(self):
        # 1. Verify local-first auto ASR routing, 503 wrapping, and Chinese 400 error
        fake_wav = server.Path("/tmp/fake_asr.wav")
        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}, clear=False),
            patch.object(server.addon_manager, "is_installed", return_value=True),
            patch.object(server, "_run_qwen3_asr", return_value=[{"start": 0.0, "end": 1.0, "text": "本地识别"}]) as m_qwen,
            patch.object(server, "transcribe_with_gemini") as m_gem,
        ):
            segs, eng = server.transcribe_audio(fake_wav, "zh-CN", "auto")
            self.assertEqual(eng, "qwen3_asr")
            self.assertEqual(segs[0]["text"], "本地识别")
            m_qwen.assert_called_once()
            m_gem.assert_not_called()

        # Explicit qwen3_asr RuntimeError wraps into clean HTTP 503
        with (
            patch.object(server.addon_manager, "is_installed", return_value=True),
            patch.object(server, "_run_qwen3_asr", side_effect=RuntimeError("server timeout")),
        ):
            with self.assertRaises(HTTPException) as ctx503:
                server.transcribe_audio(fake_wav, "zh-CN", "qwen3_asr")
            self.assertEqual(ctx503.exception.status_code, 503)
            self.assertIn("Qwen3-ASR 识别失败", str(ctx503.exception.detail))

        # Neither Qwen3-ASR nor Gemini API key -> actionable Chinese HTTP 400
        with (
            patch.dict(os.environ, {}, clear=False),
            patch.object(server.addon_manager, "is_installed", return_value=False),
        ):
            os.environ.pop("GEMINI_API_KEY", None)
            with self.assertRaises(HTTPException) as ctx400:
                server.transcribe_audio(fake_wav, "zh-CN", "auto")
            self.assertEqual(ctx400.exception.status_code, 400)
            self.assertIn("尚未安装本地 Qwen3-ASR", str(ctx400.exception.detail))
            self.assertIn("Gemini API Key", str(ctx400.exception.detail))

        # 2. Verify Breeze ref upload keeps 18s uncut and trims 33s to 30s with trimmed=True, forwarding asr_engine
        with tempfile.TemporaryDirectory() as td:
            wav18 = server.Path(td) / "ref18.wav"
            wav33 = server.Path(td) / "ref33.wav"
            subprocess.run(["ffmpeg", "-hide_banner", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=18", "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(wav18)], check=True, capture_output=True)
            subprocess.run(["ffmpeg", "-hide_banner", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=33", "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(wav33)], check=True, capture_output=True)

            seen_engines = []

            def fake_asr(p, lang, eng):
                seen_engines.append(eng)
                return ([{"start": 0.0, "end": 1.0, "text": "测试识别文本。"}], eng)

            with patch.object(server, "transcribe_audio", side_effect=fake_asr):
                up18 = UploadFile(filename="ref18.wav", file=io.BytesIO(wav18.read_bytes()))
                r18 = server.api_breeze_upload_ref(source_audio=up18, language_code="zh-CN", ref_text="", asr_engine="gemini_transcribe")
                up33 = UploadFile(filename="ref33.wav", file=io.BytesIO(wav33.read_bytes()))
                r33 = server.api_breeze_upload_ref(source_audio=up33, language_code="zh-CN", ref_text="", asr_engine="auto")

            try:
                self.assertFalse(r18["trimmed"])
                self.assertAlmostEqual(r18["duration"], 18.0, delta=0.3)
                self.assertTrue(r33["trimmed"])
                self.assertAlmostEqual(r33["duration"], 30.0, delta=0.3)
                self.assertAlmostEqual(r33["original_duration"], 33.0, delta=0.3)
                self.assertEqual(seen_engines, ["gemini_transcribe", "auto"])
            finally:
                server.resolve_local_audio(r18["ref_audio"]).unlink(missing_ok=True)
                server.resolve_local_audio(r33["ref_audio"]).unlink(missing_ok=True)

    def test_static_serving_security_and_favicon(self):
        client = TestClient(server.app)
        for blocked in (
            "/.env",
            "/.env.example",
            "/server.py",
            "/requirements.txt",
            "/workspace_audio/breeze/server.json",
            "/workspace_audio/breeze/server.log",
            "/workspace_audio/sfx_engine/server.log",
            "/workspace_audio/audiocpp_addons/server.json",
            "/workspace_audio/studio_state.json",
            "/app.js",
            "/i18n.js",
            "/styles.css",
            "/assets/../../.env",
            "/assets/%2e%2e/%2e%2e/server.py",
            "/assets/nonexistent_bundle.js",
        ):
            self.assertEqual(client.get(blocked).status_code, 404, f"Expected 404 for {blocked}")

        root_res = client.get("/")
        self.assertEqual(root_res.status_code, 200)
        self.assertIn("text/html", root_res.headers.get("content-type", ""))
        self.assertIn('id="root"', root_res.text)
        self.assertIn("/assets/", root_res.text)

        idx_res = client.get("/index.html")
        self.assertEqual(idx_res.status_code, 200)
        self.assertIn('id="root"', idx_res.text)

        assets_dir = server._get_web_dist_dir() / "assets"
        js_files = sorted(assets_dir.glob("*.js"))
        css_files = sorted(assets_dir.glob("*.css"))
        self.assertTrue(js_files, "Expected at least one built JS asset in frontend/dist/assets")
        self.assertTrue(css_files, "Expected at least one built CSS asset in frontend/dist/assets")

        js_res = client.get(f"/assets/{js_files[0].name}")
        self.assertEqual(js_res.status_code, 200)
        self.assertIn("javascript", js_res.headers.get("content-type", ""))

        css_res = client.get(f"/assets/{css_files[0].name}")
        self.assertEqual(css_res.status_code, 200)
        self.assertIn("text/css", css_res.headers.get("content-type", ""))

        # Missing frontend/dist returns clear HTTP 503 build hint
        with tempfile.TemporaryDirectory() as empty_td:
            with (
                patch.object(server, "WEB_DIST_DIR", server.Path(empty_td) / "missing_dist"),
                patch.object(server, "APP_BUNDLE_DIR", server.Path(empty_td)),
            ):
                missing_res = client.get("/")
                self.assertEqual(missing_res.status_code, 503)
                self.assertIn("npm run build", missing_res.text)

        fav_res = client.get("/favicon.ico")
        self.assertEqual(fav_res.status_code, 200)
        self.assertIn("image/svg+xml", fav_res.headers.get("content-type", ""))
        self.assertIn("<svg", fav_res.text)

    def test_gemini_key_rejects_shell_metachars(self):
        for bad_key in ("$(whoami)", "`id`", 'abc"def', "abc def", "line1\nline2"):
            with self.assertRaises(HTTPException) as ctx:
                server.api_set_gemini_key(server.GeminiKeyReq(api_key=bad_key))
            self.assertEqual(ctx.exception.status_code, 400)

    def test_engine_voice_compatibility_validation(self):
        client = TestClient(server.app)
        # Local breeze voice sent to Gemini cloud model -> 400
        r1 = client.post(
            "/api/tts/synthesize",
            json={"model": "gemini-3.8-flash-tts", "voice_id": "breeze_local", "text": "hello"},
        )
        self.assertEqual(r1.status_code, 400)

        # Gemini cloud voice sent to Breeze with no ref_audio and no persona -> 400
        r2 = client.post(
            "/api/tts/synthesize",
            json={"model": "breeze-tts-2", "voice_id": "Puck", "text": "hello"},
        )
        self.assertEqual(r2.status_code, 400)

        # ADR patch with gemini_api engine + breeze-tts-2 model -> 400
        r3 = client.post(
            "/api/adr/patch",
            json={
                "session_id": "s1",
                "audio_url": "/demo_audio/casting/v06.wav",
                "segments": [{"start": 0.0, "end": 1.0, "text": "hi", "orig_text": "hi"}],
                "target_index": 0,
                "new_text": "hello",
                "engine": "gemini_api",
                "voice_id": "Puck",
                "model": "breeze-tts-2",
            },
        )
        self.assertEqual(r3.status_code, 400)

    def test_voice_remix_preview_only_breeze_and_gemini(self):
        fake_wav = b"RIFF" + b"\x00" * 40
        captured_breeze = {}

        def fake_breeze_call(text, style="", voice_persona="", **kwargs):
            captured_breeze["style"] = style
            captured_breeze["voice_persona"] = voice_persona
            return fake_wav

        with patch.object(server, "breeze_tts_call", side_effect=fake_breeze_call):
            res_b = server.api_voice_remix(
                server.RemixReq(
                    base_voice="breeze_design_123",
                    base_persona="Warm studio voice",
                    pitch_shift="deeper",
                    model="breeze-tts-2",
                    audition_text="测试微调预览",
                    preview_only=True,
                )
            )
        self.assertTrue(res_b["ok"])
        self.assertTrue(res_b["preview_only"])
        self.assertTrue(res_b["audio"].startswith("/workspace_audio/takes/"))
        self.assertEqual(res_b["audio"], res_b["preview_url"])
        self.assertIn("duration", res_b)
        self.assertIn("deeper lower pitch", res_b["direction"])
        # Ensure remix_dir is NOT duplicated across both style and voice_persona
        self.assertEqual(captured_breeze["style"], "")
        self.assertEqual(captured_breeze["voice_persona"].count("deeper lower pitch"), 1)

        captured_gemini = {}

        def fake_http_json(url, payload=None, method="POST", headers=None, timeout=120):
            captured_gemini["payload"] = payload
            return {"key": "voicekey_tmp_123", "sample_audio": {"data": base64.b64encode(fake_wav).decode()}}

        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}):
            with patch.object(server, "http_json", side_effect=fake_http_json):
                res_g = server.api_voice_remix(
                    server.RemixReq(
                        base_voice="Puck",
                        warmth="warmer",
                        model="gemini-3.8-flash-tts",
                        preview_only=True,
                    )
                )
        self.assertTrue(res_g["ok"])
        self.assertTrue(res_g["preview_only"])
        self.assertFalse(captured_gemini["payload"]["store"])
        self.assertTrue(res_g["audio"].startswith("/workspace_audio/takes/"))
        self.assertIn("duration", res_g)

    def test_export_srt_prefers_actual_probed_duration(self):
        real_url = "demo_audio/takes/dlg_01.wav"
        real_dur = server.probe_duration(server.resolve_local_audio(real_url))
        self.assertGreater(real_dur, 1.0)

        def fake_asr(p, lang, eng):
            return ([{"start": 0.0, "end": 0.5, "text": p.stem}], "mock_asr")

        with patch.object(server, "transcribe_audio", side_effect=fake_asr):
            res = server.api_export_srt(
                server.ExportSrtReq(
                    items=[
                        {"audio_url": real_url, "duration": 99.0, "pause_after": 0.0},
                        {"audio_url": "demo_audio/takes/dlg_02.wav", "duration": 99.0, "pause_after": 0.0},
                    ]
                )
            )
        # Second subtitle must start near real_dur (~2.x-4.xs), NOT at stale 99.0s (00:01:39)
        self.assertNotIn("00:01:39", res["srt"])
        expected_ts = server.fmt_srt_ts(real_dur)
        self.assertIn(expected_ts, res["srt"])

    def test_cloud_voice_preview_caches_per_language(self):
        calls = []

        def fake_tts(key, model, text, style, voice_id, **kwargs):
            calls.append(text)
            return b"RIFF" + b"\x00" * 64

        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}), patch.object(server, "gemini_tts_call", side_effect=fake_tts):
            p_en = server.api_cloud_voice_preview("Puck", lang="en-US", text="")
            p_zh = server.api_cloud_voice_preview("Puck", lang="zh-CN", text="")
            p_en2 = server.api_cloud_voice_preview("Puck", lang="en-US", text="")
        self.assertNotEqual(p_en["audio_url"], p_zh["audio_url"])
        self.assertEqual(p_en2["source"], "cache")
        self.assertEqual(len(calls), 2)

    def test_breeze_install_state_unified_running(self):
        with tempfile.TemporaryDirectory() as td:
            mgr = breeze_engine.BreezeTTSManager(server.BASE_DIR, server.Path(td))
            with patch.object(mgr, "_run_install"):
                mgr.start_install()
                self.assertEqual(mgr._install_state["state"], "running")

    def test_export_master_background_cleanup_via_http(self):
        client = TestClient(server.app)
        before_dirs = set(server.EXPORTS_DIR.iterdir())
        res = client.post(
            "/api/export/master",
            json={
                "items": [
                    {"title": "01_test", "audio_url": "demo_audio/takes/dlg_01.wav", "pause_after": 0.0},
                ],
                "fx": {"hpfOn": False, "deessOn": False, "eqOn": False, "levelOn": False, "fadeInMs": 0},
                "format": "wav_voice",
            },
        )
        self.assertEqual(res.status_code, 200)
        self.assertGreater(len(res.content), 1000)
        after_dirs = set(server.EXPORTS_DIR.iterdir())
        self.assertEqual(before_dirs, after_dirs)

    def test_qwen3_asr_v098_contract_memory_lifecycle_and_atomic_upgrade(self):
        import audiocpp_addons
        import breeze_engine
        import sfx_engine
        import sfx_worker

        with tempfile.TemporaryDirectory() as td:
            td_path = server.Path(td)
            mgr = audiocpp_addons.AudioCppAddonManager(td_path, td_path / "addon_work")
            for fp in mgr.addon_file_paths("qwen3_asr"):
                fp.parent.mkdir(parents=True, exist_ok=True)
                fp.write_bytes(b"GGUF" + b"\x00" * 32)

            seen_calls = []

            def fake_loopback(path, payload=None, method="GET", timeout=30):
                seen_calls.append((path, payload))
                if path == "/v1/models/load":
                    return 200, {"ok": True}
                if path == "/v1/audio/transcriptions/details":
                    return 200, {
                        "text": "你好世界。",
                        "sample_rate": 16000,
                        "words": [{"word": "你好世界。", "start_sample": 0, "end_sample": 16000}],
                    }
                if path == "/v1/models":
                    return 200, {"data": [{"id": "addon-qwen3-asr", "loaded": True}]}
                return 200, {"ok": True}

            dummy_wav = td_path / "in.wav"
            dummy_wav.write_bytes(b"RIFF" + b"\x00" * 64)
            with (
                patch.object(mgr, "_ensure_server_running"),
                patch.object(mgr, "_loopback_request", side_effect=fake_loopback),
                patch.object(mgr, "is_running", return_value=True),
                patch.object(mgr, "_get_process_rss_mb", return_value=1420),
            ):
                mgr.run_qwen3_asr(dummy_wav, language="zh-CN", return_timestamps=True)
                load_payload = next(p for ep, p in seen_calls if ep == "/v1/models/load")
                self.assertIn("qwen3_asr.forced_aligner_path", load_payload["session_options"])
                self.assertNotIn("forced_aligner_path", load_payload["session_options"])
                asr_payload = next(p for ep, p in seen_calls if ep == "/v1/audio/transcriptions/details")
                self.assertEqual(asr_payload["options"]["audio_chunk_mode"], "fixed")
                self.assertTrue(asr_payload["options"]["trim_chunk_overlap"])
                self.assertTrue(asr_payload["options"]["return_timestamps"])

                # Live loaded state + RSS memory_mb reported in get_status()
                st = mgr.get_status(force=True)
                self.assertEqual(st["memory_mb"], 1420)
                self.assertEqual(st["loaded_model_id"], "addon-qwen3-asr")
                q_row = next(a for a in st["addons"] if a["id"] == "qwen3_asr")
                self.assertTrue(q_row["loaded"])

            # Unload terminates cleanly and resets status
            with patch.object(mgr, "is_running", return_value=False):
                st_after = mgr.unload()
            self.assertFalse(st_after["running"])
            self.assertEqual(st_after["memory_mb"], 0)
            self.assertEqual(st_after["loaded_model_id"], "")

            # Atomic binary swap + pre_upgrade_hook + managed v0.9.8 precedence
            bin_dir = td_path / "models" / "breeze" / "bin"
            stage_dir = td_path / "models" / "breeze" / ".stage"
            bin_dir.mkdir(parents=True, exist_ok=True)
            stage_dir.mkdir(parents=True, exist_ok=True)
            (bin_dir / "audiocpp_server").write_bytes(b"old-v094")
            (stage_dir / "audiocpp_server").write_bytes(b"new-v098")
            (stage_dir / "model_specs").mkdir()
            (stage_dir / "model_specs" / "qwen3_asr.json").write_text("{}", encoding="utf-8")
            breeze_engine.BreezeTTSManager._atomic_swap_tree(stage_dir, bin_dir)
            self.assertEqual((bin_dir / "audiocpp_server").read_bytes(), b"new-v098")
            self.assertTrue((bin_dir / "model_specs" / "qwen3_asr.json").is_file())

            managed = bin_dir / breeze_engine.AUDIOCPP_BIN_NAME
            managed.write_bytes(b"#!/bin/sh\necho audio.cpp 0.9.8\n")
            managed.chmod(0o755)
            stale = td_path / "stale_v094"
            stale.write_bytes(b"#!/bin/sh\necho audio.cpp 0.9.4\n")
            stale.chmod(0o755)
            with (
                patch.dict(os.environ, {"BREEZE_AUDIOCPP_BIN": str(stale)}, clear=False),
                patch.object(
                    breeze_engine,
                    "probe_binary_version",
                    side_effect=lambda p: breeze_engine.AUDIOCPP_VERSION if p == managed else "v0.9.4",
                ),
            ):
                picked = breeze_engine.find_audiocpp_binary(td_path)
            self.assertEqual(picked, managed)

            bmgr = breeze_engine.BreezeTTSManager(td_path, td_path / "bwork")
            hook_called = []
            bmgr.set_pre_upgrade_hook(lambda: hook_called.append(True))
            with patch.object(bmgr, "is_running", return_value=False):
                bmgr._stop_all_before_binary_swap()
            self.assertEqual(hook_called, [True])

            # SFX max_duration contract (unified audio.cpp GGUF on both macOS & Windows: Medium 380s, Small 120s)
            sfx_mgr = sfx_engine.SfxEngineManager(td_path, td_path / "swork")
            with patch.object(sfx_engine, "is_apple_silicon", return_value=True):
                sst_mac = sfx_mgr.get_status(force=True)
            self.assertEqual(sst_mac["backend"], "audiocpp-gguf")
            self.assertEqual(sst_mac["max_duration"], 380)
            by_id_mac = {m["id"]: m["max_duration"] for m in sst_mac["models"]}
            self.assertEqual(by_id_mac, {"medium": 380, "small-sfx": 120, "small-music": 120})
            with patch.object(sfx_engine, "is_apple_silicon", return_value=False):
                sst_gguf = sfx_mgr.get_status(force=True)
            self.assertEqual(sst_gguf["backend"], "audiocpp-gguf")
            self.assertEqual(sst_gguf["max_duration"], 380)
            self.assertEqual({m["id"]: m["max_duration"] for m in sst_gguf["models"]}, {"medium": 380, "small-sfx": 120, "small-music": 120})
            self.assertEqual(sfx_worker._MAX_DURATION, 380)

            # Parallel fast lifespan shutdown calls all 3 managers with fast=True
            with (
                patch.object(server.breeze_manager, "shutdown") as m_b,
                patch.object(server.addon_manager, "shutdown") as m_a,
                patch.object(server.sfx_manager, "shutdown") as m_s,
            ):
                server._shutdown_all_local_engines(fast=True)
            m_b.assert_called_once_with(fast=True)
            m_a.assert_called_once_with(fast=True)
            m_s.assert_called_once_with(fast=True)

    def test_app_version_health_and_semver(self):
        expected_ver = (server.APP_BUNDLE_DIR / "VERSION").read_text(encoding="utf-8").strip()
        self.assertEqual(server._read_app_version(), expected_ver)
        h = server.api_health()
        self.assertEqual(h["version"], expected_ver)
        self.assertEqual(h["github_repo"], server.GITHUB_REPO)
        self.assertEqual(server._parse_semver("v1.2.3"), (1, 2, 3))
        self.assertEqual(server._parse_semver("2.0"), (2, 0, 0))
        self.assertTrue(server._is_newer_version("1.0.1", "1.0.0"))
        self.assertTrue(server._is_newer_version("v1.1.0", "1.0.9"))
        self.assertFalse(server._is_newer_version("1.0.0", "1.0.0"))
        self.assertFalse(server._is_newer_version("0.9.9", "1.0.0"))

    def test_app_check_update_release_fallback_and_offline(self):
        import urllib.error

        class FakeResp:
            def __init__(self, body: str):
                self._data = body.encode("utf-8")

            def read(self):
                return self._data

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        # 1. Newer GitHub Release + TTL cache hit
        with server._UPDATE_CACHE_LOCK:
            server._UPDATE_CACHE = None
        rel_json = (
            '{"tag_name":"v9.2.0","html_url":"https://github.com/muee91/sonora/releases/tag/v9.2.0",'
            '"body":"New features","published_at":"2026-12-12T00:00:00Z"}'
        )
        with (
            patch.dict(os.environ, {"GITHUB_TOKEN": ""}, clear=False),
            patch.object(server.urllib.request, "urlopen", return_value=FakeResp(rel_json)) as mock_open,
        ):
            r1 = server.api_app_check_update(force=True)
            r2 = server.api_app_check_update(force=False)
        self.assertTrue(r1["ok"])
        self.assertTrue(r1["has_update"])
        self.assertEqual(r1["latest_version"], "9.2.0")
        self.assertEqual(r1["source"], "github_release")
        self.assertEqual(r2["latest_version"], "9.2.0")
        self.assertEqual(mock_open.call_count, 1)

        # 2. HTTP 404 on releases/latest -> fallback to raw main/VERSION
        def fake_404_then_raw(req, timeout=5):
            if "api.github.com" in req.full_url:
                raise urllib.error.HTTPError(req.full_url, 404, "Not Found", {}, None)
            if "github.com/" in req.full_url:
                raise urllib.error.HTTPError(req.full_url, 404, "Not Found", {}, None)
            return FakeResp("9.0.5\n")

        with patch.object(server.urllib.request, "urlopen", side_effect=fake_404_then_raw):
            r_raw = server.api_app_check_update(force=True)
        self.assertTrue(r_raw["ok"])
        self.assertTrue(r_raw["has_update"])
        self.assertEqual(r_raw["latest_version"], "9.0.5")
        self.assertEqual(r_raw["source"], "raw_version")

        # 2b. HTTP 403 rate limit on api.github.com -> fallback to releases/latest redirect
        class FakeRedirectResp(FakeResp):
            def geturl(self):
                return "https://github.com/muee91/sonora/releases/tag/v9.3.0"

        def fake_403_then_redirect(req, timeout=5):
            if "api.github.com" in req.full_url:
                raise urllib.error.HTTPError(req.full_url, 403, "Forbidden", {}, None)
            return FakeRedirectResp("")

        with patch.object(server.urllib.request, "urlopen", side_effect=fake_403_then_redirect):
            r_red = server.api_app_check_update(force=True)
        self.assertTrue(r_red["ok"])
        self.assertTrue(r_red["has_update"])
        self.assertEqual(r_red["latest_version"], "9.3.0")
        self.assertEqual(r_red["source"], "github_release_redirect")
        self.assertEqual(r_red["release_url"], "https://github.com/muee91/sonora/releases/tag/v9.3.0")

        # 3. Offline / network error returns HTTP 200 payload with ok=False
        with patch.object(server.urllib.request, "urlopen", side_effect=OSError("Network unreachable")):
            r_err = server.api_app_check_update(force=True)
        self.assertFalse(r_err["ok"])
        self.assertFalse(r_err["has_update"])
        self.assertIn("Network unreachable", r_err["error"])

    def test_stage_update_preserves_working_assets(self):
        with tempfile.TemporaryDirectory() as td:
            root = server.Path(td)
            dist = root / "dist"
            dist.mkdir()
            (dist / "index.html").write_text("old")
            with patch.object(server, "_run_update_cmd"):
                with self.assertRaises(RuntimeError):
                    server._stage_frontend_update(root, "npm")
            self.assertEqual((dist / "index.html").read_text(), "old")

            def build(cmd, *args, **kwargs):
                stage = server.Path(cmd[-1])
                (stage / "assets").mkdir(parents=True)
                (stage / "assets/app.js").write_text("ok")
                (stage / "index.html").write_text("new")

            with patch.object(server, "_run_update_cmd", side_effect=build):
                server._stage_frontend_update(root, "npm")
            self.assertEqual((dist / "index.html").read_text(), "new")

    def test_app_update_guards_and_clean_pull(self):
        # 1. Non-git directory -> 400
        with tempfile.TemporaryDirectory() as td:
            with patch.object(server, "BASE_DIR", server.Path(td)):
                with self.assertRaises(HTTPException) as ctx1:
                    server.api_app_update()
                self.assertEqual(ctx1.exception.status_code, 400)

        # 2. Dirty tracked working tree -> 409
        with tempfile.TemporaryDirectory() as td:
            root = server.Path(td)
            (root / ".git").mkdir()
            (root / "VERSION").write_text("1.0.0\n", encoding="utf-8")
            with (
                patch.object(server, "BASE_DIR", root),
                patch.object(server, "VERSION_FILE", root / "VERSION"),
                patch.object(server.shutil, "which", return_value="/usr/bin/git"),
                patch.object(
                    server,
                    "_run_update_cmd",
                    side_effect=lambda cmd, *a, **kw: "https://github.com/muee91/sonora.git"
                    if cmd[:2] == ["git", "remote"]
                    else "main"
                    if cmd[:3] == ["git", "rev-parse", "--abbrev-ref"]
                    else " M server.py",
                ),
            ):
                with self.assertRaises(HTTPException) as ctx2:
                    server.api_app_update()
                self.assertEqual(ctx2.exception.status_code, 409)

        # 3. Clean fast-forward pull -> 200
        with tempfile.TemporaryDirectory() as td:
            root = server.Path(td)
            (root / ".git").mkdir()
            (root / "VERSION").write_text("1.0.0\n", encoding="utf-8")
            (root / "requirements.txt").write_text("fastapi\n", encoding="utf-8")

            def fake_cmd(cmd, label, timeout=60, cwd=None):
                if cmd[:2] == ["git", "remote"]:
                    return "https://github.com/muee91/sonora.git"
                if cmd[:2] == ["git", "status"]:
                    return ""
                if cmd[:3] == ["git", "rev-parse", "--abbrev-ref"]:
                    return "main"
                if cmd[:2] == ["git", "rev-parse"]:
                    if (root / "VERSION").read_text(encoding="utf-8").strip() == "1.0.0":
                        return "aaaa1111"
                    return "bbbb2222"
                if cmd[:2] == ["git", "pull"]:
                    (root / "VERSION").write_text("1.1.0\n", encoding="utf-8")
                    return "Updating aaaa1111..bbbb2222"
                return ""

            with (
                patch.object(server, "BASE_DIR", root),
                patch.object(server, "VERSION_FILE", root / "VERSION"),
                patch.object(server.shutil, "which", return_value="/usr/bin/git"),
                patch.object(server, "_run_update_cmd", side_effect=fake_cmd),
                patch.object(server.platform, "system", return_value="Linux"),
            ):
                res = server.api_app_update()
            self.assertTrue(res["ok"])
            self.assertTrue(res["updated"])
            self.assertEqual(res["old_version"], "1.0.0")
            self.assertEqual(res["new_version"], "1.1.0")
            self.assertFalse(res["deps_updated"])
            self.assertNotIn("app_rebuilt", res)
            self.assertTrue(res["restart_required"])

    def test_cross_platform_frozen_paths_concat_and_sfx_windows(self):
        import sfx_engine

        # 1. Windows concat path normalization converts backslashes to forward slashes
        quoted = server._ffmpeg_concat_quote(server.Path("/tmp/a'b/c.wav"))
        self.assertNotIn("\\", quoted.replace("\\'", ""))
        self.assertIn("'\\''", quoted)

        # 2. Frozen sidecar disables one-click git update
        with patch.object(server, "IS_FROZEN", True):
            with server._UPDATE_CACHE_LOCK:
                server._UPDATE_CACHE = None
            with patch.object(server, "_fetch_latest_github_version", return_value={
                "latest_version": "1.0.0",
                "release_url": "https://github.com/muee91/sonora/releases/tag/v1.0.0",
                "release_notes": "",
                "published_at": "",
                "source": "github_release",
            }):
                chk = server.api_app_check_update(force=True)
            self.assertFalse(chk["can_one_click_update"])
            with self.assertRaises(HTTPException) as upd_ctx:
                server.api_app_update()
            self.assertEqual(upd_ctx.exception.status_code, 400)

        # 3. SONORA_DATA_DIR & SONORA_RESOURCE_DIR env override resolution
        with tempfile.TemporaryDirectory() as td:
            with patch.dict(os.environ, {"SONORA_DATA_DIR": td, "SONORA_RESOURCE_DIR": td}):
                self.assertEqual(server._resolve_data_dir(), server.Path(td).resolve())
                self.assertEqual(server._resolve_bundle_dir(), server.Path(td).resolve())

        # 4. sfx_engine Windows Scripts/python.exe & Lib/site-packages/mlx_audio discovery
        with tempfile.TemporaryDirectory() as td:
            root = server.Path(td)
            win_py = root / "models" / "sfx" / ".venv" / "Scripts" / "python.exe"
            win_py.parent.mkdir(parents=True, exist_ok=True)
            win_py.write_text("", encoding="utf-8")
            (root / "models" / "sfx" / ".venv" / "Lib" / "site-packages" / "mlx_audio").mkdir(parents=True, exist_ok=True)
            with (
                patch.object(sfx_engine, "IS_WINDOWS", True),
                patch.object(sfx_engine, "is_apple_silicon", return_value=False),
            ):
                found = sfx_engine.find_sfx_python(root)
                self.assertEqual(found, win_py)
                self.assertTrue(sfx_engine.check_sfx_env_ready(root))

    def test_studio_state_persistence_and_legacy_wkwebview_recovery(self):
        import json
        import sqlite3

        client = TestClient(server.app)
        with tempfile.TemporaryDirectory() as td:
            td_path = server.Path(td)
            state_file = td_path / "studio_state.json"
            webkit_root = td_path / "WebKit"

            # Populated Sonora WKWebView container (UTF-16LE ItemTable format)
            legacy_db = (
                webkit_root
                / "com.local.sonora"
                / "WebsiteData"
                / "Default"
                / "originA"
                / "LocalStorage"
                / "localstorage.sqlite3"
            )
            legacy_db.parent.mkdir(parents=True, exist_ok=True)
            conn = sqlite3.connect(str(legacy_db))
            conn.execute("CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB NOT NULL)")
            legacy_payload = {
                "lang": "zh",
                "model": "breeze-tts-2",
                "localBreezeVoices": [
                    {"id": "breeze_saved_1", "nameZh": "林远", "ref_audio": "/workspace_audio/voices/v1.wav"},
                    {"id": "breeze_saved_2", "nameZh": "40岁女性", "ref_audio": "/workspace_audio/takes/v2.wav"},
                ],
                "quickHistory": [{"id": "qs_1", "text": "测试历史"}],
                "sfxHistory": [],
                "projects": [],
            }
            conn.execute(
                "INSERT INTO ItemTable (key, value) VALUES (?, ?)",
                ("sonora_studio_state_v1", json.dumps(legacy_payload, ensure_ascii=False).encode("utf-16-le")),
            )
            conn.commit()
            conn.close()

            # Empty Sonora container must NOT shadow the populated container's real voices
            new_db = (
                webkit_root
                / "com.local.sonora"
                / "WebsiteData"
                / "Default"
                / "originB"
                / "LocalStorage"
                / "localstorage.sqlite3"
            )
            new_db.parent.mkdir(parents=True, exist_ok=True)
            conn2 = sqlite3.connect(str(new_db))
            conn2.execute("CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB NOT NULL)")
            conn2.execute(
                "INSERT INTO ItemTable (key, value) VALUES (?, ?)",
                ("sonora_studio_state_v1", json.dumps({"localBreezeVoices": [], "quickHistory": []}).encode("utf-16-le")),
            )
            conn2.commit()
            conn2.close()

            orig_recover = server._recover_legacy_wkwebview_state
            with (
                patch.object(server, "STUDIO_STATE_FILE", state_file),
                patch.object(
                    server,
                    "_recover_legacy_wkwebview_state",
                    side_effect=lambda: orig_recover(webkit_root=webkit_root),
                ),
            ):
                # 1. First GET recovers from legacy WKWebView and persists to disk
                r1 = client.get("/api/state")
                self.assertEqual(r1.status_code, 200)
                d1 = r1.json()
                self.assertTrue(d1["ok"])
                self.assertTrue(d1["recovered_from_legacy"])
                self.assertEqual(d1["source"], "wkwebview:com.local.sonora:sonora_studio_state_v1")
                self.assertEqual([v["nameZh"] for v in d1["state"]["localBreezeVoices"]], ["林远", "40岁女性"])
                self.assertTrue(state_file.is_file())

                # 2. Second GET reads directly from disk (one-time recovery)
                r2 = client.get("/api/state")
                self.assertEqual(r2.status_code, 200)
                d2 = r2.json()
                self.assertFalse(d2["recovered_from_legacy"])
                self.assertEqual(d2["source"], "disk")
                self.assertEqual(len(d2["state"]["localBreezeVoices"]), 2)

                # 3. PUT persists updated state atomically
                updated = dict(d2["state"])
                updated["lang"] = "en"
                r_put = client.put("/api/state", json={"state": updated})
                self.assertEqual(r_put.status_code, 200)
                self.assertTrue(r_put.json()["ok"])
                r3 = client.get("/api/state")
                self.assertEqual(r3.json()["state"]["lang"], "en")

            # 4. Empty directory without legacy DB returns state=None cleanly
            empty_state_file = td_path / "empty_state.json"
            with (
                patch.object(server, "STUDIO_STATE_FILE", empty_state_file),
                patch.object(
                    server,
                    "_recover_legacy_wkwebview_state",
                    side_effect=lambda: orig_recover(webkit_root=td_path / "NoWebKit"),
                ),
            ):
                r_empty = client.get("/api/state")
                self.assertEqual(r_empty.status_code, 200)
                self.assertEqual(
                    r_empty.json(),
                    {"ok": True, "state": None, "recovered_from_legacy": False, "source": "empty"},
                )

    def test_realtime_download_progress_watchers_and_cache_bypass(self):
        from collections import deque
        import breeze_engine
        import sfx_engine

        # 1. _measure_hf_blobs_bytes sums .incomplete + completed blobs and ignores .lock
        with tempfile.TemporaryDirectory() as td:
            fake_hf = server.Path(td) / "hf"
            repo = "mlx-community/stable-audio-3-medium"
            blobs = fake_hf / "hub" / "models--mlx-community--stable-audio-3-medium" / "blobs"
            blobs.mkdir(parents=True, exist_ok=True)
            (blobs / "abc123").write_bytes(b"x" * (2 * 1024 * 1024))
            (blobs / "def456.incomplete").write_bytes(b"y" * (3 * 1024 * 1024))
            (blobs / "def456.incomplete.lock").write_bytes(b"z" * (1024 * 1024))
            with patch.dict(os.environ, {"HF_HOME": str(fake_hf)}):
                measured = sfx_engine._measure_hf_blobs_bytes(repo)
            self.assertEqual(measured, 5 * 1024 * 1024)

        # 2. Sliding-window speed_mbps, mapped percent & formatted message
        samples = deque()
        total_b = 100 * 1024 * 1024  # 100 MB
        p1 = sfx_engine._compute_download_progress(20 * 1024 * 1024, total_b, samples, now=10.0, min_pct=10, max_pct=98)
        self.assertEqual(p1["speed_mbps"], 0.0)
        self.assertEqual(p1["downloaded_mb"], 20.0)
        self.assertEqual(p1["total_mb"], 100.0)
        self.assertEqual(p1["percent"], 28)  # 10 + 0.2 * 88 = 27.6 -> 28

        p2 = sfx_engine._compute_download_progress(40 * 1024 * 1024, total_b, samples, now=12.0, min_pct=10, max_pct=98)
        self.assertAlmostEqual(p2["speed_mbps"], 10.0, delta=0.1)
        self.assertEqual(p2["downloaded_mb"], 40.0)
        self.assertEqual(p2["percent"], 45)  # 10 + 0.4 * 88 = 45.2 -> 45

        msg_gb = sfx_engine._format_download_message("Stable Audio 3 Medium", 1454.1, 5970.0, 18.4)
        self.assertIn("1.42 GB / 5.83 GB", msg_gb)
        self.assertIn("18.4 MB/s", msg_gb)
        msg_mixed_small = sfx_engine._format_download_message("Qwen3-ASR", 48.2, 2140.16, 15.0)
        self.assertIn("48.2 MB / 2.09 GB", msg_mixed_small)
        msg_mixed_mid = sfx_engine._format_download_message("Qwen3-ASR", 312.4, 2140.16, 15.0)
        self.assertIn("312 MB / 2.09 GB", msg_mixed_mid)
        msg_mb = sfx_engine._format_download_message("Voice Isolator", 128.0, 244.0, 12.5)
        self.assertIn("128 MB / 244 MB", msg_mb)
        self.assertIn("12.5 MB/s", msg_mb)

        # 3. Unified progress keys & status cache bypass while running on SFX and Breeze
        required_keys = {"state", "percent", "downloaded_mb", "total_mb", "speed_mbps", "message", "error"}
        with tempfile.TemporaryDirectory() as td:
            td_path = server.Path(td)
            sfx_mgr = sfx_engine.SfxEngineManager(td_path, td_path / "sfx_work")
            with patch.object(sfx_mgr, "_probe_worker_health", return_value=None):
                st_idle = sfx_mgr.get_status()
                self.assertTrue(required_keys.issubset(st_idle["install"].keys()))
                sfx_mgr._set_install(
                    "running", "weights", 33, "tick1", "medium", downloaded_mb=1200.0, total_mb=5970.0, speed_mbps=22.4
                )
                st_t1 = sfx_mgr.get_status()
                self.assertEqual(st_t1["install"]["percent"], 33)
                self.assertEqual(st_t1["install"]["speed_mbps"], 22.4)
                sfx_mgr._set_install(
                    "running", "weights", 47, "tick2", "medium", downloaded_mb=2100.0, total_mb=5970.0, speed_mbps=25.1
                )
                st_t2 = sfx_mgr.get_status()
                self.assertEqual(st_t2["install"]["percent"], 47)
                self.assertEqual(st_t2["install"]["downloaded_mb"], 2100.0)
                self.assertEqual(st_t2["install"]["speed_mbps"], 25.1)

            breeze_mgr = breeze_engine.BreezeTTSManager(td_path, td_path / "breeze_work")
            with patch.object(breeze_mgr, "is_running", return_value=False):
                bst_idle = breeze_mgr.get_status()
                self.assertTrue(required_keys.issubset(bst_idle["install"].keys()))
                with breeze_mgr._lock:
                    breeze_mgr._install_state.update({
                        "state": "running",
                        "percent": 41,
                        "downloaded_mb": 1900.0,
                        "total_mb": 4700.0,
                        "speed_mbps": 19.8,
                        "message": "tick",
                        "error": "",
                    })
                bst_live = breeze_mgr.get_status()
                self.assertEqual(bst_live["install"]["percent"], 41)
                self.assertEqual(bst_live["install"]["speed_mbps"], 19.8)

    def test_audiocpp_v098_addons_vc_denoise_and_qwen3_asr(self):
        import audiocpp_addons
        import breeze_engine

        # 1. breeze_engine version constants & version comparator (unified v0.9.10-preview)
        self.assertEqual(breeze_engine.AUDIOCPP_MAC_VERSION, "v0.9.10-preview")
        self.assertEqual(breeze_engine.AUDIOCPP_WIN_VERSION, "v0.9.10-preview")
        self.assertIn(
            "0xShug0/audio.cpp/releases/download/v0.9.10-preview/",
            breeze_engine.AUDIOCPP_MAC_ARM64_URL,
        )
        self.assertIn("macos-arm64-metal.tar.gz", breeze_engine.AUDIOCPP_MAC_ARM64_URL)
        self.assertIn("windows-x64-vulkan-portable.zip", breeze_engine.AUDIOCPP_WIN_VULKAN_URL)
        self.assertIn("windows-x64-cpu-portable.zip", breeze_engine.AUDIOCPP_WIN_CPU_URL)
        self.assertTrue(breeze_engine.is_binary_at_least("v0.9.9-97ec890", "v0.9.8-mr3-acemusic"))
        self.assertTrue(breeze_engine.is_binary_at_least("v0.9.8", "v0.9.8"))
        self.assertTrue(breeze_engine.is_binary_at_least("0.9.9", "v0.9.8"))
        self.assertTrue(breeze_engine.is_binary_at_least("v0.9.10-preview", "v0.9.9"))
        self.assertTrue(breeze_engine.is_binary_at_least("v0.9.10-preview", "v0.9.10-preview"))
        self.assertTrue(breeze_engine.is_binary_at_least("v0.9.10", "v0.9.10-preview"))
        self.assertFalse(breeze_engine.is_binary_at_least("v0.9.10-preview", "v0.9.10"))
        self.assertFalse(breeze_engine.is_binary_at_least("v0.9.9-sonora-f259fede", "v0.9.10-preview"))
        self.assertFalse(breeze_engine.is_binary_at_least("v0.9.9-97ec890", "v0.9.10-preview"))
        self.assertFalse(breeze_engine.is_binary_at_least("v0.9.4", "v0.9.8"))
        self.assertFalse(breeze_engine.is_binary_at_least("", "v0.9.8"))

        # 2. Qwen3 word timestamp grouping into sentence segments
        words = [
            {"word": "你好", "start_sample": 0, "end_sample": 8000},
            {"word": "世界。", "start_sample": 8000, "end_sample": 16000},
            {"word": "欢迎", "start_sample": 24000, "end_sample": 32000},
            {"word": "回来！", "start_sample": 32000, "end_sample": 40000},
        ]
        grouped = audiocpp_addons.group_qwen3_words_to_segments(words, sample_rate=16000)
        self.assertEqual(len(grouped), 2)
        self.assertEqual(
            grouped[0],
            {
                "start": 0.0,
                "end": 1.0,
                "text": "你好世界。",
                "words": [
                    {"text": "你好", "start": 0.0, "end": 0.5},
                    {"text": "世界。", "start": 0.5, "end": 1.0},
                ],
            },
        )
        self.assertEqual(
            grouped[1],
            {
                "start": 1.5,
                "end": 2.5,
                "text": "欢迎回来！",
                "words": [
                    {"text": "欢迎", "start": 1.5, "end": 2.0},
                    {"text": "回来！", "start": 2.0, "end": 2.5},
                ],
            },
        )

        # 3. Addon catalog, status, install, delete, VC, Voice Isolator denoise, and Qwen3-ASR routing
        client = TestClient(server.app)
        with tempfile.TemporaryDirectory() as td:
            td_path = server.Path(td)
            mgr = audiocpp_addons.AudioCppAddonManager(td_path, td_path / "work")
            # Prepare a tiny real WAV fixture for mocked inference returns
            sample_wav_path = td_path / "sample.wav"
            subprocess.run(
                [
                    "ffmpeg", "-hide_banner", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
                    "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(sample_wav_path),
                ],
                check=True,
                capture_output=True,
            )
            sample_wav_bytes = sample_wav_path.read_bytes()

            with patch.object(server, "addon_manager", mgr):
                # Status exposes all catalog addons & unified 7-key install state
                st0 = client.get("/api/local/addons/status").json()
                self.assertTrue(st0["ok"])
                self.assertEqual(
                    [a["id"] for a in st0["addons"]],
                    [
                        "cosyvoice3_vc",
                        "voice_isolator",
                        "qwen3_asr",
                        "qwen3_asr_1_7b",
                        "ace_step",
                        "heartmula",
                        "soulx_singer_svc",
                        "yingmusic_singer_plus",
                        "ace_step_q8",
                        "ace_step_base_q8",
                        "ace_step_xl_turbo_q8dit",
                        "ace_step_xl_sft_q8dit",
                        "ace_music",
                        "ace_music_q4",
                        "magenta_rt2",
                        "magenta_rt3",
                        "bs_roformer_6stem",
                        "sheetsage2",
                        "yue2",
                        "mulacover",
                        "ace_music_f16",
                        "yingmusic_singer_plus_f32",
                        "stable_audio_medium_f16",
                        "stable_audio_small_music_f16",
                        "stable_audio_small_sfx_f16",
                        "mel_band_roformer",
                        "bs_roformer_6stem_f32",
                        "mossformer2_se_48k",
                        "mossformer2_sr_48k",
                        "fish_s2_pro",
                        "fish_s2_pro_bf16",
                        "indextts25",
                        "voxcpm2",
                        "soulx_singer_svs",
                        "soulx_singer_svc_f16",
                        "rosvot",
                        "vevo2",
                        "seed_vc",
                        "muscriptor_large",
                        "muscriptor_medium",
                    ],
                )
                self.assertTrue(
                    {"state", "percent", "downloaded_mb", "total_mb", "speed_mbps", "message", "error"}.issubset(
                        st0["install"].keys()
                    )
                )

                # Invalid install / delete -> 400
                self.assertEqual(client.post("/api/local/addons/install", json={"addon_id": "nope"}).status_code, 400)
                self.assertEqual(client.delete("/api/local/addons/nope").status_code, 400)

                # Install route starts worker & returns queued/running state; delete cancels & cleans cleanly
                with patch.object(mgr, "_install_worker"):
                    r_inst = client.post("/api/local/addons/install", json={"addon_id": "voice_isolator"})
                    self.assertEqual(r_inst.status_code, 200)
                    self.assertIn(r_inst.json()["install"]["state"], ("queued", "running"))
                    self.assertIn("voice_isolator", r_inst.json()["installs"])
                    # Deleting while queued/downloading cancels & removes partial cache cleanly (200)
                    r_del_active = client.delete("/api/local/addons/voice_isolator")
                    self.assertEqual(r_del_active.status_code, 200)
                    self.assertNotIn("voice_isolator", r_del_active.json()["installs"])

                # VC fails loudly with 400 when cosyvoice3_vc is NOT installed
                r_vc_missing = client.post(
                    "/api/vc/convert",
                    data={"source_audio_url": "/demo_audio/casting/v01.wav", "target_voice_id": "breeze_preset_06"},
                )
                self.assertEqual(r_vc_missing.status_code, 400)

                # Voice Isolator explicit mode fails loudly with 400 when not installed
                r_vi_missing = client.post(
                    "/api/audio/denoise",
                    json={"audio_url": "/demo_audio/casting/v06.wav", "mode": "voice_isolator", "re_transcribe": False},
                )
                self.assertEqual(r_vi_missing.status_code, 400)

                # Qwen3-ASR explicit mode fails loudly with 400 when not installed
                with self.assertRaises(HTTPException) as q_ctx:
                    server.transcribe_audio(sample_wav_path, language="zh-CN", engine="qwen3_asr")
                self.assertEqual(q_ctx.exception.status_code, 400)

                # Populate fake installed GGUF files for all 3 addons
                for aid in ("cosyvoice3_vc", "voice_isolator", "qwen3_asr"):
                    for fp in mgr.addon_file_paths(aid):
                        fp.parent.mkdir(parents=True, exist_ok=True)
                        fp.write_bytes(b"GGUF" + b"\x00" * 64)
                    self.assertTrue(mgr.is_installed(aid))

                # Out-of-range speed -> 400
                r_vc_bad_spd = client.post(
                    "/api/vc/convert",
                    data={
                        "source_audio_url": "/demo_audio/casting/v01.wav",
                        "target_voice_id": "breeze_preset_06",
                        "speed": "3.5",
                    },
                )
                self.assertEqual(r_vc_bad_spd.status_code, 400)

                # VC success with mocked run_voice_conversion
                with patch.object(mgr, "run_voice_conversion", return_value=sample_wav_bytes) as mock_vc:
                    r_vc = client.post(
                        "/api/vc/convert",
                        data={
                            "source_audio_url": "/demo_audio/casting/v01.wav",
                            "target_voice_id": "breeze_preset_06",
                            "speed": "1.1",
                        },
                    )
                self.assertEqual(r_vc.status_code, 200)
                vc_data = r_vc.json()
                self.assertTrue(vc_data["ok"])
                self.assertTrue(vc_data["audio"].startswith("/workspace_audio/takes/vc_"))
                self.assertEqual(vc_data["model"], "cosyvoice3-vc")
                self.assertGreater(vc_data["duration"], 0.5)
                mock_vc.assert_called_once()
                server.resolve_local_audio(vc_data["audio"]).unlink(missing_ok=True)

                # Denoise prefers voice_isolator in auto mode & honors ffmpeg_only
                with patch.object(mgr, "run_voice_isolation", return_value=sample_wav_bytes) as mock_vi:
                    r_dn_vi = client.post(
                        "/api/audio/denoise",
                        json={"audio_url": "/demo_audio/casting/v06.wav", "mode": "auto", "re_transcribe": False},
                    )
                self.assertEqual(r_dn_vi.status_code, 200)
                dn_vi = r_dn_vi.json()
                self.assertEqual(dn_vi["engine"], "voice_isolator")
                self.assertIn("Voice Isolator", dn_vi["method"])
                mock_vi.assert_called_once()
                server.resolve_local_audio(dn_vi["clean_audio"]).unlink(missing_ok=True)

                r_dn_ff = client.post(
                    "/api/audio/denoise",
                    json={"audio_url": "/demo_audio/casting/v06.wav", "mode": "ffmpeg_only", "re_transcribe": False},
                )
                self.assertEqual(r_dn_ff.status_code, 200)
                self.assertEqual(r_dn_ff.json()["engine"], "ffmpeg")
                server.resolve_local_audio(r_dn_ff.json()["clean_audio"]).unlink(missing_ok=True)

                # Qwen3-ASR preferred in auto mode without Gemini key & produces aligned segments
                fake_qwen_res = {
                    "text": "测试方言对齐。",
                    "sample_rate": 16000,
                    "words": [{"word": "测试方言对齐。", "start_sample": 0, "end_sample": 16000}],
                }
                with (
                    patch.dict(os.environ, {}, clear=False),
                    patch.object(mgr, "run_qwen3_asr", return_value=fake_qwen_res) as mock_qasr,
                ):
                    os.environ.pop("GEMINI_API_KEY", None)
                    segs, used_eng = server.transcribe_audio(sample_wav_path, language="zh-CN", engine="auto")
                self.assertEqual(used_eng, "qwen3_asr")
                self.assertEqual(
                    segs,
                    [
                        {
                            "start": 0.0,
                            "end": 1.0,
                            "text": "测试方言对齐。",
                            "words": [{"text": "测试方言对齐。", "start": 0.0, "end": 1.0}],
                        }
                    ],
                )
                mock_qasr.assert_called_once()

                # Delete addon removes directory cleanly
                r_del = client.delete("/api/local/addons/voice_isolator")
                self.assertEqual(r_del.status_code, 200)
                self.assertFalse(mgr.is_installed("voice_isolator"))
                self.assertFalse(mgr.addon_dir("voice_isolator").exists())

    def test_phase2_song_generation_cover_and_stem_separation(self):
        import audiocpp_addons

        # 1. Verify catalog filenames (BF16 for ace_step, bundled bs_roformer in soulx_singer_svc)
        ace_spec = audiocpp_addons.ADDON_MAP["ace_step"]
        self.assertEqual(ace_spec["files"][0]["filename"], "ace-step-1.5-turbo-bf16.gguf")
        self.assertNotIn("q8_0", ace_spec["files"][0]["url"])
        hm_spec = audiocpp_addons.ADDON_MAP["heartmula"]
        self.assertEqual(hm_spec["files"][0]["filename"], "heartmula-q8_0.gguf")
        sx_spec = audiocpp_addons.ADDON_MAP["soulx_singer_svc"]
        self.assertEqual(
            [f["filename"] for f in sx_spec["files"]],
            ["soulx-singer-svc-q8_0.gguf", "bs-roformer-ep368-q8_0.gguf"],
        )

        client = TestClient(server.app)
        with tempfile.TemporaryDirectory() as td:
            td_path = server.Path(td)
            mgr = audiocpp_addons.AudioCppAddonManager(td_path, td_path / "work")

            # Generate a tiny real 44.1kHz stereo WAV fixture so FFmpeg mixing runs for real
            wav_path = td_path / "fixture.wav"
            subprocess.run(
                [
                    "ffmpeg", "-hide_banner", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
                    "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", str(wav_path),
                ],
                check=True,
                capture_output=True,
            )
            wav_bytes = wav_path.read_bytes()
            wav_b64 = base64.b64encode(wav_bytes).decode("ascii")

            with patch.object(server, "addon_manager", mgr):
                # Health exposes Phase 2 flags (all false before install)
                h0 = client.get("/api/health").json()
                self.assertFalse(h0["song_ready"])
                self.assertFalse(h0["cover_ready"])
                self.assertEqual(h0["song_model"], "ace_step")

                # Missing models fail loudly with 400
                r_song_missing = client.post(
                    "/api/music/song",
                    json={"lyrics": "[verse]\n夜色落下来", "style_prompt": "warm pop ballad"},
                )
                self.assertEqual(r_song_missing.status_code, 400)
                r_cov_missing = client.post(
                    "/api/music/cover",
                    data={"source_audio_url": "/demo_audio/casting/v01.wav", "target_voice_id": "breeze_preset_06"},
                )
                self.assertEqual(r_cov_missing.status_code, 400)

                # Select song model persists cleanly
                r_sel = client.post("/api/local/addons/select-song-model", json={"model_id": "heartmula"})
                self.assertEqual(r_sel.status_code, 200)
                self.assertEqual(r_sel.json()["song_model"], "heartmula")
                self.assertEqual(mgr.get_song_model(), "heartmula")
                self.assertEqual(
                    client.post("/api/local/addons/select-song-model", json={"model_id": "bad"}).status_code, 422
                )

                # Populate fake installed GGUFs for all 3 Phase 2 addons
                for aid in ("ace_step", "heartmula", "soulx_singer_svc"):
                    for fp in mgr.addon_file_paths(aid):
                        fp.parent.mkdir(parents=True, exist_ok=True)
                        fp.write_bytes(b"GGUF" + b"\x00" * 64)
                    self.assertTrue(mgr.is_installed(aid))
                mgr.invalidate_status_cache()

                h1 = client.get("/api/health").json()
                self.assertTrue(h1["song_ready"])
                self.assertTrue(h1["cover_ready"])

                # Capture exact load & run payloads sent to audiocpp_server
                calls = []

                def fake_loopback(path, payload=None, method="GET", timeout=30):
                    calls.append((path, payload))
                    if path == "/v1/models/load":
                        return 200, {"ok": True}
                    if path == "/v1/tasks/run":
                        mdl = (payload or {}).get("model")
                        if mdl == "addon-bs-roformer":
                            return 200, {
                                "named_audio_outputs": [
                                    {"id": "vocals", "audio": wav_b64, "sample_rate": 44100, "channels": 2},
                                    {"id": "instrumental", "audio": wav_b64, "sample_rate": 44100, "channels": 2},
                                ]
                            }
                        return 200, {"audio": wav_b64, "sample_rate": 48000, "channels": 2}
                    return 200, {"status": "ok"}

                with (
                    patch.dict(os.environ, {"SONORA_MEM_SAVER": "1"}, clear=False),
                    patch.object(mgr, "_ensure_server_running"),
                    patch.object(mgr, "_loopback_request", side_effect=fake_loopback),
                ):
                    # 2. ACE-Step 1.5 Turbo with reference_voice_audio_url -> mem_saver & use_cot_caption=False
                    r_ace = client.post(
                        "/api/music/song",
                        json={
                            "lyrics": "[verse]\n风吹过海面\n[chorus]\n我们在星光下歌唱",
                            "style_prompt": "cinematic mandopop ballad, piano, warm vocal",
                            "model_id": "ace_step",
                            "language": "zh",
                            "duration_sec": 30,
                            "bpm": 92,
                            "keyscale": "C major",
                            "seed": 42,
                            "reference_voice_audio_url": "/demo_audio/casting/v06.wav",
                        },
                    )
                    self.assertEqual(r_ace.status_code, 200, r_ace.text)
                    ace_data = r_ace.json()
                    self.assertTrue(ace_data["ok"])
                    self.assertEqual(ace_data["model_id"], "ace_step")
                    self.assertTrue(ace_data["audio_url"].startswith("/workspace_audio/songs/song_"))
                    ace_file = server.resolve_local_audio(ace_data["audio_url"])
                    self.assertTrue(ace_file.is_file())
                    ace_file.unlink(missing_ok=True)

                    ace_load = next(p for ep, p in calls if ep == "/v1/models/load" and p["id"] == "addon-ace-step")
                    self.assertEqual(ace_load["session_options"], {"ace_step.mem_saver": True})
                    ace_run = next(p for ep, p in calls if ep == "/v1/tasks/run" and p["model"] == "addon-ace-step")
                    ace_opts = ace_run["request"]["options"]
                    self.assertEqual(ace_opts["route"], "text2music")
                    self.assertEqual(ace_opts["num_inference_steps"], 8)
                    self.assertEqual(ace_opts["bpm"], 92)
                    self.assertEqual(ace_opts["keyscale"], "C major")
                    self.assertIn("reference_audio", ace_opts)
                    self.assertFalse(ace_opts["use_cot_caption"])
                    self.assertEqual(ace_opts["language"], "zh")

                    # 2b. ACE-Step with empty / "auto" language omits options["language"] (no forced "zh")
                    for auto_lang in ("", "auto", None):
                        r_auto = client.post(
                            "/api/music/song",
                            json={
                                "lyrics": "[verse]\nUnder the midnight sky",
                                "style_prompt": "indie acoustic ballad",
                                "model_id": "ace_step",
                                "language": auto_lang,
                                "duration_sec": 30,
                            },
                        )
                        self.assertEqual(r_auto.status_code, 200, r_auto.text)
                        server.resolve_local_audio(r_auto.json()["audio_url"]).unlink(missing_ok=True)
                        last_ace_run = [p for ep, p in calls if ep == "/v1/tasks/run" and p["model"] == "addon-ace-step"][-1]
                        self.assertNotIn("language", last_ace_run["request"]["options"])

                    # 3. HeartMuLa 3B via auto (selected preference) -> mem_saver, lyrics + tags, NO artifacts
                    r_hm = client.post(
                        "/api/music/song",
                        json={
                            "lyrics": "[Verse]\n夜色落下来\n[Chorus]\n唱完这首歌",
                            "style_prompt": "pop,warm,piano,clear vocal",
                            "model_id": "auto",
                            "duration_sec": 45,
                            "seed": 123,
                        },
                    )
                    self.assertEqual(r_hm.status_code, 200, r_hm.text)
                    hm_data = r_hm.json()
                    self.assertEqual(hm_data["model_id"], "heartmula")
                    server.resolve_local_audio(hm_data["audio_url"]).unlink(missing_ok=True)

                    hm_load = next(p for ep, p in calls if ep == "/v1/models/load" and p["id"] == "addon-heartmula")
                    self.assertEqual(hm_load["session_options"], {"heartmula.mem_saver": True})
                    hm_run = next(p for ep, p in calls if ep == "/v1/tasks/run" and p["model"] == "addon-heartmula")
                    self.assertNotIn("artifacts", hm_run["request"])
                    self.assertEqual(hm_run["request"]["options"]["tags"], "pop,warm,piano,clear vocal")
                    self.assertIn("夜色落下来", hm_run["request"]["options"]["lyrics"])

                    # 4. AI Singing Cover (BS-RoFormer sep + SoulX-Singer SVC num_steps + FFmpeg mix)
                    r_bad_pitch = client.post(
                        "/api/music/cover",
                        data={
                            "source_audio_url": "/demo_audio/casting/v01.wav",
                            "target_voice_id": "breeze_preset_06",
                            "pitch_shift": "25",
                        },
                    )
                    self.assertEqual(r_bad_pitch.status_code, 400)

                    r_cov = client.post(
                        "/api/music/cover",
                        data={
                            "source_audio_url": "/demo_audio/casting/v01.wav",
                            "target_voice_id": "breeze_preset_06",
                            "preserve_accompaniment": "true",
                            "auto_pitch_shift": "true",
                            "pitch_shift": "-2",
                            "vocal_gain_db": "1.5",
                            "num_steps": "28",
                            "seed": "2026",
                        },
                    )
                    self.assertEqual(r_cov.status_code, 200, r_cov.text)
                    cov_data = r_cov.json()
                    self.assertTrue(cov_data["ok"])
                    self.assertTrue(cov_data["separated"])
                    self.assertTrue(cov_data["audio_url"].startswith("/workspace_audio/covers/cover_"))
                    self.assertTrue(cov_data["vocals_only_url"].startswith("/workspace_audio/covers/cover_vocals_"))
                    self.assertGreater(cov_data["duration"], 0.5)
                    cov_mix_f = server.resolve_local_audio(cov_data["audio_url"])
                    cov_voc_f = server.resolve_local_audio(cov_data["vocals_only_url"])
                    self.assertTrue(cov_mix_f.is_file())
                    self.assertTrue(cov_voc_f.is_file())
                    cov_mix_f.unlink(missing_ok=True)
                    cov_voc_f.unlink(missing_ok=True)

                    # Verify /workspace_audio/songs and /workspace_audio/covers are mounted on FastAPI
                    mount_paths = {getattr(r, "path", "") for r in server.app.routes}
                    self.assertIn("/workspace_audio/songs", mount_paths)
                    self.assertIn("/workspace_audio/covers", mount_paths)

                    sep_load = next(p for ep, p in calls if ep == "/v1/models/load" and p["id"] == "addon-bs-roformer")
                    self.assertEqual(sep_load["family"], "bs_roformer")
                    self.assertEqual(sep_load["task"], "sep")
                    svc_load = next(p for ep, p in calls if ep == "/v1/models/load" and p["id"] == "addon-soulx-svc")
                    self.assertEqual(svc_load["family"], "soulx_singer")
                    self.assertEqual(svc_load["task"], "svc")
                    svc_run = next(p for ep, p in calls if ep == "/v1/tasks/run" and p["model"] == "addon-soulx-svc")
                    svc_opts = svc_run["request"]["options"]
                    self.assertEqual(svc_opts["num_steps"], 28)
                    self.assertNotIn("num_inference_steps", svc_opts)
                    # preserve_accompaniment=True disables free-semitone auto_pitch_shift to prevent off-key clash
                    self.assertFalse(svc_opts["auto_pitch_shift"])
                    self.assertEqual(svc_opts["pitch_shift"], -2)
                    self.assertEqual(svc_opts["seed"], 2026)

    def test_concurrent_addon_downloads_range_resume_cancel_and_eta(self):
        import threading
        import time
        import audiocpp_addons
        import breeze_engine

        # 1. ETA calculation accuracy
        self.assertEqual(
            audiocpp_addons.AudioCppAddonManager._compute_eta_sec(0, 100 * 1024 * 1024, 10.0),
            10,
        )
        self.assertIsNone(
            audiocpp_addons.AudioCppAddonManager._compute_eta_sec(0, 100 * 1024 * 1024, 0.0)
        )
        self.assertIsNone(
            audiocpp_addons.AudioCppAddonManager._compute_eta_sec(100, 100, 10.0)
        )

        with tempfile.TemporaryDirectory() as td:
            td_path = server.Path(td)
            mgr = audiocpp_addons.AudioCppAddonManager(td_path, td_path / "work")

            # Fake installed v0.9.8 binary so binary upgrade step is skipped cross-platform
            fake_bin = td_path / "models" / "breeze" / "bin" / breeze_engine.AUDIOCPP_BIN_NAME
            fake_bin.parent.mkdir(parents=True, exist_ok=True)
            fake_bin.write_bytes(b"#!/bin/sh\necho audio.cpp 0.9.8\n")
            fake_bin.chmod(0o755)

            # 2. HTTP 206 Partial Content breakpoint resume from existing .part file
            vi_dest = mgr.addon_file_paths("voice_isolator")[0]
            vi_part = vi_dest.with_suffix(vi_dest.suffix + ".part")
            vi_part.parent.mkdir(parents=True, exist_ok=True)
            first_half = b"A" * (1024 * 1024)  # 1.0 MB already downloaded
            second_half = b"B" * (512 * 1024)  # 0.5 MB remaining
            vi_part.write_bytes(first_half)

            st_partial = mgr.get_status(force=True)
            vi_row = next(a for a in st_partial["addons"] if a["id"] == "voice_isolator")
            self.assertAlmostEqual(vi_row["partial_mb"], 1.0, delta=0.05)

            seen_range_headers = []

            class FakeRangeResp:
                def __init__(self, data: bytes, start: int, total: int, partial: bool):
                    self._buf = io.BytesIO(data)
                    self.status = 206 if partial else 200
                    self.headers = {
                        "Content-Length": str(len(data)),
                        **({"Content-Range": f"bytes {start}-{start + len(data) - 1}/{total}"} if partial else {}),
                    }

                def read(self, n: int = -1) -> bytes:
                    return self._buf.read(n)

                def __enter__(self):
                    return self

                def __exit__(self, *args):
                    return False

            def fake_urlopen_resume(req, timeout=60):
                rng = req.get_header("Range") or ""
                seen_range_headers.append(rng)
                if rng == f"bytes={len(first_half)}-":
                    return FakeRangeResp(second_half, len(first_half), len(first_half) + len(second_half), True)
                return FakeRangeResp(first_half + second_half, 0, len(first_half) + len(second_half), False)

            import hashlib
            with patch.object(audiocpp_addons.urllib.request, "urlopen", side_effect=fake_urlopen_resume):
                got = mgr._download_file_with_progress(
                    "https://example.invalid/vi.gguf",
                    vi_dest,
                    "voice_isolator",
                    "Voice Isolator",
                    0,
                    len(first_half) + len(second_half),
                    cancel_event=threading.Event(),
                    expected_bytes=len(first_half) + len(second_half),
                    expected_digest=hashlib.sha256(first_half + second_half).hexdigest(),
                )
            self.assertEqual(seen_range_headers, [f"bytes={len(first_half)}-"])
            self.assertEqual(got, len(first_half) + len(second_half))
            self.assertTrue(vi_dest.is_file())
            self.assertFalse(vi_part.exists())
            self.assertEqual(vi_dest.read_bytes(), first_half + second_half)

            # 3. Concurrent downloads for 2 addons + per-addon cancel preserving .part
            gate = threading.Event()
            second_read_urls: set[str] = set()
            started_lock = threading.Lock()

            class SlowChunkResp:
                def __init__(self, url: str, total_chunks: int = 8):
                    self._url = url
                    self._total_chunks = total_chunks
                    self._chunks_left = total_chunks
                    self.status = 200
                    self.headers = {"Content-Length": str(total_chunks * 256 * 1024)}

                def read(self, n: int = -1) -> bytes:
                    if self._chunks_left <= 0:
                        return b""
                    is_first = self._chunks_left == self._total_chunks
                    self._chunks_left -= 1
                    # Return chunk 1 immediately so fh.write(chunk) runs before blocking in read #2
                    if not is_first:
                        with started_lock:
                            second_read_urls.add(self._url)
                        gate.wait(timeout=5.0)
                    return b"Z" * (256 * 1024)

                def __enter__(self):
                    return self

                def __exit__(self, *args):
                    return False

            def fake_urlopen_concurrent(req, timeout=60):
                return SlowChunkResp(req.full_url, total_chunks=4)

            ace_dest = mgr.addon_file_paths("ace_step")[0]
            ace_part = ace_dest.with_suffix(ace_dest.suffix + ".part")

            payload = b"Z" * (4 * 256 * 1024)
            digest = hashlib.sha256(payload).hexdigest()
            fixtures = {}
            for aid in ("cosyvoice3_vc", "ace_step"):
                spec = audiocpp_addons.ADDON_MAP[aid]
                files = [dict(f, size_bytes=len(payload), sha256=digest) for f in spec["files"]]
                fixtures[aid] = dict(spec, files=files)

            client = TestClient(server.app)
            with (
                patch.object(server, "addon_manager", mgr),
                patch.object(breeze_engine, "probe_binary_version", return_value=breeze_engine.AUDIOCPP_VERSION),
                patch.object(audiocpp_addons, "probe_binary_version", return_value=breeze_engine.AUDIOCPP_VERSION),
                patch.object(audiocpp_addons.urllib.request, "urlopen", side_effect=fake_urlopen_concurrent),
                patch.dict(audiocpp_addons.ADDON_MAP, fixtures),
            ):
                both_paused_after_chunk1 = False
                try:
                    r1 = client.post("/api/local/addons/install", json={"addon_id": "cosyvoice3_vc"})
                    r2 = client.post("/api/local/addons/install", json={"addon_id": "ace_step"})
                    self.assertEqual(r1.status_code, 200, r1.text)
                    self.assertEqual(r2.status_code, 200, r2.text)

                    # Wait until both workers have written chunk 1 and paused on read #2
                    deadline = time.monotonic() + 3.0
                    st_live = {}
                    while time.monotonic() < deadline:
                        st_live = mgr.get_status(force=True)
                        with started_lock:
                            both_paused_after_chunk1 = len(second_read_urls) >= 2
                        if (
                            "cosyvoice3_vc" in st_live.get("installs", {})
                            and "ace_step" in st_live.get("installs", {})
                            and st_live.get("active_downloads", 0) >= 2
                            and both_paused_after_chunk1
                        ):
                            break
                        time.sleep(0.02)
                    self.assertTrue(both_paused_after_chunk1, st_live)
                    self.assertIn("cosyvoice3_vc", st_live["installs"])
                    self.assertIn("ace_step", st_live["installs"])
                    self.assertGreaterEqual(st_live["active_downloads"], 2, st_live)
                    self.assertIn("total_speed_mbps", st_live)

                    # Cancel ace_step mid-download while letting cosyvoice3_vc proceed; verify .part preserved
                    r_cancel = client.post("/api/local/addons/cancel", json={"addon_id": "ace_step"})
                    self.assertEqual(r_cancel.status_code, 200, r_cancel.text)
                    self.assertTrue(r_cancel.json()["ok"])
                finally:
                    gate.set()

                # Wait for both workers to settle cleanly
                for aid in ("cosyvoice3_vc", "ace_step"):
                    w = mgr._worker_threads.get(aid)
                    if w is not None:
                        w.join(timeout=3.0)

                self.assertFalse(ace_dest.exists())
                self.assertTrue(ace_part.is_file())
                self.assertGreater(ace_part.stat().st_size, 0)
                self.assertTrue(mgr.is_installed("cosyvoice3_vc"))

    def test_full_power_wave_asr17b_yingmusic_repaint_vc_steps_and_sa3_380s(self):
        import audiocpp_addons
        import sfx_engine

        client = TestClient(server.app)
        with tempfile.TemporaryDirectory() as td:
            td_path = server.Path(td)
            mgr = audiocpp_addons.AudioCppAddonManager(td_path, td_path / "work")

            # Generate a real 44.1kHz stereo WAV fixture
            wav_path = td_path / "fixture.wav"
            subprocess.run(
                [
                    "ffmpeg", "-hide_banner", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
                    "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", str(wav_path),
                ],
                check=True,
                capture_output=True,
            )
            wav_bytes = wav_path.read_bytes()
            wav_b64 = base64.b64encode(wav_bytes).decode("ascii")

            # 1. Shared aligner path between qwen3_asr & qwen3_asr_1_7b; shared bs-roformer between soulx & yingmusic
            q06_files = mgr.addon_file_paths("qwen3_asr")
            q17_files = mgr.addon_file_paths("qwen3_asr_1_7b")
            self.assertEqual(q06_files[1], q17_files[1])
            sx_files = mgr.addon_file_paths("soulx_singer_svc")
            ym_files = mgr.addon_file_paths("yingmusic_singer_plus")
            self.assertEqual(sx_files[1], ym_files[1])

            # Populate all addon GGUFs
            for aid in ("qwen3_asr_1_7b", "cosyvoice3_vc", "ace_step", "heartmula", "soulx_singer_svc", "yingmusic_singer_plus"):
                for fp in mgr.addon_file_paths(aid):
                    fp.parent.mkdir(parents=True, exist_ok=True)
                    fp.write_bytes(b"GGUF" + b"\x00" * 64)
            mgr.invalidate_status_cache()

            calls = []

            def fake_loopback(path, payload=None, method="GET", timeout=30):
                calls.append((path, payload))
                if path == "/v1/models/load":
                    return 200, {"ok": True}
                if path == "/v1/audio/transcriptions/details":
                    return 200, {
                        "text": "高精度方言识别。",
                        "sample_rate": 16000,
                        "words": [{"word": "高精度方言识别。", "start_sample": 0, "end_sample": 16000}],
                    }
                if path == "/v1/tasks/run":
                    mdl = (payload or {}).get("model")
                    if mdl == "addon-bs-roformer":
                        return 200, {
                            "named_audio_outputs": [
                                {"id": "vocals", "audio": wav_b64, "sample_rate": 44100, "channels": 2},
                                {"id": "instrumental", "audio": wav_b64, "sample_rate": 44100, "channels": 2},
                            ]
                        }
                    return 200, {"audio": wav_b64, "sample_rate": 44100, "channels": 2}
                return 200, {"ok": True}

            with (
                patch.dict(os.environ, {"SONORA_MEM_SAVER": "1"}, clear=False),
                patch.object(server, "addon_manager", mgr),
                patch.object(mgr, "_ensure_server_running"),
                patch.object(mgr, "_loopback_request", side_effect=fake_loopback),
            ):
                # 2. Select ASR 1.7B & Cover YingMusic + health fields
                r_sel_asr = client.post("/api/local/addons/select-asr-model", json={"model_id": "qwen3_asr_1_7b"})
                self.assertEqual(r_sel_asr.status_code, 200)
                self.assertEqual(r_sel_asr.json()["asr_model"], "qwen3_asr_1_7b")
                r_sel_cov = client.post("/api/local/addons/select-cover-model", json={"model_id": "yingmusic_singer_plus"})
                self.assertEqual(r_sel_cov.status_code, 200)
                self.assertEqual(r_sel_cov.json()["cover_model"], "yingmusic_singer_plus")
                h = client.get("/api/health").json()
                self.assertTrue(h["qwen3_asr_ready"])
                self.assertEqual(h["asr_model"], "qwen3_asr_1_7b")
                self.assertEqual(h["cover_model"], "yingmusic_singer_plus")
                self.assertTrue(h["soulx_ready"])
                self.assertTrue(h["yingmusic_ready"])

                # Run Qwen3-ASR 1.7B -> loads addon-qwen3-asr-1-7b with shared aligner
                mgr.run_qwen3_asr(wav_path, language="zh-CN")
                q17_load = next(p for ep, p in calls if ep == "/v1/models/load" and p["id"] == "addon-qwen3-asr-1-7b")
                self.assertEqual(q17_load["session_options"]["qwen3_asr.forced_aligner_path"], str(q06_files[1].resolve()))

                # 3. CosyVoice3 VC mem_saver + num_inference_steps + seed
                r_vc = client.post(
                    "/api/vc/convert",
                    data={
                        "source_audio_url": "/demo_audio/casting/v01.wav",
                        "target_voice_id": "breeze_preset_06",
                        "speed": "1.1",
                        "num_inference_steps": "18",
                        "seed": "777",
                    },
                )
                self.assertEqual(r_vc.status_code, 200, r_vc.text)
                server.resolve_local_audio(r_vc.json()["audio_url"]).unlink(missing_ok=True)
                cv3_load = next(p for ep, p in calls if ep == "/v1/models/load" and p["id"] == "addon-cosyvoice3-vc")
                self.assertEqual(cv3_load["session_options"], {"cosyvoice3.mem_saver": True})
                cv3_run = next(p for ep, p in calls if ep == "/v1/tasks/run" and p["model"] == "addon-cosyvoice3-vc")
                self.assertEqual(cv3_run["request"]["options"]["num_inference_steps"], 18)
                self.assertEqual(cv3_run["request"]["options"]["seed"], 777)

                # 4. Upload source song + ACE-Step repaint + text2music duration_sec=-1 + timesignature + negative_prompt
                r_up = client.post(
                    "/api/music/song/upload-source",
                    files={"source_audio": ("orig.wav", wav_bytes, "audio/wav")},
                )
                self.assertEqual(r_up.status_code, 200, r_up.text)
                src_song_url = r_up.json()["audio_url"]
                try:
                    r_rep = client.post(
                        "/api/music/song",
                        json={
                            "lyrics": "[chorus]\n重绘新副歌",
                            "style_prompt": "bright pop chorus",
                            "model_id": "ace_step",
                            "route": "repaint",
                            "source_song_url": src_song_url,
                            "repainting_start": 0.0,
                            "repainting_end": 1.0,
                            "repaint_mode": "aggressive",
                            "repaint_strength": 0.7,
                            "timesignature": "3",
                            "negative_prompt": "noise, distortion",
                        },
                    )
                    self.assertEqual(r_rep.status_code, 200, r_rep.text)
                    server.resolve_local_audio(r_rep.json()["audio_url"]).unlink(missing_ok=True)
                    rep_run = [p for ep, p in calls if ep == "/v1/tasks/run" and p["model"] == "addon-ace-step"][-1]
                    self.assertEqual(rep_run["request"]["options"]["route"], "repaint")
                    self.assertEqual(rep_run["request"]["options"]["repainting_start"], 0.0)
                    self.assertEqual(rep_run["request"]["options"]["repainting_end"], 1.0)
                    self.assertEqual(rep_run["request"]["options"]["repaint_mode"], "aggressive")
                    self.assertEqual(rep_run["request"]["options"]["timesignature"], "3")
                    self.assertEqual(rep_run["request"]["options"]["negative_prompt"], "noise, distortion")

                    r_auto_len = client.post(
                        "/api/music/song",
                        json={
                            "lyrics": "[verse]\n自动定长",
                            "style_prompt": "folk ballad",
                            "model_id": "ace_step",
                            "duration_sec": -1,
                        },
                    )
                    self.assertEqual(r_auto_len.status_code, 200, r_auto_len.text)
                    server.resolve_local_audio(r_auto_len.json()["audio_url"]).unlink(missing_ok=True)
                    auto_run = [p for ep, p in calls if ep == "/v1/tasks/run" and p["model"] == "addon-ace-step"][-1]
                    self.assertEqual(auto_run["request"]["options"]["duration_sec"], -1.0)
                finally:
                    server.resolve_local_audio(src_song_url).unlink(missing_ok=True)

                # 5. HeartMuLa infinite_mode + temperature + 300s
                r_hm = client.post(
                    "/api/music/song",
                    json={
                        "lyrics": "[Verse]\n超长史诗",
                        "style_prompt": "cinematic,epic,strings",
                        "model_id": "heartmula",
                        "duration_sec": 300,
                        "infinite_mode": True,
                        "temperature": 1.2,
                    },
                )
                self.assertEqual(r_hm.status_code, 200, r_hm.text)
                server.resolve_local_audio(r_hm.json()["audio_url"]).unlink(missing_ok=True)
                hm_run = [p for ep, p in calls if ep == "/v1/tasks/run" and p["model"] == "addon-heartmula"][-1]
                self.assertTrue(hm_run["request"]["options"]["infinite_mode"])
                self.assertEqual(hm_run["request"]["options"]["temperature"], 1.2)
                self.assertEqual(hm_run["request"]["options"]["duration_sec"], 300)

                # 6. SoulX-Singer ±24 pitch shift & YingMusic-Singer+ lyric_cover
                r_sx = client.post(
                    "/api/music/cover",
                    data={
                        "mode": "svc",
                        "source_audio_url": "/demo_audio/casting/v01.wav",
                        "target_voice_id": "breeze_preset_06",
                        "preserve_accompaniment": "false",
                        "pitch_shift": "-18",
                        "num_steps": "40",
                        "guidance_scale": "4.5",
                    },
                )
                self.assertEqual(r_sx.status_code, 200, r_sx.text)
                server.resolve_local_audio(r_sx.json()["audio_url"]).unlink(missing_ok=True)
                server.resolve_local_audio(r_sx.json()["vocals_only_url"]).unlink(missing_ok=True)
                sx_run = [p for ep, p in calls if ep == "/v1/tasks/run" and p["model"] == "addon-soulx-svc"][-1]
                self.assertEqual(sx_run["request"]["options"]["pitch_shift"], -18)
                self.assertEqual(sx_run["request"]["options"]["num_steps"], 40)

                r_ym = client.post(
                    "/api/music/cover",
                    data={
                        "mode": "lyric_cover",
                        "source_audio_url": "/demo_audio/casting/v01.wav",
                        "target_voice_id": "breeze_preset_06",
                        "lyrics": "第一句全新歌词\n第二句全新歌词",
                        "reference_text": "参考声优原话",
                        "lyric_alignment": "put_to_front",
                        "preserve_accompaniment": "true",
                        "num_steps": "32",
                        "guidance_scale": "3.0",
                        "seed": "666",
                    },
                )
                self.assertEqual(r_ym.status_code, 200, r_ym.text)
                self.assertEqual(r_ym.json()["mode"], "lyric_cover")
                server.resolve_local_audio(r_ym.json()["audio_url"]).unlink(missing_ok=True)
                server.resolve_local_audio(r_ym.json()["vocals_only_url"]).unlink(missing_ok=True)
                ym_run = [p for ep, p in calls if ep == "/v1/tasks/run" and p["model"] == "addon-yingmusic-singer"][-1]
                self.assertEqual(ym_run["request"]["text"], "第一句全新歌词|第二句全新歌词")
                self.assertEqual(ym_run["request"]["options"]["reference_text"], "参考声优原话")
                self.assertEqual(ym_run["request"]["options"]["lyric_alignment"], "put_to_front")
                self.assertEqual(ym_run["request"]["options"]["num_inference_steps"], 32)
                self.assertEqual(ym_run["request"]["options"]["seed"], 666)

                # 7. Windows/Linux Stable Audio 3 GGUF generation path (380s Medium)
                sfx_mgr = sfx_engine.SfxEngineManager(td_path, td_path / "sfx_work", addon_manager=mgr)
                gguf_med = sfx_mgr.gguf_model_path("medium")
                gguf_med.parent.mkdir(parents=True, exist_ok=True)
                gguf_med.write_bytes(b"GGUF" + b"\x00" * 64)
                out_sfx = td_path / "sa3_gguf.wav"
                with patch.object(sfx_engine, "is_apple_silicon", return_value=False):
                    res_sa3 = sfx_mgr.generate(
                        prompt="heavy rain on window",
                        out_path=out_sfx,
                        duration=240.0,
                        negative_prompt="vocals",
                        steps=8,
                        cfg_scale=1.0,
                        seed=42,
                        track_type="sfx",
                    )
                self.assertTrue(res_sa3["ok"])
                self.assertTrue(out_sfx.is_file())
                sa3_load = next(p for ep, p in calls if ep == "/v1/models/load" and p["id"] == "addon-stable-audio")
                self.assertEqual(sa3_load["family"], "stable_audio")
                self.assertEqual(
                    sa3_load["session_options"],
                    {"stable_audio.weight_type": "native", "stable_audio.mem_saver": True},
                )
                sa3_run = next(p for ep, p in calls if ep == "/v1/tasks/run" and p["model"] == "addon-stable-audio")
                self.assertEqual(sa3_run["request"]["options"]["duration_sec"], 240.0)
                self.assertEqual(sa3_run["request"]["options"]["guidance_scale"], 3.0)  # bumped for negative_prompt
                self.assertTrue(sa3_run["request"]["options"]["truncate_output_to_duration"])
                self.assertTrue(sa3_run["request"]["options"]["chunked_decode"])

    def test_webui_mastery_complete_remix_preclean_crossfade_and_karaoke_ass(self):
        import audiocpp_addons

        client = TestClient(server.app)
        with tempfile.TemporaryDirectory() as td:
            td_path = server.Path(td)
            mgr = audiocpp_addons.AudioCppAddonManager(td_path, td_path / "work")

            # Generate real 1.5s 44.1kHz stereo WAV fixture
            wav_path = td_path / "tone.wav"
            subprocess.run(
                [
                    "ffmpeg", "-hide_banner", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=1.5",
                    "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", str(wav_path),
                ],
                check=True,
                capture_output=True,
            )
            wav_bytes = wav_path.read_bytes()
            wav_b64 = base64.b64encode(wav_bytes).decode("ascii")

            for aid in ("ace_step", "soulx_singer_svc", "cosyvoice3_vc"):
                for fp in mgr.addon_file_paths(aid):
                    fp.parent.mkdir(parents=True, exist_ok=True)
                    fp.write_bytes(b"GGUF" + b"\x00" * 64)
            mgr.invalidate_status_cache()

            calls = []

            def fake_loopback(path, payload=None, method="GET", timeout=30):
                calls.append((path, payload))
                if path == "/v1/models/load":
                    return 200, {"ok": True}
                if path == "/v1/tasks/run":
                    mdl = (payload or {}).get("model")
                    if mdl == "addon-bs-roformer":
                        return 200, {
                            "named_audio_outputs": [
                                {"id": "vocals", "audio": wav_b64, "sample_rate": 44100, "channels": 2},
                                {"id": "instrumental", "audio": wav_b64, "sample_rate": 44100, "channels": 2},
                            ]
                        }
                    return 200, {"audio": wav_b64, "sample_rate": 44100, "channels": 2}
                return 200, {"ok": True}

            # 1. AI Compose: missing key fails loudly with Chinese 400; mocked LLM expands structured JSON
            with patch.dict(os.environ, {}, clear=False):
                os.environ.pop("GEMINI_API_KEY", None)
                r_no_key = client.post("/api/music/song/ai-compose", json={"idea": "雨夜温柔民谣"})
                self.assertEqual(r_no_key.status_code, 400)
                self.assertIn("尚未配置", r_no_key.json()["detail"])

            fake_compose = {
                "style_prompt": "warm indie folk ballad, acoustic guitar, soft rain",
                "lyrics": "[verse]\n雨落在窗台\n[chorus]\n温柔的晚风吹过",
                "bpm": 84,
                "keyscale": "G major",
                "timesignature": "4",
                "duration_sec": 120,
            }
            with (
                patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}, clear=False),
                patch.object(server, "call_llm_json", return_value=fake_compose),
            ):
                r_comp = client.post("/api/music/song/ai-compose", json={"idea": "雨夜温柔民谣", "language": "zh"})
                self.assertEqual(r_comp.status_code, 200, r_comp.text)
                cd = r_comp.json()
                self.assertTrue(cd["ok"])
                self.assertEqual(cd["bpm"], 84)
                self.assertIn("[chorus]", cd["lyrics"])

            with (
                patch.dict(os.environ, {"SONORA_MEM_SAVER": "1"}, clear=False),
                patch.object(server, "addon_manager", mgr),
                patch.object(mgr, "_ensure_server_running"),
                patch.object(mgr, "_loopback_request", side_effect=fake_loopback),
            ):
                # 2. ACE-Step route="complete" succeeds (with complete_track_classes) while invalid route is rejected (422);
                #    text2music + instrumental + retake_variance passes;
                #    repaint auto-locks reference_audio + use_cot_caption=False to preserve singer timbre
                r_comp_ok = client.post(
                    "/api/music/song",
                    json={
                        "lyrics": "[verse]\n测试",
                        "style_prompt": "folk",
                        "model_id": "ace_step",
                        "route": "complete",
                        "source_song_url": "/demo_audio/casting/v01.wav",
                        "complete_track_classes": ["drums", "bass"],
                    },
                )
                self.assertEqual(r_comp_ok.status_code, 200, r_comp_ok.text)
                server.resolve_local_audio(r_comp_ok.json()["audio_url"]).unlink(missing_ok=True)
                comp_run = [p for ep, p in calls if ep == "/v1/tasks/run" and p["model"] == "addon-ace-step"][-1]
                self.assertEqual(comp_run["request"]["options"]["route"], "complete")
                self.assertEqual(comp_run["request"]["options"]["complete_track_classes"], '["drums", "bass"]')

                r_bad_route = client.post(
                    "/api/music/song",
                    json={
                        "lyrics": "[verse]\n测试",
                        "style_prompt": "folk",
                        "model_id": "ace_step",
                        "route": "nonexistent_route",
                        "source_song_url": "/demo_audio/casting/v01.wav",
                    },
                )
                self.assertEqual(r_bad_route.status_code, 422)

                r_inst = client.post(
                    "/api/music/song",
                    json={
                        "lyrics": "",
                        "style_prompt": "cinematic piano score",
                        "model_id": "ace_step",
                        "route": "text2music",
                        "instrumental": True,
                        "retake_variance": 0.35,
                        "seed": 42,
                        "lm_top_k": 45,
                        "duration_sec": 600,
                    },
                )
                self.assertEqual(r_inst.status_code, 200, r_inst.text)
                self.assertTrue(r_inst.json()["instrumental"])
                server.resolve_local_audio(r_inst.json()["audio_url"]).unlink(missing_ok=True)
                ace_run = [p for ep, p in calls if ep == "/v1/tasks/run" and p["model"] == "addon-ace-step"][-1]
                self.assertEqual(ace_run["request"]["options"]["route"], "text2music")
                self.assertEqual(ace_run["request"]["options"]["lyrics"], "[Instrumental]")
                self.assertIn("instrumental", ace_run["request"]["text"].lower())
                self.assertEqual(ace_run["request"]["options"]["retake_variance"], 0.35)
                self.assertEqual(ace_run["request"]["options"]["duration_sec"], 600.0)
                self.assertEqual(ace_run["request"]["options"]["lm_top_k"], 45)
                self.assertNotEqual(r_inst.json()["retake_seed"], 42)
                self.assertEqual(ace_run["request"]["options"]["retake_seed"], r_inst.json()["retake_seed"])

                r_rep_timbre = client.post(
                    "/api/music/song",
                    json={
                        "lyrics": "[chorus]\n重绘副歌",
                        "style_prompt": "indie folk ballad",
                        "model_id": "ace_step",
                        "route": "repaint",
                        "source_song_url": "/demo_audio/casting/v01.wav",
                        "repainting_start": 0.0,
                        "repainting_end": 1.0,
                    },
                )
                self.assertEqual(r_rep_timbre.status_code, 200, r_rep_timbre.text)
                server.resolve_local_audio(r_rep_timbre.json()["audio_url"]).unlink(missing_ok=True)
                rep_run = [p for ep, p in calls if ep == "/v1/tasks/run" and p["model"] == "addon-ace-step"][-1]
                self.assertEqual(rep_run["request"]["options"]["route"], "repaint")
                self.assertIn("reference_audio", rep_run["request"]["options"])
                self.assertFalse(rep_run["request"]["options"]["use_cot_caption"])

                # 3. Cover returns instrumental_url + POST /api/music/cover/remix performs real FFmpeg mix
                r_cov = client.post(
                    "/api/music/cover",
                    data={
                        "mode": "svc",
                        "source_audio_url": "/demo_audio/casting/v01.wav",
                        "target_voice_id": "breeze_preset_06",
                        "preserve_accompaniment": "true",
                    },
                )
                self.assertEqual(r_cov.status_code, 200, r_cov.text)
                cov_d = r_cov.json()
                self.assertTrue(cov_d["instrumental_url"].startswith("/workspace_audio/covers/inst_"))
                try:
                    r_rmx = client.post(
                        "/api/music/cover/remix",
                        json={
                            "vocals_only_url": cov_d["vocals_only_url"],
                            "instrumental_url": cov_d["instrumental_url"],
                            "vocal_gain_db": 3.5,
                        },
                    )
                    self.assertEqual(r_rmx.status_code, 200, r_rmx.text)
                    rmx_d = r_rmx.json()
                    self.assertTrue(rmx_d["ok"])
                    self.assertTrue(rmx_d["audio_url"].startswith("/workspace_audio/covers/remix_"))
                    self.assertEqual(rmx_d["vocal_gain_db"], 3.5)
                    self.assertGreater(rmx_d["duration"], 0.5)
                    server.resolve_local_audio(rmx_d["audio_url"]).unlink(missing_ok=True)
                finally:
                    server.resolve_local_audio(cov_d["audio_url"]).unlink(missing_ok=True)
                    server.resolve_local_audio(cov_d["vocals_only_url"]).unlink(missing_ok=True)
                    server.resolve_local_audio(cov_d["instrumental_url"]).unlink(missing_ok=True)

                # 4. CosyVoice3 VC with preclean=true runs FFmpeg denoise/trim + RMS match cleanly
                r_vc = client.post(
                    "/api/vc/convert",
                    data={
                        "source_audio_url": "/demo_audio/casting/v01.wav",
                        "target_voice_id": "breeze_preset_06",
                        "preclean": "true",
                        "num_inference_steps": "16",
                    },
                )
                self.assertEqual(r_vc.status_code, 200, r_vc.text)
                server.resolve_local_audio(r_vc.json()["audio_url"]).unlink(missing_ok=True)

            # 5. Pure-Python equal-power loop crossfade shortens WAV cleanly by ~200ms
            cf_wav = td_path / "loop_test.wav"
            cf_wav.write_bytes(wav_bytes)
            dur_before = server.probe_duration(cf_wav)
            applied = server._apply_loop_crossfade_wav(cf_wav, fade_ms=200)
            dur_after = server.probe_duration(cf_wav)
            self.assertTrue(applied)
            self.assertAlmostEqual(dur_before - dur_after, 0.2, delta=0.03)

            # 6. ADR export-subtitles (SRT + word-level \kf karaoke ASS)
            sample_segs = [
                {
                    "start": 0.0,
                    "end": 1.2,
                    "text": "你好世界。",
                    "words": [
                        {"text": "你好", "start": 0.0, "end": 0.5},
                        {"text": "世界。", "start": 0.5, "end": 1.2},
                    ],
                },
                {"start": 1.5, "end": 2.4, "text": "纯句回退测试"},
            ]
            r_srt = client.post("/api/adr/export-subtitles", json={"segments": sample_segs, "format": "srt"})
            self.assertEqual(r_srt.status_code, 200)
            self.assertIn("00:00:00,000 --> 00:00:01,200", r_srt.json()["content"])
            self.assertIn("你好世界。", r_srt.json()["content"])

            r_ass = client.post("/api/adr/export-subtitles", json={"segments": sample_segs, "format": "ass"})
            self.assertEqual(r_ass.status_code, 200)
            ass_txt = r_ass.json()["content"]
            self.assertIn("[V4+ Styles]", ass_txt)
            self.assertIn("{\\kf50}你好{\\kf70}世界。", ass_txt)
            self.assertIn("纯句回退测试", ass_txt)

    def test_local_llm_engine_tar_symlinks_zip_resume_cancel_and_json_parsing(self):
        import io
        import pathlib
        import tarfile
        import zipfile
        import local_llm_engine

        # 1. JSON & text stripping of stray <think> tags and markdown fences
        raw_out = '<think>internal reasoning</think>\n```json\n{"style_prompt": "indie folk", "bpm": 92}\n```'
        parsed = local_llm_engine.parse_llm_json_text(raw_out)
        self.assertEqual(parsed, {"style_prompt": "indie folk", "bpm": 92})
        self.assertEqual(
            local_llm_engine.strip_thinking_and_fences("<think>abc</think>  hello world  "),
            "hello world",
        )

        with tempfile.TemporaryDirectory() as td:
            td_path = pathlib.Path(td)
            # 2. Symlink-preserving macOS nested tar.gz extraction (llama-b13171/...)
            tgz_path = td_path / "llama.tar.gz"
            with tarfile.open(tgz_path, "w:gz") as tf:
                def _add_file(name: str, data: bytes, mode: int = 0o644) -> None:
                    ti = tarfile.TarInfo(name=name)
                    ti.size = len(data)
                    ti.mode = mode
                    tf.addfile(ti, io.BytesIO(data))

                _add_file("llama-b13171/llama-server", b"#!/bin/sh\necho ok\n", mode=0o755)
                _add_file("llama-b13171/libllama.0.dylib", b"DYLIB_BIN")
                _add_file("llama-b13171/libllama-server-impl.dylib", b"IMPL_BIN")
                sym = tarfile.TarInfo(name="llama-b13171/libllama.dylib")
                sym.type = tarfile.SYMTYPE
                sym.linkname = "libllama.0.dylib"
                tf.addfile(sym)
                # Unsafe path traversal & escape symlink must be ignored cleanly
                _add_file("../escape.txt", b"BAD")
                bad_sym = tarfile.TarInfo(name="llama-b13171/bad.dylib")
                bad_sym.type = tarfile.SYMTYPE
                bad_sym.linkname = "../../../../etc/passwd"
                tf.addfile(bad_sym)

            bin_dir = td_path / "models" / "llm" / "bin"
            extracted_bin = local_llm_engine.extract_llama_tarball(tgz_path, bin_dir)
            self.assertEqual(extracted_bin, bin_dir / "llama-server")
            self.assertTrue(extracted_bin.is_file())
            self.assertTrue((bin_dir / "libllama.0.dylib").is_file())
            self.assertTrue((bin_dir / "libllama-server-impl.dylib").is_file())
            link_path = bin_dir / "libllama.dylib"
            self.assertTrue(link_path.is_symlink())
            self.assertEqual(os.readlink(link_path), "libllama.0.dylib")
            self.assertFalse((bin_dir / "bad.dylib").exists())
            self.assertFalse((td_path / "escape.txt").exists())

            # 3. Windows flat zip extraction (llama-server.exe + .dll siblings)
            zpath = td_path / "llama-win.zip"
            with zipfile.ZipFile(zpath, "w") as zf:
                zf.writestr("llama-server.exe", b"MZ_EXE")
                zf.writestr("llama-server-impl.dll", b"MZ_DLL")
                zf.writestr("ggml-vulkan.dll", b"MZ_VK")
            win_bin_dir = td_path / "win_bin"
            win_exe = local_llm_engine.extract_llama_zip(zpath, win_bin_dir)
            self.assertEqual(win_exe, win_bin_dir / "llama-server.exe")
            self.assertTrue((win_bin_dir / "llama-server-impl.dll").is_file())
            self.assertTrue((win_bin_dir / "ggml-vulkan.dll").is_file())
            # Also populate bin_dir with llama-server.exe so Windows CI find_llama_binary resolves it
            local_llm_engine.extract_llama_zip(zpath, bin_dir)
            self.assertTrue((bin_dir / "llama-server.exe").is_file())

            # 4. Manager status, Range 206 breakpoint resume, cancel preserving .part, and delete_model
            mgr = local_llm_engine.LocalLlmManager(td_path, td_path / "work_llm")
            st0 = mgr.get_status(force=True)
            self.assertTrue(st0["binary_ready"])
            self.assertEqual(st0["binary_version"], local_llm_engine.LLAMA_CPP_VERSION)
            self.assertFalse(st0["installed"])
            self.assertFalse(st0["ready"])

            payload_bytes = b"A" * (256 * 1024) + b"B" * (256 * 1024)
            part_file = mgr.model_path().with_suffix(".gguf.part")
            part_file.parent.mkdir(parents=True, exist_ok=True)
            part_file.write_bytes(payload_bytes[: 256 * 1024])
            self.assertGreater(mgr.get_status(force=True)["partial_mb"], 0.0)

            seen_ranges: list[str] = []

            class FakeRangeResp:
                def __init__(self, body: bytes, status: int, content_range: str = ""):
                    self._bio = io.BytesIO(body)
                    self.status = status
                    self.headers = {"Content-Length": str(len(body))}
                    if content_range:
                        self.headers["Content-Range"] = content_range

                def read(self, n: int = -1) -> bytes:
                    return self._bio.read(n)

                def __enter__(self):
                    return self

                def __exit__(self, *args):
                    return False

            def fake_urlopen(req, timeout=60):
                rng = req.headers.get("Range") or ""
                seen_ranges.append(rng)
                if rng == f"bytes={256 * 1024}-":
                    return FakeRangeResp(
                        payload_bytes[256 * 1024 :],
                        status=206,
                        content_range=f"bytes {256 * 1024}-{len(payload_bytes) - 1}/{len(payload_bytes)}",
                    )
                return FakeRangeResp(payload_bytes, status=200)

            with patch.object(local_llm_engine.urllib.request, "urlopen", side_effect=fake_urlopen):
                import hashlib
                n_bytes = mgr._download_file_with_resume(
                    "https://example.test/qwen.gguf",
                    mgr.model_path(),
                    "Qwen3.5-4B",
                    pct_min=10,
                    pct_max=99,
                    expected_bytes=len(payload_bytes),
                    expected_digest=hashlib.sha256(payload_bytes).hexdigest(),
                )
            self.assertEqual(seen_ranges, [f"bytes={256 * 1024}-"])
            self.assertEqual(n_bytes, len(payload_bytes))
            self.assertEqual(mgr.model_path().read_bytes(), payload_bytes)
            st1 = mgr.get_status(force=True)
            self.assertTrue(st1["installed"])
            self.assertTrue(st1["ready"])

            # Cancel during paused state keeps partial file cleanly
            mgr.delete_model()
            self.assertFalse(mgr.is_model_installed())
            part_file.write_bytes(b"Z" * 4096)
            cancel_res = mgr.cancel_install()
            self.assertTrue(cancel_res["ok"])
            self.assertTrue(part_file.is_file())
            self.assertEqual(cancel_res["install"]["state"], "idle")

            # chat_json & chat_text delegate cleanly to /v1/chat/completions
            captured_payloads: list[dict] = []

            def fake_loopback(path, payload=None, method="GET", timeout=30.0):
                captured_payloads.append({"path": path, "payload": payload})
                return 200, {
                    "choices": [
                        {"message": {"content": '<think>hmm</think>{"lyrics":"[verse]\\n海风吹过","bpm":88}'}}
                    ]
                }

            with (
                patch.object(mgr, "ensure_running", return_value=None),
                patch.object(mgr, "_loopback_request", side_effect=fake_loopback),
            ):
                j_out = mgr.chat_json("写一首民谣", system_prompt="lyricist", json_schema={"type": "object"})
                t_out = mgr.chat_text("润色一下", system_prompt="helper")
            self.assertEqual(j_out["bpm"], 88)
            self.assertIn("海风吹过", j_out["lyrics"])
            self.assertEqual(captured_payloads[0]["payload"]["response_format"], {"type": "json_object"})
            self.assertIn("海风吹过", t_out)

    def test_local_llm_endpoints_offline_fallback_and_local_discovery(self):
        client = TestClient(server.app)

        # 1. /api/health exposes local_llm_ready & local_llm
        r_health = client.get("/api/health")
        self.assertEqual(r_health.status_code, 200)
        hd = r_health.json()
        self.assertIn("local_llm_ready", hd)
        self.assertIn("local_llm", hd)
        self.assertIn("binary_ready", hd["local_llm"])

        # 2. /api/local/llm/status responds cleanly
        r_st = client.get("/api/local/llm/status")
        self.assertEqual(r_st.status_code, 200)
        self.assertTrue(r_st.json()["ok"])

        # 3. Explicit provider="local_llm" fails loudly with 400 when not installed
        with patch.object(server.local_llm_manager, "is_installed", return_value=False):
            r_missing = client.post(
                "/api/music/song/ai-compose",
                json={"idea": "写一首治愈系吉他民谣", "llm": {"provider": "local_llm"}},
            )
            self.assertEqual(r_missing.status_code, 400)
            self.assertIn("Qwen3.5-4B", r_missing.json()["detail"])

        # 4. Seamless offline auto-fallback: provider="gemini" with NO Gemini key auto-uses local_llm_manager!
        fake_song = {
            "style_prompt": "warm acoustic indie folk, nylon guitar, soft intimate vocal",
            "lyrics": "[verse]\n晚风轻轻吹过屋檐\n[chorus]\n把星光装进口袋",
            "bpm": 92,
            "keyscale": "G major",
            "timesignature": "4",
            "duration_sec": 120,
        }
        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": ""}, clear=False),
            patch.object(server.local_llm_manager, "is_installed", return_value=True),
            patch.object(server.local_llm_manager, "chat_json", return_value=fake_song) as mock_local_json,
            patch.object(server.local_llm_manager, "chat_text", return_value="离线回答") as mock_local_text,
        ):
            r_auto = client.post(
                "/api/music/song/ai-compose",
                json={"idea": "晚风星光治愈系民谣", "llm": {"provider": "gemini"}},
            )
            self.assertEqual(r_auto.status_code, 200, r_auto.text)
            ad = r_auto.json()
            self.assertTrue(ad["ok"])
            self.assertEqual(ad["bpm"], 92)
            self.assertIn("晚风轻轻吹过屋檐", ad["lyrics"])
            self.assertEqual(mock_local_json.call_count, 1)

            # call_llm_text also auto-falls back cleanly
            self.assertEqual(server.call_llm_text("hi", llm_config={"provider": "gemini"}), "离线回答")
            self.assertEqual(mock_local_text.call_count, 1)

            # SFX prompt polishing also auto-falls back cleanly when local LLM is installed
            mock_local_json.return_value = {"english_prompt": "gentle ocean waves washing over pebbles at dusk"}
            en_prompt, translated, note = server._translate_sfx_prompt_if_needed(
                "傍晚轻柔的海浪拍打鹅卵石", True, {"provider": "gemini"}, "sfx"
            )
            self.assertTrue(translated)
            self.assertEqual(note, "")
            self.assertIn("ocean waves", en_prompt)

        # 5. OpenAI-compatible URL validation: allows localhost (empty api_key) + public HTTPS presets, blocks SSRF
        self.assertEqual(
            server._validate_openai_compat_url("http://127.0.0.1:11434/v1/"),
            "http://127.0.0.1:11434/v1",
        )
        self.assertEqual(
            server._validate_openai_compat_url("https://api.deepseek.com/v1"),
            "https://api.deepseek.com/v1",
        )
        for blocked in (
            "http://169.254.169.254/latest",
            "https://169.254.169.254/latest",
            "http://10.0.0.5:8080/v1",
            "http://api.deepseek.com/v1",
        ):
            with self.assertRaises(HTTPException) as ctx:
                server._validate_openai_compat_url(blocked)
            self.assertEqual(ctx.exception.status_code, 400)

        captured_headers: dict = {}

        def fake_openai_http(url, payload=None, method="POST", headers=None, timeout=120):
            captured_headers.clear()
            captured_headers.update(headers or {})
            return {"choices": [{"message": {"content": '{"persona": "Warm narrator"}'}}]}

        with patch.object(server, "http_json", side_effect=fake_openai_http):
            res_local = server.call_llm_json(
                "hi",
                "sys",
                {"provider": "openai_compat", "base_url": "http://127.0.0.1:11434/v1", "model": "qwen2.5:7b", "api_key": ""},
            )
        self.assertEqual(res_local, {"persona": "Warm narrator"})
        self.assertNotIn("Authorization", captured_headers)

        # 6. GET /api/llm/discover-local returns Ollama + LM Studio models cleanly and degrades to empty lists
        def fake_probe(url: str, timeout: float = 1.2):
            if ":11434/api/tags" in url:
                return {"models": [{"name": "qwen2.5:7b"}, {"name": "deepseek-r1:8b"}]}
            if ":1234/v1/models" in url:
                return {"data": [{"id": "qwen3-4b-instruct"}]}
            return None

        with patch.object(server, "_probe_loopback_json", side_effect=fake_probe):
            r_disc = client.get("/api/llm/discover-local")
        self.assertEqual(r_disc.status_code, 200)
        dd = r_disc.json()
        self.assertTrue(dd["ok"])
        self.assertEqual(
            dd["ollama"],
            [
                {"name": "qwen2.5:7b", "base_url": "http://127.0.0.1:11434/v1"},
                {"name": "deepseek-r1:8b", "base_url": "http://127.0.0.1:11434/v1"},
            ],
        )
        self.assertEqual(
            dd["lmstudio"],
            [{"name": "qwen3-4b-instruct", "base_url": "http://127.0.0.1:1234/v1"}],
        )

        with patch.object(server, "_probe_loopback_json", return_value=None):
            r_empty = client.get("/api/llm/discover-local")
        self.assertEqual(r_empty.status_code, 200)
        self.assertEqual(r_empty.json(), {"ok": True, "ollama": [], "lmstudio": []})

    def test_llm_models_fetch_and_connection_test_endpoints(self):
        import io
        import urllib.error

        client = TestClient(server.app)

        # 1. POST /api/llm/models -> OpenAI-compat { data: [{ id }] } sorted & deduplicated
        seen_urls: list[str] = []

        def fake_raw_openai(url, payload=None, method="GET", headers=None, timeout=12.0):
            seen_urls.append(url)
            return {
                "data": [
                    {"id": "deepseek-reasoner"},
                    {"id": "deepseek-chat"},
                    {"id": "deepseek-chat"},
                ]
            }

        with patch.object(server, "_llm_raw_request", side_effect=fake_raw_openai):
            r_oai = client.post(
                "/api/llm/models",
                json={"provider": "openai_compat", "base_url": "https://api.deepseek.com/v1", "api_key": "sk-test"},
            )
        self.assertEqual(r_oai.status_code, 200, r_oai.text)
        od = r_oai.json()
        self.assertTrue(od["ok"])
        self.assertEqual(od["provider"], "openai_compat")
        self.assertEqual(od["models"], ["deepseek-chat", "deepseek-reasoner"])
        self.assertEqual(od["count"], 2)
        self.assertEqual(seen_urls, ["https://api.deepseek.com/v1/models"])

        # 2. Ollama loopback fallback: /v1/models 404 -> /api/tags succeeds
        ollama_urls: list[str] = []

        def fake_raw_ollama_fallback(url, payload=None, method="GET", headers=None, timeout=12.0):
            ollama_urls.append(url)
            if url.endswith("/models"):
                raise urllib.error.HTTPError(url, 404, "Not Found", {}, io.BytesIO(b"not found"))
            return {"models": [{"name": "qwen2.5:7b"}, {"name": "llama3.2:3b"}]}

        with patch.object(server, "_llm_raw_request", side_effect=fake_raw_ollama_fallback):
            r_oll = client.post(
                "/api/llm/models",
                json={"provider": "openai_compat", "base_url": "http://127.0.0.1:11434/v1"},
            )
        self.assertEqual(r_oll.status_code, 200, r_oll.text)
        self.assertEqual(r_oll.json()["models"], ["llama3.2:3b", "qwen2.5:7b"])
        self.assertEqual(
            ollama_urls,
            ["http://127.0.0.1:11434/v1/models", "http://127.0.0.1:11434/api/tags"],
        )

        # 3. 401 unauthorized maps to clear Chinese error; SSRF private IP blocked with 400
        def fake_401(url, payload=None, method="GET", headers=None, timeout=12.0):
            raise urllib.error.HTTPError(url, 401, "Unauthorized", {}, io.BytesIO(b"bad key"))

        with patch.object(server, "_llm_raw_request", side_effect=fake_401):
            r_401 = client.post(
                "/api/llm/models",
                json={"provider": "openai_compat", "base_url": "https://api.deepseek.com/v1", "api_key": "sk-bad"},
            )
        self.assertEqual(r_401.status_code, 400)
        self.assertIn("API Key 无效", r_401.json()["detail"])

        r_ssrf = client.post(
            "/api/llm/models",
            json={"provider": "openai_compat", "base_url": "https://169.254.169.254/latest"},
        )
        self.assertEqual(r_ssrf.status_code, 400)

        # 4. POST /api/llm/models -> Gemini /v1beta/models filters generateContent & puts gemini- first
        def fake_gemini_models(url, payload=None, method="GET", headers=None, timeout=12.0):
            self.assertNotIn("key=", url)
            self.assertIn("/models?pageSize=100", url)
            self.assertEqual((headers or {}).get("x-goog-api-key"), "AIzaSyTestGeminiKey")
            return {
                "models": [
                    {"name": "models/embedding-001", "supportedGenerationMethods": ["embedContent"]},
                    {"name": "models/gemma-3-27b", "supportedGenerationMethods": ["generateContent"]},
                    {"name": "models/gemini-2.5-flash", "supportedGenerationMethods": ["generateContent"]},
                ]
            }

        with patch.object(server, "_llm_raw_request", side_effect=fake_gemini_models):
            r_gem = client.post("/api/llm/models", json={"provider": "gemini", "api_key": "AIzaSyTestGeminiKey"})
        self.assertEqual(r_gem.status_code, 200, r_gem.text)
        self.assertEqual(r_gem.json()["models"], ["gemini-2.5-flash", "gemma-3-27b"])
        self.assertEqual(r_gem.json()["count"], 2)

        # 5. POST /api/llm/models -> local_llm
        with patch.object(server.local_llm_manager, "is_installed", return_value=True):
            r_loc = client.post("/api/llm/models", json={"provider": "local_llm"})
        self.assertEqual(r_loc.status_code, 200)
        self.assertEqual(r_loc.json()["models"], ["Qwen3.5-4B-Q4_K_M"])
        self.assertTrue(r_loc.json()["installed"])

        # 6. POST /api/llm/test -> OpenAI-compat success (latency_ms + reply) & 429 error mapping
        def fake_test_ok(url, payload=None, method="POST", headers=None, timeout=30.0):
            self.assertTrue(url.endswith("/chat/completions"))
            self.assertEqual(payload["max_tokens"], 16)
            return {"choices": [{"message": {"content": "<think>check</think>OK"}}]}

        with patch.object(server, "_llm_raw_request", side_effect=fake_test_ok):
            r_tok = client.post(
                "/api/llm/test",
                json={
                    "provider": "openai_compat",
                    "base_url": "https://api.deepseek.com/v1",
                    "api_key": "sk-ok",
                    "model": "deepseek-chat",
                },
            )
        self.assertEqual(r_tok.status_code, 200, r_tok.text)
        td = r_tok.json()
        self.assertTrue(td["ok"])
        self.assertEqual(td["model"], "deepseek-chat")
        self.assertEqual(td["reply"], "OK")
        self.assertIsInstance(td["latency_ms"], int)
        self.assertGreaterEqual(td["latency_ms"], 0)

        def fake_test_429(url, payload=None, method="POST", headers=None, timeout=30.0):
            raise urllib.error.HTTPError(url, 429, "Too Many Requests", {}, io.BytesIO(b"quota"))

        with patch.object(server, "_llm_raw_request", side_effect=fake_test_429):
            r_429 = client.post(
                "/api/llm/test",
                json={
                    "provider": "openai_compat",
                    "base_url": "https://api.deepseek.com/v1",
                    "api_key": "sk-ok",
                    "model": "deepseek-chat",
                },
            )
        self.assertEqual(r_429.status_code, 502)
        self.assertIn("429", r_429.json()["detail"])

        # 7. POST /api/llm/test -> local_llm success
        with (
            patch.object(server.local_llm_manager, "is_installed", return_value=True),
            patch.object(server.local_llm_manager, "chat_text", return_value="OK"),
        ):
            r_lt = client.post("/api/llm/test", json={"provider": "local_llm"})
        self.assertEqual(r_lt.status_code, 200, r_lt.text)
        self.assertEqual(r_lt.json()["reply"], "OK")
        self.assertEqual(r_lt.json()["model"], "Qwen3.5-4B-Q4_K_M")

    def test_audit_p0_vc_source_persist_gemini_poison_guard_and_llm_key_scrub(self):
        import json
        import pathlib

        client = TestClient(server.app)

        # (a) POST /api/vc/convert persists uploaded source audio under /workspace_audio/vc/vc_src_*.wav (HTTP 200)
        demo_wav = (server.DEMO_DIR / "casting" / "v01.wav").read_bytes()
        with (
            patch.object(server.addon_manager, "is_installed", return_value=True),
            patch.object(server.addon_manager, "run_voice_conversion", return_value=demo_wav),
        ):
            r_vc = client.post(
                "/api/vc/convert",
                files={"source_audio": ("live_take.wav", demo_wav, "audio/wav")},
                data={"target_voice_id": "breeze_preset_06", "speed": "1.0", "num_inference_steps": "12"},
            )
        self.assertEqual(r_vc.status_code, 200, r_vc.text)
        vd = r_vc.json()
        self.assertTrue(vd["source_audio_url"].startswith("/workspace_audio/vc/vc_src_"))
        self.assertEqual(vd["source_audio"], vd["source_audio_url"])
        vc_mount = next(
            (r.app for r in server.app.routes if getattr(r, "path", "") == "/workspace_audio/vc"),
            None,
        )
        self.assertIsNotNone(vc_mount)
        orig_vc_mount_dirs = (vc_mount.directory, list(vc_mount.all_directories))
        vc_mount.directory = str(server.VC_DIR)
        vc_mount.all_directories = [str(server.VC_DIR)]
        try:
            src_resolved = server.resolve_local_audio(vd["source_audio_url"])
            self.assertTrue(src_resolved.is_file())
            r_fetch_src = client.get(vd["source_audio_url"])
            self.assertEqual(r_fetch_src.status_code, 200)
            self.assertTrue(r_fetch_src.content.startswith(b"RIFF"))
        finally:
            vc_mount.directory, vc_mount.all_directories = orig_vc_mount_dirs
            server.resolve_local_audio(vd["source_audio_url"]).unlink(missing_ok=True)
            server.resolve_local_audio(vd["audio_url"]).unlink(missing_ok=True)

        # (b) Stale 3rd-party sk- key & deepseek-chat model NEVER poison Gemini or block Qwen3.5-4B fallback
        stale_cfg = {"provider": "gemini", "api_key": "sk-deepseek-stale-999", "model": "deepseek-chat"}
        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": ""}, clear=False),
            patch.object(server.local_llm_manager, "is_installed", return_value=True),
            patch.object(server.local_llm_manager, "chat_json", return_value={"persona": "Offline OK"}) as mock_loc,
        ):
            self.assertEqual(server._resolve_llm_provider(stale_cfg), "local_llm")
            out_offline = server.call_llm_json("hi", "sys", stale_cfg)
        self.assertEqual(out_offline, {"persona": "Offline OK"})
        self.assertEqual(mock_loc.call_count, 1)

        captured_gem: dict = {}

        def fake_gem_http(url, payload=None, method="POST", headers=None, timeout=120):
            captured_gem["headers"] = dict(headers or {})
            captured_gem["model"] = (payload or {}).get("model")
            return {"steps": [{"type": "model_output", "content": [{"type": "text", "text": '{"persona":"Gemini OK"}'}]}]}

        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "AIzaSyRealEnvKey123456"}, clear=False),
            patch.object(server, "http_json", side_effect=fake_gem_http),
        ):
            out_gem = server.call_llm_json("hi", "sys", stale_cfg)
        self.assertEqual(out_gem, {"persona": "Gemini OK"})
        self.assertEqual(captured_gem["headers"]["x-goog-api-key"], "AIzaSyRealEnvKey123456")
        self.assertEqual(captured_gem["model"], server.DEFAULT_GEMINI_LLM_MODEL)

        # (c) POST /api/settings/llm-key stores OPENAI_COMPAT_API_KEY in .env (0600), masks in /api/health,
        #     and GET/PUT /api/state NEVER write or return plaintext llm.api_key!
        with tempfile.TemporaryDirectory() as td:
            td_path = pathlib.Path(td)
            tmp_env = td_path / ".env"
            tmp_state = td_path / "studio_state.json"
            with (
                patch.object(server, "ENV_FILE", tmp_env),
                patch.object(server, "STUDIO_STATE_FILE", tmp_state),
                patch.dict(os.environ, {"OPENAI_COMPAT_API_KEY": ""}, clear=False),
            ):
                # Save key via endpoint
                r_key = client.post("/api/settings/llm-key", json={"api_key": "sk-secret-provider-key-9876"})
                self.assertEqual(r_key.status_code, 200, r_key.text)
                kd = r_key.json()
                self.assertTrue(kd["has_llm_api_key"])
                self.assertNotIn("sk-secret-provider-key-9876", kd["llm_api_key_masked"])
                self.assertIn("OPENAI_COMPAT_API_KEY=", tmp_env.read_text(encoding="utf-8"))

                # Health masks key
                hd = client.get("/api/health").json()
                self.assertTrue(hd["has_llm_api_key"])
                self.assertNotIn("sk-secret-provider-key-9876", hd["llm_api_key_masked"])

                # openai_compat caller picks up OPENAI_COMPAT_API_KEY from env when cfg.api_key is empty
                seen_auth: list[str] = []

                def fake_oai(url, payload=None, method="POST", headers=None, timeout=120):
                    seen_auth.append((headers or {}).get("Authorization", ""))
                    return {"choices": [{"message": {"content": '{"persona": "DeepSeek OK"}'}}]}

                with patch.object(server, "http_json", side_effect=fake_oai):
                    server.call_llm_json(
                        "hi",
                        "sys",
                        {"provider": "openai_compat", "base_url": "https://api.deepseek.com/v1", "model": "deepseek-chat", "api_key": ""},
                    )
                self.assertEqual(seen_auth, ["Bearer sk-secret-provider-key-9876"])

                # PUT /api/state scrubs plaintext llm.api_key before writing to disk
                r_put = client.put(
                    "/api/state",
                    json={"state": {"llm": {"provider": "openai_compat", "base_url": "https://api.deepseek.com/v1", "api_key": "sk-must-not-persist"}}},
                )
                self.assertEqual(r_put.status_code, 200)
                disk_text = tmp_state.read_text(encoding="utf-8")
                self.assertNotIn("sk-must-not-persist", disk_text)

                # Legacy plaintext studio_state.json on disk is migrated once to .env and scrubbed immediately on GET /api/state
                os.environ.pop("OPENAI_COMPAT_API_KEY", None)
                tmp_env.unlink(missing_ok=True)
                tmp_state.write_text(
                    json.dumps({"llm": {"provider": "openai_compat", "api_key": "sk-legacy-plaintext-4242"}}),
                    encoding="utf-8",
                )
                r_get = client.get("/api/state")
                self.assertEqual(r_get.status_code, 200)
                self.assertEqual(r_get.json()["state"]["llm"]["api_key"], "")
                self.assertNotIn("sk-legacy-plaintext-4242", tmp_state.read_text(encoding="utf-8"))
                self.assertEqual(os.environ.get("OPENAI_COMPAT_API_KEY"), "sk-legacy-plaintext-4242")
                self.assertIn("sk-legacy-plaintext-4242", tmp_env.read_text(encoding="utf-8"))

                # Clear key cleanly
                r_clr = client.post("/api/settings/llm-key", json={"api_key": ""})
                self.assertEqual(r_clr.status_code, 200)
                self.assertFalse(r_clr.json()["has_llm_api_key"])

    @staticmethod
    def _build_pcm_wav_bytes(
        segments: list[tuple[float, int, float]],
        *,
        sr: int = 24000,
        channels: int = 1,
    ) -> bytes:
        """Synthesize a PCM16 WAV buffer from `(duration_sec, amp, freq_hz)` tuples."""
        pcm = array.array("h")
        for dur_sec, amp, freq_hz in segments:
            n_frames = max(0, int(round(sr * dur_sec)))
            for idx in range(n_frames):
                val = int(round(amp * math.sin(2.0 * math.pi * freq_hz * idx / sr))) if amp > 0 else 0
                val = max(-32767, min(32767, val))
                for _ in range(channels):
                    pcm.append(val)
        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf:
            wf.setnchannels(channels)
            wf.setsampwidth(2)
            wf.setframerate(sr)
            wf.writeframes(pcm.tobytes())
        return buf.getvalue()

    def test_adr_silence_valley_cut_and_random_seed(self):
        client = TestClient(server.app)
        # 0.00-0.80s active tone, 0.80-0.90s trailing decay, 0.90-1.15s true silence, 1.15-2.00s next line
        src_bytes = self._build_pcm_wav_bytes(
            [
                (0.80, 9000, 320.0),
                (0.10, 4500, 320.0),
                (0.25, 0, 0.0),
                (0.85, 9000, 320.0),
            ],
            sr=48000,
            channels=2,
        )
        src_file = server.ADR_DIR / "adr_valley_src.wav"
        src_file.write_bytes(src_bytes)
        try:
            valley_cut = server._find_silence_valley_cut(src_file, 0.83, 1.07, 0.85)
            self.assertGreaterEqual(valley_cut, 0.90)
            self.assertLessEqual(valley_cut, 1.07)

            synth_line = self._build_pcm_wav_bytes([(0.55, 7000, 440.0)], sr=24000, channels=1)
            seen_seeds: list[int | None] = []

            def fake_breeze_call(text, style="", voice_persona="", **kwargs):
                seen_seeds.append(kwargs.get("seed"))
                return synth_line

            segs = [
                {"start": 0.05, "end": 0.85, "text": "这里是雨夜电台", "orig_text": "这里是雨夜电台"},
                {"start": 1.15, "end": 1.95, "text": "陪你度过长夜", "orig_text": "陪你度过长夜"},
            ]
            with patch.object(server, "breeze_tts_call", side_effect=fake_breeze_call):
                r1 = client.post(
                    "/api/adr/patch",
                    json={
                        "session_id": "sess_valley",
                        "audio_url": f"/workspace_audio/adr/{src_file.name}",
                        "target_index": 0,
                        "new_text": "这里是深夜电台",
                        "segments": segs,
                        "engine": "breeze_local",
                        "style": "",
                    },
                )
                r2 = client.post(
                    "/api/adr/patch",
                    json={
                        "session_id": "sess_valley",
                        "audio_url": f"/workspace_audio/adr/{src_file.name}",
                        "target_index": 0,
                        "new_text": "这里是深夜电台",
                        "segments": segs,
                        "engine": "breeze_local",
                        "style": "",
                    },
                )
            self.assertEqual(r1.status_code, 200, r1.text)
            self.assertEqual(r2.status_code, 200, r2.text)
            d1, d2 = r1.json(), r2.json()
            try:
                self.assertEqual(len(seen_seeds), 2)
                self.assertTrue(all(isinstance(s, int) and s > 0 for s in seen_seeds))
                self.assertNotEqual(seen_seeds[0], seen_seeds[1])
                self.assertEqual(d1["seed"], seen_seeds[0])
                self.assertEqual(d2["seed"], seen_seeds[1])
                self.assertGreaterEqual(d1["cut_window"][1], 0.90)
                self.assertLessEqual(d1["cut_window"][1], 1.10)
                self.assertLess(abs(d1["segments"][0]["end"] - d1["segments"][1]["start"]), 0.45)
            finally:
                for url in (d1.get("stitched_url"), d2.get("stitched_url")):
                    if url:
                        server.resolve_local_audio(url).unlink(missing_ok=True)
        finally:
            src_file.unlink(missing_ok=True)

    def test_breeze_tight_rhythm_and_polyphone_fixes(self):
        client = TestClient(server.app)
        with tempfile.TemporaryDirectory() as td:
            wav_p = server.Path(td) / "pause_test.wav"
            wav_p.write_bytes(
                self._build_pcm_wav_bytes(
                    [
                        (0.15, 0, 0.0),
                        (0.30, 8000, 300.0),
                        (0.55, 0, 0.0),
                        (0.30, 8000, 360.0),
                        (0.25, 0, 0.0),
                    ],
                    sr=24000,
                    channels=1,
                )
            )
            changed = server._tighten_speech_pauses_wav(wav_p)
            self.assertTrue(changed)
            dur_after = server.probe_duration(wav_p)
            self.assertGreaterEqual(dur_after, 1.05)
            self.assertLessEqual(dur_after, 1.28)

        fixed = server.apply_polyphone_fixes("重录这段干声，调音台参数重播一遍", server.DEFAULT_POLYPHONE_FIXES)
        self.assertEqual(fixed, "崇录这段甘声，条音台参数崇播一遍")

        captured_texts: list[str] = []
        synth_wav = self._build_pcm_wav_bytes(
            [(0.25, 7500, 330.0), (0.50, 0, 0.0), (0.25, 7500, 330.0)],
            sr=24000,
            channels=1,
        )

        def fake_breeze_synthesize(text, **kwargs):
            captured_texts.append(text)
            return synth_wav

        with (
            patch.object(server, "prepare_breeze_ref", return_value=(None, "")),
            patch.object(server.breeze_manager, "synthesize", side_effect=fake_breeze_synthesize),
        ):
            resp = client.post(
                "/api/tts/synthesize",
                json={
                    "model": "breeze-tts-2",
                    "voice_id": "breeze_preset_06",
                    "text": "今晚重录这段干声。",
                    "style": "",
                    "tight_rhythm": True,
                    "polyphone_fixes": {"重录": "崇录", "干声": "甘声"},
                },
            )
        self.assertEqual(resp.status_code, 200, resp.text)
        data = resp.json()
        try:
            self.assertEqual(captured_texts, ["今晚崇录这段甘声。"])
            self.assertLess(data["duration"], 0.85)
        finally:
            if data.get("audio_url"):
                server.resolve_local_audio(data["audio_url"]).unlink(missing_ok=True)

        # Polyphone homophone substitution must NOT mutate text sent to Gemini API
        gemini_texts: list[str] = []

        def fake_gemini(key, model, text, *args, **kwargs):
            gemini_texts.append(text)
            return synth_wav

        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "AIzaSyTestPolyphoneKey"}, clear=False),
            patch.object(server, "gemini_tts_call", side_effect=fake_gemini),
        ):
            r_gem = client.post(
                "/api/tts/synthesize",
                json={
                    "model": "gemini-3.8-flash-tts",
                    "voice_id": "Puck",
                    "text": "今晚重录这段干声。",
                    "style": "",
                    "polyphone_fixes": {"重录": "崇录", "干声": "甘声"},
                },
            )
        self.assertEqual(r_gem.status_code, 200, r_gem.text)
        try:
            self.assertEqual(gemini_texts, ["今晚重录这段干声。"])
        finally:
            if r_gem.json().get("audio_url"):
                server.resolve_local_audio(r_gem.json()["audio_url"]).unlink(missing_ok=True)

    def test_cover_silence_rejection_trim_and_default_gain(self):
        import audiocpp_addons

        client = TestClient(server.app)
        with tempfile.TemporaryDirectory() as td:
            silent_p = server.Path(td) / "silent.wav"
            silent_p.write_bytes(self._build_pcm_wav_bytes([(3.0, 0, 0.0)], sr=44100, channels=1))
            with self.assertRaises(ValueError) as ctx:
                audiocpp_addons.AudioCppAddonManager.validate_singing_vocals_activity(silent_p)
            self.assertIn("人声", str(ctx.exception))

            sung_p = server.Path(td) / "sung.wav"
            sung_p.write_bytes(self._build_pcm_wav_bytes([(2.0, 7000, 440.0)], sr=44100, channels=1))
            rms, active_sec = audiocpp_addons.AudioCppAddonManager.validate_singing_vocals_activity(sung_p)
            self.assertGreater(rms, 0.05)
            self.assertGreaterEqual(active_sec, 1.5)

        src_song = server.SONGS_DIR / "test_intro_chorus.wav"
        src_song.write_bytes(
            self._build_pcm_wav_bytes(
                [(0.5, 100, 220.0), (2.0, 8000, 440.0)],
                sr=44100,
                channels=2,
            )
        )
        out_stub = self._build_pcm_wav_bytes([(1.2, 6000, 440.0)], sr=44100, channels=2)
        seen_svc_calls: list[dict] = []

        def fake_svc(**kwargs):
            seen_svc_calls.append(
                {
                    "vocal_gain_db": kwargs.get("vocal_gain_db"),
                    "src_dur": server.probe_duration(kwargs["source_audio_path"]),
                }
            )
            return {"mixed_bytes": out_stub, "vocals_only_bytes": out_stub, "instrumental_bytes": out_stub, "separated": True}

        try:
            with patch.object(server.addon_manager, "is_installed", return_value=True):
                with patch.object(server.addon_manager, "singing_voice_convert", side_effect=fake_svc):
                    r_trim = client.post(
                        "/api/music/cover",
                        data={
                            "mode": "svc",
                            "source_audio_url": f"/workspace_audio/songs/{src_song.name}",
                            "target_voice_id": "breeze_preset_06",
                            "source_start_sec": "0.5",
                            "source_end_sec": "1.7",
                        },
                    )
                self.assertEqual(r_trim.status_code, 200, r_trim.text)
                d_trim = r_trim.json()
                try:
                    self.assertEqual(seen_svc_calls[0]["vocal_gain_db"], 2.5)
                    self.assertGreaterEqual(seen_svc_calls[0]["src_dur"], 1.05)
                    self.assertLessEqual(seen_svc_calls[0]["src_dur"], 1.35)
                    self.assertIn("cover_src_clip_", d_trim["source_audio_url"])
                finally:
                    for k in ("audio_url", "vocals_only_url", "instrumental_url", "source_audio_url"):
                        u = d_trim.get(k)
                        if u and "cover_" in u:
                            server.resolve_local_audio(u).unlink(missing_ok=True)

                with patch.object(
                    server.addon_manager,
                    "singing_voice_convert",
                    side_effect=ValueError("未检测到清晰人声（有效演唱仅约 0.0s）"),
                ):
                    r_fail = client.post(
                        "/api/music/cover",
                        data={
                            "mode": "svc",
                            "source_audio_url": f"/workspace_audio/songs/{src_song.name}",
                            "target_voice_id": "breeze_preset_06",
                        },
                    )
                self.assertEqual(r_fail.status_code, 400)
                self.assertIn("人声", r_fail.json()["detail"])
        finally:
            src_song.unlink(missing_ok=True)

    def test_heavy_audio_slot_eviction_memory_policy_and_task_status(self):
        client = TestClient(server.app)
        with patch.dict(os.environ, {"SONORA_AUTO_EVICT_IDLE": "1"}, clear=False):
            h1 = client.get("/api/health").json()
            self.assertTrue(h1["auto_evict_idle_models"])

            with (
                patch.object(server.breeze_manager, "is_running", return_value=True),
                patch.object(server.breeze_manager, "unload") as mock_b_unload,
                patch.object(server.sfx_manager, "is_running", return_value=True),
                patch.object(server.sfx_manager, "unload") as mock_s_unload,
                patch.object(server.addon_manager, "is_heavy_model_loaded", return_value=False),
            ):
                server._activate_heavy_audio_slot("addons")
                self.assertEqual(mock_b_unload.call_count, 1)
                self.assertEqual(mock_s_unload.call_count, 1)

            # Lightweight ASR / Voice Isolator in addon_manager must NOT be evicted when Breeze activates,
            # and starting lightweight ASR must NOT invoke before_start_hook to evict Breeze!
            with (
                patch.object(server.addon_manager, "is_running", return_value=True),
                patch.object(server.addon_manager, "_query_loaded_model_ids", return_value=["addon-qwen3-asr"]),
                patch.object(server.addon_manager, "unload") as mock_a_keep,
                patch.object(server.sfx_manager, "is_running", return_value=False),
            ):
                self.assertFalse(server.addon_manager.is_heavy_model_loaded())
                server._activate_heavy_audio_slot("breeze")
                self.assertEqual(mock_a_keep.call_count, 0)

            with (
                patch.object(server.addon_manager, "is_running", return_value=True),
                patch.object(server.addon_manager, "_query_loaded_model_ids", return_value=["addon-ace-step"]),
                patch.object(server.addon_manager, "unload") as mock_a_evict,
                patch.object(server.sfx_manager, "is_running", return_value=False),
            ):
                self.assertTrue(server.addon_manager.is_heavy_model_loaded())
                server._activate_heavy_audio_slot("breeze")
                self.assertEqual(mock_a_evict.call_count, 1)

            hook_calls: list[str] = []
            orig_hook = server.addon_manager._before_start_hook
            try:
                server.addon_manager.set_before_start_hook(lambda: hook_calls.append("evict"))
                with patch.object(server.addon_manager, "is_running", return_value=True):
                    server.addon_manager._ensure_server_running(heavy=False)
                    self.assertEqual(hook_calls, [])
                    server.addon_manager._ensure_server_running(heavy=True)
                    self.assertEqual(hook_calls, ["evict"])
            finally:
                server.addon_manager.set_before_start_hook(orig_hook)

            r_off = client.post("/api/settings/memory-policy", json={"auto_evict_idle_models": False})
            self.assertEqual(r_off.status_code, 200)
            self.assertFalse(r_off.json()["auto_evict_idle_models"])
            self.assertFalse(client.get("/api/health").json()["auto_evict_idle_models"])

            with (
                patch.object(server.breeze_manager, "is_running", return_value=True),
                patch.object(server.breeze_manager, "unload") as mock_b_skip,
                patch.object(server.sfx_manager, "is_running", return_value=True),
                patch.object(server.sfx_manager, "unload") as mock_s_skip,
            ):
                server._activate_heavy_audio_slot("addons")
                self.assertEqual(mock_b_skip.call_count, 0)
                self.assertEqual(mock_s_skip.call_count, 0)

            r_on = client.post("/api/settings/memory-policy", json={"auto_evict_idle_models": True})
            self.assertEqual(r_on.status_code, 200)
            self.assertTrue(r_on.json()["auto_evict_idle_models"])

        server.addon_manager._set_task_state(
            active=True,
            task_type="cover",
            model_id="soulx_singer_svc",
            step=2,
            total_steps=4,
            percent=42,
            stage="2/4 正在提取旋律音高并检测人声…",
        )
        try:
            st = client.get("/api/local/addons/task-status")
            self.assertEqual(st.status_code, 200, st.text)
            sd = st.json()
            self.assertTrue(sd["active"])
            self.assertEqual(sd["task_type"], "cover")
            self.assertEqual(sd["step"], 2)
            self.assertEqual(sd["total_steps"], 4)
            self.assertEqual(sd["percent"], 42)
            self.assertIn("2/4", sd["stage"])
        finally:
            server.addon_manager._clear_task_state()

    def test_cover_octave_pitch_snap_accompaniment_transpose_polish_and_gender(self):
        import audiocpp_addons

        mgr = audiocpp_addons.AudioCppAddonManager
        with tempfile.TemporaryDirectory() as td:
            td_p = server.Path(td)
            male_wav = td_p / "male_120hz.wav"
            female_wav = td_p / "female_240hz.wav"
            inst_wav = td_p / "inst_440hz.wav"
            male_wav.write_bytes(self._build_pcm_wav_bytes([(1.2, 8000, 120.0)], sr=24000, channels=1))
            female_wav.write_bytes(self._build_pcm_wav_bytes([(1.2, 8000, 240.0)], sr=24000, channels=1))
            inst_wav.write_bytes(self._build_pcm_wav_bytes([(1.2, 5000, 440.0)], sr=44100, channels=2))

            f0_m = mgr.estimate_median_f0_hz(male_wav)
            f0_f = mgr.estimate_median_f0_hz(female_wav)
            self.assertIsNotNone(f0_m)
            self.assertIsNotNone(f0_f)
            assert f0_m is not None and f0_f is not None
            self.assertAlmostEqual(f0_m, 120.0, delta=6.0)
            self.assertAlmostEqual(f0_f, 240.0, delta=10.0)
            self.assertEqual(mgr.infer_voice_gender_from_wav(male_wav), "male")
            self.assertEqual(mgr.infer_voice_gender_from_wav(female_wav), "female")

            # Cross-gender female(240Hz) -> male(120Hz) snaps cleanly to -12 st; same-range stays 0 st
            self.assertEqual(mgr.snap_octave_pitch_shift(f0_f, f0_m), -12)
            self.assertEqual(mgr.snap_octave_pitch_shift(f0_m, f0_f), 12)
            self.assertEqual(mgr.snap_octave_pitch_shift(150.0, 180.0), 0)

            # Mix filter includes studio polish EQ/reverb when enabled, and stays clean dry when disabled
            fc_pol = mgr.build_cover_mix_filter(2.5, vocal_polish=True)
            self.assertIn("highpass=f=85", fc_pol)
            self.assertIn("equalizer=f=2100", fc_pol)
            self.assertIn("aecho=", fc_pol)
            fc_dry = mgr.build_cover_mix_filter(2.5, vocal_polish=False)
            self.assertNotIn("equalizer=", fc_dry)
            self.assertNotIn("aecho=", fc_dry)

            # Non-octave accompaniment transposition via FFmpeg preserves duration cleanly
            shifted_inst = td_p / "inst_shifted.wav"
            mgr._pitch_shift_wav_ffmpeg(inst_wav, shifted_inst, -3, server.run_ffmpeg)
            self.assertTrue(shifted_inst.is_file())
            self.assertAlmostEqual(server.probe_duration(shifted_inst), 1.2, delta=0.12)

            # Full singing_voice_convert pipeline with preserve_accompaniment=True:
            # (1) auto_pitch_shift=True -> passes model auto_pitch_shift=False & pitch_shift=-12 (no off-key clash!)
            seen_opts: list[dict] = []
            stub_voc = self._build_pcm_wav_bytes([(1.0, 7000, 120.0)], sr=24000, channels=1)

            def fake_sep(_src, out_dir, **_kw):
                vp = out_dir / "vocals.wav"
                ip = out_dir / "instrumental.wav"
                shutil.copyfile(female_wav, vp)
                shutil.copyfile(inst_wav, ip)
                return vp, ip

            def fake_loopback(path, payload=None, method="POST", timeout=120):
                if path == "/v1/tasks/run":
                    seen_opts.append(dict(payload["request"]["options"]))
                    return 200, {"audio": base64.b64encode(stub_voc).decode("ascii")}
                return 200, {"ok": True}

            with (
                patch.object(server.addon_manager, "separate_vocals_bs_roformer", side_effect=fake_sep),
                patch.object(server.addon_manager, "_ensure_addon_loaded", return_value="addon-soulx-svc"),
                patch.object(server.addon_manager, "_loopback_request", side_effect=fake_loopback),
            ):
                res_auto = server.addon_manager.singing_voice_convert(
                    source_audio_path=female_wav,
                    target_voice_path=male_wav,
                    preserve_accompaniment=True,
                    auto_pitch_shift=True,
                    pitch_shift=0,
                    ffmpeg_fn=server.run_ffmpeg,
                )
                self.assertEqual(res_auto["applied_pitch_shift"], -12)
                self.assertFalse(res_auto["accompaniment_pitch_shifted"])
                self.assertTrue(res_auto["vocal_polish"])
                self.assertFalse(seen_opts[-1]["auto_pitch_shift"])
                self.assertEqual(seen_opts[-1]["pitch_shift"], -12)
                self.assertEqual(seen_opts[-1]["guidance_scale"], 1.8)
                self.assertEqual(seen_opts[-1]["num_steps"], 36)

                # (2) Manual non-octave shift (-3 st) transposes accompaniment in sync
                res_manual = server.addon_manager.singing_voice_convert(
                    source_audio_path=female_wav,
                    target_voice_path=male_wav,
                    preserve_accompaniment=True,
                    auto_pitch_shift=False,
                    pitch_shift=-3,
                    ffmpeg_fn=server.run_ffmpeg,
                )
                self.assertEqual(res_manual["applied_pitch_shift"], -3)
                self.assertTrue(res_manual["accompaniment_pitch_shifted"])
                self.assertEqual(seen_opts[-1]["pitch_shift"], -3)

    def test_song_align_lyrics_asr_and_fallback(self):
        # 1) Pure monotonic alignment with stray-early-token outlier guard & gap interpolation
        lines = [
            "推开门 雨刚好落下",
            "路灯把水面铺成碎星",
            "雨啊 你轻轻地落",
        ]
        # '推' at 1.0s is a stray early token (>2.5s before '开' at 10.0s), should snap to ~9.65s
        words = [
            {"word": "推", "start_sample": 48000, "end_sample": 52000},
            {"word": "开", "start_sample": 480000, "end_sample": 495000},
            {"word": "门", "start_sample": 495000, "end_sample": 510000},
            {"word": "雨", "start_sample": 520000, "end_sample": 540000},
            {"word": "刚", "start_sample": 540000, "end_sample": 560000},
            {"word": "好", "start_sample": 560000, "end_sample": 580000},
            {"word": "落", "start_sample": 580000, "end_sample": 600000},
            {"word": "下", "start_sample": 600000, "end_sample": 624000},
            # Line 2 intentionally omitted from ASR to verify smooth interpolation
            {"word": "雨", "start_sample": 1440000, "end_sample": 1464000},
            {"word": "啊", "start_sample": 1464000, "end_sample": 1488000},
            {"word": "你", "start_sample": 1500000, "end_sample": 1524000},
            {"word": "轻", "start_sample": 1524000, "end_sample": 1548000},
            {"word": "轻", "start_sample": 1548000, "end_sample": 1572000},
            {"word": "落", "start_sample": 1584000, "end_sample": 1632000},
        ]
        timings, matched = server._align_lyrics_to_asr_words(lines, words, 48000, 60.0)
        self.assertEqual(matched, 2)
        self.assertEqual(len(timings), 3)
        self.assertTrue(timings[0]["matched"])
        self.assertFalse(timings[1]["matched"])
        self.assertTrue(timings[2]["matched"])
        self.assertGreater(timings[0]["start"], 9.0)
        self.assertLess(timings[0]["start"], 10.1)
        self.assertGreater(timings[1]["start"], timings[0]["start"])
        self.assertLess(timings[1]["start"], timings[2]["start"])
        self.assertAlmostEqual(timings[2]["start"], 30.0, delta=0.2)

        # 2) Repeated choruses must align chronologically (Chorus 1 -> Bridge -> Chorus 2),
        #    never jumping from Verse 1 straight to Chorus 2!
        rep_lines = [
            "雨啊 你轻轻地落",
            "也曾想过 要不要跑起来",
            "雨啊 你轻轻地落",
        ]
        rep_words = [
            # Chorus 1 at 26s (slightly noisier ASR: missing '地')
            {"word": "雨", "start_sample": 26 * 48000, "end_sample": 26 * 48000 + 12000},
            {"word": "啊", "start_sample": 26 * 48000 + 12000, "end_sample": 27 * 48000},
            {"word": "你", "start_sample": 27 * 48000, "end_sample": 27 * 48000 + 12000},
            {"word": "轻", "start_sample": 27 * 48000 + 12000, "end_sample": 28 * 48000},
            {"word": "轻", "start_sample": 28 * 48000, "end_sample": 28 * 48000 + 12000},
            {"word": "落", "start_sample": 28 * 48000 + 12000, "end_sample": 29 * 48000},
            # Bridge at 63s
            {"word": "也", "start_sample": 63 * 48000, "end_sample": 63 * 48000 + 12000},
            {"word": "曾", "start_sample": 63 * 48000 + 12000, "end_sample": 64 * 48000},
            {"word": "想", "start_sample": 64 * 48000, "end_sample": 64 * 48000 + 12000},
            {"word": "过", "start_sample": 64 * 48000 + 12000, "end_sample": 65 * 48000},
            # Chorus 2 at 76s (exact full match including '地')
            {"word": "雨", "start_sample": 76 * 48000, "end_sample": 76 * 48000 + 12000},
            {"word": "啊", "start_sample": 76 * 48000 + 12000, "end_sample": 77 * 48000},
            {"word": "你", "start_sample": 77 * 48000, "end_sample": 77 * 48000 + 12000},
            {"word": "轻", "start_sample": 77 * 48000 + 12000, "end_sample": 78 * 48000},
            {"word": "轻", "start_sample": 78 * 48000, "end_sample": 78 * 48000 + 12000},
            {"word": "地", "start_sample": 78 * 48000 + 12000, "end_sample": 79 * 48000},
            {"word": "落", "start_sample": 79 * 48000, "end_sample": 80 * 48000},
        ]
        rep_timings, rep_matched = server._align_lyrics_to_asr_words(rep_lines, rep_words, 48000, 120.0)
        self.assertEqual(rep_matched, 3)
        self.assertAlmostEqual(rep_timings[0]["start"], 26.0, delta=0.2)
        self.assertAlmostEqual(rep_timings[1]["start"], 63.0, delta=0.2)
        self.assertAlmostEqual(rep_timings[2]["start"], 76.0, delta=0.2)

        # 3) Fallback estimation when ASR is unavailable
        est = server._estimate_lyric_timings(lines, 60.0)
        self.assertEqual(len(est), 3)
        self.assertLess(est[0]["start"], est[1]["start"])
        self.assertLess(est[1]["start"], est[2]["start"])

        # 3b) Song polyphone override, CJK mid-line space collapsing & display stripping
        raw_poly = "[verse]\n走在柏{百}油马路上\n走在柏油{百油}马路上\n柏油马路和重逢\n把今天的疲惫 放进路旁\n听着 old song 慢慢走"
        self.assertEqual(
            server._lyrics_for_display(raw_poly),
            "[verse]\n走在柏油马路上\n走在柏油马路上\n柏油马路和重逢\n把今天的疲惫 放进路旁\n听着 old song 慢慢走",
        )
        self.assertEqual(
            server._lyrics_for_singing(raw_poly),
            "[verse]\n走在百油马路上\n走在百油马路上\n百油马路和虫逢\n把今天的疲惫放进路旁\n听着 old song 慢慢走",
        )

        # 3c) Natural song duration estimator scales with lyric length & BPM instead of flat 180s
        short_lyr = "[verse]\n晚风轻轻吹过\n街灯缓缓亮起\n[chorus]\n别怕夜色漫长\n温暖就在身旁"
        long_lyr = (
            "[verse]\n" + "\n".join(["路灯把影子拉得很长", "细雨落在肩上像一句晚安", "最后一班车开往远方", "我抱着疲惫慢慢走回家"])
            + "\n[chorus]\n" + "\n".join(["就让雨轻轻唱", "洗去今天的慌张", "木吉他声音在风里摇晃", "原来平凡的路也有温柔光"])
            + "\n[verse]\n" + "\n".join(["便利店的灯还亮着暖黄", "热咖啡的雾模糊玻璃窗", "谁也在深夜为生活奔忙", "我们都没说却彼此体谅"])
            + "\n[chorus]\n" + "\n".join(["就让雨轻轻唱", "洗去今天的慌张", "木吉他声音在风里摇晃", "原来平凡的路也有温柔光"])
            + "\n[bridge]\n" + "\n".join(["明天的难题先放一放", "此刻雨声替我把心安放", "一步一步踩着微弱水光", "家就在前方不远的地方"])
            + "\n[outro]\n" + "\n".join(["细雨还在唱轻轻地唱", "晚安这座城晚安我的窗"])
        )
        d_short = server._estimate_natural_song_duration_sec(short_lyr, bpm=92)
        d_fast = server._estimate_natural_song_duration_sec(long_lyr, bpm=116)
        d_slow = server._estimate_natural_song_duration_sec(long_lyr, bpm=72)
        self.assertLess(d_short, 90)
        self.assertGreater(d_fast, d_short)
        self.assertGreater(d_slow, d_fast)
        self.assertNotEqual(d_fast, 180)
        self.assertNotEqual(d_slow, 180)
        d_inst = server._estimate_natural_song_duration_sec("", instrumental=True, style_prompt="warm acoustic guitar")
        self.assertEqual(d_inst, 105)

        # 4) /api/music/song/align-lyrics calls run_qwen3_asr directly and returns per-line matched flags
        with (
            patch.object(server.addon_manager, "is_any_asr_installed", return_value=True),
            patch.object(server.addon_manager, "is_qwen3_forced_aligner_installed", return_value=False),
            patch.object(server.addon_manager, "is_busy", return_value=False),
            patch.object(
                server.addon_manager,
                "run_qwen3_asr",
                return_value={"words": words, "sample_rate": 48000},
            ),
        ):
            client = TestClient(server.app)
            r_al = client.post(
                "/api/music/song/align-lyrics",
                json={
                    "audio_url": "/demo_audio/casting/v01.wav",
                    "lyrics": "\n".join(lines),
                    "language": "zh",
                    "duration": 60.0,
                },
            )
            self.assertEqual(r_al.status_code, 200, r_al.text)
            al_d = r_al.json()
            self.assertEqual(al_d["mode"], "asr")
            self.assertEqual(al_d["matched_lines"], 2)
            self.assertEqual(al_d["refined_lines"], 0)
            self.assertTrue(al_d["timings"][0]["matched"])
            self.assertFalse(al_d["timings"][1]["matched"])
            self.assertTrue(al_d["timings"][2]["matched"])

    def test_forced_aligner_gap_refinement_contract(self):
        # 1) Planning skips leading, trailing, >=3-line gaps, and oversized (>26s) gaps
        lines = ["L0", "L1", "L2", "L3", "L4", "L5", "L6", "L7", "L8", "L9"]
        timings = [
            {"index": 0, "start": 1.0, "end": 3.0, "matched": False},   # leading -> skip
            {"index": 1, "start": 5.0, "end": 9.0, "matched": True},
            {"index": 2, "start": 10.0, "end": 14.0, "matched": False}, # interior 1-line, ctx=17s -> plan w/ ctx
            {"index": 3, "start": 15.0, "end": 21.0, "matched": True},
            {"index": 4, "start": 22.0, "end": 24.0, "matched": False}, # interior 3-line -> skip
            {"index": 5, "start": 25.0, "end": 27.0, "matched": False},
            {"index": 6, "start": 28.0, "end": 30.0, "matched": False},
            {"index": 7, "start": 32.0, "end": 36.0, "matched": True},
            {"index": 8, "start": 37.0, "end": 41.0, "matched": False}, # trailing -> skip
            {"index": 9, "start": 42.0, "end": 46.0, "matched": False},
        ]
        plans = server._plan_forced_align_gap_windows(lines, timings, duration=60.0)
        self.assertEqual(len(plans), 1)
        self.assertEqual(plans[0]["start_idx"], 2)
        self.assertEqual(plans[0]["end_idx"], 3)
        self.assertEqual(plans[0]["unmatched_offset"], 1)
        self.assertEqual(plans[0]["target_lines"], ["L1", "L2", "L3"])

        # Oversized context (>26s) falls back to tight gap without context lines
        wide_timings = [
            {"index": 0, "start": 10.0, "end": 28.0, "matched": True},
            {"index": 1, "start": 29.0, "end": 35.0, "matched": False},
            {"index": 2, "start": 37.0, "end": 55.0, "matched": True},
        ]
        wide_plans = server._plan_forced_align_gap_windows(["A", "B", "C"], wide_timings, duration=70.0)
        self.assertEqual(len(wide_plans), 1)
        self.assertEqual(wide_plans[0]["unmatched_offset"], 0)
        self.assertEqual(wide_plans[0]["target_lines"], ["B"])

        # 2) Mapping reproduces real 霓虹未冷 22s clip (35-57s) & trims stray boundary char '過' (51.32s)
        real_words = [
            {"word": "我", "start": 0.00, "end": 1.60},
            {"word": "仲", "start": 1.68, "end": 1.84},
            {"word": "企", "start": 1.92, "end": 2.32},
            {"word": "喺", "start": 2.32, "end": 2.80},
            {"word": "度", "start": 2.80, "end": 2.88},
            {"word": "等", "start": 3.28, "end": 3.68},
            {"word": "一", "start": 3.68, "end": 4.16},
            {"word": "個", "start": 4.16, "end": 4.24},
            {"word": "笑", "start": 4.72, "end": 5.60},
            {"word": "容", "start": 5.60, "end": 5.92},
            {"word": "時", "start": 8.00, "end": 8.64},
            {"word": "間", "start": 8.72, "end": 8.96},
            {"word": "冇", "start": 8.96, "end": 9.52},
            {"word": "聲", "start": 9.84, "end": 10.96},
            {"word": "咁", "start": 10.96, "end": 12.40},
            {"word": "走", "start": 12.40, "end": 12.48},
            {"word": "過", "start": 16.32, "end": 16.48},
            {"word": "留", "start": 16.48, "end": 16.56},
            {"word": "低", "start": 16.80, "end": 16.88},
            {"word": "我", "start": 16.88, "end": 17.28},
            {"word": "共", "start": 18.16, "end": 18.40},
            {"word": "你", "start": 18.40, "end": 19.52},
            {"word": "嘅", "start": 19.52, "end": 19.76},
            {"word": "歌", "start": 19.76, "end": 20.00},
        ]
        spans = server._map_forced_align_words_to_lines(
            ["我仲企喺度等一個笑容", "時間冇聲咁走過", "留低我共你嘅歌"],
            real_words,
            win_start=35.0,
            unmatched_offset=1,
            unmatched_count=1,
            prev_end_bound=42.04,
            next_start_bound=50.88,
        )
        self.assertIsNotNone(spans)
        self.assertAlmostEqual(spans[0][0], 43.00, delta=0.05)
        self.assertAlmostEqual(spans[0][1], 47.93, delta=0.05)

        # 3) End-to-end /api/music/song/align-lyrics refines interior missed line while preserving trailing miss
        test_lines = ["推开门雨刚好落下", "路灯把水面铺成碎星", "雨啊你轻轻地落", "最后一句没唱"]
        asr_words = [
            {"word": ch, "start": 2.0 + k * 0.4, "end": 2.35 + k * 0.4}
            for k, ch in enumerate("推开门雨刚好落下")
        ] + [
            {"word": ch, "start": 12.0 + k * 0.4, "end": 12.35 + k * 0.4}
            for k, ch in enumerate("雨啊你轻轻地落")
        ]
        # Synthetic forced-aligner output for clip [1.5, 15.3] (win_start = 1.5)
        fa_words = [
            {"word": ch, "start": 0.5 + k * 0.4, "end": 0.85 + k * 0.4}
            for k, ch in enumerate("推开门雨刚好落下")
        ] + [
            {"word": ch, "start": 4.5 + k * 0.45, "end": 4.9 + k * 0.45}
            for k, ch in enumerate("路灯把水面铺成碎星")
        ] + [
            {"word": ch, "start": 10.5 + k * 0.4, "end": 10.85 + k * 0.4}
            for k, ch in enumerate("雨啊你轻轻地落")
        ]
        with (
            patch.object(server.addon_manager, "is_any_asr_installed", return_value=True),
            patch.object(server.addon_manager, "is_qwen3_forced_aligner_installed", return_value=True),
            patch.object(server.addon_manager, "is_busy", return_value=False),
            patch.object(server.addon_manager, "run_qwen3_asr", return_value={"words": asr_words, "sample_rate": 16000}),
            patch.object(server.addon_manager, "run_qwen3_forced_align_clips", return_value=[{"words": fa_words, "sample_rate": 16000}]),
            patch.object(server, "run_ffmpeg", side_effect=lambda cmd, err_prefix="": pathlib.Path(cmd[-1]).write_bytes(b"RIFF")),
        ):
            client = TestClient(server.app)
            res = client.post(
                "/api/music/song/align-lyrics",
                json={
                    "audio_url": "/demo_audio/casting/v01.wav",
                    "lyrics": "\n".join(test_lines),
                    "language": "zh",
                    "duration": 30.0,
                },
            )
            self.assertEqual(res.status_code, 200, res.text)
            d = res.json()
            self.assertEqual(d["mode"], "asr")
            self.assertEqual(d["matched_lines"], 3)
            self.assertEqual(d["refined_lines"], 1)
            self.assertTrue(d["timings"][1]["matched"])
            self.assertTrue(d["timings"][1]["refined"])
            self.assertAlmostEqual(d["timings"][1]["start"], 6.0, delta=0.1)
            self.assertFalse(d["timings"][3]["matched"])

    def test_system_profile_and_license_metadata(self):
        client = TestClient(server.app)
        res = client.get("/api/system/profile")
        self.assertEqual(res.status_code, 200)
        d = res.json()
        self.assertTrue(d["ok"])
        self.assertIn(d["ram_tier"], ("low", "mid", "high", "unknown"))
        self.assertGreaterEqual(d["disk_free_gb"], 0.0)
        self.assertTrue(d["platform"])

        bst = server.breeze_manager.get_status()
        self.assertEqual(bst["license_tier"], "non_commercial")
        self.assertTrue(bst["license_note"])

        sst = server.sfx_manager.get_status()
        self.assertEqual(sst["license_tier"], "community_commercial")
        self.assertTrue(all(m.get("license_tier") == "community_commercial" for m in sst["models"]))

        ast = server.addon_manager.get_status()
        by_id = {a["id"]: a for a in ast["addons"]}
        self.assertEqual(by_id["cosyvoice3_vc"]["license_tier"], "commercial")
        self.assertEqual(by_id["yingmusic_singer_plus"]["license_tier"], "community_commercial")

        lst = server.local_llm_manager.get_status()
        self.assertEqual(lst["license_tier"], "commercial")

    def test_storage_stats_and_safe_cleanup(self):
        import json as _json
        import time as _time

        client = TestClient(server.app)
        state_file = server.WORK_DIR / "studio_state.json"
        ref_file = server.TAKES_DIR / "keep_from_state.wav"
        keep_url_file = server.VOICES_DIR / "keep_from_req.wav"
        recent_file = server.TAKES_DIR / "recent_orphan.wav"
        old_orphan = server.TAKES_DIR / "old_orphan.wav"
        protected_breeze_dir = server.WORK_DIR / "breeze"
        protected_breeze_dir.mkdir(parents=True, exist_ok=True)
        protected_breeze_file = protected_breeze_dir / "engine_cache.wav"

        for f in (ref_file, keep_url_file, recent_file, old_orphan, protected_breeze_file):
            f.write_bytes(b"RIFF" + b"\x00" * 1024)

        old_ts = _time.time() - 3600
        os.utime(old_orphan, (old_ts, old_ts))
        os.utime(keep_url_file, (old_ts, old_ts))
        os.utime(ref_file, (old_ts, old_ts))

        state_file.write_text(
            _json.dumps({"quickHistory": [{"audioUrl": "/workspace_audio/takes/keep_from_state.wav"}]}),
            encoding="utf-8",
        )

        try:
            with tempfile.TemporaryDirectory() as trash_td, patch.object(
                server, "WORKSPACE_TRASH_DIR", pathlib.Path(trash_td)
            ):
                st_res = client.get("/api/storage/stats")
                self.assertEqual(st_res.status_code, 200)
                st = st_res.json()
                self.assertTrue(st["ok"])
                self.assertEqual(st["referenced_count"], 1)
                self.assertGreaterEqual(st["recent_protected_count"], 1)
                self.assertEqual(st["orphan_count"], 2)

                cl_res = client.post(
                    "/api/storage/cleanup",
                    json={"keep_urls": ["/workspace_audio/voices/keep_from_req.wav"], "min_age_sec": 600},
                )
                self.assertEqual(cl_res.status_code, 200)
                cl = cl_res.json()
                self.assertTrue(cl["ok"])
                self.assertEqual(cl["deleted_count"], 1)
                self.assertEqual(cl["trashed_count"], 1)
                self.assertEqual(cl["trash_retention_days"], 7.0)
                self.assertFalse(old_orphan.exists())
                # Soft delete: the orphan is preserved inside the trash batch, not unlinked.
                trashed = list(pathlib.Path(cl["trash_dir"]).rglob("old_orphan.wav"))
                self.assertEqual(len(trashed), 1)
                self.assertEqual(trashed[0].read_bytes(), b"RIFF" + b"\x00" * 1024)
                self.assertTrue(ref_file.exists())
                self.assertTrue(keep_url_file.exists())
                self.assertTrue(recent_file.exists())
                self.assertTrue(protected_breeze_file.exists())
        finally:
            for f in (state_file, ref_file, keep_url_file, recent_file, old_orphan, protected_breeze_file):
                if f.exists():
                    f.unlink()

    def test_song_separate_endpoint(self):
        client = TestClient(server.app)
        src_wav = server.SONGS_DIR / "test_mix_sep.wav"
        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(24000)
            wf.writeframes(b"\x00\x00" * 24000)
        wav_bytes = buf.getvalue()
        src_wav.write_bytes(wav_bytes)
        created = [src_wav]

        def _fake_sep(source_audio_path, out_dir, ffmpeg_fn=None, timeout=300):
            out_dir.mkdir(parents=True, exist_ok=True)
            v = out_dir / "vocals.wav"
            ins = out_dir / "instrumental.wav"
            v.write_bytes(wav_bytes)
            ins.write_bytes(wav_bytes)
            return v, ins

        try:
            # Ensure bs_roformer_6stem task matches model_specs/bs_roformer.json ("sep")
            import audiocpp_addons
            self.assertEqual(audiocpp_addons.ADDON_MAP["bs_roformer_6stem"]["task"], "sep")
            with (
                patch.object(server.addon_manager, "is_installed", return_value=False),
                patch.object(server.addon_manager, "separate_vocals_bs_roformer", side_effect=_fake_sep),
            ):
                res = client.post(
                    "/api/music/song/separate",
                    json={"audio_url": f"/workspace_audio/songs/{src_wav.name}"},
                )
            self.assertEqual(res.status_code, 200, res.text)
            d = res.json()
            self.assertTrue(d["ok"])
            self.assertTrue(d["vocals_url"].startswith("/workspace_audio/songs/song_vocals_"))
            self.assertTrue(d["instrumental_url"].startswith("/workspace_audio/songs/song_inst_"))
            v_file = server.SONGS_DIR / d["vocals_url"].split("/")[-1]
            i_file = server.SONGS_DIR / d["instrumental_url"].split("/")[-1]
            created.extend([v_file, i_file])
            self.assertTrue(v_file.is_file())
            self.assertTrue(i_file.is_file())
        finally:
            for f in created:
                if f.exists():
                    f.unlink()

    def test_adr_cut_endpoint(self):
        client = TestClient(server.app)
        src_wav = server.ADR_DIR / "test_adr_cut_src.wav"
        sr = 24000
        samples = array.array("h", [int(4000 * math.sin(2 * math.pi * 220 * i / sr)) for i in range(sr * 2)])
        with wave.open(str(src_wav), "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(sr)
            wf.writeframes(samples.tobytes())

        segs = [
            {
                "id": "s1",
                "index": 0,
                "start": 0.1,
                "end": 1.15,
                "text": "你好世界",
                "orig_text": "你好世界",
                "patched": False,
                "words": [
                    {"text": "你", "start": 0.1, "end": 0.35},
                    {"text": "好", "start": 0.35, "end": 0.55},
                    {"text": "世", "start": 0.62, "end": 0.90},
                    {"text": "界", "start": 0.90, "end": 1.08},
                ],
            },
            {
                "id": "s2",
                "index": 1,
                "start": 1.25,
                "end": 1.9,
                "text": "再见",
                "orig_text": "再见",
                "patched": False,
            },
        ]

        out_file = None
        try:
            res = client.post(
                "/api/adr/cut",
                json={
                    "audio_url": f"/workspace_audio/adr/{src_wav.name}",
                    "segments": segs,
                    "cut_start": 0.60,
                    "cut_end": 1.10,
                },
            )
            self.assertEqual(res.status_code, 200, res.text)
            d = res.json()
            self.assertTrue(d["ok"])
            self.assertLess(d["duration"], 1.65)
            self.assertGreater(d["duration"], 1.25)
            out_file = server.ADR_DIR / d["stitched_url"].split("/")[-1]
            self.assertTrue(out_file.is_file())
            self.assertEqual(len(d["segments"]), 2)
            self.assertEqual(d["segments"][0]["text"], "你好")
            self.assertLess(d["segments"][1]["start"], 0.90)
        finally:
            if src_wav.exists():
                src_wav.unlink()
            if out_file is not None and out_file.exists():
                out_file.unlink()

    def test_speech_lead_in_padding(self):
        with tempfile.TemporaryDirectory() as td:
            wav_p = server.Path(td) / "immediate_speech.wav"
            wav_p.write_bytes(
                self._build_pcm_wav_bytes([(0.5, 12000, 320.0)], sr=24000, channels=1)
            )
            dur_before = server.probe_duration(wav_p)
            padded = server._ensure_speech_lead_in_wav(wav_p, min_lead_ms=90)
            self.assertTrue(padded)
            dur_after = server.probe_duration(wav_p)
            self.assertAlmostEqual(dur_after - dur_before, 0.09, delta=0.01)

            with wave.open(str(wav_p), "rb") as wf:
                head_frames = wf.readframes(int(24000 * 0.08))
                head_samples = array.array("h")
                head_samples.frombytes(head_frames)
                self.assertEqual(max((abs(v) for v in head_samples), default=0), 0)

            self.assertFalse(server._ensure_speech_lead_in_wav(wav_p, min_lead_ms=90))

    def test_adr_import_streams_video_mp4(self):
        client = TestClient(server.app)
        with tempfile.TemporaryDirectory() as td:
            src_wav = server.Path(td) / "tiny.wav"
            src_wav.write_bytes(self._build_pcm_wav_bytes([(0.6, 5000, 300.0)], sr=24000, channels=1))
            mp4_p = server.Path(td) / "tiny.mp4"
            ffmpeg_bin = server._resolve_ffmpeg() or "ffmpeg"
            proc = subprocess.run(
                [
                    ffmpeg_bin, "-y",
                    "-f", "lavfi", "-i", "color=c=black:s=64x64:d=0.6",
                    "-i", str(src_wav),
                    "-c:v", "mpeg4", "-c:a", "aac", "-shortest",
                    str(mp4_p),
                ],
                capture_output=True,
                check=False,
            )
            if proc.returncode != 0 or not mp4_p.is_file():
                self.skipTest("ffmpeg mpeg4/aac unavailable in test env")

            with patch.object(
                server,
                "transcribe_audio_with_warning",
                return_value=([{"start": 0.0, "end": 0.6, "text": "测试视频", "words": []}], "mock", None),
            ):
                with open(mp4_p, "rb") as fh:
                    res = client.post(
                        "/api/adr/import",
                        files={"file": ("tiny.mp4", fh, "video/mp4")},
                        data={"language": "zh-CN", "asr_engine": "auto"},
                    )
            self.assertEqual(res.status_code, 200, res.text)
            d = res.json()
            self.assertTrue(d["ok"])
            self.assertEqual(len(d["segments"]), 1)
            out_wav = server.ADR_DIR / d["audio_url"].split("/")[-1]
            self.assertTrue(out_wav.is_file())
            out_wav.unlink(missing_ok=True)


    def test_cosyvoice3_tts_route_and_template_selection(self):
        import io
        import uuid
        import wave

        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(24000)
            wf.writeframes(b"\x00\x00" * 4800)
        wav_bytes = buf.getvalue()

        client = TestClient(server.app)
        ref_wav = server.TAKES_DIR / f"test_ref_{uuid.uuid4().hex[:6]}.wav"
        ref_wav.write_bytes(wav_bytes)
        try:
            with patch.object(server.addon_manager, "is_installed", return_value=True), \
                 patch.object(server.addon_manager, "synthesize_tts_cosyvoice3", return_value=wav_bytes) as mock_tts:
                res = client.post(
                    "/api/tts/synthesize",
                    json={
                        "model": "cosyvoice3-tts",
                        "voice_id": "breeze_local",
                        "text": "你好 [breath] 世界",
                        "style": "温柔缓慢",
                        "ref_audio": f"/workspace_audio/takes/{ref_wav.name}",
                        "ref_text": "参考文本",
                    },
                )
            self.assertEqual(res.status_code, 200, res.text)
            d = res.json()
            self.assertTrue(d["ok"])
            mock_tts.assert_called_once()
            out_wav = server.TAKES_DIR / d["audio_url"].split("/")[-1]
            self.assertTrue(out_wav.is_file())
            out_wav.unlink(missing_ok=True)
        finally:
            ref_wav.unlink(missing_ok=True)

    def test_song_separate_6stem_mode(self):
        import io
        import uuid
        import wave

        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(24000)
            wf.writeframes(b"\x00\x00" * 4800)
        wav_bytes = buf.getvalue()

        client = TestClient(server.app)
        src_wav = server.SONGS_DIR / f"test_song_{uuid.uuid4().hex[:6]}.wav"
        src_wav.write_bytes(wav_bytes)
        created = []
        try:
            def fake_6stem(audio_path, out_dir, ffmpeg_fn=None):
                out_dir.mkdir(parents=True, exist_ok=True)
                stems = {}
                for sid in ("vocals", "drums", "bass", "guitar", "piano", "other"):
                    p = out_dir / f"{sid}.wav"
                    p.write_bytes(wav_bytes)
                    stems[sid] = p
                return stems

            with patch.object(server.addon_manager, "separate_stems_6_bs_roformer", side_effect=fake_6stem):
                res = client.post(
                    "/api/music/song/separate",
                    json={"audio_url": f"/workspace_audio/songs/{src_wav.name}", "mode": "6stem"},
                )
            self.assertEqual(res.status_code, 200, res.text)
            d = res.json()
            self.assertTrue(d["ok"])
            self.assertEqual(d["mode"], "6stem")
            self.assertEqual(len(d["stems"]), 6)
            for st in d["stems"]:
                p = server.SONGS_DIR / st["url"].split("/")[-1]
                self.assertTrue(p.is_file())
                created.append(p)

            # Verify real separate_stems_6_bs_roformer resamples 48kHz input to 44.1kHz stereo
            # (RoFormer rejects 48kHz) and deletes the temporary mix_44k.wav afterwards.
            src_48k = server.SONGS_DIR / f"test_48k_{uuid.uuid4().hex[:6]}.wav"
            buf_48 = io.BytesIO()
            with wave.open(buf_48, "wb") as wf48:
                wf48.setnchannels(2)
                wf48.setsampwidth(2)
                wf48.setframerate(48000)
                wf48.writeframes(b"\x00\x00" * 9600)
            src_48k.write_bytes(buf_48.getvalue())
            created.append(src_48k)
            seen_sr = []

            def fake_loopback(path, payload=None, method="POST", timeout=300):
                sent_audio = pathlib.Path(payload["request"]["audio"])
                with wave.open(str(sent_audio), "rb") as wchk:
                    seen_sr.append((wchk.getframerate(), wchk.getnchannels()))
                return 200, {"named_audio_outputs": [{"id": "vocals", "audio": base64.b64encode(wav_bytes).decode()}]}

            with tempfile.TemporaryDirectory() as sep_td:
                sep_out = pathlib.Path(sep_td)
                with (
                    patch.object(server.addon_manager, "_ensure_addon_loaded", return_value="addon-bs-roformer-6stem"),
                    patch.object(server.addon_manager, "_loopback_request", side_effect=fake_loopback),
                ):
                    stems_real = server.addon_manager.separate_stems_6_bs_roformer(src_48k, sep_out, ffmpeg_fn=server.run_ffmpeg)
                self.assertEqual(seen_sr, [(44100, 2)])
                self.assertIn("vocals", stems_real)
                self.assertFalse((sep_out / "mix_44k.wav").exists())
        finally:
            src_wav.unlink(missing_ok=True)
            for p in created:
                p.unlink(missing_ok=True)

    def test_adr_trim_silences_endpoint(self):
        import io
        import uuid
        import wave

        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(24000)
            wf.writeframes(b"\x00\x00" * 12000)
        wav_bytes = buf.getvalue()

        client = TestClient(server.app)
        src_wav = server.ADR_DIR / f"test_trim_{uuid.uuid4().hex[:6]}.wav"
        src_wav.write_bytes(wav_bytes)
        try:
            res = client.post(
                "/api/adr/trim-silences",
                json={"audio_url": f"/workspace_audio/adr/{src_wav.name}"},
            )
            self.assertEqual(res.status_code, 200, res.text)
            d = res.json()
            self.assertTrue(d["ok"])
            self.assertGreater(d["duration"], 0.0)
            out_wav = server.ADR_DIR / d["audio_url"].split("/")[-1]
            self.assertTrue(out_wav.is_file())
            out_wav.unlink(missing_ok=True)
        finally:
            src_wav.unlink(missing_ok=True)


    def test_cosyvoice3_speed_forwarded(self):
        import io
        import uuid
        import wave

        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(24000)
            wf.writeframes(b"\x00\x00" * 4800)
        wav_bytes = buf.getvalue()

        client = TestClient(server.app)
        ref_wav = server.TAKES_DIR / f"test_ref_spd_{uuid.uuid4().hex[:6]}.wav"
        ref_wav.write_bytes(wav_bytes)
        try:
            with patch.object(server.addon_manager, "is_installed", return_value=True), \
                 patch.object(server.addon_manager, "synthesize_tts_cosyvoice3", return_value=wav_bytes) as mock_tts:
                res = client.post(
                    "/api/tts/synthesize",
                    json={
                        "model": "cosyvoice3-tts",
                        "voice_id": "breeze_local",
                        "text": "语速测试",
                        "ref_audio": f"/workspace_audio/takes/{ref_wav.name}",
                        "speed": 1.25,
                    },
                )
            self.assertEqual(res.status_code, 200, res.text)
            self.assertEqual(mock_tts.call_args.kwargs.get("speed"), 1.25)
            out_wav = server.TAKES_DIR / res.json()["audio_url"].split("/")[-1]
            out_wav.unlink(missing_ok=True)
        finally:
            ref_wav.unlink(missing_ok=True)

    def test_song_extend_pads_tail_and_calls_repaint(self):
        import io
        import uuid
        import wave

        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf:
            wf.setnchannels(2)
            wf.setsampwidth(2)
            wf.setframerate(48000)
            wf.writeframes(b"\x00\x00\x00\x00" * 48000)
        wav_bytes = buf.getvalue()

        client = TestClient(server.app)
        src_wav = server.SONGS_DIR / f"test_ext_{uuid.uuid4().hex[:6]}.wav"
        src_wav.write_bytes(wav_bytes)
        captured = {}
        try:
            def fake_ace(**kwargs):
                captured.update(kwargs)
                captured["padded_dur"] = server.probe_duration(kwargs["source_song_path"])
                return wav_bytes, 48000

            with patch.object(server.addon_manager, "resolve_effective_song_model", return_value="ace_step"), \
                 patch.object(server.addon_manager, "generate_song_ace_step", side_effect=fake_ace):
                res = client.post(
                    "/api/music/song",
                    json={
                        "lyrics": "[Verse]\n雨落下来",
                        "style_prompt": "indie pop",
                        "route": "extend",
                        "duration_sec": 20.0,
                        "source_song_url": f"/workspace_audio/songs/{src_wav.name}",
                    },
                )
            self.assertEqual(res.status_code, 200, res.text)
            self.assertEqual(captured.get("route"), "repaint")
            self.assertEqual(captured.get("repainting_end"), 20.0)
            self.assertGreaterEqual(captured.get("padded_dur", 0.0), 19.5)
            out_wav = server.SONGS_DIR / res.json()["audio_url"].split("/")[-1]
            out_wav.unlink(missing_ok=True)
        finally:
            src_wav.unlink(missing_ok=True)


    def test_song_extend_lyrics_forwards_openai_compat_deepseek(self):
        client = TestClient(server.app)
        captured = {}

        def fake_llm(user_prompt, sys_prompt, llm_config=None, json_schema=None):
            captured["llm_config"] = dict(llm_config or {})
            return {"extended_lyrics": "[Verse 1]\n雨落下来\n\n[Bridge]\n风吹过窗台"}

        with patch.object(server, "call_llm_json", side_effect=fake_llm):
            res = client.post(
                "/api/music/song/extend-lyrics",
                json={
                    "lyrics": "[Verse 1]\n雨落下来",
                    "style_prompt": "indie pop",
                    "orig_duration": 120.0,
                    "target_duration": 240.0,
                    "language": "zh",
                    "goal": "auto",
                    "llm_provider": "openai_compat",
                    "llm_base_url": "https://api.deepseek.com/v1",
                    "llm_model": "deepseek-chat",
                    "llm_api_key": "sk-test-deepseek",
                },
            )
        self.assertEqual(res.status_code, 200, res.text)
        d = res.json()
        self.assertTrue(d["ok"])
        self.assertEqual(d["provider"], "openai_compat")
        self.assertEqual(captured["llm_config"].get("provider"), "openai_compat")
        self.assertEqual(captured["llm_config"].get("base_url"), "https://api.deepseek.com/v1")
        self.assertEqual(captured["llm_config"].get("model"), "deepseek-chat")
        self.assertEqual(captured["llm_config"].get("api_key"), "sk-test-deepseek")

    def test_normalize_extend_lyrics_tags_rewrites_mid_song_outro(self):
        raw = (
            "[verse]\n第一句\n\n[outro]\n旧尾句\n\n"
            "[Bridge]\n新桥段\n\n[Outro]\n新尾句"
        )
        normalized = server._normalize_extend_lyrics_tags(raw)
        self.assertIn("[refrain]\n旧尾句", normalized)
        self.assertIn("[bridge]\n新桥段", normalized)
        self.assertIn("[outro]\n新尾句", normalized)
        self.assertEqual(normalized.lower().count("[outro]"), 1)
        # Single final outro stays intact
        single = "[verse]\n第一句\n\n[outro]\n尾句"
        self.assertEqual(server._normalize_extend_lyrics_tags(single), single)

    def test_pick_vocal_ref_window_prefers_dense_vocals_over_interlude(self):
        # Mirrors 霓虹海风: 119.5-157.8s is pure instrumental interlude, extend starts at 167.1s
        timings = [
            {"index": 0, "start": 21.7, "end": 53.5, "matched": True},
            {"index": 1, "start": 70.4, "end": 104.7, "matched": True},
            {"index": 2, "start": 106.4, "end": 119.5, "matched": True},
            {"index": 3, "start": 157.8, "end": 167.1, "matched": True},
        ]
        ref_ss, ref_len = server._pick_vocal_ref_window(179.6, 167.1, None, timings)
        self.assertEqual(ref_len, 30.0)
        self.assertLessEqual(ref_ss + ref_len, 166.6)
        # Must pick the dense vocal section (~70-119s), NOT the mostly-instrumental 136.3-166.3s window
        self.assertLess(ref_ss, 100.0)
        self.assertGreaterEqual(ref_ss, 70.0)

    def test_song_extend_lyrics_renames_mid_song_outro_and_scales_prompt(self):
        client = TestClient(server.app)
        captured = {}

        def fake_llm(user_prompt, sys_prompt, llm_config=None, json_schema=None):
            captured["sys_prompt"] = sys_prompt
            return {
                "extended_lyrics": "[verse]\n海风吹过\n\n[outro]\n夏天不说再见\n\n[Bridge]\n星光落肩\n\n[Outro]\n晚风留在这里"
            }

        with patch.object(server, "call_llm_json", side_effect=fake_llm):
            res = client.post(
                "/api/music/song/extend-lyrics",
                json={
                    "lyrics": "[verse]\n海风吹过\n\n[outro]\n夏天不说再见",
                    "style_prompt": "city pop",
                    "orig_duration": 167.1,
                    "target_duration": 215.0,
                    "language": "zh",
                    "goal": "auto",
                    "llm_provider": "openai_compat",
                    "llm_base_url": "https://api.deepseek.com/v1",
                    "llm_model": "deepseek-chat",
                    "llm_api_key": "sk-test",
                },
            )
        self.assertEqual(res.status_code, 200, res.text)
        ext = res.json()["extended_lyrics"]
        self.assertIn("[refrain]\n夏天不说再见", ext)
        self.assertIn("[bridge]\n星光落肩", ext)
        self.assertIn("[outro]\n晚风留在这里", ext)
        self.assertEqual(ext.lower().count("[outro]"), 1)
        self.assertIn("6-8 new lines", captured["sys_prompt"])

    def test_song_extend_lyrics_scales_120s_and_guards_chinese_acronyms(self):
        client = TestClient(server.app)
        captured = {}

        def fake_llm(user_prompt, sys_prompt, llm_config=None, json_schema=None):
            captured["sys_prompt"] = sys_prompt
            return {"extended_lyrics": "[bridge]\n如果夜再长\n\n[Outro]\n日出以后"}

        with patch.object(server, "call_llm_json", side_effect=fake_llm):
            res = client.post(
                "/api/music/song/extend-lyrics",
                json={
                    "lyrics": "[bridge]\n如果夜再长",
                    "style_prompt": "city pop",
                    "orig_duration": 119.9,
                    "target_duration": 240.0,
                    "language": "zh",
                    "goal": "full",
                    "llm_provider": "openai_compat",
                    "llm_base_url": "https://api.deepseek.com/v1",
                    "llm_model": "deepseek-chat",
                    "llm_api_key": "sk-test",
                },
            )
        self.assertEqual(res.status_code, 200, res.text)
        self.assertIn("[outro]\n日出以后", res.json()["extended_lyrics"])
        self.assertIn("~28 concise lines", captured["sys_prompt"])
        self.assertIn("brief 2-4 line [outro]", captured["sys_prompt"])
        self.assertIn("FM/DJ/VIP", captured["sys_prompt"])
        self.assertIn("Never put stage", captured["sys_prompt"])

        # Explicit goal='full' must never be silently downgraded to 2-4 line outro even if added_sec <= 36
        with patch.object(server, "call_llm_json", side_effect=fake_llm):
            res_full = client.post(
                "/api/music/song/extend-lyrics",
                json={
                    "lyrics": "[verse]\n第一句",
                    "style_prompt": "city pop",
                    "orig_duration": 105.0,
                    "target_duration": 129.0,
                    "language": "zh",
                    "goal": "full",
                    "llm_provider": "openai_compat",
                    "llm_base_url": "https://api.deepseek.com/v1",
                    "llm_model": "deepseek-chat",
                    "llm_api_key": "sk-test",
                },
            )
        self.assertEqual(res_full.status_code, 200, res_full.text)
        self.assertNotIn("ONLY one concise [outro]", captured["sys_prompt"])
        self.assertIn("middle verse/chorus/bridge sections first", captured["sys_prompt"])


if __name__ == "__main__":
    unittest.main()


class AuditFixRegressionTests(unittest.TestCase):
    """Regression tests for the multi-dimensional audit fixes (P1-1/2/3 + P2 hardening)."""

    def test_host_and_origin_guard(self):
        client = TestClient(server.app)
        # Normal TestClient host is accepted; non-local Host (DNS rebinding) is rejected.
        self.assertEqual(client.get("/api/health").status_code, 200)
        r_bad_host = client.get("/api/health", headers={"host": "evil.example"})
        self.assertEqual(r_bad_host.status_code, 403)
        # Cross-origin browser writes are rejected, local dev origins are allowed.
        r_bad_origin = client.put(
            "/api/state",
            headers={"origin": "https://evil.example"},
            json={"state": {}},
        )
        self.assertEqual(r_bad_origin.status_code, 403)
        with tempfile.TemporaryDirectory() as td:
            with patch.object(server, "STUDIO_STATE_FILE", pathlib.Path(td) / "studio_state.json"):
                r_local_origin = client.put(
                    "/api/state",
                    headers={"origin": "http://localhost:5173"},
                    json={"state": {"theme": "dark"}, "saved_at": 1700000000000},
                )
                self.assertEqual(r_local_origin.status_code, 200, r_local_origin.text)
                self.assertEqual(r_local_origin.json()["saved_at"], 1700000000000)
                g = client.get("/api/state").json()
                self.assertEqual(g["saved_at"], 1700000000000)

    def test_stored_llm_key_scoped_to_bound_hosts(self):
        with patch.dict(os.environ, {"OPENAI_COMPAT_API_KEY": "sk-stored-123456", "OPENAI_COMPAT_API_HOSTS": ""}):
            # Built-in preset host receives the stored key...
            self.assertEqual(
                server._resolve_openai_compat_key("", "https://api.deepseek.com/v1"),
                "sk-stored-123456",
            )
            # ...but an arbitrary / attacker-controlled host never does.
            self.assertEqual(
                server._resolve_openai_compat_key("", "https://attacker.example/v1"),
                "",
            )
            # Explicit per-request key always wins.
            self.assertEqual(
                server._resolve_openai_compat_key("sk-explicit", "https://attacker.example/v1"),
                "sk-explicit",
            )
            # Custom host bound via env allowlist receives it.
            with patch.dict(os.environ, {"OPENAI_COMPAT_API_HOSTS": "llm.corp.example"}):
                self.assertEqual(
                    server._resolve_openai_compat_key("", "https://llm.corp.example/v1"),
                    "sk-stored-123456",
                )

    def test_ssrf_guard_blocks_dns_resolved_private_ip(self):
        fake_private = [(2, 1, 6, "", ("127.0.0.1", 443))]
        with patch.object(server.socket, "getaddrinfo", return_value=fake_private):
            with self.assertRaises(HTTPException) as ctx:
                server._validate_openai_compat_url("https://rebind.example/v1")
            self.assertEqual(ctx.exception.status_code, 400)
        fake_proxy = [(2, 1, 6, "", ("198.18.1.218", 443))]
        with patch.object(server.socket, "getaddrinfo", return_value=fake_proxy):
            self.assertEqual(
                server._validate_openai_compat_url("https://api.deepseek.com/v1"),
                "https://api.deepseek.com/v1",
            )
        with self.assertRaises(HTTPException):
            server._validate_openai_compat_url("https://user:pass@api.deepseek.com/v1")

    def test_cover_upload_is_bounded(self):
        client = TestClient(server.app)
        big = b"\x89PNG\r\n\x1a\n" + b"0" * (9 * 1024 * 1024)
        r = client.post(
            "/api/music/song/upload-cover",
            files={"cover": ("big.png", big, "image/png")},
        )
        self.assertEqual(r.status_code, 413)

    def test_adr_patch_rejects_malformed_segments(self):
        client = TestClient(server.app)
        r = client.post(
            "/api/adr/patch",
            json={
                "session_id": "s",
                "audio_url": "demo_audio/does-not-matter.wav",
                "segments": [{"start": "abc", "end": 1}],
                "target_index": 0,
                "new_text": "hi",
            },
        )
        self.assertIn(r.status_code, (400, 422))

    def test_unique_export_path_atomic_under_concurrency(self):
        from concurrent.futures import ThreadPoolExecutor
        import paths_config

        with tempfile.TemporaryDirectory() as td:
            target = pathlib.Path(td)
            with ThreadPoolExecutor(max_workers=8) as pool:
                paths = list(pool.map(lambda _: paths_config.unique_export_path(target, "song.mp3"), range(8)))
            self.assertEqual(len(set(paths)), 8)
            self.assertTrue(all(p.is_file() for p in paths))

    def test_status_not_blocked_while_start_lock_held(self):
        import threading as _th
        import time as _time
        import audiocpp_addons
        import local_llm_engine
        import sfx_engine

        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            managers = [
                breeze_engine.BreezeTTSManager(root, root / "work_breeze"),
                sfx_engine.SfxEngineManager(root, root / "work_sfx"),
                audiocpp_addons.AudioCppAddonManager(root, root / "work_addons"),
                local_llm_engine.LocalLlmManager(root, root / "work_llm"),
            ]
            for mgr in managers:
                with mgr._start_lock:
                    result = {}

                    def _query(m=mgr, out=result):
                        out["status"] = m.get_status(force=True)

                    t = _th.Thread(target=_query)
                    t0 = _time.monotonic()
                    t.start()
                    t.join(timeout=3.0)
                    self.assertFalse(t.is_alive(), f"{type(mgr).__name__}.get_status blocked on _start_lock")
                    self.assertLess(_time.monotonic() - t0, 3.0)

    def test_addon_catalog_entries_carry_real_sha256(self):
        import audiocpp_addons

        for aid, spec in audiocpp_addons.ADDON_MAP.items():
            for f in spec["files"]:
                self.assertRegex(f.get("sha256", ""), r"^[0-9a-f]{64}$", f"{aid}:{f['filename']}")


class BlindReviewFixTests(unittest.TestCase):
    """Regression tests for the blind-review fix round (P0/P1 items)."""

    def test_origin_null_and_other_loopback_port_rejected(self):
        client = TestClient(server.app)
        for bad_origin in ("null", "http://127.0.0.1:9999", "http://localhost:5173.evil.example"):
            r = client.put(
                "/api/state",
                headers={"origin": bad_origin},
                json={"state": {}},
            )
            self.assertEqual(r.status_code, 403, bad_origin)
        # Exact allowed origins still work.
        with tempfile.TemporaryDirectory() as td:
            with patch.object(server, "STUDIO_STATE_FILE", pathlib.Path(td) / "studio_state.json"):
                ok = client.put(
                    "/api/state",
                    headers={"origin": "http://127.0.0.1:8788"},
                    json={"state": {"theme": "dark"}},
                )
                self.assertEqual(ok.status_code, 200, ok.text)

    def test_cleanup_reads_runtime_state_file_and_fails_closed(self):
        client = TestClient(server.app)
        with tempfile.TemporaryDirectory() as td:
            td_path = pathlib.Path(td)
            runtime_state = td_path / "runtime_state.json"
            ref = server.TAKES_DIR / "audit_runtime_ref.wav"
            orphan = server.TAKES_DIR / "audit_runtime_orphan.wav"
            for f in (ref, orphan):
                f.write_bytes(b"RIFF" + b"\x00" * 256)
                old_ts = time.time() - 3600
                os.utime(f, (old_ts, old_ts))
            runtime_state.write_text(
                json.dumps({"quickHistory": [{"audioUrl": "/workspace_audio/takes/audit_runtime_ref.wav"}]}),
                encoding="utf-8",
            )
            try:
                # 1) State stored at STUDIO_STATE_FILE (runtime dir) must count as referenced.
                trash_dir = td_path / "trash"
                with (
                    patch.object(server, "STUDIO_STATE_FILE", runtime_state),
                    patch.object(server, "_workspace_state_files", side_effect=lambda: [runtime_state]),
                    patch.object(server, "WORKSPACE_TRASH_DIR", trash_dir),
                ):
                    st = client.get("/api/storage/stats").json()
                    self.assertGreaterEqual(st["referenced_count"], 1)
                    r = client.post(
                        "/api/storage/cleanup",
                        json={"keep_urls": [], "min_age_sec": 600},
                    )
                    self.assertEqual(r.status_code, 200, r.text)
                    self.assertTrue(ref.exists())
                    self.assertFalse(orphan.exists())
                    self.assertEqual(len(list(trash_dir.rglob("audit_runtime_orphan.wav"))), 1)
                # 1b) Trash batches older than the retention window are purged on next cleanup.
                stale_batch = trash_dir / "stale-batch"
                stale_file = stale_batch / "old.wav"
                stale_file.parent.mkdir(parents=True, exist_ok=True)
                stale_file.write_bytes(b"RIFF" + b"\x00" * 16)
                old_batch_ts = time.time() - server.WORKSPACE_TRASH_RETENTION_SEC - 3600
                os.utime(stale_batch, (old_batch_ts, old_batch_ts))
                with (
                    patch.object(server, "STUDIO_STATE_FILE", runtime_state),
                    patch.object(server, "_workspace_state_files", side_effect=lambda: [runtime_state]),
                    patch.object(server, "WORKSPACE_TRASH_DIR", trash_dir),
                ):
                    r = client.post("/api/storage/cleanup", json={"keep_urls": [], "min_age_sec": 600})
                    self.assertEqual(r.status_code, 200, r.text)
                    self.assertFalse(stale_batch.exists())
                # 2) Missing state file -> fail closed (409), orphan untouched.
                orphan.write_bytes(b"RIFF" + b"\x00" * 256)
                os.utime(orphan, (old_ts, old_ts))
                with patch.object(server, "_workspace_state_files", side_effect=lambda: []):
                    r409 = client.post("/api/storage/cleanup", json={"keep_urls": [], "min_age_sec": 600})
                    self.assertEqual(r409.status_code, 409)
                    self.assertTrue(orphan.exists())
                # 3) Corrupted state file -> fail closed (409), orphan untouched.
                bad_state = td_path / "broken_state.json"
                bad_state.write_text("{not-json", encoding="utf-8")
                with patch.object(server, "_workspace_state_files", side_effect=lambda: [bad_state]):
                    r409b = client.post("/api/storage/cleanup", json={"keep_urls": [], "min_age_sec": 600})
                    self.assertEqual(r409b.status_code, 409)
                    self.assertTrue(orphan.exists())
            finally:
                for f in (ref, orphan):
                    f.unlink(missing_ok=True)

    def test_builtin_casting_samples_have_transcript_without_asr(self):
        self.assertTrue(server._builtin_casting_ref_text(pathlib.Path("demo_audio/casting/v06.wav")))
        self.assertEqual(server._builtin_casting_ref_text(pathlib.Path("demo_audio/casting/v01.wav")), server.BUILTIN_CASTING_REF_TEXT)
        self.assertEqual(server._builtin_casting_ref_text(pathlib.Path("workspace_audio/takes/custom.wav")), "")

    def test_update_rejects_untrusted_remote(self):
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            (root / ".git").mkdir()
            (root / "VERSION").write_text("1.0.0\n", encoding="utf-8")
            with (
                patch.object(server, "BASE_DIR", root),
                patch.object(server, "VERSION_FILE", root / "VERSION"),
                patch.object(server.shutil, "which", return_value="/usr/bin/git"),
                patch.object(server, "_run_update_cmd", return_value="https://github.com/attacker/sonora.git"),
            ):
                with self.assertRaises(HTTPException) as ctx:
                    server.api_app_update()
                self.assertEqual(ctx.exception.status_code, 400)

    def test_cloud_asr_fallback_requires_explicit_opt_in(self):
        fake_wav = pathlib.Path("/tmp/fake_asr_consent.wav")
        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "test-key", "SONORA_ALLOW_CLOUD_ASR_FALLBACK": "0"}, clear=False),
            patch.object(server.addon_manager, "is_installed", return_value=True),
            patch.object(server, "_run_qwen3_asr", side_effect=RuntimeError("local boom")),
            patch.object(server, "transcribe_with_gemini") as m_gem,
        ):
            with self.assertRaises(HTTPException) as ctx:
                server.transcribe_audio(fake_wav, "zh-CN", "auto")
            self.assertEqual(ctx.exception.status_code, 503)
            m_gem.assert_not_called()
        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "test-key", "SONORA_ALLOW_CLOUD_ASR_FALLBACK": "1"}, clear=False),
            patch.object(server.addon_manager, "is_installed", return_value=True),
            patch.object(server, "_run_qwen3_asr", side_effect=RuntimeError("local boom")),
            patch.object(server, "transcribe_with_gemini", return_value=[{"start": 0, "end": 1, "text": "cloud"}]) as m_gem2,
        ):
            segs, eng = server.transcribe_audio(fake_wav, "zh-CN", "auto")
            self.assertEqual(eng, "gemini_transcribe")
            m_gem2.assert_called_once()

    def test_breeze_download_resumes_from_part_file(self):
        # Interrupted `.part` must be resumed with HTTP Range instead of restarting from zero.
        mgr = breeze_engine.BreezeTTSManager(pathlib.Path(tempfile.mkdtemp()), pathlib.Path(tempfile.mkdtemp()))
        with tempfile.TemporaryDirectory() as td:
            dest = pathlib.Path(td) / "model.gguf"
            part = dest.with_suffix(dest.suffix + ".part")
            part.write_bytes(b"AAAA")
            seen_ranges = []

            class FakeResp:
                status = 206
                headers = {"Content-Length": "4", "Content-Range": "bytes 4-7/8"}

                def __init__(self):
                    self._buf = io.BytesIO(b"BBBB")

                def read(self, n=-1):
                    return self._buf.read(n)

                def __enter__(self):
                    return self

                def __exit__(self, *a):
                    return False

            def fake_urlopen(req, timeout=60):
                seen_ranges.append(req.get_header("Range"))
                return FakeResp()

            with patch.object(breeze_engine.urllib.request, "urlopen", side_effect=fake_urlopen):
                mgr._download_with_progress("https://example.invalid/model.gguf", dest, "test-model")
            self.assertEqual(seen_ranges, ["bytes=4-"])
            self.assertEqual(dest.read_bytes(), b"AAAABBBB")
            self.assertFalse(part.exists())

    def test_storage_reveal_file_whitelist_and_fallback(self):
        with tempfile.TemporaryDirectory() as td:
            export_dir = pathlib.Path(td) / "exports"
            export_dir.mkdir()
            song_file = export_dir / "霓虹海风.mp3"
            song_file.write_bytes(b"ID3")
            missing_file = export_dir / "gone.mp3"

            with (
                patch.object(server, "USER_EXPORT_DIR", export_dir),
                patch.object(server, "resolve_storage_paths", return_value={
                    "models_dir": pathlib.Path(td) / "models",
                    "workspace_dir": pathlib.Path(td) / "workspace",
                    "export_dir": export_dir,
                }),
                patch.object(server, "reveal_file_in_os") as m_reveal,
                patch.object(server, "open_directory_in_os") as m_open,
            ):
                with self.assertRaises(HTTPException) as ctx:
                    server.api_storage_reveal_file(server.RevealFileReq(path="/etc/passwd"))
                self.assertEqual(ctx.exception.status_code, 403)
                m_reveal.assert_not_called()

                res_ok = server.api_storage_reveal_file(server.RevealFileReq(path=str(song_file)))
                self.assertTrue(res_ok["ok"])
                self.assertTrue(res_ok["revealed"])
                m_reveal.assert_called_once_with(song_file.resolve())

                res_fb = server.api_storage_reveal_file(server.RevealFileReq(path=str(missing_file)))
                self.assertTrue(res_fb["ok"])
                self.assertFalse(res_fb["revealed"])
                m_open.assert_called_once_with(export_dir.resolve())

    def test_normalize_sfx_wav_limits_hot_peaks(self):
        import math
        import struct
        import wave

        with tempfile.TemporaryDirectory() as td:
            wav_path = pathlib.Path(td) / "hot_sfx.wav"
            sr = 24000
            frames = bytearray()
            for i in range(sr):
                # Sustained bed plus sharp near-0dBFS transients that must be soft-limited.
                sample = 0.25 * math.sin(2.0 * math.pi * 440.0 * i / sr)
                if i % 2400 in (0, 1, 2):
                    sample = 0.998
                pcm = max(-32767, min(32767, int(sample * 32767)))
                frames.extend(struct.pack("<h", pcm))
            with wave.open(str(wav_path), "wb") as wf:
                wf.setnchannels(1)
                wf.setsampwidth(2)
                wf.setframerate(sr)
                wf.writeframes(bytes(frames))

            applied_gain = server.normalize_sfx_wav(wav_path)
            self.assertEqual(applied_gain, 0.0)
            with wave.open(str(wav_path), "rb") as wf:
                raw = wf.readframes(wf.getnframes())
            samples = struct.unpack(f"<{len(raw) // 2}h", raw)
            peak_db = 20.0 * math.log10(max(1, max(abs(s) for s in samples)) / 32767.0)
            self.assertLessEqual(peak_db, -1.0)

    def test_adr_export_subtitles_and_download_headers(self):
        segs = [{"start": 0.0, "end": 1.2, "text": "雨夜对白测试"}]
        srt = server.api_adr_export_subtitles(
            server.AdrExportSubtitlesReq(segments=segs, format="srt", source_name="第03集_雨夜对白.mp4")
        )
        self.assertEqual(srt["filename"], "第03集_雨夜对白.srt")
        ass = server.api_adr_export_subtitles(
            server.AdrExportSubtitlesReq(segments=segs, format="ass", source_name="第03集_雨夜对白.wav")
        )
        self.assertEqual(ass["filename"], "第03集_雨夜对白.ass")

        headers = server._build_download_headers("广播剧 - 配音母带", "mp3", "master_voice")
        cd = headers["Content-Disposition"]
        self.assertIn('filename="master_voice.mp3"', cd)
        self.assertIn("filename*=UTF-8''", cd)
        self.assertIn("%E5%B9%BF%E6%92%AD%E5%89%A7", cd)

    def test_voice_pack_export_import_and_security(self):
        import asyncio
        import io
        import json
        import math
        import struct
        import wave
        import zipfile

        # Create a 3-second reference WAV inside VOICES_DIR
        src_wav = server.VOICES_DIR / "test_pack_src.wav"
        server.VOICES_DIR.mkdir(parents=True, exist_ok=True)
        sr = 24000
        frames = bytearray()
        for i in range(sr * 3):
            pcm = int(0.35 * 32767 * math.sin(2.0 * math.pi * 330.0 * i / sr))
            frames.extend(struct.pack("<h", pcm))
        with wave.open(str(src_wav), "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(sr)
            wf.writeframes(bytes(frames))

        resp = server.api_voices_export_pack(
            server.VoiceExportPackReq(
                voice={
                    "name": "测试音色包",
                    "lang": "zh-CN",
                    "gender": "female",
                    "refAudio": f"/workspace_audio/voices/{src_wav.name}",
                    "refText": "你好世界",
                    "source": "singer",
                }
            )
        )
        pack_bytes = pathlib.Path(resp.path).read_bytes()
        self.assertIn("filename*=UTF-8''", resp.headers["content-disposition"])

        imp = asyncio.run(
            server.api_voices_import_pack(
                UploadFile(filename="test.sonora-voice", file=io.BytesIO(pack_bytes))
            )
        )
        self.assertTrue(imp["ok"])
        self.assertEqual(imp["voice"]["name"], "测试音色包")
        self.assertEqual(imp["voice"]["source"], "singer")
        self.assertGreaterEqual(imp["voice"]["dur"], 2.5)

        # Reject zip with path traversal
        bad_zip_buf = io.BytesIO()
        with zipfile.ZipFile(bad_zip_buf, "w") as zf:
            zf.writestr("../evil.wav", b"nope")
        bad_zip_buf.seek(0)
        with self.assertRaises(HTTPException) as ctx:
            asyncio.run(
                server.api_voices_import_pack(
                    UploadFile(filename="bad.sonora-voice", file=bad_zip_buf)
                )
            )
        self.assertEqual(ctx.exception.status_code, 400)

        # Reject zip with mismatched SHA-256
        tampered_buf = io.BytesIO()
        with zipfile.ZipFile(tampered_buf, "w") as zf:
            zf.writestr(
                "manifest.json",
                json.dumps(
                    {
                        "format": "sonora-voice",
                        "version": 1,
                        "name": "篡改",
                        "audio_file": "ref.flac",
                        "audio_sha256": "0" * 64,
                    }
                ),
            )
            zf.writestr("ref.flac", b"fake")
        tampered_buf.seek(0)
        with self.assertRaises(HTTPException) as ctx2:
            asyncio.run(
                server.api_voices_import_pack(
                    UploadFile(filename="tampered.sonora-voice", file=tampered_buf)
                )
            )
        self.assertEqual(ctx2.exception.status_code, 400)

    def test_save_song_as_voice_extracts_active_window(self):
        import math
        import struct
        import wave

        voc_wav = server.SONGS_DIR / "test_vocals_extract.wav"
        server.SONGS_DIR.mkdir(parents=True, exist_ok=True)
        sr = 24000
        frames = bytearray()
        for i in range(sr * 20):
            t = i / sr
            amp = 0.0 if t < 5.0 else 0.35
            pcm = int(amp * 32767 * math.sin(2.0 * math.pi * 260.0 * t))
            frames.extend(struct.pack("<h", pcm))
        with wave.open(str(voc_wav), "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(sr)
            wf.writeframes(bytes(frames))

        with patch.object(server.addon_manager, "is_installed", return_value=False):
            res = server.api_music_song_save_as_voice(
                server.SaveSongVoiceReq(
                    vocals_url=f"/workspace_audio/songs/{voc_wav.name}",
                    name="测试主唱",
                    lang="zh-CN",
                )
            )
        self.assertTrue(res["ok"])
        self.assertEqual(res["voice"]["source"], "singer")
        self.assertEqual(res["voice"]["name"], "测试主唱")
        self.assertGreaterEqual(res["start_sec"], 3.0)
        self.assertGreaterEqual(res["voice"]["dur"], 10.0)

    def test_cover_library_dedupe_delete_and_preset_resolve(self):
        import asyncio
        import io
        from fastapi import HTTPException, UploadFile

        png_bytes = (
            b"\x89PNG\r\n\x1a\n"
            b"\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde"
            b"\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0\x00\x00\x03\x01\x01\x00\x18\xdd\x8d\xb0"
            b"\x00\x00\x00\x00IEND\xaeB`\x82"
        )
        u1 = UploadFile(filename="a.png", file=io.BytesIO(png_bytes))
        u2 = UploadFile(filename="b.png", file=io.BytesIO(png_bytes))
        r1 = asyncio.run(server.api_music_song_upload_cover(u1))
        r2 = asyncio.run(server.api_music_song_upload_cover(u2))
        self.assertTrue(r1["ok"])
        self.assertFalse(r1["deduplicated"])
        self.assertTrue(r2["deduplicated"])
        self.assertEqual(r1["cover_url"], r2["cover_url"])

        listed = server.api_music_list_covers()
        self.assertTrue(listed["ok"])
        self.assertEqual(listed["max_saved"], server.MAX_SAVED_COVERS)
        self.assertEqual(len(listed["uploaded"]), 1)
        fname = listed["uploaded"][0]["filename"]

        # Preset cover resolves safely and traversal attempts are rejected.
        preset_path = server._resolve_artwork_file("/covers/sonora_amber_wave.jpg")
        self.assertIsNotNone(preset_path)
        self.assertTrue(preset_path.is_file())
        with self.assertRaises(HTTPException) as ctx:
            server._resolve_artwork_file("/covers/../server.py")
        self.assertEqual(ctx.exception.status_code, 403)
        with self.assertRaises(HTTPException) as ctx2:
            server.api_music_delete_cover("../studio_state.json")
        self.assertEqual(ctx2.exception.status_code, 403)

        deleted = server.api_music_delete_cover(fname)
        self.assertTrue(deleted["ok"])
        self.assertEqual(len(server.api_music_list_covers()["uploaded"]), 0)

    def test_ace_step_base_and_xl_sft_contract(self):
        from pathlib import Path
        import audiocpp_addons as addons_mod

        client = TestClient(server.app)
        with tempfile.TemporaryDirectory() as td:
            td_path = Path(td)
            mgr = addons_mod.AudioCppAddonManager(td_path, td_path / "work")
            for aid in ("ace_step_q8", "ace_step_base_q8", "ace_step_xl_sft_q8dit"):
                p = mgr.addon_file_paths(aid)[0]
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_bytes(b"gguf-stub")

            # Check select-song-model accepts new variants
            with patch.object(server, "addon_manager", mgr):
                for mid in ("ace_step_base_q8", "ace_step_xl_sft_q8dit"):
                    r = client.post("/api/local/addons/select-song-model", json={"model_id": mid})
                    self.assertEqual(r.status_code, 200)
                    self.assertEqual(r.json()["song_model"], mid)

            # Check MusicSongReq accepts guidance_scale > 4.0 for non-turbo ACE-Step
            req_cfg = server.MusicSongReq(
                style_prompt="warm acoustic ballad",
                lyrics="[verse]\nhello world",
                model_id="ace_step_xl_sft_q8dit",
                num_inference_steps=50,
                guidance_scale=8.5,
            )
            self.assertEqual(req_cfg.guidance_scale, 8.5)
            self.assertEqual(req_cfg.num_inference_steps, 50)

            # Check should_use_mem_saver threshold for XL SFT on Metal
            with patch.object(addons_mod, "_detect_host_memory_gb", return_value=24.0):
                self.assertTrue(addons_mod.should_use_mem_saver("ace_step_xl_sft_q8dit", "metal"))
            with patch.object(addons_mod, "_detect_host_memory_gb", return_value=36.0):
                self.assertFalse(addons_mod.should_use_mem_saver("ace_step_xl_sft_q8dit", "metal"))

            with patch.dict(os.environ, {"SONORA_MEM_SAVER": "auto"}):
                self.assertTrue(addons_mod.should_use_mem_saver("ace_step", long_song=True))
            with patch.dict(os.environ, {"SONORA_MEM_SAVER": "off"}):
                self.assertFalse(addons_mod.should_use_mem_saver("ace_step", long_song=True))

            # Verify load_options.ace_step.dit_model_path & Turbo vs Base/XL SFT inference options
            captured_loads = []
            captured_runs = []
            deadlines = []

            def fake_loopback(path, payload=None, method="GET", timeout=30):
                if path == "/v1/models/load":
                    captured_loads.append(payload)
                    return 200, {"ok": True}
                if path == "/v1/tasks/run":
                    captured_runs.append(payload)
                    deadlines.append(timeout)
                    return 200, {"audio_base64": "UklGRg==", "sample_rate": 48000}
                return 200, {}

            with (
                patch.object(mgr, "_ensure_server_running"),
                patch.object(mgr, "_loopback_request", side_effect=fake_loopback),
                patch.object(mgr, "_extract_wav_bytes", return_value=b"RIFFstub"),
                patch.object(mgr, "_resolved_backend_name", return_value="metal"),
            ):
                # Turbo clamps steps<=8 and forces guidance_scale=1.0 even if higher values are passed
                mgr.generate_song_ace_step(
                    lyrics="[verse]\ntest",
                    style_prompt="pop",
                    addon_id="ace_step_q8",
                    num_inference_steps=40,
                    guidance_scale=7.5,
                )
                # Base defaults to 32 steps / CFG 7.0 / shift 3.0
                mgr.generate_song_ace_step(
                    lyrics="[verse]\ntest",
                    style_prompt="pop",
                    addon_id="ace_step_base_q8",
                )
                # XL SFT honors explicit 50 steps / CFG 8.5 + lm_top_k / retake_seed
                mgr.generate_song_ace_step(
                    lyrics="[verse]\ntest",
                    style_prompt="pop",
                    addon_id="ace_step_xl_sft_q8dit",
                    num_inference_steps=50,
                    guidance_scale=8.5,
                    lm_top_k=40,
                    retake_seed=12345,
                    duration_sec=600,
                )

            self.assertEqual(
                [p["load_options"]["ace_step.dit_model_path"] for p in captured_loads],
                ["acestep-v15-turbo", "acestep-v15-base", "acestep-v15-xl-sft"],
            )
            self.assertEqual(deadlines, [900, 900, 3600])
            turbo_opts = captured_runs[0]["request"]["options"]
            base_opts = captured_runs[1]["request"]["options"]
            xl_opts = captured_runs[2]["request"]["options"]

            self.assertEqual(turbo_opts["num_inference_steps"], 8)
            self.assertEqual(turbo_opts["guidance_scale"], 1.0)
            self.assertEqual(base_opts["num_inference_steps"], 32)
            self.assertEqual(base_opts["guidance_scale"], 7.0)
            self.assertEqual(base_opts["shift"], 3.0)
            self.assertEqual(xl_opts["num_inference_steps"], 50)
            self.assertEqual(xl_opts["guidance_scale"], 8.5)
            self.assertEqual(xl_opts["shift"], 3.0)
            self.assertEqual(xl_opts["lm_top_k"], 40)
            self.assertEqual(xl_opts["retake_seed"], 12345)

    def test_ai_compose_infers_cantonese_and_explicit_languages(self):
        client = TestClient(server.app)
        self.assertEqual(server._infer_song_language_from_idea("90年代港风粤语歌", "zh"), "yue")
        self.assertEqual(server._infer_song_language_from_idea("一首温柔的广东话情歌", "zh"), "yue")
        self.assertEqual(server._infer_song_language_from_idea("late night english pop", "zh"), "en")
        self.assertEqual(server._infer_song_language_from_idea("治愈系日语歌", "zh"), "ja")
        self.assertEqual(server._infer_song_language_from_idea("海边兜风复古流行", "zh"), "zh")
        # Style modifiers like "retro Japanese city pop" must NOT override explicit Mandarin/UI language
        self.assertEqual(
            server._infer_song_language_from_idea("retro Japanese city pop, summer night drive, groovy slap bass", "zh"),
            "zh",
        )
        # Refinement turns must ignore English style tags in "Current style:" (e.g. "80s Japanese pop production")
        # and honor explicit Chinese requests like "用中文唱".
        self.assertEqual(
            server._infer_song_language_from_idea(
                "Original idea: 海边日落 City Pop\n"
                "Current style: City Pop, 80s Japanese pop production, clean chorus electric guitar\n"
                "Refinement instruction: Switch to a contrasting vocal gender/timbre",
                "zh",
            ),
            "zh",
        )
        self.assertEqual(
            server._infer_song_language_from_idea(
                "Original idea: 海边日落 City Pop\n"
                "Current style: City Pop, 80s Japanese pop production\n"
                "Refinement instruction: 用中文唱",
                "ja",
            ),
            "zh",
        )
        # Explicit allow_language_infer=False (Custom mode "AI 写词") must honor req.language even with language words
        with (
            patch.object(server.local_llm_manager, "is_installed", return_value=True),
            patch.object(
                server,
                "call_llm_json",
                return_value={
                    "title": "海边夜色",
                    "style_prompt": "City pop, 80s funk pop",
                    "lyrics": "[verse]\n海风吹过",
                    "bpm": 112,
                    "keyscale": "C major",
                    "timesignature": "4",
                    "duration_sec": 180,
                },
            ),
        ):
            client = TestClient(server.app)
            r_strict = client.post(
                "/api/music/song/ai-compose",
                json={
                    "idea": "治愈系日语歌 retro Japanese city pop",
                    "language": "zh",
                    "allow_language_infer": False,
                    "llm_provider": "local_llm",
                },
            )
            self.assertEqual(r_strict.status_code, 200, r_strict.text)
            self.assertEqual(r_strict.json().get("language"), "zh")

        captured = {}

        def fake_llm(user_prompt, sys_prompt, llm_config=None, json_schema=None):
            captured["user_prompt"] = user_prompt
            captured["sys_prompt"] = sys_prompt
            return {
                "title": "霓虹旧梦",
                "style_prompt": "90s Hong Kong ballad",
                "lyrics": "[verse]\n夜雨落喺街灯下",
                "bpm": 82,
                "keyscale": "A minor",
                "timesignature": "4",
                "duration_sec": 195,
            }

        with patch.object(server, "call_llm_json", side_effect=fake_llm):
            res = client.post(
                "/api/music/song/ai-compose",
                json={
                    "idea": "90年代港风深情粤语歌",
                    "language": "zh",
                    "model_id": "ace_music",
                    "llm_provider": "openai_compat",
                    "llm_base_url": "https://api.deepseek.com/v1",
                    "llm_model": "deepseek-chat",
                    "llm_api_key": "sk-test",
                },
            )
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(res.json()["language"], "yue")
        self.assertTrue(res.json()["style_prompt"].startswith("Cantopop, "))
        self.assertIn("粤语", captured["user_prompt"])
        self.assertIn("5-12 concise", captured["sys_prompt"])
        self.assertIn("NEVER put stage", captured["sys_prompt"])

        # Instrumental mode deterministically guarantees instrumental tag
        with patch.object(
            server,
            "call_llm_json",
            return_value={
                "title": "雨夜钢琴",
                "style_prompt": "solo upright piano, warm lo-fi reverb",
                "lyrics": "[Instrumental]",
                "bpm": 76,
                "keyscale": "C major",
                "timesignature": "4",
                "duration_sec": 120,
            },
        ):
            res_inst = client.post(
                "/api/music/song/ai-compose",
                json={
                    "idea": "安静雨夜钢琴纯音乐",
                    "instrumental": True,
                    "model_id": "ace_step_xl_sft_q8dit",
                    "llm_provider": "openai_compat",
                    "llm_base_url": "https://api.deepseek.com/v1",
                    "llm_model": "deepseek-chat",
                    "llm_api_key": "sk-test",
                },
            )
        self.assertEqual(res_inst.status_code, 200, res_inst.text)
        self.assertIn("instrumental", res_inst.json()["style_prompt"].lower())








class BackendIdentityAndLlmHostTests(unittest.TestCase):
    """Contract used by desktop shells to reject stale orphan backends and by the UI to warn on unbound keys."""

    def test_health_exposes_pid_launcher_hosts_without_leaking_key(self):
        client = TestClient(server.app)
        secret = "sk-identity-leak-check-9876"
        with patch.dict(
            os.environ,
            {
                "SONORA_LAUNCHER_PID": "424242",
                "OPENAI_COMPAT_API_KEY": secret,
                "OPENAI_COMPAT_API_HOSTS": "accgate.ddnsto.com,llm.corp.example",
            },
        ):
            r = client.get("/api/health")
            self.assertEqual(r.status_code, 200)
            raw = r.text
            h = r.json()
            self.assertEqual(h["pid"], os.getpid())
            self.assertEqual(h["launcher_pid"], 424242)
            self.assertTrue(str(h.get("instance_id") or ""))
            hosts = h["llm_key_hosts"]
            self.assertIn("accgate.ddnsto.com", hosts)
            self.assertIn("llm.corp.example", hosts)
            self.assertIn("api.deepseek.com", hosts)
            self.assertNotIn(secret, raw)
            for host in hosts:
                self.assertIsInstance(host, str)
                self.assertNotIn("sk-", host)
            self.assertEqual(h["llm_api_key_masked"], "••••••••9876")
        with patch.dict(os.environ, {"SONORA_LAUNCHER_PID": ""}):
            self.assertEqual(client.get("/api/health").json()["launcher_pid"], 0)

    def test_addons_task_status_contract_for_shell_probe(self):
        client = TestClient(server.app)
        r = client.get("/api/local/addons/task-status")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertTrue(body.get("ok"))
        self.assertIn("active", body)
        self.assertIsInstance(body["active"], bool)


class BatchTwoHardeningTests(unittest.TestCase):
    """Regression coverage for Batch 2 blind-review security, concurrency, and correctness fixes."""

    def test_github_origin_validation_is_strictly_anchored(self):
        self.assertTrue(server._is_trusted_github_origin_url("https://github.com/muee91/sonora.git", "muee91/sonora"))
        self.assertTrue(server._is_trusted_github_origin_url("https://github.com/muee91/sonora", "muee91/sonora"))
        self.assertTrue(server._is_trusted_github_origin_url("git@github.com:muee91/sonora.git", "muee91/sonora"))
        self.assertTrue(server._is_trusted_github_origin_url("ssh://git@github.com/muee91/sonora.git", "muee91/sonora"))
        self.assertFalse(server._is_trusted_github_origin_url("https://evil.com/muee91/sonora.git", "muee91/sonora"))
        self.assertFalse(server._is_trusted_github_origin_url("https://github.com.evil.com/muee91/sonora.git", "muee91/sonora"))
        self.assertFalse(server._is_trusted_github_origin_url("https://github.com/evil/muee91/sonora.git", "muee91/sonora"))

    def test_denoise_filter_strong_uses_dual_stage_without_rnnoise(self):
        af, label = server.build_denoise_filter("strong")
        self.assertIn("anlmdn=", af)
        self.assertIn("afftdn=", af)
        self.assertIn("loudnorm=I=-14.0", af)
        self.assertNotIn("arnndn", af)
        self.assertNotIn("rnnoise", af)
        self.assertEqual(label, "强力双阶降噪")

    def test_openai_compat_url_dns_failure_fails_closed(self):
        from fastapi import HTTPException
        with patch.object(server.socket, "getaddrinfo", side_effect=OSError("DNS down")):
            with self.assertRaises(HTTPException) as ctx:
                server._validate_openai_compat_url("https://unresolvable.example.com/v1")
            self.assertEqual(ctx.exception.status_code, 400)

    def test_adr_export_subtitles_ass_rejects_nan_and_non_numeric(self):
        client = TestClient(server.app)
        for bad_val in ("abc", float("nan"), float("inf")):
            if isinstance(bad_val, float):
                continue  # JSON cannot encode literal NaN/Inf via TestClient
            r = client.post(
                "/api/adr/export-subtitles",
                json={"format": "ass", "segments": [{"start": bad_val, "end": 2.0, "text": "hi"}]},
            )
            self.assertEqual(r.status_code, 400)
        from fastapi import HTTPException
        with self.assertRaises(HTTPException) as ctx:
            server._parse_finite_nonneg_float(float("nan"), 0.0, "start")
        self.assertEqual(ctx.exception.status_code, 400)
        with self.assertRaises(HTTPException) as ctx2:
            server._parse_finite_nonneg_float(float("inf"), 0.0, "end")
        self.assertEqual(ctx2.exception.status_code, 400)

    def test_storage_scan_handles_exports_and_skips_stem_cache(self):
        old_ts = time.time() - 3600
        exp_file = server.EXPORTS_DIR / "stale_export_test.wav"
        exp_file.parent.mkdir(parents=True, exist_ok=True)
        exp_file.write_bytes(b"RIFF" + b"\x00" * 64)
        os.utime(exp_file, (old_ts, old_ts))

        stem_cache_dir = server.SONGS_DIR / ".stem_cache" / "abc123"
        stem_cache_dir.mkdir(parents=True, exist_ok=True)
        cache_file = stem_cache_dir / "vocals.wav"
        cache_file.write_bytes(b"RIFF" + b"\x00" * 64)
        os.utime(cache_file, (old_ts, old_ts))
        try:
            res = server._scan_workspace_storage(min_age_sec=600, referenced=set())
            orphans = set(res["_orphan_paths"])
            self.assertIn(exp_file.resolve(), orphans)
            self.assertNotIn(cache_file.resolve(), orphans)
        finally:
            exp_file.unlink(missing_ok=True)
            cache_file.unlink(missing_ok=True)

    def test_addon_unload_skips_when_busy_and_not_forced(self):
        with tempfile.TemporaryDirectory() as td:
            mgr = server.AudioCppAddonManager(pathlib.Path(td), pathlib.Path(td) / "rt")
            mgr._infer_lock.acquire()
            try:
                with patch.object(mgr, "shutdown") as mock_shut:
                    res = mgr.unload(fast=True, force=False)
                    self.assertTrue(res.get("skipped_busy"))
                    mock_shut.assert_not_called()
            finally:
                mgr._infer_lock.release()

    def test_llm_key_replaces_previous_custom_host(self):
        client = TestClient(server.app)
        written: dict[str, str] = {}
        with patch.object(server, "_write_dotenv_key", side_effect=lambda k, v: written.__setitem__(k, v)):
            with patch.object(server, "_validate_openai_compat_url", return_value="https://new-host.example/v1"):
                with patch.dict(os.environ, {"OPENAI_COMPAT_API_HOSTS": "old-host.example"}, clear=False):
                    r = client.post(
                        "/api/settings/llm-key",
                        json={"api_key": "sk-new-key-1234", "base_url": "https://new-host.example/v1"},
                    )
                    self.assertEqual(r.status_code, 200, r.text)
                    self.assertEqual(written.get("OPENAI_COMPAT_API_HOSTS"), "new-host.example")
                    self.assertEqual(os.environ.get("OPENAI_COMPAT_API_HOSTS"), "new-host.example")


class BatchFourHardeningTests(unittest.TestCase):
    """Regression coverage for Batch 4 trimmed tail export & focused security hardening."""

    def test_write_dotenv_key_blocks_injection_and_roundtrips_escapes(self):
        with tempfile.TemporaryDirectory() as td:
            env_file = pathlib.Path(td) / ".env"
            with self.assertRaises(ValueError):
                server._write_dotenv_key("GOOD_KEY", "abc\nINJECTED=1", env_path=env_file)
            with self.assertRaises(ValueError):
                server._write_dotenv_key("BAD KEY", "value", env_path=env_file)
            server._write_dotenv_key("ESCAPED_KEY", 'a"b\\c', env_path=env_file)
            raw_line = env_file.read_text(encoding="utf-8").strip()
            self.assertEqual(raw_line, 'ESCAPED_KEY="a\\"b\\\\c"')
            val = raw_line.split("=", 1)[1]
            self.assertEqual(server._unescape_dotenv_value(val), 'a"b\\c')

    def test_voice_import_pack_requires_sha256(self):
        import io
        import zipfile

        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("manifest.json", json.dumps({"format": "sonora-voice", "version": 1, "audio_file": "ref.wav"}))
            zf.writestr("ref.wav", b"RIFF" + b"\x00" * 64)
        client = TestClient(server.app)
        r = client.post(
            "/api/voices/import-pack",
            files={"file": ("no_sha.sonora-voice", buf.getvalue(), "application/octet-stream")},
        )
        self.assertEqual(r.status_code, 400)
        self.assertIn("audio_sha256", r.json()["detail"])

    def test_static_audio_blocks_dotfiles_and_sets_nosniff(self):
        client = TestClient(server.app)
        # The StaticFiles mount is bound at import time; fresh CI runners lack that directory.
        mount = next(r for r in server.app.routes if getattr(r, "name", None) == "workspace_songs")
        mount_dir = pathlib.Path(str(mount.app.directory))
        created_mount_dir = not mount_dir.exists()
        mount_dir.mkdir(parents=True, exist_ok=True)
        try:
            r_dot = client.get("/workspace_audio/songs/.stem_cache/abc/vocals.wav")
            self.assertEqual(r_dot.status_code, 403)
            r_missing = client.get("/workspace_audio/songs/does_not_exist.wav")
            self.assertEqual(r_missing.headers.get("x-content-type-options"), "nosniff")
        finally:
            if created_mount_dir:
                shutil.rmtree(mount_dir, ignore_errors=True)

    def test_song_export_trim_and_fade_builds_ffmpeg_args(self):
        src = server.SONGS_DIR / "trim_fade_src.wav"
        src.parent.mkdir(parents=True, exist_ok=True)
        src.write_bytes(b"RIFF" + b"\x00" * 64)
        captured: list[list[str]] = []

        def fake_ff(cmd, err_prefix="", **kw):
            captured.append(list(cmd))
            pathlib.Path(cmd[-1]).write_bytes(b"RIFF" + b"\x00" * 64)

        try:
            with (
                patch.object(server, "probe_duration", return_value=120.0),
                patch.object(server, "run_ffmpeg", side_effect=fake_ff),
            ):
                client = TestClient(server.app)
                r = client.post(
                    "/api/music/song/export",
                    json={
                        "audio_url": "/workspace_audio/songs/trim_fade_src.wav",
                        "format": "wav",
                        "title": "Trimmed",
                        "trim_end_sec": 95.0,
                        "fade_out_sec": 2.5,
                        "save_to_export_dir": False,
                    },
                )
            self.assertEqual(r.status_code, 200, r.text)
            cmd = captured[0]
            self.assertIn("-t", cmd)
            self.assertEqual(cmd[cmd.index("-t") + 1], "95.000")
            self.assertIn("-af", cmd)
            self.assertIn("afade=t=out:st=92.500:d=2.500", cmd[cmd.index("-af") + 1])
            # Must re-encode to pcm_s16le when trimming/fading WAV (never -c:a copy)
            self.assertEqual(cmd[cmd.index("-c:a") + 1], "pcm_s16le")
        finally:
            src.unlink(missing_ok=True)

    def test_audiocpp_v030_probe_and_natural_duration(self):
        import audiocpp_addons
        import breeze_engine
        import tempfile
        from pathlib import Path
        from unittest.mock import MagicMock

        with tempfile.TemporaryDirectory() as td:
            fake_bin = Path(td) / "audiocpp_server"
            fake_bin.write_bytes(b"#!/bin/sh\necho ok\n")
            fake_bin.chmod(0o755)
            fake_proc = MagicMock(
                stdout="audio.cpp dev\ngit: 97ec890 2026-12-15\nbuild: Release, Darwin arm64\n",
                stderr="",
            )
            with patch.object(breeze_engine.subprocess, "run", return_value=fake_proc):
                self.assertEqual(
                    breeze_engine.probe_binary_version(fake_bin),
                    "v0.9.9-97ec890",
                )
            breeze_engine._BINARY_VERSION_CACHE.clear()
            fake_preview = MagicMock(
                stdout="audio.cpp 0.9.10-preview\ngit: 0e4a6bb 2026-12-28\nbuild: Release, Darwin arm64\n",
                stderr="",
            )
            with patch.object(breeze_engine.subprocess, "run", return_value=fake_preview):
                self.assertEqual(
                    breeze_engine.probe_binary_version(fake_bin),
                    "v0.9.10-preview",
                )
            breeze_engine._BINARY_VERSION_CACHE.clear()
            fake_self_built = MagicMock(
                stdout="audio.cpp dev\ngit: f259fede 2026-12-17\nbuild: Release, Darwin arm64\n",
                stderr="",
            )
            with patch.object(breeze_engine.subprocess, "run", return_value=fake_self_built):
                self.assertEqual(
                    breeze_engine.probe_binary_version(fake_bin),
                    "v0.9.9-sonora-f259fede",
                )
                self.assertTrue(
                    breeze_engine.is_binary_at_least("v0.9.9-sonora-f259fede", "v0.9.9-97ec890")
                )
                self.assertFalse(
                    breeze_engine.is_binary_at_least("v0.9.9-sonora-f259fede", breeze_engine.AUDIOCPP_MAC_VERSION)
                )

            mgr = audiocpp_addons.AudioCppAddonManager(Path(td), Path(td) / "work", models_dir=Path(td) / "models")
            captured = []

            def fake_req(path, payload=None, method="POST", timeout=30):
                captured.append((path, payload))
                return 200, {"audio": "UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAAA", "sample_rate": 48000}

            # Case 1: natural_duration supported + duration_sec <= 0 -> sends natural_duration=True and omits duration_sec
            with (
                patch.object(mgr, "_ensure_addon_loaded", return_value="addon-ace-music"),
                patch.object(mgr, "supports_ace_music_natural_duration", return_value=True),
                patch.object(mgr, "_loopback_request", side_effect=fake_req),
            ):
                mgr.generate_song_ace_music(
                    lyrics="[verse]\nHello world\n[outro]\nGoodbye",
                    style_prompt="warm acoustic ballad",
                    duration_sec=-1.0,
                )
            opts_nat = captured[-1][1]["request"]["options"]
            self.assertTrue(opts_nat.get("natural_duration"))
            self.assertNotIn("duration_sec", opts_nat)

            # Case 2: legacy binary fallback -> omits natural_duration and supplies bounded duration_sec
            with (
                patch.object(mgr, "_ensure_addon_loaded", return_value="addon-ace-music"),
                patch.object(mgr, "supports_ace_music_natural_duration", return_value=False),
                patch.object(mgr, "_loopback_request", side_effect=fake_req),
            ):
                mgr.generate_song_ace_music(
                    lyrics="[verse]\nHello world",
                    style_prompt="warm acoustic ballad",
                    duration_sec=-1.0,
                )
            opts_leg = captured[-1][1]["request"]["options"]
            self.assertNotIn("natural_duration", opts_leg)
            self.assertEqual(opts_leg.get("duration_sec"), 90.0)

            # Case 3: spec override adds natural_duration + decoder_implicit_gemm without duplicating
            base_spec = {
                "options": {
                    "request": [{"name": "lyrics", "type": "string"}],
                    "session": [{"name": "mem_saver", "type": "bool"}],
                }
            }
            ov = mgr._build_ace_music_spec_override(base_spec, "v0.9.9-97ec890")
            self.assertIsNotNone(ov)
            ov_data = json.loads(ov.read_text(encoding="utf-8"))
            req_names = [x["name"] for x in ov_data["options"]["request"]]
            sess_names = [x["name"] for x in ov_data["options"]["session"]]
            self.assertIn("natural_duration", req_names)
            self.assertIn("decoder_implicit_gemm", sess_names)
            self.assertIsNone(mgr._build_ace_music_spec_override(ov_data, "v0.9.9-97ec890"))

    def test_audio_mastering_tail_guard_and_sanitization(self):
        import math
        import tempfile
        import wave
        from pathlib import Path
        import numpy as np
        import audio_mastering

        # 1. Bidi/control char stripping & model marker guard
        self.assertEqual(
            audio_mastering.sanitize_song_text_input("C\u202e major\u200b", field_label="调性", reject_markers=True, single_line=True),
            "C major",
        )
        with self.assertRaises(ValueError):
            audio_mastering.sanitize_song_text_input("pop </think> hack", field_label="曲风描述", reject_markers=True, single_line=True)
        with self.assertRaises(ValueError):
            audio_mastering.sanitize_song_text_input("C major\nEVIL", field_label="调性", reject_markers=True, single_line=True)
        self.assertEqual(
            audio_mastering.sanitize_song_text_input("[verse]\nhello <|endoftext|> world", reject_markers=False),
            "[verse]\nhello  world",
        )

        # 2. 4x oversampled exponential-knee soft-clip bounds peaks smoothly without hard flat-tops
        t = np.linspace(0, 0.1, 4800, dtype=np.float32)
        hot = np.stack([np.sin(2 * math.pi * 440 * t) * 2.0, np.sin(2 * math.pi * 880 * t) * 1.5], axis=1)
        clipped = audio_mastering.oversampled_soft_clip(hot)
        self.assertEqual(clipped.shape, hot.shape)
        self.assertLessEqual(float(np.max(np.abs(clipped))), 1.0)
        self.assertGreater(float(np.max(np.abs(clipped))), 0.85)
        # Below-knee signal passes through with ~unit gain
        mid = np.stack([np.sin(2 * math.pi * 440 * t) * 0.4, np.sin(2 * math.pi * 440 * t) * 0.4], axis=1)
        mid_out = audio_mastering.oversampled_soft_clip(mid)
        self.assertAlmostEqual(float(np.max(np.abs(mid_out[200:-200]))), 0.4, delta=0.02)

        # 3. Tail hard-cut detection applies smooth 0.8s half-cosine fade-out
        with tempfile.TemporaryDirectory() as td:
            wav_p = Path(td) / "loud_end.wav"
            sr = 48000
            n = sr * 4
            sig = (np.sin(2 * math.pi * 220 * np.arange(n) / sr) * 0.5).astype(np.float32)
            pcm = np.rint(np.stack([sig, sig], axis=1) * 32767.0).astype("<i2")
            with wave.open(str(wav_p), "wb") as wf:
                wf.setparams((2, 2, sr, 0, "NONE", "not compressed"))
                wf.writeframes(pcm.tobytes())

            truncated, rms_db = audio_mastering.detect_and_guard_song_tail(wav_p)
            self.assertTrue(truncated)
            self.assertIsNotNone(rms_db)
            self.assertGreater(rms_db, -26.0)

            # Re-checking after fade-out should show the very end attenuated cleanly
            with wave.open(str(wav_p), "rb") as wf:
                faded = np.frombuffer(wf.readframes(wf.getnframes()), dtype="<i2").reshape(-1, 2)
            self.assertLess(int(np.max(np.abs(faded[-200:]))), 200)

            # Quiet ending should NOT trigger tail_truncated
            wav_quiet = Path(td) / "quiet_end.wav"
            qsig = sig.copy()
            qsig[-sr:] = 0.0
            qpcm = np.rint(np.stack([qsig, qsig], axis=1) * 32767.0).astype("<i2")
            with wave.open(str(wav_quiet), "wb") as wf:
                wf.setparams((2, 2, sr, 0, "NONE", "not compressed"))
                wf.writeframes(qpcm.tobytes())
            tr2, _ = audio_mastering.detect_and_guard_song_tail(wav_quiet)
            self.assertFalse(tr2)

    def test_xl_turbo_registration_and_lora_validation(self):
        import struct
        import tempfile
        from pathlib import Path
        import audiocpp_addons
        import lora_utils

        # 1. XL Turbo registered cleanly as turbo ACE-Step variant
        self.assertIn("ace_step_xl_turbo_q8dit", audiocpp_addons.ADDON_MAP)
        self.assertIn("ace_step_xl_turbo_q8dit", audiocpp_addons.ACE_STEP_TURBO_IDS)
        self.assertEqual(
            audiocpp_addons.ACE_STEP_DIT_MODEL_PATHS["ace_step_xl_turbo_q8dit"],
            "acestep-v15-xl-turbo",
        )
        spec = audiocpp_addons.ADDON_MAP["ace_step_xl_turbo_q8dit"]
        self.assertEqual(spec["files"][0]["size_bytes"], 10710565056)
        self.assertEqual(
            spec["files"][0]["sha256"],
            "60ddf6d4ebec685c89fb451af8a7983aca65c58baa6aa6e5e25d168b4b7613f8",
        )

        # 2. LoRA validation (pure stdlib safetensors header parser)
        def write_fake_st(path: Path, header_obj: dict):
            raw = json.dumps(header_obj).encode("utf-8")
            path.write_bytes(struct.pack("<Q", len(raw)) + raw + b"\x00" * 16)

        with tempfile.TemporaryDirectory() as td:
            d = Path(td) / "my_lora"
            d.mkdir()
            st = d / "adapter_model.safetensors"
            write_fake_st(
                st,
                {
                    "__metadata__": {"base_model": "acestep-v15-xl-turbo"},
                    "layers.0.lora_A.weight": {"dtype": "BF16", "shape": [8, 64], "data_offsets": [0, 8]},
                    "layers.0.lora_B.weight": {"dtype": "BF16", "shape": [64, 8], "data_offsets": [8, 16]},
                },
            )
            (d / "adapter_config.json").write_text(
                json.dumps({"peft_type": "LORA", "base_model_name_or_path": "acestep-v15-xl-turbo"}),
                encoding="utf-8",
            )
            info = lora_utils.validate_ace_step_lora(str(d), scale=0.8, target_dit="acestep-v15-xl-turbo")
            self.assertEqual(info["name"], "my_lora")
            self.assertEqual(info["tensor_count"], 2)
            self.assertEqual(info["scale"], 0.8)

            # Reject mismatched DiT variant
            with self.assertRaises(ValueError):
                lora_utils.validate_ace_step_lora(str(d), scale=1.0, target_dit="acestep-v15-xl-sft")

            # Reject invalid scale
            with self.assertRaises(ValueError):
                lora_utils.validate_ace_step_lora(str(d), scale=2.5, target_dit="acestep-v15-xl-turbo")

            # Reject DoRA adapter
            (d / "adapter_config.json").write_text(
                json.dumps({"peft_type": "LORA", "use_dora": True}),
                encoding="utf-8",
            )
            with self.assertRaises(ValueError):
                lora_utils.validate_ace_step_lora(str(d), scale=1.0)

    def test_abc_transpose_and_endpoint(self):
        import abc_transpose
        from fastapi.testclient import TestClient

        sample = (
            "X:1\nT:Test\nM:4/4\nL:1/8\nK:C\n"
            "V:vocal name=\"Vocal\"\n"
            "\"C\"C2 E2 G2 c2 | \"Am\"A2 G2 E4 |\n"
            "V:chords\n"
            "C4 G4 | A4 E4 |\n"
        )
        # Vocal octave shift keeps key, chords and second voice untouched
        up_oct = abc_transpose.shift_vocal(sample, 1)
        self.assertIn("K:C\n", up_oct)
        self.assertIn('"C"c2 e2 g2 c\'2', up_oct)
        self.assertIn("C4 G4 | A4 E4 |", up_oct)

        # Semitone transposition moves key, notes, and chord symbols
        up_five = abc_transpose.transpose_abc(sample, 5)
        self.assertIn("K:F\n", up_five)
        self.assertIn('"F"F2 A2 c2 f2', up_five)
        self.assertIn('"Dm"d2 c2 A4', up_five)

        # Round-trip down 5 restores key C
        back = abc_transpose.transpose_abc(up_five, -5)
        self.assertIn("K:C\n", back)
        self.assertIn('"C"C2 E2 G2 c2', back)

        # Slash chord handling
        slash = "X:1\nM:4/4\nK:C\n\"C/E\"C2 G2 |\n"
        slash_up = abc_transpose.transpose_abc(slash, 2)
        self.assertIn('"D/F#"', slash_up)

        # Endpoint preset check
        client = TestClient(server.app)
        r = client.post("/api/music/score/transpose", json={"abc": sample, "preset": "s5"})
        self.assertEqual(r.status_code, 200, r.text)
        data = r.json()
        self.assertTrue(data["ok"])
        self.assertEqual(data["semitones"], 5)
        self.assertEqual(data["octaves"], 0)
        self.assertIn("K:F\n", data["abc"])

        r2 = client.post("/api/music/score/transpose", json={"abc": sample, "preset": "o-1"})
        self.assertEqual(r2.status_code, 200, r2.text)
        self.assertEqual(r2.json()["octaves"], -1)
        self.assertIn('"C"C,2 E,2 G,2 C2', r2.json()["abc"])

    def test_direct_script_main_boot_loads_all_modular_routes(self):
        import socket
        import subprocess
        import sys
        import time
        import urllib.request

        server_py = server.Path(__file__).resolve().parent.parent / "server.py"
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]

        with tempfile.TemporaryDirectory() as td:
            env = {
                **os.environ,
                "HOST": "127.0.0.1",
                "PORT": str(port),
                "SONORA_DATA_DIR": td,
            }
            proc = subprocess.Popen(
                [sys.executable, str(server_py)],
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            )
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            base = f"http://127.0.0.1:{port}"
            try:
                ready = False
                deadline = time.monotonic() + 15.0
                while time.monotonic() < deadline:
                    if proc.poll() is not None:
                        out, err = proc.communicate(timeout=2)
                        self.fail(f"server.py exited early ({proc.returncode}):\nSTDOUT:\n{out}\nSTDERR:\n{err}")
                    try:
                        with opener.open(f"{base}/api/health", timeout=1.0) as resp:
                            if resp.status == 200:
                                ready = True
                                break
                    except Exception:
                        time.sleep(0.15)
                self.assertTrue(ready, "server.py did not become ready within 15s")
                for path in (
                    "/api/health",
                    "/api/local/sfx/status",
                    "/api/voices/library",
                    "/api/storage/paths",
                    "/api/system/profile",
                ):
                    with opener.open(f"{base}{path}", timeout=3.0) as resp:
                        self.assertEqual(resp.status, 200, f"GET {path} returned {resp.status}")
            finally:
                if proc.poll() is None:
                    proc.terminate()
                    try:
                        proc.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        proc.kill()
                        proc.wait(timeout=5)


