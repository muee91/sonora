"""Physical DSP regression tests for the 6 song anti-glitch / anti-aliasing fixes."""

import io
import math
import tempfile
import unittest
import wave
from pathlib import Path

import numpy as np

import audio_mastering
import flash_native
import server


def _decode_wav_float(data: bytes) -> tuple[np.ndarray, int, int]:
    with wave.open(io.BytesIO(data), "rb") as wf:
        nch = wf.getnchannels()
        sw = wf.getsampwidth()
        sr = wf.getframerate()
        raw = wf.readframes(wf.getnframes())
    if sw == 2:
        arr = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    elif sw == 3:
        u8 = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3)
        pad = np.zeros((len(u8), 4), dtype=np.uint8)
        pad[:, 1:4] = u8
        arr = (pad.view("<i4") >> 8).astype(np.float32) / 8388608.0
    else:
        raise AssertionError(f"Unexpected sample width: {sw}")
    return arr.reshape(-1, nch), sr, sw


def _write_wav_24(path: Path, audio: np.ndarray, sr: int = 48000) -> None:
    audio_mastering._write_wav_float32_atomic(path, audio.astype(np.float32), sr, audio.shape[1], 3)


class SongDspHardeningTests(unittest.TestCase):
    def test_write_soft_clipped_wav_eliminates_18khz_aliasing(self):
        sr = 48000
        t = np.arange(sr, dtype=np.float32) / sr
        hot = np.column_stack([1.6 * np.sin(2 * math.pi * 10000.0 * t)] * 2).astype("<f4")
        with tempfile.TemporaryDirectory() as td:
            src = Path(td) / "audio.f32"
            hot.tofile(src)
            out_buf = io.BytesIO()
            flash_native.write_soft_clipped_wav(src, out_buf)
            decoded, out_sr, sw = _decode_wav_float(out_buf.getvalue())

        self.assertEqual(out_sr, sr)
        self.assertEqual(sw, 3)
        peak = float(np.max(np.abs(decoded)))
        self.assertLessEqual(peak, 0.985)
        self.assertGreater(peak, 0.95)

        win = np.hanning(len(decoded))
        spec = np.abs(np.fft.rfft(decoded[:, 0] * win))
        freqs = np.fft.rfftfreq(len(decoded), 1.0 / sr)
        f_fund = spec[int(np.argmin(np.abs(freqs - 10000.0)))]
        f_alias = spec[int(np.argmin(np.abs(freqs - 18000.0)))]
        alias_db = 20.0 * math.log10((f_alias + 1e-12) / (f_fund + 1e-12))
        self.assertLess(alias_db, -60.0, f"Expected linear zero-aliasing export, got {alias_db:.1f} dB at 18 kHz")

    def test_write_edit_wav_passthrough_and_hot_4x_soft_clip(self):
        sr = 48000
        t = np.arange(sr, dtype=np.float32) / sr
        with tempfile.TemporaryDirectory() as td:
            # 1. Below 1.0 passes cleanly without attenuation
            clean = np.column_stack([0.6 * np.sin(2 * math.pi * 1000.0 * t)] * 2).astype("<f4")
            src_clean = Path(td) / "clean.f32"
            clean.tofile(src_clean)
            buf_clean = io.BytesIO()
            flash_native.write_edit_wav(src_clean, buf_clean)
            dec_clean, _, sw_clean = _decode_wav_float(buf_clean.getvalue())
            self.assertEqual(sw_clean, 3)
            self.assertLess(float(np.max(np.abs(dec_clean - clean))), 1e-5)

            # 2. Hot 10 kHz > 1.0 uses 4x oversampled soft clip (far lower aliasing than 1x hard clip)
            hot = np.column_stack([1.4 * np.sin(2 * math.pi * 10000.0 * t)] * 2).astype("<f4")
            src_hot = Path(td) / "hot.f32"
            hot.tofile(src_hot)
            buf_hot = io.BytesIO()
            flash_native.write_edit_wav(src_hot, buf_hot)
            dec_hot, _, _ = _decode_wav_float(buf_hot.getvalue())
            self.assertLessEqual(float(np.max(np.abs(dec_hot))), 1.0)
            spec = np.abs(np.fft.rfft(dec_hot[:, 0] * np.hanning(len(dec_hot))))
            freqs = np.fft.rfftfreq(len(dec_hot), 1.0 / sr)
            alias_db = 20.0 * math.log10(
                (spec[int(np.argmin(np.abs(freqs - 18000.0)))] + 1e-12)
                / (spec[int(np.argmin(np.abs(freqs - 10000.0)))] + 1e-12)
            )
            self.assertLess(alias_db, -28.0, f"Expected 4x oversampled alias suppression, got {alias_db:.1f} dB")

    def test_normalize_wav_loudness_stage2_keeps_true_peak_under_limit(self):
        sr = 48000
        t = np.arange(sr * 2, dtype=np.float32) / sr
        rng = np.random.default_rng(42)
        sig = (
            0.25 * np.sin(2 * math.pi * 440.0 * t)
            + 0.25 * np.sin(2 * math.pi * 3100.0 * t)
            + 0.2 * rng.standard_normal(len(t)).astype(np.float32)
        )
        sig = np.clip(sig, -0.95, 0.95)
        audio = np.column_stack([sig, sig])
        with tempfile.TemporaryDirectory() as td:
            wav_p = Path(td) / "dense_song.wav"
            _write_wav_24(wav_p, audio, sr=sr)
            gain = server.normalize_wav_loudness(
                wav_p,
                target_lufs=server.SONG_TARGET_LUFS,
                limit_db=server.SONG_LIMIT_DB,
                deess=True,
            )
            self.assertIsNotNone(gain)
            metrics = server._measure_wav_loudness_metrics(wav_p, target_lufs=server.SONG_TARGET_LUFS)
            self.assertIsNotNone(metrics)
            _lufs, tp = metrics
            self.assertIsNotNone(tp)
            self.assertLessEqual(tp, server.SONG_LIMIT_DB, f"Expected TP <= {server.SONG_LIMIT_DB}, got {tp}")

    def test_oversampled_soft_clip_reflect_padding_no_edge_overshoot(self):
        sr = 48000
        t = np.arange(sr, dtype=np.float32) / sr
        x = 0.5 * np.sin(2 * math.pi * 1000.0 * t + 1.2)
        y = audio_mastering.oversampled_soft_clip(x)
        self.assertLessEqual(float(np.max(np.abs(y[:20]))), 0.505)
        self.assertLessEqual(float(np.max(np.abs(y[-20:]))), 0.505)

    def test_splice_vocal_patch_pcm_48k_24bit_zero_hard_clip(self):
        sr = 48000
        t = np.arange(sr * 2, dtype=np.float32) / sr
        orig = np.column_stack([0.85 * np.sin(2 * math.pi * 320.0 * t)] * 2)
        # Quiet patch with one sharp peak so RMS gain hits ~2.2x cap without int16 hard clipping
        patch_sig = 0.15 * np.sin(2 * math.pi * 330.0 * t[:sr])
        patch_sig[12000:12060] = 0.65 * np.sin(2 * math.pi * 2400.0 * t[:60])
        patch = np.column_stack([patch_sig, patch_sig])

        with tempfile.TemporaryDirectory() as td:
            orig_p = Path(td) / "orig.wav"
            patch_p = Path(td) / "patch.wav"
            out_p = Path(td) / "out.wav"
            _write_wav_24(orig_p, orig, sr=sr)
            _write_wav_24(patch_p, patch, sr=sr)
            server._splice_vocal_patch_pcm(orig_p, patch_p, 0.5, 1.5, out_p)
            decoded, out_sr, sw = _decode_wav_float(out_p.read_bytes())

        self.assertEqual(out_sr, 48000)
        self.assertEqual(sw, 3)
        self.assertEqual(int(np.sum(np.abs(decoded) >= 0.999)), 0)


if __name__ == "__main__":
    unittest.main()
