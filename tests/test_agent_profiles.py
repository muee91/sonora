"""Profile-based Producer Agent tests for voice and sfx boards."""

from __future__ import annotations

import math
import struct
import tempfile
import unittest
import wave
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from agent_api import agent_router
from agent_profiles import allowed_tools
from agent_runtime import AgentRuntime
from agent_store import AgentStore
from agent_tools import ToolContext, ToolError, ToolRegistry, _item_sort_ts, tool_evaluate_voice, tool_patch_adr_segment, tool_restore_project_version, tool_save_project_version, tool_synthesize_dialogue, tool_synthesize_voice


def write_wav(path: Path, *, duration: float = 4.0, sample_rate: int = 8000, freq: float = 330.0, amp: float = 0.35, clip: bool = False) -> Path:
    n = int(duration * sample_rate)
    frames = bytearray()
    for i in range(n):
        v = 32767 if clip else int(amp * 32767 * math.sin(2 * math.pi * freq * i / sample_rate))
        frames += struct.pack("<h", v)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(bytes(frames))
    return path


class FakeBoardBackend:
    def __init__(self, voice_wav: Path, sfx_wav: Path):
        self.voice_wav = str(voice_wav)
        self.sfx_wav = str(sfx_wav)
        self.voice_duration = 4.0
        self.sfx_duration = 8.0
        self.voice_calls: list[dict] = []
        self.sfx_calls: list[dict] = []
        self.mix_calls: list[dict] = []
        self.director_calls: list[dict] = []
        self.adr_calls: list[dict] = []
        self.design_calls: list[dict] = []
        self.clone_calls: list[dict] = []
        self.dialogue_calls: list[dict] = []
        self.export_calls: list[dict] = []
        self.remix_calls: list[dict] = []
        self.arena_calls: list[dict] = []
        self.pick_calls: list[dict] = []
        self.delete_calls: list[dict] = []
        self.save_voice_calls: list[dict] = []

    def engine_status(self):
        return {"engines": [], "summary": "fake board backend"}

    def synthesize_voice(self, *, payload=None, llm_config=None, **kwargs):
        self.voice_calls.append(dict(payload or {}))
        return {"ok": True, "audio_url": f"file://{self.voice_wav}", "duration": self.voice_duration, "model": (payload or {}).get("model") or "breeze-tts-2"}

    def voice_convert(self, *, payload=None, llm_config=None, **kwargs):
        self.voice_calls.append({"convert": True, **(payload or {})})
        return {"ok": True, "audio_url": f"file://{self.voice_wav}", "duration": self.voice_duration}

    def generate_sfx(self, *, payload=None, llm_config=None, **kwargs):
        self.sfx_calls.append(dict(payload or {}))
        p = payload or {}
        return {"ok": True, "audio_url": f"file://{self.sfx_wav}", "duration": self.sfx_duration, "model": "stable-audio-3", "effective_prompt": p.get("prompt"), "seed": p.get("seed") or 7}

    def mix_sfx(self, *, payload=None, llm_config=None, **kwargs):
        self.mix_calls.append(dict(payload or {}))
        return {"ok": True, "audio_url": f"file://{self.sfx_wav}", "duration": self.sfx_duration}

    def postprocess_sfx(self, *, payload=None, llm_config=None, **kwargs):
        p = dict(payload or {})
        self.mix_calls.append({"postprocess": True, **p})
        return {"ok": True, "audio_url": f"file://{self.sfx_wav}", "duration": 6.0, "loop_crossfade": bool(p.get("seamless_loop")), "operations": ["trim 1.00s-7.00s", "fade_out 1.50s"]}

    def duck_mix_voice_bgm(self, *, payload=None, llm_config=None, **kwargs):
        p = dict(payload or {})
        self.mix_calls.append({"duck_mix": True, **p})
        return {"ok": True, "audio_url": f"file://{self.sfx_wav}", "duration": 6.6, "voice_duration": 4.0, "duck_amount": p.get("duck_amount", 0.65)}

    def direct_longform_script(self, *, payload=None, llm_config=None, **kwargs):
        self.director_calls.append(dict(payload or {}))
        return {
            "ok": True,
            "plan": {
                "summary": "已编排电影预告节奏",
                "segments": [{"id": "s1", "title": "01", "roleId": "r1", "style": "low dramatic", "text": "夜色降临。", "pauseAfter": 0.6}],
                "fx_patch": {"deessOn": True},
            },
        }

    def patch_adr_segment(self, *, payload=None, llm_config=None, **kwargs):
        self.adr_calls.append(dict(payload or {}))
        p = payload or {}
        return {"ok": True, "stitched_url": f"file://{self.voice_wav}", "duration": self.voice_duration, "segments": p.get("segments") or []}

    def design_voice(self, *, payload=None, llm_config=None, **kwargs):
        self.design_calls.append(dict(payload or {}))
        return {"ok": True, "voice_id": "breeze_design_test", "preview_url": f"file://{self.voice_wav}", "ref_audio": f"file://{self.voice_wav}", "ref_text": "hello", "duration": self.voice_duration, "display_name": (payload or {}).get("display_name") or "Designer", "persona": (payload or {}).get("persona") or "", "local": True}

    def clone_voice(self, *, payload=None, llm_config=None, **kwargs):
        self.clone_calls.append(dict(payload or {}))
        return {"ok": True, "voice_id": "breeze_clone_test", "display_name": (payload or {}).get("display_name") or "Clone", "language_code": (payload or {}).get("language_code") or "zh-CN", "ref_audio": f"file://{self.voice_wav}", "ref_text": "参考台词", "preview_url": f"file://{self.voice_wav}", "duration": self.voice_duration}

    def tts_dialogue(self, *, payload=None, llm_config=None, **kwargs):
        self.dialogue_calls.append(dict(payload or {}))
        return {"ok": True, "mode": "native_multi_speaker", "master_url": f"file://{self.voice_wav}", "duration": self.voice_duration, "segments": [{"id": "turn_1", "audio_url": f"file://{self.voice_wav}", "duration": 2.0}]}

    def remix_voice(self, *, payload=None, llm_config=None, **kwargs):
        p = dict(payload or {})
        self.remix_calls.append(p)
        preview = f"file://{self.voice_wav}"
        if p.get("preview_only"):
            return {"ok": True, "preview_only": True, "audio": preview, "preview_url": preview, "duration": self.voice_duration, "direction": "younger, warmer", "base_voice": p.get("base_voice"), "local": True, "translation_note": ""}
        return {"ok": True, "voice_id": "breeze_remix_test", "preview_url": preview, "audio": preview, "duration": self.voice_duration, "display_name": p.get("display_name") or "Remix", "ref_audio": preview, "ref_text": "试听台词", "persona": f"{p.get('base_persona') or ''}. younger, warmer".strip(), "direction": "younger, warmer", "base_voice": p.get("base_voice"), "local": True, "translation_note": ""}

    def cast_arena(self, *, payload=None, llm_config=None, **kwargs):
        p = dict(payload or {})
        self.arena_calls.append(p)
        preview = f"file://{self.voice_wav}"
        return {
            "ok": True,
            "candidates": [
                {"slot": slot, "angle": angle, "voice_id": f"breeze_arena_{slot}_abc123", "preview_url": preview, "ref_audio": preview, "ref_text": p.get("audition_text") or "", "seed": 100 + i, "duration": self.voice_duration, "persona": f"{p.get('brief') or ''} {angle}", "local": True}
                for i, (slot, angle) in enumerate([("A", "Warm & Natural"), ("B", "Crisp & Youthful"), ("C", "Deep & Restrained"), ("D", "Intimate Storyteller")])
            ],
            "translation_note": "",
        }

    def pick_cast_winner(self, *, payload=None, llm_config=None, **kwargs):
        p = dict(payload or {})
        self.pick_calls.append(p)
        return {"ok": True, "winner_id": p.get("winner_id"), "deleted": len(p.get("reject_ids") or []), "warnings": []}

    def save_voice(self, *, payload=None, llm_config=None, **kwargs):
        p = dict(payload or {})
        self.save_voice_calls.append(p)
        voice = p.get("voice") if isinstance(p.get("voice"), dict) else p
        return {"ok": True, "voice": dict(voice)}

    def delete_voice(self, *, payload=None, llm_config=None, **kwargs):
        p = dict(payload or {})
        self.delete_calls.append(p)
        vid = str(p.get("voice_id") or "")
        return {"ok": True, "deleted_id": vid, "local": not vid.startswith("voice_")}

    def export_voice(self, *, payload=None, llm_config=None, **kwargs):
        self.export_calls.append(dict(payload or {}))
        return {"ok": True, "saved_path": "/tmp/exported_voice.wav", "filename": "exported_voice.wav", "format": (payload or {}).get("format") or "wav"}

    def resolve_audio_path(self, *, audio_url: str = "", llm_config=None, **kwargs):
        if "sfx" in audio_url or "rain" in audio_url:
            return self.sfx_wav
        return self.voice_wav


class ProfileToolTests(unittest.TestCase):
    def test_profiles_filter_tools_and_block_cross_board_calls(self):
        reg = ToolRegistry()
        self.assertEqual(len(reg.specs(allowed=allowed_tools("voice"))), 22)
        self.assertEqual(len(reg.specs(allowed=allowed_tools("sfx"))), 12)
        self.assertEqual(len(reg.specs()), 40)
        self.assertFalse(reg.get("postprocess_sfx").requires_approval)
        self.assertFalse(reg.get("duck_mix_voice_bgm").requires_approval)
        self.assertTrue(reg.get("synthesize_voice").requires_approval)
        self.assertTrue(reg.get("voice_convert").requires_approval)
        self.assertTrue(reg.get("batch_render_longform").requires_approval)
        self.assertTrue(reg.get("patch_adr_segment").requires_approval)
        self.assertTrue(reg.get("remix_voice").requires_approval)
        self.assertTrue(reg.get("cast_arena").requires_approval)
        self.assertTrue(reg.get("pick_cast_winner").requires_approval)
        self.assertTrue(reg.get("delete_voice").requires_approval)
        self.assertFalse(reg.get("direct_longform_script").requires_approval)
        self.assertTrue(reg.get("generate_sfx").requires_approval)
        self.assertFalse(reg.get("evaluate_voice").requires_approval)
        self.assertFalse(reg.get("evaluate_sfx").requires_approval)
        with self.assertRaises(ToolError) as ctx:
            reg.validate_arguments("generate_sfx", {"prompt": "rain"}, allowed=allowed_tools("voice"))
        self.assertEqual(ctx.exception.code, "tool_not_allowed")
        with self.assertRaises(ToolError) as ctx2:
            reg.validate_arguments("synthesize_voice", {"text": "hi"}, allowed=allowed_tools("sfx"))
        self.assertEqual(ctx2.exception.code, "tool_not_allowed")


class BoardRuntimeTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.store = AgentStore(self.dir / "agent")
        self.voice_wav = write_wav(self.dir / "voice.wav", duration=4.0)
        self.sfx_wav = write_wav(self.dir / "sfx_rain.wav", duration=8.0)
        self.clipped = write_wav(self.dir / "clip.wav", duration=8.0, clip=True)
        self.backend = FakeBoardBackend(self.voice_wav, self.sfx_wav)
        self.runtime = AgentRuntime(self.store, max_steps=8, max_tool_retries=1)

    def tearDown(self):
        import time
        time.sleep(0.05)
        try:
            self.tmp.cleanup()
        except OSError:
            pass

    def test_voice_convert_prefers_newer_source_and_selected_target(self):
        reg = ToolRegistry()
        ctx = ToolContext(
            store=self.store,
            backend=self.backend,
            context={
                "vc_source_url": "/workspace_audio/takes/stale_source.wav",
                "vc_history": [{
                    "id": "vc-old",
                    "source_audio_url": "/workspace_audio/takes/old_source.wav",
                    "audio_url": "/workspace_audio/vc/old.wav",
                    "targetVoiceId": "voice_old",
                    "createdAt": "下午4:10",
                }],
                "quick_history": [{
                    "id": "q-new",
                    "audio_url": "/workspace_audio/takes/new_quick.wav",
                    "text": "刚生成的一段",
                    "duration": 3.0,
                    "createdAt": "下午4:20",
                }],
                "selected_voice_id": "voice_new",
                "target_voice_id": "voice_new",
                "voices": [{"id": "voice_new", "name": "新目标", "refAudio": "/tmp/new_target.wav"}],
            },
            state={"last_generation": {"audio_url": "/workspace_audio/takes/run_latest.wav", "route": "tts", "duration": 3.0}},
        )
        res = reg.execute("voice_convert", {}, ctx)
        self.assertTrue(res["ok"], res)
        call = self.backend.voice_calls[-1]
        self.assertEqual(call["source_audio_url"], "/workspace_audio/takes/run_latest.wav")
        self.assertEqual(call["target_voice_id"], "voice_new")

        # Without a run-local generation, the newest red pin history (timestamps) wins over vc_history[0].
        ctx2 = ToolContext(
            store=self.store,
            backend=self.backend,
            context={
                "vc_history": [{
                    "id": "vc-old",
                    "source_audio_url": "/workspace_audio/takes/old_source.wav",
                    "audio_url": "/workspace_audio/vc/old.wav",
                    "createdAt": "下午4:10",
                }],
                "quick_history": [{
                    "id": "q-new",
                    "audio_url": "/workspace_audio/takes/new_quick.wav",
                    "createdAt": "下午4:20",
                }],
                "selected_voice_id": "voice_new",
                "target_voice_id": "voice_new",
                "voices": [{"id": "voice_new", "name": "新目标", "refAudio": "/tmp/new_target.wav"}],
            },
            state={},
        )
        res2 = reg.execute("voice_convert", {}, ctx2)
        self.assertTrue(res2["ok"], res2)
        self.assertEqual(self.backend.voice_calls[-1]["source_audio_url"], "/workspace_audio/takes/new_quick.wav")

    def test_voice_tools_sync_voice_state_for_snapshots(self):
        project = {
            "id": "proj-sync",
            "nameZh": "同步测试",
            "nameEn": "Sync",
            "lang": "zh-CN",
            "type": "narration",
            "cast": [{"roleId": "r1", "roleNameZh": "旁白", "roleNameEn": "Narrator", "voiceId": "breeze_preset_06", "refAudio": "/tmp/v06.wav", "lang": "zh-CN"}],
            "segments": [{"id": "s1", "title": "01", "roleId": "r1", "style": "平静", "text": "旧台词", "pauseAfter": 0.3, "selectedTake": 0, "takes": []}],
        }
        adr_camel = {
            "sessionId": "adr1",
            "origAudioUrl": "/workspace_audio/takes/source.wav",
            "workingAudioUrl": "/workspace_audio/takes/working.wav",
            "patchedAudioUrl": None,
            "duration": 4.0,
            "language": "zh-CN",
            "denoised": False,
            "segments": [{"id": "a1", "index": 0, "start": 0.0, "end": 2.0, "text": "旧台词", "orig_text": "旧台词", "patched": False}],
        }
        voice_state = {
            "script_text": "旧台词",
            "style_prompt": "",
            "selected_voice_id": "breeze_preset_06",
            "model": "breeze-tts-2",
            "quick_history": [],
            "vc_history": [],
            "project": project,
            "adr_session": adr_camel,
        }
        ctx = ToolContext(
            store=self.store,
            backend=self.backend,
            context={
                "voice_model": "breeze-tts-2",
                "selected_voice_id": "breeze_preset_06",
                "voices": [{"id": "breeze_preset_06", "name": "06", "refAudio": "/tmp/v06.wav", "refText": "参考", "lang": "zh-CN"}],
                "voice_state": voice_state,
                "active_project": project,
                "adr_session": {"session_id": "adr1", "audio_url": "/workspace_audio/takes/working.wav", "duration": 4.0, "segments": adr_camel["segments"]},
            },
            state={"voice_state": voice_state, "takes": []},
        )
        reg = ToolRegistry()
        synth = reg.execute("synthesize_voice", {"text": "新生成的一句", "voice_id": "breeze_preset_06"}, ctx)
        self.assertTrue(synth["ok"], synth)
        vs = ctx.state["voice_state"]
        self.assertEqual(vs["quick_history"][0]["text"], "新生成的一句")
        self.assertEqual(vs["quick_history"][0]["audioUrl"], f"file://{self.voice_wav}")

        saved = tool_save_project_version(ctx, {"note": "after synth"})
        version = saved["state_patch"]["project_version"]
        stored = self.store.get_project_version("proj-sync", version)
        self.assertEqual(stored["state"]["voice_state"]["quick_history"][0]["text"], "新生成的一句")

        batch = reg.execute("batch_render_longform", {"model": "breeze-tts-2"}, ctx)
        self.assertTrue(batch["ok"], batch)
        seg_after_batch = ctx.state["voice_state"]["project"]["segments"][0]
        self.assertEqual(len(seg_after_batch["takes"]), 1)
        self.assertEqual(seg_after_batch["takes"][0]["audio"], f"file://{self.voice_wav}")

        adr = reg.execute("patch_adr_segment", {"target_index": 0, "new_text": "补录台词", "model": "breeze-tts-2"}, ctx)
        self.assertTrue(adr["ok"], adr)
        synced_adr = ctx.state["voice_state"]["adr_session"]
        self.assertEqual(synced_adr["patchedAudioUrl"], f"file://{self.voice_wav}")
        self.assertTrue(synced_adr["segments"][0]["patched"])
        self.assertEqual(synced_adr["segments"][0]["text"], "补录台词")

        directed = reg.execute("direct_longform_script", {"instruction": "改成电影预告感"}, ctx)
        self.assertTrue(directed["ok"], directed)
        styled = ctx.state["voice_state"]["project"]["segments"][0]
        self.assertEqual(styled["style"], "low dramatic")
        self.assertEqual(styled["text"], "夜色降临。")

    def test_voice_longform_director_batch_and_adr_tools(self):
        ctx = {
            "voice_model": "breeze-tts-2",
            "voices": [{"id": "breeze_preset_06", "name": "06", "refAudio": "/tmp/v06.wav"}],
            "active_project": {
                "id": "p1",
                "lang": "zh-CN",
                "cast": [{"roleId": "r1", "voiceId": "breeze_preset_06", "refAudio": "/tmp/v06.wav"}],
                "segments": [{"id": "s1", "title": "01", "roleId": "r1", "style": "", "text": "夜色降临。"}],
            },
            "adr_session": {
                "session_id": "adr1",
                "audio_url": f"file://{self.voice_wav}",
                "duration": 4.0,
                "segments": [{"start": 0.0, "end": 2.0, "text": "旧台词", "orig_text": "旧台词"}],
            },
        }
        run_dir = self.runtime.run_sync(
            command="帮我编排成电影预告感",
            profile="voice",
            context=ctx,
            backend=self.backend,
            auto_approve=True,
            timeout=10,
        )
        self.assertEqual(run_dir["status"], "completed", run_dir.get("error"))
        self.assertEqual(len(self.backend.director_calls), 1)
        self.assertEqual(run_dir["result"]["draft"]["director_plan"]["project_id"], "p1")

        run_batch = self.runtime.run_sync(
            command="批量合成当前长篇剧本",
            profile="voice",
            context=ctx,
            backend=self.backend,
            auto_approve=True,
            timeout=10,
        )
        self.assertEqual(run_batch["status"], "completed", run_batch.get("error"))
        self.assertEqual(run_batch["result"]["last_generation"]["route"], "batch_render")

        run_adr = self.runtime.run_sync(
            command='补录第 1 句"新台词"',
            profile="voice",
            context=ctx,
            backend=self.backend,
            auto_approve=True,
            timeout=10,
        )
        self.assertEqual(run_adr["status"], "completed", run_adr.get("error"))
        self.assertEqual(len(self.backend.adr_calls), 1)
        self.assertEqual(run_adr["result"]["last_generation"]["route"], "adr_patch")

    def test_voice_rule_planner_dialogue_and_missing_tts_text(self):
        ctx = {
            "voice_model": "breeze-tts-2",
            "selected_voice_id": "breeze_preset_06",
            "script_text": "",
            "voices": [{"id": "breeze_preset_06", "name": "06", "refAudio": "/tmp/v06.wav", "refText": "参考", "lang": "zh-CN"}],
            "active_project": {
                "id": "p-dialogue",
                "lang": "zh-CN",
                "cast": [
                    {"roleId": "n1", "roleNameZh": "旁白", "roleNameEn": "Narrator", "voiceId": "breeze_preset_06", "refAudio": "/tmp/v06.wav", "lang": "zh-CN"},
                    {"roleId": "h1", "roleNameZh": "主角", "roleNameEn": "Hero", "voiceId": "breeze_preset_06", "refAudio": "/tmp/v06.wav", "lang": "zh-CN"},
                ],
                "segments": [],
            },
        }
        run = self.runtime.run_sync(
            command='多角色对话合成：旁白：“夜色降临。” 主角：“我来了。”',
            profile="voice",
            context=ctx,
            backend=self.backend,
            auto_approve=True,
            timeout=10,
        )
        self.assertEqual(run["status"], "completed", run.get("error"))
        self.assertEqual(len(self.backend.dialogue_calls), 1)
        turns = self.backend.dialogue_calls[0]["turns"]
        self.assertEqual([t["speaker"] for t in turns], ["旁白", "主角"])
        self.assertEqual([t["text"] for t in turns], ["夜色降临。", "我来了。"])
        traces = [t.get("tool") or t.get("tool_name") for t in self.store.list_traces(run_id=run["id"])]
        self.assertEqual(traces, ["synthesize_dialogue", "evaluate_voice"])

        before = len(self.backend.voice_calls)
        run_missing = self.runtime.run_sync(
            command="用当前音色念一段旁白",
            profile="voice",
            context={**ctx, "script_text": ""},
            backend=self.backend,
            auto_approve=True,
            timeout=10,
        )
        self.assertEqual(run_missing["status"], "completed", run_missing.get("error"))
        self.assertEqual(len(self.backend.voice_calls), before)
        self.assertIn("请告诉我要朗读", run_missing["result"]["message"])

    def test_voice_synthesize_then_forced_verification(self):
        ctx = {
            "selected_voice_id": "voice_lin",
            "voice_model": "breeze-tts-2",
            "script_text": "",
            "voices": [{"id": "voice_lin", "name": "林间女声", "lang": "zh-CN", "gender": "female", "ref_audio": "/tmp/ref.wav", "ref_text": "参考文本"}],
        }
        run = self.runtime.run_sync(
            command="用当前音色念一段旁白：有些故事不需要大声宣讲",
            profile="voice",
            context=ctx,
            backend=self.backend,
            auto_approve=True,
            timeout=10,
        )
        self.assertEqual(run["status"], "completed", run.get("error"))
        result = run["result"]
        self.assertEqual(result["profile"], "voice")
        self.assertTrue(result["last_verification"]["passed"], result["last_verification"]["issues"])
        self.assertEqual(result["last_verification"]["kind"], "voice")
        self.assertEqual(len(self.backend.voice_calls), 1)
        call = self.backend.voice_calls[0]
        self.assertEqual(call["voice_id"], "voice_lin")
        self.assertEqual(call["model"], "breeze-tts-2")
        self.assertIn("有些故事", call["text"])
        traces = [t for t in self.store.list_traces(run_id=run["id"])]
        self.assertEqual([t.get("tool") or t.get("tool_name") for t in traces], ["synthesize_voice", "evaluate_voice"])
        # context stays free of secret-like keys; session got profile
        sess = self.store.get_session(run["session_id"])
        self.assertEqual(sess["context"]["profile"], "voice")

    def test_voice_auto_snapshot_includes_agent_generated_take(self):
        project = {
            "id": "proj-auto",
            "nameZh": "自动快照",
            "nameEn": "Auto",
            "lang": "zh-CN",
            "type": "narration",
            "cast": [],
            "segments": [{"id": "s1", "title": "01", "roleId": "r1", "style": "", "text": "旧", "pauseAfter": 0.3, "selectedTake": 0, "takes": []}],
        }
        voice_state = {
            "script_text": "",
            "style_prompt": "",
            "selected_voice_id": "breeze_preset_06",
            "model": "breeze-tts-2",
            "quick_history": [],
            "vc_history": [],
            "project": project,
            "adr_session": None,
        }
        ctx = {
            "voice_model": "breeze-tts-2",
            "selected_voice_id": "breeze_preset_06",
            "voices": [{"id": "breeze_preset_06", "name": "06", "refAudio": "/tmp/v06.wav", "refText": "参考", "lang": "zh-CN"}],
            "voice_state": voice_state,
            "active_project": project,
        }
        run = self.runtime.run_sync(
            command="用当前音色念一段旁白：自动快照里也要有这一句",
            profile="voice",
            context=ctx,
            backend=self.backend,
            auto_approve=True,
            timeout=10,
        )
        self.assertEqual(run["status"], "completed", run.get("error"))
        pid = run["result"].get("project_id")
        version = run["result"].get("project_version")
        self.assertEqual(pid, "proj-auto")
        self.assertTrue(version)
        stored = self.store.get_project_version(pid, version)
        quick = stored["state"]["voice_state"]["quick_history"]
        self.assertEqual(quick[0]["text"], "自动快照里也要有这一句")
        self.assertEqual(quick[0]["audioUrl"], f"file://{self.voice_wav}")

    def test_voice_eval_from_history_does_not_resynthesize(self):
        ctx = {
            "quick_history": [{"id": "q1", "text": "上一段旁白文本内容", "audio_url": f"file://{self.voice_wav}", "duration": 4.0}],
            "selected_voice_id": "voice_lin",
        }
        run = self.runtime.run_sync(
            command="检查最近一段配音的响度和时长",
            profile="voice",
            context=ctx,
            backend=self.backend,
            auto_approve=True,
            timeout=10,
        )
        self.assertEqual(run["status"], "completed", run.get("error"))
        self.assertEqual(self.backend.voice_calls, [])
        traces = [t.get("tool") or t.get("tool_name") for t in self.store.list_traces(run_id=run["id"])]
        self.assertEqual(traces, ["evaluate_voice"])
        self.assertTrue(run["result"]["last_verification"]["passed"], run["result"]["last_verification"]["issues"])

    def test_voice_eval_failure_is_reported_truthfully(self):
        ctx = {
            "quick_history": [{"id": "qbad", "text": "上一段旁白", "audio_url": f"file://{self.sfx_wav}", "duration": 8.0}],
        }
        # Point resolver at clipped wav through explicit context entry and a backend that returns it.
        self.backend.voice_wav = str(self.clipped)
        self.backend.voice_duration = 8.0
        ctx["active_voice_url"] = f"file://{self.clipped}"
        run = self.runtime.run_sync(
            command="检查最近一段配音的响度和削波",
            profile="voice",
            context=ctx,
            backend=self.backend,
            auto_approve=True,
            timeout=10,
        )
        self.assertEqual(run["status"], "completed", run.get("error"))
        self.assertFalse(run["result"]["last_verification"]["passed"])
        self.assertIn("未通过", run["result"]["message"])

    def test_voice_convert_from_history(self):
        ctx = {
            "vc_history": [{
                "id": "v1",
                "source_audio_url": f"file://{self.voice_wav}",
                "sourceAudioUrl": f"file://{self.voice_wav}",
                "targetVoiceId": "voice_b",
                "createdAt": "下午4:15",
            }],
            "target_voice_id": "voice_b",
            "voices": [{"id": "voice_b", "name": "目标音色", "refAudio": "/tmp/target.wav"}],
        }
        run = self.runtime.run_sync(
            command="把最近这段配音换成目标音色",
            profile="voice",
            context=ctx,
            backend=self.backend,
            auto_approve=True,
            timeout=10,
        )
        self.assertEqual(run["status"], "completed", run.get("error"))
        self.assertEqual(len(self.backend.voice_calls), 1)
        self.assertTrue(self.backend.voice_calls[0]["convert"])
        self.assertEqual(self.backend.voice_calls[0]["target_voice_id"], "voice_b")
        self.assertEqual(self.backend.voice_calls[0]["source_audio_url"], f"file://{self.voice_wav}")


    def test_invalid_speech_model_rejected_before_backend(self):
        ctx = ToolContext(store=self.store, backend=self.backend, context={"voice_model": "gemini-foo", "voice_id": "breeze_preset_06", "voices": [{"id": "breeze_preset_06", "name": "预设"}]}, state={})
        with self.assertRaises(ToolError) as err:
            tool_synthesize_voice(ctx, {"text": "你好"})
        self.assertEqual(err.exception.code, "invalid_model")
        self.assertEqual(len(self.backend.voice_calls), 0)

    def test_timestamp_parser_supports_locale_meridiem_and_iso(self):
        self.assertGreater(_item_sort_ts({"createdAt": "下午4:15"}), _item_sort_ts({"createdAt": "上午10:00"}))
        self.assertGreater(_item_sort_ts({"createdAt": "4:15 PM"}), _item_sort_ts({"createdAt": "9:00 AM"}))
        self.assertEqual(_item_sort_ts({"createdAt": "16：15"}), 16 * 3600 + 15 * 60)
        self.assertGreater(_item_sort_ts({"createdAt": "2026-12-20T16:15:00Z"}), 0)

    def test_voice_remix_cast_arena_pick_and_delete_tools(self):
        ctx = ToolContext(
            store=self.store,
            backend=self.backend,
            context={
                "voice_model": "breeze-tts-2",
                "selected_voice_id": "breeze_preset_06",
                "voices": [{"id": "breeze_preset_06", "name": "预设06", "persona": "温和女声", "refAudio": "/tmp/v06.wav", "refText": "参考", "lang": "zh-CN"}],
            },
            state={},
        )
        reg = ToolRegistry()
        preview = reg.execute("remix_voice", {"age_shift": "younger", "warmth": "warmer", "preview_only": True, "audition_text": "试听台词"}, ctx)
        self.assertTrue(preview["ok"], preview)
        self.assertEqual(preview["state_patch"]["last_generation"]["route"], "remix_preview")
        self.assertEqual(self.backend.remix_calls[-1]["age_shift"], "younger")
        self.assertTrue(self.backend.remix_calls[-1]["preview_only"])
        remixed = reg.execute("remix_voice", {"age_shift": "younger", "display_name": "年轻版", "preview_only": False}, ctx)
        self.assertTrue(remixed["ok"], remixed)
        take = remixed["state_patch"]["last_generation"]
        self.assertEqual(take["route"], "voice_remix")
        self.assertTrue(take["local"])
        self.assertEqual(take["voice"]["source"], "remix")
        self.assertEqual(take["voice"]["id"], "breeze_remix_test")

        arena = reg.execute("cast_arena", {"brief": "温柔自然的纪录片旁白", "audition_text": "夜色降临。"}, ctx)
        self.assertTrue(arena["ok"], arena)
        self.assertEqual(len(arena["data"]["candidates"]), 4)
        self.assertEqual(len(arena["artifacts"]), 4)
        self.assertEqual(len(arena["state_patch"]["arena_candidates"]), 4)
        self.assertTrue(any(m.get("key") == "arena_last_candidates" for m in self.store.list_memory(limit=50)))

        # Follow-up run with empty state resolves the stored arena candidates from memory.
        pick_ctx = ToolContext(store=self.store, backend=self.backend, context={}, state={})
        picked = reg.execute("pick_cast_winner", {"winner_slot": "B"}, pick_ctx)
        self.assertTrue(picked["ok"], picked)
        self.assertEqual(self.backend.pick_calls[-1]["winner_id"], "breeze_arena_B_abc123")
        self.assertEqual(len(self.backend.pick_calls[-1]["reject_ids"]), 3)
        picked_take = picked["state_patch"]["last_generation"]
        self.assertEqual(picked_take["route"], "voice_arena_pick")
        self.assertTrue(picked_take["local"])
        self.assertEqual(picked_take["voice"]["id"], "breeze_arena_B_abc123")

        deleted_local = reg.execute("delete_voice", {"voice_id": "breeze_preset_06"}, ctx)
        self.assertTrue(deleted_local["ok"], deleted_local)
        self.assertEqual(deleted_local["state_patch"]["last_generation"]["route"], "voice_deleted")
        self.assertTrue(deleted_local["state_patch"]["last_generation"]["local"])
        # Local deletions must reach the backend so VOICE_LIBRARY_FILE is updated on disk.
        self.assertEqual(len(self.backend.delete_calls), 1)
        self.assertEqual(self.backend.delete_calls[-1], {"voice_id": "breeze_preset_06", "local": True})

        cloud_ctx = ToolContext(
            store=self.store,
            backend=self.backend,
            context={"selected_voice_id": "voice_cloud_12345", "voices": [{"id": "voice_cloud_12345", "name": "云端声优"}]},
            state={},
        )
        deleted_cloud = reg.execute("delete_voice", {}, cloud_ctx)
        self.assertTrue(deleted_cloud["ok"], deleted_cloud)
        self.assertFalse(deleted_cloud["state_patch"]["last_generation"]["local"])
        self.assertEqual(self.backend.delete_calls[-1]["voice_id"], "voice_cloud_12345")

    def test_clone_voice_prefers_chat_upload_attachment(self):
        attachment = {
            "filename": "ref.wav",
            "ref_audio": "/workspace_audio/voices/breeze_ref_chat.wav",
            "ref_text": "这是上传的参考台词",
            "duration": 5.2,
        }
        ctx = ToolContext(
            store=self.store,
            backend=self.backend,
            context={
                "voice_model": "breeze-tts-2",
                "voice_attachment": attachment,
                "active_voice_url": f"file://{self.voice_wav}",
                "active_audio_url": f"file://{self.voice_wav}",
            },
            state={},
        )
        reg = ToolRegistry()
        cloned = reg.execute("clone_voice", {"display_name": "聊天上传克隆"}, ctx)
        self.assertTrue(cloned["ok"], cloned)
        call = self.backend.clone_calls[-1]
        self.assertEqual(call["source_audio_url"], attachment["ref_audio"])
        self.assertEqual(call["ref_text"], attachment["ref_text"])
        self.assertEqual(call["display_name"], "聊天上传克隆")

        run = self.runtime.run_sync(
            command="克隆这个音色，名为 上传声优",
            profile="voice",
            context={"voice_model": "breeze-tts-2", "voice_attachment": attachment},
            backend=self.backend,
            auto_approve=True,
            timeout=10,
        )
        self.assertEqual(run["status"], "completed", run.get("error"))
        self.assertEqual(self.backend.clone_calls[-1]["source_audio_url"], attachment["ref_audio"])
        self.assertEqual(self.backend.clone_calls[-1]["display_name"], "上传声优")

    def test_voice_schema_extensions_adr_cosy_speed_and_batch_evaluation(self):
        reg = ToolRegistry()
        reg.validate_arguments("clone_voice", {"source_audio_url": "/tmp/a.wav", "guidance_scale": 2.0, "seed": 7}, allowed=allowed_tools("voice"))
        reg.validate_arguments("design_voice", {"persona": "温和女声", "auto_translate_persona": True}, allowed=allowed_tools("voice"))
        reg.validate_arguments("synthesize_dialogue", {"turns": [{"voice_id": "v1", "text": "hi", "voice_persona": "温和", "guidance_scale": 2.0, "seed": 3, "tight_rhythm": True}]}, allowed=allowed_tools("voice"))
        reg.validate_arguments("patch_adr_segment", {"target_index": 0, "new_text": "新台词", "voice_id": "voice_cloud_12345", "seed": 11, "polyphone_fixes": {"行": "xíng"}}, allowed=allowed_tools("voice"))

        ctx = ToolContext(
            store=self.store,
            backend=self.backend,
            context={
                "voice_model": "cosyvoice3-tts",
                "selected_voice_id": "breeze_cosy_ref",
                "cosy_speed": 1.25,
                "voices": [{"id": "breeze_cosy_ref", "name": "Cosy", "refAudio": "/tmp/ref.wav", "refText": "参考", "lang": "zh-CN"}],
                "adr_session": {
                    "session_id": "adr-cosy",
                    "audio_url": "/workspace_audio/takes/adr_src.wav",
                    "duration": 4.0,
                    "segments": [{"id": "a1", "index": 0, "start": 0.0, "end": 2.0, "text": "旧", "orig_text": "旧", "patched": False}],
                },
            },
            state={},
        )
        adr = tool_patch_adr_segment(ctx, {"target_index": 0, "new_text": "新台词", "model": "cosyvoice3-tts", "seed": 42, "polyphone_fixes": {"行": "xíng"}})
        self.assertTrue(adr["ok"], adr)
        call = self.backend.adr_calls[-1]
        self.assertEqual(call["speed"], 1.25)
        self.assertEqual(call["seed"], 42)
        self.assertEqual(call["polyphone_fixes"], {"行": "xíng"})

        eval_ctx = ToolContext(
            store=self.store,
            backend=self.backend,
            context={},
            state={"last_generation": {
                "route": "batch_render",
                "audio_url": f"file://{self.voice_wav}",
                "duration": self.backend.voice_duration,
                "rendered_segments": [
                    {"segment_id": "s1", "audio_url": f"file://{self.voice_wav}", "duration": self.backend.voice_duration, "synth_text": "第一句台词"},
                    {"segment_id": "s2", "audio_url": f"file://{self.voice_wav}", "duration": self.backend.voice_duration, "synth_text": "第二句台词"},
                ],
            }},
        )
        evaluated = tool_evaluate_voice(eval_ctx, {})
        self.assertTrue(evaluated["ok"], evaluated)
        self.assertEqual(len(evaluated["data"]["segments"]), 2)
        self.assertIn("批量配音验收", evaluated["summary"])

    def test_voice_rule_planner_remix_cast_arena_and_pick(self):
        ctx = {
            "voice_model": "breeze-tts-2",
            "selected_voice_id": "breeze_preset_06",
            "script_text": "",
            "voices": [{"id": "breeze_preset_06", "name": "预设06", "persona": "温和女声", "refAudio": "/tmp/v06.wav", "refText": "参考", "lang": "zh-CN"}],
        }
        remix_run = self.runtime.run_sync(
            command="把当前音色微调得更年轻更温暖",
            profile="voice",
            context=ctx,
            backend=self.backend,
            auto_approve=True,
            timeout=10,
        )
        self.assertEqual(remix_run["status"], "completed", remix_run.get("error"))
        self.assertEqual(len(self.backend.remix_calls), 1)
        self.assertEqual(self.backend.remix_calls[0]["age_shift"], "younger")
        self.assertEqual(self.backend.remix_calls[0]["warmth"], "warmer")
        self.assertTrue(self.backend.remix_calls[0]["preview_only"])

        arena_run = self.runtime.run_sync(
            command="四路选角，温柔自然的纪录片旁白，试听台词：“夜色降临。”",
            profile="voice",
            context=ctx,
            backend=self.backend,
            auto_approve=True,
            timeout=10,
        )
        self.assertEqual(arena_run["status"], "completed", arena_run.get("error"))
        self.assertEqual(len(self.backend.arena_calls), 1)
        self.assertIn("温柔自然", self.backend.arena_calls[0]["brief"])
        self.assertEqual(self.backend.arena_calls[0]["audition_text"], "夜色降临。")

        pick_run = self.runtime.run_sync(
            command="选 B",
            profile="voice",
            context={"voice_model": "breeze-tts-2"},
            backend=self.backend,
            auto_approve=True,
            timeout=10,
        )
        # Destructive pick_cast_winner must always require explicit confirmation even when auto_approve=True.
        self.assertEqual(pick_run["status"], "waiting_approval", pick_run)
        resumed = self.runtime.resume_run(pick_run["id"], approve=True, backend=self.backend)
        self.assertIsNotNone(resumed)
        import time
        for _ in range(40):
            cur = self.store.get_run(pick_run["id"])
            if cur["status"] in ("completed", "failed"):
                break
            time.sleep(0.05)
        cur = self.store.get_run(pick_run["id"])
        self.assertEqual(cur["status"], "completed", cur.get("error"))
        self.assertEqual(len(self.backend.pick_calls), 1)
        self.assertEqual(self.backend.pick_calls[0]["winner_id"], "breeze_arena_B_abc123")

    def test_voice_design_clone_save_export_and_dialogue_tools(self):
        ctx = ToolContext(
            store=self.store,
            backend=self.backend,
            context={"voice_model": "breeze-tts-2", "active_voice_url": f"file://{self.voice_wav}", "voices": [{"id": "breeze_preset_06", "name": "预设", "persona": "温和", "lang": "zh-CN"}]},
            state={},
        )
        reg = ToolRegistry()
        designed = reg.execute("design_voice", {"persona": "温和成熟的女声旁白", "display_name": "测试造音"}, ctx)
        self.assertTrue(designed["ok"], designed)
        self.assertEqual(len(self.backend.design_calls), 1)
        self.assertEqual(designed["state_patch"]["last_generation"]["route"], "voice_design")

        cloned = reg.execute("clone_voice", {}, ctx)
        self.assertTrue(cloned["ok"], cloned)
        self.assertEqual(len(self.backend.clone_calls), 1)
        self.assertEqual(self.backend.clone_calls[0]["source_audio_url"], f"file://{self.voice_wav}")

        saved = reg.execute("save_voice", {"name": "我的声优"}, ctx)
        self.assertTrue(saved["ok"], saved)
        self.assertEqual(saved["state_patch"]["last_generation"]["route"], "voice_saved")
        self.assertEqual(len(self.backend.save_voice_calls), 1)
        self.assertEqual(self.backend.save_voice_calls[0]["voice"]["name"], "我的声优")

        exported = reg.execute("export_voice", {"format": "mp3", "title": "测试导出"}, ctx)
        self.assertTrue(exported["ok"], exported)
        self.assertEqual(self.backend.export_calls[0]["format"], "mp3")

        dialog = tool_synthesize_dialogue(ctx, {"model": "breeze-tts-2", "turns": [{"speaker": "旁白", "voice_id": "breeze_preset_06", "text": "第一句"}, {"speaker": "主角", "voice_id": "breeze_preset_06", "text": "第二句"}]})
        self.assertTrue(dialog["ok"], dialog)
        self.assertEqual(len(self.backend.dialogue_calls), 1)
        self.assertEqual(dialog["state_patch"]["last_generation"]["route"], "dialogue")

    def test_project_version_round_trip_restores_voice_state_and_ui_histories(self):
        project = {"id": "proj-voice", "nameZh": "测试工程", "nameEn": "Test", "cast": [], "segments": [{"id": "s1", "text": "v1", "style": "", "roleId": "narrator", "title": "01", "pauseAfter": 0.3, "selectedTake": 0, "takes": []}]}
        voice_state = {
            "script_text": "旧台词",
            "style_prompt": "轻柔",
            "selected_voice_id": "breeze_preset_06",
            "model": "breeze-tts-2",
            "quick_history": [{"id": "q1", "audioUrl": "/workspace_audio/takes/q1.wav", "createdAt": "下午4:15"}],
            "vc_history": [{"id": "vc1", "source_audio_url": "/workspace_audio/takes/a.wav", "audioUrl": "/workspace_audio/vc/v1.wav", "createdAt": "下午4:16"}],
            "project": project,
            "adr_session": {"id": "adr-1", "segments": []},
        }
        ctx = ToolContext(store=self.store, backend=self.backend, context={"voice_state": voice_state, "active_project": project}, state={"voice_state": voice_state, "project_id": "proj-voice", "takes": []})
        saved = tool_save_project_version(ctx, {"note": "v1"})
        self.assertTrue(saved["ok"], saved)
        version = saved["state_patch"]["project_version"]
        stored = self.store.get_project_version("proj-voice", version)
        self.assertEqual(stored["state"]["voice_state"]["script_text"], "旧台词")
        restored = tool_restore_project_version(ctx, {"version": version})
        self.assertTrue(restored["ok"], restored)
        patch = restored["state_patch"]
        self.assertEqual(patch["restored"]["version"], version)
        self.assertEqual(patch["voice_state"]["project"]["id"], "proj-voice")
        self.assertEqual(patch["quick_history"][0]["id"], "q1")
        self.assertEqual(patch["vc_history"][0]["id"], "vc1")
        self.assertEqual(patch["active_project"]["segments"][0]["text"], "v1")

    def test_sfx_generate_then_forced_verification(self):
        ctx = {"sfx": {"duration": 8.0, "steps": 10, "cfgScale": 2.5, "normalize": True, "trackType": "sfx"}}
        run = self.runtime.run_sync(
            command="来一段 8 秒的雨夜窗檐音效",
            profile="sfx",
            context=ctx,
            backend=self.backend,
            auto_approve=True,
            timeout=10,
        )
        self.assertEqual(run["status"], "completed", run.get("error"))
        result = run["result"]
        self.assertEqual(result["profile"], "sfx")
        self.assertTrue(result["last_verification"]["passed"], result["last_verification"]["issues"])
        self.assertEqual(result["last_verification"]["kind"], "sfx")
        self.assertEqual(len(self.backend.sfx_calls), 1)
        call = self.backend.sfx_calls[0]
        self.assertEqual(call["duration"], 8.0)
        self.assertEqual(call["track_type"], "sfx")
        self.assertIn("雨夜窗檐", call["prompt"])
        traces = [t.get("tool") or t.get("tool_name") for t in self.store.list_traces(run_id=run["id"])]
        self.assertEqual(traces, ["generate_sfx", "evaluate_sfx"])

    def test_sfx_music_generation_and_approval_required(self):
        run = self.runtime.start_run(command="生成一段 12 秒悬疑感配乐", profile="sfx", context={}, backend=self.backend, auto_approve=False)
        import time
        for _ in range(200):
            run = self.store.get_run(run["id"])
            if run["status"] == "waiting_approval":
                break
            time.sleep(0.01)
        self.assertEqual(run["status"], "waiting_approval")
        self.assertEqual(run["state"]["pending_tool"]["tool"], "generate_sfx")
        self.assertEqual(run["state"]["pending_tool"]["arguments"]["duration"], 12.0)
        self.assertEqual(run["state"]["pending_tool"]["arguments"]["track_type"], "music")
        self.runtime.resume_run(run["id"], approve=True, backend=self.backend)
        for _ in range(300):
            run = self.store.get_run(run["id"])
            if run["status"] in {"completed", "failed", "cancelled"}:
                break
            time.sleep(0.01)
        self.assertEqual(run["status"], "completed", run.get("error"))

    def test_sfx_eval_history_does_not_regenerate(self):
        ctx = {
            "sfx_history": [{"id": "s1", "prompt": "rain on window", "audio_url": f"file://{self.sfx_wav}", "duration": 8.0, "trackType": "sfx"}],
            "sfx": {"duration": 30.0, "trackType": "music"},
        }
        run = self.runtime.run_sync(
            command="检查最近生成的音效时长和削波",
            profile="sfx",
            context=ctx,
            backend=self.backend,
            auto_approve=True,
            timeout=10,
        )
        self.assertEqual(run["status"], "completed", run.get("error"))
        self.assertEqual(self.backend.sfx_calls, [])
        self.assertEqual([t.get("tool") or t.get("tool_name") for t in self.store.list_traces(run_id=run["id"])], ["evaluate_sfx"])
        self.assertTrue(run["result"]["last_verification"]["passed"], run["result"]["last_verification"]["issues"])

    def test_sfx_search_history(self):
        ctx = {
            "sfx_history": [
                {"id": "s1", "prompt": "rain on window", "audio_url": "/sfx/s1.wav", "duration": 8.0, "trackType": "sfx"},
                {"id": "s2", "prompt": "suspense drone", "audio_url": "/sfx/s2.wav", "duration": 12.0, "trackType": "music"},
            ],
        }
        run = self.runtime.run_sync(command="在历史里找一下雨声", profile="sfx", context=ctx, backend=self.backend, auto_approve=True, timeout=10)
        self.assertEqual(run["status"], "completed", run.get("error"))
        self.assertEqual(self.backend.sfx_calls, [])
        self.assertEqual([t.get("tool") or t.get("tool_name") for t in self.store.list_traces(run_id=run["id"])], ["search_sfx_library"])

    def test_sfx_mix_uses_backing_input_and_history_recording(self):
        ctx = {
            "recording_url": f"file://{self.voice_wav}",
            "backing_input": {"name": "伴奏.wav", "source_url": "/workspace_audio/sfx/backing.wav"},
        }
        run = self.runtime.run_sync(command="把录音和伴奏混音", profile="sfx", context=ctx, backend=self.backend, auto_approve=True, timeout=10)
        self.assertEqual(run["status"], "completed", run.get("error"))
        self.assertEqual(len(self.backend.mix_calls), 1)
        self.assertEqual(self.backend.mix_calls[0]["backing_url"], "/workspace_audio/sfx/backing.wav")
        self.assertEqual(self.backend.mix_calls[0]["source_url"], f"file://{self.voice_wav}")


class ProfileApiTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.store = AgentStore(self.dir / "agent")
        self.voice_wav = write_wav(self.dir / "voice.wav", duration=4.0)
        self.sfx_wav = write_wav(self.dir / "sfx.wav", duration=8.0)
        self.backend = FakeBoardBackend(self.voice_wav, self.sfx_wav)
        self.runtime = AgentRuntime(self.store, max_steps=8)
        app = FastAPI()
        app.include_router(agent_router(self.store, self.runtime, self.backend))
        self.client = TestClient(app)

    def tearDown(self):
        self.tmp.cleanup()

    def test_profiles_endpoint_and_tool_filtering(self):
        res = self.client.get("/api/agent/profiles")
        self.assertEqual(res.status_code, 200)
        profiles = {p["id"]: p for p in res.json()["profiles"]}
        self.assertEqual(set(profiles), {"song", "voice", "sfx"})
        self.assertEqual(profiles["voice"]["verification_tool"], "evaluate_voice")
        self.assertEqual(profiles["sfx"]["verification_tool"], "evaluate_sfx")
        self.assertIn("synthesize_voice", profiles["voice"]["tools"])
        self.assertNotIn("generate_sfx", profiles["voice"]["tools"])
        voice_tools = {t["name"] for t in self.client.get("/api/agent/tools", params={"profile": "voice"}).json()["tools"]}
        self.assertEqual(voice_tools, set(allowed_tools("voice")))
        sfx_tools = {t["name"] for t in self.client.get("/api/agent/tools", params={"profile": "sfx"}).json()["tools"]}
        self.assertEqual(sfx_tools, set(allowed_tools("sfx")))

    def test_run_uses_profile_and_validation(self):
        # Unknown profile normalizes to song by default
        resp = self.client.post("/api/agent/runs", json={"command": "查看当前引擎状态", "profile": "nope", "auto_approve": True})
        self.assertEqual(resp.status_code, 200, resp.text)
        rid = resp.json()["run_id"]
        final = self.runtime.wait(rid, timeout=10)
        self.assertEqual(final["status"], "completed", final.get("error"))
        detail = self.client.get(f"/api/agent/runs/{rid}").json()["run"]
        self.assertEqual(detail["state"]["profile"], "song")
        voice = self.client.post("/api/agent/runs", json={
            "command": "用当前音色念一段旁白：有些故事不需要大声宣讲",
            "profile": "voice",
            "context": {"selected_voice_id": "v1"},
            "auto_approve": True,
        })
        self.assertEqual(voice.status_code, 200, voice.text)
        vfinal = self.runtime.wait(voice.json()["run_id"], timeout=10)
        self.assertEqual(vfinal["status"], "completed", vfinal.get("error"))
        self.assertEqual(vfinal["result"]["profile"], "voice")


if __name__ == "__main__":
    unittest.main()
