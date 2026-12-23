"""End-to-end integration tests for Sonora API, Tauri probes, security guards, Producer Diff, .env keys, and contract drift."""

from __future__ import annotations

import os
import subprocess
import sys
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

import server

REPO_ROOT = Path(__file__).resolve().parents[1]


class TestStudioApi(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(server.app)

    def test_static_serving_csp_and_security_guards(self) -> None:
        for blocked in ("/.env", "/server.py", "/requirements.txt", "/assets/../../.env", "/assets/missing.js"):
            self.assertEqual(self.client.get(blocked).status_code, 404, f"Expected 404 for {blocked}")

        root = self.client.get("/")
        self.assertEqual(root.status_code, 200)
        self.assertIn('id="root"', root.text)
        self.assertIn("Content-Security-Policy", root.headers)
        self.assertIn("no-store", root.headers.get("cache-control", ""))

        # Cross-origin writes must be rejected with 403
        csrf = self.client.post("/api/storage/gc", json={"dry_run": True}, headers={"Origin": "https://evil.example"})
        self.assertEqual(csrf.status_code, 403)

        # Favicon & built assets
        fav = self.client.get("/favicon.ico")
        self.assertEqual(fav.status_code, 200)
        self.assertIn("<svg", fav.text)

        assets = sorted((server.runtime.paths.web_dist_dir / "assets").glob("*.js"))
        self.assertTrue(assets, "Expected built frontend JS bundle in frontend/dist/assets")
        self.assertEqual(self.client.get(f"/assets/{assets[0].name}").status_code, 200)

    def test_tauri_health_and_inference_probes(self) -> None:
        h = self.client.get("/api/health")
        self.assertEqual(h.status_code, 200)
        body = h.json()
        self.assertTrue(body["ok"])
        self.assertIn("breeze_ready", body)
        self.assertIn("sfx_ready", body)
        self.assertIn("github_repo", body)

        inf = self.client.get("/api/local/inference/status")
        self.assertEqual(inf.status_code, 200)
        self.assertIn("addons", inf.json())

        task = self.client.get("/api/local/addons/task-status")
        self.assertEqual(task.status_code, 200)
        self.assertIn("active", task.json())

    def test_producer_diff_stem_split_sse_and_contract_check(self) -> None:
        demo = self.client.post("/api/projects/demo")
        self.assertEqual(demo.status_code, 200)
        pid = demo.json()["id"]

        prop_res = self.client.post(f"/api/projects/{pid}/agent/propose", json={"prompt": "把人声提亮并加一段雨声铺底"})
        self.assertEqual(prop_res.status_code, 200)
        prop = prop_res.json()
        self.assertGreaterEqual(len(prop["ops"]), 2)
        self.assertLessEqual(len(prop["ops"]), 5)
        self.assertIn(f"生成 {len(prop['ops'])} 项", prop["summary"])
        self.assertTrue(any(o.get("payload", {}).get("role") == "sfx" for o in prop["ops"]))

        before_undo = self.client.get(f"/api/projects/{pid}").json()["undo_redo"]["undo_count"]
        apply_res = self.client.post(
            f"/api/projects/{pid}/agent/proposals/{prop['id']}/apply",
            json={"selected_op_ids": [o["id"] for o in prop["ops"][:2]]},
        )
        self.assertEqual(apply_res.status_code, 200)
        self.assertEqual(apply_res.json()["undo_redo"]["undo_count"], before_undo + 1)

        undo_res = self.client.post(f"/api/projects/{pid}/undo")
        self.assertEqual(undo_res.status_code, 200)
        self.assertEqual(undo_res.json()["undo_redo"]["undo_count"], before_undo)

        # SSE replay with once=1 never hangs
        sse = self.client.get(f"/api/projects/{pid}/events?last_seq=0&once=1&max_events=3")
        self.assertEqual(sse.status_code, 200)
        self.assertIn("text/event-stream", sse.headers.get("content-type", ""))
        self.assertIn("event:", sse.text)

        # Cloud settings SSRF protection rejects private IP
        bad_ssrf = self.client.post("/api/settings/cloud", json={"openai_compat_base_url": "https://169.254.169.254"})
        self.assertEqual(bad_ssrf.status_code, 400)
        bad_shell = self.client.post("/api/settings/cloud", json={"openai_compat_api_key": "$(whoami)"})
        self.assertEqual(bad_shell.status_code, 400)

        # Clean up test project
        self.assertEqual(self.client.delete(f"/api/projects/{pid}").status_code, 200)

        # Contract codegen freshness check
        proc = subprocess.run([sys.executable, str(REPO_ROOT / "scripts" / "gen_contract.py"), "--check"], capture_output=True, text=True, timeout=30)
        self.assertEqual(proc.returncode, 0, f"Contract drift: {proc.stderr or proc.stdout}")
        self.assertTrue(os.path.exists(REPO_ROOT / "frontend" / "src" / "api" / "schema.generated.ts"))

    def test_download_workspace_params_and_stems(self) -> None:
        demo = self.client.post("/api/projects/demo")
        self.assertEqual(demo.status_code, 200)
        pid = demo.json()["id"]
        try:
            gen = self.client.post(
                f"/api/projects/{pid}/scratchpad/generate",
                json={
                    "prompt": "温暖木吉他旋律",
                    "lyrics": "[主歌] 晚风吹过",
                    "role": "music",
                    "duration_s": 2.5,
                    "instrumental": False,
                    "bpm": 96,
                    "instructions": "轻柔舒缓",
                    "track_type": "bgm",
                },
            )
            self.assertEqual(gen.status_code, 200)
            body = gen.json()
            clip_id = body["clip_id"]
            asset_id = body["asset_id"]
            self.assertTrue(clip_id and asset_id)

            # Safe WAV download
            dl = self.client.get(f"/api/media/{asset_id}/download?filename=my_song")
            self.assertEqual(dl.status_code, 200)
            self.assertIn("audio/wav", dl.headers.get("content-type", ""))
            self.assertIn("my_song.wav", dl.headers.get("content-disposition", ""))

            # Path traversal filename must be sanitized
            dl_unsafe = self.client.get(f"/api/media/{asset_id}/download?filename=../../evil.wav")
            self.assertEqual(dl_unsafe.status_code, 200)
            cd = dl_unsafe.headers.get("content-disposition", "")
            self.assertNotIn("..", cd)
            self.assertNotIn("/", cd)

            # Region action with explicit prompt text
            reg = self.client.post(
                f"/api/projects/{pid}/clips/{clip_id}/region-action",
                json={"action": "lyric_fix", "start_s": 0.2, "end_s": 1.2, "prompt": "改为：月光落在窗台"},
            )
            self.assertEqual(reg.status_code, 200)
            updated_clip = next(
                cl for tr in reg.json()["project"]["tracks"] for cl in tr["clips"] if cl["id"] == clip_id
            )
            self.assertEqual(updated_clip["takes"][-1]["prompt"], "改为：月光落在窗台")

            # Separate stems returns both stem_clip_ids and stem_asset_ids
            split = self.client.post(f"/api/projects/{pid}/clips/{clip_id}/separate-stems")
            self.assertEqual(split.status_code, 200)
            sb = split.json()
            self.assertEqual(len(sb["stem_clip_ids"]), 2)
            self.assertIn("vocal", sb["stem_asset_ids"])
            self.assertIn("backing", sb["stem_asset_ids"])
        finally:
            self.client.delete(f"/api/projects/{pid}")

