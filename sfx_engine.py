"""Managed local Stable Audio SFX engine (MLX on Apple Silicon, PyTorch/Diffusers on Windows/Linux)."""

from __future__ import annotations

import atexit
from collections import deque
import fnmatch
import http.client
import io
import json
import math
import os
import platform
import re
import secrets
import shutil
import signal
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import wave
import model_download
from pathlib import Path
from typing import Any, Deque, Dict, List, Optional, Tuple

IS_WINDOWS = sys.platform == "win32"
DEFAULT_SFX_MODEL_KEY = "medium"
AUDIO_CONDITIONING_BACKEND = "audiocpp_server"
AUDIO_CONDITIONED_MODES = frozenset({"init_audio", "inpaint_audio"})
SFX_MODEL_CATALOG: List[Dict[str, Any]] = [
    {
        "id": "medium",
        "repo_id": "mlx-community/stable-audio-3-medium",
        "revision": "834efd1f09288051f1b58e05de705ca298863da8",
        "gguf_filename": "stable-audio-3-medium-q8_0.gguf",
        "gguf_url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/6cfb9fb92f11caa4c99665eff95f9ed44daad818/Stable-Audio-3-Medium-GGUF/stable-audio-3-medium-q8_0.gguf",
        "gguf_sha256": "d239eba564bd049b6fc0b103ee51cf179dc1a836ac7904c0d50088c6d45018a3",
        "gguf_size_bytes": 3582601408,
        "gguf_size_gb": 3.58,
        "gguf_f16_addon_id": "stable_audio_medium_f16",
        "gguf_f16_filename": "stable-audio-3-medium-f16.gguf",
        "gguf_f16_url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/b0cc520b36ebcf0434a97184224a670677379895/Stable-Audio-3-Medium-GGUF/stable-audio-3-medium-f16.gguf",
        "gguf_f16_sha256": "539df1f5794242c01152894f00e3454182f8974e07952f72417786c08ff33dcc",
        "gguf_f16_size_bytes": 5834365856,
        "gguf_f16_size_gb": 5.83,
        "supports_audio_conditioning": True,
        "audio_conditioning_backend": AUDIO_CONDITIONING_BACKEND,
        "size_gb": 5.83,
        "max_duration": 380,
        "recommended": True,
        "capabilities": ["sfx", "music", "instrument"],
        "label_zh": "Stable Audio 3 Medium · 全能主力",
        "label_en": "Stable Audio 3 Medium · All-in-One",
        "desc_zh": "拟音、配乐 BGM 与乐器分轨全精通，音质与结构感最佳（推荐 16GB+ 内存）",
        "desc_en": "All-in-one foley, BGM & instrument loops with top fidelity (16GB+ RAM recommended)",
        "license_tier": "community_commercial",
        "license_label_zh": "社区限额商用",
        "license_label_en": "Community (<$1M)",
        "license_note": "Stability AI Community License — free commercial use under $1M annual revenue",
    },
    {
        "id": "small-sfx",
        "repo_id": "mlx-community/stable-audio-3-small-sfx",
        "revision": "ca6c38718d27cd2b446a4661c8851f1f3d0a3870",
        "gguf_filename": "stable-audio-3-small-sfx-q8_0.gguf",
        "gguf_url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/6cfb9fb92f11caa4c99665eff95f9ed44daad818/Stable-Audio-3-Small-SFX-GGUF/stable-audio-3-small-sfx-q8_0.gguf",
        "gguf_sha256": "bfe435d2c5841868a7025433929ee250e51e491be369a279f341221539c71841",
        "gguf_size_bytes": 1683576512,
        "gguf_size_gb": 1.68,
        "gguf_f16_addon_id": "stable_audio_small_sfx_f16",
        "gguf_f16_filename": "stable-audio-3-small-sfx-f16.gguf",
        "gguf_f16_url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/b0cc520b36ebcf0434a97184224a670677379895/Stable-Audio-3-Small-SFX-GGUF/stable-audio-3-small-sfx-f16.gguf",
        "gguf_f16_sha256": "0ecda5dbf3b4107eb63678535b387e6e53289b622db2164f17ff13f9d0eb19a9",
        "gguf_f16_size_bytes": 2358472992,
        "gguf_f16_size_gb": 2.36,
        "supports_audio_conditioning": True,
        "audio_conditioning_backend": AUDIO_CONDITIONING_BACKEND,
        "size_gb": 3.49,
        "max_duration": 120,
        "recommended": False,
        "capabilities": ["sfx"],
        "label_zh": "Stable Audio 3 Small-SFX · 轻量拟音",
        "label_en": "Stable Audio 3 Small-SFX · Fast Foley",
        "desc_zh": "轻量快速，专注环境拟音与短音效",
        "desc_en": "Lightweight and fast, focused on foley & short sound effects",
        "license_tier": "community_commercial",
        "license_label_zh": "社区限额商用",
        "license_label_en": "Community (<$1M)",
        "license_note": "Stability AI Community License — free commercial use under $1M annual revenue",
    },
    {
        "id": "small-music",
        "repo_id": "mlx-community/stable-audio-3-small-music",
        "revision": "48bf34ca57d6f5a2e37282602066210dc6ff3eac",
        "gguf_filename": "stable-audio-3-small-music-q8_0.gguf",
        "gguf_url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/6cfb9fb92f11caa4c99665eff95f9ed44daad818/Stable-Audio-3-Small-Music-GGUF/stable-audio-3-small-music-q8_0.gguf",
        "gguf_sha256": "a6d9176e11b857409b28cf5a69f4fefd8f3e61907b3b10d867f1f4c0a7eb9418",
        "gguf_size_bytes": 1683576608,
        "gguf_size_gb": 1.68,
        "gguf_f16_addon_id": "stable_audio_small_music_f16",
        "gguf_f16_filename": "stable-audio-3-small-music-f16.gguf",
        "gguf_f16_url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/b0cc520b36ebcf0434a97184224a670677379895/Stable-Audio-3-Small-Music-GGUF/stable-audio-3-small-music-f16.gguf",
        "gguf_f16_sha256": "560ea1505deadf6c37689b672bda13be6cfbc6e996eaf574cac7f546347e3754",
        "gguf_f16_size_bytes": 2358473088,
        "gguf_f16_size_gb": 2.36,
        "supports_audio_conditioning": True,
        "audio_conditioning_backend": AUDIO_CONDITIONING_BACKEND,
        "size_gb": 3.49,
        "max_duration": 120,
        "recommended": False,
        "capabilities": ["music", "instrument"],
        "label_zh": "Stable Audio 3 Small-Music · 轻量配乐",
        "label_en": "Stable Audio 3 Small-Music · Fast BGM",
        "desc_zh": "轻量快速，专注背景配乐与乐器循环",
        "desc_en": "Lightweight and fast, focused on BGM & instrument loops",
        "license_tier": "community_commercial",
        "license_label_zh": "社区限额商用",
        "license_label_en": "Community (<$1M)",
        "license_note": "Stability AI Community License — free commercial use under $1M annual revenue",
    },
]
SFX_MODEL_MAP: Dict[str, Dict[str, Any]] = {spec["id"]: spec for spec in SFX_MODEL_CATALOG}
SFX_MODEL_ID = SFX_MODEL_MAP[DEFAULT_SFX_MODEL_KEY]["repo_id"]
SFX_MODEL_CACHE_DIRNAME = f"models--{SFX_MODEL_ID.replace('/', '--')}"
SFX_TORCH_MODEL_ID = os.environ.get("SFX_TORCH_MODEL_ID", "stabilityai/stable-audio-open-small").strip()
DEFAULT_SFX_PORT = 17869
MAX_LOG_BYTES = 2 * 1024 * 1024

_LOOPBACK_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


_CACHED_CHIP_NAME: Optional[str] = None


def _subprocess_kwargs(new_group: bool = False, text: bool = False) -> Dict[str, Any]:
    kw: Dict[str, Any] = {}
    if IS_WINDOWS:
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        if new_group:
            flags |= getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200)
        kw["creationflags"] = flags
    # On Unix, keep managed workers in server.py's process group so Tauri's killpg reaps them reliably.
    if text:
        kw["encoding"] = "utf-8"
        kw["errors"] = "replace"
    return kw


def is_apple_silicon() -> bool:
    return platform.system() == "Darwin" and platform.machine() == "arm64"


def has_nvidia_gpu() -> bool:
    smi = shutil.which("nvidia-smi")
    if not smi:
        return False
    try:
        proc = subprocess.run(
            [smi, "-L"],
            capture_output=True,
            text=True,
            timeout=3,
            check=False,
            **_subprocess_kwargs(text=True),
        )
        return proc.returncode == 0 and bool((proc.stdout or "").strip())
    except Exception:
        return False


def active_sfx_model_id(model_key: Optional[str] = None) -> str:
    key = (model_key or DEFAULT_SFX_MODEL_KEY).strip()
    spec = SFX_MODEL_MAP.get(key) or SFX_MODEL_MAP[DEFAULT_SFX_MODEL_KEY]
    if is_apple_silicon():
        return str(spec["repo_id"])
    return f"audio-cpp/audio.cpp-gguf/{spec['gguf_filename']}"


def audio_conditioning_routes_via_audiocpp(audio_input_kind: Optional[str] = None) -> bool:
    """Confirm audio-conditioned Stable Audio 3 jobs route via audiocpp_server on BOTH macOS and Windows.

    ``mlx-audio`` drops the SAME encoder weights (``_UNUSED_KEYS``) and hardcodes zero local
    conditioning, so ``init_audio``, ``inpaint_audio``, and continuation always route through
    ``audiocpp_server`` on Apple Silicon Metal as well as Windows Vulkan/CUDA/CPU.
    """
    if audio_input_kind is None:
        return True
    return str(audio_input_kind).strip().lower() in AUDIO_CONDITIONED_MODES


def detect_apple_chip_name() -> str:
    global _CACHED_CHIP_NAME
    if _CACHED_CHIP_NAME:
        return _CACHED_CHIP_NAME
    if is_apple_silicon():
        try:
            out = subprocess.check_output(
                ["sysctl", "-n", "machdep.cpu.brand_string"],
                stderr=subprocess.DEVNULL,
                text=True,
                timeout=2,
            ).strip()
            if out:
                _CACHED_CHIP_NAME = out
                return out
        except Exception:
            pass
        _CACHED_CHIP_NAME = "Apple Silicon"
        return _CACHED_CHIP_NAME
    if has_nvidia_gpu():
        try:
            out = subprocess.check_output(
                ["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"],
                stderr=subprocess.DEVNULL,
                text=True,
                timeout=2,
                **_subprocess_kwargs(text=True),
            ).strip()
            if out:
                _CACHED_CHIP_NAME = out.splitlines()[0].strip()
                return _CACHED_CHIP_NAME
        except Exception:
            pass
    _CACHED_CHIP_NAME = platform.processor() or platform.machine() or "CPU"
    return _CACHED_CHIP_NAME


def _is_executable_file(path: Path) -> bool:
    if not path.is_file():
        return False
    if IS_WINDOWS:
        return True
    return os.access(path, os.X_OK)


def find_sfx_python(base_dir: Path, models_dir: Optional[Path] = None) -> Optional[Path]:
    """Locate the isolated SFX venv python binary (Windows Scripts/python.exe or POSIX bin/python)."""
    models_root = Path(models_dir) if models_dir is not None else (base_dir / "models")
    env_py = os.environ.get("SFX_MLX_PYTHON", "").strip() or os.environ.get("SFX_PYTHON", "").strip()
    if env_py:
        p = Path(env_py)
        if _is_executable_file(p):
            return p
    if IS_WINDOWS:
        cand = models_root / "sfx" / ".venv" / "Scripts" / "python.exe"
    else:
        cand = models_root / "sfx" / ".venv" / "bin" / "python"
    if _is_executable_file(cand):
        return cand
    return None


def check_sfx_env_ready(base_dir: Path, models_dir: Optional[Path] = None) -> bool:
    py = find_sfx_python(base_dir, models_dir=models_dir)
    if py is None:
        return False
    # Fast filesystem check for backend package in site-packages to avoid slow subprocess on every status poll
    venv_root = py.parent.parent
    pkg_name = "mlx_audio" if is_apple_silicon() else "diffusers"
    if IS_WINDOWS:
        win_sp = venv_root / "Lib" / "site-packages" / pkg_name
        if win_sp.is_dir():
            return True
    lib_dir = venv_root / "lib"
    if lib_dir.is_dir():
        for sp in lib_dir.glob(f"python*/site-packages/{pkg_name}"):
            if sp.is_dir():
                return True
    return False


def _hf_repo_cache_dir(repo_id: str) -> Path:
    hf_home = Path(os.environ.get("HF_HOME", str(Path.home() / ".cache" / "huggingface")))
    return hf_home / "hub" / f"models--{repo_id.replace('/', '--')}"


def _measure_hf_blobs_bytes(repo_id: str) -> int:
    """Measure total bytes written inside HF hub blobs/ (.incomplete + completed, excluding .lock)."""
    blobs_dir = _hf_repo_cache_dir(repo_id) / "blobs"
    if not blobs_dir.is_dir():
        return 0
    total = 0
    try:
        entries = list(blobs_dir.iterdir())
    except OSError:
        return 0
    for entry in entries:
        name = entry.name
        if name.endswith(".lock"):
            continue
        try:
            if entry.is_file():
                total += entry.stat().st_size
        except OSError:
            pass
    return total


def _resolve_hf_repo_total_bytes(
    repo_id: str,
    fallback_bytes: int,
    allow_patterns: Optional[List[str]] = None,
) -> int:
    """Query HF Hub metadata for exact repo download size, falling back to estimated size."""
    try:
        from huggingface_hub import HfApi

        info = HfApi().model_info(repo_id, files_metadata=True)
        total = 0
        for sib in getattr(info, "siblings", None) or []:
            rfilename = getattr(sib, "rfilename", "") or ""
            if allow_patterns and not any(fnmatch.fnmatch(rfilename, pat) for pat in allow_patterns):
                continue
            sz = getattr(sib, "size", None)
            if isinstance(sz, (int, float)) and sz > 0:
                total += int(sz)
        if total > 0:
            return total
    except Exception:
        pass
    return max(0, int(fallback_bytes))


def _compute_download_progress(
    downloaded_bytes: int,
    total_bytes: int,
    samples: Deque[Tuple[float, int]],
    now: float,
    min_pct: int = 10,
    max_pct: int = 98,
    window_sec: float = 2.0,
) -> Dict[str, Any]:
    """Compute smoothed MB/s over a sliding window and mapped percentage."""
    dl_bytes = max(0, int(downloaded_bytes))
    tot_bytes = max(0, int(total_bytes))
    samples.append((now, dl_bytes))
    while len(samples) > 2 and (now - samples[0][0]) > window_sec:
        samples.popleft()

    speed_mbps = 0.0
    if len(samples) >= 2:
        dt = samples[-1][0] - samples[0][0]
        db = max(0, samples[-1][1] - samples[0][1])
        if dt >= 0.15:
            speed_mbps = round((db / (1024.0 * 1024.0)) / dt, 1)

    downloaded_mb = round(dl_bytes / (1024.0 * 1024.0), 1)
    total_mb = round(tot_bytes / (1024.0 * 1024.0), 1)
    if tot_bytes > 0:
        ratio = max(0.0, min(1.0, dl_bytes / float(tot_bytes)))
        percent = int(round(min_pct + ratio * (max_pct - min_pct)))
        percent = max(min_pct, min(max_pct, percent))
    else:
        percent = min_pct

    return {
        "percent": percent,
        "downloaded_mb": downloaded_mb,
        "total_mb": total_mb,
        "speed_mbps": speed_mbps,
    }


def _format_size_mb(mb: float) -> str:
    val = max(0.0, float(mb))
    if val >= 1024.0:
        return f"{val / 1024.0:.2f} GB"
    return f"{val:.1f} MB" if val < 100.0 else f"{val:.0f} MB"


def _format_download_message(label: str, downloaded_mb: float, total_mb: float, speed_mbps: float) -> str:
    if total_mb > 0.0:
        size_part = f"{_format_size_mb(downloaded_mb)} / {_format_size_mb(total_mb)}"
    else:
        size_part = _format_size_mb(downloaded_mb)
    speed_part = f" ({speed_mbps:.1f} MB/s)" if speed_mbps > 0.05 else ""
    return f"正在下载 {label}… {size_part}{speed_part}"


def _scan_hf_repo_snapshot(repo_id: str) -> Tuple[Optional[Path], float, float]:
    """Locate cached HF snapshot for repo_id and return (snap_path, size_gb, size_mb)."""
    snaps_dir = _hf_repo_cache_dir(repo_id) / "snapshots"
    if not snaps_dir.is_dir():
        return None, 0.0, 0.0
    apple_si = is_apple_silicon()
    pinned_rev = next(
        (str(spec.get("revision") or "").strip() for spec in SFX_MODEL_CATALOG if spec.get("repo_id") == repo_id),
        "",
    )
    snap_dirs = list(snaps_dir.iterdir())
    if pinned_rev:
        pinned_dir = snaps_dir / pinned_rev
        if pinned_dir.is_dir():
            snap_dirs = [pinned_dir] + [d for d in snap_dirs if d.name != pinned_rev]
    for snap in sorted(snap_dirs, key=lambda d: (0 if d.name == pinned_rev else 1, d.name), reverse=False):
        if not snap.is_dir():
            continue
        if apple_si:
            main_ok = (snap / "model.safetensors").is_file() or any(snap.glob("model-*.safetensors"))
            t5_dirs = [p for p in snap.iterdir() if p.is_dir() and "t5" in p.name.lower()]
            if t5_dirs:
                t5_ok = any(any(d.glob("*.safetensors")) for d in t5_dirs)
            else:
                t5_ok = (snap / "t5gemma-b-b-ul2" / "model.safetensors").is_file()
            valid = main_ok and t5_ok
        else:
            valid = (snap / "model_index.json").is_file() or any(snap.rglob("*.safetensors"))
        if valid:
            total_bytes = 0
            for f in snap.rglob("*"):
                if f.is_file():
                    try:
                        total_bytes += f.stat().st_size
                    except OSError:
                        pass
            return snap, round(total_bytes / (1024 ** 3), 2), round(total_bytes / (1024 ** 2), 1)
    return None, 0.0, 0.0


def find_sfx_model_snapshot(repo_id: Optional[str] = None) -> Tuple[Optional[Path], float]:
    """Locate cached SFX model snapshot (MLX or PyTorch/Diffusers) and size in GB."""
    target_repo = (repo_id or active_sfx_model_id()).strip()
    snap, size_gb, _ = _scan_hf_repo_snapshot(target_repo)
    return snap, size_gb


def _pid_rss_mb(pid: int) -> float:
    if IS_WINDOWS:
        try:
            out = subprocess.run(
                ["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"],
                capture_output=True, text=True, timeout=2, check=False,
                **_subprocess_kwargs(text=True),
            )
            m = re.search(r"\"([\d,]+)\s*K\"", out.stdout or "")
            if m:
                return round(int(m.group(1).replace(",", "")) / 1024.0, 1)
        except Exception:
            pass
        return 0.0
    try:
        out = subprocess.run(
            ["ps", "-o", "rss=", "-p", str(pid)],
            capture_output=True, text=True, timeout=1, check=False,
        )
        kb = int((out.stdout or "").strip() or "0")
        return round(kb / 1024.0, 1)
    except Exception:
        return 0.0


class _InstallCancelled(Exception):
    pass


class SfxEngineManager:
    """Manages isolated Stable Audio SFX worker lifecycle, install, and inference."""

    def __init__(
        self,
        base_dir: Path,
        work_dir: Path,
        bundle_dir: Optional[Path] = None,
        addon_manager: Optional[Any] = None,
        models_dir: Optional[Path] = None,
        sfx_out_dir: Optional[Path] = None,
    ) -> None:
        self.base_dir = base_dir
        self.models_root = Path(models_dir).resolve() if models_dir is not None else (base_dir / "models")
        self.bundle_dir = bundle_dir or base_dir
        self.work_dir = work_dir
        self.sfx_out_dir = Path(sfx_out_dir).resolve() if sfx_out_dir is not None else (self.work_dir.parent / "sfx")
        self.work_dir.mkdir(parents=True, exist_ok=True)
        self.addon_manager = addon_manager
        self._lock = threading.RLock()
        # Cold-start lifecycle lock (worker boot + optional warmup can take up to 30-180s).
        # get_status()/unload() only take self._lock so polling never waits on startup.
        self._start_lock = threading.Lock()
        self._infer_lock = threading.Lock()
        self._infer_owner_tid: Optional[int] = None
        self._proc: Optional[subprocess.Popen] = None
        self._worker_token: str = ""
        self._port: int = self._resolve_port()
        self._before_start_hook: Optional[Any] = None
        self._status_cache: Optional[Tuple[float, dict]] = None
        self._install_cancel: threading.Event = threading.Event()
        self._install_proc: Optional[subprocess.Popen] = None
        self._install_state: Dict[str, Any] = {
            "state": "idle",
            "stage": "",
            "model_id": "",
            "percent": 0,
            "downloaded_mb": 0.0,
            "total_mb": 0.0,
            "speed_mbps": 0.0,
            "message": "",
            "error": "",
        }
        if os.environ.get("SONORA_DISABLE_ENGINE_ATEXIT") != "1":
            atexit.register(self.shutdown)

    def invalidate_status_cache(self) -> None:
        self._status_cache = None

    def set_addon_manager(self, addon_manager: Any) -> None:
        self.addon_manager = addon_manager
        self.invalidate_status_cache()

    def set_before_start_hook(self, hook: Optional[Any]) -> None:
        """Register a callback invoked before activating MLX SFX worker (for single-slot memory eviction)."""
        self._before_start_hook = hook

    def gguf_model_path(self, model_key: str, *, precision: str = "q8_0") -> Path:
        spec = SFX_MODEL_MAP.get(model_key) or SFX_MODEL_MAP[DEFAULT_SFX_MODEL_KEY]
        if (precision or "q8_0").strip().lower() == "f16":
            addon_id = str(spec.get("gguf_f16_addon_id") or "")
            if self.addon_manager is not None and addon_id:
                try:
                    addon_paths = self.addon_manager.addon_file_paths(addon_id)
                    if addon_paths and addon_paths[0].is_file() and addon_paths[0].stat().st_size > 0:
                        return addon_paths[0]
                except Exception:
                    pass
            if addon_id:
                direct_addon = self.models_root / "audiocpp" / addon_id / str(spec["gguf_f16_filename"])
                if direct_addon.is_file() and direct_addon.stat().st_size > 0:
                    return direct_addon
            return self.models_root / "sfx" / "gguf" / str(spec["gguf_f16_filename"])
        return self.models_root / "sfx" / "gguf" / str(spec["gguf_filename"])

    def _resolve_f16_gguf(self, model_key: Optional[str] = None) -> Optional[Path]:
        """Locate an installed Stable Audio 3 F16 GGUF (preferring addon_manager weights)."""
        primary = (model_key or self.get_active_model_id()).strip()
        ordered_keys: List[str] = []
        for cand in (primary, "medium", "small-music", "small-sfx"):
            if cand in SFX_MODEL_MAP and cand not in ordered_keys:
                ordered_keys.append(cand)
        for key in ordered_keys:
            p = self.gguf_model_path(key, precision="f16")
            if p.is_file() and p.stat().st_size > 0:
                return p
        return None

    def resolve_audio_conditioning_gguf(
        self,
        model_key: Optional[str] = None,
        *,
        prefer_f16: bool = True,
    ) -> Optional[Path]:
        """Locate an installed Stable Audio 3 GGUF (F16 preferred, Q8_0 fallback) for audiocpp_server."""
        primary = (model_key or self.get_active_model_id()).strip()
        ordered_keys: List[str] = []
        for cand in (primary, "medium", "small-music", "small-sfx"):
            if cand in SFX_MODEL_MAP and cand not in ordered_keys:
                ordered_keys.append(cand)
        if prefer_f16:
            for prec in ("f16", "q8_0"):
                for key in ordered_keys:
                    p = self.gguf_model_path(key, precision=prec)
                    if p.is_file() and p.stat().st_size > 0:
                        return p
            return None
        for key in ordered_keys:
            for prec in ("q8_0", "f16"):
                p = self.gguf_model_path(key, precision=prec)
                if p.is_file() and p.stat().st_size > 0:
                    return p
        return None

    def audio_conditioning_capabilities(self, model_key: Optional[str] = None) -> Dict[str, Any]:
        """Return cross-platform capability metadata for init_audio / inpaint_audio / continuation."""
        gguf = self.resolve_audio_conditioning_gguf(model_key, prefer_f16=True)
        f16_gguf = self._resolve_f16_gguf(model_key)
        installed_f16_models: List[str] = []
        for spec in SFX_MODEL_CATALOG:
            fp = self.gguf_model_path(spec["id"], precision="f16")
            if fp.is_file() and fp.stat().st_size > 0:
                installed_f16_models.append(spec["id"])
        active_prec = ""
        if gguf is not None:
            active_prec = "f16" if gguf.name.lower().endswith("-f16.gguf") else "q8_0"
        return {
            "supported": True,
            "routes_via_audiocpp": audio_conditioning_routes_via_audiocpp(),
            "backend": AUDIO_CONDITIONING_BACKEND,
            "modes": ["init_audio", "inpaint_audio", "continuation"],
            "mlx_same_encoder_available": False,
            "gguf_ready": gguf is not None,
            "gguf_path": str(gguf) if gguf is not None else "",
            "f16_ready": f16_gguf is not None,
            "f16_path": str(f16_gguf) if f16_gguf is not None else "",
            "audio_conditioning_ready": gguf is not None,
            "active_precision": active_prec,
            "installed_f16_models": installed_f16_models,
        }

    def _scan_gguf_model(self, model_key: str, *, prefer_f16: bool = True) -> Tuple[Optional[Path], float, float]:
        precisions = ("f16", "q8_0") if prefer_f16 else ("q8_0", "f16")
        for prec in precisions:
            p = self.gguf_model_path(model_key, precision=prec)
            if p.is_file() and p.stat().st_size > 0:
                sz = p.stat().st_size
                return p, round(sz / (1024 ** 3), 2), round(sz / (1024 ** 2), 1)
        return None, 0.0, 0.0

    @staticmethod
    def _truncate_log_if_large(log_path: Path) -> None:
        try:
            if log_path.is_file() and log_path.stat().st_size > MAX_LOG_BYTES:
                data = log_path.read_bytes()[-512 * 1024 :]
                log_path.write_bytes(data)
        except OSError:
            pass

    @staticmethod
    def _resolve_port() -> int:
        raw = os.environ.get("SFX_PORT", "").strip()
        if raw.isdigit() and 1 <= int(raw) <= 65535:
            return int(raw)
        return DEFAULT_SFX_PORT

    def _base_url(self) -> str:
        return f"http://127.0.0.1:{self._port}"

    def _pid_file(self) -> Path:
        return self.work_dir / "sfx_worker.pid"

    def _token_file(self) -> Path:
        return self.work_dir / "sfx_worker.token"

    def _read_worker_token(self) -> str:
        if self._worker_token:
            return self._worker_token
        try:
            tf = self._token_file()
            if tf.is_file():
                tok = tf.read_text(encoding="utf-8").strip()
                if tok:
                    self._worker_token = tok
                    return tok
        except OSError:
            pass
        return ""

    @staticmethod
    def _measure_wav_peak_db(wav_bytes: bytes) -> float:
        """Compute sample peak in dBFS directly from PCM16/24/32 WAV bytes."""
        try:
            with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
                sw = wf.getsampwidth()
                nframes = wf.getnframes()
                if nframes <= 0 or sw not in (2, 3, 4):
                    return -120.0
                raw = wf.readframes(nframes)
            import numpy as np

            if sw == 2:
                arr = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
            elif sw == 3:
                u8 = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3).astype(np.int32)
                val = u8[:, 0] | (u8[:, 1] << 8) | (u8[:, 2] << 16)
                arr = ((val ^ 0x800000) - 0x800000).astype(np.float32) / 8388608.0
            else:
                arr = np.frombuffer(raw, dtype="<i4").astype(np.float32) / 2147483648.0
            if arr.size == 0:
                return -120.0
            peak = float(np.max(np.abs(arr)))
            if peak <= 1e-9:
                return -120.0
            return round(20.0 * math.log10(peak), 2)
        except Exception:
            return 0.0

    def _log_file(self) -> Path:
        return self.work_dir / "sfx_worker.log"

    def _active_model_file(self) -> Path:
        return self.work_dir / "active_model.txt"

    def get_active_model_id(self) -> str:
        mf = self._active_model_file()
        try:
            if mf.is_file():
                val = mf.read_text(encoding="utf-8").strip()
                if val in SFX_MODEL_MAP:
                    return val
        except OSError:
            pass
        return DEFAULT_SFX_MODEL_KEY

    def _persist_active_model_id(self, model_id: str) -> None:
        self.work_dir.mkdir(parents=True, exist_ok=True)
        mf = self._active_model_file()
        tmp = mf.with_suffix(".txt.tmp")
        tmp.write_text(f"{model_id}\n", encoding="utf-8")
        os.replace(tmp, mf)

    def get_active_repo_id(self) -> str:
        return active_sfx_model_id(self.get_active_model_id())

    def select_model(self, model_id: str) -> dict:
        mid = (model_id or "").strip()
        if mid not in SFX_MODEL_MAP:
            raise ValueError(f"Unknown Stable Audio 3 model: {mid}")
        with self._lock:
            self._persist_active_model_id(mid)
            target_repo = self.get_active_repo_id()
            health = self._probe_worker_health()
            if health is not None and (health.get("model_id") or "") != target_repo:
                self.unload()
            self.invalidate_status_cache()
        return self.get_status(force=True)

    def delete_model(self, model_id: str) -> dict:
        mid = (model_id or "").strip()
        if mid not in SFX_MODEL_MAP:
            raise ValueError(f"Unknown Stable Audio 3 model: {mid}")
        with self._lock:
            if (
                self._install_state.get("state") == "running"
                and self._install_state.get("model_id") == mid
            ):
                raise RuntimeError(f"模型 {mid} 正在下载中，请稍后再试。")
            if is_apple_silicon():
                target_repo = SFX_MODEL_MAP[mid]["repo_id"]
                health = self._probe_worker_health()
                if health is not None and (health.get("model_id") or "") == target_repo:
                    self.unload()
                cache_dir = _hf_repo_cache_dir(target_repo)
                if cache_dir.is_dir():
                    shutil.rmtree(cache_dir)
            else:
                if self.addon_manager is not None and getattr(self.addon_manager, "_loaded_model_id", "") == "addon-stable-audio":
                    self.addon_manager.unload()
                p = self.gguf_model_path(mid)
                p.unlink(missing_ok=True)
                p.with_suffix(p.suffix + ".part").unlink(missing_ok=True)
            self.invalidate_status_cache()
        return self.get_status(force=True)

    def _loopback_request(
        self,
        path: str,
        payload: Optional[dict] = None,
        method: str = "GET",
        timeout: int = 10,
    ) -> Tuple[int, dict]:
        url = f"{self._base_url()}{path}"
        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        headers: Dict[str, str] = {"Content-Type": "application/json"} if payload is not None else {}
        token = self._read_worker_token()
        if token:
            headers["X-Sonora-Worker-Token"] = token
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with _LOOPBACK_OPENER.open(req, timeout=timeout) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                try:
                    parsed = json.loads(raw) if raw.strip() else {}
                except json.JSONDecodeError as exc:
                    raise RuntimeError(f"SFX worker returned invalid JSON: {raw[:200]}") from exc
                return resp.status, parsed
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", errors="ignore")[:500]
            try:
                err_obj = json.loads(body)
                detail = err_obj.get("detail") or body
            except Exception:
                detail = body
            raise RuntimeError(f"SFX worker HTTP {e.code}: {detail}") from e
        except (urllib.error.URLError, http.client.HTTPException, ConnectionError) as e:
            if isinstance(getattr(e, "reason", None), TimeoutError):
                raise TimeoutError(str(e)) from e
            raise RuntimeError(f"SFX worker connection error: {e}") from e

    def _find_managed_pids(self) -> List[int]:
        candidates: List[int] = []
        if self._proc is not None and self._proc.poll() is None:
            candidates.append(self._proc.pid)
        try:
            pf = self._pid_file()
            if pf.is_file():
                raw = pf.read_text(encoding="utf-8").strip()
                if raw.isdigit():
                    candidates.append(int(raw))
        except Exception:
            pass
        if IS_WINDOWS:
            verified_win: List[int] = []
            seen_win: set[int] = set()
            for pid in candidates:
                if pid <= 0 or pid in seen_win:
                    continue
                seen_win.add(pid)
                try:
                    out = subprocess.run(
                        ["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"],
                        capture_output=True, text=True, timeout=2, check=False,
                        **_subprocess_kwargs(text=True),
                    )
                    if "python" in (out.stdout or "").lower():
                        verified_win.append(pid)
                except Exception:
                    pass
            return verified_win

        try:
            out = subprocess.run(
                ["lsof", f"-tiTCP:{self._port}", "-sTCP:LISTEN"],
                capture_output=True, text=True, timeout=2, check=False,
            )
            for tok in (out.stdout or "").split():
                if tok.strip().isdigit():
                    candidates.append(int(tok.strip()))
        except Exception:
            pass
        verified: List[int] = []
        seen: set[int] = set()
        for pid in candidates:
            if pid <= 0 or pid in seen:
                continue
            seen.add(pid)
            try:
                cmd_out = subprocess.run(
                    ["ps", "-o", "command=", "-p", str(pid)],
                    capture_output=True, text=True, timeout=1, check=False,
                )
                if "sfx_worker.py" in (cmd_out.stdout or ""):
                    verified.append(pid)
            except Exception:
                pass
        return verified

    def _probe_worker_health(self) -> Optional[dict]:
        try:
            status, body = self._loopback_request("/health", timeout=2)
            if status == 200 and body.get("ok"):
                return body
        except Exception:
            pass
        return None

    def is_running(self) -> bool:
        if not is_apple_silicon():
            return False
        if self._proc is not None and self._proc.poll() is not None:
            self._proc = None
        try:
            status, body = self._loopback_request("/health", timeout=0.5)
            return status == 200 and bool(body.get("ok"))
        except Exception:
            return False

    def get_status(self, force: bool = False) -> dict:
        with self._lock:
            inst_copy = dict(self._install_state)
        now = time.monotonic()
        if (
            not force
            and inst_copy.get("state") != "running"
            and self._status_cache is not None
            and (now - self._status_cache[0]) < 2.5
        ):
            cached = dict(self._status_cache[1])
            cached["install"] = inst_copy
            return cached

        apple_si = is_apple_silicon()
        if apple_si:
            env_ready = check_sfx_env_ready(self.base_dir, models_dir=self.models_root)
        else:
            from breeze_engine import AUDIOCPP_VERSION, find_audiocpp_binary, is_binary_at_least, probe_binary_version
            _bin = find_audiocpp_binary(self.base_dir, models_dir=self.models_root)
            env_ready = bool(_bin is not None and is_binary_at_least(probe_binary_version(_bin), AUDIOCPP_VERSION))
        active_mid = self.get_active_model_id()
        active_repo = self.get_active_repo_id()

        models_status: List[Dict[str, Any]] = []
        installed_models: List[str] = []
        active_snap = None
        active_size_gb = 0.0

        for spec in SFX_MODEL_CATALOG:
            mid = spec["id"]
            model_max_dur = int(spec.get("max_duration", 120))
            if apple_si:
                repo = spec["repo_id"]
                snap, sz_gb, sz_mb = _scan_hf_repo_snapshot(repo)
                display_size_gb = spec["size_gb"]
            else:
                snap, sz_gb, sz_mb = self._scan_gguf_model(mid, prefer_f16=True)
                if snap is not None and snap.name.lower().endswith("-f16.gguf"):
                    repo = f"audio-cpp/audio.cpp-gguf/{spec['gguf_f16_filename']}"
                    display_size_gb = spec["gguf_f16_size_gb"]
                else:
                    repo = f"audio-cpp/audio.cpp-gguf/{spec['gguf_filename']}"
                    display_size_gb = spec["gguf_size_gb"]
            is_inst = snap is not None
            if is_inst:
                installed_models.append(mid)
            if mid == active_mid:
                active_snap = snap
                active_size_gb = sz_gb
                if not apple_si:
                    active_repo = repo
            f16_path = self.gguf_model_path(mid, precision="f16")
            f16_installed = bool(f16_path.is_file() and f16_path.stat().st_size > 0)
            models_status.append({
                "id": mid,
                "repo_id": repo,
                "label_zh": spec["label_zh"],
                "label_en": spec["label_en"],
                "desc_zh": spec["desc_zh"],
                "desc_en": spec["desc_en"],
                "size_gb": display_size_gb,
                "gguf_f16_addon_id": spec["gguf_f16_addon_id"],
                "gguf_f16_size_gb": spec["gguf_f16_size_gb"],
                "gguf_f16_installed": f16_installed,
                "f16_ready": f16_installed,
                "gguf_f16_path": str(f16_path) if f16_installed else "",
                "supports_audio_conditioning": True,
                "audio_conditioning_backend": AUDIO_CONDITIONING_BACKEND,
                "max_duration": model_max_dur,
                "installed": is_inst,
                "size_mb": sz_mb,
                "recommended": spec["recommended"],
                "capabilities": list(spec["capabilities"]),
                "license_tier": spec["license_tier"],
                "license_label_zh": spec["license_label_zh"],
                "license_label_en": spec["license_label_en"],
                "license_note": spec["license_note"],
            })

        active_model_ready = active_snap is not None
        if apple_si:
            health = self._probe_worker_health()
            running = health is not None
            model_loaded = bool(health.get("model_loaded")) if health else False
            active_max_dur = int(
                (health.get("max_duration") if health and health.get("max_duration") else None)
                or next((m["max_duration"] for m in models_status if m["id"] == active_mid), 120)
            )
            pids = self._find_managed_pids() if running else []
            mem_mb = sum(_pid_rss_mb(p) for p in pids) if pids else 0.0
            peak_gb = float(health.get("peak_memory_gb", 0.0)) if health else 0.0
            if model_loaded and peak_gb > 0 and mem_mb < peak_gb * 1024 * 0.5:
                mem_mb = round(max(mem_mb, peak_gb * 1024), 1)
            loaded_mid = (health.get("model_id") or "") if health else ""
            backend_name = "mlx-metal"
        else:
            ast = self.addon_manager.get_status() if self.addon_manager is not None else {}
            loaded_addon_mid = str(ast.get("loaded_model_id") or "")
            running = bool(ast.get("running") and loaded_addon_mid.startswith("addon-stable-audio"))
            model_loaded = running
            active_max_dur = int(next((m["max_duration"] for m in models_status if m["id"] == active_mid), 380))
            mem_mb = float(ast.get("memory_mb") or 0.0) if running else 0.0
            loaded_mid = active_repo if running else ""
            backend_name = "audiocpp-gguf"
        ac_caps = self.audio_conditioning_capabilities(active_mid)
        res = {
            "supported": True,
            "ready": bool(env_ready and active_model_ready),
            "env_ready": env_ready,
            "model_ready": active_model_ready,
            "active_model_id": active_mid,
            "active_model_ready": active_model_ready,
            "max_duration": active_max_dur,
            "any_model_installed": bool(installed_models),
            "installed_models": installed_models,
            "models": models_status,
            "model_size_gb": active_size_gb,
            "model_id": active_repo,
            "loaded_model_id": loaded_mid,
            "running": running,
            "model_loaded": model_loaded,
            "memory_mb": round(mem_mb, 1),
            "port": self._port,
            "backend": backend_name,
            "f16_ready": bool(ac_caps["f16_ready"]),
            "installed_f16_models": list(ac_caps["installed_f16_models"]),
            "supports_audio_conditioning": True,
            "audio_conditioning_ready": bool(ac_caps["gguf_ready"]),
            "audio_conditioning_backend": AUDIO_CONDITIONING_BACKEND,
            "audio_conditioning": ac_caps,
            "device_name": detect_apple_chip_name(),
            "install": inst_copy,
            "license_tier": "community_commercial",
            "license_label_zh": "社区限额商用",
            "license_label_en": "Community (<$1M)",
            "license_note": "Stability AI Community License — free commercial use under $1M annual revenue",
        }
        self._status_cache = (now, dict(res))
        return res

    def ensure_running(self, warmup: bool = False) -> dict:
        before_hook = self._before_start_hook
        if before_hook is not None:
            before_hook()
        with self._start_lock:
            active_mid = self.get_active_model_id()
            active_repo = self.get_active_repo_id()
            health = self._probe_worker_health()
            if health is not None and (health.get("model_id") or "") != active_repo:
                self.unload()
                health = None

            if health is None:
                py = find_sfx_python(self.base_dir, models_dir=self.models_root)
                if py is None or not check_sfx_env_ready(self.base_dir, models_dir=self.models_root):
                    raise RuntimeError("本地音效环境尚未安装，请先前往「引擎与设置」点击下载安装。")
                snap, _ = find_sfx_model_snapshot(active_repo)
                if snap is None:
                    label = SFX_MODEL_MAP.get(active_mid, {}).get("label_zh", active_mid)
                    raise RuntimeError(f"当前选中的 {label} 权重尚未下载，请前往「引擎与设置」点击一键下载。")

                worker_script = self.bundle_dir / "sfx_worker.py"
                if not worker_script.is_file():
                    worker_script = self.base_dir / "sfx_worker.py"
                if not worker_script.is_file():
                    raise RuntimeError(f"找不到音效服务脚本: {worker_script}")

                log_file = self._log_file()
                self._truncate_log_if_large(log_file)
                token = secrets.token_urlsafe(32)
                self._worker_token = token
                try:
                    tf = self._token_file()
                    tf.write_text(token, encoding="utf-8")
                    if os.name == "posix":
                        os.chmod(tf, 0o600)
                except OSError:
                    pass
                env = os.environ.copy()
                env["PYTHONUNBUFFERED"] = "1"
                env["SONORA_SFX_WORKER_TOKEN"] = token
                sfx_out_dir = self.sfx_out_dir
                sfx_out_dir.mkdir(parents=True, exist_ok=True)
                log_fh = open(log_file, "a", encoding="utf-8")
                try:
                    with self._lock:
                        proc = subprocess.Popen(
                            [
                                str(py),
                                str(worker_script),
                                "--host",
                                "127.0.0.1",
                                "--port",
                                str(self._port),
                                "--model",
                                active_repo,
                                "--allowed-out-dir",
                                str(sfx_out_dir),
                            ],
                            cwd=str(self.base_dir),
                            stdout=log_fh,
                            stderr=subprocess.STDOUT,
                            env=env,
                            **_subprocess_kwargs(new_group=True),
                        )
                        self._proc = proc
                        try:
                            self._pid_file().write_text(str(proc.pid), encoding="utf-8")
                        except Exception:
                            pass
                finally:
                    log_fh.close()

                deadline = time.time() + 30.0
                while time.time() < deadline:
                    if proc.poll() is not None:
                        tail = ""
                        try:
                            tail = log_file.read_text(encoding="utf-8", errors="ignore")[-400:]
                        except Exception:
                            pass
                        self.invalidate_status_cache()
                        raise RuntimeError(f"SFX 引擎启动失败（进程退出 {proc.returncode}）：{tail}")
                    health = self._probe_worker_health()
                    if health is not None:
                        break
                    time.sleep(0.25)
                else:
                    self.unload()
                    raise RuntimeError("SFX 引擎启动超时（30s），已清理超时进程。")

            if warmup and not health.get("model_loaded"):
                try:
                    self._loopback_request("/load", payload={}, method="POST", timeout=180)
                except TimeoutError as exc:
                    self.unload()
                    raise RuntimeError("SFX 模型预热超时（180s），已重置进程。") from exc

            self.invalidate_status_cache()
        return self.get_status(force=True)

    def generate(
        self,
        *,
        prompt: str,
        out_path: Path,
        duration: float = 5.0,
        steps: int = 8,
        cfg_scale: float = 1.0,
        negative_prompt: Optional[str] = None,
        seed: Optional[int] = None,
        track_type: str = "sfx",
        normalize: bool = True,
        audio_path: Optional[Path] = None,
        audio_input_kind: Optional[str] = None,
        init_noise_level: float = 0.5,
        inpaint_mask_start_sec: Optional[Any] = None,
        inpaint_mask_end_sec: Optional[Any] = None,
        prefer_f16: bool = True,
    ) -> dict:
        audio_conditioned = audio_path is not None or bool((audio_input_kind or "").strip())
        if audio_conditioned or not is_apple_silicon():
            if self.addon_manager is None:
                raise RuntimeError("Stable Audio 3 GGUF 引擎尚未连接 audio.cpp 管理器。")
            active_mid = self.get_active_model_id()
            spec = SFX_MODEL_MAP.get(active_mid) or SFX_MODEL_MAP[DEFAULT_SFX_MODEL_KEY]
            if audio_conditioned:
                gguf_path = self.resolve_audio_conditioning_gguf(active_mid, prefer_f16=prefer_f16)
                if gguf_path is None:
                    raise RuntimeError(
                        "音频引导 / 局部重绘 / 续写需要已安装的 Stable Audio 3 GGUF（如 Medium F16 / Q8_0），"
                        "请前往「引擎与设置」下载安装（macOS mlx-audio 不含 SAME 编码器，均由 audio.cpp 统一执行）。"
                    )
            else:
                precisions = ("f16", "q8_0") if prefer_f16 else ("q8_0", "f16")
                gguf_path = None
                for prec in precisions:
                    cand = self.gguf_model_path(active_mid, precision=prec)
                    if cand.is_file() and cand.stat().st_size > 0:
                        gguf_path = cand
                        break
                if gguf_path is None:
                    raise RuntimeError(
                        f"当前选中的 {spec['label_zh']} GGUF 权重尚未下载，请前往「引擎与设置」一键下载。"
                    )
            t0 = time.perf_counter()
            from sfx_worker import format_track_prompt
            eff_prompt = format_track_prompt(prompt, track_type)
            max_dur = float(spec.get("max_duration", 120))
            dur = max(0.5, min(float(duration), max_dur))
            gguf_kwargs: Dict[str, Any] = {
                "gguf_path": gguf_path,
                "prompt": eff_prompt,
                "duration_sec": dur,
                "negative_prompt": (negative_prompt or "").strip(),
                "steps": int(steps),
                "cfg_scale": float(cfg_scale),
                "seed": seed,
                "timeout": 480 if dur > 60.0 else 240,
            }
            if audio_conditioned:
                gguf_kwargs.update({
                    "audio_path": audio_path,
                    "audio_input_kind": audio_input_kind,
                    "init_noise_level": float(init_noise_level),
                    "inpaint_mask_start_sec": inpaint_mask_start_sec,
                    "inpaint_mask_end_sec": inpaint_mask_end_sec,
                })
            wav_bytes, sr = self.addon_manager.generate_stable_audio_gguf(**gguf_kwargs)
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_bytes(wav_bytes)
            peak_db = self._measure_wav_peak_db(wav_bytes)
            self.invalidate_status_cache()
            return {
                "ok": True,
                "out_path": str(out_path),
                "sample_rate": sr,
                "duration": round(dur, 3),
                "elapsed_sec": round(time.perf_counter() - t0, 2),
                "seed": seed,
                "cfg_scale": float(cfg_scale),
                "steps": int(steps),
                "effective_prompt": eff_prompt,
                "track_type": (track_type or "sfx").strip().lower(),
                "normalized": False,
                "peak_db": peak_db,
                "backend": AUDIO_CONDITIONING_BACKEND,
                "audio_input_kind": (audio_input_kind or "").strip().lower() if audio_conditioned else "",
            }

        with self._infer_lock:
            self._infer_owner_tid = threading.get_ident()
            try:
                self.ensure_running(warmup=False)
                payload: Dict[str, Any] = {
                    "prompt": prompt,
                    "duration": float(duration),
                    "steps": int(steps),
                    "cfg_scale": float(cfg_scale),
                    "out_path": str(out_path),
                    "track_type": (track_type or "sfx").strip().lower(),
                    "normalize": bool(normalize),
                }
                if negative_prompt and negative_prompt.strip():
                    payload["negative_prompt"] = negative_prompt.strip()
                if seed is not None:
                    payload["seed"] = int(seed)

                req_timeout = 360 if float(duration) > 30.0 else 240
                try:
                    _, res = self._loopback_request("/generate", payload=payload, method="POST", timeout=req_timeout)
                except TimeoutError as exc:
                    self.unload(fast=True)
                    raise RuntimeError(f"音频生成超时（{req_timeout}s），已自动重置引擎进程，请重试。") from exc
                if not res.get("ok"):
                    raise RuntimeError(res.get("detail") or "SFX generation failed")
                self.invalidate_status_cache()
                return res
            finally:
                self._infer_owner_tid = None

    def is_busy(self) -> bool:
        return self._infer_lock.locked() or self._start_lock.locked()

    def unload(self, fast: bool = False, force: bool = False) -> dict:
        """Unload weights and stop the worker process completely so macOS/Win/Linux reclaims memory."""
        if not is_apple_silicon() and self.addon_manager is not None:
            try:
                res = self.addon_manager.unload(fast=fast, force=force)
                if isinstance(res, dict) and res.get("skipped_busy"):
                    return {"ok": True, "skipped_busy": True, "running": True}
            except Exception:
                pass
            self.invalidate_status_cache()
            if fast:
                return {"ok": True, "running": False, "model_loaded": False}
            return self.get_status(force=True)
        is_owner = threading.get_ident() == self._infer_owner_tid
        acquired = False if is_owner else self._infer_lock.acquire(timeout=0.2 if fast else 1.5)
        if not is_owner and not acquired and not force:
            return {"ok": True, "skipped_busy": True, "running": True}
        http_timeout = 0.5 if fast else 5
        wait_sec = 1.0 if fast else 4.0
        try:
            with self._lock:
                try:
                    self._loopback_request("/unload", payload={}, method="POST", timeout=http_timeout)
                except Exception:
                    pass
                pids = self._find_managed_pids()
                for pid in pids:
                    try:
                        if IS_WINDOWS:
                            subprocess.run(
                                ["taskkill", "/PID", str(pid), "/T", "/F"],
                                capture_output=True, check=False, timeout=5, **_subprocess_kwargs(),
                            )
                        else:
                            os.kill(pid, signal.SIGTERM)
                    except ProcessLookupError:
                        pass
                    except Exception:
                        pass
                if pids and not IS_WINDOWS:
                    deadline = time.time() + wait_sec
                    while time.time() < deadline:
                        if not self._find_managed_pids():
                            break
                        time.sleep(0.1)
                    for pid in self._find_managed_pids():
                        try:
                            os.kill(pid, signal.SIGKILL)
                        except Exception:
                            pass
                self._proc = None
                self._worker_token = ""
        finally:
            if acquired:
                self._infer_lock.release()
            try:
                self._pid_file().unlink(missing_ok=True)
                self._token_file().unlink(missing_ok=True)
            except Exception:
                pass
            self.invalidate_status_cache()
        if fast:
            return {"ok": True, "running": False, "model_loaded": False}
        return self.get_status(force=True)

    def shutdown(self, fast: bool = False) -> None:
        try:
            self.unload(fast=fast, force=True)
        except Exception:
            pass

    def is_installing(self) -> bool:
        with self._lock:
            return self._install_state.get("state") == "running"

    def cancel_install(self) -> dict:
        with self._lock:
            was_installing = self._install_state.get("state") == "running"
            self._install_cancel.set()
            proc = self._install_proc
            mid = self._install_state.get("model_id") or self.get_active_model_id()
            if was_installing:
                prev = self._install_state
                self._install_state = {
                    "state": "idle",
                    "stage": "",
                    "model_id": mid,
                    "percent": 0,
                    "downloaded_mb": prev.get("downloaded_mb", 0.0),
                    "total_mb": prev.get("total_mb", 0.0),
                    "speed_mbps": 0.0,
                    "message": "已取消下载",
                    "error": "",
                }
                self.invalidate_status_cache()
        if proc is not None and proc.poll() is None:
            try:
                proc.terminate()
                proc.wait(timeout=3.0)
            except subprocess.TimeoutExpired:
                proc.kill()
            except OSError:
                pass
        return {"ok": True, "cancelled": bool(was_installing), "was_installing": bool(was_installing)}

    def start_install(self, model_id: Optional[str] = None) -> dict:
        target_mid = (model_id or "").strip() or self.get_active_model_id()
        if target_mid not in SFX_MODEL_MAP:
            raise ValueError(f"Unknown Stable Audio 3 model: {target_mid}")
        with self._lock:
            if self._install_state.get("state") == "running":
                running_mid = self._install_state.get("model_id") or ""
                if running_mid and running_mid != target_mid:
                    raise RuntimeError(f"正在下载 {running_mid}，请等待当前下载完成后再下载 {target_mid}。")
                return dict(self._install_state)
            self._persist_active_model_id(target_mid)
            target_repo = active_sfx_model_id(target_mid)
            health = self._probe_worker_health()
            if health is not None and (health.get("model_id") or "") != target_repo:
                self.unload()
            label = SFX_MODEL_MAP[target_mid]["label_zh"]
            est_total_mb = round(float(SFX_MODEL_MAP[target_mid]["size_gb"]) * 1024.0, 1)
            cancel_ev = threading.Event()
            self._install_cancel = cancel_ev
            self._install_state = {
                "state": "running",
                "stage": "init",
                "model_id": target_mid,
                "percent": 2,
                "downloaded_mb": 0.0,
                "total_mb": est_total_mb,
                "speed_mbps": 0.0,
                "message": f"准备下载安装 {label}…",
                "error": "",
            }
            self.invalidate_status_cache()
        threading.Thread(
            target=self._install_worker,
            args=(target_mid, cancel_ev),
            daemon=True,
            name=f"sfx-install-{target_mid}",
        ).start()
        return dict(self._install_state)

    def _set_install(
        self,
        state: str,
        stage: str,
        percent: int,
        message: str,
        model_id: str = "",
        downloaded_mb: Optional[float] = None,
        total_mb: Optional[float] = None,
        speed_mbps: Optional[float] = None,
        error: str = "",
        expected_cancel_ev: Optional[threading.Event] = None,
    ) -> None:
        with self._lock:
            if expected_cancel_ev is not None and self._install_cancel is not expected_cancel_ev:
                return
            prev = self._install_state
            self._install_state = {
                "state": state,
                "stage": stage,
                "model_id": model_id or prev.get("model_id") or self.get_active_model_id(),
                "percent": max(0, min(100, int(percent))),
                "downloaded_mb": round(
                    float(prev.get("downloaded_mb", 0.0) if downloaded_mb is None else downloaded_mb), 1
                ),
                "total_mb": round(float(prev.get("total_mb", 0.0) if total_mb is None else total_mb), 1),
                "speed_mbps": round(
                    float(prev.get("speed_mbps", 0.0) if speed_mbps is None else speed_mbps), 1
                ),
                "message": message,
                "error": error,
            }
            self.invalidate_status_cache()

    @staticmethod
    def _find_uv_binary() -> Optional[str]:
        found = shutil.which("uv")
        if found:
            return found
        if IS_WINDOWS:
            cands = (
                Path.home() / ".local" / "bin" / "uv.exe",
                Path(os.environ.get("LOCALAPPDATA", "")) / "uv" / "uv.exe",
                Path.home() / ".cargo" / "bin" / "uv.exe",
            )
        else:
            cands = (
                Path.home() / ".local" / "bin" / "uv",
                Path("/opt/homebrew/bin/uv"),
                Path("/usr/local/bin/uv"),
            )
        for cand in cands:
            if _is_executable_file(cand):
                return str(cand)
        return None

    def _run_install_cmd(
        self,
        cmd: List[str],
        step_label: str,
        env: Optional[dict] = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> None:
        if cancel_event is not None and cancel_event.is_set():
            raise _InstallCancelled()
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            env=env,
            **_subprocess_kwargs(text=True),
        )
        with self._lock:
            self._install_proc = proc
        try:
            deadline = time.monotonic() + 900.0
            while True:
                if cancel_event is not None and cancel_event.is_set():
                    proc.terminate()
                    try:
                        proc.communicate(timeout=3.0)
                    except subprocess.TimeoutExpired:
                        proc.kill()
                        proc.communicate()
                    raise _InstallCancelled()
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    proc.kill()
                    proc.communicate()
                    raise RuntimeError(f"{step_label}超时（>900s），已终止。")
                try:
                    stdout, stderr = proc.communicate(timeout=min(0.25, remaining))
                    break
                except subprocess.TimeoutExpired:
                    continue
        finally:
            with self._lock:
                if self._install_proc is proc:
                    self._install_proc = None
        if proc.returncode != 0:
            tail = (stderr or stdout or f"exit {proc.returncode}").strip()[-400:]
            raise RuntimeError(f"{step_label}失败：{tail}")

    def _download_gguf_with_resume(
        self,
        url: str,
        dest: Path,
        expected_bytes: int,
        label: str,
        mid: str,
        cancel_event: Optional[threading.Event] = None,
    ) -> None:
        dest.parent.mkdir(parents=True, exist_ok=True)
        part = dest.with_suffix(dest.suffix + ".part")
        samples = deque([(time.monotonic(), part.stat().st_size if part.is_file() else 0)])
        last_update = 0.0

        def report(downloaded):
            nonlocal last_update
            now = time.monotonic()
            if now - last_update < 0.15 and downloaded < expected_bytes:
                return
            last_update = now
            prog = _compute_download_progress(downloaded, expected_bytes, samples, now, min_pct=10, max_pct=98)
            self._set_install(
                "running", "weights", prog["percent"],
                _format_download_message(label, prog["downloaded_mb"], prog["total_mb"], prog["speed_mbps"]),
                mid, downloaded_mb=prog["downloaded_mb"], total_mb=prog["total_mb"],
                speed_mbps=prog["speed_mbps"], error="",
                expected_cancel_ev=cancel_event,
            )

        try:
            model_download.download(
                url, dest, part, expected_bytes, SFX_MODEL_MAP[mid]["gguf_sha256"],
                cancel_event or threading.Event(), report,
            )
        except model_download.Paused as exc:
            raise _InstallCancelled() from exc

    def _install_worker(
        self,
        target_model_key: Optional[str] = None,
        cancel_ev: Optional[threading.Event] = None,
    ) -> None:
        cancel = cancel_ev if cancel_ev is not None else self._install_cancel
        mid = (target_model_key or self.get_active_model_id()).strip()
        if mid not in SFX_MODEL_MAP:
            mid = DEFAULT_SFX_MODEL_KEY
        try:
            label = SFX_MODEL_MAP[mid]["label_zh"]
            if not is_apple_silicon():
                # Windows / Linux: use official audio.cpp v0.9.8 Stable Audio 3 GGUF (380s Medium / 120s Small)
                from breeze_engine import AUDIOCPP_VERSION, find_audiocpp_binary, is_binary_at_least, probe_binary_version
                existing_bin = find_audiocpp_binary(self.base_dir, models_dir=self.models_root)
                if existing_bin is None or not is_binary_at_least(probe_binary_version(existing_bin), AUDIOCPP_VERSION):
                    breeze_mgr = getattr(self.addon_manager, "breeze_manager", None) if self.addon_manager else None
                    if breeze_mgr is not None:
                        def _bin_cb(pct: int, dl_mb: float, tot_mb: float, spd: float, msg: str) -> None:
                            self._set_install(
                                "running", "runtime", max(2, min(10, int(round(2 + pct * 0.08)))),
                                msg, mid, downloaded_mb=dl_mb, total_mb=tot_mb, speed_mbps=spd, error="",
                                expected_cancel_ev=cancel,
                            )
                        breeze_mgr.ensure_binary_v098(progress_cb=_bin_cb)
                    else:
                        raise RuntimeError(f"请先安装 audiocpp_server {AUDIOCPP_VERSION}。")
                if cancel.is_set():
                    raise _InstallCancelled()
                dest = self.gguf_model_path(mid)
                if not dest.is_file() or dest.stat().st_size <= 0:
                    spec = SFX_MODEL_MAP[mid]
                    self._download_gguf_with_resume(
                        str(spec["gguf_url"]), dest, int(spec["gguf_size_bytes"]), label, mid,
                        cancel_event=cancel,
                    )
                _, size_gb, final_mb = self._scan_gguf_model(mid)
                self._set_install(
                    "done", "done", 100,
                    f"{label} 安装完成 ({size_gb} GB)，可立即生成。",
                    mid, downloaded_mb=final_mb, total_mb=final_mb, speed_mbps=0.0, error="",
                    expected_cancel_ev=cancel,
                )
                return

            uv_bin = self._find_uv_binary()
            if not uv_bin:
                hint = (
                    "powershell -ExecutionPolicy ByPass -c \"irm https://astral.sh/uv/install.ps1 | iex\""
                    if IS_WINDOWS
                    else "curl -LsSf https://astral.sh/uv/install.sh | sh"
                )
                raise RuntimeError(
                    f"未检测到 uv，无法创建本地 MLX 音效环境。你可以先安装 uv（{hint}），或改用内置 audio.cpp GGUF 引擎（无需安装 uv）。"
                )

            venv_dir = self.models_root / "sfx" / ".venv"
            py_bin = venv_dir / ("Scripts/python.exe" if IS_WINDOWS else "bin/python")
            repo_id = active_sfx_model_id(mid)
            label = SFX_MODEL_MAP[mid]["label_zh"]

            if not check_sfx_env_ready(self.base_dir, models_dir=self.models_root):
                self._set_install("running", "venv", 15, "正在创建独立 Python 3.12 音效与配乐环境…", mid, expected_cancel_ev=cancel)
                venv_dir.parent.mkdir(parents=True, exist_ok=True)
                self._run_install_cmd([uv_bin, "venv", "--python", "3.12", str(venv_dir)], "创建 Python 3.12 虚拟环境", cancel_event=cancel)
                if is_apple_silicon():
                    self._set_install("running", "deps", 35, "正在安装 mlx-audio 与 Metal 运行时…", mid, expected_cancel_ev=cancel)
                    self._run_install_cmd(
                        [
                            uv_bin, "pip", "install", "--python", str(py_bin),
                            "mlx-audio>=0.4.3", "soundfile", "scipy", "fastapi", "uvicorn",
                        ],
                        "安装 mlx-audio 依赖",
                        cancel_event=cancel,
                    )
                else:
                    use_cuda = has_nvidia_gpu()
                    self._set_install(
                        "running",
                        "deps",
                        30,
                        f"正在安装 PyTorch ({'CUDA' if use_cuda else 'CPU'}) 与 Diffusers 音效运行时…",
                        mid,
                        expected_cancel_ev=cancel,
                    )
                    torch_cmd = [uv_bin, "pip", "install", "--python", str(py_bin), "torch", "torchaudio"]
                    if use_cuda:
                        torch_cmd += ["--index-url", "https://download.pytorch.org/whl/cu124"]
                    self._run_install_cmd(torch_cmd, "安装 PyTorch 运行时", cancel_event=cancel)
                    self._run_install_cmd(
                        [
                            uv_bin, "pip", "install", "--python", str(py_bin),
                            "diffusers", "transformers", "accelerate", "safetensors", "einops",
                            "scipy", "soundfile", "fastapi", "uvicorn", "huggingface-hub",
                        ],
                        "安装 Diffusers 音效依赖",
                        cancel_event=cancel,
                    )

            if cancel.is_set():
                raise _InstallCancelled()
            snap, _ = find_sfx_model_snapshot(repo_id)
            fallback_bytes = int(float(SFX_MODEL_MAP[mid]["size_gb"]) * (1024 ** 3))
            total_bytes = _resolve_hf_repo_total_bytes(repo_id, fallback_bytes)
            total_mb = round(total_bytes / (1024.0 * 1024.0), 1)
            if snap is None:
                self._set_install(
                    "running",
                    "weights",
                    10,
                    _format_download_message(label, 0.0, total_mb, 0.0),
                    mid,
                    downloaded_mb=0.0,
                    total_mb=total_mb,
                    speed_mbps=0.0,
                    error="",
                    expected_cancel_ev=cancel,
                )
                stop_evt = threading.Event()
                samples: Deque[Tuple[float, int]] = deque()

                def _watch_blobs() -> None:
                    while not stop_evt.is_set() and not cancel.is_set():
                        dl_bytes = _measure_hf_blobs_bytes(repo_id)
                        prog = _compute_download_progress(
                            dl_bytes, total_bytes, samples, time.monotonic(), min_pct=10, max_pct=98
                        )
                        self._set_install(
                            "running",
                            "weights",
                            prog["percent"],
                            _format_download_message(
                                label, prog["downloaded_mb"], prog["total_mb"], prog["speed_mbps"]
                            ),
                            mid,
                            downloaded_mb=prog["downloaded_mb"],
                            total_mb=prog["total_mb"],
                            speed_mbps=prog["speed_mbps"],
                            error="",
                            expected_cancel_ev=cancel,
                        )
                        stop_evt.wait(0.4)

                watcher = threading.Thread(target=_watch_blobs, daemon=True, name=f"sfx-dl-watch-{mid}")
                watcher.start()
                try:
                    pinned_rev = str((SFX_MODEL_MAP.get(mid) or {}).get("revision") or "").strip()
                    rev_arg = f", revision={pinned_rev!r}" if pinned_rev else ""
                    dl_code = (
                        "from huggingface_hub import snapshot_download; "
                        f"snapshot_download({repo_id!r}{rev_arg})"
                    )
                    dl_env = os.environ.copy()
                    dl_env["HF_HUB_DISABLE_XET"] = "1"
                    self._run_install_cmd(
                        [str(py_bin), "-c", dl_code],
                        f"下载 {label} 权重",
                        env=dl_env,
                        cancel_event=cancel,
                    )
                finally:
                    stop_evt.set()
                    watcher.join(timeout=2.0)

            snap2, size_gb = find_sfx_model_snapshot(repo_id)
            if snap2 is None:
                raise RuntimeError("权重下载完成但未找到预期的 safetensors 文件。")

            final_mb = round(size_gb * 1024.0, 1) if size_gb > 0 else total_mb
            self._set_install(
                "done",
                "done",
                100,
                f"{label} 安装完成 ({size_gb} GB)，可立即生成。",
                mid,
                downloaded_mb=final_mb,
                total_mb=final_mb,
                speed_mbps=0.0,
                error="",
                expected_cancel_ev=cancel,
            )
        except _InstallCancelled:
            self._set_install(
                "idle",
                "",
                0,
                "已取消下载",
                mid,
                speed_mbps=0.0,
                error="",
                expected_cancel_ev=cancel,
            )
        except Exception as e:
            if cancel.is_set():
                self._set_install(
                    "idle",
                    "",
                    0,
                    "已取消下载",
                    mid,
                    speed_mbps=0.0,
                    error="",
                    expected_cancel_ev=cancel,
                )
            else:
                self._set_install(
                    "error",
                    "error",
                    0,
                    f"安装失败：{e}",
                    mid,
                    speed_mbps=0.0,
                    error=str(e),
                    expected_cancel_ev=cancel,
                )
