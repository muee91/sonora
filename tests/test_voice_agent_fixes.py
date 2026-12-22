"""Regression tests for the voice pipeline / agent audit fixes."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

import server
from remote_control import RemoteGenerateTtsReq


class SpeechModelBoundaryTests(unittest.TestCase):
    def test_unknown_speech_model_rejected_with_localized_message(self):
        with self.assertRaises(Exception) as err:
            server.validate_speech_model("gemini-foo")
        self.assertEqual(getattr(err.exception, "status_code", None), 400)
        self.assertIn("不支持的语音模型", str(getattr(err.exception, "detail", "")))
        self.assertIn("gemini-3.8-flash-tts", str(getattr(err.exception, "detail", "")))

    def test_cosyvoice3_requires_reference_audio(self):
        with self.assertRaises(Exception) as err:
            server.validate_engine_voice("cosyvoice3-tts", "breeze_preset_06", None, "温柔女声")
        self.assertEqual(getattr(err.exception, "status_code", None), 400)
        self.assertIn("CosyVoice3", str(getattr(err.exception, "detail", "")))
        # Breeze still allows persona-only voices.
        server.validate_engine_voice("breeze-tts-2", "breeze_preset_06", None, "温柔女声")

    def test_voice_design_rejects_cosyvoice3(self):
        res = TestClient(server.app).post(
            "/api/voices/design",
            json={"display_name": "测试", "language_code": "zh-CN", "persona": "温柔旁白", "model": "cosyvoice3-tts"},
        )
        self.assertEqual(res.status_code, 400, res.text)
        self.assertIn("不支持", res.json().get("detail", ""))

    def test_voice_remix_rejects_local_base_voice_on_gemini(self):
        res = TestClient(server.app).post(
            "/api/voices/remix",
            json={
                "base_voice": "breeze_preset_06",
                "display_name": "不应成功",
                "model": "gemini-3.8-flash-tts",
                "preview_only": True,
            },
        )
        self.assertEqual(res.status_code, 400, res.text)
        self.assertIn("本地音色", res.json().get("detail", ""))

    def test_voice_library_endpoints_persist_upsert_and_delete(self):
        old_path = server.VOICE_LIBRARY_FILE
        with tempfile.TemporaryDirectory() as tmp:
            server.VOICE_LIBRARY_FILE = Path(tmp) / "voice_library.json"
            try:
                client = TestClient(server.app)
                payload = {
                    "voice": {
                        "id": "voice_saved_1",
                        "name": "我的声优",
                        "lang": "zh-CN",
                        "gender": "female",
                        "refAudio": "/workspace_audio/voices/a.wav",
                        "refText": "参考台词",
                        "source": "saved_take",
                        "dur": 4.2,
                    }
                }
                saved = client.post("/api/voices/library", json=payload)
                self.assertEqual(saved.status_code, 200, saved.text)
                self.assertEqual(saved.json()["voice"]["id"], "voice_saved_1")
                # Upsert same id should not duplicate.
                payload["voice"]["name"] = "改名后"
                client.post("/api/voices/library", json=payload)
                listed = client.get("/api/voices/library")
                self.assertEqual(listed.status_code, 200, listed.text)
                voices = listed.json()["voices"]
                self.assertEqual(len(voices), 1)
                self.assertEqual(voices[0]["name"], "改名后")
                # Invalid entry is rejected.
                bad = client.post("/api/voices/library", json={"voice": {"id": "x"}})
                self.assertEqual(bad.status_code, 400)
                deleted = client.delete("/api/voices/library/voice_saved_1")
                self.assertEqual(deleted.status_code, 200, deleted.text)
                self.assertTrue(deleted.json()["removed"])
                self.assertEqual(client.get("/api/voices/library").json()["voices"], [])
            finally:
                server.VOICE_LIBRARY_FILE = old_path

    def test_remote_tts_request_model_not_hardcoded_literal(self):
        req = RemoteGenerateTtsReq(text="你好", model="gemini-custom-default")
        self.assertEqual(req.model, "gemini-custom-default")


if __name__ == "__main__":
    unittest.main()
