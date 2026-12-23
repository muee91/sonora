"""Audio DSP, 4x oversampled mastering (via audio_mastering.py), Ear analysis, stem split, and synthesis."""

from __future__ import annotations

import hashlib
import io
import math
import os
import shutil
import subprocess
import tempfile
import uuid
import wave
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

import numpy as np

import audio_mastering
from sonora.contracts.schemas import AcousticFinding, AcousticReport, SilenceRange

DEFAULT_SAMPLE_RATE = 44100


def _atomic_write_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{uuid.uuid4().hex[:8]}.tmp")
    try:
        tmp.write_bytes(data)
        os.replace(tmp, path)
    except Exception:
        tmp.unlink(missing_ok=True)
        raise


def _db_to_lin(db: float) -> float:
    return float(10.0 ** (db / 20.0))


def _lin_to_db(val: float, floor_db: float = -96.0) -> float:
    if val <= 1e-12:
        return floor_db
    return float(max(floor_db, 20.0 * math.log10(val)))


def _is_pcm_wav_bytes(raw_bytes: bytes) -> bool:
    if len(raw_bytes) < 44 or raw_bytes[:4] != b"RIFF" or raw_bytes[8:12] != b"WAVE":
        return False
    try:
        with wave.open(io.BytesIO(raw_bytes), "rb") as wf:
            return wf.getnchannels() >= 1 and wf.getframerate() >= 8000 and wf.getsampwidth() in (1, 2, 3, 4)
    except (wave.Error, EOFError, ValueError):
        return False


def ensure_wav_bytes(raw_bytes: bytes, filename: str = "audio.wav", target_sr: int = DEFAULT_SAMPLE_RATE) -> bytes:
    """Validate PCM WAV bytes or transcode non-WAV audio via ffmpeg when available."""
    if _is_pcm_wav_bytes(raw_bytes):
        return raw_bytes
    ffmpeg_bin = os.environ.get("SONORA_FFMPEG_BIN", "").strip() or shutil.which("ffmpeg")
    if not ffmpeg_bin:
        raise ValueError(f"Unsupported audio format for '{filename}' and ffmpeg is unavailable.")
    suffix = Path(filename or "audio.bin").suffix or ".bin"
    with tempfile.TemporaryDirectory(prefix="sonora_conv_") as td:
        src = Path(td) / f"in{suffix}"
        dst = Path(td) / "out.wav"
        src.write_bytes(raw_bytes)
        proc = subprocess.run(
            [ffmpeg_bin, "-y", "-i", str(src), "-ar", str(target_sr), "-ac", "2", "-c:a", "pcm_s16le", str(dst)],
            capture_output=True,
            timeout=90,
        )
        if proc.returncode != 0 or not dst.is_file():
            err = proc.stderr.decode("utf-8", errors="ignore")[-300:]
            raise ValueError(f"Audio conversion failed for '{filename}': {err}")
        return dst.read_bytes()


def read_wav_stereo(path: Path) -> Tuple[np.ndarray, int, int, float]:
    """Read PCM WAV as float32 array shaped (frames, 2), returning (samples, sr, orig_channels, duration_s)."""
    with wave.open(str(path), "rb") as wf:
        channels = wf.getnchannels()
        sampwidth = wf.getsampwidth()
        sample_rate = wf.getframerate()
        nframes = wf.getnframes()
        raw = wf.readframes(nframes)

    if channels < 1 or sample_rate <= 0:
        raise ValueError(f"Invalid WAV parameters: ch={channels}, sr={sample_rate}")

    if sampwidth == 1:
        data = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    elif sampwidth == 2:
        data = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    elif sampwidth == 3:
        raw_u8 = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3)
        ints = (
            raw_u8[:, 0].astype(np.int32)
            | (raw_u8[:, 1].astype(np.int32) << 8)
            | (raw_u8[:, 2].astype(np.int32) << 16)
        )
        ints = np.where(ints & 0x800000, ints - 0x1000000, ints)
        data = ints.astype(np.float32) / 8388608.0
    elif sampwidth == 4:
        data = np.frombuffer(raw, dtype=np.int32).astype(np.float32) / 2147483648.0
    else:
        raise ValueError(f"Unsupported WAV sample width: {sampwidth} bytes")

    frames = len(data) // channels
    if frames == 0:
        return np.zeros((0, 2), dtype=np.float32), sample_rate, channels, 0.0
    arr = data[: frames * channels].reshape(frames, channels)
    stereo = np.repeat(arr, 2, axis=1) if channels == 1 else arr[:, :2].copy()
    return stereo.astype(np.float32, copy=False), sample_rate, channels, float(frames) / float(sample_rate)


def write_wav_float32(path: Path, samples_2d: np.ndarray, sample_rate: int = DEFAULT_SAMPLE_RATE) -> None:
    """Atomically write (frames, channels) float32 array in [-1, 1] as 16-bit PCM WAV."""
    arr = np.asarray(samples_2d, dtype=np.float32)
    if arr.ndim == 1:
        arr = arr[:, None]
    if arr.shape[1] == 1:
        arr = np.repeat(arr, 2, axis=1)
    elif arr.shape[1] > 2:
        arr = arr[:, :2]
    arr = np.nan_to_num(arr, nan=0.0, posinf=1.0, neginf=-1.0)
    pcm = (np.clip(arr, -1.0, 1.0) * 32767.0).astype("<i2")

    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(int(sample_rate))
        wf.writeframes(pcm.tobytes())
    _atomic_write_bytes(path, buf.getvalue())


def extract_waveform_peaks(samples_2d: np.ndarray, bins: int = 256) -> List[float]:
    arr = np.asarray(samples_2d, dtype=np.float32)
    if arr.size == 0 or bins <= 0:
        return [0.0] * max(bins, 0)
    mono = np.max(np.abs(arr), axis=1) if arr.ndim == 2 else np.abs(arr)
    n = len(mono)
    if n < bins:
        vals = mono[np.linspace(0, max(n - 1, 0), bins).astype(int)]
    else:
        edges = np.linspace(0, n, bins + 1, dtype=int)
        vals = np.array(
            [float(np.max(mono[edges[i] : max(edges[i + 1], edges[i] + 1)])) for i in range(bins)],
            dtype=np.float32,
        )
    peak = float(np.max(vals))
    if peak > 1e-6:
        scale = max(peak, 1.0) if peak > 0.25 else max(peak, 0.25)
        vals = np.clip(vals / scale, 0.0, 1.0)
    else:
        vals = np.zeros(bins, dtype=np.float32)
    return [round(float(v), 4) for v in vals]


def _estimate_lufs_numpy(stereo: np.ndarray, sample_rate: int) -> float:
    if stereo.size == 0:
        return -70.0
    mono = 0.5 * (stereo[:, 0] + stereo[:, 1])
    if len(mono) > 2:
        diff = np.diff(mono, prepend=mono[0])
        weighted = 0.72 * mono + 0.28 * diff * (44100.0 / max(float(sample_rate), 8000.0)) * 0.5
    else:
        weighted = mono

    block = max(int(sample_rate * 0.4), 1)
    hop = max(int(sample_rate * 0.1), 1)
    if len(weighted) < block:
        ms = float(np.mean(weighted * weighted))
        return round(max(-70.0, -0.691 + 10.0 * math.log10(max(ms, 1e-12))), 2)

    energies: List[float] = []
    for start in range(0, len(weighted) - block + 1, hop):
        seg = weighted[start : start + block]
        e = float(np.mean(seg * seg))
        if e > 1e-7:
            energies.append(e)
    if not energies:
        return -70.0
    rel_gate = (sum(energies) / len(energies)) * 0.1
    gated = [e for e in energies if e >= rel_gate] or energies
    lufs = -0.691 + 10.0 * math.log10(max(sum(gated) / len(gated), 1e-12))
    return round(float(max(-70.0, min(6.0, lufs))), 2)


def _detect_silence_ranges(stereo: np.ndarray, sample_rate: int, thresh_db: float = -48.0, min_dur_s: float = 0.6) -> List[SilenceRange]:
    if stereo.size == 0 or sample_rate <= 0:
        return []
    win = max(int(sample_rate * 0.05), 1)
    frames = len(stereo)
    mono = np.max(np.abs(stereo), axis=1)
    thresh = _db_to_lin(thresh_db)
    silent = [float(np.sqrt(np.mean(mono[s : s + win] ** 2))) < thresh for s in range(0, frames, win)]

    ranges: List[SilenceRange] = []
    run_start: Optional[int] = None
    for idx, is_sil in enumerate(silent):
        if is_sil and run_start is None:
            run_start = idx
        elif not is_sil and run_start is not None:
            s_t, e_t = run_start * 0.05, min(idx * 0.05, frames / float(sample_rate))
            if (e_t - s_t) >= min_dur_s:
                ranges.append(SilenceRange(start_s=round(s_t, 2), end_s=round(e_t, 2)))
            run_start = None
    if run_start is not None:
        s_t, e_t = run_start * 0.05, frames / float(sample_rate)
        if (e_t - s_t) >= min_dur_s:
            ranges.append(SilenceRange(start_s=round(s_t, 2), end_s=round(e_t, 2)))
    return ranges


def _spectral_ratios(stereo: np.ndarray, sample_rate: int) -> Tuple[float, float, float]:
    if len(stereo) < 64:
        return 0.33, 0.34, 0.33
    mono = 0.5 * (stereo[:, 0] + stereo[:, 1])
    max_samples = 65536
    if len(mono) > max_samples:
        step = max(len(mono) // max_samples, 1)
        mono = mono[::step][:max_samples]
        eff_sr = sample_rate / float(step)
    else:
        eff_sr = float(sample_rate)
    spec = np.abs(np.fft.rfft(mono * np.hanning(len(mono)).astype(np.float32))) ** 2
    freqs = np.fft.rfftfreq(len(mono), d=1.0 / max(eff_sr, 1.0))
    total = float(np.sum(spec))
    if total <= 1e-12:
        return 0.0, 0.0, 0.0
    low = float(np.sum(spec[freqs < 250.0])) / total
    mid = float(np.sum(spec[(freqs >= 250.0) & (freqs < 4000.0)])) / total
    high = float(np.sum(spec[freqs >= 4000.0])) / total
    return round(low, 3), round(mid, 3), round(high, 3)


def analyze_audio(path: Path, target_lufs: float = -14.0) -> AcousticReport:
    """Objective Acoustic Ear inspecting waveform dynamics, loudness, clipping, silence, and tone."""
    stereo, sr, channels, duration_s = read_wav_stereo(path)
    if stereo.size == 0:
        return AcousticReport(
            duration_s=0.0, sample_rate=sr, channels=channels, peak_dbfs=-96.0, rms_dbfs=-96.0,
            estimated_lufs=-70.0, clipping_samples=0, dc_offset=0.0, crest_factor_db=0.0,
            low_energy_ratio=0.0, mid_energy_ratio=0.0, high_energy_ratio=0.0, stereo_balance=0.0,
            silence_ranges=[], score=0,
            findings=[AcousticFinding(code="empty_audio", severity="error", message="音频为空或无有效采样。")],
        )

    abs_vals = np.abs(stereo)
    peak_dbfs = round(_lin_to_db(float(np.max(abs_vals))), 2)
    rms_dbfs = round(_lin_to_db(float(np.sqrt(np.mean(stereo * stereo)))), 2)
    est_lufs = _estimate_lufs_numpy(stereo, sr)
    clipping_samples = int(np.sum(abs_vals >= 0.999))
    dc_offset = round(float(np.mean(stereo)), 5)
    crest = round(max(0.0, peak_dbfs - rms_dbfs), 2)
    low_r, mid_r, high_r = _spectral_ratios(stereo, sr)

    l_rms = float(np.sqrt(np.mean(stereo[:, 0] ** 2)))
    r_rms = float(np.sqrt(np.mean(stereo[:, 1] ** 2)))
    stereo_balance = round((r_rms - l_rms) / (l_rms + r_rms), 3) if (l_rms + r_rms) > 1e-6 else 0.0
    silence_ranges = _detect_silence_ranges(stereo, sr)

    findings: List[AcousticFinding] = []
    score = 100
    if clipping_samples > 0:
        sev = "error" if (clipping_samples / float(stereo.size)) > 0.002 or clipping_samples >= 64 else "warn"
        score -= 22 if sev == "error" else 10
        findings.append(AcousticFinding(
            code="clipping", severity=sev,
            message=f"检测到 {clipping_samples} 个削波采样（峰值 {peak_dbfs:.1f} dBFS），建议响度与过采样软限幅规整。",
            start_s=0.0, end_s=round(duration_s, 2), suggested_action="loudness_master",
        ))

    lufs_delta = est_lufs - target_lufs
    if abs(lufs_delta) > 3.0:
        sev = "warn" if abs(lufs_delta) <= 8.0 else "error"
        score -= 18 if sev == "error" else 10
        direction = "偏小" if lufs_delta < 0 else "偏大"
        findings.append(AcousticFinding(
            code="loudness_off_target", severity=sev,
            message=f"响度 {est_lufs:.1f} LUFS 相对目标 {target_lufs:.1f} LUFS {direction}（偏差 {lufs_delta:+.1f} dB）。",
            start_s=0.0, end_s=round(duration_s, 2), suggested_action="loudness_master",
        ))

    if abs(dc_offset) > 0.01:
        score -= 6
        findings.append(AcousticFinding(
            code="dc_offset", severity="info",
            message=f"检测到直流偏置（{dc_offset:+.4f}），母带处理将自动移除。",
            suggested_action="loudness_master",
        ))

    if low_r > 0.65:
        score -= 8
        findings.append(AcousticFinding(
            code="low_end_mud", severity="warn",
            message=f"低频能量占比偏高（{low_r * 100:.0f}%），听感可能浑浊，建议隔离提亮。",
            suggested_action="isolate",
        ))

    for sil in silence_ranges[:3]:
        if (sil.end_s - sil.start_s) >= 1.2:
            score -= 6
            findings.append(AcousticFinding(
                code="dead_air", severity="info",
                message=f"在 {sil.start_s:.1f}s – {sil.end_s:.1f}s 检测到较长静音空档，可铺设氛围音效或补录。",
                start_s=sil.start_s, end_s=sil.end_s, suggested_action="sfx_bed",
            ))

    if crest < 3.5 and rms_dbfs > -16.0:
        score -= 8
        findings.append(AcousticFinding(
            code="over_compressed", severity="info",
            message=f"动态范围较窄（Crest {crest:.1f} dB），建议降低压缩或重绘动态。",
        ))

    return AcousticReport(
        duration_s=round(duration_s, 3), sample_rate=sr, channels=channels,
        peak_dbfs=peak_dbfs, rms_dbfs=rms_dbfs, estimated_lufs=est_lufs,
        clipping_samples=clipping_samples, dc_offset=dc_offset, crest_factor_db=crest,
        low_energy_ratio=low_r, mid_energy_ratio=mid_r, high_energy_ratio=high_r,
        stereo_balance=stereo_balance, silence_ranges=silence_ranges,
        score=max(0, min(100, int(score))), findings=findings,
    )


def normalize_loudness_array(
    stereo: np.ndarray,
    sample_rate: int,
    target_lufs: float = -14.0,
    peak_ceiling_db: float = -1.0,
) -> np.ndarray:
    """Remove DC offset, match target LUFS, and apply 4x oversampled sinc soft-clipper."""
    if stereo.size == 0:
        return stereo
    out = stereo.astype(np.float32, copy=True)
    out -= np.mean(out, axis=0, keepdims=True)
    cur_lufs = _estimate_lufs_numpy(out, sample_rate)
    if cur_lufs <= -68.0:
        return out
    gain_db = max(-18.0, min(22.0, target_lufs - cur_lufs))
    out *= _db_to_lin(gain_db)
    # Use Sonora's genuine 4x oversampled Hann-windowed sinc soft-clipper from audio_mastering.py!
    out = audio_mastering.oversampled_soft_clip(out, threshold_db=peak_ceiling_db, knee_db=peak_ceiling_db - 2.0)
    ceiling = _db_to_lin(peak_ceiling_db)
    out = np.clip(out, -ceiling, ceiling)
    after = _estimate_lufs_numpy(out, sample_rate)
    if abs(after - target_lufs) > 0.9 and after > -68.0:
        corr = max(-4.0, min(6.0, target_lufs - after))
        out = audio_mastering.oversampled_soft_clip(
            out * _db_to_lin(corr), threshold_db=peak_ceiling_db, knee_db=peak_ceiling_db - 2.0
        )
        out = np.clip(out, -ceiling, ceiling)
    return out.astype(np.float32, copy=False)


def normalize_loudness_wav(
    src_path: Path,
    dst_path: Path,
    target_lufs: float = -14.0,
    peak_ceiling_db: float = -1.0,
    guard_tail: bool = False,
) -> None:
    stereo, sr, _ch, _dur = read_wav_stereo(src_path)
    out = normalize_loudness_array(stereo, sr, target_lufs=target_lufs, peak_ceiling_db=peak_ceiling_db)
    write_wav_float32(dst_path, out, sr)
    if guard_tail:
        try:
            audio_mastering.detect_and_guard_song_tail(dst_path)
        except Exception:
            pass


def _resample_linear(stereo: np.ndarray, target_frames: int) -> np.ndarray:
    if len(stereo) == target_frames or target_frames <= 0:
        return stereo[: max(target_frames, 0)]
    if len(stereo) == 0:
        return np.zeros((target_frames, 2), dtype=np.float32)
    x_old = np.linspace(0.0, 1.0, len(stereo), endpoint=True)
    x_new = np.linspace(0.0, 1.0, target_frames, endpoint=True)
    return np.stack([np.interp(x_new, x_old, stereo[:, 0]), np.interp(x_new, x_old, stereo[:, 1])], axis=1).astype(np.float32)


def resample_rate(stereo: np.ndarray, src_sr: int, dst_sr: int) -> np.ndarray:
    if src_sr == dst_sr or len(stereo) == 0:
        return stereo
    return _resample_linear(stereo, max(1, int(round(len(stereo) * (float(dst_sr) / float(src_sr))))))


def splice_region_crossfade(
    base_path: Path,
    replacement_path: Path,
    start_s: float,
    end_s: float,
    dst_path: Path,
    fade_ms: float = 35.0,
) -> None:
    base, sr, _ch, _dur = read_wav_stereo(base_path)
    rep, rep_sr, _rch, _rdur = read_wav_stereo(replacement_path)
    if rep_sr != sr:
        rep = resample_rate(rep, rep_sr, sr)
    s_idx = max(0, min(len(base), int(round(start_s * sr))))
    e_idx = max(s_idx + 1, min(len(base), int(round(end_s * sr))))
    seg_len = e_idx - s_idx
    if len(rep) != seg_len:
        rep = _resample_linear(rep, seg_len)

    out = base.copy()
    fade = min(int(sr * (fade_ms / 1000.0)), seg_len // 3)
    if fade >= 2:
        t = np.linspace(0.0, math.pi * 0.5, fade, dtype=np.float32)[:, None]
        w_in, w_out = np.sin(t), np.cos(t)
        rep[:fade] = base[s_idx : s_idx + fade] * w_out + rep[:fade] * w_in
        rep[-fade:] = rep[-fade:] * w_out + base[e_idx - fade : e_idx] * w_in
    out[s_idx:e_idx] = rep
    write_wav_float32(dst_path, out, sr)


def _apply_hpf(stereo: np.ndarray, sample_rate: int, cutoff_hz: float) -> np.ndarray:
    if len(stereo) < 8:
        return stereo
    freqs = np.fft.rfftfreq(len(stereo), d=1.0 / float(sample_rate))
    gain = (1.0 / np.sqrt(1.0 + (cutoff_hz / np.maximum(freqs, 1e-3)) ** 4)).astype(np.float32)
    out = np.zeros_like(stereo)
    for ch in range(2):
        out[:, ch] = np.fft.irfft(np.fft.rfft(stereo[:, ch]) * gain, n=len(stereo)).astype(np.float32)
    return out


def _apply_tilt_eq(stereo: np.ndarray, sample_rate: int, low_db: float, mid_db: float, high_db: float) -> np.ndarray:
    if len(stereo) < 8:
        return stereo
    freqs = np.fft.rfftfreq(len(stereo), d=1.0 / float(sample_rate))
    low_w = np.exp(-((freqs / 240.0) ** 2))
    high_w = 1.0 - np.exp(-((freqs / 3600.0) ** 2))
    mid_w = np.clip(1.0 - low_w - high_w, 0.0, 1.0)
    curve = (low_w * _db_to_lin(low_db) + mid_w * _db_to_lin(mid_db) + high_w * _db_to_lin(high_db)).astype(np.float32)
    out = np.zeros_like(stereo)
    for ch in range(2):
        out[:, ch] = np.fft.irfft(np.fft.rfft(stereo[:, ch]) * curve, n=len(stereo)).astype(np.float32)
    return out


def _generate_rain_bed(frames: int, sample_rate: int, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    bed = np.stack([rng.standard_normal(frames).astype(np.float32), rng.standard_normal(frames).astype(np.float32)], axis=1)
    freqs = np.fft.rfftfreq(frames, d=1.0 / float(sample_rate))
    bp = ((1.0 / np.sqrt(1.0 + (260.0 / np.maximum(freqs, 1.0)) ** 2)) * np.exp(-((freqs / 4200.0) ** 2))).astype(np.float32)
    for ch in range(2):
        bed[:, ch] = np.fft.irfft(np.fft.rfft(bed[:, ch]) * bp, n=frames).astype(np.float32)
    t = np.linspace(0.0, frames / float(sample_rate), frames, dtype=np.float32)
    bed *= (0.75 + 0.25 * np.sin(2.0 * math.pi * 0.17 * t))[:, None]
    peak = float(np.max(np.abs(bed)))
    return (bed / peak * 0.14) if peak > 1e-6 else bed


def separate_stems_dsp(src_path: Path, vocal_dst: Path, backing_dst: Path) -> None:
    """Clean mid-band vocal / side+low backing stem split fallback when BS-RoFormer isn't installed."""
    stereo, sr, _ch, _dur = read_wav_stereo(src_path)
    if stereo.size == 0:
        write_wav_float32(vocal_dst, stereo, sr)
        write_wav_float32(backing_dst, stereo, sr)
        return
    mid = 0.5 * (stereo[:, 0] + stereo[:, 1])
    side = 0.5 * (stereo[:, 0] - stereo[:, 1])
    freqs = np.fft.rfftfreq(len(stereo), d=1.0 / float(sr))
    vocal_band = ((1.0 / np.sqrt(1.0 + (180.0 / np.maximum(freqs, 1.0)) ** 4)) * np.exp(-((freqs / 5500.0) ** 2))).astype(np.float32)
    mid_spec = np.fft.rfft(mid)
    vocal_mono = np.fft.irfft(mid_spec * vocal_band, n=len(stereo)).astype(np.float32)
    vocal = np.stack([vocal_mono, vocal_mono], axis=1)
    backing_mid = mid - vocal_mono
    backing = np.stack([backing_mid + side, backing_mid - side], axis=1)
    write_wav_float32(vocal_dst, normalize_loudness_array(vocal, sr, target_lufs=-14.0), sr)
    write_wav_float32(backing_dst, normalize_loudness_array(backing, sr, target_lufs=-14.0), sr)


def transform_region_dsp(
    src_path: Path,
    start_s: float,
    end_s: float,
    action: str,
    params: Optional[Dict[str, Any]],
    dst_path: Path,
    target_lufs: float = -14.0,
) -> None:
    opts = dict(params or {})
    stereo, sr, _ch, dur = read_wav_stereo(src_path)
    s_idx = max(0, min(len(stereo), int(round(start_s * sr))))
    e_idx = max(s_idx + 1, min(len(stereo), int(round(end_s * sr))))
    seg = stereo[s_idx:e_idx].copy()
    if seg.size == 0:
        write_wav_float32(dst_path, stereo, sr)
        return

    seed = int(opts.get("seed") or int(hashlib.sha256(f"{action}:{start_s}:{end_s}".encode()).hexdigest()[:8], 16))
    t = np.arange(len(seg), dtype=np.float32) / float(sr)

    if action == "loudness_master":
        processed = normalize_loudness_array(seg, sr, target_lufs=float(opts.get("target_lufs", target_lufs)))
    elif action == "isolate":
        mid = 0.5 * (seg[:, 0] + seg[:, 1])
        side = 0.5 * (seg[:, 0] - seg[:, 1]) * 0.18
        focused = _apply_hpf(np.stack([mid + side, mid - side], axis=1), sr, 120.0)
        processed = normalize_loudness_array(_apply_tilt_eq(focused, sr, -3.5, 2.5, 1.5), sr, target_lufs=target_lufs)
    elif action == "sfx_bed":
        bed = _generate_rain_bed(len(seg), sr, seed=seed)
        env_fade = min(int(sr * 0.25), len(seg) // 4)
        if env_fade > 2:
            ramp = np.linspace(0.0, 1.0, env_fade, dtype=np.float32)[:, None]
            bed[:env_fade] *= ramp
            bed[-env_fade:] *= ramp[::-1]
        processed = seg + bed * float(opts.get("bed_level", 0.55))
    elif action in ("variation", "repaint"):
        delay_samp = max(1, int(sr * (9.0 + (seed % 7)) / 1000.0))
        lfo = np.sin(2.0 * math.pi * 0.45 * t) * (sr * 0.0025)
        idx = np.clip(np.arange(len(seg)) - delay_samp + lfo, 0, len(seg) - 1).astype(int)
        wet = np.stack([seg[idx, 1], seg[idx, 0]], axis=1)
        processed = _apply_tilt_eq(np.tanh((seg * 0.82 + wet * 0.34) * 1.15) * 0.92, sr, 1.2, -0.4, 1.8)
        processed = normalize_loudness_array(processed, sr, target_lufs=target_lufs)
    elif action in ("adr_patch", "lyric_fix"):
        processed = normalize_loudness_array(_apply_tilt_eq(_apply_hpf(seg, sr, 95.0), sr, -2.0, 3.0, 2.0), sr, target_lufs=target_lufs)
    elif action == "voice_convert":
        processed = normalize_loudness_array(np.tanh(_apply_tilt_eq(seg, sr, -1.5, 2.2, 3.5) * 1.1) * 0.94, sr, target_lufs=target_lufs)
    else:
        processed = seg

    with tempfile.TemporaryDirectory(prefix="sonora_reg_") as td:
        rep_path = Path(td) / "rep.wav"
        write_wav_float32(rep_path, processed, sr)
        splice_region_crossfade(src_path, rep_path, start_s, min(end_s, dur), dst_path, fade_ms=35.0)


def mixdown_tracks(
    track_specs: Sequence[Dict[str, Any]],
    dst_path: Path,
    sample_rate: int = DEFAULT_SAMPLE_RATE,
    target_lufs: float = -9.5,
) -> float:
    has_solo = any(bool(t.get("solo")) for t in track_specs)
    active_tracks = [t for t in track_specs if (bool(t.get("solo")) if has_solo else not bool(t.get("muted")))]

    max_end_s = 0.0
    loaded_clips: List[Tuple[np.ndarray, int, float, float]] = []
    for tr in active_tracks:
        gain_lin = _db_to_lin(float(tr.get("gain_db", 0.0)))
        pan = max(-1.0, min(1.0, float(tr.get("pan", 0.0))))
        angle = (pan + 1.0) * math.pi * 0.25
        g_l = gain_lin * math.cos(angle) * math.sqrt(2.0)
        g_r = gain_lin * math.sin(angle) * math.sqrt(2.0)
        for clip in tr.get("clips") or []:
            c_path = clip.get("path")
            if not c_path or not Path(c_path).is_file():
                continue
            stereo, sr, _ch, dur = read_wav_stereo(Path(c_path))
            if sr != sample_rate:
                stereo = resample_rate(stereo, sr, sample_rate)
            start_s = max(0.0, float(clip.get("start_s", 0.0)))
            max_end_s = max(max_end_s, start_s + dur)
            loaded_clips.append((stereo, int(round(start_s * sample_rate)), g_l, g_r))

    if not loaded_clips or max_end_s <= 0.0:
        write_wav_float32(dst_path, np.zeros((sample_rate, 2), dtype=np.float32), sample_rate)
        return 1.0

    total_frames = max(1, int(math.ceil(max_end_s * sample_rate)))
    bus = np.zeros((total_frames, 2), dtype=np.float32)
    for stereo, offset, g_l, g_r in loaded_clips:
        end = min(total_frames, offset + len(stereo))
        n = end - offset
        if n > 0:
            bus[offset:end, 0] += stereo[:n, 0] * g_l
            bus[offset:end, 1] += stereo[:n, 1] * g_r

    mastered = normalize_loudness_array(bus, sample_rate, target_lufs=target_lufs, peak_ceiling_db=-1.0)
    write_wav_float32(dst_path, mastered, sample_rate)
    try:
        audio_mastering.detect_and_guard_song_tail(dst_path)
    except Exception:
        pass
    return round(total_frames / float(sample_rate), 3)


def synthesize_idea_wav(
    prompt: str,
    role: str = "music",
    duration_s: float = 8.0,
    seed: Optional[int] = None,
    dst_path: Optional[Path] = None,
    sample_rate: int = DEFAULT_SAMPLE_RATE,
) -> np.ndarray:
    """Pleasant harmonic synthesis fallback when no local neural weights are installed."""
    dur = max(1.0, min(120.0, float(duration_s)))
    frames = int(round(dur * sample_rate))
    eff_seed = seed if seed is not None else int(hashlib.sha256(f"{role}:{prompt}".encode()).hexdigest()[:8], 16)
    rng = np.random.default_rng(eff_seed)
    t = np.arange(frames, dtype=np.float32) / float(sample_rate)

    if role == "sfx":
        out = _generate_rain_bed(frames, sample_rate, eff_seed) * 2.1
        for _ in range(max(3, int(dur * 0.9))):
            pos = int(rng.uniform(0.15, max(0.2, dur - 0.8)) * sample_rate)
            f0 = float(rng.choice([392.0, 440.0, 523.25, 587.33, 659.25]))
            drop_len = min(int(sample_rate * 0.9), frames - pos)
            if drop_len > 16:
                dt = np.arange(drop_len, dtype=np.float32) / float(sample_rate)
                tone = np.sin(2.0 * math.pi * f0 * dt) * np.exp(-dt * 4.5) * 0.08
                pan = float(rng.uniform(0.25, 0.75))
                out[pos : pos + drop_len, 0] += tone * pan
                out[pos : pos + drop_len, 1] += tone * (1.0 - pan)
        out = normalize_loudness_array(out, sample_rate, target_lufs=-18.0)
    elif role in ("vocal", "voice", "adr"):
        base_f = float(rng.choice([196.0, 220.0, 246.94, 261.63]))
        out = np.zeros((frames, 2), dtype=np.float32)
        syllables = max(4, int(dur * 2.6))
        seg_len = frames // syllables
        pentatonic = [1.0, 1.122, 1.26, 1.498, 1.682]
        for i in range(syllables):
            s = i * seg_len
            e = min(frames, s + int(seg_len * 0.82))
            if e - s < 32:
                continue
            dt = np.arange(e - s, dtype=np.float32) / float(sample_rate)
            pitch = base_f * float(rng.choice(pentatonic)) * (1.0 + 0.015 * np.sin(2.0 * math.pi * 5.2 * dt))
            phase = 2.0 * math.pi * np.cumsum(pitch) / float(sample_rate)
            env = np.maximum(0.0, np.sin(np.linspace(0.0, math.pi, e - s, dtype=np.float32))) ** 0.7
            sig = (0.55 * np.sin(phase) + 0.25 * np.sin(2.0 * phase) + 0.10 * np.sin(3.0 * phase)) * env * 0.35
            out[s:e, 0] += sig
            out[s:e, 1] += sig
        out = normalize_loudness_array(_apply_tilt_eq(out, sample_rate, -1.5, 2.5, 0.5), sample_rate, target_lufs=-14.0)
    else:
        chords = [
            [174.61, 220.00, 261.63, 329.63],
            [164.81, 196.00, 246.94, 293.66],
            [146.83, 174.61, 220.00, 261.63],
            [130.81, 164.81, 196.00, 246.94],
        ]
        shift = float(rng.choice([1.0, 1.06, 0.94, 1.12]))
        chord_dur = max(1.5, dur / 4.0)
        left, right = np.zeros(frames, dtype=np.float32), np.zeros(frames, dtype=np.float32)
        for idx, notes in enumerate(chords):
            sf = int(idx * chord_dur * sample_rate)
            ef = frames if idx == 3 else min(frames, int((idx + 1) * chord_dur * sample_rate))
            if ef <= sf:
                continue
            dt = np.arange(ef - sf, dtype=np.float32) / float(sample_rate)
            env = np.minimum(1.0, dt / 0.25) * np.minimum(1.0, (dt[-1] - dt + 1e-4) / 0.35)
            pad_l, pad_r = np.zeros_like(dt), np.zeros_like(dt)
            for n_i, freq in enumerate(notes):
                f = freq * shift
                det = 0.003 * (n_i - 1.5)
                pad_l += np.sin(2.0 * math.pi * f * (1.0 - det) * dt) + 0.18 * np.sin(4.0 * math.pi * f * dt)
                pad_r += np.sin(2.0 * math.pi * f * (1.0 + det) * dt) + 0.18 * np.sin(4.0 * math.pi * f * dt)
            bell = np.sin(2.0 * math.pi * notes[-1] * 2.0 * shift * dt) * np.exp(-dt * 2.2) * 0.16
            left[sf:ef] += (pad_l * 0.14 + bell) * env
            right[sf:ef] += (pad_r * 0.14 + bell * 0.9) * env
        pulse = 0.86 + 0.14 * np.sin(2.0 * math.pi * 1.5 * t)
        out = normalize_loudness_array(
            _apply_tilt_eq(np.stack([left * pulse, right * pulse], axis=1), sample_rate, 1.5, 0.0, -2.5),
            sample_rate,
            target_lufs=-12.0,
        )

    fade = min(int(sample_rate * 0.04), frames // 6)
    if fade >= 2:
        ramp = np.linspace(0.0, 1.0, fade, dtype=np.float32)[:, None]
        out[:fade] *= ramp
        out[-fade:] *= ramp[::-1]

    if dst_path is not None:
        write_wav_float32(dst_path, out, sample_rate)
    return out
