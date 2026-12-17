import base64
import io
import os
import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException
from fastapi.testclient import TestClient

os.environ.setdefault("SONORA_DISABLE_ENGINE_ATEXIT", "1")
os.environ.setdefault("BREEZE_PORT", "27868")
os.environ.setdefault("SFX_PORT", "27869")
os.environ.setdefault("AUDIOCPP_ADDON_PORT", "27871")

import cloud_media
import server


_MIN_PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x06\x00\x00\x00\x1f\x15c4\x00\x00\x00\nIDATx\x9cc\x00\x01\x00\x00"
    b"\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
)


def _make_wav_bytes() -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(16000)
        wf.writeframes(b"\x00\x00" * 1600)
    return buf.getvalue()


class CloudMediaTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        root = Path(self._tmp.name)
        self._orig_artwork = server.ARTWORK_DIR
        self._orig_takes = server.TAKES_DIR
        server.ARTWORK_DIR = root / "artwork"
        server.TAKES_DIR = root / "takes"
        server.ARTWORK_DIR.mkdir(parents=True, exist_ok=True)
        server.TAKES_DIR.mkdir(parents=True, exist_ok=True)
        self.client = TestClient(server.app)

    def tearDown(self):
        server.ARTWORK_DIR = self._orig_artwork
        server.TAKES_DIR = self._orig_takes
        self._tmp.cleanup()

    def test_validate_image_magic(self):
        self.assertEqual(cloud_media.validate_image_magic(_MIN_PNG), ".png")
        self.assertEqual(cloud_media.validate_image_magic(b"\xff\xd8\xff\xe0abc"), ".jpg")
        self.assertEqual(cloud_media.validate_image_magic(b"RIFF\x10\x00\x00\x00WEBPvp8 "), ".webp")
        self.assertIsNone(cloud_media.validate_image_magic(b"not an image"))
        self.assertIsNone(cloud_media.validate_image_magic(b""))

    def test_build_album_cover_prompt(self):
        self.assertEqual(
            cloud_media.build_album_cover_prompt(title="T", custom_prompt="minimal vinyl glow"),
            "minimal vinyl glow",
        )
        built = cloud_media.build_album_cover_prompt(
            title="霓虹未冷",
            style_prompt="Cantopop 90s ballad",
            lyrics="[verse]\n街灯照过旧日的梦\n[chorus]\n霓虹未冷",
        )
        self.assertIn("霓虹未冷", built)
        self.assertIn("Cantopop 90s ballad", built)
        self.assertNotIn("[verse]", built)
        self.assertNotIn("[chorus]", built)
        self.assertIn("No text", built)

    def test_generate_cover_gemini_payload(self):
        captured = {}

        def fake_http(url, payload=None, headers=None, timeout=90):
            captured["url"] = url
            captured["payload"] = payload
            captured["headers"] = headers
            return {
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {
                                    "inlineData": {
                                        "mimeType": "image/png",
                                        "data": base64.b64encode(_MIN_PNG).decode("ascii"),
                                    }
                                }
                            ]
                        }
                    }
                ]
            }

        raw, used = cloud_media.generate_cover_gemini(
            "AIzaTEST",
            "neon street rain",
            model="gemini-3.1-flash-image-preview",
            http_json_fn=fake_http,
        )
        self.assertEqual(raw, _MIN_PNG)
        self.assertEqual(used, "gemini-3.1-flash-image-preview")
        self.assertIn("models/gemini-3.1-flash-image-preview:generateContent", captured["url"])
        self.assertEqual(captured["headers"]["x-goog-api-key"], "AIzaTEST")
        self.assertEqual(
            captured["payload"]["generationConfig"]["imageConfig"],
            {"aspectRatio": "1:1", "imageSize": "1K"},
        )

    def test_generate_cover_openai_payload(self):
        captured = {}

        def fake_http(url, payload=None, headers=None, timeout=120):
            captured["url"] = url
            captured["payload"] = payload
            captured["headers"] = headers
            return {"data": [{"b64_json": base64.b64encode(_MIN_PNG).decode("ascii")}]}

        raw, used = cloud_media.generate_cover_openai(
            "sk-proj-TEST",
            "midnight piano cover",
            model="gpt-image-2.6-flare",
            http_json_fn=fake_http,
        )
        self.assertEqual(raw, _MIN_PNG)
        self.assertEqual(used, "gpt-image-2.6-flare")
        self.assertEqual(captured["url"], "https://api.openai.com/v1/images/generations")
        self.assertEqual(captured["headers"]["Authorization"], "Bearer sk-proj-TEST")
        self.assertNotIn("response_format", captured["payload"])
        self.assertEqual(captured["payload"]["size"], "1024x1024")

    def test_openai_key_endpoint_isolated_from_compat_key(self):
        written = {}

        def fake_write(k, v):
            written[k] = v

        with patch.object(server, "_write_dotenv_key", side_effect=fake_write), patch.dict(
            os.environ,
            {
                "OPENAI_COMPAT_API_KEY": "sk-compat-9999",
                "OPENAI_COMPAT_API_HOSTS": "example.invalid",
            },
            clear=False,
        ):
            os.environ.pop("OPENAI_API_KEY", None)
            r = self.client.post("/api/settings/openai-key", json={"api_key": "sk-proj-123456"})
            self.assertEqual(r.status_code, 200)
            body = r.json()
            self.assertTrue(body["has_openai_key"])
            self.assertEqual(written, {"OPENAI_API_KEY": "sk-proj-123456"})
            self.assertEqual(os.environ.get("OPENAI_COMPAT_API_KEY"), "sk-compat-9999")
            self.assertEqual(os.environ.get("OPENAI_COMPAT_API_HOSTS"), "example.invalid")

            hr = self.client.get("/api/health")
            self.assertEqual(hr.status_code, 200)
            h = hr.json()
            self.assertTrue(h["has_openai_key"])
            self.assertTrue(h["openai_transcribe_ready"])
            self.assertIn("openai", h["cover_gen_providers"])
            self.assertEqual(h["openai_llm_models"][0], "gpt-6.2-sol")

            cr = self.client.post("/api/settings/openai-key", json={"api_key": ""})
            self.assertEqual(cr.status_code, 200)
            self.assertFalse(cr.json()["has_openai_key"])
            self.assertEqual(os.environ.get("OPENAI_COMPAT_API_KEY"), "sk-compat-9999")

    def test_generate_cover_endpoint_dedupes_sha256(self):
        with patch.dict(os.environ, {"OPENAI_API_KEY": "sk-proj-abc"}, clear=False):
            os.environ.pop("GEMINI_API_KEY", None)
            with patch.object(
                server,
                "http_json",
                return_value={"data": [{"b64_json": base64.b64encode(_MIN_PNG).decode("ascii")}]},
            ):
                r1 = self.client.post(
                    "/api/music/song/generate-cover",
                    json={"provider": "openai", "title": "Night Drive", "style_prompt": "City Pop"},
                )
                self.assertEqual(r1.status_code, 200)
                d1 = r1.json()
                self.assertFalse(d1["deduplicated"])
                self.assertEqual(d1["provider"], "openai")
                self.assertEqual(d1["model"], "gpt-image-2.6-flare")

                r2 = self.client.post(
                    "/api/music/song/generate-cover",
                    json={"provider": "openai", "title": "Night Drive", "style_prompt": "City Pop"},
                )
                self.assertEqual(r2.status_code, 200)
                d2 = r2.json()
                self.assertTrue(d2["deduplicated"])
                self.assertEqual(d2["cover_url"], d1["cover_url"])

    def test_generate_cover_endpoint_missing_keys_400(self):
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("GEMINI_API_KEY", None)
            os.environ.pop("OPENAI_API_KEY", None)
            r = self.client.post("/api/music/song/generate-cover", json={"title": "Test"})
            self.assertEqual(r.status_code, 400)

    def test_call_llm_openai_official_never_uses_compat_key(self):
        with patch.dict(os.environ, {"OPENAI_COMPAT_API_KEY": "sk-compat-only"}, clear=False):
            os.environ.pop("OPENAI_API_KEY", None)
            with self.assertRaises(HTTPException) as ctx:
                server.call_llm_json("hi", "sys", llm_config={"provider": "openai"})
            self.assertEqual(ctx.exception.status_code, 400)

        captured = {}

        def fake_http(url, payload=None, headers=None, timeout=90):
            captured["url"] = url
            captured["headers"] = headers
            captured["payload"] = payload
            return {"choices": [{"message": {"content": '{"ok": true}'}}]}

        with patch.dict(os.environ, {"OPENAI_API_KEY": "sk-official-key"}, clear=False), patch.object(
            server, "http_json", side_effect=fake_http
        ):
            out = server.call_llm_json(
                "hi",
                "sys",
                llm_config={"provider": "openai", "model": "gemini-4-hydrogen"},
            )
            self.assertEqual(out, {"ok": True})
            self.assertEqual(captured["url"], "https://api.openai.com/v1/chat/completions")
            self.assertEqual(captured["headers"]["Authorization"], "Bearer sk-official-key")
            self.assertEqual(captured["payload"]["model"], "gpt-6.2-sol")

    def test_transcribe_audio_openai_opt_in(self):
        wav_path = server.TAKES_DIR / "sample.wav"
        wav_path.write_bytes(_make_wav_bytes())

        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("OPENAI_API_KEY", None)
            with self.assertRaises(HTTPException) as ctx:
                server.transcribe_audio(wav_path, language="zh-CN", engine="openai_transcribe")
            self.assertEqual(ctx.exception.status_code, 400)

        with patch.dict(os.environ, {"OPENAI_API_KEY": "sk-official-asr"}, clear=False), patch.object(
            cloud_media,
            "transcribe_openai_audio",
            return_value=[{"start": 0.0, "end": 0.1, "text": "你好"}],
        ) as mock_asr:
            segs, used = server.transcribe_audio(wav_path, language="zh-CN", engine="openai_transcribe")
            self.assertEqual(used, "openai_transcribe")
            self.assertEqual(segs[0]["text"], "你好")
            mock_asr.assert_called_once()

    def test_openai_tts_endpoint(self):
        with patch.dict(os.environ, {"OPENAI_API_KEY": "sk-official-tts"}, clear=False), patch.object(
            cloud_media, "synthesize_openai_tts", return_value=_make_wav_bytes()
        ):
            r = self.client.post("/api/tts/openai", json={"text": "hello world", "voice": "nova"})
            self.assertEqual(r.status_code, 200)
            body = r.json()
            self.assertTrue(body["ok"])
            self.assertTrue(body["audio_url"].startswith("/workspace_audio/takes/openai_tts_"))
            self.assertEqual(body["voice"], "nova")
            self.assertEqual(body["model"], "gpt-4o-mini-tts")


if __name__ == "__main__":
    unittest.main()
