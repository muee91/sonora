import io
import hashlib
import threading
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from audiocpp_addons import AudioCppAddonManager


class DownloadRanges(unittest.TestCase):
    def test_bad_offset_and_truncated_body_are_not_published(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            manager = AudioCppAddonManager(root, root / "work")
            target = root / "test.bin"
            partial = root / "test.bin.part"
            partial.write_bytes(b"ab")

            def response(start, body):
                data = io.BytesIO(body)
                data.status = 206
                data.headers = {
                    "Content-Range": f"bytes {start}-5/6",
                    "Content-Length": str(6 - start),
                }
                return data

            cancel = threading.Event()
            with (
                patch.object(cancel, "wait"),
                patch(
                    "audiocpp_addons.urllib.request.urlopen",
                    side_effect=[
                        response(1, b"bcdef"),
                        response(2, b"cd"),
                        response(4, b"ef"),
                    ],
                ) as requests,
            ):
                manager._download_file_with_progress(
                    "https://example.invalid/test",
                    target,
                    "ace_step",
                    "test",
                    0,
                    6,
                    expected_bytes=6,
                    cancel_event=cancel,
                    expected_digest=hashlib.sha256(b"abcdef").hexdigest(),
                )
            self.assertEqual(target.read_bytes(), b"abcdef")
            self.assertEqual(
                [x.args[0].get_header("Range") for x in requests.call_args_list],
                ["bytes=2-", "bytes=2-", "bytes=4-"],
            )


class NativeDownloadTests(unittest.TestCase):
    def setUp(self):

        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.dest = Path(self.temp.name) / "model"
        self.part = self.dest.with_suffix(".part")
        self.cancel = threading.Event()
        self.data = b"abcdefghijklmnopqrstuvwxyz"
        self.sha = hashlib.sha256(self.data).hexdigest()
        self.spans = []

    def respond(self, url, span=None):
        self.spans.append(span)
        first, last = span[6:].split("-") if span else ("0", "")
        start, end = int(first), int(last) if last else len(self.data) - 1
        data = io.BytesIO(self.data[start : end + 1])
        data.status = 206 if span else 200
        data.headers = {
            "Content-Range": f"bytes {start}-{end}/{len(self.data)}",
            "Content-Length": str(end - start + 1),
        }
        return data

    def run_download(self, responder, progress=lambda n: None):
        import model_download as md

        with patch.object(md, "BLOCK", 4), patch.object(md, "request", responder):
            return md.download(
                "https://example.invalid/model",
                self.dest,
                self.part,
                len(self.data),
                self.sha,
                self.cancel,
                progress,
            )

    def test_resume_after_cancel(self):
        from model_download import Paused

        with self.assertRaises(Paused):
            self.run_download(
                self.respond, lambda n: self.cancel.set() if n >= 8 else None
            )
        self.assertEqual(self.part.read_bytes(), self.data[:8])
        self.assertFalse(self.dest.exists())
        self.cancel.clear()
        self.spans.clear()
        self.run_download(self.respond)
        self.assertEqual(self.spans[0], "bytes=8-11")
        self.assertEqual(self.dest.read_bytes(), self.data)

    def test_range_ignored_keeps_working_origin(self):
        requests = []

        def no_ranges(url, span):
            requests.append(url)
            return self.respond(url)

        with patch("model_download.resolve_download_urls", return_value=["local", "remote"]):
            self.run_download(no_ranges)
        self.assertEqual(requests, ["local", "local"])
        self.assertEqual(self.dest.read_bytes(), self.data)

    def test_range_ignored_restarts_cleanly(self):
        self.part.write_bytes(b"bad")
        self.run_download(lambda url, span: self.respond(url))
        self.assertEqual(self.dest.read_bytes(), self.data)
        self.assertEqual(len(self.spans), 2)

    def test_corrupt_content_never_replaces_existing_file(self):
        self.dest.write_bytes(b"old")
        self.sha = "0" * 64
        with patch.object(self.cancel, "wait"), self.assertRaises(RuntimeError):
            self.run_download(self.respond)
        self.assertEqual(self.dest.read_bytes(), b"old")
        self.assertFalse(self.part.exists())

    def test_bad_segment_falls_back_to_contiguous_prefix(self):
        def malformed(url, span):
            response = self.respond(url, span)
            if span == "bytes=4-7":
                response.headers = {}
            return response

        self.run_download(malformed)
        self.assertIn("bytes=4-", self.spans)
        self.assertEqual(self.dest.read_bytes(), self.data)

    def test_persistent_bad_range_retries_without_range(self):
        self.part.write_bytes(self.data[:3])

        def malformed(url, span=None):
            response = self.respond(url, span)
            response.headers = {"Content-Length": str(len(self.data))} if span is None else {}
            return response

        self.run_download(malformed)
        self.assertEqual(self.spans, ["bytes=3-6", "bytes=3-", None])
        self.assertEqual(self.dest.read_bytes(), self.data)

    def test_addon_replaces_same_size_corruption_after_verification(self):
        root = self.dest.parent
        manager = AudioCppAddonManager(root, root / "work")
        self.dest.write_bytes(b"x" * len(self.data))
        with (
            patch("model_download.BLOCK", 4),
            patch("model_download.request", self.respond),
        ):
            for _ in range(2):
                manager._download_file_with_progress(
                    "https://example.invalid/model",
                    self.dest,
                    "ace_step",
                    "test",
                    0,
                    len(self.data),
                    expected_bytes=len(self.data),
                    expected_digest=self.sha,
                )
        self.assertEqual(self.spans.count("bytes=0-3"), 1)
        self.assertEqual(self.dest.read_bytes(), self.data)

    def test_keepalive_and_ramp_up(self):
        import time
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        import model_download as md

        block = 64 * 1024
        payload = bytes(range(256)) * 4096
        ports = []
        guard = threading.Lock()
        active = peak = 0

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *args):
                pass

            def do_GET(self):
                nonlocal active, peak
                start, end = map(int, self.headers["Range"][6:].split("-"))
                with guard:
                    ports.append(self.client_address[1])
                    active += 1
                    peak = max(peak, active)
                try:
                    time.sleep(0.04)
                    self.send_response(206)
                    self.send_header(
                        "Content-Range", f"bytes {start}-{end}/{len(payload)}"
                    )
                    self.send_header("Content-Length", str(end - start + 1))
                    self.end_headers()
                    self.wfile.write(payload[start : end + 1])
                finally:
                    with guard:
                        active -= 1

        with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                with (
                    patch.object(md, "BLOCK", block),
                    patch("urllib.request.getproxies", return_value={}),
                ):
                    md.download(
                        f"http://127.0.0.1:{server.server_port}/model",
                        self.dest,
                        self.part,
                        len(payload),
                        hashlib.sha256(payload).hexdigest(),
                        self.cancel,
                    )
            finally:
                server.shutdown()
                thread.join()
        self.assertEqual(self.dest.read_bytes(), payload)
        self.assertEqual(len(ports), 16)
        self.assertLessEqual(len(set(ports)), 5)
        self.assertGreaterEqual(peak, 2)
        self.assertLessEqual(peak, 4)

    def test_step_lock_excludes_another_job(self):
        import os

        if os.name != "posix":
            self.skipTest("POSIX Step runtime")
        import fcntl
        from unittest.mock import Mock
        from model_download import ModelJob

        job = ModelJob(self.dest.parent, Mock())
        with (job.root / ".step-download.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            job.run()
            job.recipe.sources.assert_not_called()
            self.assertIn("另一进程", job.error)

    def test_sfx_and_breeze_download_progress_and_integrity(self):
        import breeze_engine as breeze
        import sfx_engine as sfx
        from unittest.mock import Mock

        manager = Mock()
        mid = next(iter(sfx.SFX_MODEL_MAP))
        with (
            patch("model_download.request", self.respond),
            patch.dict(sfx.SFX_MODEL_MAP[mid], gguf_sha256=self.sha),
        ):
            sfx.SfxEngineManager._download_gguf_with_resume(
                manager,
                "https://example.invalid/sfx",
                self.dest,
                len(self.data),
                "SFX",
                mid,
            )
        self.assertEqual(self.dest.read_bytes(), self.data)
        manager._set_install.assert_called()
        self.dest.unlink()
        progress = Mock()
        with (
            patch("model_download.request", self.respond),
            patch.multiple(
                breeze, HF_MODEL_SIZE_BYTES=len(self.data), HF_MODEL_SHA256=self.sha
            ),
        ):
            breeze.BreezeTTSManager._download_with_progress(
                manager, breeze.HF_MODEL_URL, self.dest, "Breeze", progress
            )
        self.assertEqual(self.dest.read_bytes(), self.data)
        self.assertEqual(progress.call_args.args[0], 100)

    def test_audio_runtime_packages_use_pinned_downloads(self):
        import breeze_engine as breeze
        from unittest.mock import Mock

        for url, size, digest in (
            (
                breeze.AUDIOCPP_MAC_ARM64_URL,
                47503546,
                breeze.AUDIOCPP_MAC_ARM64_SHA256,
            ),
            (breeze.AUDIOCPP_WIN_CPU_URL, 43041333, breeze.AUDIOCPP_WIN_CPU_SHA256),
            (
                breeze.AUDIOCPP_WIN_VULKAN_URL,
                60376256,
                breeze.AUDIOCPP_WIN_VULKAN_SHA256,
            ),
            (
                breeze.AUDIOCPP_WIN_CUDA_URL,
                480756143,
                breeze.AUDIOCPP_WIN_CUDA_SHA256,
            ),
        ):
            with self.subTest(url=url), patch("model_download.download") as download:
                breeze.BreezeTTSManager._download_with_progress(
                    Mock(), url, self.dest, "runtime"
                )
                self.assertEqual(
                    download.call_args.args[:5],
                    (url, self.dest, self.dest.with_suffix(".part"), size, digest),
                )

    def test_custom_runtime_rejects_mismatched_resume(self):
        import breeze_engine as breeze
        from unittest.mock import Mock

        self.part.write_bytes(b"abc")
        with patch("urllib.request.urlopen", return_value=self.respond("", "bytes=2-")):
            with self.assertRaises(OSError):
                breeze.BreezeTTSManager._download_with_progress(
                    Mock(), "https://example.invalid/custom", self.dest, "runtime"
                )
        self.assertFalse(self.dest.exists())
        self.assertEqual(self.part.read_bytes(), b"abc")
