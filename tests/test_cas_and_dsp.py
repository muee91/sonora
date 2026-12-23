"""Tests for Sonora Content-Addressed Media Store (CAS), 4x oversampled mastering, stem split, and Acoustic Ear."""

from __future__ import annotations

import math
import tempfile
import unittest
from pathlib import Path

import numpy as np

from sonora.media.cas import ContentAddressedMediaStore, is_valid_asset_id
from sonora.media.dsp import (
    analyze_audio,
    extract_waveform_peaks,
    mixdown_tracks,
    normalize_loudness_wav,
    read_wav_stereo,
    separate_stems_dsp,
    splice_region_crossfade,
    synthesize_idea_wav,
    write_wav_float32,
)


def _make_sine_wav(path: Path, freq: float = 440.0, dur: float = 2.0, amp: float = 0.2, sr: int = 44100) -> Path:
    t = np.arange(int(dur * sr), dtype=np.float32) / float(sr)
    sig = (np.sin(2.0 * math.pi * freq * t) * amp)[:, None]
    write_wav_float32(path, np.repeat(sig, 2, axis=1), sr)
    return path


class TestCasAndDsp(unittest.TestCase):
    def test_cas_deduplication_peaks_and_path_security(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            cas = ContentAddressedMediaStore(root / "cas")
            src = _make_sine_wav(root / "tone.wav", dur=1.5, amp=0.3)

            first = cas.ingest_file(src, filename="tone.wav")
            second = cas.ingest_file(src, filename="copy.wav")
            self.assertTrue(is_valid_asset_id(first["asset_id"]))
            self.assertEqual(first["asset_id"], second["asset_id"])
            self.assertFalse(first["deduplicated"])
            self.assertTrue(second["deduplicated"])
            self.assertEqual(len(cas.get_peaks(first["asset_id"])), 256)

            for bad_id in ("../secret", "abc", "Z" * 64, "a" * 63):
                with self.assertRaises(ValueError):
                    cas.resolve_blob_path(bad_id)

    def test_cas_reference_counted_gc_soft_trash(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            cas = ContentAddressedMediaStore(root / "cas")
            a = cas.ingest_file(_make_sine_wav(root / "a.wav", freq=220.0))
            b = cas.ingest_file(_make_sine_wav(root / "b.wav", freq=330.0))

            dry = cas.garbage_collect({a["asset_id"]}, dry_run=True)
            self.assertEqual((dry.scanned, dry.referenced, dry.orphan_count), (2, 1, 1))
            self.assertTrue(cas.has_blob(b["asset_id"]))

            real = cas.garbage_collect({a["asset_id"]}, dry_run=False)
            self.assertEqual(real.orphan_count, 1)
            self.assertTrue(cas.has_blob(a["asset_id"]))
            self.assertFalse(cas.has_blob(b["asset_id"]))
            self.assertEqual(len(list(cas.trash_dir.rglob(f"{b['asset_id']}.wav"))), 1)

    def test_4x_mastering_crossfade_stems_mixdown_and_ear(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            quiet = _make_sine_wav(root / "quiet.wav", freq=260.0, dur=2.5, amp=0.02)
            norm = root / "norm.wav"
            normalize_loudness_wav(quiet, norm, target_lufs=-14.0, guard_tail=True)
            rep_q = analyze_audio(quiet, target_lufs=-14.0)
            rep_n = analyze_audio(norm, target_lufs=-14.0)
            self.assertGreater(rep_n.estimated_lufs, rep_q.estimated_lufs + 5.0)
            self.assertLessEqual(rep_n.peak_dbfs, -0.5)

            # Ear catches clipping & dead air
            bad_wav = root / "bad.wav"
            sr = 44100
            buf = np.zeros((sr * 3, 2), dtype=np.float32)
            buf[:sr, :] = 1.0
            write_wav_float32(bad_wav, buf, sr)
            rep_bad = analyze_audio(bad_wav, target_lufs=-14.0)
            self.assertIn("clipping", {f.code for f in rep_bad.findings})
            self.assertIn("dead_air", {f.code for f in rep_bad.findings})

            # Stem split produces valid Vocal + Backing WAVs
            v_out, b_out = root / "v.wav", root / "b.wav"
            separate_stems_dsp(norm, v_out, b_out)
            self.assertTrue(v_out.is_file() and b_out.is_file())
            self.assertAlmostEqual(read_wav_stereo(v_out)[3], 2.5, places=1)

            # Crossfade splice preserves total duration
            rep_src = _make_sine_wav(root / "rep.wav", freq=520.0, dur=1.0, amp=0.25)
            spliced = root / "spliced.wav"
            splice_region_crossfade(norm, rep_src, 0.5, 1.5, spliced, fade_ms=30.0)
            arr, out_sr, _ch, dur = read_wav_stereo(spliced)
            self.assertAlmostEqual(dur, 2.5, places=2)
            self.assertEqual(len(extract_waveform_peaks(arr, bins=256)), 256)
            self.assertEqual(out_sr, 44100)

            # Mixdown respects solo
            mix = root / "mix.wav"
            mix_dur = mixdown_tracks(
                [
                    {"gain_db": 0.0, "pan": 0.0, "muted": False, "solo": True, "clips": [{"path": norm, "start_s": 0.0}]},
                    {"gain_db": -6.0, "pan": 0.2, "muted": False, "solo": False, "clips": [{"path": rep_src, "start_s": 3.0}]},
                ],
                mix,
                target_lufs=-9.5,
            )
            self.assertAlmostEqual(mix_dur, 2.5, places=1)

            for role in ("music", "vocal", "sfx"):
                p = root / f"idea_{role}.wav"
                synthesize_idea_wav(f"test {role}", role=role, duration_s=2.0, seed=42, dst_path=p)
                r = analyze_audio(p)
                self.assertGreater(r.rms_dbfs, -45.0)
                self.assertEqual(r.clipping_samples, 0)
