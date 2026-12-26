"""Comprehensive security, concurrency, lifecycle, and protocol tests for LAN remote control (PR 1)."""

from __future__ import annotations

import asyncio
import hashlib
import io
import json
import logging
import socket
import tempfile
import time
import unittest
import urllib.error
import urllib.request
import wave
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from unittest.mock import patch

from fastapi.testclient import TestClient

import os
os.environ.setdefault("SONORA_DISABLE_ENGINE_ATEXIT", "1")
os.environ.setdefault("SONORA_REMOTE_AUTORESTORE", "0")
os.environ.setdefault("SONORA_REMOTE_STATE_FILE", os.path.join(__import__("tempfile").mkdtemp(prefix="sonora-test-remote-"), "remote_state.json"))
os.environ.setdefault("BREEZE_PORT", "27868")
os.environ.setdefault("SFX_PORT", "27869")
os.environ.setdefault("AUDIOCPP_ADDON_PORT", "27871")
import remote_control as rc
import server


def _make_wav_bytes(duration_sec: float = 0.2, sample_rate: int = 16000) -> bytes:
    buf = io.BytesIO()
    nframes = max(1, int(duration_sec * sample_rate))
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(b"\x01\x02" * nframes)
    return buf.getvalue()


class _FakeClock:
    def __init__(self, start: float = 1000.0) -> None:
        self.now = float(start)

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += float(seconds)


class _LogCaptureHandler(logging.Handler):
    def __init__(self) -> None:
        super().__init__()
        self.messages: List[str] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.messages.append(self.format(record))


def _assert_no_sensitive_leaks(
    tc: unittest.TestCase,
    payload_text: str,
    *,
    forbidden_substrings: Tuple[str, ...] = (),
) -> None:
    for port_tok in (":8788", ":17868", ":17869", ":17871", ":17872"):
        tc.assertNotIn(port_tok, payload_text, f"Internal port {port_tok} leaked in LAN response")
    for tok in (
        "http://127.0.0.1",
        "http://localhost",
        "workspace_audio/",
        "demo_audio/",
        "Traceback (most recent call last)",
        "AIza",
        "sk-secret",
    ):
        tc.assertNotIn(tok, payload_text, f"Sensitive token {tok!r} leaked in LAN response")
    for extra in forbidden_substrings:
        if extra:
            tc.assertNotIn(extra, payload_text, f"Forbidden substring {extra!r} leaked in LAN response")


class NetworkDiscoveryTests(unittest.TestCase):
    """Tests strict private IPv4 interface detection, VPN deprioritization, and 0.0.0.0 ban."""

    def test_classify_private_ipv4_filters_unsafe_ranges(self):
        self.assertEqual(rc.classify_private_ipv4("192.168.1.25"), (True, False))
        self.assertEqual(rc.classify_private_ipv4("10.0.0.42"), (True, False))
        self.assertEqual(rc.classify_private_ipv4("172.20.10.2"), (True, False))
        self.assertEqual(rc.classify_private_ipv4("100.64.0.9"), (True, True))

        for bad in (
            "",
            "0.0.0.0",
            "::",
            "localhost",
            "127.0.0.1",
            "127.0.1.1",
            "169.254.10.20",
            "198.18.0.1",
            "198.19.255.254",
            "8.8.8.8",
            "1.1.1.1",
            "224.0.0.1",
            "255.255.255.255",
            "fe80::1",
            "fd00::1",
            "not-an-ip",
        ):
            self.assertEqual(rc.classify_private_ipv4(bad), (False, False), f"Expected reject for {bad}")

    def test_os_output_parsers_and_vpn_deprioritization(self):
        macos_out = """
lo0: flags=8049<UP,LOOPBACK,RUNNING> mtu 16384
\tinet 127.0.0.1 netmask 0xff000000
en0: flags=8863<UP,BROADCAST,RUNNING> mtu 1500
\tinet 192.168.1.44 netmask 0xffffff00 broadcast 192.168.1.255
\tinet6 fe80::1234%en0 prefixlen 64
utun4: flags=8051<UP,POINTOPOINT,RUNNING> mtu 9000
\tinet 198.18.0.1 --> 198.18.0.1 netmask 0xfffffffc
utun5: flags=8051<UP,POINTOPOINT,RUNNING> mtu 1280
\tinet 100.100.12.3 --> 100.100.12.3 netmask 0xffffffff
bridge0: flags=8863<UP,BROADCAST,RUNNING> mtu 1500
\tinet 169.254.12.34 netmask 0xffff0000
"""
        pairs = rc.parse_ifconfig_output(macos_out)
        ifaces = rc.detect_private_interfaces(raw_pairs=pairs, default_route_ip="192.168.1.44")
        ips = [i["ip"] for i in ifaces]
        self.assertEqual(ips, ["192.168.1.44", "100.100.12.3"])
        self.assertTrue(ifaces[0]["recommended"])
        self.assertFalse(ifaces[0]["is_virtual"])
        self.assertFalse(ifaces[0]["is_vpn"])
        self.assertTrue(ifaces[1]["is_virtual"])
        self.assertTrue(ifaces[1]["is_vpn"])

        linux_out = """
1: lo    inet 127.0.0.1/8 scope host lo
2: eth0  inet 10.10.0.8/24 brd 10.10.0.255 scope global eth0
3: wg0   inet 10.99.0.2/24 scope global wg0
4: docker0 inet 172.17.0.1/16 scope global docker0
"""
        l_ifaces = rc.detect_private_interfaces(
            raw_pairs=rc.parse_ip_addr_output(linux_out),
            default_route_ip="10.10.0.8",
        )
        self.assertEqual(l_ifaces[0]["ip"], "10.10.0.8")
        self.assertFalse(l_ifaces[0]["is_vpn"])
        wg = next(i for i in l_ifaces if i["interface"] == "wg0")
        self.assertTrue(wg["is_vpn"])
        self.assertTrue(wg["is_virtual"])

        win_out = """
Wireless LAN adapter Wi-Fi:
   IPv4 Address. . . . . . . . . . . : 192.168.50.12
Ethernet adapter vEthernet (WSL):
   IPv4 Address. . . . . . . . . . . : 172.24.0.1
"""
        w_ifaces = rc.detect_private_interfaces(
            raw_pairs=rc.parse_ipconfig_output(win_out),
            default_route_ip="192.168.50.12",
        )
        self.assertEqual(w_ifaces[0]["ip"], "192.168.50.12")
        wsl = next(i for i in w_ifaces if i["ip"] == "172.24.0.1")
        self.assertTrue(wsl["is_virtual"])

    def test_validate_bind_ip_rejects_wildcard_and_unknown_nic(self):
        available = [{"ip": "192.168.1.10", "interface": "en0"}]
        self.assertEqual(rc.validate_bind_ip("192.168.1.10", available), "192.168.1.10")
        for forbidden in ("0.0.0.0", "127.0.0.1", "169.254.1.1", "198.18.0.1", "8.8.8.8", "192.168.1.99"):
            with self.assertRaises(ValueError):
                rc.validate_bind_ip(forbidden, available)


class RemoteControlSecurityAndApiTests(unittest.TestCase):
    """End-to-end tests against isolated RemoteControlManager, remote_app, and :8788 desktop routes."""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.work_dir = self.root / "workspace"
        self.runtime_dir = self.root / "runtime"
        self.dist_dir = self.root / "frontend_dist"
        for sub in ("takes", "voices", "adr", "sfx", "songs", "covers", "artwork", "vc"):
            (self.work_dir / sub).mkdir(parents=True, exist_ok=True)
        self.runtime_dir.mkdir(parents=True, exist_ok=True)
        (self.dist_dir / "assets").mkdir(parents=True, exist_ok=True)
        (self.dist_dir / "index.html").write_text(
            '<!doctype html><html><body><div id="root"></div><script src="/assets/app.js"></script></body></html>',
            encoding="utf-8",
        )
        (self.dist_dir / "assets" / "app.js").write_text("console.log('sonora');", encoding="utf-8")
        (self.dist_dir / "assets" / "style.css").write_text("body{color:#fff;}", encoding="utf-8")

        self.song_wav = self.work_dir / "songs" / "demo_song.wav"
        self.song_wav.write_bytes(_make_wav_bytes(0.25))
        self.sfx_wav = self.work_dir / "sfx" / "demo_sfx.wav"
        self.sfx_wav.write_bytes(_make_wav_bytes(0.15))
        self.cover_jpg = self.work_dir / "artwork" / "cover_demo.jpg"
        self.cover_jpg.write_bytes(b"\xff\xd8\xff\xe0" + b"\x11" * 128 + b"\xff\xd9")

        self.state_file = self.runtime_dir / "studio_state.json"
        self.state_file.write_text(
            json.dumps(
                {
                    "llm": {
                        "provider": "openai_compat",
                        "base_url": "http://127.0.0.1:17871/v1",
                        "api_key": "sk-secret-should-never-leak",
                    },
                    "localBreezeVoices": [
                        {
                            "id": "breeze_clone_alice",
                            "name": "Alice Studio",
                            "lang": "zh-CN",
                            "gender": "female",
                            "refAudio": "/workspace_audio/voices/alice_ref.wav",
                            "refText": "你好世界",
                            "source": "clone",
                        }
                    ],
                    "songHistory": [
                        {
                            "id": "song_001",
                            "title": "夜航船",
                            "artist": "Sonora",
                            "stylePrompt": "Indie Folk",
                            "lyrics": "[Verse]\n风起夜航",
                            "audioUrl": "/workspace_audio/songs/demo_song.wav",
                            "coverUrl": "/workspace_audio/artwork/cover_demo.jpg",
                            "duration": 0.25,
                            "createdAt": "2026-12-16T08:00:00Z",
                        }
                    ],
                    "sfxHistory": [
                        {
                            "id": "sfx_001",
                            "prompt": "Rain on tin roof",
                            "audioUrl": "/workspace_audio/sfx/demo_sfx.wav",
                            "duration": 0.15,
                            "trackType": "sfx",
                            "createdAt": "2026-12-16T08:01:00Z",
                        }
                    ],
                },
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )

        self._patches = [
            patch.object(server, "WORK_DIR", self.work_dir),
            patch.object(server, "RUNTIME_DIR", self.runtime_dir),
            patch.object(server, "TAKES_DIR", self.work_dir / "takes"),
            patch.object(server, "VOICES_DIR", self.work_dir / "voices"),
            patch.object(server, "ADR_DIR", self.work_dir / "adr"),
            patch.object(server, "SFX_DIR", self.work_dir / "sfx"),
            patch.object(server, "SONGS_DIR", self.work_dir / "songs"),
            patch.object(server, "COVERS_DIR", self.work_dir / "covers"),
            patch.object(server, "ARTWORK_DIR", self.work_dir / "artwork"),
            patch.object(server, "VC_DIR", self.work_dir / "vc"),
            patch.object(server, "STUDIO_STATE_FILE", self.state_file),
            patch.object(server, "WEB_DIST_DIR", self.dist_dir),
            patch.object(server, "APP_BUNDLE_DIR", self.root),
        ]
        for p in self._patches:
            p.start()

        self.clock = _FakeClock(1000.0)
        self.fake_interfaces = [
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
            },
            {
                "ip": "10.0.0.55",
                "interface": "en1",
                "label": "en1 (10.0.0.55)",
                "is_virtual": False,
                "is_vpn": False,
                "is_cgnat": False,
                "is_default_route": False,
                "recommended": False,
                "priority": 110,
            },
        ]
        self.mgr = rc.RemoteControlManager(
            rc.ServerBackendBridge(server),
            clock=self.clock,
            interface_detector=lambda: [dict(x) for x in self.fake_interfaces],
        )

    def tearDown(self):
        asyncio.run(self.mgr.shutdown())
        for p in reversed(self._patches):
            p.stop()
        self._tmp.cleanup()

    def _enable_in_memory(self, bind_ip: str = "192.168.10.20", port: int = 8799) -> Dict[str, Any]:
        return asyncio.run(self.mgr.enable(bind_ip=bind_ip, port=port, start_server=False))

    def _make_remote_client(self, ip: str = "192.168.10.20", port: int = 8799) -> TestClient:
        return TestClient(self.mgr.remote_app, base_url=f"http://{ip}:{port}")

    def _pair_client(
        self,
        client: TestClient,
        code: str,
        *,
        ip: str = "192.168.10.20",
        port: int = 8799,
        device_name: str = "iPhone Test",
    ) -> Tuple[Any, str]:
        origin = f"http://{ip}:{port}"
        res = client.post(
            "/api/remote/pair",
            json={"code": code, "device_name": device_name},
            headers={"Origin": origin, "Sec-Fetch-Site": "same-origin"},
        )
        csrf = res.json().get("csrf_token", "") if res.status_code == 200 else ""
        return res, csrf

    # 1. Default disabled + Host/Origin/Sec-Fetch-Site/CSRF/404 boundaries ----

    def test_default_disabled_and_remote_fails_closed(self):
        status = self.mgr.get_status()
        self.assertFalse(status["enabled"])
        self.assertIsNone(status["bind_ip"])
        self.assertIsNone(status["port"])
        self.assertEqual(status["active_sessions"], 0)
        self.assertIsNone(status["pairing_code"])
        # Default global server.remote_manager is also disabled by default
        self.assertFalse(server.remote_manager.enabled)

        client = self._make_remote_client()
        self.assertEqual(client.get("/remote").status_code, 403)
        self.assertEqual(client.get("/api/remote/session").status_code, 403)

    def test_host_origin_sec_fetch_csrf_and_forbidden_routes(self):
        st = self._enable_in_memory("192.168.10.20", 8799)
        code = st["pairing_code"]
        origin = "http://192.168.10.20:8799"
        client = self._make_remote_client("192.168.10.20", 8799)

        # OpenAPI / Swagger & main-app sensitive routes must be 404 on remote_app
        for blocked in (
            "/docs",
            "/redoc",
            "/openapi.json",
            "/",
            "/api/state",
            "/api/settings/gemini-key",
            "/api/settings/llm-key",
            "/api/storage/paths",
            "/api/storage/cleanup",
            "/api/local/breeze/status",
            "/api/app/update",
            "/workspace_audio/songs/demo_song.wav",
            "/demo_audio/casting/v01.wav",
            "/api/remote/player/state",
        ):
            self.assertEqual(client.get(blocked).status_code, 404, f"Expected 404 for {blocked}")

        # Removed desktop playback command route must return 404
        self.assertEqual(
            client.post(
                "/api/remote/player/command",
                json={"action": "toggle_play"},
                headers={"Origin": origin, "Sec-Fetch-Site": "same-origin"},
            ).status_code,
            404,
        )

        # Host / DNS Rebinding -> 403
        for bad_host in (
            "evil.example",
            "evil.example:8799",
            "127.0.0.1:8799",
            "localhost:8799",
            "0.0.0.0:8799",
            "192.168.10.20:8788",
            "192.168.10.20",
            "testserver",
        ):
            r = client.get("/favicon.ico", headers={"Host": bad_host})
            self.assertEqual(r.status_code, 403, f"Expected 403 for Host={bad_host}")

        # Case-insensitive exact Host allowed
        self.assertEqual(client.get("/favicon.ico", headers={"Host": "192.168.10.20:8799"}).status_code, 200)

        # Write without Origin / Origin: null / cross-origin / bad Sec-Fetch-Site -> 403
        self.assertEqual(client.post("/api/remote/pair", json={"code": code}).status_code, 403)
        self.assertEqual(
            client.post("/api/remote/pair", json={"code": code}, headers={"Origin": "null"}).status_code,
            403,
        )
        self.assertEqual(
            client.post(
                "/api/remote/pair",
                json={"code": code},
                headers={"Origin": "http://evil.example"},
            ).status_code,
            403,
        )
        self.assertEqual(
            client.post(
                "/api/remote/pair",
                json={"code": code},
                headers={"Origin": "https://192.168.10.20:8799"},
            ).status_code,
            403,
        )
        for bad_sfs in ("cross-site", "same-site", "none"):
            self.assertEqual(
                client.post(
                    "/api/remote/pair",
                    json={"code": code},
                    headers={"Origin": origin, "Sec-Fetch-Site": bad_sfs},
                ).status_code,
                403,
                f"Expected 403 for Sec-Fetch-Site={bad_sfs}",
            )

        # Unauthenticated endpoints return 401 (not 403) even with valid Origin/Sec-Fetch-Site
        self.assertEqual(client.get("/api/remote/session").status_code, 401)
        self.assertEqual(
            client.post(
                "/api/remote/tasks/nonexistent/cancel",
                headers={"Origin": origin, "Sec-Fetch-Site": "same-origin"},
            ).status_code,
            401,
        )

        # Pair cleanly
        pair_res, csrf = self._pair_client(client, code)
        self.assertEqual(pair_res.status_code, 200, pair_res.text)
        self.assertTrue(csrf)

        # Authenticated write missing or wrong X-Sonora-CSRF -> 403
        r_no_csrf = client.post(
            "/api/remote/tasks/nonexistent/cancel",
            headers={"Origin": origin, "Sec-Fetch-Site": "same-origin"},
        )
        self.assertEqual(r_no_csrf.status_code, 403)

        r_bad_csrf = client.post(
            "/api/remote/tasks/nonexistent/cancel",
            headers={"Origin": origin, "Sec-Fetch-Site": "same-origin", "X-Sonora-CSRF": "wrong-csrf"},
        )
        self.assertEqual(r_bad_csrf.status_code, 403)

        # Valid CSRF reaches handler (404 task not found, NOT 401/403)
        r_ok_csrf = client.post(
            "/api/remote/tasks/nonexistent/cancel",
            headers={"Origin": origin, "Sec-Fetch-Site": "same-origin", "X-Sonora-CSRF": csrf},
        )
        self.assertEqual(r_ok_csrf.status_code, 404)

        # Even authenticated with valid CSRF, removed desktop playback routes MUST return 404
        self.assertEqual(client.get("/api/remote/player/state").status_code, 404)
        self.assertEqual(
            client.post(
                "/api/remote/player/command",
                json={"action": "toggle_play"},
                headers={"Origin": origin, "Sec-Fetch-Site": "same-origin", "X-Sonora-CSRF": csrf},
            ).status_code,
            404,
        )

    def test_remote_csp_headers_and_asset_traversal_protection(self):
        self._enable_in_memory("192.168.10.20", 8799)
        client = self._make_remote_client("192.168.10.20", 8799)

        for path in ("/remote", "/remote/player", "/remote/library"):
            r = client.get(path)
            self.assertEqual(r.status_code, 200, path)
            csp = r.headers.get("content-security-policy", "")
            self.assertIn("connect-src 'self' ws://192.168.10.20:8799", csp)
            self.assertNotIn("ws:;", csp)
            self.assertNotIn("ws: ", csp)
            self.assertNotIn("127.0.0.1", csp)
            self.assertIn("frame-ancestors 'none'", csp)
            self.assertIn("object-src 'none'", csp)
            self.assertIn("base-uri 'none'", csp)
            self.assertIn("no-store", r.headers.get("cache-control", ""))
            self.assertEqual(r.headers.get("x-content-type-options"), "nosniff")
            self.assertEqual(r.headers.get("referrer-policy"), "no-referrer")

        # Valid assets & traversal blocked
        self.assertEqual(client.get("/assets/app.js").status_code, 200)
        self.assertEqual(client.get("/assets/style.css").status_code, 200)
        for bad_asset in ("/assets/../../server.py", "/assets/%2e%2e/index.html", "/assets/nonexistent.js"):
            self.assertEqual(client.get(bad_asset).status_code, 404, bad_asset)

        # Missing frontend build -> explicit 503 without absolute path leak
        with tempfile.TemporaryDirectory() as empty_td:
            with (
                patch.object(server, "WEB_DIST_DIR", Path(empty_td) / "missing"),
                patch.object(server, "APP_BUNDLE_DIR", Path(empty_td)),
            ):
                r503 = client.get("/remote")
                self.assertEqual(r503.status_code, 503)
                _assert_no_sensitive_leaks(self, r503.text, forbidden_substrings=(empty_td,))

    # 2. Pairing one-time burn, expiry, dual-tier rate limit, log redaction --

    def test_pairing_one_time_expiry_cookie_and_log_redaction(self):
        handler = _LogCaptureHandler()
        rc.logger.addHandler(handler)
        orig_level = rc.logger.level
        rc.logger.setLevel(logging.INFO)
        try:
            st = self._enable_in_memory("192.168.10.20", 8799)
            code = st["pairing_code"]
            self.assertTrue(st["pairing_url"].endswith(f"/remote#pair={code}"))

            client = self._make_remote_client("192.168.10.20", 8799)
            res, csrf = self._pair_client(client, code)
            self.assertEqual(res.status_code, 200)

            # Verify HttpOnly; SameSite=Strict; Path=/ cookie and NO raw token in JSON
            set_cookie = res.headers.get("set-cookie", "")
            self.assertIn(f"{rc.SESSION_COOKIE_NAME}=", set_cookie)
            self.assertIn("httponly", set_cookie.lower())
            self.assertIn("samesite=strict", set_cookie.lower())
            self.assertIn("path=/", set_cookie.lower())
            raw_token = client.cookies.get(rc.SESSION_COOKIE_NAME)
            self.assertTrue(raw_token)
            self.assertNotIn(raw_token, res.text)
            body = res.json()
            self.assertEqual(body["csrf_token"], csrf)
            self.assertIn("session_id", body["session"])

            # Server stores ONLY SHA-256 hash of session token
            expected_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
            self.assertIn(expected_hash, self.mgr._sessions_by_hash)
            self.assertNotIn(raw_token, self.mgr._sessions_by_hash)

            # Query string token NEVER authenticates without cookie
            unauth_client = self._make_remote_client("192.168.10.20", 8799)
            self.assertEqual(unauth_client.get(f"/api/remote/session?token={raw_token}").status_code, 401)

            # Consume-on-use (核销即焚): reusing the same code fails with 401
            reuse_res, _ = self._pair_client(unauth_client, code)
            self.assertEqual(reuse_res.status_code, 401)
            reuse_err = reuse_res.json()["detail"]

            # Rotate code -> expires after 300s -> constant error message identical to invalid/reused
            rot = self.mgr.refresh_pairing_code()
            new_code = rot["pairing_code"]
            self.assertNotEqual(new_code, code)
            # Existing session stays valid after refresh
            self.assertEqual(client.get("/api/remote/session").status_code, 200)

            self.clock.advance(301.0)
            exp_res, _ = self._pair_client(unauth_client, new_code)
            self.assertEqual(exp_res.status_code, 401)
            self.assertEqual(exp_res.json()["detail"], reuse_err)

            # Idle session TTL (12h) expires session
            self.clock.advance(rc.SESSION_IDLE_TTL_SEC + 5.0)
            self.assertEqual(client.get("/api/remote/session").status_code, 401)

            # Log redaction: no pairing code, session token, or CSRF token in any log line
            all_logs = "\n".join(handler.messages)
            for secret in (code, new_code, raw_token, csrf):
                self.assertNotIn(secret, all_logs, "Secret leaked into remote control logs!")
        finally:
            rc.logger.removeHandler(handler)
            rc.logger.setLevel(orig_level)

    def test_pairing_rate_limit_per_ip_exponential_backoff_and_global_window(self):
        st = self._enable_in_memory("192.168.10.20", 8799)
        valid_code = st["pairing_code"]
        client = self._make_remote_client("192.168.10.20", 8799)
        origin = "http://192.168.10.20:8799"
        headers = {"Origin": origin, "Sec-Fetch-Site": "same-origin"}

        # First 4 wrong attempts -> 401
        for i in range(4):
            r = client.post("/api/remote/pair", json={"code": f"wrong-{i}"}, headers=headers)
            self.assertEqual(r.status_code, 401)

        # 5th consecutive failure -> 429 + 60s lockout
        r5 = client.post("/api/remote/pair", json={"code": "wrong-4"}, headers=headers)
        self.assertEqual(r5.status_code, 429)
        self.assertEqual(r5.json()["detail"], rc.ERR_PAIR_RATE_LIMITED)
        self.assertGreaterEqual(int(r5.headers.get("retry-after", "0")), 60)

        # Even the VALID code is blocked while locked out
        r_valid_locked = client.post("/api/remote/pair", json={"code": valid_code}, headers=headers)
        self.assertEqual(r_valid_locked.status_code, 429)

        # Advance past first 60s lockout, fail 5 more times -> exponential backoff (>= 120s)
        self.clock.advance(61.0)
        for i in range(4):
            r = client.post("/api/remote/pair", json={"code": f"wrong2-{i}"}, headers=headers)
            self.assertEqual(r.status_code, 401)
        r10 = client.post("/api/remote/pair", json={"code": "wrong2-4"}, headers=headers)
        self.assertEqual(r10.status_code, 429)
        self.assertGreaterEqual(int(r10.headers.get("retry-after", "0")), 120)

        # Global sliding-window anti-distributed brute-force check
        limiter = rc.PairingRateLimiter(
            fail_threshold=5,
            base_lockout_sec=60.0,
            global_window_sec=60.0,
            global_max_fails=6,
            global_lockout_sec=60.0,
            clock=self.clock,
        )
        for idx in range(5):
            ok, _ = limiter.check_allowed(f"192.168.1.{idx + 10}")
            self.assertTrue(ok)
            self.assertEqual(limiter.record_failure(f"192.168.1.{idx + 10}"), 0)
        # 6th failure from a 6th distinct IP trips global lockout
        self.assertGreaterEqual(limiter.record_failure("192.168.1.99"), 60)
        allowed_fresh, retry_after = limiter.check_allowed("192.168.1.200")
        self.assertFalse(allowed_fresh)
        self.assertGreaterEqual(retry_after, 60)

    # 3. NIC switch, disable, logout, and revocation -------------------------

    def test_switch_nic_disable_and_logout_revoke_sessions_and_handles(self):
        st1 = self._enable_in_memory("192.168.10.20", 8799)
        client1 = self._make_remote_client("192.168.10.20", 8799)
        res1, csrf1 = self._pair_client(client1, st1["pairing_code"], ip="192.168.10.20", port=8799)
        self.assertEqual(res1.status_code, 200)
        old_cookie = client1.cookies.get(rc.SESSION_COOKIE_NAME)

        # Mint a handle under NIC 1
        lib1 = client1.get("/api/remote/library").json()
        old_handle = lib1["items"][0]["media_handle"]

        # Switch to NIC 2 -> old session + old handles revoked immediately
        st2 = self._enable_in_memory("10.0.0.55", 8799)
        self.assertEqual(st2["bind_ip"], "10.0.0.55")
        self.assertEqual(st2["active_sessions"], 0)

        client2 = self._make_remote_client("10.0.0.55", 8799)
        client2.cookies.set(rc.SESSION_COOKIE_NAME, old_cookie)
        self.assertEqual(client2.get("/api/remote/session").status_code, 401)
        self.assertEqual(client2.get(f"/api/remote/media/{old_handle}").status_code, 401)

        # Pair on NIC 2, then test logout (server-side revocation WITHOUT deleting shared cookie)
        client2.cookies.clear()
        res2, csrf2 = self._pair_client(client2, st2["pairing_code"], ip="10.0.0.55", port=8799)
        self.assertEqual(res2.status_code, 200)
        saved_cookie2 = client2.cookies.get(rc.SESSION_COOKIE_NAME)
        logout_res = client2.post(
            "/api/remote/logout",
            headers={"Origin": "http://10.0.0.55:8799", "Sec-Fetch-Site": "same-origin", "X-Sonora-CSRF": csrf2},
        )
        self.assertEqual(logout_res.status_code, 200)
        # Logout MUST NOT emit Set-Cookie clearing `sonora_remote_session` (prevents out-of-order race wiping a new re-pair cookie)
        logout_set_cookie_headers = [
            v for k, v in logout_res.headers.multi_items() if k.lower() == "set-cookie"
        ]
        self.assertFalse(
            any(rc.SESSION_COOKIE_NAME in hdr for hdr in logout_set_cookie_headers),
            f"POST /api/remote/logout must not emit Set-Cookie for {rc.SESSION_COOKIE_NAME}: {logout_set_cookie_headers}",
        )
        # Original cookie is strictly revoked server-side -> 401
        client2.cookies.set(rc.SESSION_COOKIE_NAME, saved_cookie2)
        self.assertEqual(client2.get("/api/remote/session").status_code, 401)

        # Pair again, then disable -> re-enable -> old cookie still 401
        st3 = self.mgr.refresh_pairing_code()
        client2.cookies.clear()
        res3, _ = self._pair_client(client2, st3["pairing_code"], ip="10.0.0.55", port=8799)
        self.assertEqual(res3.status_code, 200)
        cookie3 = client2.cookies.get(rc.SESSION_COOKIE_NAME)

        asyncio.run(self.mgr.disable())
        self.assertFalse(self.mgr.enabled)
        self.assertEqual(self.mgr.get_status()["active_sessions"], 0)

        self._enable_in_memory("10.0.0.55", 8799)
        client2.cookies.set(rc.SESSION_COOKIE_NAME, cookie3)
        self.assertEqual(client2.get("/api/remote/session").status_code, 401)

    # 4. Opaque Handles, Range 206, Download Attachment, Cross-Session Deny --

    def test_library_opaque_handles_range_206_download_and_cross_session_isolation(self):
        st = self._enable_in_memory("192.168.10.20", 8799)
        client_a = self._make_remote_client("192.168.10.20", 8799)
        res_a, _ = self._pair_client(client_a, st["pairing_code"], device_name="Phone A")
        self.assertEqual(res_a.status_code, 200)

        # Rotate code & pair Phone B
        st_b = self.mgr.refresh_pairing_code()
        client_b = self._make_remote_client("192.168.10.20", 8799)
        res_b, _ = self._pair_client(client_b, st_b["pairing_code"], device_name="Phone B")
        self.assertEqual(res_b.status_code, 200)

        # Fetch library as Phone A -> verify DTO whitelist (zero local paths/secrets/ports) & high limit support
        lib_res = client_a.get("/api/remote/library?limit=200")
        self.assertEqual(lib_res.status_code, 200)
        _assert_no_sensitive_leaks(
            self,
            lib_res.text,
            forbidden_substrings=(str(self.root), str(self.work_dir), "demo_song.wav", "cover_demo.jpg"),
        )
        items = lib_res.json()["items"]
        song_item = next(i for i in items if i["id"] == "song_001")
        for required_field in (
            "id",
            "kind",
            "title",
            "subtitle",
            "style",
            "duration",
            "created_at",
            "media_handle",
            "cover_handle",
            "download_handle",
        ):
            self.assertIn(required_field, song_item)
        self.assertEqual(song_item["style"], "Indie Folk")
        media_h = song_item["media_handle"]
        dl_h = song_item["download_handle"]
        cover_h = song_item["cover_handle"]
        self.assertTrue(media_h and dl_h and cover_h)

        # Presets DTO also has zero path/secret leaks
        presets_res = client_a.get("/api/remote/presets")
        self.assertEqual(presets_res.status_code, 200)
        _assert_no_sensitive_leaks(
            self,
            presets_res.text,
            forbidden_substrings=(str(self.root), "alice_ref.wav", "sk-secret"),
        )

        # Range 206 Partial Content streaming on media handle
        r_range = client_a.get(f"/api/remote/media/{media_h}", headers={"Range": "bytes=0-63"})
        self.assertEqual(r_range.status_code, 206)
        self.assertEqual(len(r_range.content), 64)
        self.assertTrue(r_range.headers.get("content-range", "").startswith("bytes 0-63/"))
        self.assertEqual(r_range.headers.get("cache-control", ""), "private, max-age=300, must-revalidate")

        # Cover handle streaming
        r_cover = client_a.get(f"/api/remote/media/{cover_h}")
        self.assertEqual(r_cover.status_code, 200)
        self.assertTrue(r_cover.content.startswith(b"\xff\xd8\xff\xe0"))

        # Attachment download ignores attacker-supplied filename/path params
        r_dl = client_a.get(f"/api/remote/download/{dl_h}?filename=../../etc/passwd&path=/etc/shadow")
        self.assertEqual(r_dl.status_code, 200)
        disp = r_dl.headers.get("content-disposition", "")
        self.assertTrue(disp.startswith("attachment;"))
        self.assertNotIn("passwd", disp)
        self.assertNotIn("shadow", disp)
        self.assertNotIn("..", disp)

        # Purpose mismatch rejected with 403
        self.assertEqual(client_a.get(f"/api/remote/download/{media_h}").status_code, 403)
        self.assertEqual(client_a.get(f"/api/remote/media/{dl_h}").status_code, 403)

        # Cross-session handle theft rejected with 403
        self.assertEqual(client_b.get(f"/api/remote/media/{media_h}").status_code, 403)
        self.assertEqual(client_b.get(f"/api/remote/download/{dl_h}").status_code, 403)
        self.assertEqual(client_b.get(f"/api/remote/media/{cover_h}").status_code, 403)

        # Handle expiration -> 404
        self.clock.advance(rc.HANDLE_TTL_SEC + 10.0)
        self.assertEqual(client_a.get(f"/api/remote/media/{media_h}").status_code, 404)

    def test_concurrent_pairing_code_single_winner_and_desktop_kickout(self):
        from concurrent.futures import ThreadPoolExecutor

        st = self._enable_in_memory("192.168.10.20", 8799)
        code = st["pairing_code"]

        def _try_pair(idx: int) -> bool:
            try:
                self.mgr.verify_and_consume_pair(
                    code=code,
                    client_ip=f"192.168.10.{50 + idx}",
                    device_name=f"Phone-{idx}",
                )
                return True
            except Exception:
                return False

        with ThreadPoolExecutor(max_workers=8) as pool:
            outcomes = list(pool.map(_try_pair, range(8)))
        self.assertEqual(sum(outcomes), 1, "One-time pairing code must succeed for exactly one concurrent caller")

        # Pair two phones cleanly, then verify single-session kickout & revoke-all
        from fastapi import FastAPI

        desk_app = FastAPI()
        rc.register_desktop_remote_routes(desk_app, self.mgr)
        desk_client = TestClient(desk_app)

        asyncio.run(self.mgr.revoke_all_sessions())
        c1 = self._make_remote_client("192.168.10.20", 8799)
        p1, _ = self._pair_client(c1, self.mgr.refresh_pairing_code()["pairing_code"], device_name="Phone 1")
        self.assertEqual(p1.status_code, 200)
        sid1 = p1.json()["session"]["session_id"]

        c2 = self._make_remote_client("192.168.10.20", 8799)
        p2, _ = self._pair_client(c2, self.mgr.refresh_pairing_code()["pairing_code"], device_name="Phone 2")
        self.assertEqual(p2.status_code, 200)

        # Kick only Phone 1
        r_kick1 = desk_client.delete(f"/api/remote/sessions/{sid1}")
        self.assertEqual(r_kick1.status_code, 200)
        self.assertEqual(r_kick1.json()["active_sessions"], 1)
        self.assertEqual(c1.get("/api/remote/session").status_code, 401)
        self.assertEqual(c2.get("/api/remote/session").status_code, 200)

        # Kick all remaining sessions
        r_kick_all = desk_client.delete("/api/remote/sessions")
        self.assertEqual(r_kick_all.status_code, 200)
        self.assertEqual(r_kick_all.json()["active_sessions"], 0)
        self.assertEqual(c2.get("/api/remote/session").status_code, 401)

    def test_remote_input_validation_and_body_size_cap(self):
        st = self._enable_in_memory("192.168.10.20", 8799)
        origin = "http://192.168.10.20:8799"
        client = self._make_remote_client("192.168.10.20", 8799)
        pair_res, csrf = self._pair_client(client, st["pairing_code"])
        self.assertEqual(pair_res.status_code, 200)
        headers = {"Origin": origin, "Sec-Fetch-Site": "same-origin", "X-Sonora-CSRF": csrf}

        # Removed player command / state endpoints return 404
        self.assertEqual(client.get("/api/remote/player/state").status_code, 404)
        self.assertEqual(
            client.post("/api/remote/player/command", json={"action": "exec_shell"}, headers=headers).status_code,
            404,
        )

        # Unknown / untrusted voice_id -> 400 (cannot inject arbitrary local ref_audio path)
        with patch.object(server.breeze_manager, "get_status", return_value={"ready": True}):
            r_bad_voice = client.post(
                "/api/remote/generate/tts",
                json={"text": "hello", "voice_id": "../../etc/passwd"},
                headers=headers,
            )
            self.assertEqual(r_bad_voice.status_code, 400)

        # Oversize Content-Length (>256KB) -> 413
        r_big = client.post(
            "/api/remote/generate/tts",
            content=b"x" * 16,
            headers={**headers, "Content-Type": "application/json", "Content-Length": str(rc.MAX_LAN_JSON_BODY_BYTES + 1)},
        )
        self.assertEqual(r_big.status_code, 413)

    # 5. Desktop WS <-> Mobile WS Bridge (No Playback Forwarding) ------------

    def test_dual_ws_bridge_no_playback_forwarding_and_sync_shape(self):
        with patch.object(server, "remote_manager", self.mgr):
            # Register a temporary test app pointing to self.mgr for desktop routes
            from fastapi import FastAPI

            desk_app = FastAPI()
            rc.register_desktop_remote_routes(desk_app, self.mgr)

            st = self._enable_in_memory("192.168.10.20", 8799)
            origin = "http://192.168.10.20:8799"
            phone_client = self._make_remote_client("192.168.10.20", 8799)
            pair_res, csrf = self._pair_client(phone_client, st["pairing_code"])
            self.assertEqual(pair_res.status_code, 200)
            cookie_val = phone_client.cookies.get(rc.SESSION_COOKIE_NAME)

            # Mobile WS rejects bad Host, bad Origin, bad Sec-Fetch-Site, and missing Cookie / query-token bypass
            with self.assertRaises(Exception):
                with phone_client.websocket_connect(
                    "/api/remote/ws",
                    headers={"Host": "evil.example:8799", "Origin": origin, "Sec-Fetch-Site": "same-origin"},
                ):
                    pass
            with self.assertRaises(Exception):
                with phone_client.websocket_connect(
                    f"/api/remote/ws?token={cookie_val}",
                    headers={"Host": "192.168.10.20:8799", "Origin": "http://evil.example"},
                ):
                    pass
            with self.assertRaises(Exception):
                with phone_client.websocket_connect(
                    "/api/remote/ws",
                    headers={"Host": "192.168.10.20:8799", "Origin": origin, "Sec-Fetch-Site": "cross-site"},
                ):
                    pass
            unauth_phone = self._make_remote_client("192.168.10.20", 8799)
            with unauth_phone.websocket_connect(
                f"/api/remote/ws?token={cookie_val}",
                headers={"Host": "192.168.10.20:8799", "Origin": origin, "Sec-Fetch-Site": "same-origin"},
            ) as unauth_ws:
                with self.assertRaises(Exception) as ws_exc:
                    unauth_ws.receive_json()
                self.assertEqual(getattr(ws_exc.exception, "code", None), 4401)

            # Desktop WS rejects cross-origin
            desk_client = TestClient(desk_app)
            with self.assertRaises(Exception):
                with desk_client.websocket_connect(
                    "/api/remote/desktop-ws",
                    headers={"Origin": "https://evil.example"},
                ):
                    pass

            # Open desktop WS and phone WS simultaneously
            with desk_client.websocket_connect(
                "/api/remote/desktop-ws",
                headers={"Origin": "http://127.0.0.1:8788"},
            ) as desk_ws:
                hello = desk_ws.receive_json()
                self.assertEqual(hello["type"], "connected")

                with phone_client.websocket_connect(
                    "/api/remote/ws",
                    headers={
                        "Host": "192.168.10.20:8799",
                        "Origin": origin,
                        "Sec-Fetch-Site": "same-origin",
                        "Cookie": f"{rc.SESSION_COOKIE_NAME}={cookie_val}",
                    },
                ) as mob_ws:
                    sync_msg = mob_ws.receive_json()
                    self.assertEqual(sync_msg["type"], "sync")
                    self.assertTrue(sync_msg["desktop_connected"])
                    self.assertNotIn("player_state", sync_msg)
                    self.assertNotIn("mixer_transport", sync_msg)
                    # Desktop receives remote_status update
                    status_msg = desk_ws.receive_json()
                    self.assertEqual(status_msg["type"], "remote_status")

                    # Deprecated player_command from phone WS MUST NOT be forwarded to desktop WS
                    mob_ws.send_json({"type": "player_command", "action": "play", "payload": {}})
                    mob_ws.send_json({"type": "ping"})
                    self.assertEqual(mob_ws.receive_json()["type"], "pong")
                    desk_ws.send_json({"type": "ping"})
                    self.assertEqual(desk_ws.receive_json()["type"], "pong")

                    # Deprecated state_snapshot / command_result from desktop WS MUST NOT broadcast to phone WS
                    desk_ws.send_json({"type": "state_snapshot", "player": {"isPlaying": True}})
                    desk_ws.send_json({"type": "command_result", "command_id": "c1", "ok": True})
                    mob_ws.send_json({"type": "ping"})
                    self.assertEqual(mob_ws.receive_json()["type"], "pong")

                    # Removed HTTP player routes return 404
                    self.assertEqual(phone_client.get("/api/remote/player/state").status_code, 404)
                    self.assertEqual(
                        phone_client.post(
                            "/api/remote/player/command",
                            json={"action": "toggle_play"},
                            headers={"Origin": origin, "Sec-Fetch-Site": "same-origin", "X-Sonora-CSRF": csrf},
                        ).status_code,
                        404,
                    )

                    # Disabling remote control immediately closes connected phone WS
                    asyncio.run(self.mgr.disable())
                    with self.assertRaises(Exception):
                        mob_ws.receive_json()

    # 6. Async RemoteTaskQueue, Capability Gating & Cancellation -------------

    def test_generate_capability_gating_async_queue_and_cancellation(self):
        st = self._enable_in_memory("192.168.10.20", 8799)
        origin = "http://192.168.10.20:8799"
        with self._make_remote_client("192.168.10.20", 8799) as client:
            pair_res, csrf = self._pair_client(client, st["pairing_code"])
            self.assertEqual(pair_res.status_code, 200)
            headers = {"Origin": origin, "Sec-Fetch-Site": "same-origin", "X-Sonora-CSRF": csrf}

            # 1) Capability gating when engines are not ready -> 503 with safe DTO
            with (
                patch.object(server.breeze_manager, "get_status", return_value={"ready": False}),
                patch.object(server.sfx_manager, "get_status", return_value={"ready": False}),
                patch.object(
                    server.addon_manager,
                    "get_status",
                    return_value={"song_ready": False, "addons": [], "song_model": "ace_step"},
                ),
                patch.object(server.addon_manager, "is_installed", return_value=False),
                patch.object(server.flash_native, "runtime_present", return_value=False),
                patch.dict(server.os.environ, {"GEMINI_API_KEY": ""}, clear=False),
            ):
                r_tts = client.post(
                    "/api/remote/generate/tts",
                    json={"text": "你好", "voice_id": "breeze_preset_06"},
                    headers=headers,
                )
                self.assertEqual(r_tts.status_code, 503)
                r_sfx = client.post("/api/remote/generate/sfx", json={"prompt": "thunder"}, headers=headers)
                self.assertEqual(r_sfx.status_code, 503)
                r_song = client.post(
                    "/api/remote/generate/song",
                    json={"style_prompt": "lofi", "instrumental": True},
                    headers=headers,
                )
                self.assertEqual(r_song.status_code, 503)

            # 2) Async execution (TTS + SFX + Song) + completion + session-bound handles + desktop sync
            completed_events: List[Dict[str, Any]] = []

            async def _fake_send_desktop(payload: Dict[str, Any]) -> int:
                completed_events.append(payload)
                return 1

            def _fake_synth(req: server.SynthesizeReq) -> Dict[str, Any]:
                out_wav = server.TAKES_DIR / "remote_take_01.wav"
                out_wav.write_bytes(_make_wav_bytes(0.2))
                return {"ok": True, "audio_url": "/workspace_audio/takes/remote_take_01.wav", "duration": 0.2}

            def _fake_sfx(req: server.SfxGenerateReq) -> Dict[str, Any]:
                out_wav = server.SFX_DIR / "remote_sfx_01.wav"
                out_wav.write_bytes(_make_wav_bytes(0.2))
                return {
                    "ok": True,
                    "id": "sfx_rem01",
                    "audio_url": "/workspace_audio/sfx/remote_sfx_01.wav",
                    "duration": 0.2,
                    "sample_rate": 44100,
                    "steps": req.steps,
                    "cfg_scale": req.cfg_scale,
                    "track_type": req.track_type,
                }

            async def _fake_song(req: server.MusicSongReq) -> Dict[str, Any]:
                out_wav = server.SONGS_DIR / "remote_song_01.wav"
                out_wav.write_bytes(_make_wav_bytes(0.2))
                return {
                    "ok": True,
                    "id": "song_rem01",
                    "audio_url": "/workspace_audio/songs/remote_song_01.wav",
                    "duration": 0.2,
                    "model_id": "ace_step",
                }

            with (
                patch.object(server.breeze_manager, "get_status", return_value={"ready": True}),
                patch.object(server.sfx_manager, "get_status", return_value={"ready": True, "max_duration": 60.0}),
                patch.object(
                    server.addon_manager,
                    "get_status",
                    return_value={"song_ready": True, "addons": [], "song_model": "ace_step"},
                ),
                patch.object(server, "api_synthesize", side_effect=_fake_synth),
                patch.object(server, "api_sfx_generate", side_effect=_fake_sfx),
                patch.object(server, "api_music_song", side_effect=_fake_song),
                patch.object(self.mgr.hub, "send_to_desktop", side_effect=_fake_send_desktop),
                patch.object(
                    server.addon_manager,
                    "get_task_status",
                    return_value={
                        "active": True,
                        "task_type": "song",
                        "model_id": "ace_step",
                        "step": 4,
                        "total_steps": 8,
                        "percent": 50.0,
                        "stage": "diffusing",
                        "elapsed_sec": 3.2,
                    },
                ),
            ):
                r_enq_tts = client.post(
                    "/api/remote/generate/tts",
                    json={"text": "手机快捷配音测试", "voice_id": "breeze_preset_06"},
                    headers=headers,
                )
                self.assertEqual(r_enq_tts.status_code, 202, r_enq_tts.text)
                tid_tts = r_enq_tts.json()["task_id"]

                r_enq_sfx = client.post(
                    "/api/remote/generate/sfx",
                    json={"prompt": "warm vinyl crackle", "duration": 4.0},
                    headers=headers,
                )
                self.assertEqual(r_enq_sfx.status_code, 202, r_enq_sfx.text)
                tid_sfx = r_enq_sfx.json()["task_id"]

                r_enq_song = client.post(
                    "/api/remote/generate/song",
                    json={"title": "夜色霓虹", "style_prompt": "synthwave", "instrumental": True, "duration_sec": 30.0},
                    headers=headers,
                )
                self.assertEqual(r_enq_song.status_code, 202, r_enq_song.text)
                tid_song = r_enq_song.json()["task_id"]

                # Poll briefly until all 3 queued background jobs finish
                wanted = {tid_tts, tid_sfx, tid_song}
                done_map: Dict[str, Dict[str, Any]] = {}
                for _ in range(50):
                    t_res = client.get("/api/remote/tasks")
                    self.assertEqual(t_res.status_code, 200)
                    t_json = t_res.json()
                    self.assertIn("engine_busy", t_json)
                    for item in t_json["tasks"]:
                        if item["task_id"] in wanted and item["status"] == "completed":
                            done_map[item["task_id"]] = item
                    if len(done_map) == len(wanted):
                        break
                    time.sleep(0.02)

                self.assertEqual(set(done_map.keys()), wanted)
                for tid_k, task_dto in done_map.items():
                    self.assertTrue(task_dto["result"]["media_handle"], tid_k)
                    self.assertTrue(task_dto["result"]["download_handle"], tid_k)
                    _assert_no_sensitive_leaks(self, json.dumps(task_dto, ensure_ascii=False))
                    self.assertEqual(client.get(task_dto["result"]["media_url"]).status_code, 200)

                completed_kinds = {
                    e.get("kind") for e in completed_events if e.get("type") == "generation_completed"
                }
                self.assertEqual(completed_kinds, {"tts", "sfx", "song"})

            # When no remote song owned by this session is active, addon_active cancel MUST 404 (never touch desktop)
            with patch.object(
                server.addon_manager,
                "cancel_active_task",
                return_value={"ok": True, "cancelled": True, "was_busy": True},
            ) as mock_cancel:
                r_ac = client.post("/api/remote/tasks/addon_active/cancel", headers=headers)
                self.assertEqual(r_ac.status_code, 404)
                mock_cancel.assert_not_called()

        # 3) Queue cancellation (cancel queued + cancel running)
        async def _test_cancel_flow():
            gate = asyncio.Event()
            started = asyncio.Event()
            second_ran = False

            async def _slow_job():
                started.set()
                await gate.wait()
                return {"audio_url": "/workspace_audio/songs/demo_song.wav", "duration": 1.0}

            async def _second_job():
                nonlocal second_ran
                second_ran = True
                return {"audio_url": "/workspace_audio/songs/demo_song.wav", "duration": 1.0}

            q = rc.RemoteTaskQueue()
            try:
                t1 = q.enqueue(kind="song", title="Slow Song", prompt_preview="slow", runner=_slow_job)
                t2 = q.enqueue(kind="sfx", title="Queued SFX", prompt_preview="queued", runner=_second_job)
                await asyncio.wait_for(started.wait(), timeout=2.0)

                # Cancel queued job 2 -> immediately cancelled and never executes
                c2 = await q.cancel(t2.task_id)
                self.assertEqual(c2.status, "cancelled")

                # Cancel running job 1 -> transitions to cancelled
                c1 = await q.cancel(t1.task_id)
                self.assertEqual(c1.status, "cancelled")
                await asyncio.sleep(0.05)
                self.assertFalse(second_ran)
            finally:
                await q.shutdown()

        asyncio.run(_test_cancel_flow())

    # 7. Round 1 Remediation: Cross-Session Task Isolation, LRU Cap & Sec-Fetch-Site --

    def test_task_queue_cross_session_isolation_ws_targeting_and_cleanup(self):
        import threading

        st = self._enable_in_memory("192.168.10.20", 8799)
        origin = "http://192.168.10.20:8799"
        with (
            self._make_remote_client("192.168.10.20", 8799) as client_a,
            self._make_remote_client("192.168.10.20", 8799) as client_b,
        ):
            res_a, csrf_a = self._pair_client(client_a, st["pairing_code"], device_name="Phone A")
            self.assertEqual(res_a.status_code, 200)
            sid_a = res_a.json()["session"]["session_id"]
            cookie_a = client_a.cookies.get(rc.SESSION_COOKIE_NAME)

            res_b, csrf_b = self._pair_client(
                client_b, self.mgr.refresh_pairing_code()["pairing_code"], device_name="Phone B"
            )
            self.assertEqual(res_b.status_code, 200)
            cookie_b = client_b.cookies.get(rc.SESSION_COOKIE_NAME)

            hdrs_a = {"Origin": origin, "X-Sonora-CSRF": csrf_a}
            hdrs_b = {"Origin": origin, "X-Sonora-CSRF": csrf_b}

            release_a = threading.Event()
            started_a = threading.Event()

            def _slow_tts(req: server.SynthesizeReq) -> Dict[str, Any]:
                started_a.set()
                release_a.wait(timeout=3.0)
                out_wav = server.TAKES_DIR / "iso_take_a.wav"
                out_wav.write_bytes(_make_wav_bytes(0.2))
                return {"ok": True, "audio_url": "/workspace_audio/takes/iso_take_a.wav", "duration": 0.2}

            # Open WS for both Phone A and Phone B simultaneously
            with (
                client_a.websocket_connect(
                    "/api/remote/ws",
                    headers={
                        "Host": "192.168.10.20:8799",
                        "Origin": origin,
                        "Cookie": f"{rc.SESSION_COOKIE_NAME}={cookie_a}",
                    },
                ) as ws_a,
                client_b.websocket_connect(
                    "/api/remote/ws",
                    headers={
                        "Host": "192.168.10.20:8799",
                        "Origin": origin,
                        "Cookie": f"{rc.SESSION_COOKIE_NAME}={cookie_b}",
                    },
                ) as ws_b,
            ):
                self.assertEqual(ws_a.receive_json()["type"], "sync")
                self.assertEqual(ws_b.receive_json()["type"], "sync")

                with (
                    patch.object(server.breeze_manager, "get_status", return_value={"ready": True}),
                    patch.object(server, "api_synthesize", side_effect=_slow_tts),
                ):
                    r_enq = client_a.post(
                        "/api/remote/generate/tts",
                        json={"text": "Phone A secret line", "voice_id": "breeze_preset_06"},
                        headers=hdrs_a,
                    )
                    self.assertEqual(r_enq.status_code, 202)
                    task_a_id = r_enq.json()["task_id"]
                    # High-entropy CSPRNG task ID (rtask_ + 22 urlsafe chars for 16 bytes)
                    self.assertTrue(task_a_id.startswith("rtask_"))
                    self.assertGreaterEqual(len(task_a_id), len("rtask_") + 20)
                    self.assertEqual(self.mgr.tasks.get(task_a_id).owner_session_id, sid_a)

                    self.assertTrue(started_a.wait(timeout=2.0))

                    # Phone A sees its own task; Phone B MUST see empty tasks list
                    tasks_a = client_a.get("/api/remote/tasks").json()["tasks"]
                    self.assertEqual(len(tasks_a), 1)
                    self.assertEqual(tasks_a[0]["task_id"], task_a_id)

                    tasks_b_res = client_b.get("/api/remote/tasks")
                    self.assertEqual(tasks_b_res.status_code, 200)
                    self.assertEqual(tasks_b_res.json()["tasks"], [])
                    self.assertNotIn("Phone A secret line", tasks_b_res.text)
                    self.assertNotIn(task_a_id, tasks_b_res.text)

                    # Phone B attempting to cancel Phone A's task gets 404 and does NOT cancel it
                    r_cross_cancel = client_b.post(f"/api/remote/tasks/{task_a_id}/cancel", headers=hdrs_b)
                    self.assertEqual(r_cross_cancel.status_code, 404)
                    self.assertEqual(self.mgr.tasks.get(task_a_id).status, "running")

                    # Let Phone A's task finish -> Phone A WS receives task_update(s); Phone B WS receives NONE
                    release_a.set()
                    seen_a_completed = False
                    for _ in range(10):
                        msg_a = ws_a.receive_json()
                        if msg_a.get("type") == "task_update" and msg_a["task"]["status"] == "completed":
                            self.assertEqual(msg_a["task"]["task_id"], task_a_id)
                            self.assertTrue(msg_a["task"]["result"]["media_handle"])
                            seen_a_completed = True
                            break
                    self.assertTrue(seen_a_completed)

                    # Drain Phone A's library_updated if present, then prove Phone B got zero task pushes
                    ws_b.send_json({"type": "ping"})
                    msg_b = ws_b.receive_json()
                    self.assertEqual(msg_b["type"], "pong", f"Phone B unexpectedly received: {msg_b}")

        # Single-session revoke cancels ONLY that session's tasks; other session's tasks & desktop tasks remain intact
        async def _test_revoke_and_disable_cleanup():
            mgr = rc.RemoteControlManager(
                rc.ServerBackendBridge(server),
                clock=self.clock,
                interface_detector=lambda: [dict(x) for x in self.fake_interfaces],
            )
            try:
                st1 = await mgr.enable(bind_ip="192.168.10.20", port=8799, start_server=False)
                sess_a, _ = mgr.verify_and_consume_pair(code=st1["pairing_code"], client_ip="192.168.10.50")
                st2 = mgr.refresh_pairing_code()
                sess_b, _ = mgr.verify_and_consume_pair(code=st2["pairing_code"], client_ip="192.168.10.51")

                started_a = asyncio.Event()
                started_b = asyncio.Event()
                gate_a = asyncio.Event()
                gate_b = asyncio.Event()

                async def _job_a():
                    started_a.set()
                    await gate_a.wait()
                    return {"audio_url": "/workspace_audio/songs/demo_song.wav", "duration": 1.0}

                async def _job_b():
                    started_b.set()
                    await gate_b.wait()
                    return {"audio_url": "/workspace_audio/songs/demo_song.wav", "duration": 1.0}

                t_a = mgr.tasks.enqueue(
                    kind="tts", title="A running", prompt_preview="a", runner=_job_a, owner_session_id=sess_a.session_id
                )
                t_b = mgr.tasks.enqueue(
                    kind="sfx", title="B queued", prompt_preview="b", runner=_job_b, owner_session_id=sess_b.session_id
                )
                await asyncio.wait_for(started_a.wait(), timeout=2.0)

                # Revoking session A cancels & purges A's running task, allowing B's task to run unaffected
                with patch.object(server.addon_manager, "cancel_active_task") as mock_addon_cancel:
                    await mgr.revoke_session(sess_a.session_id)
                    # TTS task cancellation must NOT touch unrelated desktop addon_manager
                    mock_addon_cancel.assert_not_called()

                self.assertIsNone(mgr.tasks.get(t_a.task_id))
                self.assertEqual(mgr.tasks.list_records(owner_session_id=sess_a.session_id), [])
                await asyncio.wait_for(started_b.wait(), timeout=2.0)
                self.assertEqual(mgr.tasks.get(t_b.task_id).status, "running")

                # Cross-session addon_active cancel guard: if session B runs a song, session C gets 404
                t_b_song = mgr.tasks.enqueue(
                    kind="song",
                    title="B song",
                    prompt_preview="song",
                    runner=_job_b,
                    owner_session_id=sess_b.session_id,
                )
                self.assertEqual(len(mgr.tasks.list_records(owner_session_id=sess_b.session_id)), 2)

                # Disabling LAN cancels all queued/running remote tasks and clears queue state
                await mgr.disable()
                self.assertEqual(mgr.tasks.list_records(), [])
                self.assertIsNone(mgr.tasks.get(t_b.task_id))
                self.assertIsNone(mgr.tasks.get(t_b_song.task_id))
            finally:
                await mgr.shutdown()

        asyncio.run(_test_revoke_and_disable_cleanup())

    def test_pairing_rate_limiter_hard_cap_and_lru_eviction(self):
        # Default hard cap is 1024
        default_lim = rc.PairingRateLimiter(clock=self.clock)
        self.assertEqual(default_lim._max_tracked_ips, rc.MAX_RATE_LIMIT_IPS)
        self.assertEqual(rc.MAX_RATE_LIMIT_IPS, 1024)

        # Small cap verifies LRU eviction order
        lim = rc.PairingRateLimiter(
            fail_threshold=5,
            global_max_fails=10000,
            max_tracked_ips=4,
            clock=self.clock,
        )
        for i in range(4):
            lim.record_failure(f"10.0.0.{i}")
            self.clock.advance(1.0)
        self.assertEqual(len(lim._ip_states), 4)

        # Touch 10.0.0.0 so 10.0.0.1 becomes the least recently active (LRU)
        lim.check_allowed("10.0.0.0")
        self.clock.advance(1.0)
        lim.record_failure("10.0.0.4")
        self.assertEqual(len(lim._ip_states), 4)
        self.assertNotIn("10.0.0.1", lim._ip_states)
        self.assertIn("10.0.0.0", lim._ip_states)
        self.assertIn("10.0.0.4", lim._ip_states)

        # Stale expired buckets are reclaimed before active buckets
        self.clock.advance(400.0)
        lim.record_failure("10.0.0.99")
        self.assertLessEqual(len(lim._ip_states), 4)
        self.assertIn("10.0.0.99", lim._ip_states)

        # Flood 2000 distinct IPs into default-cap limiter -> strictly bounded <= 1024 at all times
        flood_lim = rc.PairingRateLimiter(global_max_fails=100000, clock=self.clock)
        for i in range(2000):
            flood_lim.record_failure(f"192.168.{i // 256}.{i % 256}")
            self.assertLessEqual(len(flood_lim._ip_states), rc.MAX_RATE_LIMIT_IPS)

    def test_sec_fetch_site_lan_http_absent_allowed_and_duplicates_rejected(self):
        st = self._enable_in_memory("192.168.10.20", 8799)
        origin = "http://192.168.10.20:8799"
        client = self._make_remote_client("192.168.10.20", 8799)

        # 1) LAN HTTP without Sec-Fetch-Site (normal mobile browser on http://192.168.x.x) is ALLOWED
        r_pair = client.post(
            "/api/remote/pair",
            json={"code": st["pairing_code"], "device_name": "LAN Phone"},
            headers={"Origin": origin},
        )
        self.assertEqual(r_pair.status_code, 200, r_pair.text)
        csrf = r_pair.json()["csrf_token"]
        cookie_val = client.cookies.get(rc.SESSION_COOKIE_NAME)

        # GET & authenticated POST without Sec-Fetch-Site are ALLOWED when Origin + Cookie + CSRF are valid
        self.assertEqual(client.get("/api/remote/session").status_code, 200)
        r_cancel_no_sfs = client.post(
            "/api/remote/tasks/nonexistent/cancel",
            headers={"Origin": origin, "X-Sonora-CSRF": csrf},
        )
        # Reaches handler (404 task not found), NOT 403
        self.assertEqual(r_cancel_no_sfs.status_code, 404)

        # 2) Single invalid Sec-Fetch-Site on HTTP GET API and POST -> 403
        for bad_val in ("cross-site", "same-site", "none"):
            self.assertEqual(
                client.get("/api/remote/session", headers={"Sec-Fetch-Site": bad_val}).status_code,
                403,
                f"GET /api/remote/session should reject Sec-Fetch-Site={bad_val}",
            )
            self.assertEqual(
                client.post(
                    "/api/remote/tasks/nonexistent/cancel",
                    headers={"Origin": origin, "X-Sonora-CSRF": csrf, "Sec-Fetch-Site": bad_val},
                ).status_code,
                403,
                f"POST should reject Sec-Fetch-Site={bad_val}",
            )

        # 3) Duplicate Sec-Fetch-Site headers on HTTP GET, HTTP POST, and WebSocket -> 403 / close 1008
        async def _call_asgi(scope: Dict[str, Any]) -> List[Dict[str, Any]]:
            sent: List[Dict[str, Any]] = []

            async def _receive() -> Dict[str, Any]:
                return {"type": "http.request", "body": b"{}", "more_body": False}

            async def _send(msg: Dict[str, Any]) -> None:
                sent.append(msg)

            await self.mgr.remote_app(scope, _receive, _send)
            return sent

        base_http_headers = [
            (b"host", b"192.168.10.20:8799"),
            (b"origin", origin.encode("ascii")),
            (b"cookie", f"{rc.SESSION_COOKIE_NAME}={cookie_val}".encode("ascii")),
            (b"x-sonora-csrf", csrf.encode("ascii")),
            (b"content-type", b"application/json"),
        ]
        for dup_pair in (
            [(b"sec-fetch-site", b"same-origin"), (b"sec-fetch-site", b"same-origin")],
            [(b"sec-fetch-site", b"same-origin"), (b"sec-fetch-site", b"cross-site")],
        ):
            # Duplicate on HTTP POST -> 403
            msgs_post = asyncio.run(
                _call_asgi(
                    {
                        "type": "http",
                        "asgi": {"version": "3.0"},
                        "http_version": "1.1",
                        "method": "POST",
                        "scheme": "http",
                        "path": "/api/remote/tasks/nonexistent/cancel",
                        "raw_path": b"/api/remote/tasks/nonexistent/cancel",
                        "query_string": b"",
                        "headers": base_http_headers + dup_pair,
                        "client": ("192.168.10.99", 54321),
                        "server": ("192.168.10.20", 8799),
                    }
                )
            )
            self.assertEqual(msgs_post[0]["status"], 403)

            # Duplicate on HTTP GET /api/remote/session -> 403
            msgs_get = asyncio.run(
                _call_asgi(
                    {
                        "type": "http",
                        "asgi": {"version": "3.0"},
                        "http_version": "1.1",
                        "method": "GET",
                        "scheme": "http",
                        "path": "/api/remote/session",
                        "raw_path": b"/api/remote/session",
                        "query_string": b"",
                        "headers": base_http_headers + dup_pair,
                        "client": ("192.168.10.99", 54321),
                        "server": ("192.168.10.20", 8799),
                    }
                )
            )
            self.assertEqual(msgs_get[0]["status"], 403)

            # Duplicate on WebSocket /api/remote/ws -> closed with 1008 before accept
            msgs_ws = asyncio.run(
                _call_asgi(
                    {
                        "type": "websocket",
                        "asgi": {"version": "3.0"},
                        "http_version": "1.1",
                        "scheme": "ws",
                        "path": "/api/remote/ws",
                        "raw_path": b"/api/remote/ws",
                        "query_string": b"",
                        "headers": base_http_headers + dup_pair,
                        "client": ("192.168.10.99", 54321),
                        "server": ("192.168.10.20", 8799),
                    }
                )
            )
            self.assertEqual(msgs_ws[0]["type"], "websocket.close")
            self.assertEqual(msgs_ws[0]["code"], 1008)

        # 4) WebSocket without Sec-Fetch-Site (LAN HTTP) succeeds; invalid single Sec-Fetch-Site rejected
        with client.websocket_connect(
            "/api/remote/ws",
            headers={
                "Host": "192.168.10.20:8799",
                "Origin": origin,
                "Cookie": f"{rc.SESSION_COOKIE_NAME}={cookie_val}",
            },
        ) as ws_ok:
            self.assertEqual(ws_ok.receive_json()["type"], "sync")

        for bad_val in ("cross-site", "same-site", "none"):
            with self.assertRaises(Exception):
                with client.websocket_connect(
                    "/api/remote/ws",
                    headers={
                        "Host": "192.168.10.20:8799",
                        "Origin": origin,
                        "Sec-Fetch-Site": bad_val,
                        "Cookie": f"{rc.SESSION_COOKIE_NAME}={cookie_val}",
                    },
                ):
                    pass

    # 8. Round 2 Remediation: Strict addon_active Boundary & Fail-Closed Lockout Table --

    def test_addon_active_strict_boundary_desktop_and_cross_session(self):
        import threading

        st = self._enable_in_memory("192.168.10.20", 8799)
        origin = "http://192.168.10.20:8799"
        addon_progress = {
            "active": True,
            "task_type": "song",
            "model_id": "ace_step",
            "step": 5,
            "total_steps": 8,
            "percent": 62.5,
            "stage": "diffusing",
            "elapsed_sec": 4.1,
        }

        with (
            self._make_remote_client("192.168.10.20", 8799) as client_a,
            self._make_remote_client("192.168.10.20", 8799) as client_b,
        ):
            res_a, csrf_a = self._pair_client(client_a, st["pairing_code"], device_name="Phone A")
            self.assertEqual(res_a.status_code, 200)
            cookie_a = client_a.cookies.get(rc.SESSION_COOKIE_NAME)
            hdrs_a = {"Origin": origin, "X-Sonora-CSRF": csrf_a}

            res_b, csrf_b = self._pair_client(
                client_b, self.mgr.refresh_pairing_code()["pairing_code"], device_name="Phone B"
            )
            self.assertEqual(res_b.status_code, 200)
            cookie_b = client_b.cookies.get(rc.SESSION_COOKIE_NAME)
            hdrs_b = {"Origin": origin, "X-Sonora-CSRF": csrf_b}

            # Scenario A: Desktop-initiated addon task is running (no remote song task active).
            with (
                patch.object(server.addon_manager, "get_task_status", return_value=dict(addon_progress)),
                patch.object(
                    server.addon_manager,
                    "cancel_active_task",
                    return_value={"ok": True, "cancelled": True, "was_busy": True},
                ) as mock_cancel_desktop,
            ):
                r_tasks = client_a.get("/api/remote/tasks")
                self.assertEqual(r_tasks.status_code, 200)
                body = r_tasks.json()
                self.assertIsNone(body["addon_task"])
                self.assertTrue(body["engine_busy"])
                self.assertNotIn("ace_step", r_tasks.text)
                self.assertNotIn("diffusing", r_tasks.text)

                with client_a.websocket_connect(
                    "/api/remote/ws",
                    headers={
                        "Host": "192.168.10.20:8799",
                        "Origin": origin,
                        "Cookie": f"{rc.SESSION_COOKIE_NAME}={cookie_a}",
                    },
                ) as ws_a:
                    sync_a = ws_a.receive_json()
                    self.assertEqual(sync_a["type"], "sync")
                    self.assertIsNone(sync_a["addon_task"])
                    self.assertTrue(sync_a["engine_busy"])
                    self.assertNotIn("ace_step", json.dumps(sync_a))

                # Attempting addon_active cancel MUST 404 and NEVER touch desktop addon_manager
                r_cancel = client_a.post("/api/remote/tasks/addon_active/cancel", headers=hdrs_a)
                self.assertEqual(r_cancel.status_code, 404)
                mock_cancel_desktop.assert_not_called()

            # Scenario B: Phone A is running a remote song task.
            song_started = threading.Event()
            song_release = threading.Event()

            async def _slow_remote_song(req: server.MusicSongReq) -> Dict[str, Any]:
                song_started.set()
                try:
                    await asyncio.to_thread(song_release.wait, 5.0)
                except asyncio.CancelledError:
                    raise
                return {
                    "ok": True,
                    "id": "song_a_running",
                    "audio_url": "/workspace_audio/songs/demo_song.wav",
                    "duration": 0.25,
                    "model_id": "ace_step",
                }

            with (
                patch.object(
                    server.addon_manager,
                    "get_status",
                    return_value={"song_ready": True, "addons": [], "song_model": "ace_step"},
                ),
                patch.object(server.addon_manager, "get_task_status", return_value=dict(addon_progress)),
                patch.object(server, "api_music_song", side_effect=_slow_remote_song),
                patch.object(
                    server.addon_manager,
                    "cancel_active_task",
                    return_value={"ok": True, "cancelled": True, "was_busy": True},
                ) as mock_cancel_song,
            ):
                r_enq = client_a.post(
                    "/api/remote/generate/song",
                    json={"title": "Phone A Song", "style_prompt": "ambient", "instrumental": True},
                    headers=hdrs_a,
                )
                self.assertEqual(r_enq.status_code, 202, r_enq.text)
                song_tid = r_enq.json()["task_id"]
                self.assertTrue(song_started.wait(timeout=2.0))

                # Phone A (owner) DOES see its own addon_task progress on HTTP and WS sync
                r_tasks_a = client_a.get("/api/remote/tasks")
                self.assertEqual(r_tasks_a.status_code, 200)
                self.assertEqual(r_tasks_a.json()["addon_task"]["model_id"], "ace_step")
                self.assertEqual(r_tasks_a.json()["addon_task"]["percent"], 62.5)
                self.assertTrue(r_tasks_a.json()["engine_busy"])

                with client_a.websocket_connect(
                    "/api/remote/ws",
                    headers={
                        "Host": "192.168.10.20:8799",
                        "Origin": origin,
                        "Cookie": f"{rc.SESSION_COOKIE_NAME}={cookie_a}",
                    },
                ) as ws_a2:
                    sync_a2 = ws_a2.receive_json()
                    self.assertEqual(sync_a2["addon_task"]["model_id"], "ace_step")
                    self.assertTrue(sync_a2["engine_busy"])

                # Phone B (non-owner) MUST NOT see Phone A's addon_task on HTTP or WS sync
                r_tasks_b = client_b.get("/api/remote/tasks")
                self.assertEqual(r_tasks_b.status_code, 200)
                self.assertIsNone(r_tasks_b.json()["addon_task"])
                self.assertTrue(r_tasks_b.json()["engine_busy"])
                self.assertNotIn("ace_step", r_tasks_b.text)
                self.assertNotIn("diffusing", r_tasks_b.text)

                with client_b.websocket_connect(
                    "/api/remote/ws",
                    headers={
                        "Host": "192.168.10.20:8799",
                        "Origin": origin,
                        "Cookie": f"{rc.SESSION_COOKIE_NAME}={cookie_b}",
                    },
                ) as ws_b2:
                    sync_b2 = ws_b2.receive_json()
                    self.assertIsNone(sync_b2["addon_task"])
                    self.assertTrue(sync_b2["engine_busy"])
                    self.assertNotIn("ace_step", json.dumps(sync_b2))

                # Phone B calling addon_active cancel MUST 404, NOT call cancel_active_task, and NOT cancel Phone A's song
                r_b_cancel = client_b.post("/api/remote/tasks/addon_active/cancel", headers=hdrs_b)
                self.assertEqual(r_b_cancel.status_code, 404)
                mock_cancel_song.assert_not_called()
                self.assertEqual(self.mgr.tasks.get(song_tid).status, "running")

                # Phone A (owner) calling addon_active cancel succeeds and cancels its own running song
                r_a_cancel = client_a.post("/api/remote/tasks/addon_active/cancel", headers=hdrs_a)
                self.assertEqual(r_a_cancel.status_code, 200, r_a_cancel.text)
                self.assertTrue(r_a_cancel.json()["cancelled"])
                self.assertEqual(r_a_cancel.json()["task"]["task_id"], song_tid)
                self.assertEqual(r_a_cancel.json()["task"]["status"], "cancelled")
                mock_cancel_song.assert_called_once()
                song_release.set()

    def test_pairing_rate_limiter_never_evicts_active_locks_and_fails_closed(self):
        lim = rc.PairingRateLimiter(
            fail_threshold=2,
            base_lockout_sec=60.0,
            global_max_fails=10000,
            max_tracked_ips=3,
            clock=self.clock,
        )

        # Fill all 3 slots with active 60s lockouts
        locked_ips = ("10.1.0.1", "10.1.0.2", "10.1.0.3")
        for ip in locked_ips:
            self.assertEqual(lim.record_failure(ip), 0)
            self.assertGreaterEqual(lim.record_failure(ip), 60)
            self.clock.advance(1.0)
        self.assertEqual(len(lim._ip_states), 3)

        # Flood 20 new unknown IPs: ALL fail closed (429 / retry > 0) and ZERO locked IPs are evicted
        for idx in range(20):
            new_ip = f"10.2.0.{idx + 1}"
            allowed, retry_check = lim.check_allowed(new_ip)
            self.assertFalse(allowed, f"New IP {new_ip} must fail closed when table is full of active locks")
            self.assertGreater(retry_check, 0)
            retry_rec = lim.record_failure(new_ip)
            self.assertGreater(retry_rec, 0)
            self.assertEqual(len(lim._ip_states), 3)

        # Original 3 locked IPs MUST all remain present and locked
        for ip in locked_ips:
            self.assertIn(ip, lim._ip_states)
            allowed, retry = lim.check_allowed(ip)
            self.assertFalse(allowed, f"Original locked IP {ip} must NOT be evicted")
            self.assertGreater(retry, 0)

        # Verify end-to-end manager verify_and_consume_pair also returns 429 ERR_PAIR_RATE_LIMITED
        mgr = rc.RemoteControlManager(
            rc.ServerBackendBridge(server),
            clock=self.clock,
            interface_detector=lambda: [dict(x) for x in self.fake_interfaces],
            rate_limiter=lim,
        )
        try:
            st = asyncio.run(mgr.enable(bind_ip="192.168.10.20", port=8799, start_server=False))
            with self.assertRaises(server.HTTPException) as ctx:
                mgr.verify_and_consume_pair(code=st["pairing_code"], client_ip="10.9.9.9")
            self.assertEqual(ctx.exception.status_code, 429)
            self.assertEqual(ctx.exception.detail, rc.ERR_PAIR_RATE_LIMITED)
        finally:
            asyncio.run(mgr.shutdown())

        # Once active locks expire, capacity is reclaimed and new IPs are admitted cleanly
        self.clock.advance(61.0)
        allowed_after, retry_after = lim.check_allowed("10.9.9.9")
        self.assertTrue(allowed_after)
        self.assertEqual(retry_after, 0)
        self.assertEqual(lim.record_failure("10.9.9.9"), 0)
        self.assertIn("10.9.9.9", lim._ip_states)
        self.assertLessEqual(len(lim._ip_states), 3)

    def test_session_id_header_binding_enforcement_and_backward_compat(self):
        st = self._enable_in_memory("192.168.10.20", 8799)
        origin = "http://192.168.10.20:8799"
        base_read_hdrs = {"Sec-Fetch-Site": "same-origin"}
        base_write_hdrs = {"Origin": origin, "Sec-Fetch-Site": "same-origin"}

        # Pair Session A
        client_a = self._make_remote_client("192.168.10.20", 8799)
        res_a, csrf_a = self._pair_client(client_a, st["pairing_code"], device_name="Tab A")
        self.assertEqual(res_a.status_code, 200)
        sid_a = res_a.json()["session"]["session_id"]

        # Refresh pairing code and pair Session B
        st_b = self.mgr.refresh_pairing_code()
        client_b = self._make_remote_client("192.168.10.20", 8799)
        res_b, csrf_b = self._pair_client(client_b, st_b["pairing_code"], device_name="Tab B")
        self.assertEqual(res_b.status_code, 200)
        sid_b = res_b.json()["session"]["session_id"]
        self.assertNotEqual(sid_a, sid_b)

        # 1) Backward compatibility: omitting X-Sonora-Session-Id keeps existing behavior on all read routes
        r_sess_no_hdr = client_a.get("/api/remote/session", headers=base_read_hdrs)
        self.assertEqual(r_sess_no_hdr.status_code, 200)
        self.assertEqual(r_sess_no_hdr.json()["session"]["session_id"], sid_a)

        r_lib_no_hdr = client_a.get("/api/remote/library", headers=base_read_hdrs)
        self.assertEqual(r_lib_no_hdr.status_code, 200)
        items_a = r_lib_no_hdr.json()["items"]
        self.assertGreaterEqual(len(items_a), 1)
        media_url_a = items_a[0]["media_url"]
        download_url_a = items_a[0]["download_url"]
        self.assertEqual(client_a.get(media_url_a, headers=base_read_hdrs).status_code, 200)
        self.assertEqual(client_a.get(download_url_a, headers=base_read_hdrs).status_code, 200)

        # Cross-session media/download handle check (Session B cookie requesting Session A's handle without header -> 403)
        self.assertEqual(client_b.get(media_url_a, headers=base_read_hdrs).status_code, 403)
        self.assertEqual(client_b.get(download_url_a, headers=base_read_hdrs).status_code, 403)

        # 2) Matching X-Sonora-Session-Id succeeds for reads & writes
        match_read = {**base_read_hdrs, "X-Sonora-Session-Id": sid_a}
        match_write = {**base_write_hdrs, "X-Sonora-Session-Id": sid_a, "X-Sonora-CSRF": csrf_a}
        self.assertEqual(client_a.get("/api/remote/session", headers=match_read).status_code, 200)
        self.assertEqual(client_a.get("/api/remote/tasks", headers=match_read).status_code, 200)
        self.assertEqual(client_a.get("/api/remote/library", headers=match_read).status_code, 200)
        r_presets = client_a.get("/api/remote/presets", headers=match_read)
        self.assertEqual(r_presets.status_code, 200)
        voice_id = r_presets.json()["voices"][0]["id"]
        self.assertEqual(client_a.get(media_url_a, headers=match_read).status_code, 200)
        self.assertEqual(client_a.get(download_url_a, headers=match_read).status_code, 200)

        # CI runners have no local Breeze runtime; advertise it as ready so the TTS task is accepted.
        with patch.object(server.breeze_manager, "get_status", return_value={"ready": True}):
            r_tts_ok = client_a.post(
                "/api/remote/generate/tts",
                json={"voice_id": voice_id, "text": "session binding ok"},
                headers=match_write,
            )
        self.assertEqual(r_tts_ok.status_code, 202)
        task_id_a = r_tts_ok.json()["task_id"]

        # 3) Mismatched X-Sonora-Session-Id (and empty header) fails closed with 401 {"error": "session_mismatch"}
        for bad_sid in (sid_b, "", "   "):
            bad_read = {**base_read_hdrs, "X-Sonora-Session-Id": bad_sid}
            for path in (
                "/api/remote/session",
                "/api/remote/tasks",
                "/api/remote/library",
                "/api/remote/presets",
                media_url_a,
                download_url_a,
            ):
                resp = client_a.get(path, headers=bad_read)
                self.assertEqual(resp.status_code, 401, f"Expected 401 on {path} with sid={bad_sid!r}")
                body = resp.json()
                self.assertEqual(body.get("error"), "session_mismatch")
                self.assertNotIn("csrf_token", body)
                self.assertNotIn("session", body)
                self.assertNotIn("tasks", body)
                self.assertNotIn("items", body)

            # Write routes (even if attacker/tab somehow passed Session A's CSRF) MUST still fail closed 401 session_mismatch
            bad_write_a_csrf = {**base_write_hdrs, "X-Sonora-Session-Id": bad_sid, "X-Sonora-CSRF": csrf_a}
            for path, payload in (
                ("/api/remote/generate/tts", {"voice_id": voice_id, "text": "must reject"}),
                (f"/api/remote/tasks/{task_id_a}/cancel", None),
            ):
                resp = client_a.post(path, json=payload, headers=bad_write_a_csrf)
                self.assertEqual(resp.status_code, 401, f"Expected 401 on POST {path} with sid={bad_sid!r}")
                self.assertEqual(resp.json().get("error"), "session_mismatch")

            # POST /logout with mismatched X-Sonora-Session-Id MUST return 401 session_mismatch and NOT revoke Session A
            for csrf_try in (csrf_a, csrf_b):
                r_logout_bad = client_a.post(
                    "/api/remote/logout",
                    headers={**base_write_hdrs, "X-Sonora-Session-Id": bad_sid, "X-Sonora-CSRF": csrf_try},
                )
                self.assertEqual(r_logout_bad.status_code, 401)
                self.assertEqual(r_logout_bad.json().get("error"), "session_mismatch")

        # Verify Session A is still alive (was NOT revoked by mismatched logout) and can cancel + logout cleanly with matching header
        self.assertEqual(client_a.get("/api/remote/session", headers=match_read).status_code, 200)
        r_cancel_ok = client_a.post(f"/api/remote/tasks/{task_id_a}/cancel", headers=match_write)
        self.assertEqual(r_cancel_ok.status_code, 200)

        r_logout_ok = client_a.post("/api/remote/logout", headers=match_write)
        self.assertEqual(r_logout_ok.status_code, 200)
        # Session A is now revoked, while Session B remains active
        self.assertEqual(client_a.get("/api/remote/session", headers=base_read_hdrs).status_code, 401)
        self.assertEqual(
            client_b.get("/api/remote/session", headers={**base_read_hdrs, "X-Sonora-Session-Id": sid_b}).status_code,
            200,
        )

    def test_ws_initial_sync_precedes_registration_and_broadcasts_include_session_id(self):
        st = self._enable_in_memory("192.168.10.20", 8799)
        origin = "http://192.168.10.20:8799"
        client_a = self._make_remote_client("192.168.10.20", 8799)
        res_a, _csrf_a = self._pair_client(client_a, st["pairing_code"], device_name="Phone WS")
        self.assertEqual(res_a.status_code, 200)
        sid_a = res_a.json()["session"]["session_id"]
        cookie_val = client_a.cookies.get(rc.SESSION_COOKIE_NAME)
        self.assertTrue(cookie_val)

        order: List[str] = []
        orig_register_phone = self.mgr.hub.register_phone

        def _spy_register_phone(ws_obj: Any, sess_id: str) -> str:
            # At registration time, initial `sync` MUST already have been sent on `ws_obj`,
            # and before this call completes, phone_ws_count_for_session(sess_id) is 0.
            self.assertEqual(self.mgr.hub.phone_ws_count_for_session(sess_id), 0)
            order.append(f"register:{sess_id}")
            return orig_register_phone(ws_obj, sess_id)

        rec = rc.RemoteTaskRecord(
            task_id="rtask_ws_sid_1",
            kind="tts",
            title="WS session_id check",
            prompt_preview="WS session_id check",
            status="completed",
            progress=1.0,
            stage="done",
            owner_session_id=sid_a,
            result_item_id="take_ws_1",
        )

        with patch.object(self.mgr.hub, "register_phone", side_effect=_spy_register_phone):
            with client_a.websocket_connect(
                "/api/remote/ws",
                headers={
                    "Host": "192.168.10.20:8799",
                    "Origin": origin,
                    "Sec-Fetch-Site": "same-origin",
                    "Cookie": f"{rc.SESSION_COOKIE_NAME}={cookie_val}",
                },
            ) as ws:
                # 1) First frame is guaranteed to be `sync` carrying non-empty `session_id`
                first = ws.receive_json()
                self.assertEqual(first["type"], "sync")
                self.assertIsInstance(first.get("session_id"), str)
                self.assertEqual(first.get("session_id"), sid_a)
                self.assertIn(f"register:{sid_a}", order)

                # 2) Broadcast task_update & library_updated after registration both include `session_id`
                asyncio.run(self.mgr._on_task_update(rec))
                tu_msg = ws.receive_json()
                self.assertEqual(tu_msg["type"], "task_update")
                self.assertEqual(tu_msg.get("session_id"), sid_a)
                self.assertEqual(tu_msg["task"]["task_id"], "rtask_ws_sid_1")

                asyncio.run(self.mgr._on_generation_completed(rec))
                lib_msg = ws.receive_json()
                self.assertEqual(lib_msg["type"], "library_updated")
                self.assertEqual(lib_msg.get("session_id"), sid_a)
                self.assertEqual(lib_msg["item_id"], "take_ws_1")


class LiveSubServerAndMainAppRegressionTests(unittest.TestCase):
    """Tests real single-NIC uvicorn socket binding/teardown and :8788 security zero-regression."""

    def test_live_single_nic_uvicorn_bind_port_fallback_and_shutdown(self):
        real_ifaces = rc.detect_private_interfaces()
        if not real_ifaces:
            self.skipTest("No active private IPv4 interface available in this test environment.")
        real_ip = real_ifaces[0]["ip"]
        self.assertNotEqual(real_ip, "0.0.0.0")

        # Occupy a probe port on real_ip to verify automatic fallback to next port
        blocker = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        blocker.bind((real_ip, 0))
        blocker.listen(1)
        busy_port = blocker.getsockname()[1]

        mgr = rc.RemoteControlManager(
            rc.ServerBackendBridge(server),
            default_port=busy_port,
            interface_detector=lambda: [dict(real_ifaces[0])],
        )

        async def _run_live():
            try:
                st = await mgr.enable(bind_ip=real_ip, port=busy_port, start_server=True)
                self.assertTrue(st["enabled"])
                self.assertEqual(st["bind_ip"], real_ip)
                self.assertNotEqual(st["bind_ip"], "0.0.0.0")
                bound_port = st["port"]
                self.assertNotEqual(bound_port, busy_port)

                # Real HTTP request with valid Host -> 200
                def _fetch(host_hdr: Optional[str] = None) -> int:
                    req = urllib.request.Request(f"http://{real_ip}:{bound_port}/favicon.ico")
                    if host_hdr:
                        req.add_header("Host", host_hdr)
                    try:
                        with urllib.request.urlopen(req, timeout=3.0) as resp:
                            return resp.status
                    except urllib.error.HTTPError as exc:
                        code = exc.code
                        exc.close()
                        return code

                self.assertEqual(await asyncio.to_thread(_fetch), 200)
                self.assertEqual(await asyncio.to_thread(_fetch, "evil.example:8799"), 403)

                # Disable stops listener and releases the port
                st_off = await mgr.disable()
                self.assertFalse(st_off["enabled"])
                await asyncio.sleep(0.05)

                # Verify port can now be bound again (no leaked listener)
                rebind = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                try:
                    rebind.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                    rebind.bind((real_ip, bound_port))
                finally:
                    rebind.close()
            finally:
                await mgr.shutdown()

        try:
            asyncio.run(_run_live())
        finally:
            blocker.close()

    def test_main_8788_management_routes_and_security_boundary_intact(self):
        with (
            patch.object(server, "_shutdown_all_local_engines"),
            TestClient(server.app) as client,
        ):
            # Desktop management routes are protected by :8788 _local_request_guard_middleware
            self.assertEqual(client.get("/api/remote/status", headers={"Host": "evil.example"}).status_code, 403)
            self.assertEqual(
                client.post(
                    "/api/remote/enable",
                    json={"bind_ip": "0.0.0.0"},
                    headers={"Origin": "https://evil.example"},
                ).status_code,
                403,
            )
            # Valid local request sees remote control disabled by default
            st = client.get("/api/remote/status")
            self.assertEqual(st.status_code, 200)
            self.assertFalse(st.json()["enabled"])

            # Attempting to bind 0.0.0.0 from desktop returns 400
            r_wild = client.post("/api/remote/enable", json={"bind_ip": "0.0.0.0"})
            self.assertEqual(r_wild.status_code, 400)
            self.assertFalse(server.remote_manager.enabled)

            # Refresh pairing while disabled returns 409
            r_ref = client.post("/api/remote/pairing/refresh")
            self.assertEqual(r_ref.status_code, 409)

            # Delete nonexistent session returns 404
            self.assertEqual(client.delete("/api/remote/sessions/rem_doesnotexist").status_code, 404)

            # Delete all sessions returns 200
            r_del_all = client.delete("/api/remote/sessions")
            self.assertEqual(r_del_all.status_code, 200)
            self.assertEqual(r_del_all.json()["active_sessions"], 0)

            # Original :8788 CSP and local-only boundaries remain intact
            self.assertIn("http://127.0.0.1:*", server._UI_CSP)
            self.assertNotIn("0.0.0.0", server._UI_CSP)

    def test_main_lifespan_shutdown_disables_remote_manager(self):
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
        fresh_mgr = rc.RemoteControlManager(
            rc.ServerBackendBridge(server),
            interface_detector=lambda: [dict(x) for x in fake_ifaces],
        )
        try:
            with (
                patch.object(server, "remote_manager", fresh_mgr),
                patch.object(server, "_shutdown_all_local_engines") as mock_shutdown_engines,
            ):
                with TestClient(server.app):
                    asyncio.run(fresh_mgr.enable(bind_ip="192.168.10.20", port=8799, start_server=False))
                    self.assertTrue(fresh_mgr.enabled)
                # Exiting TestClient triggers _app_lifespan teardown -> remote_manager cleanly disabled & shutdown
                self.assertFalse(fresh_mgr.enabled)
                self.assertTrue(fresh_mgr.shutting_down)
                self.assertEqual(fresh_mgr.get_status()["active_sessions"], 0)
                mock_shutdown_engines.assert_called_once_with(fast=True)
        finally:
            asyncio.run(fresh_mgr.shutdown())

    def test_live_uvicorn_ws_4401_on_revoked_session_and_pre_accept_403_on_bad_host_origin(self):
        import websockets

        real_ifaces = rc.detect_private_interfaces()
        if not real_ifaces:
            self.skipTest("No active private IPv4 interface available in this test environment.")
        real_ip = real_ifaces[0]["ip"]

        mgr = rc.RemoteControlManager(
            rc.ServerBackendBridge(server),
            default_port=0,
            interface_detector=lambda: [dict(real_ifaces[0])],
        )

        async def _run():
            try:
                st = await mgr.enable(bind_ip=real_ip, port=8799, start_server=True)
                port = st["port"]
                origin = f"http://{real_ip}:{port}"
                ws_url = f"ws://{real_ip}:{port}/api/remote/ws"

                # 1) Bad Origin MUST be rejected BEFORE accept (HTTP 403 handshake rejection)
                with self.assertRaises(Exception) as bad_origin_ctx:
                    async with websockets.connect(ws_url, origin="http://evil.example"):
                        pass
                status_code = getattr(getattr(bad_origin_ctx.exception, "response", None), "status_code", None)
                if status_code is not None:
                    self.assertEqual(status_code, 403)

                # 2) Bad Host MUST be rejected BEFORE accept (HTTP 403 handshake rejection)
                with self.assertRaises(Exception) as bad_host_ctx:
                    async with websockets.connect(
                        ws_url,
                        origin=origin,
                        additional_headers={"Host": f"evil.example:{port}"},
                    ):
                        pass
                host_status = getattr(getattr(bad_host_ctx.exception, "response", None), "status_code", None)
                if host_status is not None:
                    self.assertEqual(host_status, 403)

                # 3) Pair -> connect -> revoke session -> reconnect with revoked cookie receives exact 4401
                sess, raw_tok = mgr.verify_and_consume_pair(code=st["pairing_code"], client_ip=real_ip)
                cookie_hdr = f"{rc.SESSION_COOKIE_NAME}={raw_tok}"

                async with websockets.connect(
                    ws_url,
                    origin=origin,
                    additional_headers={"Cookie": cookie_hdr},
                ) as ws_ok:
                    first = json.loads(await asyncio.wait_for(ws_ok.recv(), timeout=3.0))
                    self.assertEqual(first["type"], "sync")
                    await ws_ok.send(json.dumps({"type": "ping"}))
                    pong = json.loads(await asyncio.wait_for(ws_ok.recv(), timeout=3.0))
                    self.assertEqual(pong["type"], "pong")

                await mgr.revoke_session(sess.session_id)

                # Reconnect with revoked cookie on valid Host + Origin -> server accepts and immediately closes 4401
                async with websockets.connect(
                    ws_url,
                    origin=origin,
                    additional_headers={"Cookie": cookie_hdr},
                ) as ws_revoked:
                    with self.assertRaises(websockets.exceptions.ConnectionClosed) as close_ctx:
                        await asyncio.wait_for(ws_revoked.recv(), timeout=3.0)
                    close_code = close_ctx.exception.rcvd.code if close_ctx.exception.rcvd else None
                    self.assertEqual(close_code, 4401)
            finally:
                await mgr.shutdown()

        asyncio.run(_run())

    def test_cancelled_to_thread_tts_waits_for_worker_exit_before_next_task(self):
        import threading

        async def _run():
            active_in_thread = 0
            max_concurrent = 0
            task1_entered = threading.Event()
            task1_release = threading.Event()
            task2_entered = threading.Event()
            order_log: List[str] = []

            queue = rc.RemoteTaskQueue(thread_drain_timeout_sec=5.0, shutdown_drain_timeout_sec=0.5)

            def _blocking_job(name: str, entered_ev: threading.Event, release_ev: Optional[threading.Event]) -> Dict[str, Any]:
                nonlocal active_in_thread, max_concurrent
                active_in_thread += 1
                max_concurrent = max(max_concurrent, active_in_thread)
                order_log.append(f"enter:{name}")
                entered_ev.set()
                try:
                    if release_ev is not None:
                        release_ev.wait(timeout=4.0)
                    order_log.append(f"exit:{name}")
                    return {"audio_url": "/workspace_audio/takes/ok.wav", "duration": 1.0}
                finally:
                    active_in_thread -= 1

            async def _runner_1() -> Dict[str, Any]:
                return await queue.run_in_thread(_blocking_job, "job1", task1_entered, task1_release)

            async def _runner_2() -> Dict[str, Any]:
                return await queue.run_in_thread(_blocking_job, "job2", task2_entered, None)

            try:
                t1 = queue.enqueue(kind="tts", title="Job 1", prompt_preview="1", runner=_runner_1, owner_session_id="s1")
                # Wait until job1 is genuinely running inside the worker thread
                for _ in range(100):
                    if task1_entered.is_set():
                        break
                    await asyncio.sleep(0.01)
                self.assertTrue(task1_entered.is_set())

                # Cancel job1 and immediately enqueue job2 while job1 thread is STILL blocked
                await queue.cancel(t1.task_id, owner_session_id="s1")
                t2 = queue.enqueue(kind="tts", title="Job 2", prompt_preview="2", runner=_runner_2, owner_session_id="s1")

                # Give event loop plenty of ticks: job2 MUST NOT start while job1 thread hasn't exited
                await asyncio.sleep(0.12)
                self.assertFalse(task2_entered.is_set(), "Task 2 must wait for cancelled Task 1 worker thread to exit")

                # Now release job1 thread -> job1 exits -> job2 starts and completes cleanly
                task1_release.set()
                for _ in range(150):
                    rec2 = queue.get(t2.task_id)
                    if rec2 is not None and rec2.status == "completed":
                        break
                    await asyncio.sleep(0.01)

                self.assertTrue(task2_entered.is_set())
                self.assertEqual(queue.get(t2.task_id).status, "completed")
                self.assertEqual(max_concurrent, 1)
                self.assertEqual(order_log, ["enter:job1", "exit:job1", "enter:job2", "exit:job2"])
            finally:
                task1_release.set()
                await queue.shutdown()

        asyncio.run(_run())

    def test_concurrent_ws_broadcast_evicts_hung_client_and_bounded_shutdown(self):
        import threading

        class _FakePhoneWs:
            def __init__(self, *, hang: bool = False) -> None:
                self.hang = hang
                self.received: List[Dict[str, Any]] = []
                self.closed = False

            async def send_json(self, payload: Dict[str, Any]) -> None:
                if self.hang:
                    await asyncio.sleep(5.0)
                self.received.append(payload)

            async def close(self, code: int = 1000, reason: str = "") -> None:
                self.closed = True

        async def _run():
            hub = rc.RemoteWsHub()
            hung_ws = _FakePhoneWs(hang=True)
            fast_ws = _FakePhoneWs(hang=False)
            hub.register_phone(hung_ws, "sess_hung")
            hub.register_phone(fast_ws, "sess_fast")

            t0 = time.monotonic()
            sent = await hub.broadcast_to_phones({"type": "desktop_status", "desktop_connected": True}, timeout_sec=0.15)
            elapsed = time.monotonic() - t0
            self.assertEqual(sent, 1)
            self.assertLess(elapsed, 1.0)
            self.assertEqual(len(fast_ws.received), 1)
            self.assertEqual(hub.phone_ws_count_for_session("sess_hung"), 0)
            self.assertEqual(hub.phone_ws_count_for_session("sess_fast"), 1)

            # Bounded shutdown does not hang even if a background worker thread is stuck
            stuck_gate = threading.Event()
            mgr = rc.RemoteControlManager(
                rc.ServerBackendBridge(server),
                interface_detector=lambda: [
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
                ],
            )
            await mgr.enable(bind_ip="192.168.10.20", port=8799, start_server=False)
            started = threading.Event()

            def _stuck_job() -> Dict[str, Any]:
                started.set()
                stuck_gate.wait(timeout=5.0)
                return {"audio_url": "/workspace_audio/takes/ok.wav", "duration": 1.0}

            mgr.tasks.enqueue(
                kind="tts",
                title="Stuck",
                prompt_preview="stuck",
                runner=lambda: mgr.tasks.run_in_thread(_stuck_job),
                owner_session_id="s1",
            )
            for _ in range(100):
                if started.is_set():
                    break
                await asyncio.sleep(0.01)

            t_shut = time.monotonic()
            await mgr.shutdown(timeout_sec=0.35)
            shut_elapsed = time.monotonic() - t_shut
            stuck_gate.set()
            self.assertLess(shut_elapsed, 1.2)
            self.assertFalse(mgr.enabled)

        asyncio.run(_run())

    def test_shutdown_forced_cleanup_with_blocked_server_hung_ws_and_inflight_thread(self):
        import threading

        real_ifaces = rc.detect_private_interfaces()
        if not real_ifaces:
            self.skipTest("No active private IPv4 interface available in this test environment.")
        real_ip = real_ifaces[0]["ip"]

        class _HungCloseWs:
            async def send_json(self, _payload: Dict[str, Any]) -> None:
                pass

            async def close(self, code: int = 1000, reason: str = "") -> None:
                await asyncio.sleep(10.0)

        async def _run():
            mgr = rc.RemoteControlManager(
                rc.ServerBackendBridge(server),
                default_port=0,
                interface_detector=lambda: [dict(real_ifaces[0])],
            )
            stuck_gate = threading.Event()
            try:
                st = await mgr.enable(bind_ip=real_ip, port=8799, start_server=True)
                bound_port = st["port"]
                real_srv = mgr._uvicorn_server
                real_srv_task = mgr._server_task
                self.assertIsNotNone(real_srv)
                self.assertIsNotNone(real_srv_task)

                # Stop the real uvicorn loop gently first, then replace `_server_task` with a task
                # that ignores `should_exit` while keeping the real `listening_socket` and `real_srv`,
                # so we deterministically exercise forced exit + socket release + port rebind.
                real_srv.should_exit = True
                real_srv.force_exit = True
                try:
                    await asyncio.wait_for(asyncio.gather(real_srv_task, return_exceptions=True), timeout=1.5)
                except Exception:
                    real_srv_task.cancel()
                real_srv.should_exit = False
                real_srv.force_exit = False

                fresh_sock, fresh_port = mgr._bind_single_interface_socket(real_ip, bound_port)
                blocked_srv_task = asyncio.create_task(asyncio.sleep(30.0))
                with mgr._lock:
                    mgr._listening_socket = fresh_sock
                    mgr._server_task = blocked_srv_task
                    mgr._uvicorn_server = real_srv
                    mgr._bind_port = fresh_port

                # Register hung mobile WS connections (whose close() hangs for 10s)
                mgr.hub.register_phone(_HungCloseWs(), "sess_hung_1")
                mgr.hub.register_phone(_HungCloseWs(), "sess_hung_2")

                # Start a blocking to_thread task
                started = threading.Event()

                def _stuck_job() -> Dict[str, Any]:
                    started.set()
                    stuck_gate.wait(timeout=5.0)
                    return {"audio_url": "/workspace_audio/takes/ok.wav", "duration": 1.0}

                mgr.tasks.enqueue(
                    kind="tts",
                    title="Blocked TTS",
                    prompt_preview="blocked",
                    runner=lambda: mgr.tasks.run_in_thread(_stuck_job),
                    owner_session_id="sess_hung_1",
                )
                for _ in range(100):
                    if started.is_set():
                        break
                    await asyncio.sleep(0.01)
                self.assertTrue(started.is_set())

                t0 = time.monotonic()
                await mgr.shutdown(timeout_sec=0.8)
                elapsed = time.monotonic() - t0

                # 1) Completed within bounded budget (far below 10s hung WS / 30s blocked server)
                self.assertLess(elapsed, 2.0)
                self.assertFalse(mgr.enabled)
                # 2) Forced uvicorn exit & cancelled server task
                self.assertTrue(real_srv.force_exit)
                self.assertTrue(blocked_srv_task.done())
                # 3) Hub sockets cleared
                self.assertEqual(mgr.hub.phone_ws_count_for_session("sess_hung_1"), 0)
                self.assertEqual(mgr.hub.phone_ws_count_for_session("sess_hung_2"), 0)
                # 4) Listening socket closed -> port can be rebound immediately
                probe_sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                try:
                    probe_sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                    probe_sock.bind((real_ip, fresh_port))
                finally:
                    probe_sock.close()
                # 5) Task queue cleared and worker/active cleared
                self.assertEqual(mgr.tasks.list_records(), [])
                self.assertIsNone(mgr.tasks.get_active_record())

                # 6) Same manager irreversibly refuses enable() after shutdown()
                self.assertTrue(mgr.shutting_down)
                with self.assertRaises(server.HTTPException) as re_enable_ctx:
                    await mgr.enable(bind_ip=real_ip, port=fresh_port, start_server=True)
                self.assertEqual(re_enable_ctx.exception.status_code, 503)
                self.assertFalse(mgr.enabled)
                self.assertIsNone(mgr._listening_socket)
                self.assertIsNone(mgr._server_task)

                # 7) Release stuck thread -> a NEW manager instance immediately rebinds same port & runs tasks cleanly
                stuck_gate.set()
                await asyncio.sleep(0.05)
                mgr2 = rc.RemoteControlManager(
                    rc.ServerBackendBridge(server),
                    default_port=fresh_port,
                    interface_detector=lambda: [dict(real_ifaces[0])],
                )
                try:
                    st2 = await mgr2.enable(bind_ip=real_ip, port=fresh_port, start_server=True)
                    self.assertTrue(st2["enabled"])
                    self.assertEqual(st2["port"], fresh_port)
                    fresh_ran = threading.Event()

                    def _fresh_job() -> Dict[str, Any]:
                        fresh_ran.set()
                        return {"audio_url": "/workspace_audio/takes/ok.wav", "duration": 1.0}

                    t_fresh = mgr2.tasks.enqueue(
                        kind="tts",
                        title="Fresh After Shutdown",
                        prompt_preview="fresh",
                        runner=lambda: mgr2.tasks.run_in_thread(_fresh_job),
                        owner_session_id="sess_new",
                    )
                    for _ in range(100):
                        rec = mgr2.tasks.get(t_fresh.task_id)
                        if rec is not None and rec.status == "completed":
                            break
                        await asyncio.sleep(0.01)
                    self.assertTrue(fresh_ran.is_set())
                    self.assertEqual(mgr2.tasks.get(t_fresh.task_id).status, "completed")
                finally:
                    await mgr2.shutdown()
            finally:
                stuck_gate.set()
                await mgr.shutdown()

        asyncio.run(_run())

    def test_concurrent_shutdown_blocks_late_enable_during_slow_interface_detection(self):
        import threading

        real_ifaces = rc.detect_private_interfaces()
        if not real_ifaces:
            self.skipTest("No active private IPv4 interface available in this test environment.")
        real_ip = real_ifaces[0]["ip"]

        # Pick an ephemeral free port on real_ip to verify zero lingering bind
        probe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        probe.bind((real_ip, 0))
        target_port = probe.getsockname()[1]
        probe.close()

        detector_entered = threading.Event()

        def _slow_detector() -> List[Dict[str, Any]]:
            detector_entered.set()
            time.sleep(0.6)
            return [dict(real_ifaces[0])]

        async def _run():
            mgr = rc.RemoteControlManager(
                rc.ServerBackendBridge(server),
                default_port=target_port,
                interface_detector=_slow_detector,
            )
            try:
                enable_task = asyncio.create_task(
                    mgr.enable(bind_ip=real_ip, port=target_port, start_server=True)
                )
                # Wait until enable() is holding _lifecycle_lock inside detect_interfaces_async()
                for _ in range(100):
                    if detector_entered.is_set():
                        break
                    await asyncio.sleep(0.01)
                self.assertTrue(detector_entered.is_set())

                # Concurrently invoke shutdown() while enable() is still blocked in 0.6s NIC discovery
                t0 = time.monotonic()
                await mgr.shutdown(timeout_sec=0.8)
                shut_elapsed = time.monotonic() - t0
                self.assertLess(shut_elapsed, 1.2)
                self.assertTrue(mgr.shutting_down)

                # Late enable() MUST fail cleanly (503) and leave ZERO lingering listener/socket/task
                with self.assertRaises(server.HTTPException) as enable_exc:
                    await asyncio.wait_for(enable_task, timeout=2.0)
                self.assertEqual(enable_exc.exception.status_code, 503)
                self.assertFalse(mgr.enabled)
                self.assertIsNone(mgr._listening_socket)
                self.assertIsNone(mgr._server_task)
                self.assertIsNone(mgr._uvicorn_server)

                # Port must be completely free (never left bound by late enable)
                verify_sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                try:
                    verify_sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                    verify_sock.bind((real_ip, target_port))
                finally:
                    verify_sock.close()
            finally:
                await mgr.shutdown()

        asyncio.run(_run())

    def test_wait_inflight_threads_timeout_never_dequeues_next_task_early(self):
        import threading

        async def _run():
            active_in_thread = 0
            max_concurrent = 0
            job1_entered = threading.Event()
            job1_release = threading.Event()
            job2_entered = threading.Event()

            # Very short drain slice (0.05s) while job1 stays blocked for 0.22s
            queue = rc.RemoteTaskQueue(thread_drain_timeout_sec=0.05, shutdown_drain_timeout_sec=0.5)

            def _job(entered_ev: threading.Event, release_ev: Optional[threading.Event]) -> Dict[str, Any]:
                nonlocal active_in_thread, max_concurrent
                active_in_thread += 1
                max_concurrent = max(max_concurrent, active_in_thread)
                entered_ev.set()
                try:
                    if release_ev is not None:
                        release_ev.wait(timeout=3.0)
                    return {"audio_url": "/workspace_audio/takes/ok.wav", "duration": 1.0}
                finally:
                    active_in_thread -= 1

            try:
                t1 = queue.enqueue(
                    kind="tts",
                    title="Long Cancelled Job",
                    prompt_preview="1",
                    runner=lambda: queue.run_in_thread(_job, job1_entered, job1_release),
                    owner_session_id="s1",
                )
                for _ in range(100):
                    if job1_entered.is_set():
                        break
                    await asyncio.sleep(0.01)
                self.assertTrue(job1_entered.is_set())

                await queue.cancel(t1.task_id, owner_session_id="s1")
                t2 = queue.enqueue(
                    kind="sfx",
                    title="Queued Job 2",
                    prompt_preview="2",
                    runner=lambda: queue.run_in_thread(_job, job2_entered, None),
                    owner_session_id="s1",
                )

                # Wait well past the 0.05s drain timeout slice (0.18s) -> job2 MUST STILL be waiting
                await asyncio.sleep(0.18)
                self.assertFalse(
                    job2_entered.is_set(),
                    "Worker must NOT dequeue job2 after drain timeout while job1 thread is still alive",
                )

                # Release job1 -> now job2 runs and completes with strict concurrency == 1
                job1_release.set()
                for _ in range(150):
                    rec2 = queue.get(t2.task_id)
                    if rec2 is not None and rec2.status == "completed":
                        break
                    await asyncio.sleep(0.01)

                self.assertTrue(job2_entered.is_set())
                self.assertEqual(queue.get(t2.task_id).status, "completed")
                self.assertEqual(max_concurrent, 1)
            finally:
                job1_release.set()
                await queue.shutdown()

        asyncio.run(_run())


if __name__ == "__main__":
    unittest.main()
