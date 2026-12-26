import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

import server
from song_projects import FIELDS, router, validate


def _base_project_data():
    data = dict.fromkeys(FIELDS, "")
    data.update(
        composerMode="simple",
        language="zh",
        route="text2music",
        repaintMode="balanced",
        editFade="auto",
        extendGoal="auto",
        durationSec=-1,
        repaintStart=0,
        repaintEnd=5,
        repaintStrength=0.85,
        coverStrength=0.85,
        extendManualOffset=0,
        extendDraftPending=False,
        instrumental=False,
    )
    return data


class AiComposeProducerTests(unittest.TestCase):
    CURRENT = {
        "title": "雨夜车站",
        "style_prompt": "warm indie folk, acoustic guitar",
        "lyrics": "[verse]\n旧主歌第一句\n旧主歌第二句\n[chorus]\n旧副歌第一句\n旧副歌第二句",
        "bpm": 88,
        "keyscale": "G major",
        "timesignature": "4",
        "duration_sec": 210,
        "language": "zh",
    }

    def _post(self, payload, llm_mock):
        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}, clear=False),
            patch.object(server, "call_llm_json", **llm_mock),
        ):
            return TestClient(server.app).post("/api/music/song/ai-compose", json=payload)

    def test_section_rewrite_only_touches_target_and_keeps_meta(self):
        captured = {}

        def fake(prompt, sys_prompt, **kwargs):
            captured["prompt"] = prompt
            captured["sys_prompt"] = sys_prompt
            return {
                "sections": [{"index": 2, "lines": ["新副歌第一句", "新副歌第二句"]}],
                "reply_note": "已只改写副歌",
            }

        r = self._post(
            {
                "idea": "雨夜车站",
                "language": "zh",
                "current": self.CURRENT,
                "instruction": "把副歌歌词改得更有画面感",
                "history": ["加一点木吉他"],
            },
            {"side_effect": fake},
        )
        self.assertEqual(r.status_code, 200, r.text)
        out = r.json()
        self.assertEqual(out["mode"], "section")
        self.assertEqual(out["changed_sections"][0]["index"], 2)
        self.assertIn("[verse]\n旧主歌第一句\n旧主歌第二句", out["lyrics"])
        self.assertIn("[chorus]\n新副歌第一句\n新副歌第二句", out["lyrics"])
        self.assertEqual(out["title"], "雨夜车站")
        self.assertEqual(out["style_prompt"], "warm indie folk, acoustic guitar")
        self.assertEqual(out["bpm"], 88)
        self.assertEqual(out["keyscale"], "G major")
        self.assertEqual(out["duration_sec"], 210)
        self.assertIn("Full current lyrics", captured["prompt"])
        self.assertIn("加一点木吉他", captured["prompt"])
        self.assertIn("旧主歌第一句", captured["prompt"])

    def test_section_rewrite_rejects_changed_non_target_lines_and_returns_502(self):
        # 先验证行级定位：仅改写副歌第 1 句时，第 2 句被改会触发校验并重试后 502
        bad = {
            "sections": [{"index": 2, "lines": ["被改的第1句", "被篡改的第2句"]}],
            "reply_note": "bad",
        }
        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}, clear=False),
            patch.object(server, "call_llm_json", return_value=bad) as mock_llm,
        ):
            r = TestClient(server.app).post(
                "/api/music/song/ai-compose",
                json={
                    "idea": "雨夜车站",
                    "language": "zh",
                    "current": self.CURRENT,
                    "instruction": "只改副歌第1句歌词",
                },
            )
        self.assertEqual(r.status_code, 502, r.text)
        self.assertIn("原稿保持不变", r.json()["detail"])
        self.assertEqual(mock_llm.call_count, 2)

        # 正常整段副歌改写成功；编曲类指令不应误触发局部歌词改写
        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}, clear=False),
            patch.object(
                server,
                "call_llm_json",
                return_value={
                    "title": "雨夜车站",
                    "style_prompt": "warm indie folk, acoustic guitar, cello",
                    "lyrics": self.CURRENT["lyrics"],
                    "bpm": 88,
                    "keyscale": "G major",
                    "timesignature": "4",
                    "duration_sec": 210,
                    "reply_note": "加了大提琴",
                },
            ) as full_mock,
        ):
            ok = TestClient(server.app).post(
                "/api/music/song/ai-compose",
                json={
                    "idea": "雨夜车站",
                    "language": "zh",
                    "current": self.CURRENT,
                    "instruction": "副歌加点大提琴更有感情",
                },
            )
        self.assertEqual(ok.status_code, 200, ok.text)
        self.assertEqual(ok.json()["mode"], "full")
        self.assertEqual(full_mock.call_count, 1)

    def test_multi_turn_prompt_carries_draft_history_inspiration_and_clamps_duration(self):
        captured = {}

        def fake(prompt, sys_prompt, **kwargs):
            captured["prompt"] = prompt
            return {
                "title": "雨夜车站",
                "style_prompt": "warm indie folk, cello",
                "lyrics": self.CURRENT["lyrics"],
                "bpm": 88,
                "keyscale": "G major",
                "timesignature": "4",
                "duration_sec": 70,  # 与自然估算不同 → 应被尊重而不是被估算值覆盖
            }

        r = self._post(
            {
                "idea": "雨夜车站",
                "language": "zh",
                "current": self.CURRENT,
                "instruction": "把整体速度放慢一点，再加一点弦乐",
                "history": ["副歌改得更热烈", "加点钢琴"],
                "inspiration": {
                    "story": "末班车后独自等雨停",
                    "keywords": "雨夜, 站台, 末班车",
                    "must_include": "末班车",
                    "avoid": "说教",
                    "rhyme": "ang",
                    "reference_lyrics": "雨打在旧站台",
                },
            },
            {"side_effect": fake},
        )
        self.assertEqual(r.status_code, 200, r.text)
        out = r.json()
        self.assertEqual(out["mode"], "full")
        prompt = captured["prompt"]
        self.assertIn("Current lyrics:", prompt)
        self.assertIn("旧副歌第一句", prompt)
        self.assertIn("BPM: 88", prompt)
        self.assertIn("Key: G major", prompt)
        self.assertIn("Duration: 210s", prompt)
        self.assertIn("副歌改得更热烈", prompt)
        self.assertIn("Inspiration notes from the user", prompt)
        self.assertIn("MUST naturally include these words", prompt)
        self.assertIn("MUST NOT use these words", prompt)
        self.assertIn("雨打在旧站台", prompt)
        self.assertIn("Refinement instruction", prompt)
        est = server._estimate_natural_song_duration_sec(
            out["lyrics"], bpm=out["bpm"], instrumental=False, style_prompt=out["style_prompt"], max_dur_sec=360
        )
        self.assertEqual(
            out["duration_sec"],
            server._clamp_composed_duration(70, est, max_dur_sec=360, instrumental=False),
        )
        self.assertEqual(out["duration_sec"], 54)
        self.assertNotEqual(out["duration_sec"], est)

    def test_clamp_duration_helper(self):
        # 人声：尊重 LLM 估计但限制在估算值的 0.75x-1.35x
        self.assertEqual(server._clamp_composed_duration(180, 200, max_dur_sec=360, instrumental=False), 180)
        self.assertEqual(server._clamp_composed_duration(60, 200, max_dur_sec=360, instrumental=False), 150)
        self.assertEqual(server._clamp_composed_duration(350, 200, max_dur_sec=360, instrumental=False), 270)
        # 纯音乐：180 占位值回退 est；其余 0.6x-1.5x
        self.assertEqual(server._clamp_composed_duration(180, 120, max_dur_sec=360, instrumental=True), 120)
        self.assertEqual(server._clamp_composed_duration(60, 120, max_dur_sec=360, instrumental=True), 72)

    def test_inspiration_limits_and_idea_length(self):
        r = TestClient(server.app).post(
            "/api/music/song/ai-compose",
            json={"idea": "雨" * 4001, "language": "zh"},
        )
        self.assertEqual(r.status_code, 422)

        captured = {}

        def fake(prompt, sys_prompt, **kwargs):
            captured["prompt"] = prompt
            return {
                "title": "长夜",
                "style_prompt": "warm ballad",
                "lyrics": "[verse]\n晚风轻轻吹\n[outro]\n晚安",
                "bpm": 84,
                "keyscale": "C major",
                "timesignature": "4",
                "duration_sec": 120,
            }

        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}, clear=False),
            patch.object(server, "call_llm_json", side_effect=fake),
        ):
            ok = TestClient(server.app).post(
                "/api/music/song/ai-compose",
                json={
                    "idea": "写一首雨夜长歌" + "很" * 1990,
                    "language": "zh",
                    "inspiration": {"story": "长" * 2000, "keywords": "k" * 1500},
                },
            )
        self.assertEqual(ok.status_code, 200, ok.text)
        self.assertIn("Inspiration notes from the user", captured["prompt"])


class AgentPlanMultiStepTests(unittest.TestCase):
    def test_rule_generate_expands_to_compose_generate_evaluate_when_llm_ready(self):
        with patch.object(server.local_llm_manager, "is_installed", return_value=True):
            r = TestClient(server.app).post(
                "/api/music/agent/plan",
                json={
                    "command": "写一首关于雨夜车站的民谣",
                    "llm_provider": "local_llm",
                    "draft": {
                        "title": "旧草稿",
                        "style_prompt": "indie folk",
                        "lyrics": "[verse]\n旧词一句\n[chorus]\n旧副歌",
                        "bpm": 90,
                        "keyscale": "G major",
                        "duration_sec": 180,
                    },
                },
            )
        self.assertEqual(r.status_code, 200, r.text)
        out = r.json()
        self.assertEqual(out["action"], "generate_song")
        steps = out["steps"]
        self.assertEqual([s["action"] for s in steps], ["compose_song", "generate_song", "evaluate_song"])
        self.assertTrue(all(s.get("label_zh") for s in steps))
        self.assertTrue(steps[0]["params"].get("idea"))
        self.assertTrue(steps[1]["params"].get("compose"))
        # 多步计划 ready 由各步共同决定
        self.assertIn("多步执行", out["summary_zh"])

    def test_evaluate_route_and_existing_song_id(self):
        client = TestClient(server.app)
        r = client.post(
            "/api/music/agent/plan",
            json={
                "command": "帮我自检一下这首歌有没有漏词",
                "active_song_id": "song-1",
                "songs": [
                    {"id": "song-1", "title": "雨夜车站", "duration": 200, "instrumental": False, "has_abc": False}
                ],
            },
        )
        self.assertEqual(r.status_code, 200, r.text)
        out = r.json()
        self.assertEqual(out["action"], "evaluate_song")
        self.assertEqual(out["target_song_id"], "song-1")
        self.assertEqual(len(out.get("steps") or []), 1)


class AlignLowMatchTests(unittest.TestCase):
    def test_low_match_returns_actual_matched_lines(self):
        lyrics = "\n".join([f"第一行歌词{i}abc" for i in range(6)])
        with (
            patch.object(server, "_select_installed_vocal_separator", return_value=None),
            patch.object(server.addon_manager, "is_any_asr_installed", return_value=True),
            patch.object(server.addon_manager, "is_qwen3_forced_aligner_installed", return_value=False),
            patch.object(server.addon_manager, "is_busy", return_value=False),
            patch.object(
                server.addon_manager,
                "run_qwen3_asr",
                return_value={"words": [{"word": "完全无关", "start": 1.0, "end": 1.5}], "sample_rate": 16000},
            ),
        ):
            r = TestClient(server.app).post(
                "/api/music/song/align-lyrics",
                json={
                    "audio_url": "/demo_audio/casting/v01.wav",
                    "lyrics": lyrics,
                    "language": "zh",
                    "duration": 40.0,
                },
            )
        self.assertEqual(r.status_code, 200, r.text)
        out = r.json()
        self.assertEqual(out["mode"], "estimated")
        self.assertEqual(out["fallback_reason"], "low_match")
        self.assertEqual(out["total_lines"], 6)
        self.assertEqual(out["matched_lines"], 0)
        self.assertEqual(len(out["timings"]), 6)

    def test_windowed_forced_align_clamps_to_probed_duration_and_handles_clip_failures(self):
        import wave

        lyrics = "\n".join([f"第一行歌词{i}abc" for i in range(6)])
        seen_clip_durations = []

        def fake_fa_fail(clips, language="zh-CN", timeout=90):
            for clip_wav, _text in clips:
                with wave.open(str(clip_wav), "rb") as wf:
                    seen_clip_durations.append(wf.getnframes() / float(wf.getframerate() or 16000))
            return [None for _ in clips]

        with (
            patch.object(server, "_select_installed_vocal_separator", return_value=None),
            patch.object(server.addon_manager, "is_any_asr_installed", return_value=True),
            patch.object(server.addon_manager, "is_qwen3_forced_aligner_installed", return_value=True),
            patch.object(server.addon_manager, "is_busy", return_value=False),
            patch.object(
                server.addon_manager,
                "run_qwen3_asr",
                return_value={"words": [{"word": "完全无关", "start": 1.0, "end": 1.5}], "sample_rate": 16000},
            ),
            patch.object(server.addon_manager, "run_qwen3_forced_align_clips", side_effect=fake_fa_fail),
        ):
            r = TestClient(server.app).post(
                "/api/music/song/align-lyrics",
                json={
                    "audio_url": "/demo_audio/casting/v01.wav",
                    "lyrics": lyrics,
                    "language": "zh",
                    "duration": 40.0,
                },
            )
        self.assertEqual(r.status_code, 200, r.text)
        out = r.json()
        # Clamped to actual v01.wav duration (~17.72s <= 24s), so only 1 valid non-empty clip is sliced.
        self.assertEqual(len(seen_clip_durations), 1)
        self.assertGreaterEqual(seen_clip_durations[0], 0.1)
        self.assertLessEqual(seen_clip_durations[0], 18.5)
        self.assertEqual(out["mode"], "estimated")
        self.assertEqual(out["fallback_reason"], "low_match")

    def test_windowed_forced_align_partial_clip_failure_falls_back_to_estimated(self):
        import io
        import wave

        lyrics = "\n".join([f"第一行歌词{i}" for i in range(6)])
        # Build a valid 1.0s 16kHz mono PCM WAV for fake FFmpeg slices
        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(16000)
            wf.writeframes(b"\x00\x00" * 16000)
        valid_wav = buf.getvalue()

        def fake_fa_partial(clips, language="zh-CN", timeout=90):
            # Chunk 0 aligns its 3 lines; chunk 1 fails (None, e.g. HTTP 500)
            res = []
            for idx, (_clip_wav, clip_text) in enumerate(clips):
                if idx == 0:
                    words = []
                    t = 0.5
                    for ln in clip_text.splitlines():
                        for ch in ln:
                            words.append({"word": ch, "start": round(t, 3), "end": round(t + 0.15, 3)})
                            t += 0.2
                        t += 0.8
                    res.append({"words": words, "sample_rate": 16000})
                else:
                    res.append(None)
            return res

        with (
            patch.object(server, "_select_installed_vocal_separator", return_value=None),
            patch.object(server.addon_manager, "is_any_asr_installed", return_value=True),
            patch.object(server.addon_manager, "is_qwen3_forced_aligner_installed", return_value=True),
            patch.object(server.addon_manager, "is_busy", return_value=False),
            patch.object(server, "probe_duration", return_value=40.0),
            patch.object(server, "run_ffmpeg", side_effect=lambda cmd, err_prefix="": server.Path(cmd[-1]).write_bytes(valid_wav)),
            patch.object(
                server.addon_manager,
                "run_qwen3_asr",
                return_value={"words": [{"word": "完全无关", "start": 1.0, "end": 1.5}], "sample_rate": 16000},
            ),
            patch.object(server.addon_manager, "run_qwen3_forced_align_clips", side_effect=fake_fa_partial),
        ):
            r = TestClient(server.app).post(
                "/api/music/song/align-lyrics",
                json={
                    "audio_url": "/demo_audio/casting/v01.wav",
                    "lyrics": lyrics,
                    "language": "zh",
                    "duration": 40.0,
                },
            )
        self.assertEqual(r.status_code, 200, r.text)
        out = r.json()
        self.assertEqual(out["mode"], "estimated")
        self.assertEqual(out["fallback_reason"], "low_match")


class SongProjectProducerSnapshotTests(unittest.TestCase):
    def test_validate_accepts_producer_and_keeps_legacy_valid(self):
        legacy = _base_project_data()
        validate({"time": 1, "data": legacy})
        data = _base_project_data()
        data["producer"] = {
            "messages": [
                {"id": "u-1", "role": "user", "text": "写一首雨夜的民谣"},
                {
                    "id": "a-1",
                    "role": "assistant",
                    "text": "雨夜车站",
                    "plan": {
                        "idea": "写一首雨夜的民谣",
                        "title": "雨夜车站",
                        "stylePrompt": "warm indie folk",
                        "lyrics": "[verse]\n晚风轻轻吹",
                        "bpm": 88,
                        "keyscale": "G major",
                        "timesignature": "4",
                        "durationSec": 200,
                        "language": "zh",
                        "applyMeta": True,
                    },
                },
            ],
            "active": {
                "idea": "写一首雨夜的民谣",
                "title": "雨夜车站",
                "stylePrompt": "warm indie folk",
                "lyrics": "[verse]\n晚风轻轻吹",
                "bpm": 88,
                "keyscale": "G major",
                "timesignature": "4",
                "durationSec": 200,
                "language": "zh",
                "applyMeta": True,
            },
            "history": [
                {
                    "idea": "写一首雨夜的民谣",
                    "title": "雨夜车站",
                    "stylePrompt": "warm indie folk",
                    "lyrics": "[verse]\n晚风轻轻吹",
                    "bpm": 80,
                }
            ],
            "inspiration": {"story": "末班车后等雨停", "keywords": "雨夜,站台"},
        }
        validate({"time": 1, "data": data})

        # 未知字段 / 过长 / 非法类型 都应拒绝
        bad = _base_project_data()
        bad["producer"] = {"messages": "not-a-list"}
        with self.assertRaises(ValueError):
            validate({"time": 1, "data": bad})
        bad2 = _base_project_data()
        bad2["producer"] = {"messages": [], "hack": 1}
        with self.assertRaises(ValueError):
            validate({"time": 1, "data": bad2})
        bad3 = _base_project_data()
        bad3["producer"] = {"messages": [], "inspiration": {"unknown": "x"}}
        with self.assertRaises(ValueError):
            validate({"time": 1, "data": bad3})

    def test_roundtrip_persists_producer_snapshot(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            songs = root / "songs"
            songs.mkdir()
            app = FastAPI()
            app.include_router(router(root, songs))
            client = TestClient(app)
            data = _base_project_data()
            data["producer"] = {
                "messages": [{"id": "u-1", "role": "user", "text": "写一首雨夜的民谣"}],
                "inspiration": {"keywords": "雨夜"},
            }
            version = {"time": 1, "data": data}
            r = client.post("/api/music/projects", json=version)
            self.assertEqual(r.status_code, 200, r.text)
            got = client.get("/api/music/projects").json()
            self.assertEqual(got["projects"][0]["data"]["producer"], data["producer"])


if __name__ == "__main__":
    unittest.main()