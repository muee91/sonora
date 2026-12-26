"""Regression tests for Sonora v2.1.1 Agent, Local LLM, Remote Control, Tauri & Packaging fixes."""

from __future__ import annotations

import json
import math
import struct
import tempfile
import threading
import time
import unittest
import wave
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

import agent_api
import local_llm_engine
import remote_control as rc
import server
from agent_runtime import AgentRuntime, RulePlanner
from agent_server_backend import SonoraAgentBackend
from agent_store import AgentStore
from agent_tools import (
    ToolContext,
    ToolRegistry,
    _resolve_audio,
    tool_ai_cover,
    tool_compare_takes,
    tool_compose_song,
    tool_delete_voice,
    tool_voice_convert,
)
from agent_verifier import compare_takes, inspect_wav_file
from scripts import audit_health, build_sidecar


def _write_pcm_wav(
    path: Path,
    *,
    duration: float = 2.0,
    sample_rate: int = 8000,
    amp: float = 0.3,
    tail_silence: float = 0.0,
    clip: bool = False,
) -> Path:
    n_tone = max(1, int(round(duration * sample_rate)))
    n_tail = max(0, int(round(tail_silence * sample_rate)))
    buf = bytearray()
    for i in range(n_tone):
        v = 1.0 if clip else amp * math.sin(2.0 * math.pi * 440.0 * i / sample_rate)
        s = int(max(-32767, min(32767, round(v * 32767))))
        buf.extend(struct.pack("<h", s))
    buf.extend(b"\x00\x00" * n_tail)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(bytes(buf))
    return path


def _write_float32_wav(
    path: Path,
    *,
    duration: float = 1.0,
    sample_rate: int = 8000,
    amp: float = 0.35,
    tail_silence: float = 0.0,
) -> Path:
    n_tone = max(1, int(round(duration * sample_rate)))
    n_tail = max(0, int(round(tail_silence * sample_rate)))
    samples = [amp * math.sin(2.0 * math.pi * 440.0 * i / sample_rate) for i in range(n_tone)] + [0.0] * n_tail
    data = struct.pack(f"<{len(samples)}f", *samples)
    fmt_chunk = struct.pack("<HHIIHH", 3, 1, sample_rate, sample_rate * 4, 4, 32)
    riff_size = 4 + (8 + len(fmt_chunk)) + (8 + len(data))
    payload = b"RIFF" + struct.pack("<I", riff_size) + b"WAVE" + b"fmt " + struct.pack("<I", len(fmt_chunk)) + fmt_chunk + b"data" + struct.pack("<I", len(data)) + data
    path.write_bytes(payload)
    return path


class TestAgentRecoveryStoreAndTools(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.store = AgentStore(self.root)

    def tearDown(self) -> None:
        self.store.close()
        self.tmp.cleanup()

    def test_recover_stale_runs_preserves_state_json_for_resume(self) -> None:
        sess = self.store.create_session(title="Voice Session")
        saved_state = {
            "command": "用温柔女声朗读这段旁白",
            "session_id": sess["id"],
            "profile": "voice",
            "context": {"voice_id": "breeze_preset_06", "language": "zh-CN"},
            "draft": {"title": "Night", "language": "en"},
            "observations": [{"step": 1, "tool": "list_voices", "ok": True, "summary": "ok"}],
            "artifacts": [{"type": "audio", "url": "/workspace_audio/takes/t1.wav"}],
            "takes": [{"audio_url": "/workspace_audio/takes/t1.wav", "duration": 3.2}],
            "step_count": 2,
            "_approved_pending": {"tool": "synthesize_voice", "arguments": {"text": "hi"}},
        }
        run = self.store.create_run(sess["id"], saved_state["command"], saved_state)
        self.store.update_run(run["id"], status="running")

        # Also create >200 completed runs so LIMIT 200 would have missed the active run.
        for idx in range(205):
            other = self.store.create_run(sess["id"], f"old-{idx}", {"command": f"old-{idx}"})
            self.store.update_run(other["id"], status="completed")

        rt = AgentRuntime(self.store)
        recovered = rt.recover_stale_runs()
        self.assertEqual(recovered, 1)

        after = self.store.get_run(run["id"])
        assert after is not None
        self.assertEqual(after["status"], "failed")
        self.assertEqual(after["state"]["profile"], "voice")
        self.assertEqual(after["state"]["command"], saved_state["command"])
        self.assertEqual(after["state"]["draft"], saved_state["draft"])
        self.assertEqual(after["state"]["step_count"], 2)
        self.assertEqual(len(after["state"]["observations"]), 1)
        self.assertEqual(len(after["state"]["takes"]), 1)
        self.assertNotIn("_approved_pending", after["state"])

        # Resuming the recovered run sees the full preserved state.
        seen_profiles: list[str] = []

        def planner(st):
            seen_profiles.append(st.get("profile"))
            return {"final": {"message": "resumed ok", "summary": "resumed"}}

        resumed = rt.resume_run(run["id"], planner_factory=planner)
        assert resumed is not None
        done = rt.wait(run["id"], timeout=5.0)
        assert done is not None
        self.assertEqual(done["status"], "completed")
        self.assertEqual(seen_profiles, ["voice"])

    def test_delete_voice_routes_saved_and_cosy_locally_and_persists(self) -> None:
        calls: list[dict] = []

        class FakeBackend:
            def delete_voice(self, *, payload, llm_config=None):
                calls.append(dict(payload))
                return {"ok": True, "deleted_id": payload["voice_id"], "local": payload.get("local")}

        ctx = ToolContext(
            store=self.store,
            backend=FakeBackend(),
            context={
                "voices": [
                    {"id": "voice_saved_1700000000000", "name": "保存声优", "source": "saved_take"},
                    {"id": "cosy_clone_abcd1234", "name": "克隆声优", "source": "local"},
                    {"id": "voice_cloud_xyz99", "name": "云端声优", "source": "cloud"},
                ]
            },
            state={},
        )
        r_saved = tool_delete_voice(ctx, {"voice_id": "voice_saved_1700000000000"})
        self.assertTrue(r_saved["ok"], r_saved)
        self.assertTrue(r_saved["state_patch"]["last_generation"]["local"])
        self.assertEqual(calls[-1], {"voice_id": "voice_saved_1700000000000", "local": True})

        r_cosy = tool_delete_voice(ctx, {"voice_id": "cosy_clone_abcd1234"})
        self.assertTrue(r_cosy["ok"], r_cosy)
        self.assertEqual(calls[-1], {"voice_id": "cosy_clone_abcd1234", "local": True})

        r_cloud = tool_delete_voice(ctx, {"voice_id": "voice_cloud_xyz99"})
        self.assertTrue(r_cloud["ok"], r_cloud)
        self.assertFalse(r_cloud["state_patch"]["last_generation"]["local"])
        self.assertEqual(calls[-1], {"voice_id": "voice_cloud_xyz99", "local": False})

        # SonoraAgentBackend dispatches voice_saved_* to api_voice_library_delete, never api_voice_delete.
        fake_srv = SimpleNamespace(
            api_voice_delete=MagicMock(return_value={"ok": True}),
            api_voice_library_delete=MagicMock(return_value={"ok": True, "removed": True}),
        )
        backend = SonoraAgentBackend(fake_srv)
        backend.delete_voice(payload={"voice_id": "voice_saved_1700000000000"})
        fake_srv.api_voice_library_delete.assert_called_once_with("voice_saved_1700000000000")
        fake_srv.api_voice_delete.assert_not_called()

        # RulePlanner extracts cosy_clone_* voice IDs.
        planner = RulePlanner()
        dec = planner.decide(
            {"command": "删除音色 cosy_clone_8899", "profile": "voice", "observations": [], "context": {}},
            ToolRegistry(),
        )
        self.assertEqual(dec["tool"], "delete_voice")
        self.assertEqual(dec["arguments"]["voice_id"], "cosy_clone_8899")

    def test_compare_takes_polarity_and_auto_evaluation(self) -> None:
        a = {
            "passed": True,
            "score": 90,
            "duration": 10.0,
            "warnings": 0,
            "failures": 0,
            "metrics": {"wav": {"clipping_ratio": 0.0, "peak_dbfs": -6.0, "rms_dbfs": -14.0, "tail_silence_sec": 0.1}},
        }
        b = {
            "passed": True,
            "score": 90,
            "duration": 10.0,
            "warnings": 2,
            "failures": 1,
            "metrics": {"wav": {"clipping_ratio": 0.05, "peak_dbfs": 0.0, "rms_dbfs": -10.0, "tail_silence_sec": 4.0}},
        }
        cmp = compare_takes(a, b)
        by_metric = {row["metric"]: row["winner"] for row in cmp["rows"]}
        self.assertEqual(by_metric["削波占比"], "A")
        self.assertEqual(by_metric["尾部静音(s)"], "A")
        self.assertEqual(by_metric["告警数"], "A")
        self.assertEqual(by_metric["失败项"], "A")
        self.assertEqual(cmp["winner"], "A")

        # Unverified takes auto-evaluate via resolve_audio_path + inspect_wav_file.
        clean_wav = _write_pcm_wav(self.root / "clean.wav", duration=2.0, amp=0.35, clip=False)
        clipped_wav = _write_pcm_wav(self.root / "clipped.wav", duration=2.0, amp=1.0, clip=True)

        class PathBackend:
            def resolve_audio_path(self, *, audio_url: str, llm_config=None):
                return str(clean_wav) if "clean" in audio_url else str(clipped_wav)

        ctx = ToolContext(
            store=self.store,
            backend=PathBackend(),
            context={
                "songs": [
                    {"id": "s_clean", "title": "Clean", "audio_url": "/workspace_audio/songs/clean.wav", "duration": 2.0},
                    {"id": "s_clip", "title": "Clip", "audio_url": "/workspace_audio/songs/clipped.wav", "duration": 2.0},
                ]
            },
            state={},
        )
        res = tool_compare_takes(ctx, {"take_a_index": 0, "take_b_index": 1})
        self.assertTrue(res["ok"], res)
        comp = res["data"]["comparison"]
        self.assertEqual(comp["winner"], "A")
        rows = {row["metric"]: row for row in comp["rows"]}
        self.assertIsNotNone(rows["削波占比"]["a"])
        self.assertIsNotNone(rows["削波占比"]["b"])
        self.assertEqual(rows["削波占比"]["winner"], "A")

    def test_context_media_resolution_cover_fallbacks_and_language_sync(self) -> None:
        # _resolve_audio prefers source_audio_url over songs[0].
        ctx = ToolContext(
            store=self.store,
            context={
                "source_audio_url": "/workspace_audio/covers/uploaded.wav",
                "songs": [{"id": "s0", "audio_url": "/workspace_audio/songs/unrelated.wav", "duration": 60.0}],
            },
            state={},
        )
        resolved = _resolve_audio(ctx, {})
        self.assertEqual(resolved["audio_url"], "/workspace_audio/covers/uploaded.wav")

        # tool_ai_cover falls back to ctx.context for voice_id / voice_audio_url / cover_mode / lyrics.
        seen_cover: dict = {}

        class CoverBackend:
            def ai_cover(self, **kwargs):
                seen_cover.update(kwargs)
                return {"audio_url": "/workspace_audio/covers/out.wav", "duration": 12.0, "mode": kwargs["mode"]}

        ctx_cover = ToolContext(
            store=self.store,
            backend=CoverBackend(),
            context={
                "source_audio_url": "/workspace_audio/covers/uploaded.wav",
                "voice_id": "v_singer",
                "voice_audio_url": "/workspace_audio/voices/singer.wav",
                "cover_mode": "lyric_cover",
                "lyrics": "[verse]\nHello world",
            },
            state={},
        )
        res_cover = tool_ai_cover(ctx_cover, {})
        self.assertTrue(res_cover["ok"], res_cover)
        self.assertEqual(seen_cover["audio_url"], "/workspace_audio/covers/uploaded.wav")
        self.assertEqual(seen_cover["voice_id"], "v_singer")
        self.assertEqual(seen_cover["voice_audio_url"], "/workspace_audio/voices/singer.wav")
        self.assertEqual(seen_cover["mode"], "lyric_cover")
        self.assertEqual(seen_cover["lyrics"], "[verse]\nHello world")
        self.assertEqual(res_cover["state_patch"]["last_generation"]["mode"], "lyric_cover")

        # tool_voice_convert prefers vc_source_url over stale vc_history when no fresh run take exists.
        seen_vc: dict = {}

        class VcBackend:
            def voice_convert(self, *, payload, llm_config=None):
                seen_vc.update(payload)
                return {"audio_url": "/workspace_audio/vc/out.wav", "duration": 4.0}

        ctx_vc = ToolContext(
            store=self.store,
            backend=VcBackend(),
            context={
                "vc_source_url": "/workspace_audio/vc/fresh_upload.wav",
                "vc_history": [{"id": "old", "source_audio_url": "/workspace_audio/vc/stale.wav", "audio_url": "/workspace_audio/vc/stale_out.wav"}],
                "target_voice_id": "v_target",
                "voices": [{"id": "v_target", "name": "Target", "refAudio": "/tmp/target.wav"}],
            },
            state={},
        )
        res_vc = tool_voice_convert(ctx_vc, {})
        self.assertTrue(res_vc["ok"], res_vc)
        self.assertEqual(seen_vc["source_audio_url"], "/workspace_audio/vc/fresh_upload.wav")

        # compose_song & SonoraAgentBackend.compose disable allow_language_infer during refinement.
        compose_calls: list[dict] = []

        class ComposeBackend:
            def compose(self, **kwargs):
                compose_calls.append(dict(kwargs))
                return {"draft": {"title": "Keep En", "language": kwargs["language"], "lyrics": "Hello"}}

        ctx_refine = ToolContext(
            store=self.store,
            backend=ComposeBackend(),
            context={"language": "en"},
            state={"draft": {"title": "My En Song", "language": "en", "lyrics": "Hello"}},
        )
        tool_compose_song(ctx_refine, {"instruction": "把副歌改得更有画面感，参考中文流行节奏"})
        self.assertEqual(compose_calls[-1]["language"], "en")
        self.assertFalse(compose_calls[-1]["allow_language_infer"])

        # Brand-new draft with no explicit language allows inference.
        ctx_fresh = ToolContext(store=self.store, backend=ComposeBackend(), context={}, state={})
        tool_compose_song(ctx_fresh, {"idea": "写一首日语动漫主题曲"})
        self.assertTrue(compose_calls[-1]["allow_language_infer"])

        # Backend itself computes allow_language_infer=False when current is provided.
        captured_req = {}

        class FakeReq:
            def __init__(self, **kw):
                captured_req.update(kw)

        fake_srv = SimpleNamespace(
            SongAiComposeReq=FakeReq,
            api_music_song_ai_compose=lambda _req: {"ok": True, "title": "T", "language": "en", "lyrics": "L"},
        )
        SonoraAgentBackend(fake_srv).compose(
            idea="改一下副歌",
            language="en",
            current={"title": "T", "language": "en"},
        )
        self.assertFalse(captured_req["allow_language_infer"])

    def test_non_generative_voice_tools_skip_spurious_verification(self) -> None:
        wav = _write_pcm_wav(self.root / "ref.wav", duration=2.0)
        eval_calls = 0

        class VoiceBackend:
            def save_voice(self, *, payload, llm_config=None):
                return {"ok": True, "voice": payload["voice"]}

            def resolve_audio_path(self, *, audio_url: str, llm_config=None):
                nonlocal eval_calls
                eval_calls += 1
                return str(wav)

        rt = AgentRuntime(self.store)
        run = rt.run_sync(
            command="保存这个音色名为旁白A",
            profile="voice",
            backend=VoiceBackend(),
            context={"active_voice_url": "/workspace_audio/takes/t1.wav", "script_text": "一段完全不相关的长台词" * 20},
            auto_approve=True,
            timeout=5.0,
        )
        self.assertEqual(run["status"], "completed", run.get("error"))
        tools_called = [o["tool"] for o in (run["state"].get("observations") or [])]
        self.assertEqual(tools_called, ["save_voice"])
        self.assertEqual(eval_calls, 0)

    def test_ieee_float32_wav_and_frame_accurate_tail_silence(self) -> None:
        p = _write_float32_wav(self.root / "f32.wav", duration=1.0, sample_rate=8000, amp=0.35, tail_silence=0.25)
        info = inspect_wav_file(p)
        self.assertTrue(info["ok"], info)
        self.assertEqual(info["sample_format"], "float")
        self.assertAlmostEqual(info["duration_sec"], 1.25, places=2)
        self.assertAlmostEqual(info["tail_silence_sec"], 0.25, delta=0.06)
        self.assertGreater(info["peak_dbfs"], -12.0)

    def test_agent_store_reuses_thread_local_connection_and_atomic_rmw(self) -> None:
        sess = self.store.create_session(title="Conn Reuse")
        run = self.store.create_run(sess["id"], "cmd", {"k": 0})
        conn1 = self.store._thread_conn()
        self.store.is_cancel_requested(run["id"])
        self.store.list_events(run["id"])
        conn2 = self.store._thread_conn()
        self.assertIs(conn1, conn2)

        # Concurrent patch_run_state updates should preserve all keys atomically.
        errors: list[Exception] = []

        def worker(idx: int) -> None:
            try:
                self.store.patch_run_state(run["id"], {f"key_{idx}": idx})
            except Exception as exc:
                errors.append(exc)

        threads = [threading.Thread(target=worker, args=(i,)) for i in range(10)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(errors, [])
        final_run = self.store.get_run(run["id"])
        assert final_run is not None
        for i in range(10):
            self.assertEqual(final_run["state"].get(f"key_{i}"), i)


class TestLocalLlmAndPlannerBudget(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.store = AgentStore(self.root)

    def tearDown(self) -> None:
        self.store.close()
        self.tmp.cleanup()

    def test_llm_decide_budgets_structured_json_without_slicing(self) -> None:
        captured: dict = {}

        def fake_llm(user_prompt, system_prompt, llm_config=None, json_schema=None, max_tokens=None):
            captured["user_prompt"] = user_prompt
            captured["system_prompt"] = system_prompt
            captured["max_tokens"] = max_tokens
            parsed = json.loads(user_prompt)  # Must NEVER raise JSONDecodeError!
            captured["parsed"] = parsed
            return {"thought": "ok", "tool": None, "arguments": {}, "final": {"message": "done", "summary": "done"}}

        rt = AgentRuntime(self.store, llm_call=fake_llm)
        huge_voices = [{"id": f"v{i}", "name": f"Voice {i}", "description": "desc " * 200} for i in range(60)]
        run = rt.run_sync(
            command="帮我挑一个温柔的女声",
            profile="voice",
            context={
                "voices": huge_voices,
                "quick_history": [{"text": "x" * 3000} for _ in range(20)],
                "vc_history": [{"text": "y" * 3000} for _ in range(20)],
            },
            llm_config={"provider": "local_llm"},
            timeout=5.0,
        )
        self.assertEqual(run["status"], "completed")
        self.assertLessEqual(len(captured["user_prompt"]), 6500)
        self.assertLess(len(captured["system_prompt"]), 4500)
        self.assertEqual(captured["max_tokens"], 768)
        self.assertEqual(captured["parsed"]["command"], "帮我挑一个温柔的女声")

    def test_local_llm_gbnf_schema_fallback_unclosed_think_and_ngl_fallback(self) -> None:
        # Unclosed <think> and balanced JSON extraction.
        self.assertEqual(local_llm_engine.strip_thinking_and_fences("hello <think>cut off mid thought"), "hello")
        parsed = local_llm_engine.parse_llm_json_text('Here: {"a": 1, "b": {"c": 2}} trailing {not json}')
        self.assertEqual(parsed, {"a": 1, "b": {"c": 2}})

        mgr = local_llm_engine.LocalLlmManager(self.root, self.root / "work_llm")
        payloads: list[dict] = []

        def fake_loopback(path, payload=None, method="GET", timeout=30.0):
            payloads.append(dict(payload or {}))
            if len(payloads) == 1:
                raise RuntimeError("llama-server HTTP 400: unsupported json_schema grammar")
            return 200, {"choices": [{"message": {"content": '{"thought":"ok","tool":null,"arguments":{},"final":{"message":"hi"}}'}}]}

        planner_schema = {
            "type": "object",
            "properties": {
                "thought": {"type": "string"},
                "tool": {"type": ["string", "null"]},
                "arguments": {"type": "object"},
                "final": {"type": ["object", "null"]},
            },
            "required": ["thought", "tool", "arguments", "final"],
        }
        with (
            patch.object(mgr, "ensure_running", return_value=None),
            patch.object(mgr, "_loopback_request", side_effect=fake_loopback),
        ):
            out = mgr.chat_json("hello", system_prompt="sys", json_schema=planner_schema)
        self.assertEqual(out["thought"], "ok")
        self.assertEqual(payloads[0]["response_format"]["type"], "json_schema")
        self.assertEqual(payloads[0]["response_format"]["json_schema"]["name"], "sonora_schema")
        self.assertTrue(payloads[0]["response_format"]["json_schema"]["strict"])
        self.assertEqual(payloads[0]["max_tokens"], 768)
        self.assertEqual(payloads[1]["response_format"], {"type": "json_object"})

        # ensure_running retries with -ngl 0 if -ngl 99 exits immediately.
        spawned_cmds: list[list[str]] = []

        class FakeProc:
            def __init__(self, fail: bool):
                self.pid = 99999
                self._fail = fail
                self.returncode = 1 if fail else None

            def poll(self):
                return 1 if self._fail else None

            def terminate(self):
                pass

            def wait(self, timeout=None):
                pass

            def kill(self):
                pass

        def fake_popen(cmd, **kwargs):
            spawned_cmds.append(list(cmd))
            return FakeProc(fail=("-ngl" in cmd and cmd[cmd.index("-ngl") + 1] == "99"))

        fake_bin = self.root / "llama-server"
        fake_bin.write_bytes(b"bin")
        with (
            patch.object(mgr, "is_running", return_value=False),
            patch.object(mgr, "is_model_installed", return_value=True),
            patch.object(mgr, "shutdown", return_value=None),
            patch.object(local_llm_engine, "find_llama_binary", return_value=fake_bin),
            patch.object(local_llm_engine.subprocess, "Popen", side_effect=fake_popen),
            patch.object(mgr, "_loopback_request", return_value=(200, {"status": "ok"})),
        ):
            mgr.ensure_running(startup_timeout=5.0)
        self.assertEqual(len(spawned_cmds), 2)
        self.assertEqual(spawned_cmds[0][spawned_cmds[0].index("-ngl") + 1], "99")
        self.assertEqual(spawned_cmds[1][spawned_cmds[1].index("-ngl") + 1], "0")

        # Windows shutdown uses taskkill /F /T /PID.
        with (
            patch.object(local_llm_engine, "IS_WINDOWS", True),
            patch.object(mgr, "_find_managed_pids", return_value=[12345]),
            patch.object(local_llm_engine.subprocess, "run") as mock_run,
        ):
            mgr._proc = None
            mgr.shutdown(fast=True)
        cmd_used = mock_run.call_args.args[0]
        self.assertEqual(cmd_used, ["taskkill", "/F", "/T", "/PID", "12345"])

        # Windows Vulkan install falls back to CPU zip when llama-server.exe --version fails.
        downloaded_urls: list[str] = []

        def fake_dl(url, dest, label, **_kw):
            downloaded_urls.append(url)
            dest.write_bytes(b"zip")

        def fake_extract(_zpath, bdir):
            bdir.mkdir(parents=True, exist_ok=True)
            exe = bdir / "llama-server.exe"
            exe.write_bytes(b"exe")
            return exe

        probe_results = [
            SimpleNamespace(returncode=-1073741515, stdout=b"", stderr=b"vulkan-1.dll missing"),
            SimpleNamespace(returncode=0, stdout=b"version: b13171", stderr=b""),
        ]
        with (
            patch.object(local_llm_engine.platform, "system", return_value="Windows"),
            patch.object(mgr, "_download_file_with_resume", side_effect=fake_dl),
            patch.object(mgr, "shutdown", return_value=None),
            patch.object(local_llm_engine, "extract_llama_zip", side_effect=fake_extract),
            patch.object(local_llm_engine.subprocess, "run", side_effect=probe_results),
        ):
            installed = mgr._install_llama_binary(threading.Event())
        self.assertTrue(installed.name == "llama-server.exe")
        self.assertEqual(len(downloaded_urls), 2)
        self.assertIn("vulkan", downloaded_urls[0])
        self.assertIn("cpu", downloaded_urls[1])


class TestRemotePersistenceHeadAndIsolation(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name).resolve()
        self.state_file = self.root / "studio_state.json"
        self.songs_dir = self.root / "songs"
        self.songs_dir.mkdir()
        self.song_wav = _write_pcm_wav(self.songs_dir / "s1.wav", duration=1.5)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_persist_remote_item_head_routes_ttl_refresh_and_cancel_isolation(self) -> None:
        # 1. ServerBackendBridge.persist_remote_item survives restart without desktop WS.
        state_lock = threading.Lock()
        fake_srv = SimpleNamespace(
            _STATE_LOCK=state_lock,
            STUDIO_STATE_FILE=self.state_file,
            MAX_STUDIO_STATE_BYTES=1024 * 1024,
            breeze_manager=SimpleNamespace(is_busy=lambda: True, shutdown=MagicMock(), get_status=lambda: {"ready": True}),
            addon_manager=SimpleNamespace(
                is_busy=lambda: True,
                cancel_active_task=MagicMock(return_value={"ok": True, "cancelled": True}),
                get_task_status=lambda: {"active": True, "task_type": "song"},
                get_status=lambda: {"song_ready": True, "addons": [], "song_model": "ace_step"},
                is_installed=lambda _k: False,
            ),
            sfx_manager=SimpleNamespace(is_busy=lambda: True, get_status=lambda: {"ready": True, "max_duration": 380.0}),
            api_sfx_cancel=MagicMock(return_value={"ok": True, "cancelled": True}),
            SONG_REGISTRY={"ace_step": {"maxDuration": 600}},
            SONG_MODEL_IDS=("ace_step",),
        )
        bridge = rc.ServerBackendBridge(fake_srv)
        ok = bridge.persist_remote_item(
            "song",
            {"id": "song_remote_1", "title": "Phone Song", "audioUrl": "/workspace_audio/songs/s1.wav"},
        )
        self.assertTrue(ok)
        loaded = json.loads(self.state_file.read_text(encoding="utf-8"))
        self.assertEqual(loaded["songHistory"][0]["id"], "song_remote_1")

        # 2. Active desktop render isolation: cancelling an unowned remote task_id does NOT touch desktop engines.
        res_tts = bridge.cancel_tts_task(task_id="rtask_waiting")
        self.assertFalse(res_tts["cancelled"])
        fake_srv.breeze_manager.shutdown.assert_not_called()

        res_song = bridge.cancel_addon_task(task_id="rtask_waiting")
        self.assertFalse(res_song["cancelled"])
        fake_srv.addon_manager.cancel_active_task.assert_not_called()

        res_sfx = bridge.cancel_sfx_task(task_id="rtask_waiting")
        self.assertFalse(res_sfx["cancelled"])
        fake_srv.api_sfx_cancel.assert_not_called()

        # 3. MediaHandleRegistry refreshes TTL on issue() and resolve().
        now = [100.0]
        reg = rc.MediaHandleRegistry(ttl_sec=600.0, clock=lambda: now[0])
        h1 = reg.issue(session_id="s1", epoch=1, path=self.song_wav, purpose="media")
        now[0] = 550.0  # 50s left (< 60s)
        h2 = reg.issue(session_id="s1", epoch=1, path=self.song_wav, purpose="media")
        self.assertEqual(h1, h2)
        now[0] = 1000.0  # Past original 700s expiry, still valid due to refresh at 550 -> 1150!
        rec = reg.resolve(h2, session_id="s1", epoch=1, allowed_purposes={"media"})
        self.assertEqual(rec.handle, h2)
        now[0] = 1500.0  # Past 1150s, still valid due to resolve() refresh at 1000 -> 1600!
        rec2 = reg.resolve(h2, session_id="s1", epoch=1, allowed_purposes={"media"})
        self.assertEqual(rec2.handle, h2)

        # 4. HEAD requests on /remote, /assets, /api/remote/media/{h}, /api/remote/download/{h} + yue & duration caps.
        dist_dir = self.root / "dist"
        (dist_dir / "assets").mkdir(parents=True)
        (dist_dir / "index.html").write_text("<html><body>remote</body></html>", encoding="utf-8")
        (dist_dir / "assets" / "app.js").write_text("console.log(1);", encoding="utf-8")
        with (
            patch.object(server, "WORK_DIR", self.root),
            patch.object(server, "STUDIO_STATE_FILE", self.state_file),
            patch.object(server, "SONGS_DIR", self.songs_dir),
            patch.object(server, "_get_web_dist_dir", return_value=dist_dir),
            patch.object(server.sfx_manager, "get_status", return_value={"ready": True, "max_duration": 380.0}),
        ):
            mgr = rc.RemoteControlManager(rc.ServerBackendBridge(server))
            mgr._enabled = True
            mgr._bind_ip = "192.168.10.20"
            mgr._bind_port = 8799
            mgr._epoch = 1
            code = mgr.refresh_pairing_code()["pairing_code"]
            _sess, raw_tok = mgr.verify_and_consume_pair(code=code, client_ip="192.168.10.50")
            app = mgr._build_remote_app()
            client = TestClient(app, headers={"Host": "192.168.10.20:8799"})
            client.cookies.set(rc.SESSION_COOKIE_NAME, raw_tok)

            self.assertEqual(client.head("/remote").status_code, 200)
            self.assertEqual(client.head("/assets/app.js").status_code, 200)

            presets = client.get("/api/remote/presets").json()
            self.assertIn("yue", presets["song_defaults"]["languages"])
            self.assertEqual(presets["sfx_defaults"]["max_duration"], 380.0)

            lib = client.get("/api/remote/library").json()
            self.assertTrue(lib["items"])
            mh = lib["items"][0]["media_handle"]
            dh = lib["items"][0]["download_handle"]

            r_head_m = client.head(f"/api/remote/media/{mh}")
            self.assertEqual(r_head_m.status_code, 200)
            self.assertEqual(r_head_m.headers.get("cache-control"), "private, max-age=300, must-revalidate")
            self.assertEqual(client.head(f"/api/remote/download/{dh}").status_code, 200)


class TestSseShutdownPackagingAndAuditHealth(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.store = AgentStore(self.root)
        agent_api.reset_shutdown()

    def tearDown(self) -> None:
        agent_api.reset_shutdown()
        self.store.close()
        self.tmp.cleanup()

    def test_sse_stream_exits_cleanly_on_shutdown_signal(self) -> None:
        sess = self.store.create_session(title="SSE")
        run = self.store.create_run(sess["id"], "long task", {"command": "long task"})
        self.store.update_run(run["id"], status="running")
        self.store.append_event(run["id"], "run.started", {"command": "long task"})

        app = FastAPI()
        rt = AgentRuntime(self.store)
        app.include_router(agent_api.agent_router(self.store, rt, None))

        def _trigger_shutdown() -> None:
            time.sleep(0.2)
            agent_api.signal_shutdown()

        t = threading.Thread(target=_trigger_shutdown, daemon=True)
        t.start()
        t0 = time.monotonic()
        with TestClient(app) as client:
            res = client.get(f"/api/agent/runs/{run['id']}/stream")
        elapsed = time.monotonic() - t0
        t.join(timeout=2.0)
        self.assertEqual(res.status_code, 200)
        self.assertIn("run.started", res.text)
        self.assertLess(elapsed, 2.0, "SSE stream should exit promptly on shutdown")

    def test_packaging_tauri_capabilities_and_audit_health_sfx_check(self) -> None:
        repo = Path(__file__).resolve().parent.parent
        # Tauri capabilities cover bounded fallback port range 8788..8797.
        caps = json.loads((repo / "src-tauri/capabilities/default.json").read_text(encoding="utf-8"))
        urls = set(caps["remote"]["urls"])
        for port in range(8788, 8798):
            self.assertIn(f"http://127.0.0.1:{port}/*", urls)
            self.assertIn(f"http://localhost:{port}/*", urls)

        # build_sidecar HIDDEN_IMPORTS includes all 5 previously missing first-party modules.
        for mod in ("abc_transpose", "agent_api", "agent_profiles", "audio_mastering", "lora_utils"):
            self.assertIn(mod, build_sidecar.HIDDEN_IMPORTS)

        # requirements-dev.txt includes pytest and httpx.
        req_dev = (repo / "requirements-dev.txt").read_text(encoding="utf-8").lower()
        self.assertIn("pytest", req_dev)
        self.assertIn("httpx", req_dev)

        # audit_health checks Projects/sfx True Peak <= -0.5 dBTP.
        fake_home = self.root / "fake_home"
        sfx_dir = fake_home / "Music/Sonora/Projects/sfx"
        sfx_dir.mkdir(parents=True)
        (sfx_dir / "hot.wav").write_bytes(b"RIFF")
        (sfx_dir / "ok.wav").write_bytes(b"RIFF")

        def fake_probe(_ffmpeg, wav_path: Path):
            if wav_path.name == "hot.wav":
                return (-14.0, 0.3)
            return (-16.0, -1.0)

        with (
            patch.object(audit_health.Path, "home", return_value=fake_home),
            patch.object(audit_health.shutil, "which", return_value="/usr/bin/ffmpeg"),
            patch.object(audit_health, "_probe_ebur128", side_effect=fake_probe),
        ):
            results = {r.name: r for r in audit_health.check_audio_artifacts(samples=5)}
        self.assertEqual(results["sfx:hot.wav"].status, "WARN")
        self.assertEqual(results["sfx:ok.wav"].status, "PASS")


if __name__ == "__main__":
    unittest.main()
