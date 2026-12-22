"""Persistence / auto-restore tests for LAN remote control (phone stays paired across desktop restarts)."""

from __future__ import annotations

import asyncio
import json
import os
import stat
import tempfile
import time
import unittest
from pathlib import Path
from typing import Any, Dict, List
from unittest.mock import patch

from fastapi.testclient import TestClient

os.environ.setdefault("SONORA_DISABLE_ENGINE_ATEXIT", "1")
os.environ.setdefault("SONORA_REMOTE_AUTORESTORE", "0")
os.environ.setdefault("SONORA_REMOTE_STATE_FILE", os.path.join(__import__("tempfile").mkdtemp(prefix="sonora-test-remote-"), "remote_state.json"))
os.environ.setdefault("BREEZE_PORT", "27868")
os.environ.setdefault("SFX_PORT", "27869")
os.environ.setdefault("AUDIOCPP_ADDON_PORT", "27871")
import remote_control as rc
import server

IP = "192.168.10.20"
PORT = 8799


def _iface(ip: str = IP) -> Dict[str, Any]:
    return {
        "ip": ip,
        "interface": "en0",
        "label": f"en0 ({ip})",
        "is_virtual": False,
        "is_vpn": False,
        "is_cgnat": False,
        "is_default_route": True,
        "recommended": True,
        "priority": 140,
    }


class RemotePersistenceTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.state_path = Path(self._tmp.name) / "remote_state.json"
        self.ifaces: List[Dict[str, Any]] = [_iface()]
        self._managers: List[rc.RemoteControlManager] = []

    def tearDown(self) -> None:
        for m in self._managers:
            asyncio.run(m.shutdown())
        self._tmp.cleanup()

    def _mgr(self, *, with_state: bool = True) -> rc.RemoteControlManager:
        m = rc.RemoteControlManager(
            rc.ServerBackendBridge(server),
            interface_detector=lambda: [dict(x) for x in self.ifaces],
            state_path=self.state_path if with_state else None,
        )
        self._managers.append(m)
        return m

    @staticmethod
    def _headers() -> Dict[str, str]:
        return {"Origin": f"http://{IP}:{PORT}", "Sec-Fetch-Site": "same-origin"}

    def _pair(self, mgr: rc.RemoteControlManager):
        client = TestClient(mgr.remote_app, base_url=f"http://{IP}:{PORT}")
        code = mgr.get_status()["pairing_code"]
        res = client.post("/api/remote/pair", json={"code": code, "device_name": "iPhone"}, headers=self._headers())
        self.assertEqual(res.status_code, 200, res.text)
        cookie = client.cookies.get(rc.SESSION_COOKIE_NAME) or ""
        self.assertTrue(cookie)
        return res.json(), cookie

    def _read_state(self) -> Dict[str, Any]:
        return json.loads(self.state_path.read_text(encoding="utf-8"))

    # -- A: enabled flag persists ------------------------------------------------

    def test_enable_persists_enabled_flag_and_bind_address(self):
        mgr = self._mgr()
        asyncio.run(mgr.enable(bind_ip=IP, port=PORT, start_server=False))
        state = self._read_state()
        self.assertTrue(state["enabled"])
        self.assertEqual(state["bind_ip"], IP)
        self.assertEqual(state["port"], PORT)
        if os.name == "posix":
            self.assertEqual(stat.S_IMODE(self.state_path.stat().st_mode), 0o600)

    def test_explicit_disable_wipes_persisted_state(self):
        mgr = self._mgr()
        asyncio.run(mgr.enable(bind_ip=IP, port=PORT, start_server=False))
        self._pair(mgr)
        asyncio.run(mgr.disable())
        state = self._read_state()
        self.assertFalse(state["enabled"])
        self.assertEqual(state["sessions"], [])
        fresh = self._mgr()
        self.assertTrue(asyncio.run(fresh.restore_from_disk()))
        self.assertFalse(fresh.enabled)

    def test_app_shutdown_keeps_enabled_state_for_next_launch(self):
        mgr = self._mgr()
        asyncio.run(mgr.enable(bind_ip=IP, port=PORT, start_server=False))
        self._pair(mgr)
        asyncio.run(mgr.shutdown())
        self.assertFalse(mgr.enabled)
        state = self._read_state()
        self.assertTrue(state["enabled"])
        self.assertEqual(len(state["sessions"]), 1)

    def test_no_state_path_writes_nothing(self):
        mgr = self._mgr(with_state=False)
        asyncio.run(mgr.enable(bind_ip=IP, port=PORT, start_server=False))
        self.assertFalse(self.state_path.exists())

    # -- B: sessions survive restart ---------------------------------------------

    def test_state_file_stores_only_token_hash_never_raw_token(self):
        mgr = self._mgr()
        asyncio.run(mgr.enable(bind_ip=IP, port=PORT, start_server=False))
        _, cookie = self._pair(mgr)
        text = self.state_path.read_text(encoding="utf-8")
        self.assertNotIn(cookie, text)
        self.assertNotIn(mgr.get_status().get("pairing_code") or "no-code", text)
        self.assertEqual(self._read_state()["sessions"][0]["token_hash"], rc.hashlib.sha256(cookie.encode()).hexdigest())

    def test_paired_phone_keeps_working_after_desktop_restart_over_http(self):
        mgr1 = self._mgr()
        asyncio.run(mgr1.enable(bind_ip=IP, port=PORT, start_server=False))
        body, cookie = self._pair(mgr1)
        session_id = body["session"]["session_id"]
        csrf = body["csrf_token"]
        asyncio.run(mgr1.shutdown())

        mgr2 = self._mgr()
        self.assertFalse(mgr2.enabled)
        self.assertTrue(asyncio.run(mgr2.restore_from_disk(start_server=False)))
        self.assertTrue(mgr2.enabled)
        self.assertEqual((mgr2.bind_ip, mgr2.bind_port), (IP, PORT))

        phone = TestClient(mgr2.remote_app, base_url=f"http://{IP}:{PORT}")
        res = phone.get(
            "/api/remote/session",
            headers={**self._headers(), "Cookie": f"{rc.SESSION_COOKIE_NAME}={cookie}", "X-Sonora-Session-Id": session_id},
        )
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(res.json()["session"]["session_id"], session_id)
        # CSRF survives so an already-open phone page can keep issuing writes without re-pairing.
        self.assertEqual(res.json()["csrf_token"], csrf)
        self.assertEqual(mgr2.active_session_count(), 1)

    def test_unknown_cookie_still_rejected_after_restore(self):
        mgr1 = self._mgr()
        asyncio.run(mgr1.enable(bind_ip=IP, port=PORT, start_server=False))
        self._pair(mgr1)
        asyncio.run(mgr1.shutdown())
        mgr2 = self._mgr()
        asyncio.run(mgr2.restore_from_disk(start_server=False))
        with self.assertRaises(rc.HTTPException) as ctx:
            mgr2.authenticate_cookie("not-a-real-token")
        self.assertEqual(ctx.exception.status_code, 401)

    def test_revoked_session_is_not_restored(self):
        mgr1 = self._mgr()
        asyncio.run(mgr1.enable(bind_ip=IP, port=PORT, start_server=False))
        body, cookie = self._pair(mgr1)
        asyncio.run(mgr1.revoke_session(body["session"]["session_id"]))
        asyncio.run(mgr1.shutdown())
        mgr2 = self._mgr()
        asyncio.run(mgr2.restore_from_disk(start_server=False))
        self.assertEqual(mgr2.active_session_count(), 0)
        with self.assertRaises(rc.HTTPException):
            mgr2.authenticate_cookie(cookie)

    def test_expired_sessions_are_dropped_on_restore(self):
        mgr1 = self._mgr()
        asyncio.run(mgr1.enable(bind_ip=IP, port=PORT, start_server=False))
        _, cookie = self._pair(mgr1)
        asyncio.run(mgr1.shutdown())
        real_time = time.time
        with patch.object(rc.time, "time", lambda: real_time() + rc.SESSION_IDLE_TTL_SEC + 60):
            mgr2 = self._mgr()
            asyncio.run(mgr2.restore_from_disk(start_server=False))
            self.assertTrue(mgr2.enabled)
            self.assertEqual(mgr2.active_session_count(), 0)
            with self.assertRaises(rc.HTTPException):
                mgr2.authenticate_cookie(cookie)

    def test_tampered_state_entries_are_ignored(self):
        mgr1 = self._mgr()
        asyncio.run(mgr1.enable(bind_ip=IP, port=PORT, start_server=False))
        self._pair(mgr1)
        asyncio.run(mgr1.shutdown())
        state = self._read_state()
        state["sessions"].append({"session_id": "evil", "token_hash": "zz", "csrf_token": "x", "expires_at_wall": time.time() + 999})
        state["sessions"].append("garbage")
        self.state_path.write_text(json.dumps(state), encoding="utf-8")
        mgr2 = self._mgr()
        asyncio.run(mgr2.restore_from_disk(start_server=False))
        self.assertEqual(mgr2.active_session_count(), 1)

    def test_corrupt_state_file_is_ignored_safely(self):
        self.state_path.write_text("{not json", encoding="utf-8")
        mgr = self._mgr()
        self.assertTrue(asyncio.run(mgr.restore_from_disk(start_server=False)))
        self.assertFalse(mgr.enabled)

    # -- Restore retry: network not ready / address changed -----------------------

    def test_restore_deferred_when_lan_address_missing_then_succeeds(self):
        mgr1 = self._mgr()
        asyncio.run(mgr1.enable(bind_ip=IP, port=PORT, start_server=False))
        _, cookie = self._pair(mgr1)
        asyncio.run(mgr1.shutdown())

        self.ifaces = []  # Wi-Fi not connected yet
        mgr2 = self._mgr()
        self.assertFalse(asyncio.run(mgr2.restore_from_disk(start_server=False)))
        self.assertFalse(mgr2.enabled)
        self.assertTrue(self._read_state()["enabled"], "failed restore must not erase persisted state")

        self.ifaces = [_iface()]
        self.assertTrue(asyncio.run(mgr2.restore_from_disk(start_server=False)))
        self.assertTrue(mgr2.enabled)
        mgr2.authenticate_cookie(cookie)

    def test_schedule_restore_enables_in_background_and_retries(self):
        mgr1 = self._mgr()
        asyncio.run(mgr1.enable(bind_ip=IP, port=PORT, start_server=False))
        asyncio.run(mgr1.shutdown())
        self.ifaces = []
        mgr2 = self._mgr()

        async def _run() -> bool:
            orig = mgr2.restore_from_disk
            calls = {"n": 0}

            async def _no_server(**kw):
                calls["n"] += 1
                if calls["n"] == 2:
                    self.ifaces = [_iface()]
                return await orig(start_server=False)

            mgr2.restore_from_disk = _no_server  # type: ignore[method-assign]
            self.assertTrue(mgr2.schedule_restore(attempts=5, interval=0.01))
            self.assertIsNotNone(mgr2._restore_task)
            await mgr2._restore_task
            return calls["n"] >= 2 and mgr2.enabled

        self.assertTrue(asyncio.run(_run()))

    def test_schedule_restore_noop_when_nothing_persisted(self):
        mgr = self._mgr()

        async def _run() -> bool:
            return mgr.schedule_restore()

        self.assertFalse(asyncio.run(_run()))

    def test_explicit_disable_cancels_pending_restore(self):
        mgr1 = self._mgr()
        asyncio.run(mgr1.enable(bind_ip=IP, port=PORT, start_server=False))
        asyncio.run(mgr1.shutdown())
        self.ifaces = []
        mgr2 = self._mgr()

        async def _run() -> None:
            self.assertTrue(mgr2.schedule_restore(attempts=50, interval=0.05))
            await asyncio.sleep(0.02)
            await mgr2.disable()
            await asyncio.sleep(0.1)
            self.assertFalse(mgr2.enabled)

        asyncio.run(_run())
        self.assertFalse(self._read_state()["enabled"])


if __name__ == "__main__":
    unittest.main()
