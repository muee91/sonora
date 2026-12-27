"""Comprehensive tests for server, remote control, and agent capability unlocks."""

from __future__ import annotations

import io
import json
import math
import os
import struct
import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

os.environ.setdefault("SONORA_DISABLE_ENGINE_ATEXIT", "1")
os.environ.setdefault("SONORA_REMOTE_AUTORESTORE", "0")
os.environ.setdefault(
    "SONORA_REMOTE_STATE_FILE",
    os.path.join(tempfile.mkdtemp(prefix="sonora-unlock-srv-remote-"), "remote_state.json"),
)
os.environ.setdefault("BREEZE_PORT", "27968")
os.environ.setdefault("SFX_PORT", "27969")
os.environ.setdefault("AUDIOCPP_ADDON_PORT", "27971")

import agent_runtime
import agent_server_backend
import agent_store
import agent_tools
import remote_control
import server


def _make_pcm_s16le(
    duration_sec: float = 0.5,
    sample_rate: int = 24000,
    channels: int = 1,
    freq: float = 440.0,
    amp: float = 0.25,
) -> bytes:
    n_frames = max(1, int(round(duration_sec * sample_rate)))
    buf = bytearray()
    for i in range(n_frames):
        val = int(round(amp * 32767.0 * math.sin(2.0 * math.pi * freq * i / float(sample_rate))))
        sample = struct.pack("<h", max(-32768, min(32767, val)))
        buf.extend(sample * channels)
    return bytes(buf)


def _make_wav_bytes(
    duration_sec: float = 0.6,
    sample_rate: int = 24000,
    channels: int = 1,
    freq: float = 440.0,
    amp: float = 0.25,
) -> bytes:
    pcm = _make_pcm_s16le(
        duration_sec=duration_sec,
        sample_rate=sample_rate,
        channels=channels,
        freq=freq,
        amp=amp,
    )
    bio = io.BytesIO()
    with wave.open(bio, "wb") as wf:
        wf.setnchannels(channels)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm)
    return bio.getvalue()


def _parse_sse_events(body: str) -> list[tuple[str, dict]]:
    events: list[tuple[str, dict]] = []
    cur_event = ""
    cur_data: list[str] = []
    for line in body.splitlines():
        if line.startswith("event:"):
            cur_event = line.split(":", 1)[1].strip()
        elif line.startswith("data:"):
            cur_data.append(line.split(":", 1)[1].strip())
        elif not line.strip() and cur_data:
            payload = json.loads("\n".join(cur_data))
            events.append((cur_event or str(payload.get("type") or ""), payload))
            cur_event = ""
            cur_data = []
    if cur_data:
        payload = json.loads("\n".join(cur_data))
        events.append((cur_event or str(payload.get("type") or ""), payload))
    return events


class UnlockServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._tmp = tempfile.TemporaryDirectory(prefix="sonora-unlock-server-")
        root = Path(cls._tmp.name)
        work = root / "workspace"
        runtime = root / "runtime"
        models = root / "models"
        loras = models / "loras"
        cls._orig = (
            server.MODELS_DIR,
            server.LORAS_DIR,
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
            server.ENV_FILE,
        )
        server.MODELS_DIR = models
        server.LORAS_DIR = loras
        server.WORK_DIR = work
        server.RUNTIME_DIR = runtime
        server.TAKES_DIR = work / "takes"
        server.VOICES_DIR = work / "voices"
        server.EXPORTS_DIR = runtime / "exports_tmp"
        server.ADR_DIR = work / "adr"
        server.SFX_DIR = work / "sfx"
        server.SONGS_DIR = work / "songs"
        server.COVERS_DIR = work / "covers"
        server.ARTWORK_DIR = work / "artwork"
        server.VC_DIR = work / "vc"
        server.STUDIO_STATE_FILE = runtime / "studio_state.json"
        server.ENV_FILE = runtime / ".env"
        for d in (
            models,
            loras,
            work,
            runtime,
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
        cls._breeze_ready_patch = patch.object(server, "_breeze_ready_or_raise", return_value=None)
        cls._breeze_ready_patch.start()

        # Seed local WAV fixtures inside workspace
        cls.ref_a_path = server.VOICES_DIR / "ref_a.wav"
        cls.ref_a_path.write_bytes(_make_wav_bytes(1.0, 24000, 1, 330.0))
        cls.ref_a_url = "/workspace_audio/voices/ref_a.wav"

        cls.ref_b_path = server.VOICES_DIR / "ref_b.wav"
        cls.ref_b_path.write_bytes(_make_wav_bytes(1.0, 24000, 1, 440.0))
        cls.ref_b_url = "/workspace_audio/voices/ref_b.wav"

        cls.prosody_path = server.VOICES_DIR / "prosody_ref.wav"
        cls.prosody_path.write_bytes(_make_wav_bytes(1.0, 24000, 1, 520.0))
        cls.prosody_url = "/workspace_audio/voices/prosody_ref.wav"

        cls.song_wav_path = server.SONGS_DIR / "song_fixture.wav"
        cls.song_wav_path.write_bytes(_make_wav_bytes(4.0, 48000, 2, 261.6))
        cls.song_wav_url = "/workspace_audio/songs/song_fixture.wav"

        cls.rt3_src_path = server.SONGS_DIR / "rt3_48k_stereo.wav"
        cls.rt3_src_path.write_bytes(_make_wav_bytes(1.0, 48000, 2, 220.0))
        cls.rt3_src_url = "/workspace_audio/songs/rt3_48k_stereo.wav"

        # Seed managed LoRA fixtures across multiple families
        for fam, fname in (
            ("fish_s2", "drama_actor.safetensors"),
            ("voxcpm2", "warm_narrator.safetensors"),
            ("cosyvoice3", "studio_host.safetensors"),
            ("qwen3_asr", "cantonese_boost.gguf"),
            ("yue2", "rock_ar.safetensors"),
            ("yue2", "rock_nar.safetensors"),
        ):
            p = loras / fam / fname
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(b"LORA" + b"\x00" * 1024)
        cls.fish_lora = str((loras / "fish_s2" / "drama_actor.safetensors").resolve())
        cls.vox_lora = str((loras / "voxcpm2" / "warm_narrator.safetensors").resolve())
        cls.cosy_lora = str((loras / "cosyvoice3" / "studio_host.safetensors").resolve())
        cls.asr_lora = str((loras / "qwen3_asr" / "cantonese_boost.gguf").resolve())
        cls.yue_ar_lora = str((loras / "yue2" / "rock_ar.safetensors").resolve())
        cls.yue_nar_lora = str((loras / "yue2" / "rock_nar.safetensors").resolve())

        # Outside file that MUST be rejected by _resolve_safe_lora_path
        cls.outside_lora = root / "outside_evil.safetensors"
        cls.outside_lora.write_bytes(b"EVIL" + b"\x00" * 64)

        cls.client = TestClient(server.app)

    @classmethod
    def tearDownClass(cls) -> None:
        cls._breeze_ready_patch.stop()
        (
            server.MODELS_DIR,
            server.LORAS_DIR,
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
            server.ENV_FILE,
        ) = cls._orig
        cls._tmp.cleanup()

    def tearDown(self) -> None:
        server._reset_ace_live_preview(active=False)

    # ------------------------------------------------------------------ 1. Music unlocks
    def test_ace_music_f16_live_preview_and_health_readiness(self) -> None:
        wav_48k = _make_wav_bytes(1.0, 48000, 2, 330.0)
        preview_capture: dict = {}

        def fake_ace_music(**kwargs):
            cb = kwargs.get("on_audio_chunk")
            self.assertEqual(kwargs.get("addon_id"), "ace_music_f16")
            self.assertIsNotNone(cb)
            pcm = _make_pcm_s16le(0.25, 48000, 2, 440.0)
            cb(pcm, 0.25)
            pv = self.client.get("/api/music/song/stream-preview")
            preview_capture["status"] = pv.status_code
            preview_capture["riff"] = pv.content[:4]
            return wav_48k, 48000

        with (
            patch.object(server, "_addon_installed", side_effect=lambda aid: aid in ("ace_music_f16", "yue2", "heartmula", "mulacover")),
            patch.object(server.addon_manager, "generate_song_ace_music", side_effect=fake_ace_music),
        ):
            r = self.client.post(
                "/api/music/song",
                json={
                    "model_id": "ace_music_f16",
                    "style_prompt": "cinematic orchestral pop",
                    "lyrics": "[Verse]\n风起云涌的夜空",
                    "duration_sec": 30,
                },
            )
            self.assertEqual(r.status_code, 200, r.text)
            body = r.json()
            self.assertTrue(body["ok"])
            self.assertEqual(body["model_id"], "ace_music_f16")
            self.assertEqual(preview_capture["status"], 200)
            self.assertEqual(preview_capture["riff"], b"RIFF")

            # /api/health reflects all unlocked song & VC readiness flags
            health = self.client.get("/api/health").json()
            self.assertTrue(health["ace_music_f16_ready"])
            self.assertTrue(health["yue2_ready"])
            self.assertTrue(health["heartmula_ready"])
            self.assertTrue(health["mulacover_ready"])
            self.assertTrue(health["song_ready"])

        # Uninstalled ace_music_f16 fails loudly with 400
        with patch.object(server, "_addon_installed", return_value=False):
            r_miss = self.client.post(
                "/api/music/song",
                json={"model_id": "ace_music_f16", "style_prompt": "pop", "lyrics": "hello"},
            )
        self.assertEqual(r_miss.status_code, 400)

    def test_music_deep_params_ace_step_yue2_heartmula_mulacover(self) -> None:
        wav_48k = _make_wav_bytes(1.0, 48000, 2, 261.6)

        # 1) ACE-Step deep params forwarded
        ace_mock = MagicMock(return_value=(wav_48k, 48000))
        with (
            patch.object(server.addon_manager, "resolve_effective_song_model", return_value="ace_step"),
            patch.object(server.addon_manager, "generate_song_ace_step", ace_mock),
        ):
            r_ace = self.client.post(
                "/api/music/song",
                json={
                    "model_id": "ace_step",
                    "route": "complete",
                    "source_song_url": self.song_wav_url,
                    "style_prompt": "indie rock",
                    "lyrics": "[Verse]\n走过夏夜",
                    "track_name": "vocals",
                    "complete_track_classes": ["drums", "bass"],
                    "retake_seed": 42,
                    "retake_variance": 0.35,
                    "audio_codes": "10,20,30",
                },
            )
        self.assertEqual(r_ace.status_code, 200, r_ace.text)
        kw = ace_mock.call_args.kwargs
        self.assertEqual(kw["route"], "complete")
        self.assertEqual(kw["track_name"], "vocals")
        self.assertEqual(kw["complete_track_classes"], ["drums", "bass"])
        self.assertEqual(kw["retake_seed"], 42)
        self.assertAlmostEqual(kw["retake_variance"], 0.35, places=3)
        self.assertEqual(kw["audio_codes"], "10,20,30")

        # 2) YuE2 deep params + safe LoRA validation + stop_after=semantic
        yue_mock = MagicMock(return_value={"wav_bytes": wav_48k, "sample_rate": 48000, "abc": "X:1\nK:C\nCDEF|", "semantic": "s1,s2"})
        with (
            patch.object(server.addon_manager, "resolve_effective_song_model", return_value="yue2"),
            patch.object(server.addon_manager, "generate_song_yue2", yue_mock),
        ):
            r_yue = self.client.post(
                "/api/music/song",
                json={
                    "model_id": "yue2",
                    "style_prompt": "acoustic folk ballad",
                    "lyrics": "月光照亮湖面",
                    "cot": "melody",
                    "stop_after": "audio",
                    "semantic_prefix": "sem_01",
                    "export_semantic": True,
                    "lyrics_guidance_scale": 2.5,
                    "ar_lora_path": self.yue_ar_lora,
                    "ar_lora_scale": 0.85,
                    "nar_lora_path": self.yue_nar_lora,
                    "nar_lora_scale": 1.15,
                },
            )
            self.assertEqual(r_yue.status_code, 200, r_yue.text)
            self.assertEqual(r_yue.json()["semantic"], "s1,s2")
            ykw = yue_mock.call_args.kwargs
            self.assertEqual(ykw["cot"], "melody")
            self.assertEqual(ykw["semantic_prefix"], "sem_01")
            self.assertTrue(ykw["export_semantic"])
            self.assertAlmostEqual(ykw["lyrics_guidance_scale"], 2.5, places=3)
            self.assertEqual(ykw["ar_lora"], self.yue_ar_lora)
            self.assertAlmostEqual(ykw["ar_lora_scale"], 0.85, places=3)
            self.assertEqual(ykw["nar_lora"], self.yue_nar_lora)
            self.assertAlmostEqual(ykw["nar_lora_scale"], 1.15, places=3)

            # YuE2 traversal LoRA path must be rejected with HTTP 400
            r_bad_lora = self.client.post(
                "/api/music/song",
                json={
                    "model_id": "yue2",
                    "style_prompt": "rock",
                    "lyrics": "hi",
                    "ar_lora_path": "../outside_evil.safetensors",
                },
            )
            self.assertEqual(r_bad_lora.status_code, 400)

            # YuE2 stop_after="semantic" returns early without audio_url
            r_sem = self.client.post(
                "/api/music/song",
                json={
                    "model_id": "yue2",
                    "style_prompt": "rock",
                    "stop_after": "semantic",
                },
            )
            self.assertEqual(r_sem.status_code, 200, r_sem.text)
            self.assertEqual(r_sem.json()["route"], "semantic")
            self.assertEqual(r_sem.json()["semantic"], "s1,s2")

        # 3) HeartMuLa & MuLaCover routing
        hm_mock = MagicMock(return_value=(wav_48k, 48000))
        with (
            patch.object(server.addon_manager, "resolve_effective_song_model", return_value="heartmula"),
            patch.object(server.addon_manager, "generate_song_heartmula", hm_mock),
        ):
            r_hm = self.client.post(
                "/api/music/song",
                json={"model_id": "heartmula", "style_prompt": "mandopop", "lyrics": "星光落满窗台", "duration_sec": 30},
            )
        self.assertEqual(r_hm.status_code, 200, r_hm.text)
        self.assertEqual(r_hm.json()["model_id"], "heartmula")

        mc_mock = MagicMock(return_value=(wav_48k, 48000))
        with (
            patch.object(server.addon_manager, "resolve_effective_song_model", return_value="mulacover"),
            patch.object(server.addon_manager, "generate_cover_mulacover", mc_mock),
        ):
            r_mc = self.client.post(
                "/api/music/song",
                json={
                    "model_id": "mulacover",
                    "style_prompt": "jazz piano trio",
                    "lyrics": "夜晚温柔的风",
                    "source_song_url": self.song_wav_url,
                },
            )
        self.assertEqual(r_mc.status_code, 200, r_mc.text)
        self.assertEqual(r_mc.json()["model_id"], "mulacover")

    def test_sfx_roll_and_accompany_deep_guidance_params(self) -> None:
        wav_48k = _make_wav_bytes(1.0, 48000, 2, 330.0)
        mag_mock = MagicMock(return_value=wav_48k)
        with patch.object(server.addon_manager, "generate_magenta", mag_mock):
            r_roll = self.client.post(
                "/api/sfx/roll",
                json={
                    "notes": [{"midi": 60, "startBeat": 0, "durationBeats": 2}],
                    "bpm": 120,
                    "beats": 4,
                    "style": "lofi rhodes",
                    "seed": 7,
                    "drums": 1,
                    "guidance_scale": 3.2,
                    "note_guidance_scale": 1.8,
                    "drum_guidance_scale": -1.0,
                },
            )
        self.assertEqual(r_roll.status_code, 200, r_roll.text)
        roll_opts = mag_mock.call_args.args[1]["options"]
        self.assertEqual(roll_opts["drums"], 1)
        self.assertAlmostEqual(roll_opts["guidance_scale"], 3.2, places=3)
        self.assertAlmostEqual(roll_opts["note_guidance_scale"], 1.8, places=3)
        self.assertAlmostEqual(roll_opts["drum_guidance_scale"], -1.0, places=3)

        # Accompany forwarding via kwargs-capable generate_accompaniment (post-merge / MagicMock)
        acc_mock = MagicMock(return_value=wav_48k)
        with patch.object(server.addon_manager, "generate_accompaniment", acc_mock):
            r_acc = self.client.post(
                "/api/sfx/accompany",
                json={
                    "source_url": self.rt3_src_url,
                    "role": "bass+drums",
                    "style": "neo soul groove",
                    "seed": 11,
                    "guidance_scale": 1.8,
                    "audio_guidance_scale": 0.9,
                    "role_guidance_scale": 3.4,
                    "style_rvq_levels": 8,
                },
            )
        self.assertEqual(r_acc.status_code, 200, r_acc.text)
        akw = acc_mock.call_args.kwargs
        self.assertAlmostEqual(akw["guidance_scale"], 1.8, places=3)
        self.assertAlmostEqual(akw["audio_guidance_scale"], 0.9, places=3)
        self.assertAlmostEqual(akw["role_guidance_scale"], 3.4, places=3)
        self.assertEqual(akw["style_rvq_levels"], 8)

    # ------------------------------------------------------------------ 2. Fish S2 dialogue + remote multi-engine
    def test_fish_s2_single_pass_dialogue_and_fallbacks(self) -> None:
        wav_44k = _make_wav_bytes(1.2, 44100, 1, 330.0)
        dlg_mock = MagicMock(return_value=wav_44k)
        lufs_calls: list[float] = []
        orig_norm = server.normalize_wav_loudness

        def spy_norm(path, *args, **kwargs):
            lufs_calls.append(float(kwargs.get("target_lufs", server.SPEECH_TARGET_LUFS)))
            return orig_norm(path, *args, **kwargs)

        with (
            patch.object(server, "_addon_installed", side_effect=lambda aid: aid == "fish_s2_pro"),
            patch.object(server.addon_manager, "synthesize_dialogue_fish_s2", dlg_mock, create=True),
            patch.object(server, "normalize_wav_loudness", side_effect=spy_norm),
        ):
            r_sp = self.client.post(
                "/api/tts/dialogue",
                json={
                    "model": "fish-s2-pro",
                    "single_pass_dialogue": True,
                    "lora_path": self.fish_lora,
                    "lora_scale": 0.9,
                    "turns": [
                        {
                            "speaker": "林渊",
                            "voice_id": "fish_a",
                            "text": "你听见走廊的声音了吗？",
                            "ref_audio": self.ref_a_url,
                            "ref_text": "参考甲原话。",
                        },
                        {
                            "speaker": "苏晴",
                            "voice_id": "fish_b",
                            "text": "[whisper] 别回头，继续往前走。",
                            "ref_audio": self.ref_b_url,
                            "ref_text": "参考乙原话。",
                        },
                        {
                            "speaker": "林渊",
                            "voice_id": "fish_a",
                            "text": "好，我数三声一起冲。",
                        },
                    ],
                },
            )
        self.assertEqual(r_sp.status_code, 200, r_sp.text)
        data = r_sp.json()
        self.assertTrue(data["single_pass"])
        self.assertEqual(data["mode"], "fish_s2_single_pass")
        self.assertEqual(data["speaker_count"], 2)
        self.assertTrue(any(abs(v - (-14.0)) < 1e-6 for v in lufs_calls))
        dkw = dlg_mock.call_args.kwargs
        self.assertIn("<|speaker:0|>你听见走廊的声音了吗？", dkw["dialogue_text"])
        self.assertIn("<|speaker:1|>[whisper] 别回头，继续往前走。", dkw["dialogue_text"])
        self.assertIn("<|speaker:0|>好，我数三声一起冲。", dkw["dialogue_text"])
        self.assertEqual(len(dkw["speakers"]), 2)
        self.assertEqual(dkw["speakers"][0]["text"], "参考甲原话。")
        self.assertEqual(dkw["speakers"][1]["text"], "参考乙原话。")
        self.assertEqual(dkw["lora_path"], self.fish_lora)
        self.assertAlmostEqual(dkw["lora_scale"], 0.9, places=3)

        # Fallback when single_pass_dialogue=False
        per_line_mock = MagicMock(return_value=wav_44k)
        dlg_mock.reset_mock()
        with (
            patch.object(server, "_addon_installed", side_effect=lambda aid: aid == "fish_s2_pro"),
            patch.object(server.addon_manager, "synthesize_dialogue_fish_s2", dlg_mock, create=True),
            patch.object(server.addon_manager, "synthesize_tts_fish_s2", per_line_mock),
        ):
            r_fb1 = self.client.post(
                "/api/tts/dialogue",
                json={
                    "model": "fish-s2-pro",
                    "single_pass_dialogue": False,
                    "turns": [
                        {"speaker": "A", "voice_id": "fish_a", "text": "一句", "ref_audio": self.ref_a_url, "ref_text": "甲"},
                        {"speaker": "B", "voice_id": "fish_b", "text": "二句", "ref_audio": self.ref_b_url, "ref_text": "乙"},
                    ],
                },
            )
        self.assertEqual(r_fb1.status_code, 200, r_fb1.text)
        self.assertFalse(r_fb1.json()["single_pass"])
        self.assertEqual(r_fb1.json()["mode"], "per_turn_stitched")
        self.assertFalse(dlg_mock.called)
        self.assertEqual(per_line_mock.call_count, 2)

        # Fallback when refs lack ref_text (no ref_audio / ref_text)
        per_line_mock.reset_mock()
        dlg_mock.reset_mock()
        with (
            patch.object(server, "_addon_installed", side_effect=lambda aid: aid == "fish_s2_pro"),
            patch.object(server.addon_manager, "synthesize_dialogue_fish_s2", dlg_mock, create=True),
            patch.object(server.addon_manager, "synthesize_tts_fish_s2", per_line_mock),
        ):
            r_fb2 = self.client.post(
                "/api/tts/dialogue",
                json={
                    "model": "fish-s2-pro",
                    "single_pass_dialogue": True,
                    "turns": [
                        {"speaker": "A", "voice_id": "fish_local", "text": "没有参考文本的第一句"},
                        {"speaker": "B", "voice_id": "fish_local", "text": "没有参考文本的第二句"},
                    ],
                },
            )
        self.assertEqual(r_fb2.status_code, 200, r_fb2.text)
        self.assertFalse(r_fb2.json()["single_pass"])
        self.assertFalse(dlg_mock.called)
        self.assertEqual(per_line_mock.call_count, 2)

    def test_remote_control_multi_engine_speech_and_ace_music_f16(self) -> None:
        fake_srv = MagicMock()
        fake_srv.DEFAULT_GEMINI_TTS_MODEL = "gemini-3.8-flash-tts"
        fake_srv.DEFAULT_GEMINI_TTS_LITE_MODEL = "gemini-3.8-flash-lite-tts"
        fake_srv.SONG_MODEL_IDS = ("ace_step", "ace_music")
        fake_srv.SONG_REGISTRY = {"ace_music_f16": {"runtime": "audiocpp", "maxDuration": 600}}
        fake_srv.breeze_manager.get_status.return_value = {"ready": True}
        fake_srv.sfx_manager.get_status.return_value = {"ready": False, "max_duration": 60}
        installed = {"cosyvoice3_vc", "fish_s2_pro", "indextts25", "voxcpm2", "ace_music_f16"}
        fake_srv.addon_manager.is_installed.side_effect = lambda aid: aid in installed
        fake_srv.addon_manager.get_status.return_value = {
            "addons": [{"id": "ace_music_f16", "label_zh": "ACE Music F16", "label_en": "ACE Music F16", "ready": True}],
            "song_model": "ace_music_f16",
            "song_ready": True,
        }
        fake_srv.flash_native = None
        bridge = remote_control.ServerBackendBridge(fake_srv)
        with patch.dict(os.environ, {"GEMINI_API_KEY": ""}, clear=False):
            caps = bridge.get_capabilities()
        self.assertEqual(
            caps["tts_engines"],
            ["breeze-tts-2", "cosyvoice3-tts", "fish-s2-pro", "indextts-2.5", "voxcpm2"],
        )
        self.assertTrue(caps["fish_s2_pro_ready"])
        self.assertTrue(caps["indextts25_ready"])
        self.assertTrue(caps["voxcpm2_ready"])
        self.assertIn("ace_music_f16", [m["id"] for m in caps["song_models"]])

        # Verify RemoteGenerateTtsReq & RemoteGenerateSongReq schemas accept all new fields
        tts_req = remote_control.RemoteGenerateTtsReq(
            text="你好手机端",
            voice_id="breeze_preset_06",
            model="indextts-2.5",
            guidance_scale=2.2,
            emotion_text="excited",
            emotion_alpha=0.75,
            ultimate_clone=True,
            prefer_bf16=True,
        )
        self.assertEqual(tts_req.model, "indextts-2.5")
        self.assertEqual(tts_req.emotion_text, "excited")
        self.assertAlmostEqual(tts_req.emotion_alpha or 0.0, 0.75, places=3)
        self.assertTrue(tts_req.ultimate_clone)

        song_req = remote_control.RemoteGenerateSongReq(
            style_prompt="synthpop",
            lyrics="霓虹闪烁",
            model_id="ace_music_f16",
        )
        self.assertEqual(song_req.model_id, "ace_music_f16")

        # Verify /api/remote/generate/tts forwards guidance_scale / emotion_text / emotion_alpha / ultimate_clone
        import asyncio
        import time

        fake_ifaces = [
            {
                "ip": "192.168.10.20",
                "interface": "en0",
                "label": "en0 (192.168.10.20)",
                "is_virtual": False,
                "is_vpn": False,
                "is_cgnat": False,
                "is_default_route": True,
                "recommended": True,
                "priority": 140,
            }
        ]
        mgr = remote_control.RemoteControlManager(
            remote_control.ServerBackendBridge(server),
            interface_detector=lambda: [dict(x) for x in fake_ifaces],
        )
        captured_tts: dict = {}

        async def fake_execute_tts(req_kwargs, **_kw):
            captured_tts.update(req_kwargs)
            return {"audio_url": "/workspace_audio/takes/mock.wav", "duration": 1.2}

        try:
            with (
                patch.object(mgr.bridge, "get_capabilities", return_value=caps),
                patch.object(mgr.bridge, "read_studio_state", return_value={"localBreezeVoices": []}),
                patch.object(mgr.bridge, "execute_tts", side_effect=fake_execute_tts),
            ):
                en = asyncio.run(mgr.enable(bind_ip="192.168.10.20", port=18799, start_server=False))
                origin = "http://192.168.10.20:18799"
                with TestClient(mgr.remote_app, base_url=origin) as rc_client:
                    pr = rc_client.post(
                        "/api/remote/pair",
                        json={"code": en["pairing_code"], "device_name": "iPhone"},
                        headers={"Origin": origin, "Sec-Fetch-Site": "same-origin"},
                    )
                    self.assertEqual(pr.status_code, 200, pr.text)
                    csrf = pr.json()["csrf_token"]
                    sid = pr.json()["session"]["session_id"]
                    hdrs = {
                        "Origin": origin,
                        "Sec-Fetch-Site": "same-origin",
                        "X-Sonora-CSRF": csrf,
                        "X-Sonora-Session-Id": sid,
                    }
                    presets = rc_client.get("/api/remote/presets", headers=hdrs)
                    self.assertEqual(presets.status_code, 200)
                    self.assertIn("fish-s2-pro", presets.json()["capabilities"]["tts_engines"])
                    self.assertIn("indextts-2.5", presets.json()["capabilities"]["tts_engines"])
                    self.assertIn("voxcpm2", presets.json()["capabilities"]["tts_engines"])

                    # Cloud voice on indextts-2.5 must be rejected with 400
                    bad_cloud = rc_client.post(
                        "/api/remote/generate/tts",
                        json={
                            "text": "不应允许云端音色",
                            "voice_id": "Kore",
                            "model": "indextts-2.5",
                        },
                        headers=hdrs,
                    )
                    self.assertEqual(bad_cloud.status_code, 400)

                    gen = rc_client.post(
                        "/api/remote/generate/tts",
                        json={
                            "text": "手机端测试多引擎配音",
                            "voice_id": "breeze_preset_06",
                            "model": "indextts-2.5",
                            "guidance_scale": 2.4,
                            "emotion_text": "温暖开心",
                            "emotion_alpha": 0.65,
                            "ultimate_clone": True,
                        },
                        headers=hdrs,
                    )
                    self.assertEqual(gen.status_code, 202, gen.text)
                    for _ in range(40):
                        tasks_r = rc_client.get("/api/remote/tasks", headers=hdrs).json()["tasks"]
                        if tasks_r and tasks_r[0]["status"] in ("completed", "failed"):
                            break
                        time.sleep(0.05)
                    self.assertEqual(captured_tts.get("model"), "indextts-2.5")
                    self.assertAlmostEqual(captured_tts.get("guidance_scale", 0.0), 2.4, places=3)
                    self.assertEqual(captured_tts.get("emotion_text"), "温暖开心")
                    self.assertAlmostEqual(captured_tts.get("emotion_alpha", 0.0), 0.65, places=3)
                    self.assertTrue(captured_tts.get("ultimate_clone"))
        finally:
            asyncio.run(mgr.shutdown())

    # ------------------------------------------------------------------ 3. SeedVC & Vevo2 VC + Vevo2 cover prosody_ref
    def test_vc_convert_seed_vc_vevo2_cosyvoice3_and_vevo2_cover_prosody(self) -> None:
        wav_44k = _make_wav_bytes(1.0, 44100, 1, 330.0)
        wav_24k = _make_wav_bytes(1.0, 24000, 1, 330.0)
        wav_48k = _make_wav_bytes(1.0, 48000, 1, 330.0)

        # 1) SeedVC with voice_anonymization=True (no target voice needed on v2_vc)
        seed_vc_mock = MagicMock(return_value=wav_44k)
        with (
            patch.object(server, "_addon_installed", side_effect=lambda aid: aid == "seed_vc"),
            patch.object(server.addon_manager, "run_seed_vc_vc", seed_vc_mock, create=True),
        ):
            r_seed = self.client.post(
                "/api/vc/convert",
                data={
                    "source_audio_url": self.ref_a_url,
                    "engine": "seed_vc",
                    "vc_route": "v2_vc",
                    "voice_anonymization": "true",
                    "intelligibility_guidance_scale": "0.85",
                    "similarity_guidance_scale": "0.65",
                    "auto_f0_adjust": "true",
                    "semitone_shift": "2",
                    "num_inference_steps": "25",
                },
            )
        self.assertEqual(r_seed.status_code, 200, r_seed.text)
        self.assertEqual(r_seed.json()["engine"], "seed_vc")
        self.assertEqual(r_seed.json()["model"], "seed-vc")
        skw = seed_vc_mock.call_args.kwargs
        self.assertIsNone(skw["target_voice"])
        self.assertEqual(skw["route"], "v2_vc")
        self.assertTrue(skw["voice_anonymization"])
        self.assertAlmostEqual(skw["intelligibility_guidance_scale"], 0.85, places=3)
        self.assertAlmostEqual(skw["similarity_guidance_scale"], 0.65, places=3)
        self.assertTrue(skw["auto_f0_adjust"])
        self.assertEqual(skw["semitone_shift"], 2)
        self.assertEqual(skw["steps"], 25)

        # 2) Vevo2 VC with prosody_ref_url, style_ref_url, target_text, style_ref_text, use_prosody_code/use_pitch_shift
        vevo2_vc_mock = MagicMock(return_value=wav_24k)
        with (
            patch.object(server, "_addon_installed", side_effect=lambda aid: aid == "vevo2"),
            patch.object(server.addon_manager, "run_vevo2_vc", vevo2_vc_mock, create=True),
        ):
            r_v2 = self.client.post(
                "/api/vc/convert",
                data={
                    "source_audio_url": self.ref_a_url,
                    "target_voice_audio_url": self.ref_b_url,
                    "engine": "vevo2",
                    "vc_route": "style_converted_vc",
                    "prosody_ref_url": self.prosody_url,
                    "style_ref_url": self.ref_b_url,
                    "target_text": "新台词内容",
                    "style_ref_text": "风格参考台词",
                    "use_prosody_code": "true",
                    "use_pitch_shift": "false",
                    "semitone_shift": "-3",
                    "num_inference_steps": "32",
                },
            )
        self.assertEqual(r_v2.status_code, 200, r_v2.text)
        self.assertEqual(r_v2.json()["engine"], "vevo2")
        self.assertEqual(r_v2.json()["model"], "vevo2-vc")
        vkw = vevo2_vc_mock.call_args.kwargs
        self.assertEqual(vkw["route"], "style_converted_vc")
        self.assertEqual(vkw["prosody_ref"], self.prosody_path.resolve())
        self.assertEqual(vkw["style_ref"], self.ref_b_path.resolve())
        self.assertEqual(vkw["target_text"], "新台词内容")
        self.assertEqual(vkw["style_ref_text"], "风格参考台词")
        self.assertTrue(vkw["use_prosody_code"])
        self.assertFalse(vkw["use_pitch_shift"])
        self.assertEqual(vkw["source_shift_steps"], -3)
        self.assertEqual(vkw["num_inference_steps"], 32)

        # 3) CosyVoice3 VC with MossFormer2 SE 48K pre-clean + LoRA pass-through
        cosy_mock = MagicMock(return_value=wav_24k)
        mf2_mock = MagicMock(return_value=wav_48k)
        with (
            patch.object(server.addon_manager, "is_installed", side_effect=lambda aid: aid in ("cosyvoice3_vc", "mossformer2_se_48k")),
            patch.object(server.addon_manager, "run_mossformer2_enhance", mf2_mock),
            patch.object(server.addon_manager, "run_voice_conversion", cosy_mock),
        ):
            r_cosy = self.client.post(
                "/api/vc/convert",
                data={
                    "source_audio_url": self.ref_a_url,
                    "target_voice_audio_url": self.ref_b_url,
                    "engine": "cosyvoice3",
                    "preclean": "true",
                    "denoise_engine": "mossformer2_se_48k",
                    "lora_path": self.cosy_lora,
                    "lora_scale": "1.2",
                },
            )
        self.assertEqual(r_cosy.status_code, 200, r_cosy.text)
        self.assertEqual(r_cosy.json()["denoise_engine"], "mossformer2_se_48k")
        self.assertTrue(mf2_mock.called)
        self.assertFalse(mf2_mock.call_args.kwargs["super_res"])
        self.assertEqual(cosy_mock.call_args.kwargs["lora_path"], self.cosy_lora)
        self.assertAlmostEqual(cosy_mock.call_args.kwargs["lora_scale"], 1.2, places=3)

        # 4) Vevo2 cover prosody_ref_url & style_ref_text on POST /api/music/cover
        vevo2_sing_mock = MagicMock(return_value=wav_24k)
        with (
            patch.object(server, "_addon_installed", side_effect=lambda aid: aid == "vevo2"),
            patch.object(server, "_select_installed_vocal_separator", return_value=None),
            patch.object(server.addon_manager, "run_vevo2_singing", vevo2_sing_mock),
        ):
            r_cov = self.client.post(
                "/api/music/cover",
                data={
                    "source_audio_url": self.song_wav_url,
                    "target_voice_audio_url": self.ref_b_url,
                    "engine": "vevo2",
                    "vevo2_route": "humming_to_singing",
                    "prosody_ref_url": self.prosody_url,
                    "style_ref_text": "参考唱腔歌词",
                    "lyrics": "哼唱转完整演唱",
                },
            )
        self.assertEqual(r_cov.status_code, 200, r_cov.text)
        ckw = vevo2_sing_mock.call_args.kwargs
        self.assertEqual(ckw["route"], "humming_to_singing")
        self.assertEqual(ckw["prosody_ref"], self.prosody_path.resolve())
        self.assertEqual(ckw["style_ref_text"], "参考唱腔歌词")

    # ------------------------------------------------------------------ 4. MossFormer2 SE/SR 48K clone ref pre-clean
    def test_mossformer2_preclean_in_upload_ref_and_clone_voice(self) -> None:
        wav_24k = _make_wav_bytes(1.0, 24000, 1, 330.0)
        wav_48k = _make_wav_bytes(1.0, 48000, 1, 330.0)
        mf2_mock = MagicMock(return_value=wav_48k)

        with (
            patch.object(server, "_addon_installed", side_effect=lambda aid: aid in ("mossformer2_se_48k", "mossformer2_sr_48k")),
            patch.object(server.addon_manager, "run_mossformer2_enhance", mf2_mock),
        ):
            r_up = self.client.post(
                "/api/local/breeze/upload-ref",
                files={"source_audio": ("noisy.wav", wav_24k, "audio/wav")},
                data={"ref_text": "测试参考台词", "denoise_engine": "mossformer2_se_48k"},
            )
            self.assertEqual(r_up.status_code, 200, r_up.text)
            self.assertEqual(r_up.json()["denoise_engine"], "mossformer2_se_48k")
            self.assertFalse(mf2_mock.call_args.kwargs["super_res"])

            r_up_sr = self.client.post(
                "/api/local/breeze/upload-ref",
                files={"source_audio": ("lowband.wav", wav_24k, "audio/wav")},
                data={"ref_text": "超分参考台词", "denoise_engine": "mossformer2_sr_48k"},
            )
            self.assertEqual(r_up_sr.status_code, 200, r_up_sr.text)
            self.assertEqual(r_up_sr.json()["denoise_engine"], "mossformer2_sr_48k")
            self.assertTrue(mf2_mock.call_args.kwargs["super_res"])

            with patch.object(server, "breeze_tts_call", return_value=wav_24k):
                r_cl = self.client.post(
                    "/api/local/breeze/clone-voice",
                    files={"source_audio": ("noisy_clone.wav", wav_24k, "audio/wav")},
                    data={
                        "display_name": "Clean Clone",
                        "ref_text": "这是干净克隆文本",
                        "denoise_engine": "mossformer2_se_48k",
                    },
                )
            self.assertEqual(r_cl.status_code, 200, r_cl.text)
            self.assertEqual(r_cl.json()["denoise_engine"], "mossformer2_se_48k")

        # Invalid denoise_engine -> 400
        r_bad = self.client.post(
            "/api/local/breeze/upload-ref",
            files={"source_audio": ("a.wav", wav_24k, "audio/wav")},
            data={"ref_text": "hi", "denoise_engine": "unknown_cleaner"},
        )
        self.assertEqual(r_bad.status_code, 400)

    # ------------------------------------------------------------------ 5. YingMusic-Singer+ TranscriptAlignment
    def test_yingmusic_lyric_segments_in_cover_and_fix_lyrics(self) -> None:
        wav_44k = _make_wav_bytes(1.5, 44100, 2, 330.0)
        ym_mock = MagicMock(
            return_value={
                "mixed_bytes": wav_44k,
                "vocals_only_bytes": wav_44k,
                "instrumental_bytes": wav_44k,
                "separated": True,
                "applied_pitch_shift": 0,
                "accompaniment_pitch_shifted": False,
                "vocal_polish": True,
            }
        )
        segs_payload = [
            {"start_sec": 1.0, "end_sec": 2.5, "text": "星辰落入晚风", "line": "星辰落入晚风"},
            {"start_sec": 2.6, "end_sec": 3.8, "text": "照亮整个夜空", "line": "照亮整个夜空"},
        ]
        with (
            patch.object(server, "_addon_installed", side_effect=lambda aid: aid == "yingmusic_singer_plus"),
            patch.object(server.addon_manager, "singing_lyric_cover_yingmusic", ym_mock),
        ):
            # 1) Cover with lyric_segments_json + source_start_sec=0.5 offset adjustment
            r_cov = self.client.post(
                "/api/music/cover",
                data={
                    "source_audio_url": self.song_wav_url,
                    "target_voice_audio_url": self.ref_a_url,
                    "mode": "lyric_cover",
                    "lyrics": "星辰落入晚风\n照亮整个夜空",
                    "reference_text": "参考原话",
                    "source_start_sec": "0.5",
                    "source_end_sec": "3.9",
                    "lyric_segments_json": json.dumps(segs_payload, ensure_ascii=False),
                },
            )
            self.assertEqual(r_cov.status_code, 200, r_cov.text)
            passed_segs = ym_mock.call_args.kwargs["lyric_segments"]
            self.assertEqual(len(passed_segs), 2)
            self.assertAlmostEqual(passed_segs[0]["start_sec"], 0.5, places=3)
            self.assertAlmostEqual(passed_segs[0]["end_sec"], 2.0, places=3)

            # Malformed lyric_segments_json -> 400
            r_bad_seg = self.client.post(
                "/api/music/cover",
                data={
                    "source_audio_url": self.song_wav_url,
                    "target_voice_audio_url": self.ref_a_url,
                    "mode": "lyric_cover",
                    "lyrics": "星辰落入晚风",
                    "reference_text": "参考原话",
                    "lyric_segments_json": "{not-a-list",
                },
            )
            self.assertEqual(r_bad_seg.status_code, 400)

        # 2) fix-lyrics lock_accompaniment auto-builds lyric_segments from aligned window timings
        ym_mock.reset_mock()
        orig_v = server.SONGS_DIR / "cached_v.wav"
        orig_i = server.SONGS_DIR / "cached_i.wav"
        orig_v.write_bytes(_make_wav_bytes(4.0, 44100, 2, 330.0))
        orig_i.write_bytes(_make_wav_bytes(4.0, 44100, 2, 220.0))
        with (
            patch.object(server, "_addon_installed", side_effect=lambda aid: aid in ("mel_band_roformer", "yingmusic_singer_plus")),
            patch.object(server, "_get_cached_bs_roformer_stems", return_value=(orig_v, orig_i)),
            patch.object(server.addon_manager, "singing_lyric_cover_yingmusic", ym_mock),
        ):
            r_fix = self.client.post(
                "/api/music/song/fix-lyrics",
                json={
                    "source_song_url": self.song_wav_url,
                    "lyrics": "星辰落入晚风\n照亮整个夜空",
                    "target_line_text": "星辰落入晚风",
                    "start_sec": 1.0,
                    "end_sec": 2.8,
                    "mode": "lock_accompaniment",
                    "reference_line_start_sec": 0.0,
                    "reference_line_end_sec": 1.0,
                    "reference_line_text": "参考原唱一句",
                },
            )
        self.assertEqual(r_fix.status_code, 200, r_fix.text)
        auto_segs = ym_mock.call_args.kwargs["lyric_segments"]
        self.assertEqual(len(auto_segs), 1)
        self.assertAlmostEqual(auto_segs[0]["start_sec"], 0.0, places=3)
        self.assertAlmostEqual(auto_segs[0]["end_sec"], 1.8, places=3)
        self.assertEqual(auto_segs[0]["text"], "星辰落入晚风")

    # ------------------------------------------------------------------ 6. Universal LoRA discovery & pass-through
    def test_lora_discovery_security_and_pass_through(self) -> None:
        # 1) Discovery endpoint & family filtering
        r_all = self.client.get("/api/local/loras")
        self.assertEqual(r_all.status_code, 200)
        all_names = {item["name"] for item in r_all.json()["loras"]}
        self.assertTrue({"drama_actor", "warm_narrator", "studio_host", "cantonese_boost", "rock_ar", "rock_nar"} <= all_names)

        r_vox = self.client.get("/api/local/loras?family=voxcpm2")
        self.assertEqual(r_vox.status_code, 200)
        self.assertEqual([it["name"] for it in r_vox.json()["loras"]], ["warm_narrator"])

        r_fish = self.client.get("/api/local/loras?family=fish-s2-pro")
        self.assertEqual(r_fish.status_code, 200)
        self.assertEqual([it["name"] for it in r_fish.json()["loras"]], ["drama_actor"])

        # 2) Path traversal & outside-root rejection
        for bad_path in ("../outside_evil.safetensors", str(self.outside_lora), "/etc/passwd"):
            r_rej = self.client.post(
                "/api/tts/synthesize",
                json={
                    "model": "fish-s2-pro",
                    "voice_id": "fish_local",
                    "text": "测试拦截",
                    "lora_path": bad_path,
                },
            )
            self.assertEqual(r_rej.status_code, 400, f"Expected 400 for {bad_path}, got {r_rej.status_code}")

        # 3) Pass-through on SynthesizeReq (fish-s2-pro, voxcpm2, cosyvoice3-tts)
        wav_44k = _make_wav_bytes(0.8, 44100, 1, 330.0)
        wav_48k = _make_wav_bytes(0.8, 48000, 1, 330.0)
        wav_24k = _make_wav_bytes(0.8, 24000, 1, 330.0)

        fish_mock = MagicMock(return_value=wav_44k)
        vox_mock = MagicMock(return_value=wav_48k)
        cosy_mock = MagicMock(return_value=wav_24k)
        with (
            patch.object(server, "_addon_installed", return_value=True),
            patch.object(server.addon_manager, "is_installed", return_value=True),
            patch.object(server.addon_manager, "synthesize_tts_fish_s2", fish_mock),
            patch.object(server.addon_manager, "synthesize_tts_voxcpm2", vox_mock),
            patch.object(server.addon_manager, "synthesize_tts_cosyvoice3", cosy_mock),
        ):
            r_f = self.client.post(
                "/api/tts/synthesize",
                json={"model": "fish-s2-pro", "voice_id": "fish_local", "text": "鱼声测试", "lora_path": self.fish_lora, "lora_scale": 0.75},
            )
            self.assertEqual(r_f.status_code, 200, r_f.text)
            self.assertEqual(fish_mock.call_args.kwargs["lora_path"], self.fish_lora)
            self.assertAlmostEqual(fish_mock.call_args.kwargs["lora_scale"], 0.75, places=3)

            r_v = self.client.post(
                "/api/tts/synthesize",
                json={"model": "voxcpm2", "voice_id": "voxcpm2_local", "text": "高清测试", "lora_path": self.vox_lora, "lora_scale": 1.1},
            )
            self.assertEqual(r_v.status_code, 200, r_v.text)
            self.assertEqual(vox_mock.call_args.kwargs["lora_path"], self.vox_lora)
            self.assertAlmostEqual(vox_mock.call_args.kwargs["lora_scale"], 1.1, places=3)

            r_c = self.client.post(
                "/api/tts/synthesize",
                json={
                    "model": "cosyvoice3-tts",
                    "voice_id": "cosy_local",
                    "text": "克隆测试",
                    "ref_audio": self.ref_a_url,
                    "lora_path": self.cosy_lora,
                    "lora_scale": 1.3,
                },
            )
            self.assertEqual(r_c.status_code, 200, r_c.text)
            self.assertEqual(cosy_mock.call_args.kwargs["lora_path"], self.cosy_lora)
            self.assertAlmostEqual(cosy_mock.call_args.kwargs["lora_scale"], 1.3, places=3)

        # 4) Pass-through on /api/tts/stream (fish-s2-pro & voxcpm2)
        fish_stream_mock = MagicMock(return_value=iter([_make_pcm_s16le(0.3, 44100, 1)]))
        vox_stream_mock = MagicMock(return_value=iter([_make_pcm_s16le(0.3, 48000, 1)]))
        with (
            patch.object(server, "_addon_installed", return_value=True),
            patch.object(server.addon_manager, "synthesize_tts_fish_s2_stream", fish_stream_mock),
            patch.object(server.addon_manager, "synthesize_tts_voxcpm2_stream", vox_stream_mock),
        ):
            rs_f = self.client.post(
                "/api/tts/stream",
                json={"model": "fish-s2-pro", "voice_id": "fish_local", "text": "流式测试", "lora_path": self.fish_lora, "lora_scale": 0.8},
            )
            self.assertEqual(rs_f.status_code, 200)
            ev_f = _parse_sse_events(rs_f.text)
            self.assertTrue(any(k == "done" for k, _ in ev_f))
            self.assertEqual(fish_stream_mock.call_args.kwargs["lora_path"], self.fish_lora)
            self.assertAlmostEqual(fish_stream_mock.call_args.kwargs["lora_scale"], 0.8, places=3)

            rs_v = self.client.post(
                "/api/tts/stream",
                json={"model": "voxcpm2", "voice_id": "voxcpm2_local", "text": "流式测试", "lora_path": self.vox_lora, "lora_scale": 1.25},
            )
            self.assertEqual(rs_v.status_code, 200)
            ev_v = _parse_sse_events(rs_v.text)
            self.assertTrue(any(k == "done" for k, _ in ev_v))
            self.assertEqual(vox_stream_mock.call_args.kwargs["lora_path"], self.vox_lora)
            self.assertAlmostEqual(vox_stream_mock.call_args.kwargs["lora_scale"], 1.25, places=3)

        # 5) Pass-through on /api/audio/transcribe (qwen3_asr)
        asr_mock = MagicMock(return_value={"text": "识别完成", "words": [], "sample_rate": 16000})
        with (
            patch.object(server.addon_manager, "is_any_asr_installed", return_value=True),
            patch.object(server.addon_manager, "run_qwen3_asr", asr_mock),
        ):
            r_asr = self.client.post(
                "/api/audio/transcribe",
                json={
                    "audio_url": self.ref_a_url,
                    "language_code": "zh-CN",
                    "asr_engine": "qwen3_asr",
                    "lora_path": self.asr_lora,
                    "lora_scale": 0.95,
                },
            )
        self.assertEqual(r_asr.status_code, 200, r_asr.text)
        self.assertEqual(r_asr.json()["ref_text"], "识别完成")
        self.assertEqual(asr_mock.call_args.kwargs["lora_path"], self.asr_lora)
        self.assertAlmostEqual(asr_mock.call_args.kwargs["lora_scale"], 0.95, places=3)

    # ------------------------------------------------------------------ 7. Compact Agent sync & prompt budget
    def test_agent_tools_backend_sync_and_voice_prompt_budget(self) -> None:
        # Verify voice planner system_prompt stays strictly < 4500 chars
        with tempfile.TemporaryDirectory() as td:
            store = agent_store.AgentStore(Path(td))
            try:
                captured_prompt: dict = {}

                def fake_llm(user_prompt, system_prompt, llm_config=None, json_schema=None, max_tokens=None):
                    captured_prompt["system_prompt"] = system_prompt
                    return {"thought": "ok", "tool": None, "arguments": {}, "final": {"message": "ok", "summary": "ok"}}

                rt = agent_runtime.AgentRuntime(store, llm_call=fake_llm)
                run = rt.run_sync(
                    command="帮我做匿名换声",
                    profile="voice",
                    context={},
                    llm_config={"provider": "local_llm"},
                    timeout=5.0,
                )
                self.assertEqual(run["status"], "completed")
                self.assertLess(len(captured_prompt["system_prompt"]), 4500)
            finally:
                store.close()

        # Verify agent_tools -> SonoraAgentBackend forwarding for VC (seed_vc/vevo2), Fish S2 single_pass_dialogue,
        # mossformer2_se_48k pre-clean, and ace_music_f16
        backend = agent_server_backend.SonoraAgentBackend(server)
        wav_44k = _make_wav_bytes(1.0, 44100, 1, 330.0)
        wav_48k = _make_wav_bytes(1.0, 48000, 2, 330.0)

        with tempfile.TemporaryDirectory() as td_tools:
            tool_store = agent_store.AgentStore(Path(td_tools))
            try:
                # (a) SeedVC anonymous voice_convert via tool_voice_convert
                seed_vc_mock = MagicMock(return_value=wav_44k)
                with (
                    patch.object(server, "_addon_installed", side_effect=lambda aid: aid == "seed_vc"),
                    patch.object(server.addon_manager, "run_seed_vc_vc", seed_vc_mock, create=True),
                ):
                    ctx = agent_tools.ToolContext(
                        store=tool_store,
                        run_id="r1",
                        context={"vc_source_url": self.ref_a_url},
                        state={},
                        backend=backend,
                    )
                    res_vc = agent_tools.tool_voice_convert(
                        ctx,
                        {
                            "engine": "seed_vc",
                            "vc_route": "v2_vc",
                            "voice_anonymization": True,
                            "denoise_engine": "mossformer2_se_48k",
                        },
                    )
                self.assertTrue(res_vc["ok"], res_vc)
                self.assertTrue(seed_vc_mock.called)
                self.assertTrue(seed_vc_mock.call_args.kwargs["voice_anonymization"])

                # (b) Fish S2 single_pass_dialogue via tool_synthesize_dialogue
                dlg_mock = MagicMock(return_value=wav_44k)
                with (
                    patch.object(server, "_addon_installed", side_effect=lambda aid: aid == "fish_s2_pro"),
                    patch.object(server.addon_manager, "synthesize_dialogue_fish_s2", dlg_mock, create=True),
                ):
                    ctx_d = agent_tools.ToolContext(
                        store=tool_store,
                        run_id="r2",
                        context={},
                        state={},
                        backend=backend,
                    )
                    res_d = agent_tools.tool_synthesize_dialogue(
                        ctx_d,
                        {
                            "model": "fish-s2-pro",
                            "single_pass_dialogue": True,
                            "turns": [
                                {"speaker": "甲", "voice_id": "fish_a", "text": "你好", "ref_audio": self.ref_a_url, "ref_text": "甲原话"},
                                {"speaker": "乙", "voice_id": "fish_b", "text": "你好呀", "ref_audio": self.ref_b_url, "ref_text": "乙原话"},
                            ],
                        },
                    )
                self.assertTrue(res_d["ok"], res_d)
                self.assertTrue(dlg_mock.called)

                # (c) MossFormer2 pre-clean via tool_clone_voice
                mf2_mock = MagicMock(return_value=_make_wav_bytes(1.0, 48000, 1, 330.0))
                with (
                    patch.object(server, "_addon_installed", side_effect=lambda aid: aid == "mossformer2_se_48k"),
                    patch.object(server.addon_manager, "run_mossformer2_enhance", mf2_mock),
                    patch.object(server, "breeze_tts_call", return_value=_make_wav_bytes(1.0, 24000, 1, 330.0)),
                ):
                    ctx_c = agent_tools.ToolContext(
                        store=tool_store,
                        run_id="r3",
                        context={"voice_model": "breeze-tts-2"},
                        state={},
                        backend=backend,
                    )
                    res_c = agent_tools.tool_clone_voice(
                        ctx_c,
                        {
                            "source_audio_url": self.ref_a_url,
                            "display_name": "Agent Clone",
                            "ref_text": "克隆参考文本",
                            "denoise_engine": "mossformer2_se_48k",
                        },
                    )
                self.assertTrue(res_c["ok"], res_c)
                self.assertTrue(mf2_mock.called)

                # (d) ace_music_f16 via tool_generate_song
                ace_music_mock = MagicMock(return_value=(wav_48k, 48000))
                with (
                    patch.object(server, "_addon_installed", side_effect=lambda aid: aid == "ace_music_f16"),
                    patch.object(server.addon_manager, "generate_song_ace_music", ace_music_mock),
                ):
                    ctx_s = agent_tools.ToolContext(
                        store=tool_store,
                        run_id="r4",
                        context={},
                        state={},
                        backend=backend,
                    )
                    res_s = agent_tools.tool_generate_song(
                        ctx_s,
                        {
                            "model_id": "ace_music_f16",
                            "style_prompt": "dreamy synthwave",
                            "lyrics": "霓虹穿过雨夜",
                            "duration_sec": 30,
                        },
                    )
                self.assertTrue(res_s["ok"], res_s)
                self.assertEqual(ace_music_mock.call_args.kwargs["addon_id"], "ace_music_f16")
            finally:
                tool_store.close()


if __name__ == "__main__":
    unittest.main()
