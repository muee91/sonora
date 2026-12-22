"""L3 Producer Agent backend tests: store, verifier, tools, runtime, API."""

from __future__ import annotations

import math
import struct
import tempfile
import time
import unittest
import wave
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from agent_api import agent_router
from agent_runtime import AgentRuntime, RulePlanner
from agent_store import AgentStore
from agent_tools import ToolRegistry, ToolSpec, _schema
from agent_verifier import check_alignment, compare_takes, inspect_wav_file, verify_generation


def write_wav(path: Path, *, duration: float = 32.0, sample_rate: int = 4000, freq: float = 440.0, amp: float = 0.35, tail_silence: float = 0.0, clip: bool = False) -> Path:
    n = int(duration * sample_rate)
    tail_n = int(tail_silence * sample_rate)
    frames = bytearray()
    for i in range(n):
        if i >= n - tail_n or clip:
            v = 32767 if clip else 0
        else:
            v = int(amp * 32767 * math.sin(2 * math.pi * freq * i / sample_rate))
        frames += struct.pack("<h", v)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(bytes(frames))
    return path


class FakeBackend:
    def __init__(self, wav_path: Path, *, wav_duration: float = 32.0, compose_fail_times: int = 0, generate_delay: float = 0.0):
        self.wav_path = str(wav_path)
        self.wav_duration = wav_duration
        self.compose_fail_times = compose_fail_times
        self.generate_delay = generate_delay
        self.compose_calls: list[dict] = []
        self.generate_calls: list[dict] = []
        self.align_calls: list[dict] = []

    def engine_status(self):
        return {
            "engines": [{"id": "ace_music", "family": "ace", "ready": True, "edit": ["repaint", "extend"]}],
            "addons": {"ace_music": True},
            "summary": "1 engine ready",
        }

    def compose(self, **payload):
        self.compose_calls.append(payload)
        if len(self.compose_calls) <= self.compose_fail_times:
            raise RuntimeError("temporary compose outage")
        current = payload.get("current") if isinstance(payload.get("current"), dict) else {}
        draft = {
            "title": "夏夜",
            "style_prompt": "温暖女声，城市民谣，木吉他",
            "lyrics": "[verse]\n夏夜的风吹过窗口\n路灯把影子拉长\n[chorus]\n我们一起唱到天亮",
            "bpm": 96,
            "keyscale": "C major",
            "timesignature": "4/4",
            "duration_sec": 32,
            "language": "zh",
            "instrumental": False,
        }
        if current:
            draft["title"] = current.get("title") or draft["title"]
        return {"ok": True, "draft": draft, "provider": "fake-llm", "reply_note": "ok"}

    def generate(self, payload=None, **kwargs):
        payload = payload or {}
        self.generate_calls.append(dict(payload))
        if self.generate_delay:
            time.sleep(self.generate_delay)
        return {"ok": True, "audio_url": f"file://{self.wav_path}", "duration": self.wav_duration, "title": payload.get("title") or "夏夜", "model_id": payload.get("model_id") or "ace_music"}

    def align_lyrics(self, **kwargs):
        self.align_calls.append(kwargs)
        return {"alignment": {"mode": "asr", "total_lines": 2, "matched_lines": 2, "fallback_reason": "", "timings": [{"start": 1.0, "end": 4.0, "matched": True}, {"start": 5.0, "end": 9.0, "matched": True}]}}

    def resolve_audio_path(self, **kwargs):
        return self.wav_path

    def search(self, **kwargs):
        return []


class AgentStoreTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = AgentStore(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_session_run_events_traces_and_stats(self):
        sess = self.store.create_session("test", {"draft": {"title": "A"}})
        run = self.store.create_run(sess["id"], "写歌", {"command": "写歌"}, auto_approve=False)
        self.assertEqual(run["status"], "queued")
        self.store.update_run(run["id"], status="running")
        self.store.patch_run_state(run["id"], {"step_count": 1})
        self.store.request_cancel(run["id"])
        self.assertTrue(self.store.is_cancel_requested(run["id"]))
        e1 = self.store.append_event(run["id"], "run.started", {"a": 1})
        e2 = self.store.append_event(run["id"], "tool.completed", {"ok": True})
        self.assertLess(e1["seq"], e2["seq"])
        evs = self.store.list_events(run["id"], after=e1["seq"])
        self.assertEqual([e["type"] for e in evs], ["tool.completed"])
        self.store.record_tool_call(run["id"], 1, "compose_song", {"x": 1}, {"ok": True}, ok=True, duration_ms=12)
        self.store.record_tool_call(run["id"], 2, "generate_song", {}, {"ok": False}, ok=False, error="boom", duration_ms=8, attempt=1)
        traces = self.store.list_traces(run_id=run["id"])
        self.assertEqual(len(traces), 2)
        st = self.store.stats()
        self.assertEqual(st["tool_calls"], 2)
        self.assertAlmostEqual(st["tool_success_rate"], 0.5)
        self.assertEqual(st["tool_avg_ms"], 10)
        got = self.store.get_session(sess["id"])
        self.assertEqual(got["id"], sess["id"])

    def test_memory_upsert_search_and_delete(self):
        a = self.store.upsert_memory("preference", "vocal", "温暖女声，不要英文副歌")
        b = self.store.upsert_memory("preference", "vocal", "温暖女声，轻快副歌")
        self.assertEqual(a["id"], b["id"])
        items = self.store.list_memory()
        self.assertEqual(len(items), 1)
        self.assertIn("轻快副歌", items[0]["value"])
        found = self.store.search_memory("女声")
        self.assertTrue(found and found[0]["key"] == "vocal")
        self.assertTrue(self.store.delete_memory(items[0]["id"]))
        self.assertEqual(self.store.list_memory(), [])
        self.store.upsert_memory("taste", "genre", "city pop")
        self.assertTrue(self.store.delete_memory_by_key("taste", "genre"))

    def test_project_versions_restore_without_destroying_history(self):
        v1 = self.store.save_project_version(name="P", state={"draft": {"title": "v1"}, "takes": [{"id": 1}]}, provenance={"note": "one"})
        pid = v1["id"]
        v2 = self.store.save_project_version(pid, name="P", state={"draft": {"title": "v2"}, "takes": [{"id": 2}]}, provenance={"note": "two"})
        self.assertEqual(v2["version"], 2)
        latest = self.store.get_project_version(pid)
        self.assertEqual(latest["state"]["draft"]["title"], "v2")
        old = self.store.get_project_version(pid, 1)
        self.assertEqual(old["state"]["draft"]["title"], "v1")
        restored = self.store.restore_project_version(pid, 1)
        self.assertEqual(restored["version"], 3)
        self.assertEqual(restored["state"]["draft"]["title"], "v1")
        versions = self.store.list_project_versions(pid)
        self.assertEqual(sorted(v["version"] for v in versions), [1, 2, 3])
        self.assertEqual(self.store.project_stats(pid)["versions"], 3)


class VerifierTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_inspect_wav_good_silent_and_clipped(self):
        good = inspect_wav_file(write_wav(self.dir / "good.wav", duration=5.0))
        self.assertTrue(good["ok"])
        self.assertAlmostEqual(good["duration_sec"], 5.0, places=2)
        self.assertGreater(good["peak_dbfs"], -15)
        self.assertEqual(good["clipping_ratio"], 0.0)
        silent = inspect_wav_file(write_wav(self.dir / "silent.wav", duration=2.0, amp=0.0))
        self.assertTrue(silent["ok"])
        self.assertEqual(silent["silence_ratio"], 1.0)
        clipped = inspect_wav_file(write_wav(self.dir / "clip.wav", duration=2.0, clip=True))
        self.assertTrue(clipped["ok"])
        self.assertGreater(clipped["clipping_ratio"], 0.5)
        missing = inspect_wav_file(self.dir / "missing.wav")
        self.assertFalse(missing["ok"])

    def test_verify_generation_pass_and_fail_paths(self):
        good_path = write_wav(self.dir / "good.wav", duration=32.0)
        alignment = {"mode": "asr", "total_lines": 2, "matched_lines": 2, "fallback_reason": "", "timings": [{"start": 1, "end": 10, "matched": True}, {"start": 12, "end": 30, "matched": True}]}
        ok = verify_generation(
            {"audio_url": "file://good.wav", "duration": 32.0},
            audio_path=good_path,
            requested_duration=32.0,
            alignment=alignment,
            lyrics="line one\nline two",
        )
        self.assertTrue(ok["passed"], ok["issues"])
        self.assertEqual(ok["failures"], 0)
        self.assertEqual(ok["audio_url"], "file://good.wav")

        short_path = write_wav(self.dir / "short.wav", duration=2.0)
        bad = verify_generation({"audio_url": "file://short.wav", "duration": 2.0}, audio_path=short_path, requested_duration=90.0, lyrics="a\nb")
        self.assertFalse(bad["passed"])
        self.assertIn("时长严重偏离目标", bad["issues"])

        clipped = verify_generation({"audio_url": "file://clip.wav", "duration": 2.0}, audio_path=write_wav(self.dir / "clip.wav", duration=2.0, clip=True))
        self.assertFalse(clipped["passed"])
        self.assertIn("音频严重削波", clipped["issues"])

    def test_alignment_modes_and_compare(self):
        checks, issues, _ = check_alignment({"mode": "asr", "total_lines": 4, "matched_lines": 1, "timings": []}, duration=30)
        self.assertTrue(any(c["status"] == "fail" for c in checks))
        self.assertTrue(issues)
        checks2, _, _ = check_alignment({"mode": "estimated", "fallback_reason": "no_asr_installed"}, duration=30)
        self.assertEqual(checks2[0]["status"], "warn")
        checks3, _, _ = check_alignment(None, instrumental=True)
        self.assertEqual(checks3[0]["status"], "skip")
        a = {"passed": True, "score": 88, "duration": 32.0, "warnings": 0, "failures": 0, "metrics": {"wav": {"clipping_ratio": 0.0, "peak_dbfs": -8, "rms_dbfs": -15, "tail_silence_sec": 0}}}
        b = {"passed": False, "score": 50, "duration": 20.0, "warnings": 2, "failures": 1, "metrics": {"wav": {"clipping_ratio": 0.05, "peak_dbfs": 0, "rms_dbfs": -5, "tail_silence_sec": 3}}}
        cmp = compare_takes(a, b)
        self.assertEqual(cmp["winner"], "A")
        self.assertTrue(cmp["rows"])
        self.assertEqual(compare_takes(a, a)["winner"], "tie")


class ToolAndRuntimeTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.store = AgentStore(self.dir / "agent")
        self.wav = write_wav(self.dir / "take.wav", duration=32.0)
        self.backend = FakeBackend(self.wav, wav_duration=32.0)
        self.runtime = AgentRuntime(self.store, max_steps=8, max_tool_retries=1)

    def tearDown(self):
        self.tmp.cleanup()

    def test_registry_has_38_tools_and_validation(self):
        from agent_profiles import allowed_tools
        reg = ToolRegistry()
        names = {s.name for s in reg.specs(allowed=allowed_tools("song"))}
        self.assertEqual(len(names), 18)
        self.assertEqual(len(reg.specs()), 38)
        self.assertIn("compose_song", names)
        self.assertIn("compare_takes", names)
        with self.assertRaises(Exception):
            reg.validate_arguments("fix_lyrics", {})
        with self.assertRaises(Exception):
            reg.validate_arguments("no_such_tool", {})

    def test_compose_generate_verify_pipeline_autosnapshots_project(self):
        run = self.runtime.run_sync(command="写一首关于夏夜的歌", backend=self.backend, timeout=10)
        self.assertEqual(run["status"], "completed", run.get("error"))
        result = run["result"]
        self.assertEqual(result["status"], "completed")
        self.assertTrue(result["last_verification"]["passed"], result["last_verification"]["issues"])
        self.assertEqual(len(self.backend.compose_calls), 1)
        self.assertEqual(len(self.backend.generate_calls), 1)
        self.assertEqual(len(self.backend.align_calls), 1)
        self.assertEqual(result["draft"]["title"], "夏夜")
        self.assertIsNotNone(result["project_id"])
        self.assertEqual(result["project_version"], 1)
        events = self.store.list_events(run["id"])
        types = [e["type"] for e in events]
        self.assertEqual(types[0], "run.queued")
        self.assertIn("run.started", types)
        self.assertIn("run.completed", types)
        completed_tools = [e["payload"]["tool"] for e in events if e["type"] == "tool.completed"]
        self.assertEqual(completed_tools, ["compose_song", "generate_song", "evaluate_song"])
        traces = self.store.list_traces(run_id=run["id"])
        self.assertEqual(len(traces), 3)
        # Session context got the latest summary + draft
        session = self.store.get_session(run["session_id"])
        self.assertEqual(session["context"]["last_run_id"], run["id"])
        self.assertEqual(session["context"]["draft"]["title"], "夏夜")

    def test_auto_snapshot_disabled(self):
        rt = AgentRuntime(self.store, auto_snapshot=False)
        run = rt.run_sync(command="写一首歌", backend=self.backend, timeout=10)
        self.assertEqual(run["status"], "completed")
        self.assertIsNone(run["result"].get("project_id"))

    def test_approval_wait_then_approve_and_reject(self):
        run = self.runtime.start_run(command="写一首歌", backend=self.backend, auto_approve=False)
        rid = run["id"]
        # Wait until waiting_approval
        deadline = time.time() + 5
        status = ""
        while time.time() < deadline:
            cur = self.store.get_run(rid)
            status = cur["status"]
            if status == "waiting_approval":
                break
            time.sleep(0.02)
        self.assertEqual(status, "waiting_approval")
        state = self.store.get_run(rid)["state"]
        self.assertEqual(state["pending_tool"]["tool"], "generate_song")
        resumed = self.runtime.resume_run(rid, approve=True, backend=self.backend)
        self.assertIsNotNone(resumed)
        final = self.runtime.wait(rid, timeout=10)
        self.assertEqual(final["status"], "completed", final.get("error"))
        self.assertTrue(final["result"]["last_verification"]["passed"])
        self.assertEqual(len(self.backend.generate_calls), 1)

        # Reject path cancels without generating
        backend2 = FakeBackend(self.wav, wav_duration=32.0)
        run2 = self.runtime.start_run(command="写一首歌", backend=backend2, auto_approve=False)
        rid2 = run2["id"]
        deadline = time.time() + 5
        while time.time() < deadline:
            if self.store.get_run(rid2)["status"] == "waiting_approval":
                break
            time.sleep(0.02)
        rejected = self.runtime.resume_run(rid2, approve=False)
        self.assertEqual(rejected["status"], "cancelled")
        self.assertEqual(len(backend2.generate_calls), 0)

    def test_cancel_while_waiting_approval(self):
        run = self.runtime.start_run(command="写一首歌", backend=self.backend, auto_approve=False)
        rid = run["id"]
        deadline = time.time() + 5
        while time.time() < deadline:
            if self.store.get_run(rid)["status"] == "waiting_approval":
                break
            time.sleep(0.02)
        cancelled = self.runtime.cancel_run(rid)
        self.assertEqual(cancelled["status"], "cancelled")
        types = [e["type"] for e in self.store.list_events(rid)]
        self.assertIn("run.cancelled", types)

    def test_cancel_during_slow_generation(self):
        slow_backend = FakeBackend(self.wav, wav_duration=32.0, generate_delay=0.6)
        run = self.runtime.start_run(command="写一首歌", backend=slow_backend, auto_approve=True)
        rid = run["id"]
        deadline = time.time() + 5
        while time.time() < deadline:
            if any(t["tool"] == "generate_song" for t in self.store.list_traces(run_id=rid)) or any(e["type"] == "tool.started" and e["payload"].get("tool") == "generate_song" for e in self.store.list_events(rid)):
                break
            time.sleep(0.02)
        self.runtime.cancel_run(rid)
        final = self.runtime.wait(rid, timeout=5)
        self.assertEqual(final["status"], "cancelled")
        self.assertIn("run.cancelled", [e["type"] for e in self.store.list_events(rid)])

    def test_compose_failure_is_reported_not_crashed(self):
        failing = FakeBackend(self.wav, wav_duration=32.0, compose_fail_times=1)
        run = self.runtime.run_sync(command="写一首歌", backend=failing, timeout=10)
        self.assertEqual(run["status"], "completed")
        self.assertIn("写词失败", run["result"]["message"])
        self.assertEqual(len(failing.generate_calls), 0)

    def test_custom_planner_retry_and_fallback(self):
        reg = ToolRegistry()
        calls = {"n": 0, "fallback_emitted": False}

        def flaky(ctx, args):
            calls["n"] += 1
            if calls["n"] < 2:
                return {"ok": False, "summary": "busy", "code": "busy", "retryable": True}
            return {"ok": True, "summary": "recovered", "data": {"ok": 1}}

        reg.register(ToolSpec("flaky_tool", "flaky", _schema(), flaky, side_effect="read", retryable=True))

        class Planner:
            def __init__(self):
                self.done = False

            def __call__(self, state):
                if not self.done:
                    return {"thought": "try", "tool": "flaky_tool", "arguments": {}}
                return {"thought": "done", "tool": None, "arguments": {}, "final": {"message": "finished"}}

        planner = Planner()

        def factory(state):
            if state.get("observations"):
                planner.done = True
                return planner(state)
            return planner(state)

        rt = AgentRuntime(self.store, registry=reg, max_tool_retries=1)
        run = rt.run_sync(command="do it", planner_factory=factory, timeout=10)
        self.assertEqual(run["status"], "completed", run.get("error"))
        self.assertEqual(calls["n"], 2)
        types = [e["type"] for e in self.store.list_events(run["id"])]
        self.assertIn("tool.retry", types)
        self.assertEqual(sum(1 for e in self.store.list_events(run["id"]) if e["type"] == "tool.completed"), 1)

        # Planner exception falls back to RulePlanner (unknown-command final message)
        def broken(state):
            raise RuntimeError("planner down")

        run2 = self.runtime.run_sync(command="你好", planner_factory=broken, timeout=10)
        self.assertEqual(run2["status"], "completed")
        types2 = [e["type"] for e in self.store.list_events(run2["id"])]
        self.assertIn("planner.fallback", types2)

        # LLM exception falls back to RulePlanner as well
        def bad_llm(*args, **kwargs):
            raise RuntimeError("llm down")

        rt_llm = AgentRuntime(self.store, llm_call=bad_llm)
        run3 = rt_llm.run_sync(command="写一首歌", llm_config={"provider": "openai", "model": "x"}, backend=self.backend, timeout=10)
        self.assertEqual(run3["status"], "completed")
        types3 = [e["type"] for e in self.store.list_events(run3["id"])]
        self.assertIn("planner.fallback", types3)
        self.assertTrue(run3["result"]["last_verification"]["passed"])

    def test_rule_planner_routes_and_memory_and_projects(self):
        planner = RulePlanner()
        reg = self.runtime.registry

        def decide(command, state=None, context=None):
            st = {"command": command, "observations": [], "context": context or {}, "draft": {}, "takes": []}
            if state:
                st.update(state)
            return planner.decide(st, reg)

        self.assertEqual(decide("记住：我喜欢温暖女声")["tool"], "remember_preference")
        self.assertEqual(decide("查看当前引擎状态")["tool"], "inspect_engine")
        self.assertEqual(decide("把这首歌提取纯伴奏", context={"active_song_id": "s1", "songs": [{"id": "s1", "title": "A"}]})["tool"], "separate_stems")
        self.assertEqual(decide("检查一下当前歌曲有没有漏词", context={"active_song_id": "s1"})["tool"], "evaluate_song")
        self.assertEqual(decide("把这首歌改成钢琴独奏", context={"active_song_id": "s1", "songs": [{"id": "s1", "title": "A"}]})["tool"], "revoice_instrumental")
        self.assertEqual(decide("对比两个版本", state={"takes": [{"audio_url": "a"}, {"audio_url": "b"}]})["tool"], "compare_takes")
        self.assertEqual(decide("保存工程")["tool"], "save_project_version")
        r = decide("恢复 v2", context={"project_id": "p1"})
        self.assertEqual(r["tool"], "restore_project_version")
        self.assertEqual(r["arguments"]["version"], 2)
        no_timing = decide("改词修音", context={"active_song_id": "s1"})
        self.assertIsNone(no_timing.get("tool"))
        self.assertIn("时间区间", no_timing["final"]["message"])
        timed = decide("改词修音 10-14 秒", context={"active_song_id": "s1"})
        self.assertEqual(timed["tool"], "fix_lyrics")
        self.assertEqual(timed["arguments"]["start_sec"], 10.0)
        self.assertEqual(timed["arguments"]["end_sec"], 14.0)

        # Remember memory through runtime
        run = self.runtime.run_sync(command="记住：我喜欢温暖女声，不要英文副歌", timeout=5)
        self.assertEqual(run["status"], "completed")
        mem = self.store.list_memory()
        self.assertEqual(len(mem), 1)
        self.assertIn("温暖女声", str(mem[0]["value"]))

    def test_compare_takes_tool_through_runtime(self):
        self.runtime.run_sync(command="写一首歌", backend=self.backend, timeout=10)
        run = self.runtime.run_sync(command="对比两个版本", backend=self.backend, timeout=5)
        self.assertEqual(run["status"], "completed", run.get("error"))
        tools = [e["payload"].get("tool") for e in self.store.list_events(run["id"]) if e["type"] == "tool.completed"]
        self.assertTrue(any(t == "compare_takes" for t in tools) or "对比" in run["result"]["message"])

    def test_recover_stale_runs_after_restart(self):
        sess = self.store.create_session("stale", {})
        stale = self.store.create_run(sess["id"], "写歌", {"command": "写歌"}, auto_approve=True)
        waiting = self.store.create_run(sess["id"], "等待批准", {"command": "写歌"}, auto_approve=False)
        self.store.update_run(stale["id"], status="running")
        self.store.update_run(waiting["id"], status="waiting_approval")
        n = self.runtime.recover_stale_runs()
        self.assertEqual(n, 1)
        got = self.store.get_run(stale["id"])
        self.assertEqual(got["status"], "failed")
        self.assertEqual(got["error"], "interrupted_by_restart")
        self.assertIn("run.failed", [e["type"] for e in self.store.list_events(stale["id"])])
        self.assertEqual(self.store.get_run(waiting["id"])["status"], "waiting_approval")

    def test_sensitive_context_not_persisted(self):
        run = self.runtime.run_sync(
            command="查看当前引擎状态",
            context={"llm_api_key": "sk-secret", "api_key": "abc", "token": "tok", "draft": {"title": "d"}},
            backend=self.backend,
            timeout=5,
        )
        stored = self.store.get_run(run["id"])
        raw = str(stored)
        self.assertNotIn("sk-secret", raw)
        self.assertNotIn("tok", str(stored["state"].get("context")))


class ServerBridgeTests(unittest.TestCase):
    def test_bridge_status_and_request_models_are_compatible(self):
        from agent_server_backend import SonoraAgentBackend
        import server as srv

        backend = SonoraAgentBackend(srv)
        status = backend.engine_status()
        self.assertIn("engines", status)
        self.assertIn("summary", status)
        fields = backend._llm_fields({"provider": "openai", "model": "gpt", "base_url": "http://x", "api_key": "k"})
        self.assertEqual(fields["llm_provider"], "openai")
        self.assertEqual(fields["llm_model"], "gpt")
        self.assertEqual(fields["llm_api_key"], "k")

        # Request models must accept the payload shapes our tools/bridge produce.
        compose_req = srv.SongAiComposeReq(
            idea="写一首夏夜",
            language="zh",
            allow_language_infer=True,
            instrumental=False,
            model_id="auto",
            instruction="",
            current={"title": "", "style_prompt": "", "lyrics": "", "bpm": None, "keyscale": "", "timesignature": "", "duration_sec": None, "language": "zh", "instrumental": False},
            history=[],
            inspiration={"story": "", "keywords": "", "must_include": "", "avoid": "", "rhyme": "", "reference_lyrics": ""},
            section_target=None,
        )
        self.assertEqual(compose_req.model_id, "auto")
        song_req = srv.MusicSongReq(
            lyrics="line1\nline2",
            style_prompt="city pop, warm female vocal",
            route="text2music",
            instrumental=False,
            language="zh",
            duration_sec=32.0,
            bpm=96,
            keyscale="C major",
            timesignature="4/4",
            title="夏夜",
        )
        self.assertEqual(song_req.duration_sec, 32.0)
        align_req = srv.MusicSongAlignLyricsReq(audio_url="file:///tmp/a.wav", lyrics="line1", duration=32.0, language="zh")
        self.assertEqual(align_req.audio_url, "file:///tmp/a.wav")
        fix_req = srv.SongFixLyricsReq(source_song_url="file:///tmp/a.wav", lyrics="line1", start_sec=1.0, end_sec=2.0, style_prompt="pop", language="zh", bpm=96, keyscale="C major", timesignature="4/4", repaint_strength=0.92)
        self.assertEqual(fix_req.start_sec, 1.0)


class AgentApiTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.store = AgentStore(self.dir / "agent")
        self.wav = write_wav(self.dir / "take.wav", duration=32.0)
        self.backend = FakeBackend(self.wav, wav_duration=32.0)
        self.runtime = AgentRuntime(self.store, max_steps=8)
        app = FastAPI()
        app.include_router(agent_router(self.store, self.runtime, self.backend))
        self.client = TestClient(app)

    def tearDown(self):
        self.tmp.cleanup()

    def test_health_tools_memory_projects_and_stats(self):
        r = self.client.get("/api/agent/health")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["tools"], 38)
        self.assertEqual(set(r.json().get("profiles") or []), {"song", "voice", "sfx"})
        tools = self.client.get("/api/agent/tools").json()["tools"]
        self.assertEqual(len(tools), 38)
        self.assertIn("requires_approval", tools[0])

        saved = self.client.post("/api/agent/memory", json={"kind": "taste", "key": "genre", "value": "city pop"})
        self.assertEqual(saved.status_code, 200)
        mid = saved.json()["item"]["id"]
        self.assertEqual(len(self.client.get("/api/agent/memory").json()["items"]), 1)
        self.assertEqual(self.client.get("/api/agent/memory/search", params={"q": "city"}).json()["items"][0]["key"], "genre")
        self.assertEqual(self.client.delete(f"/api/agent/memory/{mid}").status_code, 200)
        self.assertEqual(self.client.delete(f"/api/agent/memory/{mid}").status_code, 404)
        self.assertEqual(self.client.post("/api/agent/memory", json={"key": "x"}).status_code, 422)

        p = self.client.post("/api/agent/projects", json={"name": "demo", "state": {"draft": {"title": "v1"}}, "note": "first"})
        self.assertEqual(p.status_code, 200)
        pid = p.json()["project"]["id"]
        v2 = self.client.post("/api/agent/projects", json={"project_id": pid, "state": {"draft": {"title": "v2"}}})
        self.assertEqual(v2.json()["project"]["version"], 2)
        got = self.client.get(f"/api/agent/projects/{pid}")
        self.assertEqual(got.json()["project"]["version"], 2)
        self.assertEqual(len(got.json()["versions"]), 2)
        restored = self.client.post(f"/api/agent/projects/{pid}/restore/1")
        self.assertEqual(restored.json()["project"]["version"], 3)
        self.assertEqual(restored.json()["project"]["state"]["draft"]["title"], "v1")
        self.assertEqual(self.client.get("/api/agent/projects/nope").status_code, 404)

        stats = self.client.get("/api/agent/stats").json()
        self.assertIn("runs_by_status", stats["stats"])
        self.assertEqual(len(stats["tools"]), 38)

    def test_run_lifecycle_and_sse_stream(self):
        resp = self.client.post("/api/agent/runs", json={
            "command": "写一首关于夏夜的歌",
            "context": {"draft": None, "active_song_title": "", "songs": []},
            "auto_approve": True,
            "llm_provider": "openai",
            "llm_model": "gpt",
            "llm_api_key": "secret-key",
        })
        self.assertEqual(resp.status_code, 200, resp.text)
        rid = resp.json()["run_id"]
        final = self.runtime.wait(rid, timeout=10)
        self.assertEqual(final["status"], "completed")
        detail = self.client.get(f"/api/agent/runs/{rid}").json()["run"]
        self.assertEqual(detail["status"], "completed")
        self.assertEqual(detail["result"]["draft"]["title"], "夏夜")
        self.assertTrue(detail["result"]["last_verification"]["passed"])
        self.assertNotIn("secret-key", str(detail))
        events = self.client.get(f"/api/agent/runs/{rid}/events").json()["events"]
        self.assertGreater(len(events), 3)
        # SSE replay after terminal must end with the stored events
        stream = self.client.get(f"/api/agent/runs/{rid}/stream")
        self.assertEqual(stream.status_code, 200)
        self.assertIn("event: run.completed", stream.text)
        self.assertIn("run.started", stream.text)
        self.assertEqual(self.client.get("/api/agent/runs/nope").status_code, 404)

    def test_run_validation_and_approval_flow(self):
        bad = self.client.post("/api/agent/runs", json={"command": ""})
        self.assertEqual(bad.status_code, 422)
        resp = self.client.post("/api/agent/runs", json={"command": "写一首歌", "auto_approve": False})
        rid = resp.json()["run_id"]
        deadline = time.time() + 5
        while time.time() < deadline:
            st = self.client.get(f"/api/agent/runs/{rid}").json()["run"]["status"]
            if st == "waiting_approval":
                break
            time.sleep(0.02)
        self.assertEqual(self.client.get(f"/api/agent/runs/{rid}").json()["run"]["status"], "waiting_approval")
        # approving a non-waiting run should 409 after completion
        approved = self.client.post(f"/api/agent/runs/{rid}/approve", json={})
        self.assertEqual(approved.status_code, 200, approved.text)
        final = self.runtime.wait(rid, timeout=10)
        self.assertEqual(final["status"], "completed")
        self.assertIn("run.completed", [e["type"] for e in self.store.list_events(rid)])
        self.assertEqual(self.client.post(f"/api/agent/runs/{rid}/approve", json={}).status_code, 409)

    def test_session_context_and_traces_endpoints(self):
        sess = self.client.post("/api/agent/sessions", json={"title": "s", "context": {"x": 1}}).json()["session"]
        sid = sess["id"]
        upd = self.client.post(f"/api/agent/sessions/{sid}/context", json={"context": {"x": 2}, "title": "s2"})
        self.assertEqual(upd.status_code, 200)
        self.assertEqual(upd.json()["session"]["title"], "s2")
        got = self.client.get(f"/api/agent/sessions/{sid}")
        self.assertEqual(got.status_code, 200)
        self.assertEqual(self.client.get("/api/agent/sessions/nope").status_code, 404)
        self.assertIn("traces", self.client.get("/api/agent/traces").json())

    def test_llm_decide_injects_active_song_lyrics_and_allows_direct_translation(self):
        import json

        captured = {}

        def fake_llm(user_prompt, system_prompt, llm_config=None, json_schema=None):
            captured["user"] = json.loads(user_prompt)
            captured["system"] = system_prompt
            return {
                "thought": "用户想翻译附加歌曲歌词，直接输出译文即可",
                "tool": None,
                "arguments": {},
                "final": {
                    "message": "中文译文：\n他独自抛弃了她\n留下她在空虚中燃烧",
                    "summary": "已翻译歌词",
                    "suggestions": ["用中文歌词重新翻唱"],
                },
            }

        rt = AgentRuntime(self.store, llm_call=fake_llm)
        run = rt.run_sync(
            command="这首歌的歌词翻译一下",
            profile="song",
            context={
                "active_song_id": "song-ru-1",
                "songs": [
                    {
                        "id": "song-ru-1",
                        "title": "Synthwave · 121",
                        "duration": 320,
                        "style_prompt": "Retrowave, punch drums",
                        "lyrics": "Бросил одну\nОставил гореть в пустоте",
                    }
                ],
            },
            llm_config={"provider": "openai", "model": "gpt-4o-mini", "api_key": "sk-test"},
            auto_approve=True,
            timeout=10,
        )
        self.assertEqual(run["status"], "completed")
        self.assertIn("翻译外语歌词", captured["system"])
        self.assertEqual(captured["user"]["active_song"]["id"], "song-ru-1")
        self.assertIn("Бросил одну", captured["user"]["active_song"]["lyrics"])
        self.assertIn("中文译文", run["result"]["message"])

    def test_llm_decide_keeps_command_and_observations_before_large_board_context(self):
        import json

        captured = {}

        def fake_llm(user_prompt, system_prompt, llm_config=None, json_schema=None):
            captured["raw"] = user_prompt
            captured["user"] = json.loads(user_prompt)
            return {
                "thought": "answer directly",
                "tool": None,
                "arguments": {},
                "final": {"message": "ok", "summary": "ok", "suggestions": []},
            }

        rt = AgentRuntime(self.store, llm_call=fake_llm)
        huge_voices = [
            {"id": f"v{i}", "name": f"Voice {i}", "description": "x" * 600}
            for i in range(40)
        ]
        run = rt.run_sync(
            command="帮我分析一下哪种语气最适合这段台词",
            profile="voice",
            context={"voices": huge_voices, "quick_history": [{"text": "y" * 2000}] * 10},
            llm_config={"provider": "openai", "model": "gpt-4o-mini", "api_key": "sk-test"},
            auto_approve=True,
            timeout=10,
        )
        self.assertEqual(run["status"], "completed")
        self.assertEqual(captured["user"]["command"], "帮我分析一下哪种语气最适合这段台词")
        self.assertLess(captured["raw"].index('"command"'), captured["raw"].index('"board_context"'))

    def test_compare_takes_supports_songs_and_sfx(self):
        from agent_tools import ToolContext, tool_compare_takes

        ctx = ToolContext(
            run_id="r_cmp",
            store=self.store,
            context={
                "songs": [
                    {"id": "s1", "title": "Song A", "audio_url": "/workspace_audio/songs/a.wav", "duration": 180.0},
                    {"id": "s2", "title": "Song B", "audio_url": "/workspace_audio/songs/b.wav", "duration": 190.0},
                ],
                "sfx_history": [
                    {"id": "fx1", "prompt": "Rain", "audio_url": "/workspace_audio/sfx/fx1.wav", "duration": 8.0},
                ],
            },
        )
        res = tool_compare_takes(ctx, {"take_a_index": 0, "take_b_index": 1})
        self.assertTrue(res["ok"], res)
        self.assertIn("comparison", res["data"])
        res_sfx = tool_compare_takes(ctx, {"take_a_index": 0, "take_b_index": 2})
        self.assertTrue(res_sfx["ok"], res_sfx)

    def test_repaint_section_forwards_metadata_to_backend(self):
        from agent_tools import ToolContext, tool_repaint_section

        seen = {}

        class RepaintBackend:
            def repaint(self, *, payload, llm_config=None):
                seen.update(payload)
                return {"audio_url": "/workspace_audio/songs/repainted.wav", "duration": 120.0}

        ctx = ToolContext(
            run_id="r_rp",
            store=self.store,
            backend=RepaintBackend(),
            context={
                "songs": [
                    {
                        "id": "s1",
                        "title": "Song A",
                        "audio_url": "/workspace_audio/songs/a.wav",
                        "duration": 120.0,
                        "language": "yue",
                        "model_id": "ace_step_15",
                        "bpm": 92,
                        "keyscale": "G minor",
                        "timesignature": "4/4",
                    }
                ]
            },
        )
        res = tool_repaint_section(
            ctx,
            {"song_id": "s1", "start_sec": 10, "end_sec": 20, "repaint_strength": 0.75},
        )
        self.assertTrue(res["ok"], res)
        self.assertEqual(seen.get("language"), "yue")
        self.assertEqual(seen.get("model_id"), "ace_step_15")
        self.assertEqual(seen.get("bpm"), 92)
        self.assertEqual(seen.get("keyscale"), "G minor")
        self.assertEqual(seen.get("timesignature"), "4/4")
        self.assertEqual(seen.get("repaint_strength"), 0.75)


if __name__ == "__main__":
    unittest.main()