"""Pure-NumPy audio mastering, tail hard-cut guard, and prompt marker sanitization.

Zero external DSP dependencies beyond NumPy + Python stdlib `wave`.
Implements:
- 4x oversampled Hann-windowed sinc exponential-knee soft-clip mastering
  (threshold -1.0 dBFS, knee -3.0 dBFS, chunked with filter context overlap).
- Song tail energy detection (final 50 ms RMS > -32 dBFS / 0.025, aligned with
  native_audio.soften_abrupt_tail & audit_health.py) with smooth half-cosine
  fade-out guard.
- Unicode bidi/control character stripping & model marker (`<think>`, `<|...|>`) guard.
"""

from __future__ import annotations

import logging
import math
import os
from pathlib import Path
import re
from typing import Optional, Tuple
import uuid
import wave

import numpy as np

logger = logging.getLogger("sonora.mastering")

_BIDI_AND_CTRL_RE = re.compile(
    r"[\u200e\u200f\u202a-\u202e\u2066-\u2069\u061c\u200b-\u200d\ufeff]"
    r"|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]"
)
_MODEL_MARKER_RE = re.compile(r"</?think>|<\|[^|]*\|>", re.IGNORECASE)

_UP = 4
_WIDTH = 32
_ROLLOFF = 0.95
_CONTEXT = 70
_BLOCK_SAMPLES = 48000 * 4


def _build_sinc_fir(up: int = _UP, width: int = _WIDTH, rolloff: float = _ROLLOFF) -> np.ndarray:
    half = int(math.ceil(width * up / rolloff))
    phase = np.arange(-half, half + 1, dtype=np.float64) * (rolloff / up)
    window = np.cos(np.clip(phase, -width, width) * (math.pi / (2.0 * width))) ** 2
    taps = np.sinc(phase) * window * (rolloff / up)
    return taps.astype(np.float32)


_FIR_CACHE = _build_sinc_fir()
# Polyphase bank for exact 4x upsampling (normalized to unit DC gain per phase)
_PAD_LEN = (len(_FIR_CACHE) - 1) // 2
_POLY_UP = np.zeros((_UP, (len(_FIR_CACHE) + _UP - 1) // _UP), dtype=np.float32)
for _p in range(_UP):
    _taps_p = _FIR_CACHE[_p::_UP]
    _POLY_UP[_p, : len(_taps_p)] = _taps_p * _UP


def sanitize_song_text_input(
    value: Optional[str],
    *,
    field_label: str = "",
    reject_markers: bool = False,
    single_line: bool = False,
) -> str:
    """Strip invisible bidi/control characters and reject or remove model control markers."""
    raw = str(value or "")
    cleaned = _BIDI_AND_CTRL_RE.sub("", raw)
    if reject_markers:
        if single_line and ("\r" in cleaned or "\n" in cleaned):
            raise ValueError(f"{field_label or '字段'} 不能包含换行符。")
        if _MODEL_MARKER_RE.search(cleaned):
            raise ValueError(f"{field_label or '输入内容'} 不能包含模型控制标记（如 </think> 或 <|...|>）。")
    else:
        cleaned = _MODEL_MARKER_RE.sub("", cleaned)
    if single_line:
        cleaned = " ".join(cleaned.replace("\r", " ").replace("\n", " ").split())
    return cleaned.strip()


def _upsample_4x(audio: np.ndarray) -> np.ndarray:
    """4x Hann-windowed sinc upsample via NumPy polyphase convolution (audio shape: N x C)."""
    n, ch = audio.shape
    taps = _FIR_CACHE
    # Zero-stuff 4x and convolve with FIR; exact phase match with scipy.signal.resample_poly
    up = np.zeros((n * _UP, ch), dtype=np.float32)
    up[::_UP, :] = audio * float(_UP)
    out = np.empty_like(up)
    for c in range(ch):
        out[:, c] = np.convolve(up[:, c], taps, mode="same")
    return out


def _downsample_4x(audio_up: np.ndarray) -> np.ndarray:
    """Anti-aliased 4x downsample using the symmetric Hann-windowed sinc FIR."""
    n_up, ch = audio_up.shape
    taps = _FIR_CACHE
    out_len = (n_up + _UP - 1) // _UP
    out = np.empty((out_len, ch), dtype=np.float32)
    for c in range(ch):
        filtered = np.convolve(audio_up[:, c], taps, mode="same")
        out[:, c] = filtered[::_UP]
    return out


def oversampled_soft_clip(
    audio: np.ndarray,
    *,
    threshold_db: float = -1.0,
    knee_db: float = -3.0,
) -> np.ndarray:
    """Apply 4x oversampled exponential-knee soft-clip, bounded to [-1.0, 1.0]."""
    arr = np.asarray(audio, dtype=np.float32)
    if arr.size == 0:
        return arr
    squeeze = arr.ndim == 1
    if squeeze:
        arr = arr[:, None]
    orig_len = arr.shape[0]
    pad_in = min(orig_len - 1, _CONTEXT) if orig_len > 1 else 0
    padded = np.pad(arr, ((pad_in, pad_in), (0, 0)), mode="reflect") if pad_in > 0 else arr
    up = _upsample_4x(padded)
    threshold = float(10.0 ** (threshold_db / 20.0))
    knee = float(10.0 ** (knee_db / 20.0))
    room = max(1e-6, threshold - knee)
    mag = np.abs(up)
    above = mag > knee
    if np.any(above):
        up[above] = np.sign(up[above]) * (
            threshold - room * np.exp(-(mag[above] - knee) / room)
        )
    down = _downsample_4x(up)
    out = np.clip(down[pad_in : pad_in + orig_len], -1.0, 1.0).astype(np.float32)
    return out[:, 0] if squeeze else out


def _read_wav_float32(wav_path: Path) -> Optional[Tuple[np.ndarray, int, int, int]]:
    """Read uncompressed 16/24/32-bit PCM WAV into float32 (N x C), returning (audio, sr, nch, sw)."""
    try:
        with wave.open(str(wav_path), "rb") as wf:
            if wf.getcomptype() != "NONE":
                return None
            nch = wf.getnchannels()
            sw = wf.getsampwidth()
            sr = wf.getframerate()
            nf = wf.getnframes()
            if nch <= 0 or sr <= 0 or nf <= 0 or sw not in (2, 3, 4):
                return None
            raw = wf.readframes(nf)
    except Exception:
        return None
    if sw == 2:
        data = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    elif sw == 3:
        u8 = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3).astype(np.int32)
        val = u8[:, 0] | (u8[:, 1] << 8) | (u8[:, 2] << 16)
        val = (val ^ 0x800000) - 0x800000
        data = val.astype(np.float32) / 8388608.0
    else:
        data = np.frombuffer(raw, dtype="<i4").astype(np.float32) / 2147483648.0
    expected = (len(data) // nch) * nch
    if expected <= 0:
        return None
    return data[:expected].reshape(-1, nch), sr, nch, sw


def _write_wav_float32_atomic(
    wav_path: Path,
    audio: np.ndarray,
    sr: int,
    nch: int,
    sw: int,
) -> None:
    tmp = wav_path.with_name(f".{wav_path.stem}.{uuid.uuid4().hex[:6]}.master.wav")
    try:
        with wave.open(str(tmp), "wb") as wf:
            wf.setparams((nch, sw, sr, 0, "NONE", "not compressed"))
            total = audio.shape[0]
            for start in range(0, total, _BLOCK_SAMPLES):
                chunk = np.clip(audio[start : min(total, start + _BLOCK_SAMPLES)], -1.0, 1.0)
                if sw == 2:
                    ints = np.rint(chunk * 32768.0).clip(-32768, 32767).astype("<i2")
                    wf.writeframesraw(ints.tobytes())
                elif sw == 3:
                    ints = np.rint(chunk * 8388608.0).clip(-8388608, 8388607).astype("<i4")
                    wf.writeframesraw(ints.view(np.uint8).reshape(-1, 4)[:, :3].tobytes())
                else:
                    ints = np.rint(chunk * 2147483648.0).clip(-2147483648, 2147483647).astype("<i4")
                    wf.writeframesraw(ints.tobytes())
        os.replace(tmp, wav_path)
    finally:
        tmp.unlink(missing_ok=True)


def master_wav_soft_clip(
    wav_path: Path,
    *,
    gain_db: float = 0.0,
    threshold_db: float = -1.0,
    knee_db: float = -3.0,
) -> Optional[float]:
    """Apply linear gain + chunked 4x oversampled exponential-knee soft-clip atomically."""
    loaded = _read_wav_float32(wav_path)
    if loaded is None:
        return None
    audio, sr, nch, sw = loaded
    if not np.isfinite(audio).all():
        logger.warning("Skipping soft-clip mastering for %s: non-finite samples", wav_path.name)
        return None
    gain = float(10.0 ** (gain_db / 20.0))
    peak_after_gain = float(np.max(np.abs(audio))) * gain if audio.size else 0.0
    knee_lin = float(10.0 ** (knee_db / 20.0))
    if abs(gain_db) < 0.25 and peak_after_gain <= knee_lin:
        return 0.0
    total = audio.shape[0]
    out = np.empty_like(audio, dtype=np.float32)
    for start in range(0, total, _BLOCK_SAMPLES):
        end = min(total, start + _BLOCK_SAMPLES)
        left = max(0, start - _CONTEXT)
        right = min(total, end + _CONTEXT)
        seg = audio[left:right] * np.float32(gain)
        processed = oversampled_soft_clip(seg, threshold_db=threshold_db, knee_db=knee_db)
        out[start:end] = processed[start - left : end - left]
    _write_wav_float32_atomic(wav_path, out, sr, nch, sw)
    return round(float(gain_db), 2)


def detect_and_guard_song_tail(
    wav_path: Path,
    *,
    rms_threshold_db: float = -32.0,
    window_sec: float = 0.05,
    fade_sec: float = 1.0,
    min_dur_sec: float = 3.0,
) -> Tuple[bool, Optional[float]]:
    """Detect abrupt high-energy song endings and apply a smooth half-cosine fade-out.

    Default threshold (-32.0 dBFS ≈ 0.0251 RMS over final 50 ms) matches
    native_audio.soften_abrupt_tail (0.025 over 50 ms) and scripts/audit_health.py.
    Returns (tail_truncated, tail_rms_db).
    """
    loaded = _read_wav_float32(wav_path)
    if loaded is None:
        return False, None
    audio, sr, nch, sw = loaded
    nframes = audio.shape[0]
    dur = nframes / float(sr)
    if dur < min_dur_sec or nframes <= 0:
        return False, None
    win = max(1, min(nframes, int(round(sr * window_sec))))
    tail = audio[-win:]
    rms = float(np.sqrt(np.mean(np.square(tail, dtype=np.float64))))
    if rms <= 1e-9:
        return False, -120.0
    rms_db = 20.0 * math.log10(rms)
    if rms_db <= rms_threshold_db:
        return False, round(rms_db, 1)

    fade_n = max(1, min(nframes, int(round(sr * fade_sec))))
    t = np.linspace(0.0, 1.0, fade_n, dtype=np.float32)
    curve = (0.5 * (1.0 + np.cos(math.pi * t))).reshape(-1, 1)
    audio = audio.copy()
    audio[-fade_n:] *= curve
    _write_wav_float32_atomic(wav_path, audio, sr, nch, sw)
    logger.info(
        "Applied %.2fs tail fade-out guard to %s (tail RMS %.1f dBFS > %.1f dBFS)",
        fade_sec,
        wav_path.name,
        rms_db,
        rms_threshold_db,
    )
    return True, round(rms_db, 1)
