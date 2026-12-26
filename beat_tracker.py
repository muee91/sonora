"""Pure-ONNX Beat This! beat & downbeat tracker (zero PyTorch / zero madmom).

Lazy-downloads the official MIT-licensed FP32 ONNX weights:
- ``beat_this_final0.onnx`` from ``openmirlab/beat-this-onnx``
- ``logmel.onnx`` from ``nilsbc/beat-this-onnx``

Runs via ``onnxruntime`` (with a clean graceful error when absent) and a pure-NumPy
50 fps minimal peak-picking postprocessor matching ``CPJKU/beat_this``.
"""

from __future__ import annotations

from collections import deque
import hashlib
import math
import os
import subprocess
import sys
import tempfile
import threading
import time
import wave
from pathlib import Path
from typing import Any, Callable, Deque, Dict, List, Optional, Tuple

import numpy as np

import model_download

IS_WINDOWS = sys.platform == "win32"

BEAT_THIS_FPS = 50
BEAT_THIS_SAMPLE_RATE = 22050
BEAT_THIS_CHUNK_FRAMES = 1500
BEAT_THIS_BORDER_FRAMES = 6

BEAT_THIS_FILES: Tuple[Dict[str, Any], ...] = (
    {
        "id": "beat_this_final0",
        "filename": "beat_this_final0.onnx",
        "repo_id": "openmirlab/beat-this-onnx",
        "revision": "1677583e5382330c61ea206c5b84a1460f5cbe0a",
        "url": (
            "https://huggingface.co/openmirlab/beat-this-onnx/resolve/"
            "1677583e5382330c61ea206c5b84a1460f5cbe0a/beat_this_final0.onnx"
        ),
        "size_bytes": 83164295,
        "sha256": "44405c59fe2448e89bada9b2aba865268f510a4e7643cec91023fdf92497981d",
    },
    {
        "id": "logmel",
        "filename": "logmel.onnx",
        "repo_id": "nilsbc/beat-this-onnx",
        "revision": "0d66b58ee1b3b42ec5e82334949626295f3ed82b",
        "url": (
            "https://huggingface.co/nilsbc/beat-this-onnx/resolve/"
            "0d66b58ee1b3b42ec5e82334949626295f3ed82b/logmel.onnx"
        ),
        "size_bytes": 4468830,
        "sha256": "f5afa499f5a42b05ea89a214561170cd4b76f92d67d3227f7c9833e8d79bbb43",
    },
)

BEAT_THIS_TOTAL_BYTES = sum(int(f["size_bytes"]) for f in BEAT_THIS_FILES)


class _DownloadCancelled(Exception):
    """Internal sentinel raised when beat tracker download is paused/cancelled."""


def _subprocess_kwargs(text: bool = False) -> Dict[str, Any]:
    kw: Dict[str, Any] = {}
    if IS_WINDOWS:
        kw["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
    if text:
        kw["encoding"] = "utf-8"
        kw["errors"] = "replace"
    return kw


def _file_sha256(path: Path, cancel_event: Optional[threading.Event] = None) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while True:
            if cancel_event is not None and cancel_event.is_set():
                raise _DownloadCancelled()
            chunk = fh.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def is_onnxruntime_available() -> bool:
    """Return True when ``onnxruntime`` can be imported in the active Python environment."""
    try:
        import onnxruntime  # noqa: F401
        return True
    except ImportError:
        return False


def _require_onnxruntime() -> Any:
    try:
        import onnxruntime as ort
    except ImportError as exc:
        raise RuntimeError(
            "未安装 onnxruntime，无法运行 Beat This! 节拍检测（请执行 `pip install onnxruntime` 后重试）。"
        ) from exc
    return ort


def _pick_logit_peaks(
    logits: np.ndarray,
    *,
    half_window: int = 3,
    min_distance: int = 7,
    threshold: float = 0.0,
) -> np.ndarray:
    """Minimal CPJKU/beat_this-compatible local-max peak picker over 1D frame logits."""
    arr = np.asarray(logits, dtype=np.float32).reshape(-1)
    n = int(arr.size)
    if n == 0:
        return np.empty((0,), dtype=np.int64)

    hw = max(1, int(half_window))
    # Compute sliding max over [i - hw, i + hw] using edge padding (-inf)
    padded = np.pad(arr, (hw, hw), mode="constant", constant_values=-np.inf)
    max_win = arr.copy()
    for offset in range(-hw, hw + 1):
        if offset == 0:
            continue
        shifted = padded[hw + offset : hw + offset + n]
        np.maximum(max_win, shifted, out=max_win)

    mask = (arr > float(threshold)) & (arr >= max_win)
    raw_idx = np.flatnonzero(mask)
    if raw_idx.size == 0:
        return np.empty((0,), dtype=np.int64)

    # Collapse contiguous plateau indices to their integer midpoint
    collapsed: List[int] = []
    run_start = int(raw_idx[0])
    run_prev = run_start
    for idx_val in raw_idx[1:]:
        idx_i = int(idx_val)
        if idx_i == run_prev + 1:
            run_prev = idx_i
        else:
            collapsed.append((run_start + run_prev) // 2)
            run_start = idx_i
            run_prev = idx_i
    collapsed.append((run_start + run_prev) // 2)

    # Greedy NMS enforcing minimum spacing (keep higher-logit peak on collision)
    min_dist = max(1, int(min_distance))
    kept: List[int] = []
    for cand in collapsed:
        if not kept or (cand - kept[-1]) >= min_dist:
            kept.append(cand)
        elif float(arr[cand]) > float(arr[kept[-1]]):
            kept[-1] = cand
    return np.asarray(kept, dtype=np.int64)


def _estimate_bpm(beats_sec: List[float]) -> float:
    if len(beats_sec) < 2:
        return 0.0
    ibis = np.diff(np.asarray(beats_sec, dtype=np.float64))
    valid = ibis[(ibis >= 0.15) & (ibis <= 3.0)]
    if valid.size == 0:
        valid = ibis[ibis > 0.0]
    if valid.size == 0:
        return 0.0
    med = float(np.median(valid))
    if med <= 0.0 or not math.isfinite(med):
        return 0.0
    return round(60.0 / med, 1)


def _estimate_meter(beats_sec: List[float], downbeats_sec: List[float]) -> str:
    if len(downbeats_sec) < 2 or len(beats_sec) < 2:
        return "4/4"
    b_arr = np.asarray(beats_sec, dtype=np.float64)
    counts: List[int] = []
    tol = 0.025
    for d0, d1 in zip(downbeats_sec[:-1], downbeats_sec[1:]):
        if d1 <= d0:
            continue
        c = int(np.sum((b_arr >= d0 - tol) & (b_arr < d1 - tol)))
        if 2 <= c <= 12:
            counts.append(c)
    if not counts:
        return "4/4"
    bpb = int(round(float(np.median(counts))))
    if bpb == 6:
        return "6/8"
    if bpb == 7:
        return "7/8"
    if bpb in (2, 3, 4, 5):
        return f"{bpb}/4"
    return f"{max(2, bpb)}/4"


def postprocess_beats_minimal(
    beat_logits: np.ndarray,
    downbeat_logits: np.ndarray,
    *,
    fps: int = BEAT_THIS_FPS,
    min_distance_frames: int = 7,
    threshold: float = 0.0,
) -> Dict[str, Any]:
    """Decode Beat This! 50 fps logits into beats, downbeats, BPM, and meter."""
    eff_fps = max(1, int(fps or BEAT_THIS_FPS))
    beat_frames = _pick_logit_peaks(
        beat_logits,
        half_window=3,
        min_distance=min_distance_frames,
        threshold=threshold,
    )
    downbeat_frames = _pick_logit_peaks(
        downbeat_logits,
        half_window=3,
        min_distance=min_distance_frames,
        threshold=threshold,
    )

    # Snap each detected downbeat onto the nearest beat (matches CPJKU/beat_this minimal mode)
    if beat_frames.size > 0 and downbeat_frames.size > 0:
        snapped = []
        for db in downbeat_frames:
            nearest_idx = int(np.argmin(np.abs(beat_frames - db)))
            snapped.append(int(beat_frames[nearest_idx]))
        downbeat_frames = np.unique(np.asarray(snapped, dtype=np.int64))

    beats = [round(float(f) / float(eff_fps), 4) for f in beat_frames.tolist()]
    downbeats = [round(float(f) / float(eff_fps), 4) for f in downbeat_frames.tolist()]
    bpm = _estimate_bpm(beats)
    meter = _estimate_meter(beats, downbeats)
    return {
        "beats": beats,
        "downbeats": downbeats,
        "bpm": bpm,
        "meter": meter,
        "fps": eff_fps,
    }


def _read_wav_mono_22050_f32(wav_path: Path) -> Optional[np.ndarray]:
    """Fast path when input is already a 22050 Hz mono PCM16 WAV."""
    try:
        with wave.open(str(wav_path), "rb") as wf:
            if wf.getframerate() != BEAT_THIS_SAMPLE_RATE or wf.getnchannels() != 1 or wf.getsampwidth() != 2:
                return None
            raw = wf.readframes(wf.getnframes())
    except (wave.Error, EOFError, OSError):
        return None
    if not raw:
        return np.zeros((0,), dtype=np.float32)
    return np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0


def _load_audio_mono_22050_f32(
    audio_path: Path,
    ffmpeg_fn: Optional[Callable[..., Any]] = None,
) -> np.ndarray:
    src = Path(audio_path)
    if not src.is_file():
        raise FileNotFoundError(f"找不到音频文件：{src}")

    direct = _read_wav_mono_22050_f32(src)
    if direct is not None:
        return direct

    with tempfile.TemporaryDirectory(prefix="sonora_beat_this_") as td:
        tmp_wav = Path(td) / "mono_22k.wav"
        cmd = [
            "ffmpeg", "-y",
            "-i", str(src),
            "-ar", str(BEAT_THIS_SAMPLE_RATE),
            "-ac", "1",
            "-c:a", "pcm_s16le",
            str(tmp_wav),
        ]
        if ffmpeg_fn is not None:
            ffmpeg_fn(cmd, err_prefix="Beat This! 22.05kHz 音频转换失败")
        else:
            try:
                proc = subprocess.run(
                    cmd,
                    capture_output=True,
                    text=True,
                    check=False,
                    timeout=300,
                    **_subprocess_kwargs(text=True),
                )
            except subprocess.TimeoutExpired as exc:
                raise RuntimeError("Beat This! 音频转换超时（>300s）。") from exc
            if proc.returncode != 0:
                tail = (proc.stderr or proc.stdout or f"exit {proc.returncode}").strip()[-300:]
                raise RuntimeError(f"Beat This! 22.05kHz 音频转换失败：{tail}")
        loaded = _read_wav_mono_22050_f32(tmp_wav)
        if loaded is None:
            raise RuntimeError("无法读取转换后的 22.05kHz 单声道 WAV。")
        return loaded


def _normalize_logmel_output(raw_out: np.ndarray) -> np.ndarray:
    """Normalize logmel.onnx output to float32 [1, frames, 128] for beat_this_final0.onnx."""
    arr = np.asarray(raw_out, dtype=np.float32)
    if arr.ndim == 2:
        if arr.shape[1] == 128:
            arr = arr[None, :, :]
        elif arr.shape[0] == 128:
            arr = arr.T[None, :, :]
        else:
            raise RuntimeError(f"logmel.onnx 输出维度异常：{arr.shape}（预期 [frames, 128]）")
    elif arr.ndim == 3:
        if arr.shape[2] == 128:
            pass
        elif arr.shape[1] == 128:
            arr = np.transpose(arr, (0, 2, 1))
        else:
            raise RuntimeError(f"logmel.onnx 输出维度异常：{arr.shape}（预期 [1, frames, 128]）")
    else:
        raise RuntimeError(f"logmel.onnx 输出维度异常：{arr.shape}")
    return np.ascontiguousarray(arr, dtype=np.float32)


class BeatTrackerManager:
    """Lazy-downloading ONNX Beat This! beat & downbeat tracker manager."""

    def __init__(
        self,
        base_dir: Path,
        work_dir: Optional[Path] = None,
        models_dir: Optional[Path] = None,
    ) -> None:
        self.base_dir = Path(base_dir)
        self.models_root = Path(models_dir).resolve() if models_dir is not None else (self.base_dir / "models")
        self.work_dir = Path(work_dir) if work_dir is not None else (self.base_dir / ".work" / "beat_this")
        self.work_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._infer_lock = threading.Lock()
        self._cancel_event: threading.Event = threading.Event()
        self._worker_thread: Optional[threading.Thread] = None
        self._logmel_sess: Optional[Any] = None
        self._beat_sess: Optional[Any] = None
        self._install_state: Dict[str, Any] = {
            "state": "idle",
            "percent": 0,
            "downloaded_mb": 0.0,
            "total_mb": round(BEAT_THIS_TOTAL_BYTES / (1024.0 * 1024.0), 1),
            "speed_mbps": 0.0,
            "message": "",
            "error": "",
        }

    def model_dir(self) -> Path:
        return self.models_root / "beat_this"

    def file_paths(self) -> Dict[str, Path]:
        root = self.model_dir()
        return {spec["id"]: root / str(spec["filename"]) for spec in BEAT_THIS_FILES}

    def is_installed(self) -> bool:
        paths = self.file_paths()
        for spec in BEAT_THIS_FILES:
            p = paths[spec["id"]]
            if not p.is_file() or p.stat().st_size <= 0:
                return False
        return True

    def is_loaded(self) -> bool:
        return self._logmel_sess is not None and self._beat_sess is not None

    def is_busy(self) -> bool:
        return self._infer_lock.locked()

    def _installed_size_mb(self) -> float:
        total = 0
        for p in self.file_paths().values():
            if p.is_file():
                try:
                    total += p.stat().st_size
                except OSError:
                    pass
        return round(total / (1024.0 * 1024.0), 1)

    def _partial_size_mb(self) -> float:
        if self.is_installed():
            return 0.0
        total = 0
        for p in self.file_paths().values():
            for cand in (p, p.with_suffix(p.suffix + ".part")):
                if cand.is_file():
                    try:
                        total += cand.stat().st_size
                    except OSError:
                        pass
        return round(total / (1024.0 * 1024.0), 1)

    def get_status(self) -> Dict[str, Any]:
        with self._lock:
            inst_copy = dict(self._install_state)
        installed = self.is_installed()
        ort_ok = is_onnxruntime_available()
        tot_mb = round(BEAT_THIS_TOTAL_BYTES / (1024.0 * 1024.0), 1)
        return {
            "ok": True,
            "id": "beat_this_onnx",
            "label_zh": "Beat This! · 节拍与强拍网格 (ONNX)",
            "label_en": "Beat This! · Beat & Downbeat Tracker (ONNX)",
            "installed": installed,
            "onnxruntime_available": ort_ok,
            "ready": bool(installed and ort_ok),
            "loaded": self.is_loaded(),
            "busy": self.is_busy(),
            "fps": BEAT_THIS_FPS,
            "size_mb": self._installed_size_mb() if installed else 0.0,
            "partial_mb": 0.0 if installed else self._partial_size_mb(),
            "total_mb": tot_mb,
            "model_dir": str(self.model_dir()),
            "files": [
                {
                    "id": spec["id"],
                    "filename": spec["filename"],
                    "size_bytes": spec["size_bytes"],
                    "sha256": spec["sha256"],
                    "installed": self.file_paths()[spec["id"]].is_file(),
                }
                for spec in BEAT_THIS_FILES
            ],
            "install": inst_copy,
            "license_tier": "commercial",
            "license_label_zh": "MIT 可商用",
            "license_label_en": "MIT",
            "license_note": "Beat This! (CPJKU / openmirlab & nilsbc ONNX exports): MIT License",
        }

    def _set_install(
        self,
        state: str,
        percent: int,
        message: str,
        *,
        downloaded_mb: Optional[float] = None,
        total_mb: Optional[float] = None,
        speed_mbps: Optional[float] = None,
        error: str = "",
        expected_cancel: Optional[threading.Event] = None,
    ) -> Dict[str, Any]:
        with self._lock:
            if expected_cancel is not None and self._cancel_event is not expected_cancel:
                return dict(self._install_state)
            prev = self._install_state
            entry: Dict[str, Any] = {
                "state": state,
                "percent": max(0, min(100, int(percent))),
                "downloaded_mb": round(
                    float(prev.get("downloaded_mb", 0.0) if downloaded_mb is None else downloaded_mb), 1
                ),
                "total_mb": round(
                    float(prev.get("total_mb", 0.0) if total_mb is None else total_mb), 1
                ),
                "speed_mbps": round(
                    float(prev.get("speed_mbps", 0.0) if speed_mbps is None else speed_mbps), 1
                ),
                "message": message,
                "error": error,
            }
            self._install_state = entry
            return dict(entry)

    def start_install(self) -> Dict[str, Any]:
        prev_worker: Optional[threading.Thread] = None
        with self._lock:
            if self._install_state.get("state") == "running":
                return dict(self._install_state)
            prev_worker = self._worker_thread
        if prev_worker is not None and prev_worker.is_alive():
            prev_worker.join(timeout=1.5)
            if prev_worker.is_alive():
                raise RuntimeError("正在停止上一次 Beat This! 下载，请稍候。")

        tot_mb = round(BEAT_THIS_TOTAL_BYTES / (1024.0 * 1024.0), 1)
        partial_mb = self._partial_size_mb()
        init_pct = max(0, min(95, int(round((partial_mb / tot_mb) * 100)))) if (partial_mb > 0 and tot_mb > 0) else 0
        with self._lock:
            if self._install_state.get("state") == "running":
                return dict(self._install_state)
            cancel_ev = threading.Event()
            self._cancel_event = cancel_ev
            entry: Dict[str, Any] = {
                "state": "running",
                "percent": max(2, init_pct),
                "downloaded_mb": partial_mb,
                "total_mb": tot_mb,
                "speed_mbps": 0.0,
                "message": "准备下载 Beat This! ONNX 节拍检测模型…",
                "error": "",
            }
            self._install_state = entry
            worker = threading.Thread(
                target=self._install_worker,
                args=(cancel_ev,),
                daemon=True,
                name="beat-this-onnx-install",
            )
            self._worker_thread = worker
        worker.start()
        return dict(entry)

    def cancel_install(self) -> Dict[str, Any]:
        with self._lock:
            was_running = self._install_state.get("state") == "running"
            self._cancel_event.set()
            tot_mb = round(BEAT_THIS_TOTAL_BYTES / (1024.0 * 1024.0), 1)
            partial_mb = self._partial_size_mb()
            pct = max(0, min(95, int(round((partial_mb / tot_mb) * 100)))) if (partial_mb > 0 and tot_mb > 0) else 0
            self._install_state = {
                "state": "idle",
                "percent": pct,
                "downloaded_mb": partial_mb,
                "total_mb": tot_mb,
                "speed_mbps": 0.0,
                "message": "已暂停下载（已保留断点续传）",
                "error": "",
            }
        return {"ok": True, "cancelled": bool(was_running), **self.get_status()}

    def _install_worker(self, cancel_ev: threading.Event) -> None:
        tot_mb = round(BEAT_THIS_TOTAL_BYTES / (1024.0 * 1024.0), 1)
        paths = self.file_paths()
        offset = 0
        try:
            self.model_dir().mkdir(parents=True, exist_ok=True)
            for spec in BEAT_THIS_FILES:
                if cancel_ev.is_set():
                    raise _DownloadCancelled()
                dest = paths[spec["id"]]
                expected_size = int(spec["size_bytes"])
                expected_sha = str(spec["sha256"]).lower()
                if dest.is_file() and dest.stat().st_size == expected_size:
                    if _file_sha256(dest, cancel_event=cancel_ev) == expected_sha:
                        offset += expected_size
                        continue

                part = dest.with_suffix(dest.suffix + ".part")
                samples: Deque[Tuple[float, int]] = deque(
                    [(time.monotonic(), offset + (part.stat().st_size if part.is_file() else 0))]
                )
                last_update = 0.0
                fname = str(spec["filename"])

                def _report(downloaded: int, _off: int = offset, _fname: str = fname) -> None:
                    nonlocal last_update
                    now = time.monotonic()
                    cur_total = _off + downloaded
                    if (now - last_update) < 0.15 and cur_total < BEAT_THIS_TOTAL_BYTES:
                        return
                    last_update = now
                    samples.append((now, cur_total))
                    while len(samples) > 2 and (now - samples[0][0]) > 2.5:
                        samples.popleft()
                    speed_mbps = 0.0
                    if len(samples) >= 2:
                        dt = samples[-1][0] - samples[0][0]
                        db = max(0, samples[-1][1] - samples[0][1])
                        if dt >= 0.15:
                            speed_mbps = round((db / (1024.0 * 1024.0)) / dt, 1)
                    dl_mb = round(cur_total / (1024.0 * 1024.0), 1)
                    pct = max(5, min(98, int(round(5 + 93 * min(1.0, cur_total / float(max(1, BEAT_THIS_TOTAL_BYTES)))))))
                    spd_str = f" ({speed_mbps:.1f} MB/s)" if speed_mbps > 0.05 else ""
                    self._set_install(
                        "running",
                        pct,
                        f"正在下载 Beat This! ({_fname})… {dl_mb:.1f} MB / {tot_mb:.1f} MB{spd_str}",
                        downloaded_mb=dl_mb,
                        total_mb=tot_mb,
                        speed_mbps=speed_mbps,
                        error="",
                        expected_cancel=cancel_ev,
                    )

                try:
                    got = model_download.download(
                        str(spec["url"]),
                        dest,
                        part,
                        expected_size,
                        expected_sha,
                        cancel_ev,
                        _report,
                    )
                except model_download.Paused:
                    raise _DownloadCancelled() from None
                offset += got

            final_mb = self._installed_size_mb()
            self._set_install(
                "done",
                100,
                f"Beat This! ONNX 安装完成（{final_mb:.1f} MB），可立即分析节拍与强拍。",
                downloaded_mb=final_mb,
                total_mb=final_mb,
                speed_mbps=0.0,
                error="",
                expected_cancel=cancel_ev,
            )
        except _DownloadCancelled:
            cur_partial = self._partial_size_mb()
            pct = max(0, min(95, int(round((cur_partial / tot_mb) * 100)))) if (cur_partial > 0 and tot_mb > 0) else 0
            self._set_install(
                "idle",
                pct,
                "已暂停下载（已保留断点续传）",
                downloaded_mb=cur_partial,
                total_mb=tot_mb,
                speed_mbps=0.0,
                error="",
                expected_cancel=cancel_ev,
            )
        except Exception as exc:
            if cancel_ev.is_set():
                cur_partial = self._partial_size_mb()
                pct = max(0, min(95, int(round((cur_partial / tot_mb) * 100)))) if (cur_partial > 0 and tot_mb > 0) else 0
                self._set_install(
                    "idle",
                    pct,
                    "已暂停下载（已保留断点续传）",
                    downloaded_mb=cur_partial,
                    total_mb=tot_mb,
                    speed_mbps=0.0,
                    error="",
                    expected_cancel=cancel_ev,
                )
            else:
                self._set_install(
                    "error",
                    0,
                    f"安装失败：{exc}",
                    downloaded_mb=self._partial_size_mb(),
                    total_mb=tot_mb,
                    speed_mbps=0.0,
                    error=str(exc),
                    expected_cancel=cancel_ev,
                )
        finally:
            with self._lock:
                if self._worker_thread is threading.current_thread():
                    self._worker_thread = None

    def unload(self) -> Dict[str, Any]:
        with self._infer_lock:
            self._logmel_sess = None
            self._beat_sess = None
        return self.get_status()

    def delete_model(self) -> Dict[str, Any]:
        worker: Optional[threading.Thread] = None
        with self._lock:
            if self._install_state.get("state") == "running":
                self._cancel_event.set()
                worker = self._worker_thread
        if worker is not None and worker.is_alive():
            worker.join(timeout=2.5)
        self.unload()
        for p in self.file_paths().values():
            p.unlink(missing_ok=True)
            p.with_suffix(p.suffix + ".part").unlink(missing_ok=True)
        mdir = self.model_dir()
        if mdir.is_dir() and not any(mdir.iterdir()):
            try:
                mdir.rmdir()
            except OSError:
                pass
        return self.get_status()

    def _ensure_sessions_loaded(self) -> Tuple[Any, Any]:
        ort = _require_onnxruntime()
        if not self.is_installed():
            raise RuntimeError(
                "尚未安装 Beat This! ONNX 节拍检测模型（beat_this_final0.onnx + logmel.onnx），请先下载安装。"
            )
        if self._logmel_sess is None or self._beat_sess is None:
            paths = self.file_paths()
            providers = ["CPUExecutionProvider"]
            sess_opts = ort.SessionOptions()
            sess_opts.intra_op_num_threads = min(4, max(1, os.cpu_count() or 2))
            self._logmel_sess = ort.InferenceSession(
                str(paths["logmel"].resolve()),
                sess_options=sess_opts,
                providers=providers,
            )
            self._beat_sess = ort.InferenceSession(
                str(paths["beat_this_final0"].resolve()),
                sess_options=sess_opts,
                providers=providers,
            )
        return self._logmel_sess, self._beat_sess

    def _run_beat_chunks(self, beat_sess: Any, spect: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
        """Run beat_this_final0.onnx on [1, T, 128] with 1500-frame chunking for long tracks."""
        inp_name = beat_sess.get_inputs()[0].name
        total_frames = int(spect.shape[1])
        if total_frames == 0:
            empty = np.zeros((0,), dtype=np.float32)
            return empty, empty

        if total_frames <= BEAT_THIS_CHUNK_FRAMES:
            outs = beat_sess.run(None, {inp_name: spect})
            return (
                np.asarray(outs[0], dtype=np.float32).reshape(-1)[:total_frames],
                np.asarray(outs[1], dtype=np.float32).reshape(-1)[:total_frames],
            )

        chunk = BEAT_THIS_CHUNK_FRAMES
        border = BEAT_THIS_BORDER_FRAMES
        stride = max(1, chunk - 2 * border)
        beat_acc = np.zeros((total_frames,), dtype=np.float32)
        downbeat_acc = np.zeros((total_frames,), dtype=np.float32)
        counts = np.zeros((total_frames,), dtype=np.float32)

        start = 0
        while start < total_frames:
            end = min(total_frames, start + chunk)
            sub = np.ascontiguousarray(spect[:, start:end, :], dtype=np.float32)
            outs = beat_sess.run(None, {inp_name: sub})
            b_chunk = np.asarray(outs[0], dtype=np.float32).reshape(-1)[: end - start]
            db_chunk = np.asarray(outs[1], dtype=np.float32).reshape(-1)[: end - start]

            keep_left = 0 if start == 0 else min(border, (end - start) // 4)
            keep_right = (end - start) if end >= total_frames else max(keep_left + 1, (end - start) - border)
            g_start = start + keep_left
            g_end = start + keep_right
            beat_acc[g_start:g_end] += b_chunk[keep_left:keep_right]
            downbeat_acc[g_start:g_end] += db_chunk[keep_left:keep_right]
            counts[g_start:g_end] += 1.0

            if end >= total_frames:
                break
            start += stride

        nonzero = counts > 0
        beat_acc[nonzero] /= counts[nonzero]
        downbeat_acc[nonzero] /= counts[nonzero]
        return beat_acc, downbeat_acc

    def analyze_beats(
        self,
        audio_path: Path,
        ffmpeg_fn: Optional[Callable[..., Any]] = None,
    ) -> Dict[str, Any]:
        """Analyze beats, downbeats, BPM, and musical meter for any audio file."""
        wav_f32 = _load_audio_mono_22050_f32(Path(audio_path), ffmpeg_fn=ffmpeg_fn)
        duration_sec = round(float(wav_f32.size) / float(BEAT_THIS_SAMPLE_RATE), 3)
        if wav_f32.size == 0:
            return {
                "beats": [],
                "downbeats": [],
                "bpm": 0.0,
                "meter": "4/4",
                "fps": BEAT_THIS_FPS,
                "duration_sec": 0.0,
                "model": "beat_this_final0",
            }

        with self._infer_lock:
            logmel_sess, beat_sess = self._ensure_sessions_loaded()
            logmel_inp = logmel_sess.get_inputs()[0]
            logmel_shape = getattr(logmel_inp, "shape", None) or []
            if len(logmel_shape) == 2:
                audio_feed = np.ascontiguousarray(wav_f32[None, :], dtype=np.float32)
            else:
                audio_feed = np.ascontiguousarray(wav_f32, dtype=np.float32)
            mel_raw = logmel_sess.run(None, {logmel_inp.name: audio_feed})[0]
            spect = _normalize_logmel_output(mel_raw)
            beat_logits, downbeat_logits = self._run_beat_chunks(beat_sess, spect)

        decoded = postprocess_beats_minimal(beat_logits, downbeat_logits, fps=BEAT_THIS_FPS)
        decoded["duration_sec"] = duration_sec
        decoded["model"] = "beat_this_final0"
        return decoded
