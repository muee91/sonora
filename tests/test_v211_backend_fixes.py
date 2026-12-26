"""Focused unit tests for Sonora v2.1.1 backend P1 & P2 fixes."""

from __future__ import annotations

import base64
import hashlib
import io
import json
import math
import tempfile
import threading
import time
import unittest
import wave
import zipfile
from pathlib import Path
from unittest.mock import Mock, patch

import numpy as np
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

import audio_mastering
import audiocpp_addons
import download_mirrors
import flash_native
import model_download
import paths_config
import server
import sfx_engine
import sfx_worker
import song_dispatch
import song_projects


def _make_pcm16_wav_bytes(
    *,
    sr: int = 48000,
    channels: int = 2,
    duration_sec: float = 0.5,
    amp: float = 0.25,
    freq: float = 440.0,
) -> bytes:
    n = int(round(sr * duration_sec))
    t = np.arange(n, dtype=np.float64) / float(sr)
    sig = amp * np.sin(2.0 * math.pi * freq * t)
    if channels == 2:
        data = np.stack([sig, sig], axis=1)
    else:
        data = sig[:, None]
    ints = np.clip(np.rint(data * 32767.0), -32768, 32767).astype("<i2")
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setparams((channels, 2, sr, 0, "NONE", "not compressed"))
        wf.writeframes(ints.tobytes())
    return buf.getvalue()


class MiddlewareBodyLimitTests(unittest.TestCase):
    """Item 1: /api/music/cover (310 MB) and /api/music/projects/import (530 MB) limits."""

    def setUp(self):
        self.client = TestClient(server.app)

    def test_music_cover_allows_up_to_310mb_and_rejects_above(self):
        # 200 MB Content-Length should NOT be rejected by middleware with 413.
        # (Empty body will fail FastAPI multipart validation with 400/422, not 413.)
        r_ok = self.client.post(
            "/api/music/cover",
            headers={"content-length": str(200 * 1024 * 1024)},
        )
        self.assertNotEqual(r_ok.status_code, 413)

        r_over = self.client.post(
            "/api/music/cover",
            headers={"content-length": str(311 * 1024 * 1024)},
        )
        self.assertEqual(r_over.status_code, 413)

    def test_projects_import_allows_up_to_530mb_and_rejects_above(self):
        r_ok = self.client.post(
            "/api/music/projects/import",
            headers={"content-length": str(400 * 1024 * 1024)},
        )
        self.assertNotEqual(r_ok.status_code, 413)

        r_over = self.client.post(
            "/api/music/projects/import",
            headers={"content-length": str(531 * 1024 * 1024)},
        )
        self.assertEqual(r_over.status_code, 413)


class AddonCancelTests(unittest.TestCase):
    """Item 2: Streaming & /v1/tasks/run cancel surfaces TASK_CANCELLED (499) + pre-lock cancel preserved."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name)
        self.mgr = audiocpp_addons.AudioCppAddonManager(root, root / "work")

    def test_loopback_task_stream_raises_task_cancelled_when_aborted(self):
        def fake_raw(_payload, **_kw):
            # Simulate cancel_active_task shutting down server mid-stream -> truncated response.
            self.mgr._task_cancel_event.set()
            raise RuntimeError("audio.cpp 流式响应未返回最终音频结果")

        with patch.object(self.mgr, "_loopback_task_stream_raw", side_effect=fake_raw):
            with self.assertRaises(RuntimeError) as ctx:
                self.mgr._loopback_task_stream({"model": "m", "request": {}})
        self.assertIn("TASK_CANCELLED", str(ctx.exception))

    def test_prelock_cancel_survives_reset_task_cancel_inside_infer_lock(self):
        # Request enters task_cancel_scope during FFmpeg prep, then cancel fires before _infer_lock.
        with self.mgr.task_cancel_scope("song"):
            res = self.mgr.cancel_active_task({"song"})
            self.assertTrue(res["cancelled"])
            # Entering _infer_lock calls reset_task_cancel(); must NOT wipe the live cancel.
            self.mgr.reset_task_cancel()
            self.assertTrue(self.mgr.is_task_cancelled())
            with self.assertRaises(RuntimeError) as ctx:
                self.mgr._raise_if_cancelled()
            self.assertIn("TASK_CANCELLED", str(ctx.exception))
        # After scope exits and finish clears, a subsequent fresh request is NOT cancelled.
        self.mgr._finish_task_cancel()
        self.assertFalse(self.mgr.is_task_cancelled())

    def test_all_task_wrappers_surface_task_cancelled_and_reset_flag(self):
        wav_path = Path(self.tmp.name) / "ref.wav"
        wav_path.write_bytes(_make_pcm16_wav_bytes(duration_sec=0.1))

        def cancel_mid_run(_path, **_kw):
            self.mgr._task_cancel_event.set()
            raise RuntimeError("audio.cpp addon connection error: closed")

        with (
            patch.object(self.mgr, "_ensure_addon_loaded", return_value="m"),
            patch.object(self.mgr, "_ensure_server_running_for_model"),
            patch.object(self.mgr, "_loopback_request", side_effect=cancel_mid_run),
        ):
            with self.assertRaisesRegex(RuntimeError, "TASK_CANCELLED"):
                self.mgr.generate_song_heartmula(lyrics="la la", tags="pop")
            self.assertFalse(self.mgr.is_task_cancelled())

            with self.assertRaisesRegex(RuntimeError, "TASK_CANCELLED"):
                self.mgr.generate_stable_audio_gguf(gguf_path=wav_path, prompt="rain")
            self.assertFalse(self.mgr.is_task_cancelled())

            with self.assertRaisesRegex(RuntimeError, "TASK_CANCELLED"):
                self.mgr.run_voice_conversion(wav_path, wav_path)
            self.assertFalse(self.mgr.is_task_cancelled())

            with self.assertRaisesRegex(RuntimeError, "TASK_CANCELLED"):
                self.mgr.synthesize_tts_cosyvoice3(text="hello", ref_audio_path=wav_path)
            self.assertFalse(self.mgr.is_task_cancelled())

    def test_6stem_allowlists_ids_and_validates_riff_header(self):
        wav_path = Path(self.tmp.name) / "mix.wav"
        wav_bytes = _make_pcm16_wav_bytes(sr=44100, duration_sec=0.1)
        wav_path.write_bytes(wav_bytes)
        out_dir = Path(self.tmp.name) / "stems"
        b64_ok = base64.b64encode(wav_bytes).decode("ascii")
        b64_bad = base64.b64encode(b"NOT_A_WAV_FILE_PAYLOAD_DATA" * 4).decode("ascii")
        fake_res = {
            "named_audio_outputs": [
                {"id": "../../escape", "audio": b64_ok},
                {"id": "vocals", "audio": b64_ok},
                {"id": "drums", "audio": b64_bad},
            ]
        }
        with (
            patch.object(self.mgr, "_run_ffmpeg_helper"),
            patch.object(self.mgr, "_ensure_addon_loaded", return_value="bs6"),
            patch.object(self.mgr, "_loopback_request", return_value=(200, fake_res)),
        ):
            stems = self.mgr.separate_stems_6_bs_roformer(wav_path, out_dir)
        self.assertEqual(list(stems.keys()), ["vocals"])
        self.assertFalse((self.tmp.name / Path("escape.wav")).exists())
        self.assertFalse((out_dir / "drums.wav").exists())


class FlashAdmissionAndSaveLockTests(unittest.TestCase):
    """Items 3 & 4: SheetSage2 runs inside songs.lease(); Flash.save releases worker.lock during DSP."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.flash = flash_native.Flash(self.root)
        self.sid = "a" * 32

    def test_flash_cover_rejects_409_before_sheetsage2_when_admission_busy(self):
        source = self.root / "src.wav"
        source.write_bytes(_make_pcm16_wav_bytes(duration_sec=0.2))
        transcribe = Mock(return_value={"abc": "X:1\nK:C\nC|"})

        app = FastAPI()
        with patch.object(flash_native, "worker", self.flash):
            app.include_router(
                flash_native.router(
                    self.root,
                    lambda _p: 10.0,
                    Mock(),
                    Mock(),
                    resolve_audio=lambda _u: source,
                    transcribe_score=transcribe,
                )
            )
            client = TestClient(app)
            # Hold admission from another render.
            with song_dispatch.songs.admission():
                resp = client.post(
                    "/api/music/flash/sessions",
                    json={"caption": "cover", "source_song_url": "/workspace_audio/songs/src.wav"},
                )
        self.assertEqual(resp.status_code, 409)
        transcribe.assert_not_called()

    def test_flash_save_does_not_hold_worker_lock_during_normalize_and_skips_cache_on_failure(self):
        session_dir = self.root / "outputs" / "versions" / self.sid
        session_dir.mkdir(parents=True)
        t = np.linspace(0, 0.25, 12000, endpoint=False, dtype="<f4")
        pcm = np.stack([0.1 * np.sin(2 * math.pi * 440 * t)] * 2, axis=1)
        (session_dir / "audio.f32").write_bytes(pcm.tobytes())
        # Stopped session with abc=True and events.jsonl fallback.
        meta = {
            "id": self.sid,
            "status": "stopped",
            "saved_status": "stopped",
            "options": {"model": "flash", "caption": "test", "abc": True},
        }
        (session_dir / "session.json").write_text(json.dumps(meta))
        (session_dir / "events.jsonl").write_text(
            json.dumps({"event": "abc", "text": "X:1\nK:C\nC D E F|"}) + "\n"
        )

        lock_acquired_from_other_thread = threading.Event()
        entered_normalize = threading.Event()
        release_normalize = threading.Event()

        def slow_normalize(_path):
            entered_normalize.set()
            release_normalize.wait(timeout=3.0)
            return False  # Simulate FFmpeg normalization failure

        result_holder: dict = {}

        def run_save():
            result_holder["song"] = self.flash.save(
                self.sid, self.root, lambda _p: 0.25, normalize=slow_normalize
            )

        th = threading.Thread(target=run_save)
        th.start()
        self.assertTrue(entered_normalize.wait(timeout=3.0))
        # Another thread must be able to acquire worker.lock immediately while normalize runs.
        got = self.flash.lock.acquire(blocking=False)
        if got:
            lock_acquired_from_other_thread.set()
            self.flash.lock.release()
        release_normalize.set()
        th.join(timeout=5.0)

        self.assertTrue(lock_acquired_from_other_thread.is_set())
        # Stopped session recovered ABC score from events.jsonl fallback.
        self.assertIn("X:1", result_holder["song"]["abcScore"])
        # Failed normalization must NOT cache the unnormalized WAV in _saved_cache.
        self.assertNotIn((self.sid, str(self.root.resolve())), self.flash._saved_cache)


class MirrorAndDownloaderTests(unittest.TestCase):
    """Item 5: ModelScope master rewrite guard, Content-Length check, reachable official fallback."""

    def test_modelscope_only_rewrites_main_or_master_revs(self):
        pinned = "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/6cfb9fb92f11caa4c99665eff95f9ed44daad818/file.gguf"
        urls_pinned = download_mirrors.resolve_download_urls(pinned, source="cn")
        self.assertFalse(any("modelscope.cn" in u for u in urls_pinned))
        self.assertIn("https://hf-mirror.com/audio-cpp/audio.cpp-gguf/resolve/6cfb9fb92f11caa4c99665eff95f9ed44daad818/file.gguf", urls_pinned)
        self.assertIn(pinned, urls_pinned)

        main_url = "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/file.gguf"
        urls_main = download_mirrors.resolve_download_urls(main_url, source="cn")
        self.assertTrue(any("modelscope.cn" in u for u in urls_main))

    def test_http_200_missing_content_length_does_not_truncate_part(self):
        with tempfile.TemporaryDirectory() as td:
            part = Path(td) / "m.part"
            part.write_bytes(b"existing-prefix")
            cancel = threading.Event()

            def captive_portal(_url, _span=None):
                resp = io.BytesIO(b"<html>login</html>")
                resp.status = 200
                resp.headers = {}  # chunked response, no Content-Length
                return resp

            with patch.object(model_download, "request", captive_portal):
                with self.assertRaises(OSError):
                    model_download.transfer("https://example.invalid/m", part, 100, cancel, False, lambda _: None)
            self.assertEqual(part.read_bytes(), b"existing-prefix")

    def test_download_reaches_third_official_mirror_and_resets_range_posture(self):
        with tempfile.TemporaryDirectory() as td:
            dest = Path(td) / "model.bin"
            part = dest.with_suffix(".part")
            data = b"0123456789abcdef" * 2
            sha = hashlib.sha256(data).hexdigest()
            part.write_bytes(data[:4])
            cancel = threading.Event()
            seen = []

            def responder(url, span=None):
                seen.append((url, span))
                if url != "https://official.invalid/m":
                    # First two mirrors reject Range and return wrong length on 200.
                    resp = io.BytesIO(b"err")
                    resp.status = 200
                    resp.headers = {"Content-Length": "3"}
                    return resp
                # Third mirror serves proper 206 resume.
                first, last = span[6:].split("-")
                start, end = int(first), int(last) if last else len(data) - 1
                resp = io.BytesIO(data[start : end + 1])
                resp.status = 206
                resp.headers = {
                    "Content-Range": f"bytes {start}-{end}/{len(data)}",
                    "Content-Length": str(end - start + 1),
                }
                return resp

            mirrors = ["https://ms.invalid/m", "https://hfm.invalid/m", "https://official.invalid/m"]
            with (
                patch.object(model_download, "BLOCK", 4),
                patch.object(model_download, "resolve_download_urls", return_value=mirrors),
                patch.object(model_download, "request", responder),
                patch.object(cancel, "wait"),
            ):
                model_download.download("https://official.invalid/m", dest, part, len(data), sha, cancel)
            self.assertEqual(dest.read_bytes(), data)
            # First request to official mirror must resume with Range (multi=True, restart=False).
            official_calls = [span for u, span in seen if u == "https://official.invalid/m"]
            self.assertTrue(official_calls and official_calls[0] == "bytes=4-7")


class MasteringAndSfxPeakTests(unittest.TestCase):
    """Item 6: True-Peak SFX normalizer, -32 dBFS/50ms song tail threshold, Windows peak_db."""

    def test_detect_and_guard_song_tail_triggers_at_minus_32_dbfs(self):
        with tempfile.TemporaryDirectory() as td:
            wav_p = Path(td) / "mid_tail.wav"
            # Amplitude 0.045 -> RMS ~0.032 (~-30 dBFS): above -32 dBFS (0.025) but below old -26 dBFS.
            wav_p.write_bytes(_make_pcm16_wav_bytes(sr=48000, channels=2, duration_sec=3.5, amp=0.045))
            truncated, rms_db = audio_mastering.detect_and_guard_song_tail(wav_p)
            self.assertTrue(truncated)
            self.assertIsNotNone(rms_db)
            self.assertGreater(rms_db, -32.0)

    def test_normalize_sfx_wav_limits_when_true_peak_exceeds_minus_1_dbtp(self):
        with tempfile.TemporaryDirectory() as td:
            wav_p = Path(td) / "isp.wav"
            wav_p.write_bytes(_make_pcm16_wav_bytes(sr=44100, channels=2, duration_sec=0.5, amp=0.85))
            # Force _measure_wav_loudness_metrics to report TP = +0.3 dBTP while sample peak < -1.2 dBFS.
            with patch.object(server, "_measure_wav_loudness_metrics", return_value=(-16.5, 0.3)):
                with patch.object(server.subprocess, "run") as m_run:
                    def fake_ffmpeg(cmd, **_kw):
                        Path(cmd[-1]).write_bytes(wav_p.read_bytes())
                        r = Mock(returncode=0, stderr="")
                        return r
                    m_run.side_effect = fake_ffmpeg
                    gain = server.normalize_sfx_wav(wav_p)
            self.assertEqual(gain, 0.0)
            m_run.assert_called_once()
            cmd_str = " ".join(m_run.call_args.args[0])
            self.assertIn("aresample=176400", cmd_str)
            self.assertIn("alimiter=limit=-1.2dB:attack=3:release=40:level=false", cmd_str)

    def test_sfx_engine_measure_wav_peak_db_returns_real_value(self):
        wav_bytes = _make_pcm16_wav_bytes(sr=44100, channels=2, duration_sec=0.1, amp=0.5)
        peak_db = sfx_engine.SfxEngineManager._measure_wav_peak_db(wav_bytes)
        self.assertAlmostEqual(peak_db, -6.02, delta=0.1)


class LlmAndSelfUpdateTests(unittest.TestCase):
    """Item 7: local_llm idle reaper, <think> stripping, balanced JSON, frozen check-update, npm error."""

    def test_strip_unclosed_think_and_balanced_json_parse(self):
        raw = '<think>reasoning {not json</think>prefix {"a": 1, "b": {"c": "x}y"}} trailing {"ignored": 2}'
        self.assertEqual(server._parse_json_response(raw), {"a": 1, "b": {"c": "x}y"}})

        unclosed = '{"ok": true}\n<think>truncated thought without closing tag'
        self.assertEqual(server._parse_json_response(unclosed), {"ok": True})

    def test_local_llm_idle_reaper_respects_busy_and_120s_grace(self):
        prev = dict(server._LAST_HEAVY_ACTIVITY)
        try:
            now = time.monotonic()
            # Within 120s post-completion grace -> must NOT unload even if stale_before > last_act.
            server._LAST_HEAVY_ACTIVITY["local_llm"] = now - 30.0
            with (
                patch.object(server.local_llm_manager, "is_running", return_value=True),
                patch.object(server.local_llm_manager, "is_busy", return_value=False),
                patch.object(server.local_llm_manager, "unload") as m_unload,
                patch.object(server.flash_native.worker, "running", return_value=False),
                patch.object(server.breeze_manager, "is_running", return_value=False),
                patch.object(server.addon_manager, "is_heavy_model_loaded", return_value=False),
                patch.object(server.sfx_manager, "is_running", return_value=False),
            ):
                released = server._release_inactive_engines(stale_before=now - 10.0)
                self.assertNotIn("local_llm", released)
                m_unload.assert_not_called()

                # Past 120s grace and idle -> unloads local_llm.
                server._LAST_HEAVY_ACTIVITY["local_llm"] = now - 700.0
                released2 = server._release_inactive_engines(stale_before=now - 600.0)
                self.assertIn("local_llm", released2)
                m_unload.assert_called_once()
        finally:
            server._LAST_HEAVY_ACTIVITY.clear()
            server._LAST_HEAVY_ACTIVITY.update(prev)

    def test_frozen_check_update_skips_raw_main_version_fallback(self):
        import urllib.error

        err403 = urllib.error.HTTPError("https://api.github.com/x", 403, "Forbidden", {}, None)
        with (
            patch.object(server, "IS_FROZEN", True),
            patch("urllib.request.urlopen", side_effect=err403) as m_open,
        ):
            res = server._fetch_latest_github_version("muee91/sonora", "2.1.0")
        self.assertEqual(res["latest_version"], "")
        self.assertEqual(res["source"], "github_release_unavailable")
        # Never fetched raw.githubusercontent.com/.../main/VERSION
        for call in m_open.call_args_list:
            req = call.args[0]
            self.assertNotIn("raw.githubusercontent.com", req.full_url)

    def test_collect_busy_engines_detects_agent_and_remote(self):
        fake_thread = Mock()
        fake_thread.is_alive.return_value = True
        fake_rt = Mock()
        fake_rt._active_lock = threading.RLock()
        fake_rt._threads = {"run1": fake_thread}

        fake_rm = Mock()
        fake_rm.tasks.get_active_record.return_value = Mock(status="running")

        with (
            patch.object(server.breeze_manager, "is_busy", return_value=False),
            patch.object(server.addon_manager, "is_busy", return_value=False),
            patch.object(server.sfx_manager, "is_busy", return_value=False),
            patch.object(server.local_llm_manager, "is_busy", return_value=False),
            patch.object(server.flash_native.worker, "installation", return_value={"installing": False}),
            patch.object(server.flash_native.worker, "running", return_value=False),
            patch.object(server.flash_native.worker, "sessions", set()),
            patch.object(server, "agent_runtime", fake_rt),
            patch.object(server, "remote_manager", fake_rm),
        ):
            busy = server._collect_busy_engines()
        self.assertIn("AI 制作人 Agent", busy)
        self.assertIn("远程控制任务", busy)

    def test_source_update_fails_explicitly_when_npm_missing_and_frontend_changed(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / ".git").mkdir()
            (root / "VERSION").write_text("2.1.0\n")
            (root / "requirements.txt").write_text("fastapi\n")
            (root / "frontend").mkdir()
            (root / "frontend" / "package.json").write_text("{}")

            state = {"pulled": False}

            def fake_cmd(cmd, *_a, **_kw):
                if cmd[:2] == ["git", "remote"]:
                    return "https://github.com/muee91/sonora.git"
                if cmd[:3] == ["git", "rev-parse", "--abbrev-ref"]:
                    return "main"
                if cmd[:2] == ["git", "status"]:
                    return ""
                if cmd[:2] == ["git", "rev-parse"]:
                    return "bbbb2222" if state["pulled"] else "aaaa1111"
                if cmd[:2] == ["git", "pull"]:
                    state["pulled"] = True
                    return "Updating"
                if cmd[:2] == ["git", "diff"]:
                    return "frontend/src/App.tsx\n"
                return ""

            with (
                patch.object(server, "BASE_DIR", root),
                patch.object(server, "VERSION_FILE", root / "VERSION"),
                patch.object(server, "IS_FROZEN", False),
                patch.object(server, "_collect_busy_engines", return_value=[]),
                patch.object(server.shutil, "which", side_effect=lambda x: "/usr/bin/git" if x == "git" else None),
                patch.object(server, "_run_update_cmd", side_effect=fake_cmd),
            ):
                with self.assertRaises(HTTPException) as ctx:
                    server.api_app_update()
            self.assertEqual(ctx.exception.status_code, 500)


class P2SecurityAndResilienceTests(unittest.TestCase):
    """Item 8: zip-bomb cap, durationSec=900, corrupt snapshot skip, sfx_worker auth, Windows paths."""

    def test_song_projects_duration_900_corrupt_skip_and_zip_bomb_cap(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            songs = root / "songs"
            songs.mkdir()
            app = FastAPI()
            app.include_router(song_projects.router(root, songs))
            client = TestClient(app)

            data = dict.fromkeys(song_projects.FIELDS, "")
            data.update(
                composerMode="custom",
                language="zh",
                route="text2music",
                repaintMode="balanced",
                editFade="auto",
                extendGoal="auto",
                durationSec=900,
                repaintStart=0,
                repaintEnd=5,
                repaintStrength=0.85,
                coverStrength=0.85,
                extendManualOffset=0,
                extendDraftPending=False,
                instrumental=False,
            )
            good = {"time": 12345, "data": data}
            self.assertEqual(client.post("/api/music/projects", json=good).status_code, 200)

            # Write a corrupt snapshot alongside the valid one: index and media_references must skip it.
            (root / "song-projects" / "99999.json").write_text("{corrupt json", encoding="utf-8")
            idx = client.get("/api/music/projects")
            self.assertEqual(idx.status_code, 200)
            self.assertEqual(len(idx.json()["projects"]), 1)
            files, ids = song_projects.media_references(root)
            self.assertEqual(files, set())
            self.assertEqual(ids, set())

            # Zip bomb cap: streaming reader rejects when uncompressed bytes exceed cap even if header lies.
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                zf.writestr("song.json", "x" * 2048)
            buf.seek(0)
            with zipfile.ZipFile(buf, "r") as zf:
                info = zf.getinfo("song.json")
                info.file_size = 10  # forged small declared size
                info.CRC = 0
                with patch.object(zf, "open", return_value=io.BytesIO(b"x" * 2048)):
                    with self.assertRaises(ValueError):
                        song_projects._read_zip_limited(zf, info, 512)
                # Real deflate stream > cap without forged header is also rejected before full read.
                info_real = zf.getinfo("song.json")
                info_real.file_size = 512  # forged at cap boundary while real stream is 2048 bytes
                with self.assertRaises((ValueError, zipfile.BadZipFile)):
                    song_projects._read_zip_limited(zf, info_real, 512)

    def test_sfx_worker_token_and_host_guard_and_start_lock_busy(self):
        client = TestClient(sfx_worker.app)
        with patch.object(sfx_worker, "_WORKER_TOKEN", "secret-tok-123"):
            r_no_tok = client.get("/health")
            self.assertEqual(r_no_tok.status_code, 403)
            r_bad_host = client.get("/health", headers={"host": "evil.example", "x-sonora-worker-token": "secret-tok-123"})
            self.assertEqual(r_bad_host.status_code, 403)
            r_ok = client.get("/health", headers={"x-sonora-worker-token": "secret-tok-123"})
            self.assertEqual(r_ok.status_code, 200)

        with tempfile.TemporaryDirectory() as td:
            mgr = sfx_engine.SfxEngineManager(Path(td), Path(td) / "work")
            self.assertFalse(mgr.is_busy())
            with mgr._start_lock:
                self.assertTrue(mgr.is_busy())

    def test_paths_config_sanitizes_commas_and_windows_reserved_names(self):
        with tempfile.TemporaryDirectory() as td:
            out_dir = Path(td)
            p_comma = paths_config.unique_export_path(out_dir, "My Song, Remix.wav")
            self.assertNotIn(",", p_comma.name)
            p_reserved = paths_config.unique_export_path(out_dir, "CON.wav")
            self.assertEqual(p_reserved.stem, "_CON")
            p_nul = paths_config.unique_export_path(out_dir, "nul.mp3")
            self.assertEqual(p_nul.stem, "_nul")

    def test_reveal_file_allows_live_work_dir_before_restart(self):
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            old_ws = tmp / "old_ws"
            new_ws = tmp / "new_ws"
            old_ws.mkdir()
            new_ws.mkdir()
            track = old_ws / "takes" / "live.wav"
            track.parent.mkdir(parents=True)
            track.write_bytes(b"RIFF")
            with (
                patch.object(server, "WORK_DIR", old_ws),
                patch.object(
                    server,
                    "resolve_storage_paths",
                    return_value={"export_dir": tmp / "exports", "workspace_dir": new_ws},
                ),
                patch.object(server, "reveal_file_in_os") as m_reveal,
            ):
                res = server.api_storage_reveal_file(server.RevealFileReq(path=str(track)))
            self.assertTrue(res["ok"])
            self.assertTrue(res["revealed"])
            m_reveal.assert_called_once_with(track.resolve())


if __name__ == "__main__":
    unittest.main()
