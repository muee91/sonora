import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from fastapi import HTTPException
from pydantic import ValidationError

from flash_native import Flash, Launch


class NativeFlashTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.flash = Flash(self.root)
        self.sid = "a" * 32

    def test_missing_runtime_never_probes_external_service(self):
        with patch("flash_native.http.client.HTTPConnection") as http:
            with self.assertRaises(HTTPException):
                self.flash.start(Launch())
            http.assert_not_called()

    def test_local_paths_and_scale(self):
        with self.assertRaises(ValidationError):
            Launch(scale=3)
        (self.root / "flash").touch()
        with self.assertRaises(HTTPException):
            self.flash.start(Launch(lora="../weights"))

    def test_busy_release(self):
        self.flash.process = Mock()
        self.flash.process.poll.return_value = None
        self.flash.request = Mock(
            side_effect=[{"out": str(self.root / "outputs")}, {"queued": ["one"]}]
        )
        with self.assertRaises(HTTPException):
            self.flash.release()
        self.flash.process.terminate.assert_not_called()

    def test_initial_event_file_race(self):
        self.flash.sessions.add(self.sid)
        missing = HTTPException(400,"No such file or directory (os error 2)")
        self.flash.request = Mock(side_effect=[missing, {"events":[]}, missing])
        with patch("flash_native.time.sleep"):
            self.assertEqual(self.flash.read_events(self.sid,0), {"events":[]})
            with self.assertRaises(HTTPException):
                self.flash.read_events(self.sid,1)
        self.assertEqual(self.flash.request.call_count,3)

    def test_reject_path_before_request(self):
        self.flash.request = Mock()
        with self.assertRaises(HTTPException):
            self.flash.save("../info", self.root, float)
        self.flash.request.assert_not_called()

    def test_import_and_preserve_previous_audio_on_failure(self):
        def respond(path, output=None, post=False):
            if path == "service/config":
                return {"out": str(self.root / "outputs")}
            if path.endswith("/score"):
                self.assertTrue(post)
                return {"abc": "X:1"}
            if output:
                import wave
                with wave.open(output, "wb") as wav:
                    wav.setparams((2, 3, 48000, 0, "NONE", "not compressed"))
                    wav.writeframes(bytes(60))
                return
            return {
                "status": "complete",
                "options": {"abc": True, "seed": 7},
                "song": {"title": "Trio"},
            }

        self.flash.request = respond
        song = self.flash.save(self.sid, self.root, lambda _: 24)
        self.assertEqual((song["abcScore"], song["seed"]), ("X:1", 7))
        dest = self.root / Path(song["audioUrl"]).name
        dest.write_bytes(b"original")
        with self.assertRaises(HTTPException):
            self.flash.save(self.sid, self.root, lambda _: 0)
        self.assertEqual(dest.read_bytes(), b"original")
        self.assertEqual(list(self.root.iterdir()), [dest])

    def test_paused_session_holds_slot(self):
        self.flash.sessions.add(self.sid)
        self.flash.process = Mock()
        self.flash.process.poll.return_value = None
        self.flash.request = Mock(
            side_effect=[{"out": str(self.root / "outputs")}, {}, {"status": "paused"}]
        )
        with self.assertRaises(HTTPException):
            self.flash.release()
        self.flash.process.terminate.assert_not_called()

    def test_routes_validate_and_forward(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        import flash_native

        app = FastAPI()
        with patch.object(flash_native, "worker", self.flash):
            app.include_router(flash_native.router(self.root, float, Mock(), Mock()))
            client = TestClient(app)
            path = "/api/music/flash/sessions"
            self.flash.check = Mock()
            self.flash.request = Mock(
                return_value={"id": self.sid, "batch": [self.sid]}
            )
            self.assertEqual(
                client.post(
                    path, json={"caption": "warm piano", "batch": 5}
                ).status_code,
                422,
            )
            self.assertEqual(
                client.get(
                    path + "/" + self.sid + "/pcm?start=0&end=1536001"
                ).status_code,
                422,
            )
            self.assertEqual(
                client.post(path + "/" + self.sid + "/shutdown").status_code, 422
            )
            self.flash.request.assert_not_called()
            self.assertEqual(
                client.post(
                    path,
                    json={
                        "caption": "guitar",
                        "retake": self.sid,
                        "seconds": 8,
                        "seed": 74,
                    },
                ).status_code,
                200,
            )
            self.flash.request.assert_called_once_with(
                "sessions/" + self.sid + "/retake",
                post=True,
                body={"seconds": 8.0, "seed": 74},
            )
            self.assertIn(self.sid, self.flash.sessions)
            response = client.post(
                path, json={"caption": "piano", "retake": self.sid, "seconds": 7.7}
            )
            self.assertEqual(response.status_code, 200)
            self.assertIsInstance(
                self.flash.request.call_args.kwargs["body"]["seed"], int
            )
            prefix = "K:C\nC|"
            body = {"caption": "piano", "retake": self.sid, "abc_prefix": prefix}
            self.assertEqual(
                client.post(path, json={**body, "seconds": 1}).status_code, 422
            )
            self.assertEqual(client.post(path, json=body).status_code, 200)
            sent = self.flash.request.call_args.kwargs["body"]
            self.assertEqual(sent["abc_prefix"], prefix)
            self.assertTrue(sent["music"])
            self.assertNotIn("seconds", sent)
            events = self.root / "outputs" / "versions" / self.sid / "events.jsonl"
            events.parent.mkdir(parents=True)
            events.write_text('{"event":"abc","text":"K:C\\nC|"}')
            self.assertEqual(
                client.get(path + "/" + self.sid + "/original-score").json(),
                {"abc": prefix},
            )
            self.flash.request.return_value = {"events": [], "status": "complete"}
            self.assertEqual(
                client.get(path + "/" + self.sid + "/events?since=25").status_code, 200
            )
            self.assertNotIn(self.sid, self.flash.sessions)

    def test_adapter_resolution_and_wrong_model(self):
        import json
        from flash_native import adapter_file

        folder = self.root / "loras" / "piano"
        folder.mkdir(parents=True)
        file = folder / "adapter_model.safetensors"
        for target in ("dit", "lm"):
            header = json.dumps(
                {
                    "__metadata__": {"target": target},
                    "layers/0/q_proj/lora_A": {
                        "dtype": "F16",
                        "shape": [4, 4],
                        "data_offsets": [0, 32],
                    },
                }
            ).encode()
            file.write_bytes(len(header).to_bytes(8, "little") + header + b"data")
            if target == "dit":
                with self.assertRaises(HTTPException):
                    adapter_file(str(folder))
            else:
                self.assertEqual(adapter_file(str(folder)), file)
        (folder / "pytorch_lora_weights.safetensors").touch()
        with self.assertRaises(HTTPException):
            adapter_file(str(folder))

    def test_library_recovery_and_trash_boundaries(self):
        import json
        from flash_native import session_entry, trash_session

        folder = self.root / "outputs" / "versions" / self.sid
        folder.mkdir(parents=True)
        trash = self.root / "trash"
        trash.mkdir()
        wav = self.root / "studio.wav"
        wav.write_bytes(b"original")
        meta = dict(
            id=self.sid,
            options={"music": True},
            status="running",
            saved_status="paused",
            checkpoint="compute-123.npz",
        )
        record = folder / "session.json"
        record.write_text(json.dumps(meta))
        self.assertFalse(session_entry(folder, False)["paused"])
        (folder / meta["checkpoint"]).touch()
        self.assertTrue(session_entry(folder, False)["paused"])
        self.assertFalse(session_entry(folder, True)["paused"])
        for invalid in (self.sid, "../other", "b" * 32):
            with self.assertRaises(HTTPException):
                trash_session(self.root, invalid, trash)
        meta.update(status="complete", saved_status="complete")
        record.write_text(json.dumps(meta))
        trash_session(self.root, self.sid, trash)
        self.assertFalse(folder.exists())
        self.assertTrue((next(trash.iterdir()) / "session.json").exists())
        self.assertEqual(wav.read_bytes(), b"original")

    def test_recovery_tracks_worker_and_blocks_live_cleanup(self):
        import flash_native
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        app = FastAPI()
        with patch.object(flash_native, "worker", self.flash):
            app.include_router(flash_native.router(self.root, float, Mock(), Mock()))
            client = TestClient(app)
            self.flash.check = Mock()
            self.flash.request = Mock(return_value={"status": "queued"})
            path = "/api/music/flash/"
            self.assertEqual(
                client.post(path + "sessions/" + self.sid + "/resume").status_code, 200
            )
            self.assertIn(self.sid, self.flash.sessions)
            self.assertEqual(
                client.post(path + "library/" + self.sid + "/trash").status_code, 409
            )

    def test_offline_read_events_and_save_terminal_session(self):
        import json
        import wave
        import numpy as np

        session_dir = self.root / "outputs" / "versions" / self.sid
        session_dir.mkdir(parents=True)
        meta = {
            "id": self.sid,
            "status": "complete",
            "saved_status": "complete",
            "options": {
                "model": "ace-step-1.5",
                "step_lm": "4B",
                "step_dit": "xl-sft",
                "step_vae": "official",
                "caption": "bright summer pop",
                "lyrics": "[verse]\nsunshine",
                "language": "zh",
                "seed": 42,
            },
        }
        (session_dir / "session.json").write_text(json.dumps(meta))
        (session_dir / "song.json").write_text(json.dumps({"title": "汽水味的夏天"}))
        (session_dir / "events.jsonl").write_text(
            "\n".join([
                json.dumps({"seq": 1, "event": "status", "status": "running"}),
                json.dumps({"seq": 2, "event": "audio", "end": 48000}),
                json.dumps({"seq": 3, "event": "status", "status": "complete"}),
            ])
        )
        # 0.5s stereo float32 quiet sine-like audio
        t = np.linspace(0, 0.5, 24000, endpoint=False, dtype="<f4")
        pcm = np.stack([0.1 * np.sin(2 * np.pi * 440 * t), 0.1 * np.sin(2 * np.pi * 440 * t)], axis=1)
        (session_dir / "audio.f32").write_bytes(pcm.tobytes())

        # Worker is offline (self.flash.process is None) -> falls back to disk for terminal session
        ev = self.flash.read_events(self.sid, 1)
        self.assertEqual(ev["status"], "complete")
        self.assertEqual([e["seq"] for e in ev["events"]], [2, 3])

        song = self.flash.save(self.sid, self.root, lambda p: 0.5)
        self.assertEqual(song["title"], "汽水味的夏天")
        self.assertEqual(song["modelId"], "step_native")
        self.assertEqual(song["stepLm"], "4B")
        self.assertEqual(song["stepDit"], "xl-sft")
        dest = self.root / Path(song["audioUrl"]).name
        with wave.open(str(dest), "rb") as wav:
            self.assertEqual((wav.getnchannels(), wav.getsampwidth(), wav.getframerate()), (2, 3, 48000))
            self.assertEqual(wav.getnframes(), 24000)

        # Non-terminal on-disk session must still raise 409 Flash 未启动
        meta.update(status="running", saved_status="running")
        (session_dir / "session.json").write_text(json.dumps(meta))
        with self.assertRaises(HTTPException) as ctx:
            self.flash.read_events(self.sid, 0)
        self.assertEqual(ctx.exception.status_code, 409)
        with self.assertRaises(HTTPException) as ctx:
            self.flash.save(self.sid, self.root, lambda p: 0.5)
        self.assertEqual(ctx.exception.status_code, 409)

        # Non-existent session must still raise 409 Flash 未启动
        with self.assertRaises(HTTPException) as ctx:
            self.flash.read_events("b" * 32, 0)
        self.assertEqual(ctx.exception.status_code, 409)

    def test_release_idle_grace_after_completion(self):
        self.flash.sessions.add(self.sid)
        self.flash.process = Mock()
        self.flash.process.poll.return_value = None
        self.flash.request = Mock(
            side_effect=[
                {"out": str(self.root / "outputs")},
                {},
                {"status": "complete"},
            ]
        )
        with self.assertRaises(HTTPException) as ctx:
            self.flash.release(idle_grace_sec=120.0)
        self.assertEqual(ctx.exception.status_code, 409)
        self.flash.process.terminate.assert_not_called()
        # Session was collected, so manual release (idle_grace_sec=0.0) succeeds immediately
        self.flash.request = Mock(side_effect=[{"out": str(self.root / "outputs")}, {}])
        self.assertEqual(self.flash.release(), {"ok": True})

    def test_idle_reaper_refreshes_flash_activity_on_busy_409(self):
        import server

        fake = Mock()
        fake.running.return_value = True
        fake.release.side_effect = HTTPException(409, "请先停止生成或等待完成")
        prev = server._LAST_HEAVY_ACTIVITY.get("flash")
        try:
            server._LAST_HEAVY_ACTIVITY["flash"] = 1.0
            with (
                patch.object(server.flash_native, "worker", fake),
                patch.object(server.time, "monotonic", return_value=500.0),
            ):
                released = server._release_inactive_engines(stale_before=100.0)
            self.assertEqual(released, [])
            fake.release.assert_called_once_with(idle_grace_sec=120.0)
            self.assertEqual(server._LAST_HEAVY_ACTIVITY["flash"], 500.0)
        finally:
            if prev is None:
                server._LAST_HEAVY_ACTIVITY.pop("flash", None)
            else:
                server._LAST_HEAVY_ACTIVITY["flash"] = prev

    def test_save_calls_normalize_only_for_non_edit_songs(self):
        import json
        import numpy as np

        session_dir = self.root / "outputs" / "versions" / self.sid
        session_dir.mkdir(parents=True)
        t = np.linspace(0, 0.25, 12000, endpoint=False, dtype="<f4")
        pcm = np.stack([0.1 * np.sin(2 * np.pi * 440 * t), 0.1 * np.sin(2 * np.pi * 440 * t)], axis=1)
        (session_dir / "audio.f32").write_bytes(pcm.tobytes())

        for is_edit in (False, True):
            opts = {"model": "ace-step-1.5", "caption": "test"}
            if is_edit:
                opts["edit"] = {"kind": "repaint", "start": 0.0, "end": 0.2}
            meta = {"id": self.sid, "status": "complete", "saved_status": "complete", "options": opts}
            (session_dir / "session.json").write_text(json.dumps(meta))
            norm = Mock()
            self.flash.save(self.sid, self.root, lambda p: 0.25, normalize=norm)
            if is_edit:
                norm.assert_not_called()
            else:
                norm.assert_called_once()

    def test_flash_cover_restores_evicted_worker_after_transcribe(self):
        import flash_native
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        source = self.root / "flash_source.wav"
        source.write_bytes(b"RIFFdata")
        opts = Launch()
        self.flash.options = opts
        self.flash.process = Mock()
        self.flash.process.poll.return_value = None
        activate = Mock()

        def transcribe(_path):
            # Simulate SheetSage2 heavy addon evicting the idle Flash worker
            self.flash.process = None
            return {"abc": "X:1\nK:C\nC|"}

        def fake_start(launch_opts):
            self.assertEqual(launch_opts, opts)
            self.flash.process = Mock()
            self.flash.process.poll.return_value = None
            return {"port": flash_native.PORT}

        app = FastAPI()
        with patch.object(flash_native, "worker", self.flash):
            self.flash.start = Mock(side_effect=fake_start)
            self.flash.poll_engine = Mock(return_value={"readiness": "ready"})
            self.flash.check = Mock()
            self.flash.request = Mock(return_value={"id": self.sid, "batch": [self.sid]})
            app.include_router(
                flash_native.router(
                    self.root,
                    lambda _p: 30.0,
                    activate,
                    Mock(),
                    resolve_audio=lambda _u: source,
                    transcribe_score=transcribe,
                )
            )
            client = TestClient(app)
            resp = client.post(
                "/api/music/flash/sessions",
                json={"caption": "cover song", "source_song_url": "/workspace_audio/songs/flash_source.wav"},
            )
            self.assertEqual(resp.status_code, 200, resp.text)
            activate.assert_called_once_with("flash")
            self.flash.start.assert_called_once_with(opts)

    def test_save_reuses_cached_result_until_invalidated(self):
        import wave

        def respond(path, output=None, post=False):
            if path == "service/config":
                return {"out": str(self.root / "outputs")}
            if output:
                with wave.open(output, "wb") as wav:
                    wav.setparams((2, 3, 48000, 0, "NONE", "not compressed"))
                    wav.writeframes(bytes(60))
                return
            return {
                "status": "complete",
                "options": {"seed": 11, "caption": "warm"},
                "song": {"title": "Cached"},
            }

        self.flash.request = respond
        normalize = Mock()
        first = self.flash.save(self.sid, self.root, lambda _: 12.0, normalize=normalize)
        second = self.flash.save(self.sid, self.root, lambda _: 12.0, normalize=normalize)
        self.assertEqual(first, second)
        self.assertEqual(normalize.call_count, 1)

        self.flash.invalidate_saved(self.sid)
        third = self.flash.save(self.sid, self.root, lambda _: 12.0, normalize=normalize)
        self.assertEqual(third["id"], "flash-" + self.sid)
        self.assertEqual(normalize.call_count, 2)

    def test_background_autosave_completes_without_frontend_poll(self):
        import time
        import wave
        import flash_native
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        state = {"status": "running"}
        normalize = Mock()
        self.flash.autosave_interval = 0.02
        self.flash.process = Mock()
        self.flash.process.poll.return_value = None
        self.flash.check = Mock()

        def respond(path, output=None, post=False, body=None):
            if path == "service/config":
                return {"out": str(self.root / "outputs")}
            if path == "sessions" and post:
                return {"id": self.sid, "batch": [self.sid]}
            if output:
                with wave.open(output, "wb") as wav:
                    wav.setparams((2, 3, 48000, 0, "NONE", "not compressed"))
                    wav.writeframes(bytes(60))
                return
            return {
                "status": state["status"],
                "options": {"music": True, "seed": 21, "caption": "night"},
                "song": {"title": "Night Walk"},
            }

        self.flash.request = respond
        app = FastAPI()
        with patch.object(flash_native, "worker", self.flash):
            app.include_router(
                flash_native.router(
                    self.root,
                    lambda _: 18.0,
                    Mock(),
                    Mock(),
                    normalize=normalize,
                )
            )
            client = TestClient(app)
            resp = client.post("/api/music/flash/sessions", json={"caption": "night"})
            self.assertEqual(resp.status_code, 200, resp.text)
            self.assertIn(self.sid, self.flash.sessions)

            state["status"] = "complete"
            dest = self.root / f"flash_{self.sid}.wav"
            deadline = time.monotonic() + 1.5
            while time.monotonic() < deadline and (
                not dest.is_file() or self.sid in self.flash.sessions
            ):
                time.sleep(0.02)

            self.assertTrue(dest.is_file(), "background auto-save did not write WAV")
            self.assertNotIn(self.sid, self.flash.sessions)
            self.assertEqual(normalize.call_count, 1)

            save_resp = client.post(f"/api/music/flash/save/{self.sid}")
            self.assertEqual(save_resp.status_code, 200, save_resp.text)
            self.assertEqual(save_resp.json()["id"], "flash-" + self.sid)
            self.assertEqual(normalize.call_count, 1)

    def test_events_long_poll_returns_immediately_on_terminal_status(self):
        import time
        import flash_native
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        self.flash.read_events = Mock(
            side_effect=[
                {"status": "running", "events": []},
                {"status": "complete", "events": []},
            ]
        )
        app = FastAPI()
        with patch.object(flash_native, "worker", self.flash):
            app.include_router(flash_native.router(self.root, float, Mock(), Mock()))
            client = TestClient(app)
            t0 = time.monotonic()
            resp = client.get(f"/api/music/flash/sessions/{self.sid}/events?since=0&wait=1.5")
            elapsed = time.monotonic() - t0
            self.assertEqual(resp.status_code, 200, resp.text)
            self.assertEqual(resp.json()["status"], "complete")
            self.assertLess(elapsed, 1.0)
            self.assertEqual(self.flash.read_events.call_count, 2)

    def test_step_cover_and_repaint_round_up_non_integer_and_short_duration(self):
        import flash_native
        from ace_native import StepRecipe
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        source = self.root / "step_source.wav"
        source.write_bytes(b"RIFFdata")
        recipe = StepRecipe(lm="4B", dit="xl-sft", vae="official")
        self.flash.options = Launch(step=recipe)
        self.flash.process = Mock()
        self.flash.process.poll.return_value = None
        self.flash.check = Mock()
        captured_payloads = []

        def fake_create_cover(payload, path, dur):
            captured_payloads.append((payload, dur))
            return {"id": self.sid, "batch": [self.sid]}

        self.flash.create_cover = Mock(side_effect=fake_create_cover)
        probed = {"duration": 183.42}
        app = FastAPI()
        with patch.object(flash_native, "worker", self.flash):
            app.include_router(
                flash_native.router(
                    self.root,
                    lambda _p: probed["duration"],
                    Mock(),
                    Mock(),
                    resolve_audio=lambda _u: source,
                )
            )
            client = TestClient(app)
            r_cover = client.post(
                "/api/music/flash/sessions",
                json={
                    "caption": "step cover",
                    "step": recipe.model_dump(),
                    "source_song_url": "/workspace_audio/songs/step_source.wav",
                },
            )
            self.assertEqual(r_cover.status_code, 200, r_cover.text)
            self.assertEqual(captured_payloads[-1][0]["duration"], 184.0)
            self.assertTrue(float(captured_payloads[-1][0]["duration"]).is_integer())

            r_repaint = client.post(
                "/api/music/flash/sessions",
                json={
                    "caption": "step repaint",
                    "step": recipe.model_dump(),
                    "source_song_url": "/workspace_audio/songs/step_source.wav",
                    "edit": {"kind": "repaint", "start": 10.0, "end": 25.0},
                },
            )
            self.assertEqual(r_repaint.status_code, 200, r_repaint.text)
            self.assertEqual(captured_payloads[-1][0]["duration"], 184.0)
            self.assertTrue(float(captured_payloads[-1][0]["duration"]).is_integer())

            probed["duration"] = 6.2
            r_short = client.post(
                "/api/music/flash/sessions",
                json={
                    "caption": "short step cover",
                    "step": recipe.model_dump(),
                    "source_song_url": "/workspace_audio/songs/step_source.wav",
                },
            )
            self.assertEqual(r_short.status_code, 200, r_short.text)
            self.assertEqual(captured_payloads[-1][0]["duration"], 10.0)

    def test_readiness_touch_require_idle_loading_and_original_score_safety(self):
        import flash_native
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        touch = Mock()
        self.flash.process = Mock()
        self.flash.process.poll.return_value = None
        self.flash.check = Mock()
        self.flash.request = Mock(return_value={"readiness": "loading"})
        with self.assertRaises(HTTPException) as ctx:
            self.flash.require_idle()
        self.assertEqual(ctx.exception.status_code, 409)

        self.flash.request = Mock(return_value={"readiness": "warming"})
        with self.assertRaises(HTTPException) as ctx:
            self.flash.require_idle()
        self.assertEqual(ctx.exception.status_code, 409)

        app = FastAPI()
        with patch.object(flash_native, "worker", self.flash):
            self.flash.poll_engine = Mock(return_value={"readiness": "warming"})
            app.include_router(flash_native.router(self.root, float, Mock(), touch))
            client = TestClient(app)
            r = client.get("/api/music/flash/readiness")
            self.assertEqual(r.status_code, 200)
            touch.assert_called_once_with("flash")

            events = self.root / "outputs" / "versions" / self.sid / "events.jsonl"
            events.parent.mkdir(parents=True)
            events.write_text('{bad json\n{"event":"abc","text":"K:G\\nG|"}\n', encoding="utf-8")
            self.assertEqual(
                client.get(f"/api/music/flash/sessions/{self.sid}/original-score").json(),
                {"abc": "K:G\nG|"},
            )

            outside = self.root / "outside.jsonl"
            outside.write_text('{"event":"abc","text":"SECRET"}', encoding="utf-8")
            events.unlink()
            events.symlink_to(outside)
            self.assertEqual(
                client.get(f"/api/music/flash/sessions/{self.sid}/original-score").json(),
                {"abc": ""},
            )

    def test_background_autosave_invokes_on_saved_callback(self):
        import time
        import wave
        import flash_native
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        on_saved = Mock()
        state = {"status": "running"}
        self.flash.autosave_interval = 0.02
        self.flash.process = Mock()
        self.flash.process.poll.return_value = None
        self.flash.check = Mock()

        def respond(path, output=None, post=False, body=None):
            if path == "service/config":
                return {"out": str(self.root / "outputs")}
            if path == "sessions" and post:
                return {"id": self.sid, "batch": [self.sid]}
            if output:
                with wave.open(output, "wb") as wav:
                    wav.setparams((2, 3, 48000, 0, "NONE", "not compressed"))
                    wav.writeframes(bytes(60))
                return
            return {
                "status": state["status"],
                "options": {"music": True, "seed": 9, "caption": "dawn"},
                "song": {"title": "Dawn"},
            }

        self.flash.request = respond
        app = FastAPI()
        with patch.object(flash_native, "worker", self.flash):
            app.include_router(
                flash_native.router(
                    self.root,
                    lambda _: 15.0,
                    Mock(),
                    Mock(),
                    on_saved=on_saved,
                )
            )
            client = TestClient(app)
            resp = client.post("/api/music/flash/sessions", json={"caption": "dawn"})
            self.assertEqual(resp.status_code, 200, resp.text)
            state["status"] = "complete"
            deadline = time.monotonic() + 1.5
            while time.monotonic() < deadline and on_saved.call_count == 0:
                time.sleep(0.02)
            on_saved.assert_called_once()
            self.assertEqual(on_saved.call_args.args[0]["id"], "flash-" + self.sid)
