"""Comprehensive unit tests for Tier 1-3 server routes and Agent capability sync."""

from __future__ import annotations

import base64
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
    os.path.join(tempfile.mkdtemp(prefix="sonora-enh-routes-remote-"), "remote_state.json"),
)
os.environ.setdefault("BREEZE_PORT", "27868")
os.environ.setdefault("SFX_PORT", "27869")
os.environ.setdefault("AUDIOCPP_ADDON_PORT", "27871")

import agent_profiles
import agent_server_backend
import agent_store
import agent_tools
import server


def _make_pcm_s16le(duration_sec: float = 0.5, sample_rate: int = 24000, channels: int = 1, freq: float = 440.0, amp: float = 0.25) -> bytes:
    n_frames = max(1, int(round(duration_sec * sample_rate)))
    buf = bytearray()
    for i in range(n_frames):
        val = int(round(amp * 32767.0 * math.sin(2.0 * math.pi * freq * i / float(sample_rate))))
        sample = struct.pack("<h", max(-32768, min(32767, val)))
        buf.extend(sample * channels)
    return bytes(buf)


def _make_wav_bytes(duration_sec: float = 0.6, sample_rate: int = 24000, channels: int = 1, freq: float = 440.0, amp: float = 0.25) -> bytes:
    pcm = _make_pcm_s16le(duration_sec=duration_sec, sample_rate=sample_rate, channels=channels, freq=freq, amp=amp)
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
            raw = "\n".join(cur_data)
            payload = json.loads(raw)
            events.append((cur_event or str(payload.get("type") or ""), payload))
            cur_event = ""
            cur_data = []
    if cur_data:
        payload = json.loads("\n".join(cur_data))
        events.append((cur_event or str(payload.get("type") or ""), payload))
    return events


class EnhServerRoutesTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._tmp = tempfile.TemporaryDirectory(prefix="sonora-enh-routes-")
        root = Path(cls._tmp.name)
        work = root / "workspace"
        runtime = root / "runtime"
        cls._orig = (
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
        cls._breeze_ready_patch = patch.object(server, "_breeze_ready_or_raise", return_value=None)
        cls._breeze_ready_patch.start()

        # Seed deterministic valid WAV fixtures inside workspace
        cls.ref_wav_path = server.VOICES_DIR / "fixture_ref.wav"
        cls.ref_wav_path.write_bytes(_make_wav_bytes(1.2, 24000, 1, 330.0))
        cls.ref_wav_url = "/workspace_audio/voices/fixture_ref.wav"

        cls.emo_wav_path = server.VOICES_DIR / "fixture_emo.wav"
        cls.emo_wav_path.write_bytes(_make_wav_bytes(1.0, 24000, 1, 520.0))
        cls.emo_wav_url = "/workspace_audio/voices/fixture_emo.wav"

        cls.song_wav_path = server.SONGS_DIR / "fixture_song.wav"
        cls.song_wav_path.write_bytes(_make_wav_bytes(2.0, 44100, 2, 261.6))
        cls.song_wav_url = "/workspace_audio/songs/fixture_song.wav"

        cls.sfx_src_path = server.SFX_DIR / "fixture_sfx_src.wav"
        cls.sfx_src_path.write_bytes(_make_wav_bytes(2.0, 44100, 2, 220.0))
        cls.sfx_src_url = "/workspace_audio/sfx/fixture_sfx_src.wav"

        cls.client = TestClient(server.app)

    @classmethod
    def tearDownClass(cls) -> None:
        cls._breeze_ready_patch.stop()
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
            server.ENV_FILE,
        ) = cls._orig
        cls._tmp.cleanup()

    def tearDown(self) -> None:
        server._reset_ace_live_preview(active=False)

    # ------------------------------------------------------------------ Tier 1 & 3 Speech
    def test_multi_engine_tts_routes_and_contracts(self) -> None:
        wav_24k = _make_wav_bytes(0.8, 24000, 1)
        wav_44k = _make_wav_bytes(0.8, 44100, 1)
        wav_22k = _make_wav_bytes(0.8, 22050, 1)
        wav_48k = _make_wav_bytes(0.8, 48000, 1)

        # 1) Breeze-TTS-2 guidance_scale wired via POST /api/tts alias
        captured_breeze: dict = {}

        def fake_breeze_synth(text, **kwargs):
            captured_breeze["text"] = text
            captured_breeze.update(kwargs)
            return wav_24k

        with patch.object(server.breeze_manager, "synthesize", side_effect=fake_breeze_synth):
            r_b = self.client.post(
                "/api/tts",
                json={
                    "model": "breeze-tts-2",
                    "voice_id": "breeze_local",
                    "text": "今天终于赶上了。",
                    "voice_persona": "沉稳男声",
                    "guidance_scale": 2.1,
                },
            )
        self.assertEqual(r_b.status_code, 200, r_b.text)
        self.assertEqual(r_b.json()["engine"], "breeze-tts-2")
        self.assertEqual(captured_breeze["guidance_scale"], 2.1)

        # 2) Fish Audio S2 Pro with prefer_bf16 & ref_text
        fish_mock = MagicMock(return_value=wav_44k)
        with (
            patch.object(server, "_addon_installed", side_effect=lambda aid: aid in ("fish_s2_pro", "fish_s2_pro_bf16")),
            patch.object(server.addon_manager, "synthesize_tts_fish_s2", fish_mock, create=True),
        ):
            r_f = self.client.post(
                "/api/tts/synthesize",
                json={
                    "model": "fish-s2-pro",
                    "voice_id": "fish_local",
                    "text": "[whisper] 别出声，[sigh] 他们就在门外。",
                    "ref_audio": self.ref_wav_url,
                    "ref_text": "这是参考原话。",
                    "prefer_bf16": True,
                },
            )
        self.assertEqual(r_f.status_code, 200, r_f.text)
        self.assertEqual(r_f.json()["engine"], "fish-s2-pro")
        self.assertTrue(fish_mock.called)
        self.assertTrue(fish_mock.call_args.kwargs["prefer_bf16"])
        self.assertEqual(fish_mock.call_args.kwargs["ref_text"], "这是参考原话。")

        # 3) IndexTTS-2.5 requires ref_audio, validates 8D emotion_vector, passes duration_scale
        r_idx_missing = self.client.post(
            "/api/tts/synthesize",
            json={"model": "indextts-2.5", "voice_id": "indextts_local", "text": "测试"},
        )
        self.assertEqual(r_idx_missing.status_code, 400)

        idx_mock = MagicMock(return_value=wav_22k)
        with (
            patch.object(server, "_addon_installed", side_effect=lambda aid: aid == "indextts25"),
            patch.object(server.addon_manager, "synthesize_tts_indextts25", idx_mock, create=True),
        ):
            # Bad 3-element emotion_vector -> 400
            r_bad_vec = self.client.post(
                "/api/tts/synthesize",
                json={
                    "model": "indextts-2.5",
                    "voice_id": "indextts_local",
                    "text": "测试情绪向量",
                    "ref_audio": self.ref_wav_url,
                    "emotion_vector": [0.1, 0.2, 0.3],
                },
            )
            self.assertEqual(r_bad_vec.status_code, 400)

            r_idx = self.client.post(
                "/api/tts/synthesize",
                json={
                    "model": "indextts-2.5",
                    "voice_id": "indextts_local",
                    "text": "这里需要精准卡点。",
                    "ref_audio": self.ref_wav_url,
                    "emotion_audio_url": self.emo_wav_url,
                    "emotion_text": "委屈哽咽",
                    "emotion_vector": [0, 0, 0.8, 0, 0, 0, 0, 0.2],
                    "emotion_alpha": 0.75,
                    "duration_scale": 0.92,
                },
            )
        self.assertEqual(r_idx.status_code, 200, r_idx.text)
        kw = idx_mock.call_args.kwargs
        self.assertEqual(kw["emotion_vector"], "0,0,0.8,0,0,0,0,0.2")
        self.assertEqual(kw["emotion_alpha"], 0.75)
        self.assertEqual(kw["duration_scale"], 0.92)
        self.assertEqual(kw["emotion_audio_path"], self.emo_wav_path.resolve())

        # 4) VoxCPM2 Voice Design + Controllable Clone + Ultimate Clone
        vox_mock = MagicMock(return_value=wav_48k)
        with (
            patch.object(server, "_addon_installed", side_effect=lambda aid: aid == "voxcpm2"),
            patch.object(server.addon_manager, "synthesize_tts_voxcpm2", vox_mock, create=True),
        ):
            r_vdes = self.client.post(
                "/api/voices/design",
                json={
                    "display_name": "夜读女声",
                    "persona": "温柔知性年轻女声，语速偏慢",
                    "sample_text": "今天的故事从这里开始。",
                    "model": "voxcpm2",
                    "guidance_scale": 2.3,
                },
            )
            self.assertEqual(r_vdes.status_code, 200, r_vdes.text)
            vd = r_vdes.json()
            self.assertTrue(vd["local"])
            self.assertEqual(vd["engine"], "voxcpm2")
            self.assertEqual(vd["sample_rate"], 48000)
            self.assertEqual(vox_mock.call_args.kwargs["text"], "(温柔知性年轻女声，语速偏慢)今天的故事从这里开始。")
            self.assertEqual(vox_mock.call_args.kwargs["guidance_scale"], 2.3)

            # Ultimate Clone must NOT prepend (style) prefix
            r_ult = self.client.post(
                "/api/tts/synthesize",
                json={
                    "model": "voxcpm2",
                    "voice_id": "voxcpm2_local",
                    "text": "极致克隆延续原声。",
                    "style": "忽略我",
                    "ref_audio": self.ref_wav_url,
                    "ref_text": "这是参考原话。",
                    "ultimate_clone": True,
                },
            )
            self.assertEqual(r_ult.status_code, 200, r_ult.text)
            self.assertEqual(vox_mock.call_args.kwargs["text"], "极致克隆延续原声。")
            self.assertTrue(vox_mock.call_args.kwargs["ultimate_clone"])

    def test_tts_stream_sse_for_streaming_and_fallback_engines(self) -> None:
        # 1) Breeze 24kHz SSE streaming
        pcm_a = _make_pcm_s16le(0.25, 24000, 1, 300.0)
        pcm_b = _make_pcm_s16le(0.25, 24000, 1, 450.0)
        with patch.object(server.breeze_manager, "synthesize_stream", return_value=iter([pcm_a, pcm_b]), create=True):
            r = self.client.post(
                "/api/tts/stream",
                json={
                    "model": "breeze-tts-2",
                    "voice_id": "breeze_local",
                    "text": "流式实时播放测试。",
                    "voice_persona": "温和旁白",
                    "guidance_scale": 1.6,
                },
            )
        self.assertEqual(r.status_code, 200, r.text)
        self.assertIn("text/event-stream", r.headers.get("content-type", ""))
        events = _parse_sse_events(r.text)
        names = [e[0] for e in events]
        self.assertEqual(names, ["meta", "chunk", "chunk", "done"])
        self.assertEqual(events[0][1]["sample_rate"], 24000)
        self.assertEqual(events[0][1]["channels"], 1)
        self.assertEqual(events[0][1]["engine"], "breeze-tts-2")
        self.assertEqual(base64.b64decode(events[1][1]["audio"]), pcm_a)
        done = events[-1][1]
        self.assertTrue(done["audio_url"].startswith("/workspace_audio/takes/take_"))
        self.assertGreater(done["duration"], 0.3)
        self.assertIn("peak_db", done)
        self.assertIn("lufs", done)
        self.assertEqual(done["engine"], "breeze-tts-2")
        self.assertTrue(server.resolve_local_audio(done["audio_url"]).is_file())

        # 2) Fish S2 Pro 44.1kHz SSE streaming
        pcm_44 = _make_pcm_s16le(0.3, 44100, 1, 400.0)
        with (
            patch.object(server, "_addon_installed", side_effect=lambda aid: aid == "fish_s2_pro"),
            patch.object(server.addon_manager, "synthesize_tts_fish_s2_stream", return_value=iter([pcm_44]), create=True),
        ):
            r_f = self.client.post(
                "/api/tts/stream",
                json={"model": "fish-s2-pro", "voice_id": "fish_local", "text": "[sigh] 好久不见。"},
            )
        ev_f = _parse_sse_events(r_f.text)
        self.assertEqual(ev_f[0][1]["sample_rate"], 44100)
        self.assertEqual(ev_f[-1][0], "done")

        # 3) VoxCPM2 48kHz SSE streaming
        pcm_48 = _make_pcm_s16le(0.3, 48000, 1, 420.0)
        with (
            patch.object(server, "_addon_installed", side_effect=lambda aid: aid == "voxcpm2"),
            patch.object(server.addon_manager, "synthesize_tts_voxcpm2_stream", return_value=iter([pcm_48]), create=True),
        ):
            r_v = self.client.post(
                "/api/tts/stream",
                json={"model": "voxcpm2", "voice_id": "voxcpm2_local", "text": "四十八千赫兹高清流式。", "voice_persona": "清亮女声"},
            )
        ev_v = _parse_sse_events(r_v.text)
        self.assertEqual(ev_v[0][1]["sample_rate"], 48000)
        self.assertEqual(ev_v[-1][0], "done")

        # 4) Non-streaming engine (IndexTTS-2.5) falls back cleanly to single-chunk SSE
        wav_22 = _make_wav_bytes(0.5, 22050, 1, 350.0)
        with (
            patch.object(server, "_addon_installed", side_effect=lambda aid: aid == "indextts25"),
            patch.object(server.addon_manager, "synthesize_tts_indextts25", return_value=wav_22, create=True),
        ):
            r_fb = self.client.post(
                "/api/tts/stream",
                json={"model": "indextts-2.5", "voice_id": "indextts_local", "text": "单块回退。", "ref_audio": self.ref_wav_url},
            )
        ev_fb = _parse_sse_events(r_fb.text)
        self.assertEqual([e[0] for e in ev_fb], ["meta", "chunk", "done"])
        self.assertEqual(ev_fb[0][1]["sample_rate"], 22050)
        self.assertEqual(ev_fb[-1][1]["engine"], "indextts-2.5")

    def test_adr_patch_and_breeze_variant(self) -> None:
        # ADR patch with IndexTTS-2.5 duration_scale & emotion_text
        wav_22 = _make_wav_bytes(0.8, 22050, 1, 380.0)
        idx_mock = MagicMock(return_value=wav_22)
        with (
            patch.object(server, "_addon_installed", side_effect=lambda aid: aid == "indextts25"),
            patch.object(server.addon_manager, "synthesize_tts_indextts25", idx_mock, create=True),
        ):
            r_adr = self.client.post(
                "/api/adr/patch",
                json={
                    "session_id": "adr_enh_1",
                    "audio_url": self.ref_wav_url,
                    "segments": [{"start": 0.0, "end": 0.8, "text": "旧台词", "orig_text": "旧台词"}],
                    "target_index": 0,
                    "new_text": "新补录台词",
                    "engine": "breeze_local",
                    "model": "indextts-2.5",
                    "emotion_text": "紧张急促",
                    "duration_scale": 0.88,
                },
            )
        self.assertEqual(r_adr.status_code, 200, r_adr.text)
        self.assertEqual(idx_mock.call_args.kwargs["duration_scale"], 0.88)
        self.assertEqual(idx_mock.call_args.kwargs["emotion_text"], "紧张急促")

        # POST /api/local/breeze/variant
        setter = MagicMock(return_value={"variant": "bf16"})
        with patch.object(server.breeze_manager, "set_model_variant", setter, create=True):
            r_var = self.client.post("/api/local/breeze/variant", json={"variant": "bf16"})
        self.assertEqual(r_var.status_code, 200, r_var.text)
        self.assertEqual(r_var.json()["variant"], "bf16")
        setter.assert_called_once_with("bf16")

    # ------------------------------------------------------------------ Tier 1 ACE Music Live Preview
    def test_ace_music_live_stream_preview_lifecycle(self) -> None:
        # Empty buffer -> 204
        r_empty = self.client.get("/api/music/song/stream-preview")
        self.assertEqual(r_empty.status_code, 204)
        self.assertEqual(r_empty.headers.get("x-sonora-preview-active"), "0")

        chunk_pcm = _make_pcm_s16le(0.5, 48000, 2, 440.0)
        final_wav = _make_wav_bytes(1.0, 48000, 2, 440.0)
        observed_preview: dict = {}

        def fake_ace_music(**kwargs):
            cb = kwargs["on_audio_chunk"]
            cb(chunk_pcm, 0.5)
            # Mid-render: task-status exposes preview_url & preview_seconds, preview route returns valid RIFF WAV
            ts = self.client.get("/api/local/addons/task-status").json()
            st = self.client.get("/api/local/addons/status").json()
            pv = self.client.get("/api/music/song/stream-preview")
            observed_preview["task_status"] = ts
            observed_preview["addon_status_task"] = st.get("task")
            observed_preview["pv_status"] = pv.status_code
            observed_preview["pv_headers"] = dict(pv.headers)
            observed_preview["pv_bytes"] = pv.content
            return final_wav, 48000

        with (
            patch.object(server.addon_manager, "resolve_effective_song_model", return_value="ace_music"),
            patch.object(server.addon_manager, "generate_song_ace_music", side_effect=fake_ace_music),
        ):
            r_song = self.client.post(
                "/api/music/song",
                json={"style_prompt": "warm acoustic indie pop", "lyrics": "星光照亮夜空", "model_id": "ace_music", "duration_sec": 30},
            )
        self.assertEqual(r_song.status_code, 200, r_song.text)
        self.assertEqual(observed_preview["task_status"]["preview_url"], "/api/music/song/stream-preview")
        self.assertGreaterEqual(observed_preview["task_status"]["preview_seconds"], 0.5)
        self.assertEqual(observed_preview["addon_status_task"]["preview_url"], "/api/music/song/stream-preview")
        self.assertEqual(observed_preview["pv_status"], 200)
        self.assertEqual(observed_preview["pv_headers"].get("x-sonora-preview-active"), "1")
        with wave.open(io.BytesIO(observed_preview["pv_bytes"]), "rb") as wf:
            self.assertEqual(wf.getframerate(), 48000)
            self.assertEqual(wf.getnchannels(), 2)
            self.assertEqual(wf.getsampwidth(), 2)
            self.assertEqual(wf.getnframes(), 24000)

        # After job completes, buffer is reset -> 204
        r_after = self.client.get("/api/music/song/stream-preview")
        self.assertEqual(r_after.status_code, 204)

    # ------------------------------------------------------------------ Tier 1 align-lyrics vocal sep + forced align
    def test_align_lyrics_vocal_separation_and_windowed_forced_align(self) -> None:
        lines = ["第一句星光照亮", "第二句微风吹过", "第三句夜色温柔", "第四句归途安宁"]
        captured_asr_paths: list[Path] = []
        mel_calls = {"n": 0}

        def fake_mel_sep(audio_path: Path, out_dir: Path, ffmpeg_fn=None, timeout=360):
            mel_calls["n"] += 1
            v_p = out_dir / "vocals.wav"
            i_p = out_dir / "instrumental.wav"
            v_p.write_bytes(_make_wav_bytes(2.0, 44100, 2, 300.0))
            i_p.write_bytes(_make_wav_bytes(2.0, 44100, 2, 150.0))
            return {"vocals": v_p, "instrumental": i_p}

        def fake_asr(wav_path: Path, *args, **kwargs):
            captured_asr_paths.append(Path(wav_path))
            # Return very low ASR match (0 matched words) to exercise windowed direct ForcedAligner
            return {"words": [], "sample_rate": 16000}

        def fake_fa(clips, language="zh-CN", timeout=90):
            out = []
            for _clip_path, clip_text in clips:
                words = []
                t = 0.1
                for ln in clip_text.splitlines():
                    for ch in ln:
                        words.append({"word": ch, "start": round(t, 3), "end": round(t + 0.05, 3)})
                        t += 0.06
                out.append({"words": words, "sample_rate": 16000})
            return out

        with (
            patch.object(server.addon_manager, "is_any_asr_installed", return_value=True),
            patch.object(server.addon_manager, "is_qwen3_forced_aligner_installed", return_value=True),
            patch.object(server.addon_manager, "is_busy", return_value=False),
            patch.object(server, "_addon_installed", side_effect=lambda aid: aid == "mel_band_roformer"),
            patch.object(server.addon_manager, "separate_stems_2_mel_band_roformer", side_effect=fake_mel_sep, create=True),
            patch.object(server.addon_manager, "run_qwen3_asr", side_effect=fake_asr),
            patch.object(server.addon_manager, "run_qwen3_forced_align_clips", side_effect=fake_fa),
        ):
            r1 = self.client.post(
                "/api/music/song/align-lyrics",
                json={"audio_url": self.song_wav_url, "lyrics": "\n".join(lines), "language": "zh", "duration": 2.0},
            )
            r2 = self.client.post(
                "/api/music/song/align-lyrics",
                json={"audio_url": self.song_wav_url, "lyrics": "\n".join(lines), "language": "zh", "duration": 2.0},
            )

        self.assertEqual(r1.status_code, 200, r1.text)
        d1 = r1.json()
        self.assertTrue(d1["vocals_separated"])
        self.assertEqual(d1["separator_model"], "mel_band_roformer")
        self.assertEqual(d1["mode"], "forced_align")
        self.assertEqual(d1["matched_lines"], 4)
        self.assertEqual(mel_calls["n"], 1)  # Second call hit .stem_cache!
        self.assertTrue(all(p.name == "vocals.wav" and ".stem_cache" in str(p) for p in captured_asr_paths))
        self.assertEqual(r2.json()["matched_lines"], 4)

    # ------------------------------------------------------------------ Tier 1 Stable Audio 3 Inpaint + Auto-Translate
    def test_sfx_auto_translate_default_and_audio_conditioned_inpaint(self) -> None:
        # 1) Default auto_translate=None translates CJK when LLM ready, respects explicit False
        with (
            patch.object(server.local_llm_manager, "is_installed", return_value=True),
            patch.object(server, "call_llm_json", return_value={"english_prompt": "heavy rain on glass window"}) as llm_mock,
        ):
            en, tr, note = server._translate_sfx_prompt_if_needed("窗外大雨", None, None, "sfx")
            self.assertTrue(tr)
            self.assertEqual(en, "heavy rain on glass window")
            self.assertEqual(note, "")
            self.assertEqual(llm_mock.call_count, 1)

            raw_keep, tr_false, _ = server._translate_sfx_prompt_if_needed("窗外大雨", False, None, "sfx")
            self.assertFalse(tr_false)
            self.assertEqual(raw_keep, "窗外大雨")
            self.assertEqual(llm_mock.call_count, 1)

        # 2) Inpaint mask validation rejects bad bounds (start >= end, negative, count mismatch)
        for bad_payload in (
            {"prompt": "fill", "source_audio_url": self.sfx_src_url, "audio_input_kind": "inpaint_audio", "inpaint_mask_start_sec": "1.5", "inpaint_mask_end_sec": "1.0"},
            {"prompt": "fill", "source_audio_url": self.sfx_src_url, "audio_input_kind": "inpaint_audio", "inpaint_mask_start_sec": "-0.5", "inpaint_mask_end_sec": "1.0"},
            {"prompt": "fill", "source_audio_url": self.sfx_src_url, "audio_input_kind": "inpaint_audio", "inpaint_mask_start_sec": "0.5,1.0", "inpaint_mask_end_sec": "0.8"},
            {"prompt": "fill", "source_audio_url": self.sfx_src_url, "audio_input_kind": "inpaint_audio"},
        ):
            r_bad = self.client.post("/api/sfx/generate", json=bad_payload)
            self.assertEqual(r_bad.status_code, 400, f"Expected 400 for {bad_payload}, got {r_bad.status_code}")

        # 3) Path traversal rejected with 403
        r_trav = self.client.post(
            "/api/sfx/generate",
            json={"prompt": "fill", "source_audio_url": "/workspace_audio/sfx/../../etc/passwd", "audio_input_kind": "init_audio"},
        )
        self.assertEqual(r_trav.status_code, 403)

        # 4) Valid inpaint_audio routes through addon_manager.generate_stable_audio_gguf with crossfade
        fake_gguf = server.WORK_DIR / "fake_sa3.gguf"
        fake_gguf.write_bytes(b"GGUF" + b"\x00" * 64)
        gen_wav = _make_wav_bytes(2.0, 44100, 2, 660.0)
        gguf_mock = MagicMock(return_value=(gen_wav, 44100))
        with (
            patch.object(server, "_resolve_stable_audio_gguf_path", return_value=fake_gguf),
            patch.object(server.addon_manager, "generate_stable_audio_gguf", gguf_mock),
        ):
            r_ok = self.client.post(
                "/api/sfx/generate",
                json={
                    "prompt": "warm synth riser",
                    "duration": 2.0,
                    "track_type": "music",
                    "source_audio_url": self.sfx_src_url,
                    "audio_input_kind": "inpaint_audio",
                    "inpaint_mask_start_sec": "0.5",
                    "inpaint_mask_end_sec": "1.2",
                    "normalize": False,
                },
            )
        self.assertEqual(r_ok.status_code, 200, r_ok.text)
        body = r_ok.json()
        self.assertEqual(body["audio_input_kind"], "inpaint_audio")
        self.assertEqual(body["backend"], "audiocpp_gguf")
        self.assertTrue(body["unmasked_crossfaded"])
        self.assertEqual(gguf_mock.call_args.kwargs["audio_input_kind"], "inpaint_audio")
        self.assertEqual(gguf_mock.call_args.kwargs["inpaint_mask_start_sec"], "0.5")
        self.assertEqual(gguf_mock.call_args.kwargs["inpaint_mask_end_sec"], "1.2")

    # ------------------------------------------------------------------ Tier 2 MossFormer2, Mel-Band & LLM Tiers
    def test_mossformer2_isolate_mel_band_and_llm_tiers(self) -> None:
        wav_48 = _make_wav_bytes(0.8, 48000, 1, 300.0)
        mf2_mock = MagicMock(return_value=wav_48)
        with (
            patch.object(server, "_addon_installed", side_effect=lambda aid: aid in ("mossformer2_se_48k", "mossformer2_sr_48k")),
            patch.object(server.addon_manager, "run_mossformer2_enhance", mf2_mock, create=True),
        ):
            r_se = self.client.post(
                "/api/audio/isolate",
                json={"audio_url": self.ref_wav_url, "engine": "mossformer2_se_48k"},
            )
            self.assertEqual(r_se.status_code, 200, r_se.text)
            self.assertEqual(r_se.json()["engine"], "mossformer2_se_48k")
            self.assertFalse(mf2_mock.call_args.kwargs["super_res"])

            r_sr = self.client.post(
                "/api/audio/denoise",
                json={"audio_url": self.ref_wav_url, "engine": "mossformer2_sr_48k"},
            )
            self.assertEqual(r_sr.status_code, 200, r_sr.text)
            self.assertEqual(r_sr.json()["engine"], "mossformer2_sr_48k")
            self.assertTrue(mf2_mock.call_args.kwargs["super_res"])

            # Upload variant
            r_up = self.client.post(
                "/api/audio/isolate/upload",
                files={"audio": ("sample.wav", wav_48, "audio/wav")},
                data={"engine": "mossformer2_se_48k"},
            )
            self.assertEqual(r_up.status_code, 200, r_up.text)
            self.assertEqual(r_up.json()["engine"], "mossformer2_se_48k")

        # Mel-Band RoFormer preferred over BS-RoFormer 2-stem in /api/music/song/separate
        def fake_mel_sep(src_path, out_dir, ffmpeg_fn=None):
            out_dir.mkdir(parents=True, exist_ok=True)
            v = out_dir / "vocals.wav"
            i = out_dir / "instrumental.wav"
            v.write_bytes(_make_wav_bytes(1.0, 44100, 2))
            i.write_bytes(_make_wav_bytes(1.0, 44100, 2))
            return {"vocals": v, "instrumental": i}

        with (
            patch.object(server, "_addon_installed", side_effect=lambda aid: aid == "mel_band_roformer"),
            patch.object(server.addon_manager, "separate_stems_2_mel_band_roformer", side_effect=fake_mel_sep, create=True),
        ):
            r_sep = self.client.post("/api/music/song/separate", json={"audio_url": self.song_wav_url, "mode": "2stem"})
        self.assertEqual(r_sep.status_code, 200, r_sep.text)
        self.assertEqual(r_sep.json()["separator_model"], "mel_band_roformer")

        # Local LLM tier install + select-tier
        tier_calls: list[str] = []

        def fake_start_install(tier_id=None):
            tier_calls.append(str(tier_id or ""))
            return {"ok": True}

        set_tier_mock = MagicMock(return_value={"active_tier": "qwen3.5-9b-ud-q6"})
        with (
            patch.object(server.local_llm_manager, "start_install", side_effect=fake_start_install),
            patch.object(server.local_llm_manager, "set_active_tier", set_tier_mock, create=True),
        ):
            r_inst = self.client.post("/api/local/llm/install", json={"tier_id": "qwen3.5-9b-ud-q6"})
            self.assertEqual(r_inst.status_code, 200, r_inst.text)
            self.assertEqual(tier_calls[-1], "qwen3.5-9b-ud-q6")

            r_inst_empty = self.client.post("/api/local/llm/install")
            self.assertEqual(r_inst_empty.status_code, 200, r_inst_empty.text)
            self.assertEqual(tier_calls[-1], "")

            r_sel = self.client.post("/api/local/llm/select-tier", json={"tier_id": "qwen3.5-9b-ud-q6"})
            self.assertEqual(r_sel.status_code, 200, r_sel.text)
            self.assertEqual(r_sel.json()["active_tier"], "qwen3.5-9b-ud-q6")
            set_tier_mock.assert_called_once_with("qwen3.5-9b-ud-q6")

    # ------------------------------------------------------------------ Tier 3 Vevo2, SeedVC, SVS, MuScriptor, Beat This!
    def test_vevo2_seedvc_svs_muscriptor_and_beat_this(self) -> None:
        wav_24 = _make_wav_bytes(1.2, 24000, 1, 320.0)
        wav_44_st = _make_wav_bytes(1.2, 44100, 2, 220.0)

        def fake_mel_sep(src_path, out_dir, ffmpeg_fn=None, timeout=360):
            out_dir.mkdir(parents=True, exist_ok=True)
            v = out_dir / "vocals.wav"
            i = out_dir / "instrumental.wav"
            v.write_bytes(wav_44_st)
            i.write_bytes(wav_44_st)
            return {"vocals": v, "instrumental": i}

        vevo_mock = MagicMock(return_value=wav_24)
        seedvc_mock = MagicMock(return_value=wav_44_st)
        with (
            patch.object(server, "_addon_installed", side_effect=lambda aid: aid in ("vevo2", "seed_vc", "mel_band_roformer")),
            patch.object(server.addon_manager, "separate_stems_2_mel_band_roformer", side_effect=fake_mel_sep, create=True),
            patch.object(server.addon_manager, "run_vevo2_singing", vevo_mock, create=True),
            patch.object(server.addon_manager, "run_seed_vc_svc", seedvc_mock, create=True),
        ):
            r_vevo = self.client.post(
                "/api/music/cover",
                data={
                    "source_audio_url": self.song_wav_url,
                    "target_voice_audio_url": self.ref_wav_url,
                    "engine": "vevo2",
                    "style_ref_url": self.emo_wav_url,
                    "vevo2_route": "singing_style_conversion",
                    "use_prosody_code": "true",
                    "source_shift_steps": "2",
                },
            )
            self.assertEqual(r_vevo.status_code, 200, r_vevo.text)
            dv = r_vevo.json()
            self.assertEqual(dv["engine"], "vevo2")
            self.assertEqual(dv["vevo2_route"], "singing_style_conversion")
            self.assertTrue(dv["separated"])
            self.assertEqual(vevo_mock.call_args.kwargs["source_shift_steps"], 2)
            self.assertEqual(vevo_mock.call_args.kwargs["style_ref_path"], self.emo_wav_path.resolve())

            r_svc = self.client.post(
                "/api/music/cover",
                data={
                    "source_audio_url": self.song_wav_url,
                    "target_voice_audio_url": self.ref_wav_url,
                    "engine": "seed_vc",
                    "pitch_shift": "-2",
                },
            )
            self.assertEqual(r_svc.status_code, 200, r_svc.text)
            self.assertEqual(r_svc.json()["engine"], "seed_vc")
            self.assertEqual(seedvc_mock.call_args.kwargs["pitch_shift"], -2)

        # SoulX-Singer SVS with ABC score & ROSVOT
        captured_meta: dict = {}

        def fake_svs(**kwargs):
            captured_meta["ref"] = json.loads(Path(kwargs["reference_metadata_path"]).read_text(encoding="utf-8"))
            captured_meta["target"] = json.loads(Path(kwargs["target_metadata_path"]).read_text(encoding="utf-8"))
            return wav_24

        rosvot_mock = MagicMock(return_value={"notes": [{"pitch": 60, "start": 0.1, "end": 0.5}, {"pitch": 64, "start": 0.5, "end": 1.0}]})
        with (
            patch.object(server, "_addon_installed", side_effect=lambda aid: aid in ("soulx_singer_svs", "rosvot")),
            patch.object(server.addon_manager, "extract_notes_rosvot", rosvot_mock, create=True),
            patch.object(server.addon_manager, "synthesize_singing_soulx_svs", side_effect=fake_svs, create=True),
        ):
            r_svs = self.client.post(
                "/api/music/singing/svs",
                json={
                    "voice_ref_url": self.ref_wav_url,
                    "lyrics": "星光照亮夜空",
                    "abc_score": "X:1\nQ:1/4=120\nL:1/4\nK:C\nC D E F | G A z2 |",
                    "pitch_shift": 2,
                    "guidance_scale": 3.0,
                    "num_steps": 24,
                    "seed": 42,
                },
            )
        self.assertEqual(r_svs.status_code, 200, r_svs.text)
        d_svs = r_svs.json()
        self.assertTrue(d_svs["audio_url"].startswith("/workspace_audio/songs/svs_"))
        self.assertEqual(d_svs["note_count"], 6)
        self.assertIn("note_pitch", captured_meta["target"][0])
        self.assertIn("60 62 64 65 67 69 0", captured_meta["target"][0]["note_pitch"])

        # MuScriptor Polyphonic MIDI
        fake_midi = b"MThd\x00\x00\x00\x06\x00\x01\x00\x01\x01\xe0MTrk\x00\x00\x00\x04\x00\xff/\x00"
        mus_mock = MagicMock(return_value={"midi_bytes": fake_midi, "notes_json": '[{"pitch":60}]', "model_id": "muscriptor_large"})
        with (
            patch.object(server, "_addon_installed", side_effect=lambda aid: aid == "muscriptor_large"),
            patch.object(server.addon_manager, "transcribe_midi_muscriptor", mus_mock, create=True),
        ):
            r_mid = self.client.post(
                "/api/music/score/transcribe-midi",
                json={"audio_url": self.song_wav_url, "instruments": "acoustic_piano", "model_id": "muscriptor_large"},
            )
        self.assertEqual(r_mid.status_code, 200, r_mid.text)
        dm = r_mid.json()
        self.assertTrue(dm["midi_url"].startswith("/workspace_audio/songs/midi_"))
        self.assertTrue(dm["midi_url"].endswith(".mid"))
        self.assertEqual(dm["notes_json"], '[{"pitch":60}]')
        self.assertEqual(server.resolve_local_audio(dm["midi_url"]).read_bytes(), fake_midi)

        # Beat This! status, install, cancel, delete, analyze-beats
        fake_bt = MagicMock()
        fake_bt.get_status.return_value = {"installed": True, "ready": True, "installing": False}
        fake_bt.start_install.return_value = None
        fake_bt.cancel_install.return_value = {"cancelled": True}
        fake_bt.is_busy.return_value = False
        fake_bt.delete_model.return_value = {"installed": False, "ready": False, "installing": False}
        fake_bt.analyze_beats.return_value = {"beats": [0.5, 1.0, 1.5, 2.0], "downbeats": [0.5, 2.0], "bpm": 120.0, "meter": 3}
        with patch.object(server, "beat_tracker_manager", fake_bt):
            self.assertTrue(self.client.get("/api/local/beats/status").json()["ready"])
            self.assertEqual(self.client.post("/api/local/beats/install").status_code, 200)
            self.assertTrue(self.client.post("/api/local/beats/cancel").json()["cancelled"])
            r_bt = self.client.post("/api/music/analyze-beats", json={"audio_url": self.song_wav_url})
            r_del = self.client.delete("/api/local/beats")
            self.assertEqual(r_del.status_code, 200)
            self.assertFalse(r_del.json()["installed"])
            fake_bt.delete_model.assert_called_once()
            fake_bt.is_busy.return_value = True
            self.assertEqual(self.client.delete("/api/local/beats").status_code, 409)
        self.assertEqual(r_bt.status_code, 200, r_bt.text)
        dbt = r_bt.json()
        self.assertEqual(dbt["beats"], [0.5, 1.0, 1.5, 2.0])
        self.assertEqual(dbt["downbeats"], [0.5, 2.0])
        self.assertEqual(dbt["bpm"], 120.0)
        self.assertEqual(dbt["meter"], 3)

    # ------------------------------------------------------------------ Agent Capability Sync
    def test_agent_profiles_tools_and_backend_sync(self) -> None:
        # Profiles mention new engines without changing tool counts
        self.assertIn("fish-s2-pro", agent_profiles.AGENT_PROFILES["voice"]["system_prompt"])
        self.assertIn("indextts-2.5", agent_profiles.AGENT_PROFILES["voice"]["system_prompt"])
        self.assertIn("voxcpm2", agent_profiles.AGENT_PROFILES["voice"]["system_prompt"])
        self.assertIn("mossformer2_se_48k", agent_profiles.AGENT_PROFILES["voice"]["system_prompt"])
        self.assertIn("MuScriptor", agent_profiles.AGENT_PROFILES["song"]["system_prompt"])
        self.assertIn("Beat This!", agent_profiles.AGENT_PROFILES["song"]["system_prompt"])
        self.assertIn("Vevo2", agent_profiles.AGENT_PROFILES["song"]["system_prompt"])
        self.assertIn("inpaint_audio", agent_profiles.AGENT_PROFILES["sfx"]["system_prompt"])

        # SonoraAgentBackend.engine_status exposes all new voice engines & beat_tracker_ready
        backend = agent_server_backend.SonoraAgentBackend(server)
        st = backend.engine_status()
        ve_ids = {v["id"] for v in st["voice_engines"]}
        self.assertTrue({"breeze-tts-2", "cosyvoice3-tts", "fish-s2-pro", "indextts-2.5", "voxcpm2"}.issubset(ve_ids))
        self.assertIn("beat_tracker_ready", st)

        # Agent tools accept fish-s2-pro / indextts-2.5 / voxcpm2 and forward SFX inpaint args
        with tempfile.TemporaryDirectory() as td:
            store = agent_store.AgentStore(Path(td) / "agent")
            fake_be = MagicMock()
            fake_be.synthesize_voice.return_value = {"ok": True, "audio_url": self.ref_wav_url, "duration": 1.0}
            fake_be.generate_sfx.return_value = {"ok": True, "audio_url": self.sfx_src_url, "duration": 2.0}
            ctx = agent_tools.ToolContext(
                store=store,
                backend=fake_be,
                context={"voice_model": "indextts-2.5", "selected_voice_id": "v1", "voices": [{"id": "v1", "refAudio": self.ref_wav_url}]},
                state={},
            )
            res = agent_tools.tool_synthesize_voice(
                ctx,
                {"text": "精准补录", "emotion_text": "冷静", "emotion_alpha": 0.7, "duration_scale": 0.95},
            )
            self.assertTrue(res["ok"], res)
            sent_p = fake_be.synthesize_voice.call_args.kwargs["payload"]
            self.assertEqual(sent_p["model"], "indextts-2.5")
            self.assertEqual(sent_p["duration_scale"], 0.95)
            self.assertEqual(sent_p["emotion_text"], "冷静")

            sfx_res = agent_tools.tool_generate_sfx(
                ctx,
                {
                    "prompt": "雨声重绘",
                    "source_audio_url": self.sfx_src_url,
                    "audio_input_kind": "inpaint_audio",
                    "inpaint_mask_start_sec": "0.5",
                    "inpaint_mask_end_sec": "1.2",
                },
            )
            self.assertTrue(sfx_res["ok"], sfx_res)
            sfx_p = fake_be.generate_sfx.call_args.kwargs["payload"]
            self.assertEqual(sfx_p["audio_input_kind"], "inpaint_audio")
            self.assertNotIn("auto_translate", sfx_p)


if __name__ == "__main__":
    unittest.main()
