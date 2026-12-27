"""Comprehensive unit tests for backend addon capability unlocks (audiocpp_addons & sfx_engine)."""

from __future__ import annotations

import base64
import io
import json
import math
import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

import numpy as np

import audiocpp_addons
import sfx_engine


def _make_wav_bytes(
    *,
    sr: int = 44100,
    channels: int = 1,
    duration_sec: float = 0.25,
    amp: float = 0.25,
    freq: float = 440.0,
) -> bytes:
    n = max(1, int(round(sr * duration_sec)))
    t = np.arange(n, dtype=np.float64) / float(sr)
    sig = amp * np.sin(2.0 * math.pi * freq * t)
    data = np.stack([sig, sig], axis=1) if channels == 2 else sig[:, None]
    pcm = np.clip(np.rint(data * 32767.0), -32768, 32767).astype("<i2")
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setparams((channels, 2, sr, 0, "NONE", "not compressed"))
        wf.writeframes(pcm.tobytes())
    return buf.getvalue()


class TestYingMusicTranscriptAlignment(unittest.TestCase):
    """Feature 1: YingMusic-Singer+ TranscriptAlignment artifact & audio_chunk_duration_sec invariant."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.mgr = audiocpp_addons.AudioCppAddonManager(
            self.root, self.root / "work", models_dir=self.root / "models"
        )
        self.src_wav = self.root / "melody.wav"
        self.ref_wav = self.root / "voice.wav"
        self.wav44_stereo = _make_wav_bytes(sr=44100, channels=2, duration_sec=0.5)
        self.src_wav.write_bytes(self.wav44_stereo)
        self.ref_wav.write_bytes(_make_wav_bytes(sr=24000, channels=1, duration_sec=0.5))
        self.wav_b64 = base64.b64encode(self.wav44_stereo).decode("ascii")

    def _fake_ffmpeg(self, args, err_prefix=""):
        Path(args[-1]).write_bytes(self.wav44_stereo)

    def test_transcript_alignment_artifact_and_chunk_duration_with_segments(self):
        captured = []

        def fake_req(_path, payload=None, **_kw):
            captured.append(payload)
            return 200, {"audio": self.wav_b64, "sample_rate": 44100}

        segments = [
            {"start_sec": 0.5, "end_sec": 2.25, "text": "星河落入眼眸", "line": 0},
            {"start_sec": 2.5, "end_sec": 5.0, "text": "晚风吹过山丘", "line": 1},
        ]
        with (
            patch.object(self.mgr, "_ensure_addon_loaded", return_value="addon-yingmusic-singer"),
            patch.object(self.mgr, "validate_singing_vocals_activity"),
            patch.object(self.mgr, "_loopback_request", side_effect=fake_req),
        ):
            res = self.mgr.run_lyric_cover_yingmusic(
                source_audio_path=self.src_wav,
                target_voice_path=self.ref_wav,
                lyrics="星河落入眼眸\n晚风吹过山丘",
                reference_text="参考演唱文本",
                lyric_segments=segments,
                audio_chunk_duration_sec=12.5,
                preserve_accompaniment=False,
                ffmpeg_fn=self._fake_ffmpeg,
            )

        self.assertTrue(res["vocals_only_bytes"].startswith(b"RIFF"))
        req = captured[0]["request"]
        # Exact C++ app/cli/request.cpp:454 field name is "artifacts" (NOT "input_artifacts")
        self.assertIn("artifacts", req)
        self.assertNotIn("input_artifacts", req)
        self.assertEqual(len(req["artifacts"]), 1)
        art = req["artifacts"][0]
        self.assertEqual(art["id"], "lyrics")
        self.assertEqual(art["kind"], "transcript_alignment")
        decoded = json.loads(base64.b64decode(art["payload"]).decode("utf-8"))
        self.assertEqual(decoded["sample_rate"], 44100)
        self.assertEqual(
            decoded["segments"],
            [
                {"start_sample": 22050, "end_sample": 99225, "line": 0, "text": "星河落入眼眸"},
                {"start_sample": 110250, "end_sample": 220500, "line": 1, "text": "晚风吹过山丘"},
            ],
        )
        # audio_chunk_duration_sec IS allowed when alignment artifact is attached
        self.assertEqual(req["options"]["audio_chunk_duration_sec"], 12.5)

    def test_audio_chunk_duration_strictly_omitted_without_lyric_segments(self):
        captured = []

        def fake_req(_path, payload=None, **_kw):
            captured.append(payload)
            return 200, {"audio": self.wav_b64, "sample_rate": 44100}

        with (
            patch.object(self.mgr, "_ensure_addon_loaded", return_value="addon-yingmusic-singer"),
            patch.object(self.mgr, "validate_singing_vocals_activity"),
            patch.object(self.mgr, "_loopback_request", side_effect=fake_req),
        ):
            self.mgr.singing_lyric_cover_yingmusic(
                source_audio_path=self.src_wav,
                target_voice_path=self.ref_wav,
                lyrics="没有时间戳的歌词",
                reference_text="参考文本",
                lyric_segments=None,
                audio_chunk_duration_sec=15.0,
                preserve_accompaniment=False,
                ffmpeg_fn=self._fake_ffmpeg,
            )

        req = captured[0]["request"]
        self.assertNotIn("artifacts", req)
        # Strict C++ invariant (yingmusic_singer_plus/session.cpp:59): MUST omit audio_chunk_duration_sec!
        self.assertNotIn("audio_chunk_duration_sec", req["options"])

    def test_invalid_lyric_segment_span_fails_loudly(self):
        with self.assertRaises(ValueError):
            self.mgr.run_lyric_cover_yingmusic(
                source_audio_path=self.src_wav,
                target_voice_path=self.ref_wav,
                lyrics="测试",
                reference_text="参考",
                lyric_segments=[{"start_sec": 3.0, "end_sec": 1.0, "text": "倒置时间"}],
                preserve_accompaniment=False,
                ffmpeg_fn=self._fake_ffmpeg,
            )


class TestSeedVcAndVevo2VcAndEditing(unittest.TestCase):
    """Feature 2: SeedVC & Vevo2 task='vc', Vevo2 s2s editing & prosody_ref / style_ref_text."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.mgr = audiocpp_addons.AudioCppAddonManager(
            self.root, self.root / "work", models_dir=self.root / "models"
        )
        self.src_wav = self.root / "source.wav"
        self.tgt_wav = self.root / "target.wav"
        self.prosody_wav = self.root / "prosody.wav"
        self.style_wav = self.root / "style.wav"
        wav_bytes = _make_wav_bytes(sr=24000, channels=1)
        for p in (self.src_wav, self.tgt_wav, self.prosody_wav, self.style_wav):
            p.write_bytes(wav_bytes)
        self.wav_b64 = base64.b64encode(wav_bytes).decode("ascii")

    def test_seed_vc_vc_v2_normal_and_voice_anonymization_without_target_voice(self):
        loads = []
        reqs = []

        def fake_load(aid, **kw):
            loads.append((aid, kw))
            self.mgr._loaded_model_id = audiocpp_addons.ADDON_MAP[aid]["server_model_id"]
            return "addon-seed-vc"

        def fake_req(_path, payload=None, **_kw):
            reqs.append((_path, payload))
            return 200, {"audio": self.wav_b64, "sample_rate": 22050}

        with (
            patch.object(self.mgr, "_ensure_addon_loaded", side_effect=fake_load),
            patch.object(self.mgr, "_loopback_request", side_effect=fake_req),
            patch.object(self.mgr, "is_running", return_value=True),
        ):
            # 1. Standard v2_vc with target_voice
            out1 = self.mgr.run_seed_vc_vc(
                source_audio=self.src_wav,
                target_voice=self.tgt_wav,
                route="v2_vc",
                intelligibility_guidance_scale=0.85,
                similarity_guidance_scale=0.9,
                steps=25,
                seed=77,
            )
            self.assertTrue(out1.startswith(b"RIFF"))
            self.assertEqual(loads[0], ("seed_vc", {"task_override": "vc"}))
            r1 = reqs[-1][1]["request"]
            self.assertEqual(r1["audio"], str(self.src_wav.resolve()))
            self.assertEqual(r1["voice_ref"], str(self.tgt_wav.resolve()))
            self.assertEqual(r1["options"]["route"], "v2_vc")
            self.assertEqual(r1["options"]["voice_anonymization"], False)
            self.assertEqual(r1["options"]["intelligibility_guidance_scale"], 0.85)
            self.assertEqual(r1["options"]["similarity_guidance_scale"], 0.9)
            self.assertEqual(r1["options"]["num_inference_steps"], 25)
            self.assertEqual(r1["options"]["seed"], 77)

            # 2. v2_vc voice_anonymization=True allows target_voice=None
            out2 = self.mgr.run_seed_vc_vc(
                source_audio=self.src_wav,
                target_voice=None,
                route="v2_vc",
                voice_anonymization=True,
                steps=20,
            )
            self.assertTrue(out2.startswith(b"RIFF"))
            r2 = reqs[-1][1]["request"]
            self.assertTrue(r2["options"]["voice_anonymization"])
            # Satisfies C++ require_target_audio while v2_cfm zeroes prompt & style under random_voice=true
            self.assertEqual(r2["voice_ref"], str(self.src_wav.resolve()))

            # 3. Switching to v1_whisper_bigvgan_vc unloads prior route-locked session cleanly
            out3 = self.mgr.run_seed_vc_vc(
                source_audio=self.src_wav,
                target_voice=self.tgt_wav,
                route="v1_whisper_bigvgan_vc",
                inference_guidance_scale=0.65,
                duration_scale=1.1,
                f0_condition=False,
                auto_f0_adjust=True,
                semitone_shift=2,
                steps=30,
            )
            self.assertTrue(out3.startswith(b"RIFF"))
            unload_calls = [p for p, _ in reqs if p == "/v1/models/unload"]
            self.assertEqual(len(unload_calls), 1)
            r3 = reqs[-1][1]["request"]
            self.assertEqual(r3["options"]["route"], "v1_whisper_bigvgan_vc")
            self.assertEqual(r3["options"]["inference_guidance_scale"], 0.65)
            self.assertEqual(r3["options"]["duration_scale"], 1.1)
            self.assertFalse(r3["options"]["f0_condition"])
            self.assertTrue(r3["options"]["auto_f0_adjust"])
            self.assertEqual(r3["options"]["semitone_shift"], 2)

        # Validation failures
        with self.assertRaises(ValueError):
            self.mgr.run_seed_vc_vc(self.src_wav, target_voice=None, route="v2_vc", voice_anonymization=False)
        with self.assertRaises(ValueError):
            self.mgr.run_seed_vc_vc(self.src_wav, target_voice=None, route="v1_xlsr_hift_vc", voice_anonymization=True)
        with self.assertRaises(ValueError):
            self.mgr.run_seed_vc_vc(self.src_wav, target_voice=self.tgt_wav, route="v1_svc")
        with self.assertRaises(ValueError):
            self.mgr.run_seed_vc_vc(self.src_wav, target_voice=self.tgt_wav, duration_scale=0.0)

    def test_vevo2_singing_prosody_ref_and_style_ref_text(self):
        captured = []
        with (
            patch.object(self.mgr, "_ensure_addon_loaded", return_value="addon-vevo2") as m_load,
            patch.object(
                self.mgr,
                "_loopback_request",
                side_effect=lambda _p, payload=None, **_k: (captured.append(payload), (200, {"audio": self.wav_b64}))[1],
            ),
        ):
            # Explicit prosody_ref & style_ref_text
            self.mgr.run_vevo2_singing(
                source_audio_path=self.src_wav,
                target_voice_path=self.tgt_wav,
                route="singing_style_conversion",
                style_ref_path=self.style_wav,
                prosody_ref=self.prosody_wav,
                target_text="风吹麦浪",
                style_ref_text="参考唱词文本",
            )
            r1 = captured[-1]["request"]
            self.assertNotIn("voice_ref", r1)
            self.assertEqual(r1["options"]["prosody_ref"], str(self.prosody_wav.resolve()))
            self.assertEqual(r1["options"]["style_ref_text"], "参考唱词文本")
            self.assertEqual(m_load.call_args.kwargs["task_override"], "svc")

            # humming_to_singing auto-binds prosody_ref=source_audio_path when prosody_ref omitted
            self.mgr.run_vevo2_singing(
                source_audio_path=self.src_wav,
                target_voice_path=self.tgt_wav,
                route="humming_to_singing",
                target_text="新歌词",
            )
            r2 = captured[-1]["request"]
            self.assertEqual(r2["options"]["prosody_ref"], str(self.src_wav.resolve()))
            self.assertEqual(r2["options"]["target_voice"], str(self.tgt_wav.resolve()))

    def test_vevo2_vc_routes_vc_and_s2s_editing(self):
        loads = []
        captured = []

        def fake_load(aid, **kw):
            loads.append((aid, kw))
            return "addon-vevo2"

        with (
            patch.object(self.mgr, "_ensure_addon_loaded", side_effect=fake_load),
            patch.object(
                self.mgr,
                "_loopback_request",
                side_effect=lambda _p, payload=None, **_k: (captured.append(payload), (200, {"audio": self.wav_b64}))[1],
            ),
        ):
            # 1. style_preserved_vc -> task="vc"
            wav1 = self.mgr.run_vevo2_vc(
                source_audio=self.src_wav,
                target_voice=self.tgt_wav,
                route="style_preserved_vc",
                use_pitch_shift=True,
                source_shift_steps=-2,
                num_inference_steps=28,
                seed=99,
            )
            self.assertTrue(wav1.startswith(b"RIFF"))
            self.assertEqual(loads[-1], ("vevo2", {"task_override": "vc"}))
            r1 = captured[-1]["request"]
            self.assertNotIn("voice_ref", r1)
            self.assertEqual(r1["options"]["route"], "style_preserved_vc")
            self.assertEqual(r1["options"]["source_audio"], str(self.src_wav.resolve()))
            self.assertEqual(r1["options"]["target_voice"], str(self.tgt_wav.resolve()))
            self.assertTrue(r1["options"]["use_pitch_shift"])
            self.assertEqual(r1["options"]["source_shift_steps"], -2)
            self.assertEqual(r1["options"]["num_inference_steps"], 28)

            # 2. style_converted_vc -> task="vc" with prosody_ref & style_ref
            self.mgr.run_vevo2_vc(
                source_audio=self.src_wav,
                target_voice=self.tgt_wav,
                route="style_converted_vc",
                prosody_ref=self.prosody_wav,
                style_ref=self.style_wav,
                target_text="转换后的台词",
                style_ref_text="风格参考原话",
                use_prosody_code=True,
            )
            self.assertEqual(loads[-1], ("vevo2", {"task_override": "vc"}))
            r2 = captured[-1]["request"]
            self.assertNotIn("voice_ref", r2)
            self.assertEqual(r2["options"]["prosody_ref"], str(self.prosody_wav.resolve()))
            self.assertEqual(r2["options"]["style_ref"], str(self.style_wav.resolve()))
            self.assertEqual(r2["options"]["target_text"], "转换后的台词")
            self.assertEqual(r2["options"]["style_ref_text"], "风格参考原话")
            self.assertTrue(r2["options"]["use_prosody_code"])

            # 3. editing -> task="s2s", target_voice optional (self-speaker editing)
            self.mgr.run_vevo2_vc(
                source_audio=self.src_wav,
                target_voice=None,
                route="editing",
                target_text="把这句原话编辑成新台词",
            )
            self.assertEqual(loads[-1], ("vevo2", {"task_override": "s2s"}))
            r3 = captured[-1]["request"]
            self.assertNotIn("voice_ref", r3)
            self.assertNotIn("target_voice", r3["options"])
            self.assertEqual(r3["options"]["route"], "editing")
            self.assertEqual(r3["options"]["source_audio"], str(self.src_wav.resolve()))
            self.assertEqual(r3["options"]["target_text"], "把这句原话编辑成新台词")

        # Validation failures
        with self.assertRaises(ValueError):
            self.mgr.run_vevo2_vc(self.src_wav, target_voice=None, route="style_preserved_vc")
        with self.assertRaises(ValueError):
            self.mgr.run_vevo2_vc(self.src_wav, target_voice=self.tgt_wav, route="editing", target_text="")
        with self.assertRaises(ValueError):
            self.mgr.run_vevo2_vc(self.src_wav, target_voice=self.tgt_wav, route="style_preserved_svc")


class TestFishS2MultiSpeakerDialogue(unittest.TestCase):
    """Feature 3: Fish Audio S2 Pro single-pass native multi-speaker dialogue."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.mgr = audiocpp_addons.AudioCppAddonManager(
            self.root, self.root / "work", models_dir=self.root / "models"
        )
        self.sp0 = self.root / "alice.wav"
        self.sp1 = self.root / "bob.wav"
        self.sp2 = self.root / "carol.wav"
        wav44 = _make_wav_bytes(sr=44100, channels=1)
        for p in (self.sp0, self.sp1, self.sp2):
            p.write_bytes(wav44)
        self.wav_b64 = base64.b64encode(wav44).decode("ascii")

    def test_dialogue_tags_speakers_serializes_multi_reference_cond_and_passes_lora(self):
        loads = []
        captured = []

        def fake_load(aid, **kw):
            loads.append((aid, kw))
            return "addon-fish-s2-pro"

        with (
            patch.object(self.mgr, "_ensure_addon_loaded", side_effect=fake_load),
            patch.object(
                self.mgr,
                "_loopback_request",
                side_effect=lambda _p, payload=None, **_k: (captured.append(payload), (200, {"audio": self.wav_b64}))[1],
            ),
        ):
            out = self.mgr.synthesize_dialogue_fish_s2(
                dialogue_text="<|speaker:0|>你好，今天进展如何？<|speaker:1|>已经全部测试通过。<|speaker:2|>太棒了！",
                speakers=[
                    {"audio": self.sp0, "text": "我是爱丽丝的参考音。"},
                    {"audio": str(self.sp1), "text": "<|speaker:1|>我是鲍勃的参考音。"},
                    {"audio": self.sp2, "text": "我是卡罗尔的参考音。"},
                ],
                temperature=0.75,
                top_p=0.85,
                top_k=40,
                seed=2026,
                lora_path="/tmp/fish_drama_lora.safetensors",
                lora_scale=0.8,
            )

        self.assertTrue(out.startswith(b"RIFF"))
        # Verify LoRA session_options passed cleanly
        self.assertEqual(loads[0][0], "fish_s2_pro")
        self.assertEqual(loads[0][1]["mode"], "streaming")
        self.assertEqual(
            loads[0][1]["session_options_override"],
            {"fish_audio.lora": "/tmp/fish_drama_lora.safetensors", "fish_audio.lora_scale": 0.8},
        )
        req = captured[0]["request"]
        self.assertNotIn("voice_ref", req)
        self.assertNotIn("reference_text", req)
        self.assertIn("<|speaker:0|>", req["text"])
        cond_json = req["options"]["multi_reference_cond"]
        self.assertIsInstance(cond_json, str)
        cond_list = json.loads(cond_json)
        self.assertEqual(
            cond_list,
            [
                {"audio": str(self.sp0.resolve()), "text": "<|speaker:0|>我是爱丽丝的参考音。"},
                {"audio": str(self.sp1.resolve()), "text": "<|speaker:1|>我是鲍勃的参考音。"},
                {"audio": str(self.sp2.resolve()), "text": "<|speaker:2|>我是卡罗尔的参考音。"},
            ],
        )
        self.assertEqual(req["options"]["temperature"], 0.75)
        self.assertEqual(req["options"]["top_p"], 0.85)
        self.assertEqual(req["options"]["top_k"], 40)
        self.assertEqual(req["options"]["seed"], 2026)

    def test_dialogue_validation_errors(self):
        with self.assertRaises(ValueError):
            self.mgr.synthesize_dialogue_fish_s2("", [{"audio": self.sp0, "text": "hi"}])
        with self.assertRaises(ValueError):
            self.mgr.synthesize_dialogue_fish_s2("<|speaker:0|>hi", [])
        with self.assertRaises(ValueError):
            self.mgr.synthesize_dialogue_fish_s2("<|speaker:0|>hi", [{"audio": self.sp0, "text": ""}])


class TestMusicHiddenDeepParams(unittest.TestCase):
    """Feature 4: ACE-Step, Magenta RT2, Magenta RT3, and YuE2 deep parameters & LoRA."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.mgr = audiocpp_addons.AudioCppAddonManager(
            self.root, self.root / "work", models_dir=self.root / "models"
        )
        self.src_wav = self.root / "song.wav"
        self.roll_json = self.root / "roll.json"
        wav48 = _make_wav_bytes(sr=48000, channels=2)
        self.src_wav.write_bytes(wav48)
        self.roll_json.write_text("[]", encoding="utf-8")
        self.wav_b64 = base64.b64encode(wav48).decode("ascii")

    def test_ace_step_deep_parameters_and_routes(self):
        captured = []
        with (
            patch.object(self.mgr, "_ensure_addon_loaded", return_value="addon-ace-step"),
            patch.object(
                self.mgr,
                "_loopback_request",
                side_effect=lambda _p, payload=None, **_k: (captured.append(payload), (200, {"audio": self.wav_b64, "sample_rate": 48000}))[1],
            ),
        ):
            # 1. complete route with list complete_track_classes, retake_seed, retake_variance, audio_codes
            self.mgr.generate_song_ace_step(
                lyrics="[verse]\nhello",
                style_prompt="synthwave",
                route="complete",
                source_song_path=self.src_wav,
                complete_track_classes=["drums", "bass", "synth"],
                retake_seed=42,
                retake_variance=0.35,
                audio_codes="<|audio_code_1|><|audio_code_2|>",
            )
            r1 = captured[-1]["request"]
            self.assertEqual(r1["audio"], str(self.src_wav.resolve()))
            self.assertEqual(r1["options"]["route"], "complete")
            self.assertEqual(r1["options"]["complete_track_classes"], '["drums", "bass", "synth"]')
            self.assertEqual(r1["options"]["retake_seed"], 42)
            self.assertEqual(r1["options"]["retake_variance"], 0.35)
            self.assertEqual(r1["options"]["audio_codes"], "<|audio_code_1|><|audio_code_2|>")

            # 2. lego route with track_name and str complete_track_classes + retake_seed=-1 clear
            self.mgr.generate_song_ace_step(
                lyrics="",
                style_prompt="funk guitar",
                route="lego",
                source_song_path=self.src_wav,
                track_name="guitar",
                complete_track_classes="guitar",
                retake_seed=-1,
                repainting_start=4.0,
                repainting_end=12.0,
            )
            r2 = captured[-1]["request"]
            self.assertEqual(r2["options"]["route"], "lego")
            self.assertEqual(r2["options"]["track_name"], "guitar")
            self.assertEqual(r2["options"]["complete_track_classes"], "guitar")
            self.assertEqual(r2["options"]["retake_seed"], -1)
            self.assertEqual(r2["options"]["repainting_start"], 4.0)
            self.assertEqual(r2["options"]["repainting_end"], 12.0)

    def test_magenta_rt2_and_rt3_deep_parameters_and_bounds(self):
        captured = []
        with (
            patch.object(self.mgr, "_ensure_addon_loaded", side_effect=lambda aid, **_k: f"srv-{aid}"),
            patch.object(
                self.mgr,
                "_loopback_request",
                side_effect=lambda _p, payload=None, **_k: (captured.append(payload), (200, {"audio": self.wav_b64}))[1],
            ),
        ):
            # 1. RT2 via dedicated helper
            wav_rt2 = self.mgr.generate_accompaniment_magenta_rt2(
                style="warm jazz trio",
                pianoroll_file=self.roll_json,
                duration_sec=8.0,
                seed=11,
                drums=1,
                guidance_scale=4.5,
                note_guidance_scale=2.5,
                drum_guidance_scale=3.0,
            )
            self.assertTrue(wav_rt2.startswith(b"RIFF"))
            rt2_opts = captured[-1]["request"]["options"]
            self.assertEqual(rt2_opts["drums"], 1)
            self.assertEqual(rt2_opts["guidance_scale"], 4.5)
            self.assertEqual(rt2_opts["note_guidance_scale"], 2.5)
            self.assertEqual(rt2_opts["drum_guidance_scale"], 3.0)

            # 2. RT2 via generate_magenta kwargs
            self.mgr.generate_magenta(
                "magenta_rt2",
                {"text": "lofi", "options": {"duration_sec": 4.0}},
                "job-rt2",
                drums=0,
                guidance_scale=2.0,
                note_guidance_scale=1.5,
                drum_guidance_scale=0.5,
            )
            rt2_opts2 = captured[-1]["request"]["options"]
            self.assertEqual(rt2_opts2["drums"], 0)
            self.assertEqual(rt2_opts2["note_guidance_scale"], 1.5)

            # 3. RT3 via generate_accompaniment & generate_accompaniment_magenta_rt3
            wav_rt3 = self.mgr.generate_accompaniment(
                self.src_wav,
                "bass+drums",
                "funky groove",
                123,
                "job-rt3",
                guidance_scale=2.2,
                audio_guidance_scale=0.9,
                role_guidance_scale=3.2,
                style_rvq_levels=8,
            )
            self.assertTrue(wav_rt3.startswith(b"RIFF"))
            rt3_opts = captured[-1]["request"]["options"]
            self.assertEqual(rt3_opts["target_role"], "bass+drums")
            self.assertEqual(rt3_opts["guidance_scale"], 2.2)
            self.assertEqual(rt3_opts["audio_guidance_scale"], 0.9)
            self.assertEqual(rt3_opts["role_guidance_scale"], 3.2)
            self.assertEqual(rt3_opts["style_rvq_levels"], 8)

        # Out-of-range validation per C++ specs
        with self.assertRaises(ValueError):
            self.mgr.generate_accompaniment_magenta_rt2(style="jazz", drums=2)
        with self.assertRaises(ValueError):
            self.mgr.generate_accompaniment_magenta_rt2(style="jazz", note_guidance_scale=9.0)
        with self.assertRaises(ValueError):
            self.mgr.generate_accompaniment_magenta_rt3(self.src_wav, "drums", "rock", 1, audio_guidance_scale=2.5)
        with self.assertRaises(ValueError):
            self.mgr.generate_accompaniment_magenta_rt3(self.src_wav, "drums", "rock", 1, style_rvq_levels=13)

    def test_yue2_deep_params_semantic_export_and_ar_nar_lora(self):
        loads = []
        captured = []
        sem_payload = base64.b64encode(b"[10,20,30,40]").decode("ascii")
        abc_payload = base64.b64encode(b"X:1\nK:C\nC D E F|").decode("ascii")

        def fake_load(aid, **kw):
            loads.append((aid, kw))
            return "addon-yue2"

        def fake_req(_p, payload=None, **_k):
            captured.append(payload)
            stop = payload["request"]["options"]["stop_after"]
            if stop == "semantic":
                return 200, {
                    "artifacts": [
                        {"id": "score", "kind": "custom", "payload": abc_payload, "meta": {"format": "abc"}},
                        {"id": "semantic", "kind": "custom", "payload": sem_payload, "meta": {"format": "yue2-semantic-codec"}},
                    ]
                }
            return 200, {
                "audio": self.wav_b64,
                "sample_rate": 48000,
                "artifacts": [
                    {"id": "score", "kind": "custom", "payload": abc_payload, "meta": {"format": "abc"}},
                    {"id": "semantic", "kind": "custom", "payload": sem_payload, "meta": {"format": "yue2-semantic-codec"}},
                ],
            }

        with (
            patch.object(self.mgr, "_ensure_addon_loaded", side_effect=fake_load),
            patch.object(self.mgr, "_loopback_request", side_effect=fake_req),
        ):
            # 1. Full audio with semantic_prefix list, export_semantic, lyrics_guidance_scale, AR & NAR LoRAs
            out1 = self.mgr.generate_song_yue2(
                style="indie rock guitar",
                lyrics="[verse]\nmidnight drive",
                cot="melody",
                stop_after="audio",
                semantic_prefix=[1, 2, 3],
                export_semantic=True,
                lyrics_guidance_scale=1.6,
                ar_lora="/models/loras/yue2_ar.safetensors",
                ar_lora_scale=0.85,
                nar_lora="/models/loras/yue2_nar.safetensors",
                nar_lora_scale=0.6,
            )
            self.assertTrue(out1["wav_bytes"].startswith(b"RIFF"))
            self.assertEqual(out1["semantic"], "[10,20,30,40]")
            self.assertEqual(
                loads[-1][1]["session_options_override"],
                {
                    "yue2.ar_lora": "/models/loras/yue2_ar.safetensors",
                    "yue2.ar_lora_scale": 0.85,
                    "yue2.nar_lora": "/models/loras/yue2_nar.safetensors",
                    "yue2.nar_lora_scale": 0.6,
                },
            )
            o1 = captured[-1]["request"]["options"]
            self.assertEqual(o1["cot"], "melody")
            self.assertEqual(o1["stop_after"], "audio")
            self.assertEqual(o1["semantic_prefix"], "[1,2,3]")
            self.assertTrue(o1["export_semantic"])
            self.assertEqual(o1["lyrics_guidance_scale"], 1.6)

            # 2. stop_after="semantic" + ar_lora_path alias
            out2 = self.mgr.generate_song_yue2(
                style="chamber strings",
                cot="off",
                stop_after="semantic",
                semantic_prefix="[5, 6]",
                ar_lora_path="/models/loras/alt_ar.safetensors",
                ar_lora_scale=1.2,
            )
            self.assertIsNone(out2["wav_bytes"])
            self.assertEqual(out2["semantic"], "[10,20,30,40]")
            self.assertEqual(captured[-1]["request"]["options"]["semantic_prefix"], "[5,6]")
            self.assertEqual(
                loads[-1][1]["session_options_override"],
                {"yue2.ar_lora": "/models/loras/alt_ar.safetensors", "yue2.ar_lora_scale": 1.2},
            )


class TestSpeechAndAsrLoraSessionOptions(unittest.TestCase):
    """Feature 5: Speech & ASR LoRA session_options injection and clean reload on change."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.mgr = audiocpp_addons.AudioCppAddonManager(
            self.root, self.root / "work", models_dir=self.root / "models"
        )
        self.wav_path = self.root / "audio.wav"
        self.wav_bytes = _make_wav_bytes(sr=24000, channels=1)
        self.wav_path.write_bytes(self.wav_bytes)
        self.wav_b64 = base64.b64encode(self.wav_bytes).decode("ascii")

        # Install stub weights for real _ensure_addon_loaded signature testing
        for aid in ("fish_s2_pro", "voxcpm2", "cosyvoice3_vc", "qwen3_asr"):
            for fp in self.mgr.addon_file_paths(aid):
                fp.parent.mkdir(parents=True, exist_ok=True)
                fp.write_bytes(b"gguf-stub")

    def test_all_seven_speech_and_asr_methods_inject_exact_lora_session_options(self):
        loaded_payloads = []

        def fake_ensure_server(load_payload, **_kw):
            loaded_payloads.append(json.loads(json.dumps(load_payload)))
            return load_payload["id"]

        with (
            patch.object(self.mgr, "_ensure_server_running_for_model", side_effect=fake_ensure_server),
            patch.object(self.mgr, "_loopback_request", return_value=(200, {"audio": self.wav_b64, "text": "ok", "words": []})),
            patch.object(self.mgr, "_stream_speech_pcm_sse", return_value=iter([b"\x01\x02"])),
        ):
            # 1. synthesize_tts_fish_s2
            self.mgr.synthesize_tts_fish_s2("你好", lora_path="/loras/fish.safetensors", lora_scale=0.7)
            self.assertEqual(loaded_payloads[-1]["session_options"]["fish_audio.lora"], "/loras/fish.safetensors")
            self.assertEqual(loaded_payloads[-1]["session_options"]["fish_audio.lora_scale"], 0.7)

            # 2. synthesize_tts_fish_s2_stream
            list(self.mgr.synthesize_tts_fish_s2_stream("你好", lora_path="/loras/fish_s.safetensors", lora_scale=0.9))
            self.assertEqual(loaded_payloads[-1]["session_options"]["fish_audio.lora"], "/loras/fish_s.safetensors")
            self.assertEqual(loaded_payloads[-1]["session_options"]["fish_audio.lora_scale"], 0.9)

            # 3. synthesize_tts_voxcpm2
            self.mgr.synthesize_tts_voxcpm2("你好", lora_path="/loras/vox", lora_scale=1.1)
            self.assertEqual(loaded_payloads[-1]["session_options"]["voxcpm2.lora"], "/loras/vox")
            self.assertEqual(loaded_payloads[-1]["session_options"]["voxcpm2.lora_scale"], 1.1)

            # 4. synthesize_tts_voxcpm2_stream
            list(self.mgr.synthesize_tts_voxcpm2_stream("你好", lora_path="/loras/vox_s", lora_scale=0.6))
            self.assertEqual(loaded_payloads[-1]["session_options"]["voxcpm2.lora"], "/loras/vox_s")
            self.assertEqual(loaded_payloads[-1]["session_options"]["voxcpm2.lora_scale"], 0.6)

            # 5. synthesize_tts_cosyvoice3
            self.mgr.synthesize_tts_cosyvoice3(
                text="你好", ref_audio_path=self.wav_path, lora_path="/loras/cv3", lora_scale=0.8
            )
            self.assertEqual(loaded_payloads[-1]["session_options"]["cosyvoice3.lora"], "/loras/cv3")
            self.assertEqual(loaded_payloads[-1]["session_options"]["cosyvoice3.lora_scale"], 0.8)

            # 6. run_voice_conversion (CosyVoice3 VC)
            self.mgr.run_voice_conversion(
                self.wav_path, self.wav_path, lora_path="/loras/cv3_vc", lora_scale=0.5
            )
            self.assertEqual(loaded_payloads[-1]["session_options"]["cosyvoice3.lora"], "/loras/cv3_vc")
            self.assertEqual(loaded_payloads[-1]["session_options"]["cosyvoice3.lora_scale"], 0.5)

            # 7. run_qwen3_asr — preserves forced_aligner_path alongside LoRA keys!
            self.mgr.run_qwen3_asr(self.wav_path, lora_path="/loras/qwen_asr", lora_scale=1.25)
            asr_sess = loaded_payloads[-1]["session_options"]
            self.assertEqual(asr_sess["qwen3_asr.lora"], "/loras/qwen_asr")
            self.assertEqual(asr_sess["qwen3_asr.lora_scale"], 1.25)
            self.assertIn("qwen3_asr.forced_aligner_path", asr_sess)

    def test_lora_change_triggers_model_reload_and_same_lora_reuses_session(self):
        model_load_calls = []

        def fake_loopback(path, payload=None, method="GET", timeout=30):
            if path == "/v1/models/load":
                model_load_calls.append(payload)
                return 200, {"id": payload["id"], "loaded": True}
            if path.startswith("/v1/models"):
                return 200, {"data": []}
            return 200, {"audio": self.wav_b64}

        with (
            patch.object(self.mgr, "_prefers_static_server_mode", return_value=False),
            patch.object(self.mgr, "_ensure_server_running"),
            patch.object(self.mgr, "_loopback_request", side_effect=fake_loopback),
        ):
            self.mgr.synthesize_tts_voxcpm2("一", lora_path="/loras/a", lora_scale=1.0)
            self.mgr.synthesize_tts_voxcpm2("二", lora_path="/loras/a", lora_scale=1.0)
            self.mgr.synthesize_tts_voxcpm2("三", lora_path="/loras/b", lora_scale=1.0)
            self.mgr.synthesize_tts_voxcpm2("四", lora_path="/loras/b", lora_scale=0.5)
            self.mgr.synthesize_tts_voxcpm2("五", lora_path=None)

        # Reloads: 1 (lora a), skipped (same a), 2 (lora b), 3 (scale 0.5), 4 (cleared None)
        self.assertEqual(len(model_load_calls), 4)
        self.assertEqual(model_load_calls[0]["session_options"]["voxcpm2.lora"], "/loras/a")
        self.assertEqual(model_load_calls[1]["session_options"]["voxcpm2.lora"], "/loras/b")
        self.assertEqual(model_load_calls[2]["session_options"]["voxcpm2.lora_scale"], 0.5)
        self.assertNotIn("voxcpm2.lora", model_load_calls[3]["session_options"])


class TestSfxEngineF16Discovery(unittest.TestCase):
    """Feature 6: SfxEngineManager F16 addon discovery & status on macOS & Windows."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name).resolve()
        self.models_dir = self.root / "models"
        self.addon_mgr = audiocpp_addons.AudioCppAddonManager(
            self.root, self.root / "work_addon", models_dir=self.models_dir
        )
        self.sfx_mgr = sfx_engine.SfxEngineManager(
            self.root, self.root / "work_sfx", addon_manager=self.addon_mgr, models_dir=self.models_dir
        )

    def test_resolve_prefers_installed_f16_addon_over_q8_and_exposes_status_on_macos(self):
        # Create Q8_0 for small-sfx (active) and F16 addon for medium
        self.sfx_mgr._persist_active_model_id("small-sfx")
        q8_small = self.models_dir / "sfx" / "gguf" / "stable-audio-3-small-sfx-q8_0.gguf"
        q8_small.parent.mkdir(parents=True, exist_ok=True)
        q8_small.write_bytes(b"q8-data")

        f16_med = self.addon_mgr.addon_file_paths("stable_audio_medium_f16")[0]
        f16_med.parent.mkdir(parents=True, exist_ok=True)
        f16_med.write_bytes(b"f16-medium-data")

        resolved = self.sfx_mgr.resolve_audio_conditioning_gguf(prefer_f16=True)
        self.assertEqual(resolved, f16_med)

        # prefer_f16=False falls back to active model's Q8_0
        resolved_q8 = self.sfx_mgr.resolve_audio_conditioning_gguf(prefer_f16=False)
        self.assertEqual(resolved_q8, q8_small)

        with (
            patch.object(sfx_engine, "is_apple_silicon", return_value=True),
            patch.object(sfx_engine, "check_sfx_env_ready", return_value=True),
            patch.object(sfx_engine, "_scan_hf_repo_snapshot", return_value=(None, 0.0, 0.0)),
            patch.object(self.sfx_mgr, "_probe_worker_health", return_value=None),
        ):
            st = self.sfx_mgr.get_status(force=True)

        self.assertTrue(st["f16_ready"])
        self.assertTrue(st["audio_conditioning_ready"])
        self.assertEqual(st["installed_f16_models"], ["medium"])
        self.assertTrue(st["audio_conditioning"]["f16_ready"])
        self.assertTrue(st["audio_conditioning"]["audio_conditioning_ready"])
        self.assertEqual(st["audio_conditioning"]["active_precision"], "f16")
        by_id = {m["id"]: m for m in st["models"]}
        self.assertTrue(by_id["medium"]["f16_ready"])
        self.assertTrue(by_id["medium"]["gguf_f16_installed"])
        self.assertFalse(by_id["small-sfx"]["f16_ready"])

    def test_windows_status_and_text_generation_discover_and_prefer_f16_addon(self):
        self.sfx_mgr._persist_active_model_id("medium")
        f16_med = self.addon_mgr.addon_file_paths("stable_audio_medium_f16")[0]
        f16_med.parent.mkdir(parents=True, exist_ok=True)
        f16_med.write_bytes(b"f16-win-weights")
        q8_med = self.models_dir / "sfx" / "gguf" / "stable-audio-3-medium-q8_0.gguf"
        q8_med.parent.mkdir(parents=True, exist_ok=True)
        q8_med.write_bytes(b"q8-win-weights")

        fake_bin = self.root / "audiocpp_server.exe"
        fake_bin.write_bytes(b"bin")
        out_wav = self.root / "out_win.wav"
        wav44 = _make_wav_bytes(sr=44100, channels=2)

        with (
            patch.object(sfx_engine, "is_apple_silicon", return_value=False),
            patch("breeze_engine.find_audiocpp_binary", return_value=fake_bin),
            patch("breeze_engine.probe_binary_version", return_value="v0.9.9"),
            patch("breeze_engine.is_binary_at_least", return_value=True),
            patch.object(self.addon_mgr, "get_status", return_value={"running": False, "loaded_model_id": ""}),
        ):
            st = self.sfx_mgr.get_status(force=True)
            self.assertTrue(st["ready"])
            self.assertTrue(st["model_ready"])
            self.assertTrue(st["f16_ready"])
            self.assertTrue(st["audio_conditioning_ready"])
            self.assertIn("stable-audio-3-medium-f16.gguf", st["model_id"])
            by_id = {m["id"]: m for m in st["models"]}
            self.assertTrue(by_id["medium"]["installed"])
            self.assertTrue(by_id["medium"]["f16_ready"])

            with patch.object(self.addon_mgr, "generate_stable_audio_gguf", return_value=(wav44, 44100)) as m_gen:
                self.sfx_mgr.generate(prompt="thunderclap", out_path=out_wav, duration=5.0)
            self.assertEqual(m_gen.call_args.kwargs["gguf_path"], f16_med)

    def test_direct_audiocpp_dir_discovery_without_addon_manager(self):
        standalone = sfx_engine.SfxEngineManager(
            self.root, self.root / "work_standalone", addon_manager=None, models_dir=self.models_dir
        )
        f16_sfx = self.models_dir / "audiocpp" / "stable_audio_small_sfx_f16" / "stable-audio-3-small-sfx-f16.gguf"
        f16_sfx.parent.mkdir(parents=True, exist_ok=True)
        f16_sfx.write_bytes(b"f16-standalone")

        self.assertEqual(standalone.resolve_audio_conditioning_gguf("small-sfx"), f16_sfx)
        caps = standalone.audio_conditioning_capabilities("small-sfx")
        self.assertTrue(caps["f16_ready"])
        self.assertEqual(caps["installed_f16_models"], ["small-sfx"])


if __name__ == "__main__":
    unittest.main()
