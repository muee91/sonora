"""Unit tests for Speech & Local LLM upgrades (Windows v0.9.9, Breeze streaming/BF16, speech_addons, Local LLM tiers)."""

from __future__ import annotations

import base64
import io
import json
import os
import tempfile
import threading
import unittest
import wave
import zipfile
from pathlib import Path
from unittest.mock import Mock, patch

import breeze_engine
import local_llm_engine
import speech_addons


class FakeSSEResponse:
    """Minimal mock urllib response yielding SSE lines."""

    def __init__(self, lines: list[bytes], content_type: str = "text/event-stream; charset=utf-8"):
        self._lines = list(lines)
        self.headers = {"Content-Type": content_type}
        self.status = 200
        self.closed = False

    def __iter__(self):
        return iter(self._lines)

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.closed = True
        return False


class TestBreezeWinParityAndVariants(unittest.TestCase):
    def test_windows_v099_constants_and_pinned_downloads(self) -> None:
        self.assertEqual(breeze_engine.AUDIOCPP_MAC_VERSION, "v0.9.10-preview")
        self.assertEqual(breeze_engine.AUDIOCPP_WIN_VERSION, "v0.9.10-preview")
        self.assertEqual(
            breeze_engine.AUDIOCPP_MAC_ARM64_URL,
            "https://github.com/0xShug0/audio.cpp/releases/download/v0.9.10-preview/"
            "audio-v0.9.10-preview-bin-macos-arm64-metal.tar.gz",
        )
        self.assertEqual(
            breeze_engine.AUDIOCPP_MAC_ARM64_SHA256,
            "090b762746f191343b185a98378f4c2c69d916f28d4a0cf5c943a90a6414fc9d",
        )
        self.assertEqual(breeze_engine.AUDIOCPP_MAC_ARM64_SIZE_BYTES, 47503546)
        self.assertEqual(
            breeze_engine.AUDIOCPP_WIN_VULKAN_URL,
            "https://github.com/0xShug0/audio.cpp/releases/download/v0.9.10-preview/"
            "audio-v0.9.10-preview-bin-windows-x64-vulkan-portable.zip",
        )
        self.assertEqual(
            breeze_engine.AUDIOCPP_WIN_VULKAN_SHA256,
            "3a80ed863d0e1fd348e27234ee64f9846135f12c135acd8e770a66658374e5b2",
        )
        self.assertEqual(breeze_engine.AUDIOCPP_WIN_VULKAN_SIZE_BYTES, 60376256)

        self.assertEqual(
            breeze_engine.AUDIOCPP_WIN_CPU_URL,
            "https://github.com/0xShug0/audio.cpp/releases/download/v0.9.10-preview/"
            "audio-v0.9.10-preview-bin-windows-x64-cpu-portable.zip",
        )
        self.assertEqual(
            breeze_engine.AUDIOCPP_WIN_CPU_SHA256,
            "31a4b8efeeaedd77214d04f3b8e41374ff15028bcae4367d7847befac25b8bf4",
        )
        self.assertEqual(breeze_engine.AUDIOCPP_WIN_CPU_SIZE_BYTES, 43041333)

        self.assertEqual(
            breeze_engine.AUDIOCPP_WIN_CUDA_URL,
            "https://github.com/0xShug0/audio.cpp/releases/download/v0.9.10-preview/"
            "audio-v0.9.10-preview-bin-windows-x64-cuda12.4.zip",
        )
        self.assertEqual(
            breeze_engine.AUDIOCPP_WIN_CUDA_SHA256,
            "cc7571c5a2181002818d93a47e98d3aa3a99fa69b6f0ac956e8a6ccaa843872d",
        )
        self.assertEqual(breeze_engine.AUDIOCPP_WIN_CUDA_SIZE_BYTES, 480756143)

        self.assertEqual(breeze_engine.HF_MODEL_BF16_SIZE_BYTES, 7342918784)
        self.assertEqual(
            breeze_engine.HF_MODEL_BF16_SHA256,
            "5620623371e2011e9bb22389f12252d3969061adad139b3cdda6b1473a82a0d5",
        )
        self.assertIn(
            "b0cc520b36ebcf0434a97184224a670677379895/Breeze-TTS-2-GGUF/breeze-tts-2-bf16.gguf",
            breeze_engine.HF_MODEL_BF16_URL,
        )

        # Verify _download_with_progress routes all pinned macOS & Windows v0.9.10-preview & BF16 URLs to model_download.download
        with tempfile.TemporaryDirectory() as td:
            dest = Path(td) / "artifact.bin"
            for url, expected_size, expected_sha in (
                (breeze_engine.AUDIOCPP_MAC_ARM64_URL, 47503546, breeze_engine.AUDIOCPP_MAC_ARM64_SHA256),
                (breeze_engine.AUDIOCPP_WIN_VULKAN_URL, 60376256, breeze_engine.AUDIOCPP_WIN_VULKAN_SHA256),
                (breeze_engine.AUDIOCPP_WIN_CPU_URL, 43041333, breeze_engine.AUDIOCPP_WIN_CPU_SHA256),
                (breeze_engine.AUDIOCPP_WIN_CUDA_URL, 480756143, breeze_engine.AUDIOCPP_WIN_CUDA_SHA256),
                (breeze_engine.HF_MODEL_BF16_URL, 7342918784, breeze_engine.HF_MODEL_BF16_SHA256),
            ):
                with self.subTest(url=url), patch("model_download.download") as mock_dl:
                    breeze_engine.BreezeTTSManager._download_with_progress(Mock(), url, dest, "test")
                    self.assertEqual(
                        mock_dl.call_args.args[:5],
                        (url, dest, dest.with_suffix(".bin.part"), expected_size, expected_sha),
                    )

    def test_macos_tar_gz_install_extracts_binary_and_model_specs(self) -> None:
        import hashlib
        import tarfile

        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            mgr = breeze_engine.BreezeTTSManager(root, root / "work")
            archive_src = root / "bundle.tar.gz"
            with tarfile.open(archive_src, "w:gz") as tf:
                bin_bytes = b"#!/bin/sh\necho audio.cpp 0.9.10-preview\n"
                ti = tarfile.TarInfo("pkg/audiocpp_server")
                ti.size = len(bin_bytes)
                ti.mode = 0o755
                tf.addfile(ti, io.BytesIO(bin_bytes))

                spec_bytes = b'{"family":"ace_music","options":{"request":[],"session":[]}}'
                ts = tarfile.TarInfo("pkg/model_specs/ace_music.json")
                ts.size = len(spec_bytes)
                ts.mode = 0o644
                tf.addfile(ts, io.BytesIO(spec_bytes))

            archive_bytes = archive_src.read_bytes()
            expected_sha = hashlib.sha256(archive_bytes).hexdigest()

            def fake_dl(url: str, dest: Path, stage: str, progress_cb=None):
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(archive_bytes)

            with (
                patch.object(breeze_engine.platform, "system", return_value="Darwin"),
                patch.object(breeze_engine.platform, "machine", return_value="arm64"),
                patch.object(breeze_engine, "AUDIOCPP_MAC_ARM64_SHA256", expected_sha),
                patch.object(mgr, "_download_with_progress", side_effect=fake_dl),
            ):
                out_bin = mgr._install_audiocpp_binary()

            self.assertEqual(out_bin.name, "audiocpp_server")
            self.assertTrue(out_bin.is_file())
            self.assertTrue(os.access(out_bin, os.X_OK))
            spec_out = out_bin.parent / "model_specs" / "ace_music.json"
            self.assertTrue(spec_out.is_file())
            self.assertEqual(json.loads(spec_out.read_text(encoding="utf-8"))["family"], "ace_music")
            marker = out_bin.parent / ".audiocpp_server.sha256"
            self.assertTrue(marker.is_file())
            self.assertEqual(
                marker.read_text(encoding="utf-8").strip(),
                hashlib.sha256(bin_bytes).hexdigest(),
            )

    def test_windows_cuda_backend_selection(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            mgr = breeze_engine.BreezeTTSManager(root, root / "work")
            attempted_urls: list[str] = []

            def fake_dl(url: str, dest: Path, stage: str, progress_cb=None):
                attempted_urls.append(url)
                dest.parent.mkdir(parents=True, exist_ok=True)
                with zipfile.ZipFile(dest, "w") as zf:
                    zf.writestr("audiocpp_server.exe", b"MZ_CUDA")
                    zf.writestr("ggml-cuda.dll", b"DLL")

            with (
                patch.object(breeze_engine.platform, "system", return_value="Windows"),
                patch.dict(os.environ, {"AUDIOCPP_WIN_BACKEND": "cuda", "AUDIOCPP_WIN_URL": ""}),
                patch.object(mgr, "_download_with_progress", side_effect=fake_dl),
            ):
                out_bin = mgr._install_audiocpp_binary()

            self.assertEqual(out_bin.name, "audiocpp_server.exe")
            self.assertTrue(out_bin.is_file())
            self.assertEqual(attempted_urls, [breeze_engine.AUDIOCPP_WIN_CUDA_URL])

    def test_parse_devices_prefers_metal_then_cuda_then_vulkan_then_cpu(self) -> None:
        cuda_out = breeze_engine.parse_devices_output(
            'CUDA:0 "NVIDIA GeForce RTX 4090" [GPU]\nVulkan:0 "NVIDIA GeForce RTX 4090" [GPU]\nCPU:0 "x86" [CPU]\n'
        )
        self.assertEqual(cuda_out["backend"], "cuda")
        self.assertEqual(cuda_out["device_name"], "NVIDIA GeForce RTX 4090")

        vk_out = breeze_engine.parse_devices_output(
            'Vulkan:0 "AMD Radeon RX 7900" [GPU]\nCPU:0 "x86" [CPU]\n'
        )
        self.assertEqual(vk_out["backend"], "vulkan")

    def test_breeze_variant_selection_persistence_and_q8_compat(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            breeze_dir = root / "models" / "breeze"
            breeze_dir.mkdir(parents=True, exist_ok=True)
            q8_file = breeze_dir / "breeze-tts-2-q8_0.gguf"
            q8_file.write_bytes(b"q8-weights")

            mgr = breeze_engine.BreezeTTSManager(root, root / "work")
            self.assertEqual(mgr.get_model_variant(), "q8_0")
            st_q8 = mgr.get_status(force=True)
            self.assertEqual(st_q8["model_variant"], "q8_0")
            self.assertTrue(st_q8["model_ready"])
            self.assertEqual(Path(st_q8["model_path"]), q8_file)

            with patch.object(mgr, "is_running", return_value=True), patch.object(mgr, "shutdown") as mock_sd:
                st_bf16 = mgr.set_model_variant("bf16")
            mock_sd.assert_called_once_with(fast=True)
            self.assertEqual(st_bf16["model_variant"], "bf16")
            self.assertFalse(st_bf16["model_ready"])
            self.assertTrue((root / "work" / "variant.json").is_file())

            # Reload manager from same work_dir -> persists bf16
            mgr2 = breeze_engine.BreezeTTSManager(root, root / "work")
            self.assertEqual(mgr2.get_model_variant(), "bf16")

            bf16_file = breeze_dir / "breeze-tts-2-bf16.gguf"
            bf16_file.write_bytes(b"bf16-weights")
            st_bf16_ready = mgr2.get_status(force=True)
            self.assertTrue(st_bf16_ready["model_ready"])
            self.assertEqual(Path(st_bf16_ready["model_path"]), bf16_file)
            variants_map = {v["id"]: v for v in st_bf16_ready["model_variants"]}
            self.assertTrue(variants_map["q8_0"]["installed"])
            self.assertTrue(variants_map["bf16"]["installed"])
            self.assertTrue(variants_map["bf16"]["active"])

            with self.assertRaises(ValueError):
                mgr2.set_model_variant("int4")


class TestBreezeStreamingAndPayloads(unittest.TestCase):
    def test_build_speech_payload_tag_aware_guidance_and_stream_invariants(self) -> None:
        # Non-streaming
        p_off = breeze_engine.build_speech_payload(
            "breeze-tts-2-local",
            "他轻轻[叹气]说",
            instructions="低沉克制的青年男声",
            guidance_scale=1.5,
            seed=7,
            options={"instruct": "should-be-stripped-when-instructions-present"},
        )
        self.assertEqual(p_off["response_format"], "json")
        self.assertEqual(p_off["instructions"], "低沉克制的青年男声")
        self.assertNotIn("instruct", p_off)
        self.assertNotIn("instruct", p_off["options"])
        self.assertEqual(p_off["guidance_scale"], 1.5)
        self.assertEqual(p_off["options"]["text_chunk_mode"], "tag_aware")
        self.assertNotIn("stream", p_off)

        # Streaming
        p_str = breeze_engine.build_speech_payload(
            "breeze-tts-2-local",
            "你好[笑]",
            instructions="温暖女声",
            guidance_scale=2.2,
            stream=True,
        )
        self.assertTrue(p_str["stream"])
        self.assertEqual(p_str["stream_format"], "sse")
        self.assertEqual(p_str["response_format"], "pcm")
        self.assertNotEqual(p_str["response_format"], "json")
        self.assertEqual(p_str["options"]["text_chunk_mode"], "tag_aware")
        self.assertEqual(p_str["options"]["stream_chunk_policy"], "grow")
        self.assertEqual(p_str["options"]["stream_frames_per_event"], 16)
        self.assertEqual(p_str["options"]["stream_lookahead_margin"], 0)
        self.assertEqual(p_str["guidance_scale"], 2.2)

        with self.assertRaises(ValueError):
            breeze_engine.build_speech_payload("breeze-tts-2-local", "hi", guidance_scale=-0.1)

    def test_ensure_running_writes_streaming_mode_in_server_json(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            fake_bin = root / "models" / "breeze" / "bin" / breeze_engine.AUDIOCPP_BIN_NAME
            fake_bin.parent.mkdir(parents=True, exist_ok=True)
            fake_bin.write_text("#!/bin/sh\n", encoding="utf-8")
            fake_bin.chmod(0o755)
            fake_model = root / "models" / "breeze" / "breeze-tts-2-q8_0.gguf"
            fake_model.write_bytes(b"gguf")

            mgr = breeze_engine.BreezeTTSManager(root, root / "work")
            mgr._device_info = {"backend": "metal", "device": 0, "device_name": "Apple Metal", "devices": []}

            class FakeProc:
                pid = 42424
                returncode = None

                def poll(self):
                    return None

            with (
                patch.object(breeze_engine, "find_audiocpp_binary", return_value=fake_bin),
                patch.object(mgr, "is_running", return_value=False),
                patch.object(breeze_engine.subprocess, "Popen", return_value=FakeProc()),
                patch.object(mgr, "_loopback_request", return_value=(200, {"status": "ok"})),
            ):
                mid = mgr.ensure_running()
            self.assertEqual(mid, breeze_engine.DEFAULT_MODEL_ID)
            cfg = json.loads((root / "work" / "server.json").read_text(encoding="utf-8"))
            self.assertEqual(cfg["models"][0]["mode"], "streaming")
            self.assertEqual(cfg["models"][0]["family"], "breeze_tts")

    def test_synthesize_stream_yields_pcm_chunks_handles_done_and_errors(self) -> None:
        self.assertIs(breeze_engine.BreezeEngineManager, breeze_engine.BreezeTTSManager)
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            mgr = breeze_engine.BreezeTTSManager(root, root / "work")
            pcm1 = b"\x01\x02\x03\x04"
            pcm2 = b"\x05\x06\x07\x08"
            sse_lines = [
                b": keep-alive\n",
                b"\n",
                f'data: {{"type":"speech.audio.delta","audio":"{base64.b64encode(pcm1).decode()}"}}\n\n'.encode(),
                f'data: {{"type":"speech.audio.delta","audio":"{base64.b64encode(pcm2).decode()}"}}\n\n'.encode(),
                b'data: {"type":"speech.audio.done","timing":{"ttft_ms":145.2}}\n\n',
                b"data: [DONE]\n\n",
            ]
            captured_req = {}

            def fake_open(req, timeout=240):
                captured_req["url"] = req.full_url
                captured_req["body"] = json.loads(req.data.decode("utf-8"))
                return FakeSSEResponse(sse_lines)

            with (
                patch.object(mgr, "ensure_running", return_value="breeze-tts-2-local"),
                patch.object(breeze_engine._LOOPBACK_OPENER, "open", side_effect=fake_open),
            ):
                gen = mgr.synthesize_stream("测试流式", instructions="温暖", guidance_scale=1.4, seed=9)
                chunks = []
                for chunk in gen:
                    self.assertTrue(mgr.is_busy())
                    chunks.append(chunk)
                self.assertFalse(mgr.is_busy())

            self.assertEqual(chunks, [pcm1, pcm2])
            self.assertTrue(captured_req["url"].endswith("/v1/audio/speech"))
            self.assertTrue(captured_req["body"]["stream"])
            self.assertEqual(captured_req["body"]["stream_format"], "sse")
            self.assertEqual(captured_req["body"]["response_format"], "pcm")
            self.assertEqual(captured_req["body"]["options"]["text_chunk_mode"], "tag_aware")
            self.assertEqual(captured_req["body"]["guidance_scale"], 1.4)

            # Error event mid-stream raises RuntimeError cleanly and releases lock
            err_lines = [
                f'data: {{"type":"speech.audio.delta","audio":"{base64.b64encode(pcm1).decode()}"}}\n\n'.encode(),
                b'data: {"type":"error","error":{"message":"decoder OOM"}}\n\n',
            ]
            with (
                patch.object(mgr, "ensure_running", return_value="breeze-tts-2-local"),
                patch.object(breeze_engine._LOOPBACK_OPENER, "open", return_value=FakeSSEResponse(err_lines)),
            ):
                with self.assertRaisesRegex(RuntimeError, "decoder OOM"):
                    list(mgr.synthesize_stream("error test"))
            self.assertFalse(mgr.is_busy())

            # Non-streaming synthesize remains 100% compatible
            wav = speech_addons.pcm_s16le_to_wav(pcm1 + pcm2, sample_rate=24000, channels=1)
            with (
                patch.object(mgr, "ensure_running", return_value="breeze-tts-2-local"),
                patch.object(mgr, "_loopback_request", return_value=(200, {"audio": base64.b64encode(wav).decode()})),
            ):
                out_wav = mgr.synthesize("非流式兼容", guidance_scale=1.2)
            self.assertEqual(out_wav, wav)


class TestSpeechAddonsContracts(unittest.TestCase):
    def test_verified_specs_manifest_matches_pinned_hashes(self) -> None:
        expected = {
            "fish_s2_pro": (
                "Fish-Audio-S2-Pro-GGUF/fish-audio-s2-pro-q8_0.gguf",
                6317915552,
                "4f051347079cfb61f9ef2996f67057229e486fefce31374721b5690940dfc34a",
                44100,
                "fish_audio",
                "tts",
            ),
            "fish_s2_pro_bf16": (
                "Fish-Audio-S2-Pro-GGUF/fish-audio-s2-pro-bf16.gguf",
                10229282400,
                "b938ecf9968fc0a432c04d2b05cc6f729663017d1b1c0a079c90e3c504750447",
                44100,
                "fish_audio",
                "tts",
            ),
            "indextts25": (
                "IndexTTS2.5-GGUF/index-tts2_5-f16.gguf",
                4547359840,
                "505f896d83aa5d309a3180e5e72f95a9b192c95930d6d9d534b93c0ca8b42e73",
                22050,
                "index_tts2",
                "tts",
            ),
            "voxcpm2": (
                "VoxCPM2-GGUF/voxcpm2-bf16.gguf",
                4772295296,
                "dc48028ebf08b9fd2456cbf5fa1ab52568d16660e34d0fa418c35e251ca1ecab",
                48000,
                "voxcpm2",
                "tts",
            ),
            "mossformer2_se_48k": (
                "MossFormer2-GGUF/mossformer2-se-48k-f32.gguf",
                221204900,
                "5bf9c8bfc1b08a0c7a655a3cbd408967f0c807ad8cab3a3365cad5b8f743246c",
                48000,
                "mossformer2",
                "s2s",
            ),
            "mossformer2_sr_48k": (
                "MossFormer2-GGUF/mossformer2-sr-48k-f16.gguf",
                219883232,
                "03cc96163a039b64ee048c9852731395661fd647d88ff752dc4035ff3b7ff680",
                48000,
                "mossformer2",
                "s2s",
            ),
        }
        self.assertEqual(set(speech_addons.SPEECH_ADDON_SPECS.keys()), set(expected.keys()))
        rev = "b0cc520b36ebcf0434a97184224a670677379895"
        for key, (subpath, sz, sha, sr, fam, task) in expected.items():
            spec = speech_addons.SPEECH_ADDON_SPECS[key]
            self.assertEqual(spec["revision"], rev)
            self.assertEqual(spec["url"], f"https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/{rev}/{subpath}")
            self.assertEqual(spec["size_bytes"], sz)
            self.assertEqual(spec["sha256"], sha)
            self.assertEqual(spec["sample_rate"], sr)
            self.assertEqual(spec["family"], fam)
            self.assertEqual(spec["task"], task)
            self.assertEqual(spec["files"][0]["sha256"], sha)
            self.assertEqual(spec["files"][0]["size_bytes"], sz)

        fish_load = speech_addons.build_speech_addon_load_config("fish_s2_pro", "/abs/fish.gguf")
        self.assertEqual(fish_load["family"], "fish_audio")
        self.assertEqual(fish_load["options"]["fish_audio.mem_saver"], True)
        self.assertEqual(fish_load["options"]["fish_audio.codec_window_frames"], 32)

    def test_sse_parser_and_pcm_to_wav(self) -> None:
        self.assertIsNone(speech_addons.parse_speech_sse_line(""))
        self.assertIsNone(speech_addons.parse_speech_sse_line(": ping"))
        self.assertEqual(speech_addons.parse_speech_sse_line("data: [DONE]"), {"type": "eof", "done": True})

        pcm = b"\x10\x00\x20\x00\x30\x00\x40\x00"
        delta = speech_addons.parse_speech_sse_line(
            f'data: {{"type":"speech.audio.delta","audio":"{base64.b64encode(pcm).decode()}"}}'
        )
        self.assertEqual(delta["type"], "delta")
        self.assertEqual(delta["pcm"], pcm)

        done = speech_addons.parse_speech_sse_line('data: {"type":"speech.audio.done","timing":{"ttft_ms":182.4}}')
        self.assertEqual(done["type"], "done")
        self.assertEqual(done["timing"]["ttft_ms"], 182.4)

        with self.assertRaisesRegex(RuntimeError, "bad prompt"):
            speech_addons.parse_speech_sse_line('data: {"type":"error","error":{"message":"bad prompt"}}')

        wav = speech_addons.pcm_s16le_to_wav(pcm, sample_rate=48000, channels=1)
        self.assertTrue(wav.startswith(b"RIFF"))
        with wave.open(io.BytesIO(wav), "rb") as wf:
            self.assertEqual(wf.getframerate(), 48000)
            self.assertEqual(wf.getnchannels(), 1)
            self.assertEqual(wf.getsampwidth(), 2)
            self.assertEqual(wf.readframes(wf.getnframes()), pcm)

        with self.assertRaises(ValueError):
            speech_addons.pcm_s16le_to_wav(b"\x01\x02\x03", sample_rate=24000, channels=1)

    def test_fish_s2_payload_invariants(self) -> None:
        p = speech_addons.build_fish_s2_payload(
            "[whispering] 别出声，[sigh] 他们就在门外。",
            ref_audio_path="/abs/ref.wav",
            ref_text="参考音频文本",
            stream=True,
        )
        self.assertNotIn("instructions", p)
        self.assertNotIn("instruct", p)
        self.assertEqual(p["voice_ref"], "/abs/ref.wav")
        self.assertEqual(p["reference_text"], "参考音频文本")
        self.assertTrue(p["stream"])
        self.assertEqual(p["stream_format"], "sse")
        self.assertEqual(p["response_format"], "pcm")
        self.assertEqual(p["options"]["text_chunk_mode"], "tag_aware")

        # Missing ref_text when ref_audio_path is passed must fail loudly
        with self.assertRaises(ValueError):
            speech_addons.build_fish_s2_payload("hello", ref_audio_path="/abs/ref.wav", ref_text="")

        # Multi-reference conditioning JSON string
        p_multi = speech_addons.build_fish_s2_payload(
            "<|speaker:0|>你好<|speaker:1|>世界",
            multi_reference_cond=[{"audio": "/a.wav", "text": "甲"}, {"audio": "/b.wav", "text": "乙"}],
        )
        parsed_multi = json.loads(p_multi["options"]["multi_reference_cond"])
        self.assertEqual(len(parsed_multi), 2)
        self.assertEqual(p_multi["response_format"], "json")

    def test_indextts25_payload_invariants(self) -> None:
        # voice_ref is always required
        with self.assertRaises(ValueError):
            speech_addons.build_indextts25_payload("你好", "")

        # Mode 1: separate emotion audio -> request.audio
        p_aud = speech_addons.build_indextts25_payload(
            "这<行|xing2>不行",
            "/abs/timbre.wav",
            emotion_audio_path="/abs/angry.wav",
            emotion_alpha=0.85,
            duration_scale=0.92,
            language="zh",
        )
        self.assertEqual(p_aud["model"], "indextts-2.5")
        self.assertEqual(p_aud["request"]["voice_ref"], "/abs/timbre.wav")
        self.assertEqual(p_aud["request"]["audio"], "/abs/angry.wav")
        self.assertNotIn("emotion", p_aud["request"])
        self.assertEqual(p_aud["request"]["options"]["emotion_alpha"], 0.85)
        self.assertEqual(p_aud["request"]["options"]["duration_scale"], 0.92)

        # Mode 2: emotion text overrides emotion audio; never sends options.emotion_text
        p_txt = speech_addons.build_indextts25_payload(
            "测试情绪",
            "/abs/timbre.wav",
            emotion_audio_path="/abs/ignored.wav",
            emotion_text="委屈哽咽，声音微微发抖",
            emotion_alpha=0.75,
        )
        self.assertEqual(p_txt["request"]["emotion"], "委屈哽咽，声音微微发抖")
        self.assertNotIn("audio", p_txt["request"])
        self.assertNotIn("emotion_text", p_txt["request"]["options"])

        # Mode 3: 8D emotion_vector overrides both emotion_text and emotion_audio
        p_vec = speech_addons.build_indextts25_payload(
            "向量优先",
            "/abs/timbre.wav",
            emotion_audio_path="/abs/ignored.wav",
            emotion_text="ignored",
            emotion_vector=[0, 0, 0.8, 0, 0, 0, 0, 0.2],
            emotion_alpha=0.8,
        )
        self.assertEqual(p_vec["request"]["options"]["emotion_vector"], "0,0,0.8,0,0,0,0,0.2")
        self.assertNotIn("emotion", p_vec["request"])
        self.assertNotIn("audio", p_vec["request"])

        with self.assertRaises(ValueError):
            speech_addons.build_indextts25_payload("bad vec", "/abs/t.wav", emotion_vector=[0.1, 0.2])
        with self.assertRaises(ValueError):
            speech_addons.build_indextts25_payload("bad dur", "/abs/t.wav", duration_scale=0.0)

    def test_voxcpm2_payload_invariants(self) -> None:
        # 1. Voice Design (offline): (style)text prefix, retry_badcase=True default, no instructions
        p_vd = speech_addons.build_voxcpm2_payload(
            "今天的故事从这里开始。",
            style="温柔知性年轻女声，语速偏慢",
            guidance_scale=2.4,
            stream=False,
        )
        self.assertNotIn("instructions", p_vd)
        self.assertNotIn("instruct", p_vd)
        self.assertEqual(p_vd["input"], "(温柔知性年轻女声，语速偏慢)今天的故事从这里开始。")
        self.assertNotIn("voice_ref", p_vd)
        self.assertEqual(p_vd["options"]["guidance_scale"], 2.4)
        self.assertTrue(p_vd["options"]["retry_badcase"])
        self.assertEqual(p_vd["options"]["chunk_strategy"], "continuation")

        # 2. Controllable Clone (streaming): voice_ref set, reference_text OMITTED, retry_badcase forced False
        p_cc = speech_addons.build_voxcpm2_payload(
            "你好世界",
            style="(开心明快)",
            ref_audio_path="/abs/ref.wav",
            ref_text="should-be-omitted-in-controllable-clone",
            ultimate_clone=False,
            retry_badcase=True,
            stream=True,
        )
        self.assertEqual(p_cc["input"], "(开心明快)你好世界")
        self.assertEqual(p_cc["voice_ref"], "/abs/ref.wav")
        self.assertNotIn("reference_text", p_cc)
        self.assertFalse(p_cc["options"]["ultimate_clone"])
        self.assertFalse(p_cc["options"]["retry_badcase"])
        self.assertEqual(p_cc["response_format"], "pcm")
        self.assertNotIn("chunk_strategy", p_cc["options"])

        # 3. Ultimate Clone: requires ref_audio_path + ref_text, NO (style) prefix
        p_uc = speech_addons.build_voxcpm2_payload(
            "精确延续原声韵律",
            style="ignored style",
            ref_audio_path="/abs/ref.wav",
            ref_text="原始参考台词",
            ultimate_clone=True,
        )
        self.assertEqual(p_uc["input"], "精确延续原声韵律")
        self.assertEqual(p_uc["voice_ref"], "/abs/ref.wav")
        self.assertEqual(p_uc["reference_text"], "原始参考台词")
        self.assertTrue(p_uc["options"]["ultimate_clone"])

        with self.assertRaises(ValueError):
            speech_addons.build_voxcpm2_payload("x", ref_audio_path="/abs/ref.wav", ref_text="", ultimate_clone=True)

    def test_mossformer2_payload_invariants(self) -> None:
        p_se = speech_addons.build_mossformer2_payload("/abs/noisy.wav")
        self.assertEqual(p_se["model"], "mossformer2-se-48k")
        self.assertEqual(p_se["request"]["audio"], "/abs/noisy.wav")
        self.assertFalse(p_se["request"]["options"]["normalize_output"])

        p_sr = speech_addons.build_mossformer2_payload(
            "/abs/lowres.wav", super_res=True, audio_chunk_duration_sec=10.0, audio_chunk_overlap_sec=2.0
        )
        self.assertEqual(p_sr["model"], "mossformer2-sr-48k")
        self.assertEqual(p_sr["request"]["options"]["audio_chunk_duration_sec"], 10.0)
        self.assertEqual(p_sr["request"]["options"]["audio_chunk_overlap_sec"], 2.0)

        with self.assertRaises(ValueError):
            speech_addons.build_mossformer2_payload(
                "/abs/x.wav", audio_chunk_duration_sec=4.0, audio_chunk_overlap_sec=4.0
            )


class TestLocalLlmMultiTierCatalog(unittest.TestCase):
    def test_verified_tier_catalog_hashes_and_sizes(self) -> None:
        expected = {
            "qwen3.5-4b-q4": (
                "Qwen3.5-4B-Q4_K_M.gguf",
                "e87f176479d0855a907a41277aca2f8ee7a09523",
                2740937888,
                "00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4",
            ),
            "qwen3.5-4b-ud-q4": (
                "Qwen3.5-4B-UD-Q4_K_XL.gguf",
                "e87f176479d0855a907a41277aca2f8ee7a09523",
                2912109728,
                "b252c5610a42ca82d20fe2a12813e9d069eed89292907e26c783eeb0bc961bc7",
            ),
            "qwen3.5-4b-q8": (
                "Qwen3.5-4B-Q8_0.gguf",
                "e87f176479d0855a907a41277aca2f8ee7a09523",
                4482403488,
                "10cc391b403021dd11c614679d2fd92f611c3681d29e29651b717316965d61e1",
            ),
            "qwen3.5-9b-ud-q6": (
                "Qwen3.5-9B-UD-Q6_K_XL.gguf",
                "3885219b6810b007914f3a7950a8d1b469d598a5",
                8756929760,
                "33b0050fb9c19abcf815647a78464dad959a06dadaecb0b96af798669f9074d4",
            ),
            "qwen3.5-9b-q8": (
                "Qwen3.5-9B-Q8_0.gguf",
                "3885219b6810b007914f3a7950a8d1b469d598a5",
                9527502048,
                "809626574d0cb43d4becfa56169980da2bb448f2299270f7be443cb89d0a6ae4",
            ),
        }
        self.assertEqual(set(local_llm_engine.LOCAL_LLM_TIERS.keys()), set(expected.keys()))
        for tid, (fname, rev, sz, sha) in expected.items():
            spec = local_llm_engine.LOCAL_LLM_TIERS[tid]
            self.assertEqual(spec["filename"], fname)
            self.assertEqual(spec["revision"], rev)
            self.assertEqual(spec["size_bytes"], sz)
            self.assertEqual(spec["sha256"], sha)
            self.assertIn(f"/resolve/{rev}/{fname}", spec["url"])

    def test_fresh_default_legacy_autodetect_and_tier_persistence(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            # 1. Fresh install defaults to quality-first qwen3.5-4b-q8
            mgr_fresh = local_llm_engine.LocalLlmManager(root, root / "work_fresh")
            st_fresh = mgr_fresh.get_status(force=True)
            self.assertEqual(st_fresh["active_tier"], "qwen3.5-4b-q8")
            self.assertEqual(len(st_fresh["tiers"]), 5)
            self.assertEqual(mgr_fresh.model_path().name, "Qwen3.5-4B-Q8_0.gguf")

            # 2. Existing legacy Q4_K_M auto-detected seamlessly when no tier.json exists
            llm_dir = root / "models" / "llm"
            llm_dir.mkdir(parents=True, exist_ok=True)
            legacy_file = llm_dir / "Qwen3.5-4B-Q4_K_M.gguf"
            legacy_file.write_bytes(b"legacy-q4-gguf")

            mgr_legacy = local_llm_engine.LocalLlmManager(root, root / "work_legacy")
            st_legacy = mgr_legacy.get_status(force=True)
            self.assertEqual(st_legacy["active_tier"], "qwen3.5-4b-q4")
            self.assertTrue(st_legacy["installed"])
            self.assertEqual(mgr_legacy.model_path(), legacy_file)

            # 3. Switching tier writes work_dir/tier.json and persists across restarts
            with patch.object(mgr_legacy, "is_running", return_value=True), patch.object(mgr_legacy, "shutdown") as mock_sd:
                st_9b = mgr_legacy.set_active_tier("qwen3.5-9b-ud-q6")
            mock_sd.assert_called_once_with(fast=True)
            self.assertEqual(st_9b["active_tier"], "qwen3.5-9b-ud-q6")
            self.assertFalse(st_9b["installed"])
            self.assertIn("Qwen3.5-9B", st_9b["model_label_en"])
            tier_json = root / "work_legacy" / "tier.json"
            self.assertTrue(tier_json.is_file())
            self.assertEqual(json.loads(tier_json.read_text(encoding="utf-8"))["tier_id"], "qwen3.5-9b-ud-q6")

            mgr_reloaded = local_llm_engine.LocalLlmManager(root, root / "work_legacy")
            self.assertEqual(mgr_reloaded.get_active_tier(), "qwen3.5-9b-ud-q6")
            tiers = {t["id"]: t for t in mgr_reloaded.list_model_tiers()}
            self.assertTrue(tiers["qwen3.5-4b-q4"]["installed"])
            self.assertFalse(tiers["qwen3.5-9b-ud-q6"]["installed"])
            self.assertTrue(tiers["qwen3.5-9b-ud-q6"]["active"])

            with self.assertRaises(ValueError):
                mgr_reloaded.set_active_tier("nonexistent-tier")

    def test_start_install_with_requested_tier_downloads_exact_artifact(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            mgr = local_llm_engine.LocalLlmManager(root, root / "work_inst")
            dl_calls: list[dict] = []
            done_ev = threading.Event()

            def fake_dl(url, dest, label, **kwargs):
                dl_calls.append({"url": url, "dest": dest, "label": label, **kwargs})
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(b"fake-9b-gguf")
                done_ev.set()
                return 12

            with (
                patch.object(mgr, "is_binary_ready", return_value=True),
                patch.object(mgr, "_download_file_with_resume", side_effect=fake_dl),
            ):
                mgr.start_install(tier_id="qwen3.5-9b-q8")
                self.assertTrue(done_ev.wait(timeout=5.0))
                if mgr._worker_thread is not None:
                    mgr._worker_thread.join(timeout=5.0)

            self.assertEqual(len(dl_calls), 1)
            spec = local_llm_engine.LOCAL_LLM_TIERS["qwen3.5-9b-q8"]
            self.assertEqual(dl_calls[0]["url"], spec["url"])
            self.assertEqual(dl_calls[0]["expected_bytes"], spec["size_bytes"])
            self.assertEqual(dl_calls[0]["expected_digest"], spec["sha256"])
            self.assertEqual(dl_calls[0]["dest"].name, "Qwen3.5-9B-Q8_0.gguf")
            st = mgr.get_status(force=True)
            self.assertEqual(st["active_tier"], "qwen3.5-9b-q8")
            self.assertTrue(st["installed"])

    def test_llama_cpp_b13895_and_breeze_q8_legacy_compat(self) -> None:
        self.assertEqual(local_llm_engine.LLAMA_CPP_VERSION, "b13895")
        import breeze_engine

        self.assertEqual(
            breeze_engine.HF_MODEL_REVISION,
            "b0cc520b36ebcf0434a97184224a670677379895",
        )
        self.assertEqual(breeze_engine.HF_MODEL_SIZE_BYTES, 5079670336)
        self.assertEqual(breeze_engine.HF_MODEL_LEGACY_SIZE_BYTES, 5079668352)


if __name__ == "__main__":
    unittest.main()
