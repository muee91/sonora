"""Unit tests for Tier 1, 2 & 3 music/SFX/speech addons, Beat This! ONNX tracker, and packaging."""

from __future__ import annotations

import base64
import io
import json
import math
import sys
import tempfile
import types
import unittest
import wave
from pathlib import Path
from unittest.mock import Mock, patch

import numpy as np

import audiocpp_addons
import beat_tracker
import sfx_engine
import scripts.build_sidecar as build_sidecar


def _make_wav_bytes(
    *,
    sr: int = 48000,
    channels: int = 1,
    duration_sec: float = 0.2,
    amp: float = 0.2,
    freq: float = 440.0,
) -> bytes:
    n = max(1, int(round(sr * duration_sec)))
    t = np.arange(n, dtype=np.float64) / float(sr)
    sig = amp * np.sin(2.0 * math.pi * freq * t)
    if channels == 2:
        data = np.stack([sig, sig], axis=1)
    else:
        data = sig[:, None]
    pcm = np.clip(np.rint(data * 32767.0), -32768, 32767).astype("<i2")
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setparams((channels, 2, sr, 0, "NONE", "not compressed"))
        wf.writeframes(pcm.tobytes())
    return buf.getvalue()


class AddonCatalogIntegrityTests(unittest.TestCase):
    """Verify exact Rule 6 metadata, hashes, sizes, and untouched SheetSage2 FP32."""

    def test_all_catalog_entries_have_valid_sha256_and_license(self):
        for aid, spec in audiocpp_addons.ADDON_MAP.items():
            self.assertIn(aid, audiocpp_addons._ADDON_LICENSE_MAP, f"missing license for {aid}")
            for f in spec["files"]:
                self.assertRegex(f["sha256"], r"^[0-9a-f]{64}$", f"{aid}:{f['filename']}")
                self.assertGreater(int(f["size_bytes"]), 0, f"{aid}:{f['filename']}")

    def test_sheetsage2_fp32_untouched(self):
        spec = audiocpp_addons.ADDON_MAP["sheetsage2"]
        self.assertEqual(spec["family"], "sheetsage2")
        self.assertEqual(spec["task"], "midi")
        self.assertEqual(spec["files"][0]["filename"], "sheetsage2-orig.gguf")
        self.assertEqual(spec["files"][0]["size_bytes"], 2708224256)
        self.assertEqual(
            spec["files"][0]["sha256"],
            "d858bfdf5ac7be16261ac6ee38754d6fca502149131b44a5262b4039fb72876e",
        )

    def test_voice_isolator_description_no_longer_claims_dereverb(self):
        vi = audiocpp_addons.ADDON_MAP["voice_isolator"]
        self.assertIn("非去混响", vi["desc_zh"])
        self.assertIn("not dereverb", vi["desc_en"].lower())
        self.assertEqual(vi["files"][0]["size_bytes"], 256289664)
        self.assertEqual(
            vi["files"][0]["sha256"],
            "2ad7c614f2a1b8258f314167a62e124683c2a28511b0c5b17cda4625fde9ca54",
        )

    def test_verified_tier_1_2_3_hashes_and_families(self):
        expected = {
            "ace_music_f16": ("ace_music", "gen", 10301631456, "b6cc18103fd0ab6292abfed3390697f4767b4ee9f6d897f8ad54a9d85cccfb92"),
            "yingmusic_singer_plus_f32": ("yingmusic_singer_plus", "gen", 2515155296, "7ca1dc215128bbbd1b0fcb30d701a303c4a71cacd7da8f4c1377bc980ca27b82"),
            "stable_audio_medium_f16": ("stable_audio", "gen", 5834365856, "539df1f5794242c01152894f00e3454182f8974e07952f72417786c08ff33dcc"),
            "stable_audio_small_music_f16": ("stable_audio", "gen", 2358473088, "560ea1505deadf6c37689b672bda13be6cfbc6e996eaf574cac7f546347e3754"),
            "stable_audio_small_sfx_f16": ("stable_audio", "gen", 2358472992, "0ecda5dbf3b4107eb63678535b387e6e53289b622db2164f17ff13f9d0eb19a9"),
            "mel_band_roformer": ("mel_band_roformer", "sep", 456514816, "cbdf174dc716615dcd304678f67fc1d2ac6286fbc647e72837b5a6d447a07add"),
            "bs_roformer_6stem_f32": ("bs_roformer", "sep", 698919136, "de0f33a28874ebda0f7abfb6dd4fcbc812b58c93be4833c8e084f44b5a0eaae0"),
            "mossformer2_se_48k": ("mossformer2", "s2s", 221204900, "5bf9c8bfc1b08a0c7a655a3cbd408967f0c807ad8cab3a3365cad5b8f743246c"),
            "mossformer2_sr_48k": ("mossformer2", "s2s", 219883232, "03cc96163a039b64ee048c9852731395661fd647d88ff752dc4035ff3b7ff680"),
            "fish_s2_pro": ("fish_audio", "tts", 6317915552, "4f051347079cfb61f9ef2996f67057229e486fefce31374721b5690940dfc34a"),
            "fish_s2_pro_bf16": ("fish_audio", "tts", 10229282400, "b938ecf9968fc0a432c04d2b05cc6f729663017d1b1c0a079c90e3c504750447"),
            "indextts25": ("index_tts2", "tts", 4547359840, "505f896d83aa5d309a3180e5e72f95a9b192c95930d6d9d534b93c0ca8b42e73"),
            "voxcpm2": ("voxcpm2", "tts", 4772295296, "dc48028ebf08b9fd2456cbf5fa1ab52568d16660e34d0fa418c35e251ca1ecab"),
            "soulx_singer_svs": ("soulx_singer", "gen", 1536394464, "1b346c8b61b0bc2655dfb48ef8b52f58f4692d247c81230808f8addf057edc3b"),
            "soulx_singer_svc_f16": ("soulx_singer", "svc", 1956616608, "8cc3a1ad94426d2d5e6907079dc45d37734c3c03475bf53b08dc3d3e6f59d11e"),
            "rosvot": ("rosvot", "midi", 456486848, "2b034b15126b21bd3f8ba7008f35aca51500f0443e5c36bdc85eba957c02ee38"),
            "vevo2": ("vevo2", "svc", 5021117120, "6cb7111e4ad1ae04b4272c458b6413a6938706b21bbad4804e1caf4cfb56bd87"),
            "seed_vc": ("seed_vc", "svc", 3629186752, "39b79042fd5560a1c642ac96cef451dbc81c08880f85e9c4b92b685add60f500"),
            "muscriptor_large": ("muscriptor", "midi", 5465656576, "570e1048c5d9c01c6a8f698d5c0bfd9d4d5927a20bfbf2bb0c2b99f17bb9c971"),
            "muscriptor_medium": ("muscriptor", "midi", 1228154944, "24302a7d9c6a78c1db2ca0d29c6e48c9fddbf35ff937f56358b0b125d2250ce9"),
        }
        for aid, (fam, task, sz, sha) in expected.items():
            with self.subTest(aid=aid):
                spec = audiocpp_addons.ADDON_MAP[aid]
                self.assertEqual(spec["family"], fam)
                self.assertEqual(spec["task"], task)
                self.assertEqual(spec["files"][0]["size_bytes"], sz)
                self.assertEqual(spec["files"][0]["sha256"], sha)


class Tier1Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.mgr = audiocpp_addons.AudioCppAddonManager(
            self.root, self.root / "work", models_dir=self.root / "models"
        )
        self.wav_b64 = base64.b64encode(_make_wav_bytes(sr=48000, channels=2)).decode("ascii")

    def test_ace_music_streaming_uses_grow_policy_and_supports_f16(self):
        captured = []

        def fake_stream(payload, *, timeout=900, on_audio_chunk=None):
            captured.append(payload)
            return 200, {"audio": self.wav_b64, "sample_rate": 48000}

        with (
            patch.object(self.mgr, "_ensure_addon_loaded", return_value="addon-ace-music-f16") as m_load,
            patch.object(self.mgr, "supports_ace_music_natural_duration", return_value=True),
            patch.object(self.mgr, "_loopback_task_stream", side_effect=fake_stream),
        ):
            wav, sr = self.mgr.generate_song_ace_music(
                lyrics="[verse]\nTest",
                style_prompt="warm acoustic",
                duration_sec=30.0,
                addon_id="ace_music_f16",
                on_audio_chunk=lambda _pcm, _sec: None,
            )

        self.assertEqual(sr, 48000)
        self.assertTrue(wav.startswith(b"RIFF"))
        m_load.assert_called_once()
        self.assertEqual(m_load.call_args.args[0], "ace_music_f16")
        opts = captured[0]["request"]["options"]
        self.assertEqual(opts["stream_chunk_policy"], "grow")
        self.assertEqual(opts["stream_frames_per_event"], 256)

    def test_espeak_ng_resolver_validates_leaf_and_phontab_and_injects_session_options(self):
        fake_lib = self.root / "libespeak-ng.dylib"
        fake_lib.write_bytes(b"lib")
        good_data = self.root / "pkg" / "espeak-ng-data"
        good_data.mkdir(parents=True)
        (good_data / "phontab").write_bytes(b"pt")

        bad_leaf = self.root / "pkg" / "wrong-name"
        bad_leaf.mkdir(parents=True)
        (bad_leaf / "phontab").write_bytes(b"pt")

        # 1. Valid espeakng_loader preferred
        fake_mod = types.SimpleNamespace(
            get_library_path=lambda: str(fake_lib),
            get_data_path=lambda: str(good_data),
        )
        with patch.dict(sys.modules, {"espeakng_loader": fake_mod}):
            lib, data = audiocpp_addons._resolve_espeak_ng_paths()
        self.assertEqual(lib, str(fake_lib.resolve()))
        self.assertEqual(data, str(good_data.resolve()))

        # 2. Invalid leaf name rejected
        bad_mod = types.SimpleNamespace(
            get_library_path=lambda: str(fake_lib),
            get_data_path=lambda: str(bad_leaf),
        )
        with (
            patch.dict(sys.modules, {"espeakng_loader": bad_mod}),
            patch.dict("os.environ", {"ESPEAK_NG_LIBRARY_PATH": "", "ESPEAK_NG_DATA_PATH": ""}, clear=False),
            patch.object(audiocpp_addons, "_is_valid_espeak_data_dir", side_effect=audiocpp_addons._is_valid_espeak_data_dir),
        ):
            self.assertFalse(audiocpp_addons._is_valid_espeak_data_dir(bad_leaf))

        # 3. _ensure_addon_loaded injects exact session_options for YingMusic-Singer+ (F16 & F32)
        for aid in ("yingmusic_singer_plus", "yingmusic_singer_plus_f32"):
            for fp in self.mgr.addon_file_paths(aid):
                fp.parent.mkdir(parents=True, exist_ok=True)
                fp.write_bytes(b"gguf")
            loaded_payloads = []
            with (
                patch.dict(sys.modules, {"espeakng_loader": fake_mod}),
                patch.object(
                    self.mgr,
                    "_ensure_server_running_for_model",
                    side_effect=lambda payload, **_kw: (loaded_payloads.append(payload), payload["id"])[1],
                ),
            ):
                self.mgr._ensure_addon_loaded(aid)
            sess = loaded_payloads[0]["session_options"]
            self.assertEqual(sess["yingmusic_singer_plus.espeak_library_path"], str(fake_lib.resolve()))
            self.assertEqual(sess["yingmusic_singer_plus.espeak_data_path"], str(good_data.resolve()))

    def test_stable_audio_init_audio_and_inpaint_audio_and_continuation(self):
        gguf = self.root / "stable-audio-3-medium-f16.gguf"
        gguf.write_bytes(b"gguf")
        src = self.root / "source.wav"
        src.write_bytes(_make_wav_bytes(sr=44100, channels=2))
        wav44_b64 = base64.b64encode(_make_wav_bytes(sr=44100, channels=2)).decode("ascii")

        captured = []

        def fake_req(path, payload=None, method="POST", timeout=30):
            captured.append(payload)
            return 200, {"audio": wav44_b64, "sample_rate": 44100}

        with (
            patch.object(self.mgr, "_ensure_server_running_for_model", return_value="addon-stable-audio") as m_load,
            patch.object(self.mgr, "_loopback_request", side_effect=fake_req),
        ):
            # Mode 1: init_audio
            wav, sr = self.mgr.generate_stable_audio_gguf(
                gguf_path=gguf,
                prompt="metallic impact",
                duration_sec=10.0,
                audio_path=src,
                audio_input_kind="init_audio",
                init_noise_level=0.45,
            )
            self.assertEqual(sr, 44100)
            self.assertTrue(wav.startswith(b"RIFF"))
            self.assertEqual(m_load.call_args.args[0]["session_options"]["stable_audio.weight_type"], "native")
            req1 = captured[-1]["request"]
            self.assertEqual(req1["audio"], str(src.resolve()))
            self.assertEqual(req1["options"]["audio_input_kind"], "init_audio")
            self.assertEqual(req1["options"]["init_noise_level"], 0.45)

            # Mode 2: inpaint_audio (comma-separated float strings, NOT JSON arrays!)
            self.mgr.generate_stable_audio_gguf(
                gguf_path=gguf,
                prompt="warm synth riser",
                duration_sec=10.0,
                audio_path=src,
                audio_input_kind="inpaint_audio",
                inpaint_mask_start_sec=[2.5, 6.5],
                inpaint_mask_end_sec="4.0,8.0",
            )
            req2 = captured[-1]["request"]
            self.assertEqual(req2["audio"], str(src.resolve()))
            self.assertEqual(req2["options"]["audio_input_kind"], "inpaint_audio")
            self.assertEqual(req2["options"]["inpaint_mask_start_sec"], "2.5,6.5")
            self.assertEqual(req2["options"]["inpaint_mask_end_sec"], "4.0,8.0")
            self.assertIsInstance(req2["options"]["inpaint_mask_start_sec"], str)

            # Mode 3: continuation (8.0 -> 20.0)
            self.mgr.generate_stable_audio_gguf(
                gguf_path=gguf,
                prompt="ambient pad continuation",
                duration_sec=20.0,
                audio_path=src,
                audio_input_kind="inpaint_audio",
                inpaint_mask_start_sec="8.0",
                inpaint_mask_end_sec="20.0",
            )
            req3 = captured[-1]["request"]
            self.assertEqual(req3["options"]["inpaint_mask_start_sec"], "8.0")
            self.assertEqual(req3["options"]["inpaint_mask_end_sec"], "20.0")

        # Invalid masks fail loudly
        with self.assertRaises(ValueError):
            self.mgr.generate_stable_audio_gguf(
                gguf_path=gguf,
                prompt="bad",
                audio_path=src,
                audio_input_kind="inpaint_audio",
                inpaint_mask_start_sec="5.0",
                inpaint_mask_end_sec="3.0",
            )
        with self.assertRaises(ValueError):
            self.mgr.generate_stable_audio_gguf(
                gguf_path=gguf,
                prompt="bad",
                audio_path=src,
                audio_input_kind=None,
            )


class Tier2Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.mgr = audiocpp_addons.AudioCppAddonManager(
            self.root, self.root / "work", models_dir=self.root / "models"
        )

    def test_mel_band_roformer_resamples_strictly_to_44100_and_passes_num_overlap(self):
        src = self.root / "song_48k.wav"
        src.write_bytes(_make_wav_bytes(sr=48000, channels=2))
        out_dir = self.root / "stems"
        wav44 = _make_wav_bytes(sr=44100, channels=2)
        b64 = base64.b64encode(wav44).decode("ascii")
        ffmpeg_cmds = []

        def fake_ff(args, err_prefix=""):
            ffmpeg_cmds.append(args)
            Path(args[-1]).write_bytes(wav44)

        load_kwargs = []

        def fake_load(aid, **kw):
            load_kwargs.append((aid, kw))
            return "addon-mel-band-roformer"

        fake_res = {
            "named_audio_outputs": [
                {"id": "vocals", "audio": b64},
                {"id": "instrumental", "audio": b64},
                {"id": "../evil", "audio": b64},
            ]
        }
        with (
            patch.object(self.mgr, "_ensure_addon_loaded", side_effect=fake_load),
            patch.object(self.mgr, "_loopback_request", return_value=(200, fake_res)),
        ):
            stems = self.mgr.separate_stems_2_mel_band_roformer(src, out_dir, ffmpeg_fn=fake_ff, num_overlap=4)

        self.assertEqual(set(stems.keys()), {"vocals", "instrumental"})
        self.assertTrue(stems["vocals"].is_file())
        self.assertTrue(stems["instrumental"].is_file())
        self.assertFalse((self.root / "evil.wav").exists())
        # Verify strict 44100 Hz resampling flag
        ar_idx = ffmpeg_cmds[0].index("-ar")
        self.assertEqual(ffmpeg_cmds[0][ar_idx + 1], "44100")
        self.assertEqual(load_kwargs[0][0], "mel_band_roformer")
        self.assertEqual(
            load_kwargs[0][1]["session_options_override"],
            {"mel_band_roformer.weight_type": "native", "mel_band_roformer.num_overlap": 4},
        )

    def test_mossformer2_se_and_sr_48k(self):
        src = self.root / "noisy.wav"
        src.write_bytes(_make_wav_bytes(sr=48000, channels=1))
        wav48 = _make_wav_bytes(sr=48000, channels=1)
        b64 = base64.b64encode(wav48).decode("ascii")
        loaded = []
        payloads = []

        def fake_load(aid, **_kw):
            loaded.append(aid)
            return f"srv-{aid}"

        def fake_req(_path, payload=None, **_kw):
            payloads.append(payload)
            return 200, {"audio": b64, "sample_rate": 48000}

        with (
            patch.object(self.mgr, "_ensure_addon_loaded", side_effect=fake_load),
            patch.object(self.mgr, "_loopback_request", side_effect=fake_req),
        ):
            out_se = self.mgr.run_mossformer2_enhance(src, super_res=False)
            out_sr = self.mgr.run_mossformer2_enhance(src, super_res=True)

        self.assertEqual(loaded, ["mossformer2_se_48k", "mossformer2_sr_48k"])
        self.assertTrue(out_se.startswith(b"RIFF"))
        self.assertTrue(out_sr.startswith(b"RIFF"))
        self.assertEqual(payloads[0]["request"]["options"]["normalize_output"], False)

    def test_bs_roformer_6stem_prefers_f32_when_installed(self):
        src = self.root / "mix.wav"
        src.write_bytes(_make_wav_bytes(sr=44100, channels=2))
        out_dir = self.root / "stems6"
        wav44 = _make_wav_bytes(sr=44100, channels=2)
        b64 = base64.b64encode(wav44).decode("ascii")
        f32_path = self.mgr.addon_file_paths("bs_roformer_6stem_f32")[0]
        f32_path.parent.mkdir(parents=True, exist_ok=True)
        f32_path.write_bytes(b"f32-gguf")
        loaded = []
        with (
            patch.object(self.mgr, "_run_ffmpeg_helper"),
            patch.object(self.mgr, "_ensure_addon_loaded", side_effect=lambda aid, **_k: (loaded.append(aid), "bs6")[1]),
            patch.object(self.mgr, "_loopback_request", return_value=(200, {"named_audio_outputs": [{"id": "vocals", "audio": b64}]})),
        ):
            self.mgr.separate_stems_6_bs_roformer(src, out_dir)
        self.assertEqual(loaded, ["bs_roformer_6stem_f32"])


class Tier3SpeechAndMusicTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.mgr = audiocpp_addons.AudioCppAddonManager(
            self.root, self.root / "work", models_dir=self.root / "models"
        )
        self.ref_wav = self.root / "ref.wav"
        self.ref_wav.write_bytes(_make_wav_bytes(sr=24000, channels=1))
        self.src_wav = self.root / "src.wav"
        self.src_wav.write_bytes(_make_wav_bytes(sr=24000, channels=1))

    def test_fish_s2_pro_offline_and_streaming(self):
        wav44 = _make_wav_bytes(sr=44100, channels=1)
        b64 = base64.b64encode(wav44).decode("ascii")
        # Require ref_text when ref_audio_path is supplied
        with self.assertRaises(ValueError):
            self.mgr.synthesize_tts_fish_s2("hello", ref_audio_path=self.ref_wav, ref_text="")

        captured_run = []
        with (
            patch.object(self.mgr, "_ensure_addon_loaded", return_value="addon-fish-s2-pro") as m_load,
            patch.object(self.mgr, "_loopback_request", side_effect=lambda _p, payload=None, **_k: (captured_run.append(payload), (200, {"audio": b64}))[1]),
        ):
            out = self.mgr.synthesize_tts_fish_s2(
                "[whispering] 别出声，[sigh] 他们就在门外。",
                ref_audio_path=self.ref_wav,
                ref_text="参考文本",
            )
        self.assertTrue(out.startswith(b"RIFF"))
        self.assertEqual(m_load.call_args.kwargs["mode"], "streaming")
        req = captured_run[0]["request"]
        self.assertNotIn("instructions", req)
        self.assertNotIn("instruct", req)
        self.assertEqual(req["reference_text"], "参考文本")
        self.assertEqual(req["options"]["text_chunk_mode"], "tag_aware")

        # Streaming SSE yields raw pcm_s16le chunks
        pcm_chunk = b"\x01\x00\x02\x00" * 16
        sse_lines = [
            f'data: {{"type":"speech.audio.delta","audio":"{base64.b64encode(pcm_chunk).decode()}"}}\n'.encode(),
            b'data: {"type":"speech.audio.done","timing":{"ttft_ms":120.0}}\n',
            b"data: [DONE]\n",
        ]
        fake_resp = Mock()
        fake_resp.headers = {"Content-Type": "text/event-stream; charset=utf-8"}
        fake_resp.__enter__ = Mock(return_value=fake_resp)
        fake_resp.__exit__ = Mock(return_value=False)
        fake_resp.__iter__ = Mock(return_value=iter(sse_lines))

        captured_stream = []

        def fake_open(req_obj, timeout=240):
            captured_stream.append(json.loads(req_obj.data.decode("utf-8")))
            return fake_resp

        with (
            patch.object(self.mgr, "_ensure_addon_loaded", return_value="addon-fish-s2-pro"),
            patch.object(audiocpp_addons._LOOPBACK_OPENER, "open", side_effect=fake_open),
        ):
            chunks = list(self.mgr.synthesize_tts_fish_s2_stream("[sigh] 你好"))
        self.assertEqual(chunks, [pcm_chunk])
        self.assertTrue(captured_stream[0]["stream"])
        self.assertEqual(captured_stream[0]["stream_format"], "sse")
        self.assertEqual(captured_stream[0]["response_format"], "pcm")

    def test_indextts25_disentangled_emotions_and_duration_scale(self):
        emo_wav = self.root / "angry.wav"
        emo_wav.write_bytes(_make_wav_bytes(sr=22050, channels=1))
        wav22 = _make_wav_bytes(sr=22050, channels=1)
        b64 = base64.b64encode(wav22).decode("ascii")

        with self.assertRaises(ValueError):
            self.mgr.synthesize_tts_indextts25("hi", None)  # type: ignore[arg-type]

        captured = []
        with (
            patch.object(self.mgr, "_ensure_addon_loaded", return_value="addon-indextts25"),
            patch.object(self.mgr, "_loopback_request", side_effect=lambda _p, payload=None, **_k: (captured.append(payload), (200, {"audio": b64}))[1]),
        ):
            # Mode 1: separate emotion audio
            self.mgr.synthesize_tts_indextts25("台词", self.ref_wav, emotion_audio_path=emo_wav, emotion_alpha=0.85, duration_scale=1.15)
            r1 = captured[-1]["request"]
            self.assertEqual(r1["voice_ref"], str(self.ref_wav.resolve()))
            self.assertEqual(r1["audio"], str(emo_wav.resolve()))
            self.assertEqual(r1["options"]["emotion_alpha"], 0.85)
            self.assertEqual(r1["options"]["duration_scale"], 1.15)
            self.assertNotIn("reference_text", r1)

            # Mode 2: emotion text (must NOT set conflicting options.emotion_text)
            self.mgr.synthesize_tts_indextts25("台词", self.ref_wav, emotion_text="委屈哽咽", emotion_alpha=0.75)
            r2 = captured[-1]["request"]
            self.assertEqual(r2["emotion"], "委屈哽咽")
            self.assertNotIn("emotion_text", r2["options"])
            self.assertNotIn("audio", r2)

            # Mode 3: 8D emotion vector overrides text/audio
            self.mgr.synthesize_tts_indextts25(
                "台词",
                self.ref_wav,
                emotion_audio_path=emo_wav,
                emotion_text="ignored",
                emotion_vector=[0, 0, 0.8, 0, 0, 0, 0, 0.2],
                emotion_alpha=0.8,
            )
            r3 = captured[-1]["request"]
            self.assertEqual(r3["options"]["emotion_vector"], "0,0,0.8,0,0,0,0,0.2")
            self.assertNotIn("emotion", r3)
            self.assertNotIn("audio", r3)

        # Bad vector length fails loudly
        with self.assertRaises(ValueError):
            self.mgr.synthesize_tts_indextts25("hi", self.ref_wav, emotion_vector=[0.1, 0.2])

    def test_voxcpm2_prefix_policy_clone_modes_and_streaming_retry_badcase_false(self):
        wav48 = _make_wav_bytes(sr=48000, channels=1)
        b64 = base64.b64encode(wav48).decode("ascii")
        captured = []

        with (
            patch.object(self.mgr, "_ensure_addon_loaded", return_value="addon-voxcpm2") as m_load,
            patch.object(self.mgr, "_loopback_request", side_effect=lambda _p, payload=None, **_k: (captured.append(payload), (200, {"audio": b64}))[1]),
        ):
            # Mode 1: Voice Design -> (style)text prefix, no instructions field
            self.mgr.synthesize_tts_voxcpm2("今天的故事从这里开始。", style="温柔知性女声", guidance_scale=2.2)
            r1 = captured[-1]["request"]
            self.assertEqual(r1["text"], "(温柔知性女声)今天的故事从这里开始。")
            self.assertNotIn("instructions", r1)
            self.assertNotIn("instruct", r1)
            self.assertEqual(r1["options"]["guidance_scale"], 2.2)
            self.assertNotIn("cfg_value", r1["options"])
            self.assertEqual(m_load.call_args.kwargs["mode"], "offline")

            # Mode 2: Controllable Clone -> voice_ref set, reference_text OMITTED, (style) prefix applied
            self.mgr.synthesize_tts_voxcpm2("台词", style="激动", ref_audio_path=self.ref_wav, ref_text="should omit")
            r2 = captured[-1]["request"]
            self.assertEqual(r2["voice_ref"], str(self.ref_wav.resolve()))
            self.assertNotIn("reference_text", r2)
            self.assertEqual(r2["text"], "(激动)台词")
            self.assertFalse(r2["options"]["ultimate_clone"])

            # Mode 3: Ultimate Clone -> reference_text set, NO (style) prefix
            self.mgr.synthesize_tts_voxcpm2("台词", style="ignored", ref_audio_path=self.ref_wav, ref_text="逐字文本", ultimate_clone=True)
            r3 = captured[-1]["request"]
            self.assertEqual(r3["reference_text"], "逐字文本")
            self.assertEqual(r3["text"], "台词")
            self.assertTrue(r3["options"]["ultimate_clone"])

        # Streaming MUST set retry_badcase=False and mode='streaming'
        stream_payloads = []
        with (
            patch.object(self.mgr, "_ensure_addon_loaded", return_value="addon-voxcpm2") as m_sload,
            patch.object(self.mgr, "_stream_speech_pcm_sse", side_effect=lambda p, **_k: (stream_payloads.append(p), iter([b"\x00\x01"]))[1]),
        ):
            out_chunks = list(self.mgr.synthesize_tts_voxcpm2_stream("你好", style="沉稳男声"))
        self.assertEqual(out_chunks, [b"\x00\x01"])
        self.assertEqual(m_sload.call_args.kwargs["mode"], "streaming")
        self.assertFalse(stream_payloads[0]["options"]["retry_badcase"])
        self.assertEqual(stream_payloads[0]["input"], "(沉稳男声)你好")

    def test_rosvot_soulx_svs_vevo2_seed_vc_and_muscriptor(self):
        wav24 = _make_wav_bytes(sr=24000, channels=1)
        b64_wav = base64.b64encode(wav24).decode("ascii")
        midi_raw = b"MThd\x00\x00\x00\x06\x00\x01\x00\x01\x01\xe0"
        b64_midi = base64.b64encode(midi_raw).decode("ascii")
        ref_meta = self.root / "ref_meta.json"
        tgt_meta = self.root / "tgt_meta.json"
        ref_meta.write_text("[]", encoding="utf-8")
        tgt_meta.write_text("[]", encoding="utf-8")

        captured = []

        def fake_req(_path, payload=None, **_kw):
            captured.append(payload)
            mid = payload["model"]
            if mid == "addon-rosvot":
                return 200, {"text": json.dumps({"notes": [{"pitch": 60, "start": 0.4, "end": 0.8, "word_index": 0}]})}
            if mid.startswith("addon-muscriptor"):
                return 200, {
                    "text": json.dumps([{"pitch": 64, "start": 0.0, "end": 0.5}]),
                    "artifacts": [{"id": "result", "kind": "midi", "payload": b64_midi}],
                }
            return 200, {"audio": b64_wav, "sample_rate": 24000}

        with (
            patch.object(self.mgr, "_ensure_addon_loaded", side_effect=lambda aid, **_k: audiocpp_addons.ADDON_MAP[aid]["server_model_id"]),
            patch.object(self.mgr, "_loopback_request", side_effect=fake_req),
        ):
            # 1. ROSVOT
            ros = self.mgr.extract_notes_rosvot(self.src_wav)
            self.assertEqual(len(ros["notes"]), 1)
            self.assertEqual(ros["notes"][0]["pitch"], 60)

            # 2. SoulX-Singer SVS
            svs_wav = self.mgr.synthesize_singing_soulx_svs(
                voice_ref_path=self.ref_wav,
                reference_metadata_file=ref_meta,
                target_metadata_file=tgt_meta,
                num_steps=32,
                guidance_scale=3.0,
            )
            self.assertTrue(svs_wav.startswith(b"RIFF"))
            svs_req = captured[-1]["request"]
            self.assertEqual(svs_req["voice_ref"], str(self.ref_wav.resolve()))
            self.assertEqual(svs_req["options"]["control"], "score")

            # 3. Vevo2 — MUST pass explicit options.target_voice, NEVER request.voice_ref
            vevo_wav = self.mgr.run_vevo2_singing(
                source_audio_path=self.src_wav,
                target_voice_path=self.ref_wav,
                route="singing_style_conversion",
                style_ref_path=self.ref_wav,
                seed=42,
            )
            self.assertTrue(vevo_wav.startswith(b"RIFF"))
            vevo_req = captured[-1]["request"]
            self.assertNotIn("voice_ref", vevo_req)
            self.assertEqual(vevo_req["options"]["target_voice"], str(self.ref_wav.resolve()))
            self.assertEqual(vevo_req["options"]["source_audio"], str(self.src_wav.resolve()))
            self.assertEqual(vevo_req["options"]["route"], "singing_style_conversion")

            # 4. SeedVC — route='v1_svc', semitone_shift, inference_guidance_scale
            seed_wav = self.mgr.run_seed_vc_svc(
                source_audio_path=self.src_wav,
                target_voice_path=self.ref_wav,
                pitch_shift=-2,
                auto_f0_adjust=True,
            )
            self.assertTrue(seed_wav.startswith(b"RIFF"))
            seed_req = captured[-1]["request"]
            self.assertEqual(seed_req["options"]["route"], "v1_svc")
            self.assertEqual(seed_req["options"]["semitone_shift"], -2)
            self.assertTrue(seed_req["options"]["f0_condition"])

            # 5. MuScriptor polyphonic MIDI
            midi_res = self.mgr.transcribe_midi_muscriptor(
                self.src_wav, instruments="acoustic_piano", max_tokens=2000, model_id="muscriptor_large"
            )
            self.assertEqual(midi_res["midi_bytes"], midi_raw)
            self.assertEqual(midi_res["model_id"], "muscriptor_large")
            self.assertIn("64", midi_res["notes_json"])
            mus_opts = captured[-1]["request"]["options"]
            self.assertEqual(mus_opts["output_format"], "midi")
            self.assertEqual(mus_opts["instruments"], "acoustic_piano")


class SfxEngineEnhancementsTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)

    def test_f16_metadata_preserves_q8_catalog_and_confirms_cross_platform_audiocpp_routing(self):
        # Catalog IDs preserved for backward compatibility
        self.assertEqual([m["id"] for m in sfx_engine.SFX_MODEL_CATALOG], ["medium", "small-sfx", "small-music"])
        self.assertEqual(
            sfx_engine.SFX_MODEL_MAP["medium"]["gguf_f16_sha256"],
            "539df1f5794242c01152894f00e3454182f8974e07952f72417786c08ff33dcc",
        )
        self.assertEqual(sfx_engine.SFX_MODEL_MAP["medium"]["gguf_f16_size_bytes"], 5834365856)
        self.assertEqual(
            sfx_engine.SFX_MODEL_MAP["small-music"]["gguf_f16_sha256"],
            "560ea1505deadf6c37689b672bda13be6cfbc6e996eaf574cac7f546347e3754",
        )
        self.assertEqual(
            sfx_engine.SFX_MODEL_MAP["small-sfx"]["gguf_f16_sha256"],
            "0ecda5dbf3b4107eb63678535b387e6e53289b622db2164f17ff13f9d0eb19a9",
        )
        self.assertTrue(sfx_engine.audio_conditioning_routes_via_audiocpp())
        self.assertTrue(sfx_engine.audio_conditioning_routes_via_audiocpp("init_audio"))
        self.assertTrue(sfx_engine.audio_conditioning_routes_via_audiocpp("inpaint_audio"))
        self.assertFalse(sfx_engine.audio_conditioning_routes_via_audiocpp("text_only"))

        addon_mgr = audiocpp_addons.AudioCppAddonManager(
            self.root, self.root / "work_addon", models_dir=self.root / "models"
        )
        f16_file = addon_mgr.addon_file_paths("stable_audio_medium_f16")[0]
        f16_file.parent.mkdir(parents=True, exist_ok=True)
        f16_file.write_bytes(b"f16-gguf")
        sfx_mgr = sfx_engine.SfxEngineManager(
            self.root, self.root / "work_sfx", addon_manager=addon_mgr, models_dir=self.root / "models"
        )

        # Even on macOS Apple Silicon, audio-conditioned generate() MUST route through addon_manager (audiocpp_server)!
        src_wav = self.root / "seed.wav"
        src_wav.write_bytes(_make_wav_bytes(sr=44100, channels=2))
        out_wav = self.root / "out.wav"
        out_bytes = _make_wav_bytes(sr=44100, channels=2)

        with (
            patch.object(sfx_engine, "is_apple_silicon", return_value=True),
            patch.object(addon_mgr, "generate_stable_audio_gguf", return_value=(out_bytes, 44100)) as m_gguf,
        ):
            caps = sfx_mgr.audio_conditioning_capabilities()
            self.assertTrue(caps["routes_via_audiocpp"])
            self.assertFalse(caps["mlx_same_encoder_available"])
            self.assertTrue(caps["gguf_ready"])
            res = sfx_mgr.generate(
                prompt="thunder riser",
                out_path=out_wav,
                duration=10.0,
                audio_path=src_wav,
                audio_input_kind="inpaint_audio",
                inpaint_mask_start_sec="2.0",
                inpaint_mask_end_sec="5.0",
            )
        m_gguf.assert_called_once()
        self.assertEqual(m_gguf.call_args.kwargs["gguf_path"], f16_file)
        self.assertEqual(m_gguf.call_args.kwargs["audio_input_kind"], "inpaint_audio")
        self.assertEqual(res["backend"], "audiocpp_server")
        self.assertTrue(out_wav.is_file())

    def test_macos_text_to_sfx_falls_back_to_audiocpp_gguf_without_mlx_venv(self):
        addon_mgr = audiocpp_addons.AudioCppAddonManager(
            self.root, self.root / "work_addon_fb", models_dir=self.root / "models"
        )
        f16_file = addon_mgr.addon_file_paths("stable_audio_medium_f16")[0]
        f16_file.parent.mkdir(parents=True, exist_ok=True)
        f16_file.write_bytes(b"f16-gguf")
        sfx_mgr = sfx_engine.SfxEngineManager(
            self.root, self.root / "work_sfx_fb", addon_manager=addon_mgr, models_dir=self.root / "models"
        )
        out_wav = self.root / "fallback_out.wav"
        out_bytes = _make_wav_bytes(sr=44100, channels=2)
        fake_bin = self.root / "audiocpp_server"
        fake_bin.write_bytes(b"bin")
        fake_bin.chmod(0o755)

        with (
            patch.object(sfx_engine, "is_apple_silicon", return_value=True),
            patch.object(sfx_engine, "check_sfx_env_ready", return_value=False),
            patch.object(sfx_mgr, "_probe_worker_health", return_value=None),
            patch("breeze_engine.find_audiocpp_binary", return_value=fake_bin),
            patch("breeze_engine.probe_binary_version", return_value="v0.9.9-97ec890"),
            patch("breeze_engine.is_binary_at_least", return_value=True),
            patch.object(addon_mgr, "generate_stable_audio_gguf", return_value=(out_bytes, 44100)) as m_gguf,
        ):
            st = sfx_mgr.get_status(force=True)
            self.assertTrue(st["ready"])
            self.assertEqual(st["backend"], "audiocpp-gguf")
            res = sfx_mgr.generate(prompt="distant thunder", out_path=out_wav, duration=6.0)
        m_gguf.assert_called_once()
        self.assertEqual(m_gguf.call_args.kwargs["gguf_path"], f16_file)
        self.assertEqual(res["backend"], "audiocpp_server")
        self.assertTrue(out_wav.is_file())


class BeatTrackerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.mgr = beat_tracker.BeatTrackerManager(
            self.root, self.root / "work_bt", models_dir=self.root / "models"
        )

    def test_verified_onnx_manifest_hashes_and_sizes(self):
        by_id = {f["id"]: f for f in beat_tracker.BEAT_THIS_FILES}
        self.assertEqual(by_id["beat_this_final0"]["size_bytes"], 83164295)
        self.assertEqual(
            by_id["beat_this_final0"]["sha256"],
            "44405c59fe2448e89bada9b2aba865268f510a4e7643cec91023fdf92497981d",
        )
        self.assertEqual(by_id["logmel"]["size_bytes"], 4468830)
        self.assertEqual(
            by_id["logmel"]["sha256"],
            "f5afa499f5a42b05ea89a214561170cd4b76f92d67d3227f7c9833e8d79bbb43",
        )

    def test_minimal_postprocessor_50fps_120bpm_4_4_and_downbeat_snapping(self):
        # 120 BPM = 0.5s per beat = 25 frames at 50 fps; 4/4 bar = 100 frames
        total_frames = 500  # 10 seconds
        beat_logits = np.full((total_frames,), -4.0, dtype=np.float32)
        downbeat_logits = np.full((total_frames,), -4.0, dtype=np.float32)
        for idx, frame in enumerate(range(25, 450, 25)):
            beat_logits[frame] = 5.0
            if idx % 4 == 0:
                # Offset downbeat by 1 frame to verify snapping onto nearest beat
                downbeat_logits[frame + 1] = 4.5

        res = beat_tracker.postprocess_beats_minimal(beat_logits, downbeat_logits, fps=50)
        self.assertEqual(res["bpm"], 120.0)
        self.assertEqual(res["meter"], "4/4")
        self.assertGreaterEqual(len(res["beats"]), 15)
        self.assertTrue(set(res["downbeats"]).issubset(set(res["beats"])))

    def test_analyze_beats_graceful_error_when_onnxruntime_missing_and_mocked_inference(self):
        wav_22k = self.root / "click.wav"
        wav_22k.write_bytes(_make_wav_bytes(sr=22050, channels=1, duration_sec=2.0))

        # 1. Clean graceful error if onnxruntime is missing
        with patch.object(beat_tracker, "_require_onnxruntime", side_effect=RuntimeError("未安装 onnxruntime")):
            with self.assertRaisesRegex(RuntimeError, "onnxruntime"):
                self.mgr.analyze_beats(wav_22k)

        # 2. End-to-end mocked ONNX sessions (including >1500-frame chunking path)
        for fp in self.mgr.file_paths().values():
            fp.parent.mkdir(parents=True, exist_ok=True)
            fp.write_bytes(b"onnx")

        fake_logmel_inp = types.SimpleNamespace(name="audio", shape=[None])
        fake_beat_inp = types.SimpleNamespace(name="spect", shape=[1, None, 128])
        fake_logmel = Mock()
        fake_logmel.get_inputs.return_value = [fake_logmel_inp]
        # 1600 frames triggers multi-chunk stitching (>1500 frames)
        fake_logmel.run.return_value = [np.zeros((1600, 128), dtype=np.float32)]

        def fake_beat_run(_out_names, feed):
            t = feed["spect"].shape[1]
            b = np.full((1, t), -5.0, dtype=np.float32)
            db = np.full((1, t), -5.0, dtype=np.float32)
            for k in range(30, t, 30):  # 100 BPM (0.6s)
                b[0, k] = 6.0
                if (k // 30) % 3 == 1:
                    db[0, k] = 6.0
            return [b, db]

        fake_beat = Mock()
        fake_beat.get_inputs.return_value = [fake_beat_inp]
        fake_beat.run.side_effect = fake_beat_run

        fake_ort = types.SimpleNamespace(
            SessionOptions=lambda: types.SimpleNamespace(intra_op_num_threads=1),
            InferenceSession=Mock(side_effect=[fake_logmel, fake_beat]),
        )
        with patch.object(beat_tracker, "_require_onnxruntime", return_value=fake_ort):
            out = self.mgr.analyze_beats(wav_22k)
        self.assertEqual(out["bpm"], 100.0)
        self.assertEqual(out["meter"], "3/4")
        self.assertEqual(out["fps"], 50)
        self.assertGreater(len(out["beats"]), 20)
        self.assertGreaterEqual(fake_beat.run.call_count, 2)

        # Status & cancel lifecycle
        st = self.mgr.get_status()
        self.assertTrue(st["installed"])
        cancel_res = self.mgr.cancel_install()
        self.assertTrue(cancel_res["ok"])


class PackagingAndNoticesTests(unittest.TestCase):
    def test_build_sidecar_hidden_imports_and_espeakng_collect(self):
        self.assertIn("speech_addons", build_sidecar.HIDDEN_IMPORTS)
        self.assertIn("beat_tracker", build_sidecar.HIDDEN_IMPORTS)
        src = (build_sidecar.PROJECT_DIR / "scripts" / "build_sidecar.py").read_text(encoding="utf-8")
        self.assertIn("espeakng_loader", src)

    def test_requirements_and_third_party_notices(self):
        req_txt = (build_sidecar.PROJECT_DIR / "requirements.txt").read_text(encoding="utf-8")
        self.assertIn("espeakng-loader>=0.2.4", req_txt)
        notices = (build_sidecar.PROJECT_DIR / "THIRD_PARTY_NOTICES.md").read_text(encoding="utf-8")
        self.assertIn("eSpeak-ng", notices)
        self.assertIn("GPL-3.0-or-later", notices)
        self.assertIn("espeakng-loader", notices)


    def test_yue2_ftw_v2_catalog_and_single_file_load(self):
        spec = audiocpp_addons.ADDON_MAP["yue2_ftw_v2"]
        self.assertEqual(spec["family"], "yue2")
        self.assertEqual(len(spec["files"]), 1)
        self.assertEqual(spec["files"][0]["size_bytes"], 5601741024)
        self.assertEqual(
            spec["files"][0]["sha256"],
            "e4091c44e0483d77e9925ddbbedfaff0cff9393a5600c116eeba7186341fc4e0",
        )
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            mgr = audiocpp_addons.AudioCppAddonManager(
                root, root / "work", models_dir=root / "models"
            )
            gguf = mgr.addon_file_paths("yue2_ftw_v2")[0]
            gguf.parent.mkdir(parents=True, exist_ok=True)
            gguf.write_bytes(b"ftw-v2")
            captured = {}

            def fake_run(load_payload, **kwargs):
                captured.update(load_payload)
                return load_payload["id"]

            with (
                patch.object(mgr, "is_installed", side_effect=lambda aid: aid == "yue2_ftw_v2"),
                patch.object(mgr, "_resolved_backend_name", return_value="metal"),
                patch.object(audiocpp_addons, "should_use_mem_saver", return_value=False),
                patch.object(mgr, "_ensure_server_running_for_model", side_effect=fake_run),
            ):
                mid = mgr._ensure_addon_loaded("yue2_ftw_v2")
            self.assertEqual(mid, "addon-yue2-ftw-v2")
            self.assertNotIn("yue2.model_gguf", captured["session_options"])
            self.assertNotIn("yue2.vae_gguf", captured["session_options"])
            self.assertIn("yue2.mem_saver", captured["session_options"])


if __name__ == "__main__":
    unittest.main()
