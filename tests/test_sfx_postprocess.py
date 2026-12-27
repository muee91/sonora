"""Unit tests for deterministic SFX post-FX and cross-board voice+BGM duck-mix."""

from __future__ import annotations

import math
import struct
import tempfile
import unittest
import wave
from pathlib import Path
from unittest import mock

import server
from agent_store import AgentStore
from agent_tools import ToolContext, ToolRegistry
from routes import sfx as sfx_routes


def _write_tone_wav(path: Path, duration: float, freq: float = 440.0, amp: float = 0.25, sr: int = 24000) -> Path:
    n = int(round(duration * sr))
    frames = bytearray()
    for i in range(n):
        sample = int(32767 * amp * math.sin(2.0 * math.pi * freq * i / sr))
        frames.extend(struct.pack("<h", max(-32768, min(32767, sample))))
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(bytes(frames))
    return path


class SfxPostprocessAndDuckMixTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.sfx_dir = self.root / "sfx"
        self.sfx_dir.mkdir(parents=True, exist_ok=True)
        self.voice_wav = _write_tone_wav(self.root / "voice.wav", duration=2.4, freq=260.0, amp=0.35)
        self.bgm_wav = _write_tone_wav(self.root / "bgm.wav", duration=1.5, freq=110.0, amp=0.22)
        self.long_sfx = _write_tone_wav(self.root / "long_sfx.wav", duration=4.0, freq=330.0, amp=0.25)

    def tearDown(self):
        self.tmp.cleanup()

    def _resolve_local(self, url: str) -> Path:
        if "voice" in url:
            return self.voice_wav
        if "bgm" in url:
            return self.bgm_wav
        return self.long_sfx

    def test_postprocess_sfx_trim_fade_filter_reverb_loop(self):
        with (
            mock.patch.object(server, "SFX_DIR", self.sfx_dir),
            mock.patch.object(server, "resolve_local_audio", side_effect=self._resolve_local),
        ):
            req = sfx_routes.SfxPostprocessReq(
                audio_url="/workspace_audio/sfx/long_sfx.wav",
                trim_start_sec=0.5,
                trim_end_sec=3.0,
                fade_in_sec=0.2,
                fade_out_sec=0.4,
                highpass_hz=80.0,
                lowpass_hz=12000.0,
                reverb_preset="garage",
                stereo_width=1.25,
                gain_db=-1.5,
                seamless_loop=True,
                loop_crossfade_ms=150,
                normalize=True,
            )
            res = sfx_routes.api_sfx_postprocess(req)

        self.assertTrue(res["ok"])
        out_name = Path(res["audio_url"]).name
        out_path = self.sfx_dir / out_name
        self.assertTrue(out_path.is_file())
        self.assertTrue(res["loop_crossfade"])
        # Trimmed 2.5s minus ~0.15s equal-power crossfade overlap.
        self.assertGreater(res["duration"], 2.0)
        self.assertLess(res["duration"], 2.8)
        self.assertIn("reverb:garage", res["operations"])
        self.assertIn("highpass 80Hz", res["operations"])

    def test_duck_mix_voice_bgm_loops_short_bgm_and_pads(self):
        with (
            mock.patch.object(server, "SFX_DIR", self.sfx_dir),
            mock.patch.object(server, "resolve_local_audio", side_effect=self._resolve_local),
        ):
            req = sfx_routes.SfxDuckMixReq(
                voice_url="/workspace_audio/takes/voice.wav",
                bgm_url="/workspace_audio/sfx/bgm.wav",
                voice_db=0.0,
                bgm_db=-8.0,
                duck_amount=0.7,
                intro_pad_sec=0.5,
                outro_pad_sec=1.0,
                bgm_fade_in_sec=0.3,
                bgm_fade_out_sec=0.6,
            )
            res = sfx_routes.api_sfx_duck_mix(req)

        self.assertTrue(res["ok"])
        out_path = self.sfx_dir / Path(res["audio_url"]).name
        self.assertTrue(out_path.is_file())
        # 2.4s voice + 0.5s intro + 1.0s outro = 3.9s (even though bgm is only 1.5s).
        self.assertAlmostEqual(res["duration"], 3.9, delta=0.15)

    def test_sfx_agent_tools_postprocess_duck_mix_and_bilingual_search(self):
        store = AgentStore(self.root / "agent")
        reg = ToolRegistry()

        class FakeBackend:
            def __init__(self, out_wav: Path):
                self.out_wav = out_wav
                self.calls = []

            def postprocess_sfx(self, *, payload=None, llm_config=None):
                self.calls.append(("postprocess_sfx", dict(payload or {})))
                return {"ok": True, "audio_url": "/workspace_audio/sfx/pp.wav", "duration": 2.3, "operations": ["trim", "loop"], "loop_crossfade": True}

            def duck_mix_voice_bgm(self, *, payload=None, llm_config=None):
                self.calls.append(("duck_mix_voice_bgm", dict(payload or {})))
                return {"ok": True, "audio_url": "/workspace_audio/sfx/duck.wav", "duration": 3.9, "voice_duration": 2.4}

        backend = FakeBackend(self.long_sfx)
        ctx = ToolContext(
            store=store,
            backend=backend,
            context={
                "focused_sfx_take": {"id": "t2", "audio_url": "/workspace_audio/sfx/focused.wav", "duration": 4.0},
                "active_sfx_url": "/workspace_audio/sfx/focused.wav",
                "latest_voice_take": {"id": "v1", "audio_url": "/workspace_audio/takes/latest_voice.wav", "duration": 2.4},
                "sfx_history": [
                    {"id": "h1", "prompt": "thunderstorm over wet asphalt", "audio_url": "/workspace_audio/sfx/rain.wav", "duration": 8.0, "track_type": "sfx"},
                    {"id": "h2", "prompt": "solo upright felt piano", "audio_url": "/workspace_audio/sfx/piano.wav", "duration": 15.0, "track_type": "music"},
                ],
            },
            state={},
        )

        # Bilingual search: Chinese query finds English-prompted thunder/rain clip.
        s_res = reg.execute("search_sfx_library", {"query": "雷雨"}, ctx)
        self.assertTrue(s_res["ok"])
        self.assertEqual(len(s_res["data"]["matches"]), 1)
        self.assertEqual(s_res["data"]["matches"][0]["id"], "h1")

        # Post-FX uses focused active_sfx_url by default.
        p_res = reg.execute("postprocess_sfx", {"trim_start_sec": 0.5, "seamless_loop": True}, ctx)
        self.assertTrue(p_res["ok"])
        self.assertEqual(backend.calls[0][1]["audio_url"], "/workspace_audio/sfx/focused.wav")
        self.assertTrue(p_res["artifacts"][0]["url"] == "/workspace_audio/sfx/pp.wav")

        # Duck mix pulls latest_voice_take + active_sfx_url automatically.
        d_res = reg.execute("duck_mix_voice_bgm", {"duck_amount": 0.8}, ctx)
        self.assertTrue(d_res["ok"])
        self.assertEqual(backend.calls[1][1]["voice_url"], "/workspace_audio/takes/latest_voice.wav")
        self.assertEqual(backend.calls[1][1]["bgm_url"], "/workspace_audio/sfx/focused.wav")

    def test_auto_sfx_duration_extraction_and_heuristics(self):
        self.assertEqual(sfx_routes._extract_prompt_duration_sec("3秒清脆门铃"), 3.0)
        self.assertEqual(sfx_routes._extract_prompt_duration_sec("12.5s wind whoosh"), 12.5)
        self.assertEqual(sfx_routes._extract_prompt_duration_sec("1.5 min rain bed"), 90.0)
        self.assertIsNone(sfx_routes._extract_prompt_duration_sec("雨夜窗檐滴落声"))

        dur, src = sfx_routes._estimate_auto_sfx_duration("18秒海浪声", "sfx", 380.0, llm_hint=9.0)
        self.assertEqual((dur, src), (18.0, "prompt"))

        dur, src = sfx_routes._estimate_auto_sfx_duration("温柔氛围", "sfx", 380.0, llm_hint=11.5)
        self.assertEqual((dur, src), (11.5, "llm"))

        dur, src = sfx_routes._estimate_auto_sfx_duration("清脆快门声一下", "sfx", 380.0)
        self.assertEqual((dur, src), (3.0, "heuristic"))

        dur, src = sfx_routes._estimate_auto_sfx_duration("京都枯山水庭院细雨环境音", "sfx", 380.0)
        self.assertEqual((dur, src), (15.0, "heuristic"))

        dur, src = sfx_routes._estimate_auto_sfx_duration("90 BPM 钢琴分解和弦", "instrument", 380.0)
        self.assertEqual((dur, src), (12.0, "heuristic"))

        dur, src = sfx_routes._estimate_auto_sfx_duration("深夜播客温暖配乐", "music", 380.0)
        self.assertEqual((dur, src), (45.0, "heuristic"))

    def test_api_sfx_generate_resolves_auto_duration(self):
        fake_mgr = mock.MagicMock()
        fake_mgr.get_active_model_id.return_value = "medium"

        def _fake_generate(**kwargs):
            _write_tone_wav(kwargs["out_path"], duration=0.5)
            return {
                "ok": True,
                "sample_rate": 44100,
                "duration": kwargs["duration"],
                "elapsed_sec": 0.1,
                "seed": 42,
                "steps": 12,
                "cfg_scale": 2.5,
                "effective_prompt": kwargs["prompt"],
                "track_type": kwargs["track_type"],
                "normalized": True,
                "lufs_normalized": True,
            }

        fake_mgr.generate.side_effect = _fake_generate
        with (
            mock.patch.object(server, "SFX_DIR", self.sfx_dir),
            mock.patch.object(server, "sfx_manager", fake_mgr),
            mock.patch.object(sfx_routes, "_sfx_llm_is_available", return_value=False),
        ):
            res = sfx_routes.api_sfx_generate(
                sfx_routes.SfxGenerateReq(prompt="清脆门铃响一声", duration=0.0, track_type="sfx")
            )

        self.assertTrue(res["ok"])
        self.assertTrue(res["auto_duration"])
        self.assertEqual(res["auto_duration_source"], "heuristic")
        self.assertEqual(res["resolved_duration"], 3.0)
        self.assertEqual(fake_mgr.generate.call_args.kwargs["duration"], 3.0)


if __name__ == "__main__":
    unittest.main()
