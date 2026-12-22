"""Validation at the Native service boundary. Never modify session recordings."""

import wave
from fastapi import HTTPException

RATE = 48000
GAP = RATE // 10


def repair(audio, offset=0):
    """Repair individual contiguous dropouts on writable private stereo buffers."""
    import numpy as np

    for channel, samples in enumerate(audio.T, 1):
        bad = ~(np.abs(samples) <= 32)
        if not bad.any():
            continue
        limits = np.flatnonzero(np.diff(bad, prepend=False, append=False)).reshape(
            -1, 2
        )
        for start, end in limits:
            if end - start > GAP or end - start == len(samples):
                raise HTTPException(
                    422,
                    f"声道 {channel} 在 {(offset + start) / RATE:.4f}–{(offset + end) / RATE:.4f} 秒存在损坏采样",
                )
            left = samples[start - 1] if start else 0
            right = samples[end] if end < len(samples) else 0
            samples[start:end] = np.linspace(left, right, end - start + 2)[1:-1]


def preview(data, start, end):
    import numpy as np

    if len(data) != (end - start) * 8:
        raise HTTPException(422, "试听音频帧不完整")
    samples = np.frombuffer(data, dtype="<f4").reshape(-1, 2)
    if (np.abs(samples) <= 32).all():
        return data
    private = samples.copy()
    repair(private, start)
    return private.tobytes()


def validate_wav(path):
    try:
        with wave.open(str(path), "rb") as wav:
            frames = wav.getnframes()
            if not frames or wav.getnchannels() != 2 or wav.getframerate() != RATE:
                raise ValueError
            wav.setpos(frames - 1)
            if len(wav.readframes(1)) != 2 * wav.getsampwidth():
                raise ValueError
    except (wave.Error, EOFError, ValueError, OSError) as exc:
        raise HTTPException(422, "原生音频不完整，已保留原作品") from exc


def soften_abrupt_tail(path, *, fade_sec: float = 1.5, rms_threshold: float = 0.025) -> bool:
    """Apply a gentle cosine fade-out ONLY when the exported WAV ends abruptly mid-note.

    Leaves naturally faded tracks byte-for-byte untouched.
    Never modifies session source recordings (call only on the exported temp WAV).
    """
    import numpy as np

    with wave.open(str(path), "rb") as wav:
        params = wav.getparams()
        channels, sampwidth, rate, total_frames = (
            params.nchannels,
            params.sampwidth,
            params.framerate,
            params.nframes,
        )
        if channels != 2 or sampwidth not in (2, 3, 4) or total_frames < rate // 5:
            return False
        tail_check_frames = min(total_frames, max(1, rate // 20))  # last 50ms
        wav.setpos(total_frames - tail_check_frames)
        tail_bytes = wav.readframes(tail_check_frames)

    scale = float(1 << (8 * sampwidth - 1))

    def _decode(raw: bytes, nframes: int) -> np.ndarray:
        if sampwidth == 2:
            return np.frombuffer(raw, dtype="<i2").astype(np.float64).reshape(nframes, channels) / scale
        if sampwidth == 4:
            return np.frombuffer(raw, dtype="<i4").astype(np.float64).reshape(nframes, channels) / scale
        # 24-bit signed little-endian PCM
        u8 = np.frombuffer(raw, dtype=np.uint8).reshape(nframes * channels, 3)
        padded = np.zeros((nframes * channels, 4), dtype=np.uint8)
        padded[:, 1:4] = u8
        return (padded.view("<i4").reshape(nframes, channels) >> 8).astype(np.float64) / scale

    def _encode(arr: np.ndarray) -> bytes:
        hi = scale - 1.0
        ints = np.clip(np.rint(arr * scale), -scale, hi).astype("<i4")
        if sampwidth == 2:
            return ints.astype("<i2").tobytes()
        if sampwidth == 4:
            return ints.tobytes()
        return ints.view(np.uint8).reshape(-1, 4)[:, :3].tobytes()

    tail = _decode(tail_bytes, tail_check_frames)
    tail_rms = float(np.sqrt(np.mean(tail * tail)))
    if tail_rms < rms_threshold:
        return False

    with wave.open(str(path), "rb") as wav:
        full_raw = wav.readframes(total_frames)
    data = _decode(full_raw, total_frames)

    # Detect phantom re-entry after a genuine silent ending (e.g., song finished cleanly at 228s,
    # stayed silent for 1.5-2s, then restarted at 230s to fill a hard duration cap and got chopped).
    if total_frames >= rate * 45:
        win = max(1, rate // 5)  # 200ms analysis window
        search_frames = min(total_frames, rate * 15)  # last 15s
        n_wins = search_frames // win
        if n_wins >= 10:
            tail_slice = data[-n_wins * win :].reshape(n_wins, win, channels)
            win_rms = np.sqrt(np.mean(tail_slice * tail_slice, axis=(1, 2)))
            silent = win_rms < 0.004
            # Find the latest contiguous silent run of >= 1.2s (6 windows) followed by a loud stub (<= 8s).
            best_trim_win = None
            i = 0
            while i < n_wins:
                if not silent[i]:
                    i += 1
                    continue
                j = i
                while j < n_wins and silent[j]:
                    j += 1
                stub_wins = n_wins - j
                if (j - i) >= 6 and 1 <= stub_wins <= 40:
                    # Keep ~0.6s (3 windows) of natural silence ring-out past the real ending.
                    best_trim_win = min(j, i + 3)
                i = j
            if best_trim_win is not None:
                cut_frame = total_frames - n_wins * win + best_trim_win * win
                if cut_frame >= rate * 30:
                    data = data[:cut_frame].copy()
                    # Verify the new tail is already quiet; tiny 120ms safety fade guarantees zero click.
                    safety = min(len(data), int(rate * 0.12))
                    if safety > 0:
                        s_t = np.linspace(0.0, 1.0, safety, dtype=np.float64)
                        data[-safety:] *= (0.5 * (1.0 + np.cos(np.pi * s_t)))[:, None]
                    with wave.open(str(path), "wb") as wav:
                        wav.setparams(params)
                        wav.writeframes(_encode(data))
                    return True

    fade_frames = min(len(data), int(round(rate * fade_sec)))
    if fade_frames <= 0:
        return False

    # Smooth half-cosine curve (1.0 -> 0.0) so the tail decays organically without clicks.
    t = np.linspace(0.0, 1.0, fade_frames, dtype=np.float64)
    curve = (0.5 * (1.0 + np.cos(np.pi * t)))[:, None]
    data[-fade_frames:] *= curve

    with wave.open(str(path), "wb") as wav:
        wav.setparams(params)
        wav.writeframes(_encode(data))
    return True
