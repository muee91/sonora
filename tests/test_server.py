import base64
import io
import os
import re
import shutil
import subprocess
import tempfile
import unittest
import zipfile
from unittest.mock import patch

from fastapi import HTTPException, UploadFile
from fastapi.testclient import TestClient
from pydantic import ValidationError

import breeze_engine
import server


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
        )
        server.WORK_DIR = root
        server.TAKES_DIR = root / "takes"
        server.VOICES_DIR = root / "voices"
        server.EXPORTS_DIR = root / "exports"
        server.ADR_DIR = root / "adr"
        server.SFX_DIR = root / "sfx"
        for d in (server.TAKES_DIR, server.VOICES_DIR, server.EXPORTS_DIR, server.ADR_DIR, server.SFX_DIR):
            d.mkdir(parents=True, exist_ok=True)

    @classmethod
    def tearDownClass(cls):
        (
            server.WORK_DIR,
            server.TAKES_DIR,
            server.VOICES_DIR,
            server.EXPORTS_DIR,
            server.ADR_DIR,
            server.SFX_DIR,
        ) = cls._orig_dirs
        cls._tmp_work.cleanup()
    def test_health_fields(self):
        res = server.api_health()
        self.assertTrue(res["ok"])
        self.assertIn("has_gemini_key", res)
        self.assertIn("ffmpeg_ready", res)
        self.assertIn("whisper_ready", res)
        self.assertIn("gemini_transcribe_ready", res)
        self.assertIn("asr_default", res)
        self.assertEqual(res["tts_models"], ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts", "breeze-tts-2"])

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
            self.assertEqual(mock_syn.call_args.kwargs["guidance_scale"], 4.0)

        with patch.object(server, "prepare_breeze_ref", return_value=(server.Path("/tmp/r.wav"), "参考")):
            with patch.object(server.breeze_manager, "synthesize", return_value=b"RIFF0000") as mock_syn2:
                server.breeze_tts_call("你好世界", style="", ref_audio_url="/demo_audio/casting/v06.wav", ref_text="参考", guidance_scale=None)
                self.assertEqual(mock_syn2.call_args.kwargs["guidance_scale"], 1.0)
            with patch.object(server.breeze_manager, "synthesize", return_value=b"RIFF0000") as mock_syn3:
                server.breeze_tts_call("你好世界", style="语速稍缓", ref_audio_url="/demo_audio/casting/v06.wav", ref_text="参考", guidance_scale=None)
                self.assertEqual(mock_syn3.call_args.kwargs["guidance_scale"], 2.0)

    def test_denoise_filter_and_endpoint(self):
        af_std, lbl_std = server.build_denoise_filter("standard")
        self.assertIn("afftdn=", af_std)
        self.assertEqual(lbl_std, "FFT 棚录降噪")

        af_rnn, lbl_rnn = server.build_denoise_filter("strong", use_rnnoise=True)
        self.assertIn("arnndn=", af_rnn)
        self.assertEqual(lbl_rnn, "RNNoise 神经降噪")

        af_fb, lbl_fb = server.build_denoise_filter("strong", use_rnnoise=False)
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
        with patch.object(server, "transcribe_audio", return_value=(fake_segs, "local_whisper")) as mock_asr:
            res = server.api_audio_transcribe(
                server.TranscribeAudioReq(
                    audio_url="/demo_audio/casting/v06.wav",
                    language_code="zh-CN",
                    asr_engine="auto",
                )
            )
        self.assertTrue(res["ok"])
        self.assertEqual(res["asr_engine"], "local_whisper")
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
            server.SfxGenerateReq(prompt="rain", duration=121.0)
        req_120 = server.SfxGenerateReq(prompt="cinematic ambient pad", duration=120.0, track_type="music")
        self.assertEqual(req_120.duration, 120.0)
        self.assertEqual(req_120.track_type, "music")
        self.assertFalse(req_120.auto_translate)
        self.assertTrue(req_120.normalize)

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
            # Populate a valid small-sfx snapshot in fake HF cache
            sfx_snap = fake_hf / "hub" / "models--mlx-community--stable-audio-3-small-sfx" / "snapshots" / "rev1"
            (sfx_snap / "t5gemma-b-b-ul2").mkdir(parents=True, exist_ok=True)
            (sfx_snap / "model.safetensors").write_bytes(b"0" * 1024)
            (sfx_snap / "t5gemma-b-b-ul2" / "model.safetensors").write_bytes(b"0" * 1024)

            mgr = sfx_engine.SfxEngineManager(td_path, td_path / "work")
            with (
                patch.dict(os.environ, {"HF_HOME": str(fake_hf)}),
                patch.object(sfx_engine, "is_apple_silicon", return_value=True),
                patch.object(sfx_engine, "check_sfx_env_ready", return_value=True),
                patch.object(mgr, "_probe_worker_health", return_value=None),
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
                self.assertEqual(res_set["masked_gemini_key"], "AIza••••9876")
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

    def test_breeze_30s_ref_and_whisper_model_manager(self):
        # 1. Verify Whisper model manager status, recommendation, select, and no silent auto-download
        st = server.api_whisper_status()
        self.assertTrue(st["ok"])
        self.assertIn(st["recommended_model"], server.WHISPER_MODEL_MAP)
        self.assertEqual(len(st["models"]), 3)
        self.assertIn("ram_gb", st["hardware"])

        with self.assertRaises(HTTPException) as bad_ctx:
            server.api_whisper_select(server.WhisperModelReq(model_id="nonexistent"))
        self.assertEqual(bad_ctx.exception.status_code, 400)

        # Selecting an uncached model must fail loudly in get_whisper_model (no silent download)
        prev_active = server._WHISPER_ACTIVE_ID
        try:
            with patch.object(server, "_find_whisper_model_cache", return_value=(None, 0.0)):
                server.api_whisper_select(server.WhisperModelReq(model_id="large-v3"))
                with self.assertRaises(HTTPException) as dl_ctx:
                    server.get_whisper_model("large-v3")
                self.assertEqual(dl_ctx.exception.status_code, 400)
                self.assertIn("尚未下载", str(dl_ctx.exception.detail))
        finally:
            server._WHISPER_ACTIVE_ID = prev_active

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

    def test_whisper_download_conflict_409(self):
        prev_state = dict(server._WHISPER_DL_STATE)
        try:
            with server._WHISPER_DL_LOCK:
                server._WHISPER_DL_STATE.update({"state": "running", "model_id": "small"})
            with patch.object(server, "_find_whisper_model_cache", return_value=(None, 0.0)):
                with self.assertRaises(HTTPException) as ctx:
                    server.api_whisper_download(server.WhisperModelReq(model_id="large-v3"))
                self.assertEqual(ctx.exception.status_code, 409)
        finally:
            with server._WHISPER_DL_LOCK:
                server._WHISPER_DL_STATE.clear()
                server._WHISPER_DL_STATE.update(prev_state)

    def test_run_local_whisper_no_reentrant_lock_deadlock(self):
        import threading

        class FakeSeg:
            start = 0.0
            end = 1.2
            text = "你好测试"

        class FakeWhisperModel:
            def transcribe(self, arr, **kwargs):
                return ([FakeSeg()], None)

        prev_model = server._WHISPER_MODEL
        prev_loaded = server._WHISPER_LOADED_ID
        prev_active = server._WHISPER_ACTIVE_ID
        result_box = {}
        try:
            server._WHISPER_MODEL = None
            server._WHISPER_LOADED_ID = None
            server._WHISPER_ACTIVE_ID = "small"
            with (
                patch.object(server, "decode_audio_16k_float32", return_value=[]),
                patch.object(server, "_find_whisper_model_cache", return_value=(server.Path("/tmp/snap"), 0.5)),
                patch("faster_whisper.WhisperModel", return_value=FakeWhisperModel()),
            ):
                def _worker():
                    result_box["segs"] = server._run_local_whisper(server.Path("/tmp/fake.wav"), "zh-CN")

                t = threading.Thread(target=_worker, daemon=True)
                t.start()
                t.join(timeout=3.0)
                self.assertFalse(t.is_alive(), "_run_local_whisper deadlocked on _WHISPER_LOCK")
                self.assertEqual(result_box.get("segs"), [{"start": 0.0, "end": 1.2, "text": "你好测试"}])
        finally:
            server._WHISPER_MODEL = prev_model
            server._WHISPER_LOADED_ID = prev_loaded
            server._WHISPER_ACTIVE_ID = prev_active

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
        with patch.object(server.urllib.request, "urlopen", return_value=FakeResp(rel_json)) as mock_open:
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
                patch.object(server, "_run_update_cmd", return_value=" M server.py"),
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
                if cmd[:2] == ["git", "status"]:
                    return ""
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
            self.assertFalse(res["app_rebuilt"])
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

        # 4. sfx_engine Windows Scripts/python.exe & Lib/site-packages/diffusers discovery
        with tempfile.TemporaryDirectory() as td:
            root = server.Path(td)
            win_py = root / "models" / "sfx" / ".venv" / "Scripts" / "python.exe"
            win_py.parent.mkdir(parents=True, exist_ok=True)
            win_py.write_text("", encoding="utf-8")
            (root / "models" / "sfx" / ".venv" / "Lib" / "site-packages" / "diffusers").mkdir(parents=True, exist_ok=True)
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

            # Legacy container with real saved voices (UTF-16LE WebKit ItemTable format)
            legacy_db = (
                webkit_root
                / "com.local.gemini-voice-studio"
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
                ("gvs_v3_state", json.dumps(legacy_payload, ensure_ascii=False).encode("utf-16-le")),
            )
            conn.commit()
            conn.close()

            # New empty Sonora container must NOT shadow the legacy container's real voices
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
                self.assertEqual(d1["source"], "wkwebview:com.local.gemini-voice-studio:gvs_v3_state")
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
        self.assertIn("1.42 / 5.83 GB", msg_gb)
        self.assertIn("18.4 MB/s", msg_gb)
        msg_mb = sfx_engine._format_download_message("Whisper Small", 256.0, 492.0, 12.5)
        self.assertIn("256 / 492 MB", msg_mb)
        self.assertIn("12.5 MB/s", msg_mb)

        # 3. Unified progress keys & status cache bypass while running on SFX, Breeze, and Whisper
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

        # Whisper status cache bypass while running
        prev_dl = dict(server._WHISPER_DL_STATE)
        try:
            wst_idle = server.get_whisper_status(force=True)
            self.assertTrue(required_keys.issubset(wst_idle["download"].keys()))
            with server._WHISPER_DL_LOCK:
                server._WHISPER_DL_STATE.update({
                    "state": "running",
                    "model_id": "small",
                    "percent": 52,
                    "downloaded_mb": 250.0,
                    "total_mb": 490.0,
                    "speed_mbps": 14.3,
                    "message": "tick1",
                    "error": "",
                })
            wst_1 = server.get_whisper_status()
            self.assertEqual(wst_1["download"]["percent"], 52)
            self.assertEqual(wst_1["download"]["speed_mbps"], 14.3)
            with server._WHISPER_DL_LOCK:
                server._WHISPER_DL_STATE.update({"percent": 68, "downloaded_mb": 330.0, "speed_mbps": 16.0})
            wst_2 = server.get_whisper_status()
            self.assertEqual(wst_2["download"]["percent"], 68)
            self.assertEqual(wst_2["download"]["downloaded_mb"], 330.0)
        finally:
            with server._WHISPER_DL_LOCK:
                server._WHISPER_DL_STATE.clear()
                server._WHISPER_DL_STATE.update(prev_dl)
            server._invalidate_whisper_status_cache()


if __name__ == "__main__":
    unittest.main()
