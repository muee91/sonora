import base64
from contextlib import asynccontextmanager
import difflib
import hashlib
import importlib.util
import json
import logging
import math
import mimetypes
import os
import platform
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional, Tuple

from fastapi import FastAPI, File, Form, HTTPException, Query, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask
import uvicorn

from breeze_engine import BreezeTTSManager, adapt_text_for_breeze
from sfx_engine import (
    SfxEngineManager,
    _compute_download_progress,
    _format_download_message,
    _measure_hf_blobs_bytes,
    _resolve_hf_repo_total_bytes,
)

logger = logging.getLogger("sonora")

for _ca_var in ("SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE", "GRPC_DEFAULT_SSL_ROOTS_FILE_PATH"):
    _ca_val = os.environ.get(_ca_var, "").strip()
    if _ca_val and not Path(_ca_val).is_file():
        os.environ.pop(_ca_var, None)

IS_FROZEN = bool(getattr(sys, "frozen", False))


def _resolve_bundle_dir() -> Path:
    env_res = os.environ.get("SONORA_RESOURCE_DIR", "").strip()
    if env_res:
        return Path(env_res).resolve()
    meipass = getattr(sys, "_MEIPASS", None)
    if IS_FROZEN and meipass:
        return Path(meipass).resolve()
    return Path(__file__).resolve().parent


def _resolve_data_dir() -> Path:
    env_data = os.environ.get("SONORA_DATA_DIR", "").strip()
    if env_data:
        return Path(env_data).resolve()
    if IS_FROZEN:
        if sys.platform == "win32":
            base = Path(os.environ.get("LOCALAPPDATA") or Path.home())
            return (base / "Sonora").resolve()
        if sys.platform == "darwin":
            return (Path.home() / "Library" / "Application Support" / "Sonora").resolve()
        return (Path.home() / ".local" / "share" / "Sonora").resolve()
    return Path(__file__).resolve().parent


APP_BUNDLE_DIR = _resolve_bundle_dir()
DATA_DIR = _resolve_data_dir()
DATA_DIR.mkdir(parents=True, exist_ok=True)
BASE_DIR = APP_BUNDLE_DIR
WEB_DIST_DIR = APP_BUNDLE_DIR / "frontend" / "dist"
ENV_FILE = DATA_DIR / ".env"
VERSION_FILE = APP_BUNDLE_DIR / "VERSION"
_ENV_LOCK = threading.Lock()
_REF_LOCKS_GUARD = threading.Lock()
_REF_LOCKS: Dict[str, threading.Lock] = {}
MAX_UPLOAD_AUDIO_BYTES = 50 * 1024 * 1024
_UPDATE_CHECK_TTL_SEC = 600.0
_UPDATE_CACHE_LOCK = threading.Lock()
_UPDATE_CACHE: Optional[Tuple[float, dict]] = None
_UPDATE_LOCK = threading.Lock()


def _subprocess_kwargs(text: bool = False) -> Dict[str, Any]:
    """Hide console windows on Windows and force UTF-8 decoding for text subprocesses."""
    kw: Dict[str, Any] = {}
    if sys.platform == "win32":
        kw["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
    if text:
        kw["encoding"] = "utf-8"
        kw["errors"] = "replace"
    return kw


def _resolve_ffmpeg() -> Optional[str]:
    """Locate ffmpeg[.exe] from SONORA_FFMPEG_BIN, bundled executable dir, PATH, or Homebrew."""
    bin_name = "ffmpeg.exe" if sys.platform == "win32" else "ffmpeg"
    env_bin = os.environ.get("SONORA_FFMPEG_BIN", "").strip()
    if env_bin:
        p = Path(env_bin)
        if p.is_file():
            return str(p)
    exe_dir = Path(sys.executable).resolve().parent
    for cand in (
        exe_dir / bin_name,
        exe_dir / "resources" / bin_name,
        APP_BUNDLE_DIR / bin_name,
        APP_BUNDLE_DIR / "resources" / bin_name,
        DATA_DIR / "bin" / bin_name,
    ):
        if cand.is_file():
            return str(cand)
    found = shutil.which(bin_name) or shutil.which("ffmpeg")
    if found:
        return found
    if sys.platform == "darwin":
        for cand in (Path("/opt/homebrew/bin/ffmpeg"), Path("/usr/local/bin/ffmpeg")):
            if cand.is_file():
                return str(cand)
    return None


def _resolve_ffprobe() -> Optional[str]:
    """Locate ffprobe[.exe] beside resolved ffmpeg, bundled dir, PATH, or Homebrew."""
    bin_name = "ffprobe.exe" if sys.platform == "win32" else "ffprobe"
    ffmpeg_path = _resolve_ffmpeg()
    if ffmpeg_path:
        sib = Path(ffmpeg_path).resolve().parent / bin_name
        if sib.is_file():
            return str(sib)
    found = shutil.which(bin_name) or shutil.which("ffprobe")
    if found:
        return found
    if sys.platform == "darwin":
        for cand in (Path("/opt/homebrew/bin/ffprobe"), Path("/usr/local/bin/ffprobe")):
            if cand.is_file():
                return str(cand)
    return None


def _read_app_version(version_path: Optional[Path] = None) -> str:
    target = version_path or VERSION_FILE
    try:
        if target.is_file():
            val = target.read_text(encoding="utf-8").strip()
            if val:
                return val
    except OSError:
        pass
    return "1.0.0"


APP_VERSION = _read_app_version()
GITHUB_REPO = os.environ.get("SONORA_GITHUB_REPO", "muee91/sonora").strip() or "muee91/sonora"


def _get_keyed_lock(key: str) -> threading.Lock:
    with _REF_LOCKS_GUARD:
        lock = _REF_LOCKS.get(key)
        if lock is None:
            lock = threading.Lock()
            _REF_LOCKS[key] = lock
        return lock


def _load_dotenv_file(env_path: Optional[Path] = None) -> None:
    """Load simple KEY=VALUE lines from local .env without overriding non-empty shell env vars."""
    target = env_path or ENV_FILE
    if not target.is_file():
        return
    try:
        for raw_line in target.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k and not os.environ.get(k):
                os.environ[k] = v
    except OSError as exc:
        logger.warning("Failed to read .env file %s: %s", target, exc)


def _mask_secret(val: str) -> str:
    s = (val or "").strip()
    if not s:
        return ""
    if len(s) <= 8:
        return "•" * len(s)
    return f"{s[:4]}••••{s[-4:]}"


def _write_dotenv_key(key_name: str, value: str, env_path: Optional[Path] = None) -> None:
    """Atomically persist or remove a single key in local .env with 0600 permissions."""
    target = env_path or ENV_FILE
    with _ENV_LOCK:
        lines: List[str] = []
        if target.is_file():
            try:
                lines = target.read_text(encoding="utf-8").splitlines()
            except OSError:
                lines = []
        out_lines: List[str] = []
        replaced = False
        for line in lines:
            stripped = line.strip()
            if stripped and not stripped.startswith("#") and "=" in stripped and stripped.split("=", 1)[0].strip() == key_name:
                if value:
                    out_lines.append(f'{key_name}="{value}"')
                replaced = True
            else:
                out_lines.append(line)
        if value and not replaced:
            out_lines.append(f'{key_name}="{value}"')
        content = ("\n".join(out_lines).strip() + "\n") if out_lines else ""
        tmp_path = target.with_name(f".{target.name}.{uuid.uuid4().hex[:8]}.tmp")
        fd = os.open(str(tmp_path), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                fh.write(content)
            os.replace(tmp_path, target)
            if sys.platform != "win32":
                try:
                    os.chmod(target, 0o600)
                except OSError:
                    pass
        except Exception:
            tmp_path.unlink(missing_ok=True)
            raise


_load_dotenv_file()

DEMO_DIR = APP_BUNDLE_DIR / "demo_audio"
WORK_DIR = DATA_DIR / "workspace_audio"
TAKES_DIR = WORK_DIR / "takes"
VOICES_DIR = WORK_DIR / "voices"
EXPORTS_DIR = WORK_DIR / "exports"
ADR_DIR = WORK_DIR / "adr"
SFX_DIR = WORK_DIR / "sfx"
STUDIO_STATE_FILE = WORK_DIR / "studio_state.json"
_STATE_LOCK = threading.Lock()
MAX_STUDIO_STATE_BYTES = 20 * 1024 * 1024
_LEGACY_STATE_KEYS = (
    "sonora_studio_state_v1",
    "gvs_v3_state",
    "gvs_v2_state",
    "gvs_state",
)
_LEGACY_WEBKIT_BUNDLES = (
    "com.local.gemini-voice-studio",
    "com.local.sonora",
)
DENOISE_MODEL_PATH = DATA_DIR / "models" / "denoise" / "rnnoise.rnnn"

for d in (TAKES_DIR, VOICES_DIR, EXPORTS_DIR, ADR_DIR, SFX_DIR):
    d.mkdir(parents=True, exist_ok=True)

breeze_manager = BreezeTTSManager(DATA_DIR, WORK_DIR / "breeze")
sfx_manager = SfxEngineManager(DATA_DIR, WORK_DIR / "sfx_engine", bundle_dir=APP_BUNDLE_DIR)

GEMINI_API_BASE = os.environ.get("GEMINI_API_BASE", "https://generativelanguage.googleapis.com/v1beta").strip().rstrip("/")
API_REVISION = os.environ.get("GEMINI_API_REVISION", "2026-05-20").strip()
DEFAULT_GEMINI_TTS_MODEL = os.environ.get("GEMINI_TTS_MODEL", "gemini-3.8-flash-tts").strip()
DEFAULT_GEMINI_TTS_LITE_MODEL = os.environ.get("GEMINI_TTS_LITE_MODEL", "gemini-3.8-flash-lite-tts").strip()
DEFAULT_GEMINI_LLM_MODEL = os.environ.get("GEMINI_LLM_MODEL", "gemini-4-hydrogen").strip()
MAX_INLINE_AUDIO_BYTES = 14 * 1024 * 1024

_WHISPER_MODEL = None
_WHISPER_LOCK = threading.RLock()


def gemini_headers(key: str, json_body: bool = True) -> Dict[str, str]:
    """Build standard Gemini v1beta Interactions/Voices headers."""
    headers = {
        "x-goog-api-key": key,
        "Api-Revision": API_REVISION,
    }
    if json_body:
        headers["Content-Type"] = "application/json"
    return headers


def _read_upload_limited(upload: UploadFile, max_bytes: int = MAX_UPLOAD_AUDIO_BYTES) -> bytes:
    """Read an UploadFile in bounded chunks and reject files exceeding max_bytes."""
    chunks: List[bytes] = []
    total = 0
    while True:
        chunk = upload.file.read(1024 * 256)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            mb = max_bytes // (1024 * 1024)
            raise HTTPException(status_code=413, detail=f"Uploaded audio exceeds {mb}MB limit.")
        chunks.append(chunk)
    return b"".join(chunks)


def _ffmpeg_concat_quote(path: Path) -> str:
    """Escape a filesystem path (POSIX or Windows) for FFmpeg concat demuxer file lines."""
    normalized = str(path.resolve()).replace("\\", "/")
    escaped = normalized.replace("'", "'\\''")
    return f"file '{escaped}'"


def _atomic_write_bytes(path: Path, data: bytes) -> None:
    tmp = path.with_name(f".{path.name}.{uuid.uuid4().hex[:8]}.tmp")
    try:
        tmp.write_bytes(data)
        os.replace(tmp, path)
    except Exception:
        tmp.unlink(missing_ok=True)
        raise


def _rewrite_media_cmd(cmd: List[str]) -> List[str]:
    if not cmd:
        return cmd
    head = cmd[0]
    if head == "ffmpeg":
        resolved = _resolve_ffmpeg()
        if resolved:
            return [resolved, *cmd[1:]]
    elif head == "ffprobe":
        resolved = _resolve_ffprobe()
        if resolved:
            return [resolved, *cmd[1:]]
    return cmd


def run_ffmpeg(cmd: List[str], err_prefix: str = "FFmpeg failed", cwd: Optional[str] = None) -> subprocess.CompletedProcess:
    """Run an FFmpeg/FFprobe subprocess and surface stderr on failure."""
    real_cmd = _rewrite_media_cmd(cmd)
    try:
        return subprocess.run(real_cmd, check=True, capture_output=True, text=True, cwd=cwd, **_subprocess_kwargs(text=True))
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=503,
            detail=f"{err_prefix}: 未找到 ffmpeg/ffprobe，请先安装 FFmpeg 并确保其在 PATH 中。",
        ) from exc
    except subprocess.CalledProcessError as e:
        tail = (e.stderr or e.stdout or str(e)).strip()[-400:]
        raise HTTPException(status_code=422, detail=f"{err_prefix}: {tail}")


def measure_wav_lufs(wav_path: Path, target_lufs: float = -16.0) -> Optional[float]:
    """Measure integrated loudness (LUFS) of a WAV file via FFmpeg loudnorm."""
    if not wav_path.is_file():
        return None
    ffmpeg_bin = _resolve_ffmpeg() or "ffmpeg"
    try:
        probe = subprocess.run(
            [
                ffmpeg_bin, "-hide_banner", "-i", str(wav_path),
                "-af", f"loudnorm=I={target_lufs}:TP=-1.5:LRA=11:print_format=json",
                "-f", "null", "-",
            ],
            capture_output=True,
            text=True,
            **_subprocess_kwargs(text=True),
        )
    except FileNotFoundError:
        logger.warning("ffmpeg not found during loudness probe of %s", wav_path)
        return None
    if probe.returncode != 0:
        logger.warning("Loudness probe failed for %s: %s", wav_path.name, (probe.stderr or "")[-200:])
        return None
    m = re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", probe.stderr or "", re.S)
    if not m:
        return None
    try:
        inp_i = float(json.loads(m.group(0))["input_i"])
    except (ValueError, KeyError, TypeError, json.JSONDecodeError):
        return None
    return inp_i if math.isfinite(inp_i) else None


def build_denoise_filter(strength: str = "standard", use_rnnoise: Optional[bool] = None) -> Tuple[str, str]:
    """Return (ffmpeg_af, human_label) for non-destructive speech denoising."""
    if strength == "strong":
        rnnoise_ok = DENOISE_MODEL_PATH.is_file() if use_rnnoise is None else bool(use_rnnoise)
        if rnnoise_ok:
            return (
                "highpass=f=80,adeclick,arnndn=m='models/denoise/rnnoise.rnnn':mix=0.88,afftdn=nr=8:nf=-36:tn=1,loudnorm=I=-16:TP=-1.5:LRA=11",
                "RNNoise 神经降噪",
            )
        return (
            "highpass=f=85,adeclick,afftdn=nr=22:nf=-26:tn=1,anlmdn=s=0.0015:p=0.004:r=0.01,loudnorm=I=-16:TP=-1.5:LRA=11",
            "强力双阶降噪",
        )
    return (
        "highpass=f=75,adeclick,afftdn=nr=14:nf=-32:tn=1,loudnorm=I=-16:TP=-1.5:LRA=11",
        "FFT 棚录降噪",
    )


def denoise_wav_file(src: Path, dst: Path, strength: str = "standard") -> str:
    """Denoise and normalize an audio file to 24kHz mono WAV without modifying src."""
    af, label = build_denoise_filter(strength)
    run_ffmpeg(
        ["ffmpeg", "-y", "-i", str(src), "-af", af, "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(dst)],
        err_prefix="Audio denoising failed",
        cwd=str(DATA_DIR),
    )
    return label


def normalize_wav_loudness(
    wav_path: Path, target_lufs: float = -16.0, max_gain_db: float = 16.0
) -> Optional[float]:
    """Normalize WAV loudness to target_lufs via linear gain + soft true-peak limiter."""
    inp_i = measure_wav_lufs(wav_path, target_lufs=target_lufs)
    if inp_i is None:
        return None
    gain = min(max_gain_db, max(-12.0, target_lufs - inp_i))
    if abs(gain) < 0.8:
        return 0.0
    tmp = wav_path.with_name(f".{wav_path.stem}.{uuid.uuid4().hex[:6]}.norm.wav")
    af = f"volume={gain:.2f}dB,alimiter=limit=-1.2dB:attack=5:release=50:level=false"
    ffmpeg_bin = _resolve_ffmpeg() or "ffmpeg"
    try:
        res = subprocess.run(
            [ffmpeg_bin, "-hide_banner", "-y", "-i", str(wav_path), "-af", af, "-c:a", "pcm_s16le", str(tmp)],
            capture_output=True,
            text=True,
            **_subprocess_kwargs(text=True),
        )
        if res.returncode != 0 or not tmp.is_file():
            logger.warning("normalize_wav_loudness failed for %s: %s", wav_path.name, (res.stderr or "")[-200:])
            return None
        tmp.replace(wav_path)
    except FileNotFoundError:
        logger.warning("ffmpeg not found during normalize_wav_loudness")
        return None
    finally:
        tmp.unlink(missing_ok=True)
    return round(gain, 2)


def normalize_sfx_wav(
    wav_path: Path,
    target_peak_db: float = -1.5,
    target_lufs: float = -16.0,
    max_gain_db: float = 30.0,
) -> Optional[float]:
    """Peak-aware + loudness-aware normalization for Stable Audio SFX clips.

    Lifts overly quiet ambient/foley outputs to clear studio loudness while capping
    gain relative to peak headroom so sharp transients stay punchy without clipping.
    """
    if not wav_path.is_file():
        return None
    ffmpeg_bin = _resolve_ffmpeg() or "ffmpeg"
    try:
        vol_probe = subprocess.run(
            [ffmpeg_bin, "-hide_banner", "-i", str(wav_path), "-af", "volumedetect", "-f", "null", "-"],
            capture_output=True,
            text=True,
            **_subprocess_kwargs(text=True),
        )
    except FileNotFoundError:
        logger.warning("ffmpeg not found during normalize_sfx_wav")
        return None
    if vol_probe.returncode != 0:
        logger.warning("SFX volumedetect failed for %s: %s", wav_path.name, (vol_probe.stderr or "")[-200:])
        return None
    max_m = re.search(r"max_volume:\s*([-\d.]+)\s*dB", vol_probe.stderr or "")
    if not max_m:
        return None
    max_vol = float(max_m.group(1))
    if not math.isfinite(max_vol) or max_vol < -65.0:
        return None

    peak_headroom = target_peak_db - max_vol
    if peak_headroom <= 0.5:
        return 0.0

    # Also measure integrated LUFS to gently lift quiet sustained textures (rain, wind, room tone)
    gain = peak_headroom
    inp_i = measure_wav_lufs(wav_path, target_lufs=target_lufs)
    if inp_i is not None:
        lufs_gain = target_lufs - inp_i
        # Allow up to +6 dB soft-limited push beyond peak headroom for sparse/quiet clips
        gain = max(peak_headroom, min(lufs_gain, peak_headroom + 6.0))

    gain = min(max_gain_db, max(0.0, gain))
    if gain < 0.8:
        return 0.0
    tmp = wav_path.with_name(f".{wav_path.stem}.{uuid.uuid4().hex[:6]}.sfxnorm.wav")
    af = f"volume={gain:.2f}dB,alimiter=limit=-1.2dB:attack=3:release=40:level=false"
    try:
        res = subprocess.run(
            [ffmpeg_bin, "-hide_banner", "-y", "-i", str(wav_path), "-af", af, "-c:a", "pcm_s16le", str(tmp)],
            capture_output=True,
            text=True,
            **_subprocess_kwargs(text=True),
        )
        if res.returncode != 0 or not tmp.is_file():
            logger.warning("normalize_sfx_wav failed for %s: %s", wav_path.name, (res.stderr or "")[-200:])
            return None
        tmp.replace(wav_path)
    finally:
        tmp.unlink(missing_ok=True)
    return round(gain, 2)


def convert_to_24k_mono(src: Path, dst: Path) -> None:
    run_ffmpeg(
        ["ffmpeg", "-y", "-i", str(src), "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(dst)],
        err_prefix="Audio conversion to 24kHz mono failed",
    )


def convert_to_48k_stereo(src: Path, dst: Path) -> None:
    run_ffmpeg(
        ["ffmpeg", "-y", "-i", str(src), "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(dst)],
        err_prefix="Audio conversion to 48kHz stereo failed",
    )


BREEZE_MAX_REF_SEC = 30.0

WHISPER_MODEL_CATALOG = [
    {
        "id": "small",
        "repo_id": "Systran/faster-whisper-small",
        "label_zh": "Whisper Small · 轻量快速",
        "size_gb": 0.48,
        "min_ram_gb": 8,
        "desc_zh": "体积小、响应快，适合 8–16 GB 内存或基础粗识别",
    },
    {
        "id": "large-v3-turbo",
        "repo_id": "mobiuslabsgmbh/faster-whisper-large-v3-turbo",
        "label_zh": "Whisper Large-v3-Turbo · 均衡高准",
        "size_gb": 1.62,
        "min_ram_gb": 16,
        "desc_zh": "中文准确率与标点断句显著提升且速度很快，16 GB+ 内存首选",
    },
    {
        "id": "large-v3",
        "repo_id": "Systran/faster-whisper-large-v3",
        "label_zh": "Whisper Large-v3 · 最高精度",
        "size_gb": 3.09,
        "min_ram_gb": 32,
        "desc_zh": "最高识别精度，适合 32 GB+ 内存处理复杂口音与专有名词",
    },
]
WHISPER_MODEL_MAP = {m["id"]: m for m in WHISPER_MODEL_CATALOG}
_WHISPER_ACTIVE_ID: Optional[str] = None
_WHISPER_LOADED_ID: Optional[str] = None
_WHISPER_STATUS_CACHE: Optional[Tuple[float, dict]] = None
_WHISPER_DL_LOCK = threading.Lock()
_WHISPER_DL_STATE: dict = {
    "state": "idle",
    "model_id": "",
    "percent": 0,
    "downloaded_mb": 0.0,
    "total_mb": 0.0,
    "speed_mbps": 0.0,
    "message": "",
    "error": "",
}
_HOST_HW_CACHE: Optional[dict] = None


def _invalidate_whisper_status_cache() -> None:
    global _WHISPER_STATUS_CACHE
    _WHISPER_STATUS_CACHE = None


def _detect_host_hardware() -> dict:
    global _HOST_HW_CACHE
    if _HOST_HW_CACHE is not None:
        return dict(_HOST_HW_CACHE)
    ram_gb = 16
    try:
        if platform.system() == "Darwin":
            mem_bytes = int(subprocess.check_output(["sysctl", "-n", "hw.memsize"], text=True, timeout=2).strip())
            ram_gb = max(4, round(mem_bytes / (1024 ** 3)))
        elif platform.system() == "Windows":
            import ctypes

            class _MemStatusEx(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong),
                    ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("sullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]

            stat = _MemStatusEx()
            stat.dwLength = ctypes.sizeof(_MemStatusEx)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat)):
                ram_gb = max(4, round(stat.ullTotalPhys / (1024 ** 3)))
        elif Path("/proc/meminfo").is_file():
            for line in Path("/proc/meminfo").read_text(encoding="utf-8", errors="ignore").splitlines():
                if line.startswith("MemTotal:"):
                    kb = int(line.split()[1])
                    ram_gb = max(4, round(kb / (1024 ** 2)))
                    break
    except Exception:
        pass
    from sfx_engine import detect_apple_chip_name, is_apple_silicon
    chip = detect_apple_chip_name()
    apple_si = is_apple_silicon()
    if ram_gb < 12:
        rec = "small"
        reason = f"检测到 {chip} · {ram_gb} GB 内存，推荐轻量版 Small (~0.48 GB)，避免内存吃紧。"
    else:
        rec = "large-v3-turbo"
        mem_kind = "统一内存" if apple_si else "内存"
        reason = f"检测到 {chip} · {ram_gb} GB {mem_kind}，推荐 Large-v3-Turbo (~1.6 GB)，中文准确率大幅提升且速度很快。"
    _HOST_HW_CACHE = {
        "chip": chip,
        "ram_gb": ram_gb,
        "is_apple_silicon": apple_si,
        "recommended_model": rec,
        "recommendation_reason": reason,
    }
    return dict(_HOST_HW_CACHE)


def _whisper_repo_cache_dir(repo_id: str) -> Path:
    hf_home = Path(os.environ.get("HF_HOME", str(Path.home() / ".cache" / "huggingface")))
    return hf_home / "hub" / f"models--{repo_id.replace('/', '--')}"


def _find_whisper_model_cache(repo_id: str) -> Tuple[Optional[Path], float]:
    cache_dir = _whisper_repo_cache_dir(repo_id)
    snaps_dir = cache_dir / "snapshots"
    if not snaps_dir.is_dir():
        return None, 0.0
    for snap in sorted(snaps_dir.iterdir(), reverse=True):
        if (snap / "model.bin").is_file():
            total_bytes = 0
            # Sum unique real files (blobs) so symlinked snapshots aren't undercounted
            seen_inodes = set()
            for f in snap.rglob("*"):
                if f.is_file():
                    try:
                        st = f.stat()
                        key = (st.st_dev, st.st_ino)
                        if key not in seen_inodes:
                            seen_inodes.add(key)
                            total_bytes += st.st_size
                    except OSError:
                        pass
            return snap, round(total_bytes / (1024 ** 3), 2)
    return None, 0.0


def get_active_whisper_model_id() -> str:
    global _WHISPER_ACTIVE_ID
    with _WHISPER_LOCK:
        if _WHISPER_ACTIVE_ID and _WHISPER_ACTIVE_ID in WHISPER_MODEL_MAP:
            return _WHISPER_ACTIVE_ID
        env_id = os.environ.get("WHISPER_MODEL", "").strip()
        if env_id in WHISPER_MODEL_MAP:
            _WHISPER_ACTIVE_ID = env_id
            return _WHISPER_ACTIVE_ID
        hw = _detect_host_hardware()
        rec = hw["recommended_model"]
        # Prefer recommended model if already downloaded, else any already-downloaded model, else recommended
        if _find_whisper_model_cache(WHISPER_MODEL_MAP[rec]["repo_id"])[0] is not None:
            _WHISPER_ACTIVE_ID = rec
            return _WHISPER_ACTIVE_ID
        for m in WHISPER_MODEL_CATALOG:
            if _find_whisper_model_cache(m["repo_id"])[0] is not None:
                _WHISPER_ACTIVE_ID = m["id"]
                return _WHISPER_ACTIVE_ID
        _WHISPER_ACTIVE_ID = rec
        return _WHISPER_ACTIVE_ID


def get_whisper_status(force: bool = False) -> dict:
    global _WHISPER_STATUS_CACHE
    with _WHISPER_DL_LOCK:
        dl = dict(_WHISPER_DL_STATE)
    now = time.monotonic()
    if (
        not force
        and dl.get("state") != "running"
        and _WHISPER_STATUS_CACHE is not None
        and (now - _WHISPER_STATUS_CACHE[0]) < 2.5
    ):
        cached = dict(_WHISPER_STATUS_CACHE[1])
        cached["download"] = dl
        return cached

    hw = _detect_host_hardware()
    active_id = get_active_whisper_model_id()
    pkg_ready = importlib.util.find_spec("faster_whisper") is not None
    models = []
    for m in WHISPER_MODEL_CATALOG:
        snap, actual_gb = _find_whisper_model_cache(m["repo_id"])
        models.append({
            "id": m["id"],
            "repo_id": m["repo_id"],
            "label_zh": m["label_zh"],
            "desc_zh": m["desc_zh"],
            "size_gb": actual_gb if snap is not None and actual_gb > 0 else m["size_gb"],
            "est_size_gb": m["size_gb"],
            "min_ram_gb": m["min_ram_gb"],
            "downloaded": snap is not None,
            "recommended": m["id"] == hw["recommended_model"],
            "active": m["id"] == active_id,
        })
    active_entry = next((m for m in models if m["id"] == active_id), models[0])
    res = {
        "package_ready": pkg_ready,
        "active_model": active_id,
        "active_downloaded": bool(active_entry["downloaded"]),
        "recommended_model": hw["recommended_model"],
        "recommendation_reason": hw["recommendation_reason"],
        "hardware": {
            "chip": hw["chip"],
            "ram_gb": hw["ram_gb"],
            "is_apple_silicon": hw["is_apple_silicon"],
        },
        "models": models,
        "download": dl,
    }
    _WHISPER_STATUS_CACHE = (now, dict(res))
    return res


def _download_whisper_model_bg(model_id: str) -> None:
    global _WHISPER_ACTIVE_ID, _WHISPER_MODEL, _WHISPER_LOADED_ID
    from collections import deque

    spec = WHISPER_MODEL_MAP[model_id]
    repo_id = spec["repo_id"]
    allow_patterns = ["config.json", "model.bin", "tokenizer.json", "vocabulary.*", "preprocessor_config.json"]
    fallback_bytes = int(float(spec["size_gb"]) * (1024 ** 3))
    try:
        total_bytes = _resolve_hf_repo_total_bytes(repo_id, fallback_bytes, allow_patterns=allow_patterns)
        total_mb = round(total_bytes / (1024.0 * 1024.0), 1)
        with _WHISPER_DL_LOCK:
            _WHISPER_DL_STATE.update({
                "state": "running",
                "model_id": model_id,
                "percent": 5,
                "downloaded_mb": 0.0,
                "total_mb": total_mb,
                "speed_mbps": 0.0,
                "message": _format_download_message(spec["label_zh"], 0.0, total_mb, 0.0),
                "error": "",
            })
        _invalidate_whisper_status_cache()

        os.environ["HF_HUB_DISABLE_XET"] = "1"
        from huggingface_hub import snapshot_download

        stop_evt = threading.Event()
        samples = deque()

        def _watch_blobs() -> None:
            while not stop_evt.is_set():
                dl_bytes = _measure_hf_blobs_bytes(repo_id)
                prog = _compute_download_progress(
                    dl_bytes, total_bytes, samples, time.monotonic(), min_pct=5, max_pct=99
                )
                with _WHISPER_DL_LOCK:
                    _WHISPER_DL_STATE.update({
                        "state": "running",
                        "model_id": model_id,
                        "percent": prog["percent"],
                        "downloaded_mb": prog["downloaded_mb"],
                        "total_mb": prog["total_mb"],
                        "speed_mbps": prog["speed_mbps"],
                        "message": _format_download_message(
                            spec["label_zh"], prog["downloaded_mb"], prog["total_mb"], prog["speed_mbps"]
                        ),
                        "error": "",
                    })
                _invalidate_whisper_status_cache()
                stop_evt.wait(0.4)

        watcher = threading.Thread(target=_watch_blobs, daemon=True, name=f"whisper-dl-watch-{model_id}")
        watcher.start()
        try:
            snapshot_download(
                repo_id=repo_id,
                allow_patterns=allow_patterns,
            )
        finally:
            stop_evt.set()
            watcher.join(timeout=2.0)

        with _WHISPER_LOCK:
            _WHISPER_ACTIVE_ID = model_id
            if _WHISPER_LOADED_ID != model_id:
                _WHISPER_MODEL = None
                _WHISPER_LOADED_ID = None
        _, actual_gb = _find_whisper_model_cache(repo_id)
        final_mb = round(actual_gb * 1024.0, 1) if actual_gb > 0 else total_mb
        with _WHISPER_DL_LOCK:
            _WHISPER_DL_STATE.update({
                "state": "done",
                "model_id": model_id,
                "percent": 100,
                "downloaded_mb": final_mb,
                "total_mb": final_mb,
                "speed_mbps": 0.0,
                "message": f"{spec['label_zh']} 已下载并设为当前本地识别模型。",
                "error": "",
            })
        _invalidate_whisper_status_cache()
    except Exception as exc:
        with _WHISPER_DL_LOCK:
            _WHISPER_DL_STATE.update({
                "state": "error",
                "model_id": model_id,
                "percent": 0,
                "speed_mbps": 0.0,
                "message": f"下载失败: {exc}",
                "error": str(exc),
            })
        _invalidate_whisper_status_cache()


def get_whisper_model(model_id: Optional[str] = None):
    """Thread-safe lazy loader for the active local faster-whisper model (never bulk-downloads)."""
    global _WHISPER_MODEL, _WHISPER_LOADED_ID
    target_id = model_id if (model_id in WHISPER_MODEL_MAP) else get_active_whisper_model_id()
    spec = WHISPER_MODEL_MAP[target_id]
    snap, _ = _find_whisper_model_cache(spec["repo_id"])
    if snap is None:
        raise HTTPException(
            status_code=400,
            detail=f"本地识别模型「{spec['label_zh']}」尚未下载，请先在「引擎与设置」点击一键下载，或切换为已下载版本。",
        )
    if _WHISPER_MODEL is None or _WHISPER_LOADED_ID != target_id:
        with _WHISPER_LOCK:
            if _WHISPER_MODEL is None or _WHISPER_LOADED_ID != target_id:
                from faster_whisper import WhisperModel
                _WHISPER_MODEL = WhisperModel(str(snap), device="cpu", compute_type="int8", local_files_only=True)
                _WHISPER_LOADED_ID = target_id
    return _WHISPER_MODEL


def get_gemini_key(override: Optional[str] = None) -> str:
    key = (override or os.environ.get("GEMINI_API_KEY") or "").strip()
    if not key:
        raise HTTPException(status_code=400, detail="GEMINI_API_KEY is not set in environment.")
    return key


def http_json(
    url: str,
    payload: Optional[dict] = None,
    method: str = "POST",
    headers: Optional[dict] = None,
    timeout: int = 120,
) -> dict:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(url, data=data, headers=headers or {}, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw.strip() else {}
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8", errors="ignore")[:500]
        raise HTTPException(status_code=e.code, detail=f"Upstream API error ({e.code}): {err_body}")
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Upstream request failed: {e}")


def probe_duration(path: Path) -> float:
    ffprobe_bin = _resolve_ffprobe() or "ffprobe"
    try:
        out = subprocess.check_output(
            [
                ffprobe_bin,
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(path),
            ],
            stderr=subprocess.DEVNULL,
            **_subprocess_kwargs(),
        ).decode().strip()
        return round(float(out), 3)
    except Exception:
        return 0.0


def resolve_local_audio(audio_url: Optional[str]) -> Path:
    """Resolve a local audio URL strictly within DEMO_DIR or allowed audio WORK_DIR subdirs."""
    if not audio_url or not isinstance(audio_url, str) or not audio_url.strip():
        raise HTTPException(status_code=400, detail="Audio URL is missing.")
    raw = audio_url.strip()
    if raw.startswith(("http://127.0.0.1:", "http://localhost:")):
        raw = urllib.parse.urlparse(raw).path
    clean = urllib.parse.unquote(raw.split("?")[0]).lstrip("/")
    if clean.startswith("workspace_audio/"):
        rel = clean[len("workspace_audio/"):]
        p = (WORK_DIR / rel).resolve()
    elif clean.startswith("demo_audio/"):
        rel = clean[len("demo_audio/"):]
        p = (DEMO_DIR / rel).resolve()
    else:
        p = (APP_BUNDLE_DIR / clean).resolve()
    allowed_roots = (
        DEMO_DIR.resolve(),
        TAKES_DIR.resolve(),
        VOICES_DIR.resolve(),
        ADR_DIR.resolve(),
        SFX_DIR.resolve(),
    )
    if not any(p.is_relative_to(root) for root in allowed_roots):
        raise HTTPException(status_code=403, detail=f"Access denied for audio path: {audio_url}")
    if not p.is_file():
        raise HTTPException(status_code=404, detail=f"Audio file not found: {audio_url}")
    return p


def strip_tags_and_punct(text: str) -> str:
    no_tags = re.sub(r"<[^>]+>", "", text or "")
    return re.sub(r"[\s，。！？、；：“”‘’（）()《》.,!?;:\"'—\-…|]+", "", no_tags).lower()


def fmt_srt_ts(sec: float) -> str:
    """Format seconds as SRT timestamp HH:MM:SS,mmm without millisecond overflow."""
    total_ms = max(0, int(round(float(sec) * 1000)))
    s, ms = divmod(total_ms, 1000)
    m, s = divmod(s, 60)
    h, m = divmod(m, 60)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


class FxConfig(BaseModel):
    hpfOn: bool = True
    hpfFreq: int = Field(85, ge=20, le=300)
    fadeInMs: int = Field(40, ge=0, le=500)
    deessOn: bool = True
    deessAmt: float = Field(25.0, ge=0.0, le=100.0)
    levelOn: bool = True
    eqOn: bool = False
    eqLow: float = Field(1.5, ge=-12.0, le=12.0)
    eqHigh: float = Field(-1.0, ge=-12.0, le=12.0)
    lufs: Literal["-14", "-16", "-23"] = "-14"


def build_ffmpeg_filter(fx: FxConfig) -> str:
    parts = []
    if fx.hpfOn:
        parts.append(f"highpass=f={fx.hpfFreq}")
    if fx.deessOn:
        amt = max(0.0, min(1.0, float(fx.deessAmt) / 100.0))
        parts.append(f"deesser=i={amt:.2f}:m=0.5:f=0.5:s=o")
    if fx.eqOn:
        parts.append(f"equalizer=f=120:t=q:w=1.0:g={fx.eqLow}")
        parts.append(f"equalizer=f=10000:t=q:w=1.2:g={fx.eqHigh}")
    if fx.hpfOn and fx.fadeInMs > 0:
        parts.append(f"afade=t=in:st=0:d={fx.fadeInMs / 1000.0:.3f}")
    if fx.levelOn:
        parts.append(f"loudnorm=I={fx.lufs}:TP=-1.5:LRA=11")
    return ",".join(parts)


def extract_audio_from_steps(res: dict) -> bytes:
    """Extract the last audio payload from Gemini Interactions steps."""
    steps = res.get("steps", [])
    for step in reversed(steps):
        if step.get("type") == "model_output":
            for item in reversed(step.get("content", [])):
                if item.get("type") == "audio" and item.get("data"):
                    return base64.b64decode(item["data"])
    for step in reversed(steps):
        for item in reversed(step.get("content", [])):
            if item.get("type") == "audio" and item.get("data"):
                return base64.b64decode(item["data"])
    raise HTTPException(status_code=502, detail="Gemini TTS returned no audio data.")


def adapt_text_for_gemini(text: str) -> str:
    """Translate Breeze-TTS-2 native inline tags to Gemini 3.8 angle-bracket tags."""
    raw = str(text or "")
    for pat, rep in (
        (r"\[笑\]|\(laugh\)", "<laugh>"),
        (r"\[轻笑\]|\(chuckle\)", "<chuckle>"),
        (r"\[叹气\]|\(sigh\)", "<sigh>"),
        (r"\[吸气\]|\(gasp\)", "<gasp>"),
        (r"\[咳嗽\]|\(cough\)", "<cough>"),
        (r"\[清嗓子\]|\(clears throat\)", "<throat-clearing>"),
    ):
        raw = re.sub(pat, rep, raw, flags=re.IGNORECASE)
    return raw


def validate_engine_voice(
    model: str,
    voice_id: str,
    ref_audio: Optional[str] = None,
    voice_persona: str = "",
) -> None:
    """Enforce strict Engine-Voice compatibility (GEMINI.md Rule #4)."""
    mdl = (model or "").strip() or DEFAULT_GEMINI_TTS_MODEL
    vid = (voice_id or "").strip()
    if mdl == "breeze-tts-2":
        has_ref = bool((ref_audio or "").strip())
        has_persona = bool((voice_persona or "").strip())
        if not has_ref and not has_persona:
            is_local_id = (
                not vid
                or vid in {"breeze_local", "__custom__"}
                or vid.startswith(("breeze_", "recipe_"))
            )
            if not is_local_id:
                raise HTTPException(
                    status_code=400,
                    detail=f"Voice '{vid}' is a Gemini cloud voice and cannot be used with local breeze-tts-2 without reference audio or persona.",
                )
        return

    if not vid:
        raise HTTPException(status_code=400, detail="Gemini TTS requires a valid voice_id.")
    if vid.startswith("breeze_") or vid == "__custom__":
        raise HTTPException(
            status_code=400,
            detail=f"Local Breeze voice '{vid}' is incompatible with Gemini cloud model '{mdl}'. Switch engine to breeze-tts-2 or choose a Gemini voice.",
        )
    if vid.startswith("recipe_"):
        raise HTTPException(
            status_code=400,
            detail=f"Recipe voice '{vid}' must be materialized via /api/voices/design before synthesis.",
        )


def gemini_tts_call(
    key: str,
    model: str,
    text: str,
    style: str,
    voice_id: str,
    speakers: Optional[List[dict]] = None,
    sample_rate: Optional[int] = None,
) -> bytes:
    eff_model = (model or "").strip() or DEFAULT_GEMINI_TTS_MODEL
    validate_engine_voice(eff_model, voice_id)

    text = adapt_text_for_gemini(text)
    ann: Dict[str, Any] = {"type": "speech_metadata"}
    if style and style.strip():
        ann["style"] = style.strip()

    speech_cfg: Any = {"speakers": speakers} if speakers else [{"voice": voice_id}]
    resp_fmt: Dict[str, Any] = {"type": "audio"}
    if sample_rate:
        resp_fmt["sample_rate"] = int(sample_rate)

    payload = {
        "model": eff_model,
        "input": [{"type": "user_input", "content": [{"type": "text", "text": text, "annotations": [ann]}]}],
        "response_format": resp_fmt,
        "generation_config": {"speech_config": speech_cfg},
        "store": False,
    }
    res = http_json(
        f"{GEMINI_API_BASE}/interactions",
        payload=payload,
        headers=gemini_headers(key),
        timeout=180,
    )
    return extract_audio_from_steps(res)


def _validate_openai_compat_url(raw_url: str) -> str:
    parsed = urllib.parse.urlparse(raw_url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise HTTPException(status_code=400, detail="Invalid OpenAI-compatible base_url.")
    allow_remote = os.environ.get("ALLOW_REMOTE_LLM_BASE_URL") == "1"
    if not allow_remote and parsed.hostname not in {"localhost", "127.0.0.1", "::1"}:
        raise HTTPException(
            status_code=400,
            detail="Remote OpenAI-compatible base_url is blocked by default. Use localhost/127.0.0.1 or set ALLOW_REMOTE_LLM_BASE_URL=1.",
        )
    return raw_url.rstrip("/")


def _parse_json_response(raw_text: str) -> dict:
    cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", (raw_text or "").strip(), flags=re.S)
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        m = re.search(r"\{.*\}", cleaned, flags=re.S)
        if m:
            try:
                return json.loads(m.group(0))
            except json.JSONDecodeError:
                pass
        raise HTTPException(status_code=502, detail="LLM returned invalid JSON.")


PERSONA_SCHEMA: dict = {
    "type": "object",
    "properties": {
        "persona": {"type": "string", "description": "Concise English Voice Design prompt."},
    },
    "required": ["persona"],
}

DIRECTOR_PLAN_SCHEMA: dict = {
    "type": "object",
    "properties": {
        "summary_zh": {"type": "string"},
        "summary_en": {"type": "string"},
        "segments": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "title": {"type": "string"},
                    "roleId": {"type": "string"},
                    "text": {"type": "string"},
                    "style": {"type": "string"},
                },
                "required": ["title", "roleId", "text", "style"],
            },
        },
        "fx_patch": {
            "type": "object",
            "properties": {
                "hpfOn": {"type": "boolean"},
                "deessOn": {"type": "boolean"},
                "levelOn": {"type": "boolean"},
                "eqOn": {"type": "boolean"},
                "eqLow": {"type": "number"},
                "eqHigh": {"type": "number"},
            },
        },
        "auto_retake_indices": {
            "type": "array",
            "items": {"type": "integer"},
        },
    },
    "required": ["summary_zh", "summary_en"],
}


def call_llm_json(
    prompt: str,
    system_prompt: str,
    llm_config: Optional[dict] = None,
    json_schema: Optional[dict] = None,
) -> dict:
    cfg = llm_config or {}
    provider = cfg.get("provider", "gemini")
    if provider == "openai_compat":
        base_url = _validate_openai_compat_url(cfg.get("base_url") or "http://localhost:11434/v1")
        model = cfg.get("model") or "qwen2.5:7b"
        headers = {"Content-Type": "application/json"}
        if cfg.get("api_key"):
            headers["Authorization"] = f"Bearer {cfg['api_key']}"
        sys_msg = system_prompt
        if json_schema:
            sys_msg = (
                f"{system_prompt}\nReturn ONLY valid JSON matching this JSON schema:\n"
                f"{json.dumps(json_schema, ensure_ascii=False)}"
            )
        res = http_json(
            f"{base_url}/chat/completions",
            payload={
                "model": model,
                "messages": [
                    {"role": "system", "content": sys_msg},
                    {"role": "user", "content": prompt},
                ],
            },
            headers=headers,
            timeout=90,
        )
        choices = res.get("choices")
        if not isinstance(choices, list) or not choices:
            raise HTTPException(status_code=502, detail="OpenAI-compatible LLM returned no choices.")
        msg = choices[0].get("message") if isinstance(choices[0], dict) else None
        raw_text = msg.get("content") if isinstance(msg, dict) else None
        if not isinstance(raw_text, str) or not raw_text.strip():
            raise HTTPException(status_code=502, detail="OpenAI-compatible LLM returned empty message content.")
    else:
        key = get_gemini_key(cfg.get("api_key"))
        model = cfg.get("model") or DEFAULT_GEMINI_LLM_MODEL
        payload: Dict[str, Any] = {
            "model": model,
            "system_instruction": system_prompt,
            "input": [{"type": "user_input", "content": [{"type": "text", "text": prompt}]}],
            "store": False,
        }
        if json_schema:
            payload["response_format"] = {
                "type": "text",
                "mime_type": "application/json",
                "schema": json_schema,
            }
        res = http_json(
            f"{GEMINI_API_BASE}/interactions",
            payload=payload,
            headers=gemini_headers(key),
            timeout=90,
        )
        chunks = []
        for step in res.get("steps", []):
            if step.get("type") == "model_output":
                for item in step.get("content", []):
                    if item.get("type") == "text" and item.get("text"):
                        chunks.append(item["text"])
        raw_text = "".join(chunks)

    return _parse_json_response(raw_text)


def _map_transcribe_lang(language: str) -> List[str]:
    low = (language or "").strip().lower()
    if low.startswith("zh") or low.startswith("cmn"):
        return ["cmn-Hans-CN"]
    if low == "en-gb":
        return ["en-GB"]
    if low.startswith("en"):
        return ["en-US"]
    if low.startswith("ja"):
        return ["ja-JP"]
    if low.startswith("ko"):
        return ["ko-KR"]
    if low.startswith("fr"):
        return ["fr-FR"]
    if low.startswith("de"):
        return ["de-DE"]
    if low.startswith("es"):
        return ["es-ES"]
    return []


def _parse_offset_sec(val: Any) -> float:
    if isinstance(val, (int, float)):
        return float(val)
    s = str(val or "").strip().rstrip("s")
    try:
        return float(s)
    except ValueError:
        return 0.0


def group_word_annotations(words: List[dict], fallback_text: str = "", total_dur: float = 0.0) -> List[dict]:
    """Group Gemini 3.5 Transcribe word_info annotations into sentence/phrase segments."""
    if not words:
        txt = (fallback_text or "").strip()
        if not txt:
            return []
        return [{"start": 0.0, "end": round(total_dur, 3), "text": txt}]

    segments: List[dict] = []
    cur_tokens: List[str] = []
    seg_start: Optional[float] = None
    prev_end: float = 0.0
    char_count = 0

    def flush():
        nonlocal cur_tokens, seg_start, char_count
        if not cur_tokens or seg_start is None:
            return
        joined = "".join(cur_tokens).strip()
        # Clean extra spaces before CJK punctuation while keeping English word spacing
        joined = re.sub(r"\s+([，。！？、；：,.!?])", r"\1", joined)
        if joined:
            segments.append({
                "start": round(seg_start, 3),
                "end": round(max(seg_start, prev_end), 3),
                "text": joined,
            })
        cur_tokens = []
        seg_start = None
        char_count = 0

    for w in words:
        w_text = str(w.get("text") or "")
        if not w_text:
            continue
        w_start = _parse_offset_sec(w.get("start_offset"))
        w_end = _parse_offset_sec(w.get("end_offset"))

        if seg_start is not None and (w_start - prev_end) >= 0.45:
            flush()

        if seg_start is None:
            seg_start = w_start

        if cur_tokens and re.match(r"^[A-Za-z0-9]", w_text) and re.search(r"[A-Za-z0-9]$", cur_tokens[-1]):
            cur_tokens.append(" " + w_text)
        else:
            cur_tokens.append(w_text)

        prev_end = max(prev_end, w_end)
        char_count += len(w_text.strip())

        is_sentence_end = bool(re.search(r"[。！？!?.\n]$", w_text.strip()))
        is_too_long = char_count >= 28 or len(cur_tokens) >= 16
        if is_sentence_end or is_too_long:
            flush()

    flush()
    return segments


def transcribe_with_gemini(audio_path: Path, language: str = "zh-CN") -> List[dict]:
    key = get_gemini_key()
    tmp_wav: Optional[Path] = None
    target_path = audio_path
    try:
        if audio_path.suffix.lower() != ".wav" or audio_path.stat().st_size > MAX_INLINE_AUDIO_BYTES:
            tmp_wav = ADR_DIR / f"asr_tmp_{uuid.uuid4().hex[:8]}.wav"
            convert_to_24k_mono(audio_path, tmp_wav)
            target_path = tmp_wav

        raw_bytes = target_path.read_bytes()
        if len(raw_bytes) > MAX_INLINE_AUDIO_BYTES:
            raise HTTPException(
                status_code=413,
                detail="Audio file exceeds 14MB inline limit for Gemini Transcribe.",
            )

        b64 = base64.b64encode(raw_bytes).decode("utf-8")
        lang_codes = _map_transcribe_lang(language)
        payload = {
            "model": "gemini-3.5-transcribe",
            "input": [{"type": "audio", "mime_type": "audio/wav", "data": b64}],
            "generation_config": {
                "transcription_config": {
                    "language_codes": lang_codes,
                    "mode": {
                        "type": "verbatim",
                        "timestamp_granularities": ["word"],
                    },
                }
            },
            "store": False,
        }
        res = http_json(
            f"{GEMINI_API_BASE}/interactions",
            payload=payload,
            headers=gemini_headers(key),
            timeout=120,
        )

        words: List[dict] = []
        text_chunks: List[str] = []
        for step in res.get("steps", []):
            if step.get("type") == "model_output":
                for item in step.get("content", []):
                    if item.get("type") == "text":
                        if item.get("text"):
                            text_chunks.append(item["text"])
                        for ann in item.get("annotations", []):
                            if ann.get("type") == "word_info":
                                words.append(ann)

        return group_word_annotations(words, "".join(text_chunks), probe_duration(audio_path))
    finally:
        if tmp_wav is not None:
            tmp_wav.unlink(missing_ok=True)


def decode_audio_16k_float32(audio_path: Path):
    """Decode any audio file to 16kHz mono float32 numpy array via ffmpeg (bypasses PyAV)."""
    import numpy as np

    ffmpeg_bin = _resolve_ffmpeg() or "ffmpeg"
    try:
        proc = subprocess.run(
            [ffmpeg_bin, "-v", "error", "-i", str(audio_path), "-ar", "16000", "-ac", "1", "-f", "s16le", "-"],
            capture_output=True,
            check=True,
            **_subprocess_kwargs(),
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail="未找到 ffmpeg，无法解码音频进行本地识别。") from exc
    except subprocess.CalledProcessError as exc:
        tail = (exc.stderr.decode("utf-8", errors="ignore") if exc.stderr else str(exc)).strip()[-300:]
        raise HTTPException(status_code=422, detail=f"Audio decode for ASR failed: {tail}") from exc
    return np.frombuffer(proc.stdout, dtype=np.int16).astype(np.float32) / 32768.0


def _run_local_whisper(audio_path: Path, language: str = "zh-CN") -> List[dict]:
    arr = decode_audio_16k_float32(audio_path)
    lang = "zh" if (language or "").lower().startswith("zh") else "en"
    prompt = "以下是普通话简体中文对话，请准确断句并添加标点符号。" if lang == "zh" else None
    with _WHISPER_LOCK:
        model = get_whisper_model()
        segs_gen, _ = model.transcribe(arr, language=lang, vad_filter=True, initial_prompt=prompt)
        segs = [
            {"start": round(s.start, 3), "end": round(s.end, 3), "text": s.text.strip()}
            for s in segs_gen
            if s.text.strip()
        ]
        if not segs:
            segs_gen, _ = model.transcribe(arr, language=lang, vad_filter=False, initial_prompt=prompt)
            segs = [
                {"start": round(s.start, 3), "end": round(s.end, 3), "text": s.text.strip()}
                for s in segs_gen
                if s.text.strip()
            ]
    return segs


_ASR_TLS = threading.local()


def _format_exc_detail(exc: Exception) -> str:
    if isinstance(exc, HTTPException):
        return str(exc.detail)
    return str(exc)


def _pop_last_asr_warning() -> str:
    warn = str(getattr(_ASR_TLS, "last_warning", "") or "")
    _ASR_TLS.last_warning = ""
    return warn


def transcribe_audio_with_warning(
    audio_path: Path, language: str = "zh-CN", engine: str = "auto"
) -> Tuple[List[dict], str, str]:
    """Unified ASR router that preserves fallback warnings instead of swallowing root errors."""
    _ASR_TLS.last_warning = ""
    segs, used_engine = transcribe_audio(audio_path, language, engine)
    return segs, used_engine, _pop_last_asr_warning()


def transcribe_audio(audio_path: Path, language: str = "zh-CN", engine: str = "auto") -> Tuple[List[dict], str]:
    """Unified ASR router supporting gemini-3.5-transcribe and local faster-whisper."""
    _ASR_TLS.last_warning = ""
    has_key = bool(os.environ.get("GEMINI_API_KEY", "").strip())
    has_whisper = importlib.util.find_spec("faster_whisper") is not None

    if engine == "gemini_transcribe":
        return transcribe_with_gemini(audio_path, language), "gemini_transcribe"

    if engine == "local_whisper":
        return _run_local_whisper(audio_path, language), "local_whisper"

    gemini_err = ""
    if has_key:
        try:
            return transcribe_with_gemini(audio_path, language), "gemini_transcribe"
        except Exception as exc:
            gemini_err = _format_exc_detail(exc)
            logger.warning("Gemini Transcribe failed in auto mode, trying local_whisper fallback: %s", gemini_err)
            if not has_whisper:
                raise

    if has_whisper:
        try:
            segs = _run_local_whisper(audio_path, language)
            if gemini_err:
                _ASR_TLS.last_warning = f"云端 Gemini 识别失败（{gemini_err}），已自动回退本地 Whisper。"
            return segs, "local_whisper"
        except Exception as w_exc:
            if gemini_err:
                raise HTTPException(
                    status_code=502,
                    detail=f"云端 Gemini 识别失败（{gemini_err}），且本地 Whisper 回退也失败（{_format_exc_detail(w_exc)}）。",
                ) from w_exc
            raise

    raise HTTPException(
        status_code=400,
        detail="No ASR engine available: set GEMINI_API_KEY for gemini-3.5-transcribe or install faster-whisper.",
    )


_SERVER_PORT = int(os.environ.get("PORT", "8788") or "8788")
_default_origins = f"http://127.0.0.1:8788,http://localhost:8788,http://127.0.0.1:{_SERVER_PORT},http://localhost:{_SERVER_PORT}"
allowed_origins = list(dict.fromkeys(
    o.strip()
    for o in os.environ.get("ALLOWED_ORIGINS", _default_origins).split(",")
    if o.strip()
))


@asynccontextmanager
async def _app_lifespan(_app: FastAPI):
    yield
    breeze_manager.shutdown()
    sfx_manager.shutdown()


app = FastAPI(title="Sonora Backend", version=APP_VERSION, lifespan=_app_lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type"],
)


def prepare_breeze_ref(
    ref_audio_url: Optional[str],
    ref_text: str = "",
    language: str = "zh-CN",
) -> Tuple[Optional[Path], str]:
    """Normalize & trim reference audio to 24kHz mono WAV (<=30s) and resolve transcript atomically."""
    if not ref_audio_url or not str(ref_audio_url).strip():
        return None, ""
    src = resolve_local_audio(ref_audio_url)
    refs_dir = WORK_DIR / "breeze" / "refs"
    refs_dir.mkdir(parents=True, exist_ok=True)
    max_sec_int = int(BREEZE_MAX_REF_SEC)
    digest = hashlib.sha1(f"{src.resolve()}:{src.stat().st_mtime_ns}:max{max_sec_int}".encode("utf-8")).hexdigest()[:12]
    cached_wav = refs_dir / f"ref_{digest}.wav"
    cached_txt = refs_dir / f"ref_{digest}.txt"
    lock = _get_keyed_lock(f"breeze_ref:{digest}")
    with lock:
        if not cached_wav.is_file():
            tmp_wav = refs_dir / f".ref_{digest}.{uuid.uuid4().hex[:6]}.wav"
            try:
                run_ffmpeg(
                    [
                        "ffmpeg",
                        "-y",
                        "-i",
                        str(src),
                        "-t",
                        str(max_sec_int),
                        "-ar",
                        "24000",
                        "-ac",
                        "1",
                        "-c:a",
                        "pcm_s16le",
                        str(tmp_wav),
                    ],
                    err_prefix="Breeze reference audio conversion failed",
                )
                os.replace(tmp_wav, cached_wav)
            finally:
                tmp_wav.unlink(missing_ok=True)

        resolved_text = (ref_text or "").strip()
        if not resolved_text:
            if cached_txt.is_file():
                resolved_text = cached_txt.read_text(encoding="utf-8", errors="ignore").strip()
            else:
                try:
                    segs, _ = transcribe_audio(cached_wav, language, "auto")
                    resolved_text = " ".join(s["text"].strip() for s in segs if s.get("text")).strip()
                    if resolved_text:
                        _atomic_write_bytes(cached_txt, resolved_text.encode("utf-8"))
                except Exception as exc:
                    err_detail = _format_exc_detail(exc)
                    raise HTTPException(
                        status_code=400,
                        detail=f"无法自动识别参考音频台词（{err_detail}）。请在「参考音频台词」输入框中填写这段音频的原话后再生成。",
                    ) from exc
    return cached_wav, resolved_text


def breeze_tts_call(
    text: str,
    style: str = "",
    voice_persona: str = "",
    ref_audio_url: Optional[str] = None,
    ref_text: str = "",
    language: str = "zh-CN",
    guidance_scale: Optional[float] = None,
    seed: Optional[int] = None,
) -> bytes:
    """Synthesize speech locally via Breeze-TTS-2 (Voice Clone / Design / Direction)."""
    clean_text, adj_style = adapt_text_for_breeze(text, style)
    if not clean_text:
        raise HTTPException(status_code=400, detail="Text is empty after tag processing.")
    ref_wav, resolved_ref_text = prepare_breeze_ref(ref_audio_url, ref_text, language)
    if ref_wav is not None:
        if not resolved_ref_text.strip():
            raise HTTPException(
                status_code=400,
                detail="无法从参考音频中自动识别出台词，请在「参考音频台词」输入框中填写这段音频的原话后再生成。",
            )
        instructions = adj_style
    else:
        parts = [p.strip() for p in (voice_persona or "", adj_style) if p and p.strip()]
        default_design = "声音清晰自然、沉稳温和的普通话配音" if re.search(r"[\u4e00-\u9fff]", clean_text) else "Warm, clear, natural studio voice"
        instructions = ", ".join(parts) if parts else default_design
    effective_guidance = guidance_scale if guidance_scale is not None else (4.0 if ref_wav is None else (2.0 if instructions.strip() else 1.0))
    try:
        return breeze_manager.synthesize(
            clean_text,
            instructions=instructions,
            ref_audio_path=ref_wav,
            ref_text=resolved_ref_text,
            guidance_scale=effective_guidance,
            seed=seed,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


class SynthesizeReq(BaseModel):
    model: str = DEFAULT_GEMINI_TTS_MODEL
    voice_id: str
    text: str
    style: str = ""
    speakers: Optional[List[dict]] = None
    sample_rate: Optional[int] = None
    voice_persona: str = ""
    ref_audio: Optional[str] = None
    ref_text: str = ""
    language: str = "zh-CN"
    guidance_scale: Optional[float] = None
    seed: Optional[int] = None


class BatchSplitReq(BaseModel):
    model: str = DEFAULT_GEMINI_TTS_MODEL
    voice_id: str
    segments: List[dict]
    speakers: Optional[List[dict]] = None
    strategy: Literal["parallel_exact", "continuous_split"] = "parallel_exact"
    voice_persona: str = ""
    ref_audio: Optional[str] = None
    ref_text: str = ""
    language: str = "zh-CN"
    guidance_scale: Optional[float] = None
    seed: Optional[int] = None


class DialogueTurn(BaseModel):
    id: str = ""
    speaker: str
    voice_id: str
    text: str
    style: str = ""
    voice_persona: str = ""
    ref_audio: Optional[str] = None
    ref_text: str = ""
    language: str = "zh-CN"
    guidance_scale: Optional[float] = None
    seed: Optional[int] = None


class DialogueSynthesizeReq(BaseModel):
    model: str = DEFAULT_GEMINI_TTS_MODEL
    turns: List[DialogueTurn]
    prefer_native: bool = True


class VoiceDesignReq(BaseModel):
    display_name: str
    language_code: str = "zh-CN"
    gender: str = "male"
    persona: str
    sample_text: str = ""
    model: str = DEFAULT_GEMINI_TTS_MODEL
    auto_translate_persona: bool = True
    llm_config: Optional[dict] = None


class CastArenaReq(BaseModel):
    brief: str
    language_code: str = "zh-CN"
    gender: str = "male"
    audition_text: str
    model: str = DEFAULT_GEMINI_TTS_MODEL
    auto_translate_brief: bool = True
    llm_config: Optional[dict] = None


class ArenaPickReq(BaseModel):
    winner_id: str
    reject_ids: List[str] = []


class RemixReq(BaseModel):
    base_voice: str
    base_persona: str = ""
    display_name: str = "Remixed Voice"
    age_shift: str = "same"
    warmth: str = "balanced"
    pitch_shift: str = "same"
    pace_shift: str = "same"
    note: str = ""
    audition_text: str = ""
    model: str = DEFAULT_GEMINI_TTS_MODEL
    auto_translate_note: bool = True
    llm_config: Optional[dict] = None
    ref_audio: Optional[str] = None
    ref_text: str = ""
    language_code: str = "zh-CN"
    preview_only: bool = False


class QaReq(BaseModel):
    audio_url: str
    expected_text: str
    language: str = "zh-CN"
    asr_engine: str = "auto"


class DirectorReq(BaseModel):
    instruction: str
    project: dict
    llm_config: Optional[dict] = None


class ExportSrtReq(BaseModel):
    items: List[dict]
    language: str = "zh-CN"
    asr_engine: str = "auto"


class ExportMasterReq(BaseModel):
    items: List[dict]
    fx: FxConfig = Field(default_factory=FxConfig)
    format: Literal["wav_voice", "mp3_voice", "zip_stems"] = "wav_voice"
    include_role_stems: bool = False
    sample_rate: int = Field(48000, ge=8000, le=96000)
    language: str = "zh-CN"
    asr_engine: str = "auto"


class AdrPatchReq(BaseModel):
    session_id: str
    audio_url: str
    segments: List[dict]
    target_index: int
    new_text: str
    engine: Literal["breeze_local", "gemini_api"] = "breeze_local"
    voice_id: str = ""
    style: str = ""
    model: str = DEFAULT_GEMINI_TTS_MODEL


@app.get("/api/health")
def api_health():
    raw_key = os.environ.get("GEMINI_API_KEY", "").strip()
    has_key = bool(raw_key)
    whisper_ready = importlib.util.find_spec("faster_whisper") is not None
    breeze_status = breeze_manager.get_status()
    sfx_status = sfx_manager.get_status()
    return {
        "ok": True,
        "version": APP_VERSION,
        "github_repo": GITHUB_REPO,
        "has_gemini_key": has_key,
        "masked_gemini_key": _mask_secret(raw_key),
        "ffmpeg_ready": bool(_resolve_ffmpeg()),
        "whisper_ready": whisper_ready,
        "whisper": get_whisper_status(),
        "gemini_transcribe_ready": has_key,
        "asr_default": "gemini_transcribe" if has_key else ("local_whisper" if whisper_ready else "none"),
        "breeze_ready": breeze_status["ready"],
        "breeze": breeze_status,
        "sfx_ready": sfx_status["ready"],
        "sfx": sfx_status,
        "tts_models": [DEFAULT_GEMINI_TTS_MODEL, DEFAULT_GEMINI_TTS_LITE_MODEL, "breeze-tts-2"],
        "sfx_models": ["stable-audio-3-medium", "stable-audio-3-small-sfx", "stable-audio-3-small-music"],
        "llm_models": [DEFAULT_GEMINI_LLM_MODEL, "gemini-4-neon", "gemini-4-argon", "gemini-3.5-flash-lite"],
    }


def _parse_semver(v: str) -> Tuple[int, int, int]:
    """Parse a semantic version string (e.g. 'v1.2.3' or '1.2') into (major, minor, patch)."""
    m = re.search(r"(\d+)(?:\.(\d+))?(?:\.(\d+))?", (v or "").strip())
    if not m:
        return (0, 0, 0)
    return (int(m.group(1) or 0), int(m.group(2) or 0), int(m.group(3) or 0))


def _is_newer_version(latest: str, current: str) -> bool:
    return _parse_semver(latest) > _parse_semver(current)


def _file_sha256(path: Path) -> str:
    try:
        if path.is_file():
            return hashlib.sha256(path.read_bytes()).hexdigest()
    except OSError:
        pass
    return ""


def _find_uv_binary() -> Optional[str]:
    found = shutil.which("uv")
    if found:
        return found
    for cand in (
        Path.home() / ".local" / "bin" / "uv",
        Path("/opt/homebrew/bin/uv"),
        Path("/usr/local/bin/uv"),
    ):
        if cand.is_file() and os.access(cand, os.X_OK):
            return str(cand)
    return None


def _run_update_cmd(cmd: List[str], label: str, timeout: int = 60, cwd: Optional[Path] = None) -> str:
    try:
        proc = subprocess.run(
            cmd,
            cwd=str(cwd or BASE_DIR),
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
            **_subprocess_kwargs(text=True),
        )
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(status_code=500, detail=f"{label} 超时（>{timeout}s）。") from exc
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"{label} 执行失败：{exc}") from exc
    if proc.returncode != 0:
        tail = (proc.stderr or proc.stdout or f"exit {proc.returncode}").strip()[-400:]
        raise HTTPException(status_code=500, detail=f"{label} 失败：{tail}")
    return (proc.stdout or "").strip()


def _fetch_latest_github_version(repo: str, current_version: str) -> dict:
    """Fetch latest release from GitHub API, with rate-limit/404 fallback to release redirect & raw VERSION."""
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": f"Sonora/{current_version}",
    }
    gh_token = os.environ.get("GITHUB_TOKEN", "").strip()
    if gh_token:
        headers["Authorization"] = f"Bearer {gh_token}"
    release_api = f"https://api.github.com/repos/{repo}/releases/latest"
    req = urllib.request.Request(release_api, headers=headers, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            data = json.loads(raw) if raw.strip() else {}
            latest = str(data.get("tag_name") or data.get("name") or "").lstrip("vV").strip()
            return {
                "latest_version": latest,
                "release_url": str(data.get("html_url") or f"https://github.com/{repo}/releases"),
                "release_notes": str(data.get("body") or "")[:4000],
                "published_at": str(data.get("published_at") or ""),
                "source": "github_release",
            }
    except urllib.error.HTTPError as exc:
        if exc.code not in (403, 404, 429):
            raise

    # Rate-limit/404 fallback 1: follow https://github.com/{repo}/releases/latest redirect (no API rate limit)
    try:
        rel_web = f"https://github.com/{repo}/releases/latest"
        web_req = urllib.request.Request(rel_web, headers={"User-Agent": f"Sonora/{current_version}"}, method="HEAD")
        with urllib.request.urlopen(web_req, timeout=5) as wresp:
            final_url = str(getattr(wresp, "geturl", lambda: "")() or "")
            m = re.search(r"/releases/tag/([^/?#]+)", final_url)
            if m:
                latest = urllib.parse.unquote(m.group(1)).lstrip("vV").strip()
                if latest:
                    return {
                        "latest_version": latest,
                        "release_url": final_url,
                        "release_notes": "",
                        "published_at": "",
                        "source": "github_release_redirect",
                    }
    except Exception:
        pass

    # Fallback 2: read raw main/VERSION directly
    raw_url = f"https://raw.githubusercontent.com/{repo}/main/VERSION"
    raw_req = urllib.request.Request(raw_url, headers={"User-Agent": f"Sonora/{current_version}"}, method="GET")
    with urllib.request.urlopen(raw_req, timeout=5) as resp:
        latest = resp.read().decode("utf-8", errors="replace").strip().lstrip("vV")
        return {
            "latest_version": latest,
            "release_url": f"https://github.com/{repo}/releases",
            "release_notes": "",
            "published_at": "",
            "source": "raw_version",
        }


@app.get("/api/app/check-update")
def api_app_check_update(force: bool = Query(False)):
    """Check GitHub for newer Sonora versions with a 10-minute TTL cache."""
    global _UPDATE_CACHE
    can_one_click = (not IS_FROZEN) and (BASE_DIR / ".git").exists() and shutil.which("git") is not None
    current_version = _read_app_version()
    now = time.monotonic()

    if not force:
        with _UPDATE_CACHE_LOCK:
            if _UPDATE_CACHE is not None and (now - _UPDATE_CACHE[0]) < _UPDATE_CHECK_TTL_SEC:
                cached = dict(_UPDATE_CACHE[1])
                cached["current_version"] = current_version
                cached["can_one_click_update"] = can_one_click
                cached["has_update"] = bool(
                    cached.get("latest_version") and _is_newer_version(cached["latest_version"], current_version)
                )
                return cached

    try:
        info = _fetch_latest_github_version(GITHUB_REPO, current_version)
        latest = info.get("latest_version") or ""
        res = {
            "ok": True,
            "current_version": current_version,
            "latest_version": latest,
            "has_update": bool(latest and _is_newer_version(latest, current_version)),
            "release_url": info.get("release_url") or f"https://github.com/{GITHUB_REPO}/releases",
            "release_notes": info.get("release_notes") or "",
            "published_at": info.get("published_at") or "",
            "can_one_click_update": can_one_click,
            "source": info.get("source") or "github_release",
            "error": "",
        }
        with _UPDATE_CACHE_LOCK:
            _UPDATE_CACHE = (now, dict(res))
        return res
    except Exception as exc:
        return {
            "ok": False,
            "current_version": current_version,
            "latest_version": "",
            "has_update": False,
            "release_url": f"https://github.com/{GITHUB_REPO}/releases",
            "release_notes": "",
            "published_at": "",
            "can_one_click_update": can_one_click,
            "source": "error",
            "error": str(exc)[:300],
        }


@app.post("/api/app/update")
def api_app_update():
    """Safely fast-forward pull latest Sonora code, update changed deps, and rebuild Sonora.app if needed."""
    global _UPDATE_CACHE
    if not _UPDATE_LOCK.acquire(blocking=False):
        raise HTTPException(status_code=409, detail="正在执行更新，请等待当前更新完成。")
    try:
        if IS_FROZEN or not (BASE_DIR / ".git").exists() or shutil.which("git") is None:
            raise HTTPException(
                status_code=400,
                detail="当前为独立安装包（或非 Git 仓库），请前往 GitHub Release 页面下载新版安装包更新。",
            )

        dirty = _run_update_cmd(
            ["git", "status", "--porcelain", "--untracked-files=no"],
            "检查本地改动",
            timeout=15,
        )
        if dirty:
            raise HTTPException(
                status_code=409,
                detail="检测到本地有未提交的修改，为避免覆盖你的更改已中止一键更新。请先提交或清理改动后重试。",
            )

        old_version = _read_app_version()
        old_head = _run_update_cmd(["git", "rev-parse", "HEAD"], "读取当前版本提交", timeout=10)
        watched_files = (
            BASE_DIR / "requirements.txt",
            BASE_DIR / "macos_app" / "Main.swift",
            BASE_DIR / "build_macos_app.py",
            BASE_DIR / "VERSION",
            BASE_DIR / "frontend" / "package-lock.json",
        )
        old_hashes = {p: _file_sha256(p) for p in watched_files}

        _run_update_cmd(["git", "fetch", "origin"], "拉取远端更新 (git fetch)", timeout=60)
        _run_update_cmd(["git", "pull", "--ff-only"], "合并最新代码 (git pull --ff-only)", timeout=60)

        new_head = _run_update_cmd(["git", "rev-parse", "HEAD"], "读取更新后提交", timeout=10)
        new_version = _read_app_version()
        new_hashes = {p: _file_sha256(p) for p in watched_files}

        deps_updated = False
        req_path = BASE_DIR / "requirements.txt"
        if new_hashes[req_path] != old_hashes[req_path]:
            uv_bin = _find_uv_binary()
            if uv_bin:
                _run_update_cmd(
                    [uv_bin, "pip", "install", "--python", sys.executable, "-r", str(req_path)],
                    "更新 Python 依赖",
                    timeout=180,
                )
            else:
                _run_update_cmd(
                    [sys.executable, "-m", "pip", "install", "-r", str(req_path)],
                    "更新 Python 依赖",
                    timeout=180,
                )
            deps_updated = True

        frontend_rebuilt = False
        frontend_dir = BASE_DIR / "frontend"
        if (
            old_head != new_head
            and (frontend_dir / "package.json").is_file()
            and shutil.which("npm") is not None
        ):
            npm_bin = shutil.which("npm")
            lock_path = frontend_dir / "package-lock.json"
            if not (frontend_dir / "node_modules").is_dir() or new_hashes[lock_path] != old_hashes[lock_path]:
                npm_install_cmd = [npm_bin, "ci"] if lock_path.is_file() else [npm_bin, "install"]
                _run_update_cmd(npm_install_cmd, "安装前端依赖", timeout=180, cwd=frontend_dir)
            _run_update_cmd([npm_bin, "run", "build"], "构建前端界面", timeout=180, cwd=frontend_dir)
            frontend_rebuilt = True

        app_rebuilt = False
        app_files_changed = any(
            new_hashes[p] != old_hashes[p]
            for p in (BASE_DIR / "macos_app" / "Main.swift", BASE_DIR / "build_macos_app.py", BASE_DIR / "VERSION")
        )
        if app_files_changed and platform.system() == "Darwin" and Path("/Applications/Sonora.app").exists():
            build_py = sys.executable
            if importlib.util.find_spec("PIL") is None:
                sys_py3 = shutil.which("python3")
                if sys_py3:
                    build_py = sys_py3
            _run_update_cmd(
                [build_py, str(BASE_DIR / "build_macos_app.py")],
                "重建 /Applications/Sonora.app",
                timeout=120,
            )
            app_rebuilt = True

        with _UPDATE_CACHE_LOCK:
            _UPDATE_CACHE = None

        updated = old_head != new_head
        if updated:
            msg = f"已更新至 v{new_version}，请重启 Sonora 以加载新版本。"
        else:
            msg = f"当前已是最新版本 v{new_version}。"

        return {
            "ok": True,
            "updated": updated,
            "old_version": old_version,
            "new_version": new_version,
            "deps_updated": deps_updated,
            "frontend_rebuilt": frontend_rebuilt,
            "app_rebuilt": app_rebuilt,
            "restart_required": updated,
            "message": msg,
        }
    finally:
        _UPDATE_LOCK.release()


class StudioStateReq(BaseModel):
    state: Dict[str, Any]


def _score_recovered_state(state: dict, key_name: str, bundle_name: str) -> Tuple[int, int, int, int]:
    """Rank recovered candidates so real saved voices/history always beat empty defaults."""
    voices = state.get("localBreezeVoices")
    q_hist = state.get("quickHistory")
    s_hist = state.get("sfxHistory")
    projs = state.get("projects")
    v_cnt = len(voices) if isinstance(voices, list) else 0
    q_cnt = len(q_hist) if isinstance(q_hist, list) else 0
    s_cnt = len(s_hist) if isinstance(s_hist, list) else 0
    p_cnt = len(projs) if isinstance(projs, list) else 0
    key_rank = {
        "sonora_studio_state_v1": 4,
        "gvs_v3_state": 3,
        "gvs_v2_state": 2,
        "gvs_state": 1,
    }.get(key_name, 0)
    bundle_bonus = 1 if bundle_name == "com.local.gemini-voice-studio" else 0
    return (v_cnt, q_cnt + s_cnt, key_rank, p_cnt + bundle_bonus)


def _recover_legacy_wkwebview_state(webkit_root: Optional[Path] = None) -> Tuple[Optional[dict], str]:
    """One-time read-only recovery of saved studio state from macOS WKWebView LocalStorage SQLite DBs."""
    if webkit_root is None:
        if sys.platform != "darwin":
            return None, ""
        webkit_root = Path.home() / "Library" / "WebKit"
    if not webkit_root.is_dir():
        return None, ""

    best: Optional[Tuple[Tuple[int, int, int, int], dict, str]] = None
    for bundle in _LEGACY_WEBKIT_BUNDLES:
        ws_dir = webkit_root / bundle / "WebsiteData"
        if not ws_dir.is_dir():
            continue
        for db_path in sorted(ws_dir.rglob("localstorage.sqlite3")):
            if not db_path.is_file():
                continue
            try:
                with tempfile.TemporaryDirectory(prefix="sonora_ls_recover_") as td:
                    dst = Path(td) / db_path.name
                    shutil.copy2(db_path, dst)
                    for suffix in ("-wal", "-shm"):
                        side = db_path.with_name(db_path.name + suffix)
                        if side.is_file():
                            shutil.copy2(side, Path(td) / side.name)
                    conn = sqlite3.connect(str(dst))
                    try:
                        tables = {
                            r[0]
                            for r in conn.execute(
                                "SELECT name FROM sqlite_master WHERE type='table'"
                            ).fetchall()
                        }
                        if "ItemTable" not in tables:
                            continue
                        rows = conn.execute("SELECT key, value FROM ItemTable").fetchall()
                    finally:
                        conn.close()
                for key_name, raw_val in rows:
                    if key_name not in _LEGACY_STATE_KEYS:
                        continue
                    if isinstance(raw_val, bytes):
                        txt = raw_val.decode("utf-16-le", errors="replace").lstrip("\ufeff")
                        if not txt.lstrip().startswith("{"):
                            txt = raw_val.decode("utf-8", errors="replace").lstrip("\ufeff")
                    else:
                        txt = str(raw_val)
                    try:
                        parsed = json.loads(txt)
                    except Exception:
                        continue
                    if not isinstance(parsed, dict):
                        continue
                    score = _score_recovered_state(parsed, key_name, bundle)
                    if best is None or score > best[0]:
                        best = (score, parsed, f"wkwebview:{bundle}:{key_name}")
            except Exception as exc:
                logger.warning("Failed reading legacy WKWebView LocalStorage %s: %s", db_path, exc)

    if best is None:
        return None, ""
    return best[1], best[2]


@app.get("/api/state")
def api_get_state():
    """Return persistent server-side studio state, auto-recovering once from legacy macOS WKWebView storage."""
    with _STATE_LOCK:
        if STUDIO_STATE_FILE.is_file():
            try:
                parsed = json.loads(STUDIO_STATE_FILE.read_text(encoding="utf-8"))
                if isinstance(parsed, dict):
                    return {
                        "ok": True,
                        "state": parsed,
                        "recovered_from_legacy": False,
                        "source": "disk",
                    }
            except Exception as exc:
                logger.warning("Failed reading %s; attempting legacy recovery: %s", STUDIO_STATE_FILE, exc)

        recovered, source = _recover_legacy_wkwebview_state()
        if recovered is not None:
            payload = json.dumps(recovered, ensure_ascii=False, indent=2).encode("utf-8")
            _atomic_write_bytes(STUDIO_STATE_FILE, payload)
            return {
                "ok": True,
                "state": recovered,
                "recovered_from_legacy": True,
                "source": source,
            }
        return {
            "ok": True,
            "state": None,
            "recovered_from_legacy": False,
            "source": "empty",
        }


@app.put("/api/state")
def api_put_state(req: StudioStateReq):
    """Atomically persist studio state JSON to server disk (outside HTTP mounts)."""
    payload = json.dumps(req.state, ensure_ascii=False).encode("utf-8")
    if len(payload) > MAX_STUDIO_STATE_BYTES:
        raise HTTPException(status_code=413, detail="Studio state payload exceeds 20MB limit.")
    with _STATE_LOCK:
        _atomic_write_bytes(STUDIO_STATE_FILE, payload)
    return {"ok": True, "saved_bytes": len(payload)}


class GeminiKeyReq(BaseModel):
    api_key: str = Field(default="", max_length=512)


@app.post("/api/settings/gemini-key")
def api_set_gemini_key(req: GeminiKeyReq):
    """Save or clear GEMINI_API_KEY in local .env and live process environment."""
    val = req.api_key.strip()
    if val and not re.fullmatch(r"[A-Za-z0-9_\-\.:+/=]+", val):
        raise HTTPException(
            status_code=400,
            detail="API Key 格式不合法（不能包含空格、引号、换行或 Shell 特殊字符）。",
        )
    _write_dotenv_key("GEMINI_API_KEY", val)
    with _ENV_LOCK:
        if val:
            os.environ["GEMINI_API_KEY"] = val
        else:
            os.environ.pop("GEMINI_API_KEY", None)
    return {
        "ok": True,
        "has_gemini_key": bool(val),
        "masked_gemini_key": _mask_secret(val),
    }


def _stitch_wavs_24k(paths: List[Path], out_path: Path) -> None:
    """Normalize WAV files to 24kHz mono PCM and concatenate them seamlessly."""
    norm_paths: List[Path] = []
    concat_list = out_path.with_suffix(".concat.txt")
    try:
        for i, p in enumerate(paths):
            np = out_path.with_name(f"{out_path.stem}_norm_{i:02d}.wav")
            convert_to_24k_mono(p, np)
            norm_paths.append(np)
        concat_list.write_text("\n".join(_ffmpeg_concat_quote(p) for p in norm_paths), encoding="utf-8")
        run_ffmpeg(
            ["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", str(concat_list), "-c", "copy", str(out_path)],
            err_prefix="Audio concatenation failed",
        )
    finally:
        concat_list.unlink(missing_ok=True)
        for np in norm_paths:
            np.unlink(missing_ok=True)


@app.post("/api/tts/synthesize")
def api_synthesize(req: SynthesizeReq):
    eff_model = (req.model or "").strip() or DEFAULT_GEMINI_TTS_MODEL
    validate_engine_voice(eff_model, req.voice_id, req.ref_audio, req.voice_persona)
    if eff_model == "breeze-tts-2":
        wav_bytes = breeze_tts_call(
            req.text,
            req.style,
            req.voice_persona,
            req.ref_audio,
            req.ref_text,
            req.language,
            req.guidance_scale,
            req.seed,
        )
    else:
        key = get_gemini_key()
        wav_bytes = gemini_tts_call(key, eff_model, req.text, req.style, req.voice_id, req.speakers, req.sample_rate)
    fname = f"take_{uuid.uuid4().hex[:8]}.wav"
    out = TAKES_DIR / fname
    out.write_bytes(wav_bytes)
    normalize_wav_loudness(out)
    return {"ok": True, "audio_url": f"/workspace_audio/takes/{fname}", "duration": probe_duration(out)}


@app.post("/api/tts/dialogue")
def api_tts_dialogue(req: DialogueSynthesizeReq):
    if not req.turns:
        raise HTTPException(status_code=400, detail="No dialogue turns provided.")

    eff_model = (req.model or "").strip() or DEFAULT_GEMINI_TTS_MODEL
    for t in req.turns:
        validate_engine_voice(eff_model, t.voice_id, t.ref_audio, t.voice_persona)

    if eff_model == "breeze-tts-2":
        seg_results = []
        turn_paths: List[Path] = []
        for idx, t in enumerate(req.turns):
            wav_bytes = breeze_tts_call(
                t.text,
                t.style,
                t.voice_persona,
                t.ref_audio,
                t.ref_text,
                t.language,
                t.guidance_scale,
                t.seed,
            )
            fname = f"turn_{uuid.uuid4().hex[:8]}_{idx+1:02d}.wav"
            fpath = TAKES_DIR / fname
            fpath.write_bytes(wav_bytes)
            normalize_wav_loudness(fpath)
            seg_results.append({
                "id": t.id or f"turn_{idx+1}",
                "audio_url": f"/workspace_audio/takes/{fname}",
                "duration": probe_duration(fpath),
            })
            turn_paths.append(fpath)
        master_name = f"dialogue_{uuid.uuid4().hex[:8]}.wav"
        master_path = TAKES_DIR / master_name
        _stitch_wavs_24k(turn_paths, master_path)
        return {
            "ok": True,
            "mode": "per_turn_stitched",
            "master_url": f"/workspace_audio/takes/{master_name}",
            "duration": probe_duration(master_path),
            "segments": seg_results,
        }

    key = get_gemini_key()

    speakers_ordered: List[Dict[str, str]] = []
    seen_speakers = set()
    for t in req.turns:
        if t.speaker not in seen_speakers:
            seen_speakers.add(t.speaker)
            speakers_ordered.append({"speaker": t.speaker, "voice": t.voice_id})

    has_custom_voice = any(s["voice"].startswith(("voice_", "voicekey_")) for s in speakers_ordered)
    can_native = req.prefer_native and 1 <= len(speakers_ordered) <= 2 and not has_custom_voice

    if can_native:
        content_items = []
        for t in req.turns:
            ann: Dict[str, Any] = {"type": "speech_metadata", "speaker": t.speaker}
            if t.style and t.style.strip():
                ann["style"] = t.style.strip()
            content_items.append({"type": "text", "text": adapt_text_for_gemini(t.text), "annotations": [ann]})

        payload = {
            "model": eff_model,
            "input": [{"type": "user_input", "content": content_items}],
            "response_format": {"type": "audio"},
            "generation_config": {"speech_config": {"speakers": speakers_ordered}},
            "store": False,
        }
        res = http_json(
            f"{GEMINI_API_BASE}/interactions",
            payload=payload,
            headers=gemini_headers(key),
            timeout=180,
        )
        wav_bytes = extract_audio_from_steps(res)
        master_name = f"dialogue_{uuid.uuid4().hex[:8]}.wav"
        master_path = TAKES_DIR / master_name
        master_path.write_bytes(wav_bytes)
        normalize_wav_loudness(master_path)
        return {
            "ok": True,
            "mode": "native_multi_speaker",
            "master_url": f"/workspace_audio/takes/{master_name}",
            "duration": probe_duration(master_path),
            "segments": [],
        }

    # Per-turn synthesis for custom voices (voice_...) or >2 speakers
    def synth_turn(idx_turn: Tuple[int, DialogueTurn]) -> Tuple[int, dict, Path]:
        idx, t = idx_turn
        wav_bytes = gemini_tts_call(key, eff_model, t.text, t.style, t.voice_id)
        fname = f"turn_{uuid.uuid4().hex[:8]}_{idx+1:02d}.wav"
        fpath = TAKES_DIR / fname
        fpath.write_bytes(wav_bytes)
        normalize_wav_loudness(fpath)
        return idx, {
            "id": t.id or f"turn_{idx+1}",
            "audio_url": f"/workspace_audio/takes/{fname}",
            "duration": probe_duration(fpath),
        }, fpath

    with ThreadPoolExecutor(max_workers=3) as pool:
        ordered = sorted(pool.map(synth_turn, enumerate(req.turns)), key=lambda x: x[0])

    seg_results = [item[1] for item in ordered]
    turn_paths = [item[2] for item in ordered]
    master_name = f"dialogue_{uuid.uuid4().hex[:8]}.wav"
    master_path = TAKES_DIR / master_name
    _stitch_wavs_24k(turn_paths, master_path)
    return {
        "ok": True,
        "mode": "per_turn_stitched",
        "master_url": f"/workspace_audio/takes/{master_name}",
        "duration": probe_duration(master_path),
        "segments": seg_results,
    }


@app.post("/api/tts/batch-split")
def api_batch_split(req: BatchSplitReq):
    if not req.segments:
        raise HTTPException(status_code=400, detail="No segments provided.")

    eff_model = (req.model or "").strip() or DEFAULT_GEMINI_TTS_MODEL
    validate_engine_voice(eff_model, req.voice_id, req.ref_audio, req.voice_persona)

    if eff_model == "breeze-tts-2":
        results = []
        seg_paths: List[Path] = []
        for idx, seg in enumerate(req.segments):
            wav_bytes = breeze_tts_call(
                seg.get("text", ""),
                seg.get("style", ""),
                req.voice_persona,
                req.ref_audio,
                req.ref_text,
                req.language,
                req.guidance_scale,
                seg.get("seed", req.seed),
            )
            fname = f"take_{uuid.uuid4().hex[:8]}_{idx+1:02d}.wav"
            fpath = TAKES_DIR / fname
            fpath.write_bytes(wav_bytes)
            normalize_wav_loudness(fpath)
            results.append({
                "id": seg.get("id") or f"seg_{idx+1}",
                "audio_url": f"/workspace_audio/takes/{fname}",
                "duration": probe_duration(fpath),
            })
            seg_paths.append(fpath)
        master_name = f"batch_{uuid.uuid4().hex[:8]}.wav"
        master_path = TAKES_DIR / master_name
        _stitch_wavs_24k(seg_paths, master_path)
        return {
            "ok": True,
            "strategy": "breeze_sequential",
            "master_url": f"/workspace_audio/takes/{master_name}",
            "segments": results,
        }

    key = get_gemini_key()

    if req.strategy == "parallel_exact":
        def synth_seg(idx_seg: Tuple[int, dict]) -> Tuple[int, dict, Path]:
            idx, seg = idx_seg
            wav_bytes = gemini_tts_call(
                key,
                eff_model,
                seg.get("text", ""),
                seg.get("style", ""),
                req.voice_id,
                req.speakers,
            )
            fname = f"take_{uuid.uuid4().hex[:8]}_{idx+1:02d}.wav"
            fpath = TAKES_DIR / fname
            fpath.write_bytes(wav_bytes)
            normalize_wav_loudness(fpath)
            return idx, {
                "id": seg.get("id") or f"seg_{idx+1}",
                "audio_url": f"/workspace_audio/takes/{fname}",
                "duration": probe_duration(fpath),
            }, fpath

        with ThreadPoolExecutor(max_workers=3) as pool:
            ordered = sorted(pool.map(synth_seg, enumerate(req.segments)), key=lambda x: x[0])

        results = [item[1] for item in ordered]
        seg_paths = [item[2] for item in ordered]
        master_name = f"batch_{uuid.uuid4().hex[:8]}.wav"
        master_path = TAKES_DIR / master_name
        _stitch_wavs_24k(seg_paths, master_path)
        return {
            "ok": True,
            "strategy": "parallel_exact",
            "master_url": f"/workspace_audio/takes/{master_name}",
            "segments": results,
        }

    # Opt-in continuous_split
    joined = "\n<long pause>\n".join(s.get("text", "").strip() for s in req.segments)
    style = req.segments[0].get("style", "")
    wav_bytes = gemini_tts_call(key, eff_model, joined, style, req.voice_id, req.speakers)
    master_name = f"batch_{uuid.uuid4().hex[:8]}.wav"
    master_path = TAKES_DIR / master_name
    master_path.write_bytes(wav_bytes)
    total_dur = probe_duration(master_path)

    n = len(req.segments)
    if n == 1:
        return {
            "ok": True,
            "strategy": "continuous_split",
            "master_url": f"/workspace_audio/takes/{master_name}",
            "segments": [{"id": req.segments[0]["id"], "audio_url": f"/workspace_audio/takes/{master_name}", "duration": total_dur}],
        }

    ffmpeg_bin = _resolve_ffmpeg() or "ffmpeg"
    proc = subprocess.run(
        [ffmpeg_bin, "-i", str(master_path), "-af", "silencedetect=noise=-35dB:d=0.6", "-f", "null", "-"],
        capture_output=True,
        text=True,
        **_subprocess_kwargs(text=True),
    )
    silences = []
    cur_start = None
    for line in proc.stderr.splitlines():
        m1 = re.search(r"silence_start:\s*([0-9.]+)", line)
        m2 = re.search(r"silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)", line)
        if m1:
            cur_start = float(m1.group(1))
        elif m2 and cur_start is not None:
            end = float(m2.group(1))
            dur = float(m2.group(2))
            silences.append(((cur_start + end) / 2.0, dur))
            cur_start = None

    top_cuts = sorted(sorted(silences, key=lambda x: x[1], reverse=True)[: n - 1], key=lambda x: x[0])
    cut_points = [0.0] + [c[0] for c in top_cuts] + [total_dur]
    if len(cut_points) < n + 1:
        cut_points = [total_dur * i / n for i in range(n + 1)]

    results = []
    for idx, seg in enumerate(req.segments):
        s_t, e_t = cut_points[idx], cut_points[idx + 1]
        seg_name = f"split_{uuid.uuid4().hex[:8]}_{idx+1:02d}.wav"
        seg_path = TAKES_DIR / seg_name
        run_ffmpeg(
            ["ffmpeg", "-y", "-i", str(master_path), "-ss", f"{s_t:.3f}", "-to", f"{e_t:.3f}", "-c", "copy", str(seg_path)],
            err_prefix="Segment split failed",
        )
        results.append({"id": seg["id"], "audio_url": f"/workspace_audio/takes/{seg_name}", "duration": probe_duration(seg_path)})

    return {
        "ok": True,
        "strategy": "continuous_split",
        "master_url": f"/workspace_audio/takes/{master_name}",
        "segments": results,
    }


@app.get("/api/voices/cloud")
def api_cloud_voices(
    type: Optional[str] = None,
    language_code: Optional[str] = None,
    gender: Optional[str] = None,
    pitch: Optional[str] = None,
    search: Optional[str] = None,
    page_size: int = 50,
    page_token: Optional[str] = None,
):
    key = get_gemini_key()
    page_size = max(1, min(200, int(page_size)))
    params: List[Tuple[str, str]] = [("page_size", str(page_size))]
    if type == "custom":
        params.extend([("type", "prompted"), ("type", "replicated")])
    elif type:
        params.append(("type", type))
    if language_code:
        params.append(("language_code", language_code))
    if gender:
        params.append(("gender", gender))
    if pitch:
        params.append(("pitch", pitch))
    if search:
        params.append(("search", search))
    if page_token:
        params.append(("page_token", page_token))

    qs = urllib.parse.urlencode(params, doseq=True)
    res = http_json(
        f"{GEMINI_API_BASE}/voices?{qs}",
        method="GET",
        headers=gemini_headers(key, json_body=False),
        timeout=30,
    )
    voices = res.get("voices", [])
    custom_count = sum(1 for v in voices if v.get("type") in ("prompted", "replicated"))
    return {
        "ok": True,
        "voices": voices,
        "next_page_token": res.get("next_page_token"),
        "custom_count": custom_count,
    }


@app.get("/api/voices/cloud/{voice_id}/preview")
def api_cloud_voice_preview(voice_id: str, lang: str = Query("en-US"), text: str = Query("")):
    if not re.fullmatch(r"[a-zA-Z0-9_\-]{1,128}", voice_id):
        raise HTTPException(status_code=400, detail="Invalid voice_id format.")
    safe_lang = re.sub(r"[^a-zA-Z0-9_\-]", "_", (lang or "en-US").strip())[:24] or "en-US"
    custom_text = text.strip()[:300]
    if custom_text:
        thash = hashlib.sha1(f"{safe_lang}|{custom_text}".encode("utf-8")).hexdigest()[:10]
        cache_path = VOICES_DIR / f"cloud_prev_{voice_id}_{safe_lang}_{thash}.wav"
    else:
        cache_path = VOICES_DIR / f"cloud_prev_{voice_id}_{safe_lang}.wav"

    lock = _get_keyed_lock(f"cloud_prev:{cache_path.name}")
    with lock:
        if cache_path.is_file() and cache_path.stat().st_size > 0:
            return {
                "ok": True,
                "audio_url": f"/workspace_audio/voices/{cache_path.name}",
                "duration": probe_duration(cache_path),
                "source": "cache",
            }

        key = get_gemini_key()
        if not custom_text and voice_id.startswith("voice_"):
            vdata = http_json(
                f"{GEMINI_API_BASE}/voices/{voice_id}",
                method="GET",
                headers=gemini_headers(key, json_body=False),
                timeout=30,
            )
            sample_b64 = (vdata.get("sample_audio") or {}).get("data")
            if sample_b64:
                _atomic_write_bytes(cache_path, base64.b64decode(sample_b64))
                return {
                    "ok": True,
                    "audio_url": f"/workspace_audio/voices/{cache_path.name}",
                    "duration": probe_duration(cache_path),
                    "source": "sample_audio",
                }
            lang = vdata.get("language_code") or lang

        audition_line = custom_text or (
            "有些故事，不需要大声宣讲，时间会替它说话。"
            if lang.lower().startswith("zh")
            else "Every great story begins with a voice that feels unmistakably real."
        )
        wav_bytes = gemini_tts_call(key, DEFAULT_GEMINI_TTS_LITE_MODEL, audition_line, "", voice_id)
        _atomic_write_bytes(cache_path, wav_bytes)
        return {
            "ok": True,
            "audio_url": f"/workspace_audio/voices/{cache_path.name}",
            "duration": probe_duration(cache_path),
            "source": "synthesized",
        }


@app.delete("/api/voices/cloud/{voice_id}")
def api_voice_delete(voice_id: str):
    if not re.fullmatch(r"voice_[a-zA-Z0-9_\-]{4,120}", voice_id):
        raise HTTPException(status_code=400, detail="Only stored custom voices (voice_...) can be deleted.")
    key = get_gemini_key()
    http_json(
        f"{GEMINI_API_BASE}/voices/{voice_id}",
        method="DELETE",
        headers=gemini_headers(key, json_body=False),
        timeout=30,
    )
    for p in VOICES_DIR.glob(f"cloud_prev_{voice_id}*.wav"):
        p.unlink(missing_ok=True)
    return {"ok": True, "deleted_id": voice_id}


@app.post("/api/voices/design")
def api_voice_design(req: VoiceDesignReq):
    persona = req.persona.strip()
    eff_model = (req.model or "").strip() or DEFAULT_GEMINI_TTS_MODEL
    if eff_model == "breeze-tts-2":
        sample_line = req.sample_text.strip() or (
            "有些故事，不需要大声宣讲，时间会替它说话。"
            if req.language_code.lower().startswith("zh")
            else "Every great story begins with a voice that feels unmistakably real."
        )
        wav_bytes = breeze_tts_call(
            sample_line,
            "",
            persona,
            None,
            "",
            req.language_code,
        )
        preview_name = f"breeze_design_{uuid.uuid4().hex[:8]}.wav"
        preview_path = VOICES_DIR / preview_name
        preview_path.write_bytes(wav_bytes)
        normalize_wav_loudness(preview_path)
        prev_url = f"/workspace_audio/voices/{preview_name}"
        return {
            "ok": True,
            "voice_id": f"breeze_design_{uuid.uuid4().hex[:8]}",
            "preview_url": prev_url,
            "ref_audio": prev_url,
            "ref_text": sample_line,
            "duration": probe_duration(preview_path),
            "display_name": req.display_name,
            "persona": persona,
            "local": True,
        }

    key = get_gemini_key()
    translation_note = ""
    if req.auto_translate_persona and re.search(r"[\u4e00-\u9fff]", persona):
        try:
            res = call_llm_json(
                (
                    "Translate and refine this voice persona into a concise 1-2 sentence English studio "
                    "Voice Design prompt (include pop filter, clean studio mic, zero harsh sibilance).\n"
                    f"Input: {persona}"
                ),
                "You are a vocal casting director.",
                req.llm_config,
                json_schema=PERSONA_SCHEMA,
            )
            if res.get("persona"):
                persona = res["persona"]
        except Exception as exc:
            translation_note = f"人设自动译为英文失败，已使用原文提交（{_format_exc_detail(exc)[:100]}）"
            logger.warning("Voice design persona translation failed: %s", exc)

    vdata = http_json(
        f"{GEMINI_API_BASE}/voices",
        payload={
            "store": True,
            "voice": {
                "model": eff_model,
                "type": "prompted",
                "display_name": req.display_name,
                "gender": req.gender,
                "language_code": req.language_code,
                "prompted": {"input": persona},
            },
        },
        headers=gemini_headers(key),
        timeout=90,
    )
    vid = vdata.get("id")
    if not vid:
        raise HTTPException(status_code=502, detail="Gemini Voices API returned no voice id.")
    preview_name = f"voice_{uuid.uuid4().hex[:8]}.wav"
    preview_path = VOICES_DIR / preview_name
    wrote_preview = False
    if req.sample_text.strip():
        wav_bytes = gemini_tts_call(key, eff_model, req.sample_text, "", vid)
        preview_path.write_bytes(wav_bytes)
        normalize_wav_loudness(preview_path)
        wrote_preview = True
    elif (vdata.get("sample_audio") or {}).get("data"):
        preview_path.write_bytes(base64.b64decode(vdata["sample_audio"]["data"]))
        wrote_preview = True

    return {
        "ok": True,
        "voice_id": vid,
        "preview_url": f"/workspace_audio/voices/{preview_name}" if wrote_preview else None,
        "duration": probe_duration(preview_path) if wrote_preview else 0.0,
        "display_name": req.display_name,
        "persona": persona,
        "expire_time": vdata.get("expire_time"),
        "translation_note": translation_note,
    }


@app.post("/api/voices/cast-arena")
def api_cast_arena(req: CastArenaReq):
    brief = req.brief.strip()
    eff_model = (req.model or "").strip() or DEFAULT_GEMINI_TTS_MODEL
    angles = [
        ("A", "Warm & Natural", f"{brief}. Warm, natural tone, studio pop-filter mic, smooth rounded consonants."),
        ("B", "Crisp & Youthful", f"{brief}. Slightly younger, crisp articulate diction, clean studio mic."),
        ("C", "Deep & Restrained", f"{brief}. Slightly deeper chest resonance, calm restrained gravity, studio mic."),
        ("D", "Intimate Storyteller", f"{brief}. Intimate documentary storytelling cadence, gentle understated emotion."),
    ]
    if eff_model == "breeze-tts-2":
        candidates = []
        seeds = [101, 202, 303, 404]
        for (slot, angle, persona), seed in zip(angles, seeds):
            wav_bytes = breeze_tts_call(
                req.audition_text,
                "",
                persona,
                None,
                "",
                req.language_code,
                seed=seed,
            )
            uid = uuid.uuid4().hex[:6]
            vid = f"breeze_arena_{slot}_{uid}"
            fname = f"{vid}.wav"
            fpath = VOICES_DIR / fname
            fpath.write_bytes(wav_bytes)
            normalize_wav_loudness(fpath)
            prev_url = f"/workspace_audio/voices/{fname}"
            candidates.append({
                "slot": slot,
                "angle": angle,
                "voice_id": vid,
                "persona": persona,
                "preview_url": prev_url,
                "ref_audio": prev_url,
                "ref_text": req.audition_text,
                "seed": seed,
                "duration": probe_duration(fpath),
                "local": True,
            })
        return {"ok": True, "candidates": candidates, "translation_note": ""}

    key = get_gemini_key()
    translation_note = ""
    if req.auto_translate_brief and re.search(r"[\u4e00-\u9fff]", brief):
        try:
            res = call_llm_json(
                f"Translate this casting brief into a concise English studio voice description:\n{brief}",
                "You are a vocal casting director.",
                req.llm_config,
                json_schema=PERSONA_SCHEMA,
            )
            if res.get("persona"):
                brief = res["persona"]
        except Exception as exc:
            translation_note = f"盲测简介自动译为英文失败，已使用原文生成（{_format_exc_detail(exc)[:100]}）"
            logger.warning("Cast arena brief translation failed: %s", exc)

    angles = [
        ("A", "Warm & Natural", f"{brief}. Warm, natural tone, studio pop-filter mic, smooth rounded consonants."),
        ("B", "Crisp & Youthful", f"{brief}. Slightly younger, crisp articulate diction, clean studio mic."),
        ("C", "Deep & Restrained", f"{brief}. Slightly deeper chest resonance, calm restrained gravity, studio mic."),
        ("D", "Intimate Storyteller", f"{brief}. Intimate documentary storytelling cadence, gentle understated emotion."),
    ]

    def build_slot(slot_tuple):
        slot, angle, persona = slot_tuple
        vdata = http_json(
            f"{GEMINI_API_BASE}/voices",
            payload={
                "store": True,
                "voice": {
                    "model": eff_model,
                    "type": "prompted",
                    "display_name": f"Arena_{slot}_{uuid.uuid4().hex[:4]}",
                    "gender": req.gender,
                    "language_code": req.language_code,
                    "prompted": {"input": persona},
                },
            },
            headers=gemini_headers(key),
            timeout=90,
        )
        vid = vdata.get("id")
        if not vid:
            raise HTTPException(status_code=502, detail=f"Gemini Voices API returned no voice id for slot {slot}.")
        wav_bytes = gemini_tts_call(key, eff_model, req.audition_text, "", vid)
        fname = f"arena_{slot}_{uuid.uuid4().hex[:6]}.wav"
        fpath = VOICES_DIR / fname
        fpath.write_bytes(wav_bytes)
        normalize_wav_loudness(fpath)
        return {
            "slot": slot,
            "angle": angle,
            "voice_id": vid,
            "persona": persona,
            "preview_url": f"/workspace_audio/voices/{fname}",
            "duration": probe_duration(fpath),
        }

    with ThreadPoolExecutor(max_workers=4) as pool:
        candidates = list(pool.map(build_slot, angles))
    return {"ok": True, "candidates": candidates, "translation_note": translation_note}


@app.post("/api/voices/arena-pick")
def api_arena_pick(req: ArenaPickReq):
    has_cloud_rejects = any(rid and rid != req.winner_id and rid.startswith("voice_") for rid in req.reject_ids)
    key = get_gemini_key() if has_cloud_rejects else ""
    deleted = 0
    warnings: List[str] = []
    for rid in req.reject_ids:
        if not rid or rid == req.winner_id:
            continue
        if rid.startswith("breeze_arena_") and re.fullmatch(r"breeze_arena_[A-D]_[a-f0-9]{6}", rid):
            p = VOICES_DIR / f"{rid}.wav"
            if p.is_file():
                try:
                    p.unlink()
                    deleted += 1
                except OSError as exc:
                    warnings.append(f"本地候选 {rid} 清理失败: {exc}")
            continue
        if not rid.startswith("voice_"):
            continue
        try:
            http_json(
                f"{GEMINI_API_BASE}/voices/{rid}",
                method="DELETE",
                headers=gemini_headers(key, json_body=False),
                timeout=20,
            )
            deleted += 1
        except Exception as exc:
            warnings.append(f"云端候选 {rid} 删除失败: {_format_exc_detail(exc)[:100]}")
            logger.warning("Failed to delete rejected arena cloud voice %s: %s", rid, exc)
    return {"ok": True, "winner_id": req.winner_id, "deleted": deleted, "warnings": warnings}


@app.post("/api/voices/remix")
def api_voice_remix(req: RemixReq):
    eff_model = (req.model or "").strip() or DEFAULT_GEMINI_TTS_MODEL
    if eff_model == "breeze-tts-2" or req.base_voice.startswith("breeze_"):
        directives = []
        if req.age_shift == "younger":
            directives.append("slightly younger tone")
        elif req.age_shift == "older":
            directives.append("slightly more mature tone")
        if req.warmth == "lighter":
            directives.append("lighter brighter timbre")
        elif req.warmth == "warmer":
            directives.append("warmer richer chest resonance")
        if req.pitch_shift == "deeper":
            directives.append("deeper lower pitch")
        elif req.pitch_shift == "brighter":
            directives.append("higher brighter pitch")
        if req.pace_shift == "slower":
            directives.append("slower unhurried pacing")
        elif req.pace_shift == "faster":
            directives.append("faster brisk pacing")
        if req.note.strip():
            directives.append(req.note.strip())
        remix_dir = ", ".join(directives) or "refined studio delivery"
        merged_persona = f"{req.base_persona}. {remix_dir}".strip(". ")
        audition = req.audition_text.strip() or (
            "有些故事，不需要大声宣讲，时间会替它说话。"
            if req.language_code.lower().startswith("zh")
            else "Every great story begins with a voice that feels unmistakably real."
        )
        has_ref = bool((req.ref_audio or "").strip())
        wav_bytes = breeze_tts_call(
            audition,
            style=remix_dir if has_ref else "",
            voice_persona="" if has_ref else merged_persona,
            ref_audio_url=req.ref_audio,
            ref_text=req.ref_text,
            language=req.language_code,
        )
        vid = uuid.uuid4().hex[:8]
        if req.preview_only:
            fname = f"breeze_remix_prev_{vid}.wav"
            fpath = TAKES_DIR / fname
            fpath.write_bytes(wav_bytes)
            normalize_wav_loudness(fpath)
            prev_url = f"/workspace_audio/takes/{fname}"
            return {
                "ok": True,
                "preview_only": True,
                "audio": prev_url,
                "preview_url": prev_url,
                "duration": probe_duration(fpath),
                "direction": remix_dir,
                "persona": merged_persona,
                "base_voice": req.base_voice,
                "local": True,
                "translation_note": "",
            }

        fname = f"breeze_remix_{vid}.wav"
        fpath = VOICES_DIR / fname
        fpath.write_bytes(wav_bytes)
        normalize_wav_loudness(fpath)
        prev_url = f"/workspace_audio/voices/{fname}"
        return {
            "ok": True,
            "voice_id": f"breeze_remix_{vid}",
            "preview_url": prev_url,
            "audio": prev_url,
            "duration": probe_duration(fpath),
            "display_name": req.display_name,
            "ref_audio": prev_url,
            "ref_text": audition,
            "persona": merged_persona,
            "direction": remix_dir,
            "base_voice": req.base_voice,
            "local": True,
            "translation_note": "",
        }

    if req.base_voice.startswith("recipe_"):
        raise HTTPException(
            status_code=400,
            detail="Recipe voices must be materialized via /api/voices/design before remixing.",
        )

    key = get_gemini_key()
    note = req.note.strip()
    translation_note = ""
    if note and req.auto_translate_note and re.search(r"[\u4e00-\u9fff]", note):
        try:
            res = call_llm_json(
                f"Translate this voice remix instruction into concise English:\n{note}",
                "You are a vocal casting director.",
                req.llm_config,
                json_schema=PERSONA_SCHEMA,
            )
            if res.get("persona"):
                note = res["persona"]
        except Exception as exc:
            translation_note = f"微调说明自动译为英文失败，已使用原文提交（{_format_exc_detail(exc)[:100]}）"
            logger.warning("Voice remix note translation failed: %s", exc)

    deltas = []
    if req.age_shift == "younger":
        deltas.append("make the voice sound slightly younger and fresher")
    elif req.age_shift == "older":
        deltas.append("make the voice sound slightly older and more seasoned")

    if req.warmth == "lighter":
        deltas.append("lighter, crisper, and brighter diction")
    elif req.warmth == "warmer":
        deltas.append("warmer, richer chest resonance")

    if req.pitch_shift == "deeper":
        deltas.append("slightly lower pitch")
    elif req.pitch_shift == "brighter":
        deltas.append("slightly higher pitch")

    if req.pace_shift == "slower":
        deltas.append("more unhurried, measured pacing")
    elif req.pace_shift == "faster":
        deltas.append("slightly brisker, tighter pacing")

    if note:
        deltas.append(note)

    relative_prompt = "; ".join(deltas) if deltas else "slightly smoother studio delivery"

    # Official Gemini Voice Remixing: omit gender/language_code so base_voice accent & language are preserved
    store_voice = not req.preview_only
    vdata = http_json(
        f"{GEMINI_API_BASE}/voices",
        payload={
            "store": store_voice,
            "voice": {
                "model": eff_model,
                "type": "prompted",
                "display_name": req.display_name,
                "prompted": {
                    "base_voice": req.base_voice,
                    "input": relative_prompt,
                },
            },
        },
        headers=gemini_headers(key),
        timeout=90,
    )
    vid = vdata.get("id") if store_voice else (vdata.get("key") or vdata.get("id"))
    if not vid and not (vdata.get("sample_audio") or {}).get("data"):
        raise HTTPException(status_code=502, detail="Gemini Voices API returned no remixed voice id or audio.")

    if req.preview_only:
        preview_name = f"remix_prev_{uuid.uuid4().hex[:8]}.wav"
        preview_path = TAKES_DIR / preview_name
        audition_line = req.audition_text.strip()
        if audition_line and vid:
            wav_bytes = gemini_tts_call(key, eff_model, audition_line, "", vid)
            preview_path.write_bytes(wav_bytes)
            normalize_wav_loudness(preview_path)
        elif (vdata.get("sample_audio") or {}).get("data"):
            preview_path.write_bytes(base64.b64decode(vdata["sample_audio"]["data"]))
            normalize_wav_loudness(preview_path)
        elif vid:
            fallback_line = (
                "有些故事，不需要大声宣讲，时间会替它说话。"
                if req.language_code.lower().startswith("zh")
                else "Every great story begins with a voice that feels unmistakably real."
            )
            wav_bytes = gemini_tts_call(key, eff_model, fallback_line, "", vid)
            preview_path.write_bytes(wav_bytes)
            normalize_wav_loudness(preview_path)
        else:
            raise HTTPException(status_code=502, detail="Gemini voice remix returned no audition audio.")
        prev_url = f"/workspace_audio/takes/{preview_name}"
        return {
            "ok": True,
            "preview_only": True,
            "audio": prev_url,
            "preview_url": prev_url,
            "duration": probe_duration(preview_path),
            "direction": relative_prompt,
            "remix_prompt": relative_prompt,
            "base_voice": req.base_voice,
            "translation_note": translation_note,
        }

    if not vid:
        raise HTTPException(status_code=502, detail="Gemini Voices API returned no voice id.")
    preview_name = f"remix_{uuid.uuid4().hex[:8]}.wav"
    preview_path = VOICES_DIR / preview_name
    wrote_preview = False

    if req.audition_text.strip():
        wav_bytes = gemini_tts_call(key, eff_model, req.audition_text, "", vid)
        preview_path.write_bytes(wav_bytes)
        normalize_wav_loudness(preview_path)
        wrote_preview = True
    elif (vdata.get("sample_audio") or {}).get("data"):
        preview_path.write_bytes(base64.b64decode(vdata["sample_audio"]["data"]))
        wrote_preview = True

    prev_url = f"/workspace_audio/voices/{preview_name}" if wrote_preview else None
    return {
        "ok": True,
        "voice_id": vid,
        "base_voice": req.base_voice,
        "preview_url": prev_url,
        "audio": prev_url,
        "duration": probe_duration(preview_path) if wrote_preview else 0.0,
        "display_name": req.display_name,
        "expire_time": vdata.get("expire_time"),
        "direction": relative_prompt,
        "remix_prompt": relative_prompt,
        "translation_note": translation_note,
    }


@app.post("/api/voices/replicate")
def api_voice_replicate(
    display_name: str = Form(...),
    language_code: str = Form("zh-CN"),
    sample_text: str = Form(""),
    store: bool = Form(True),
    model: str = Form(DEFAULT_GEMINI_TTS_MODEL),
    denoise: bool = Form(False),
    source_audio: UploadFile = File(...),
    consent_audio: UploadFile = File(...),
):
    key = get_gemini_key()
    eff_model = (model or "").strip() or DEFAULT_GEMINI_TTS_MODEL
    rid = uuid.uuid4().hex[:8]
    raw_src = VOICES_DIR / f"rep_raw_src_{rid}.bin"
    raw_con = VOICES_DIR / f"rep_raw_con_{rid}.bin"
    wav_src = VOICES_DIR / f"rep_src_{rid}.wav"
    wav_con = VOICES_DIR / f"rep_con_{rid}.wav"
    clean_src = VOICES_DIR / f"rep_csrc_{rid}.wav"
    clean_con = VOICES_DIR / f"rep_ccon_{rid}.wav"
    preview_name = f"rep_prev_{rid}.wav"
    preview_path = VOICES_DIR / preview_name

    try:
        raw_src.write_bytes(_read_upload_limited(source_audio))
        raw_con.write_bytes(_read_upload_limited(consent_audio))
        convert_to_24k_mono(raw_src, wav_src)
        convert_to_24k_mono(raw_con, wav_con)
        if denoise:
            denoise_wav_file(wav_src, clean_src, "standard")
            denoise_wav_file(wav_con, clean_con, "standard")
            shutil.move(str(clean_src), str(wav_src))
            shutil.move(str(clean_con), str(wav_con))

        src_bytes = wav_src.read_bytes()
        con_bytes = wav_con.read_bytes()
        if len(src_bytes) > MAX_INLINE_AUDIO_BYTES or len(con_bytes) > MAX_INLINE_AUDIO_BYTES:
            raise HTTPException(
                status_code=413,
                detail="Reference or consent audio exceeds 14MB inline limit for Gemini Voice Replication.",
            )
        src_b64 = base64.b64encode(src_bytes).decode("utf-8")
        con_b64 = base64.b64encode(con_bytes).decode("utf-8")

        voice_payload: Dict[str, Any] = {
            "model": eff_model,
            "type": "replicated",
            "display_name": display_name,
            "replicated": {
                "source_audio": {"mime_type": "audio/wav", "data": src_b64},
                "consent_audio": {"mime_type": "audio/wav", "data": con_b64},
            },
        }
        if language_code and language_code.strip():
            voice_payload["language_code"] = language_code.strip()

        vdata = http_json(
            f"{GEMINI_API_BASE}/voices",
            payload={
                "store": store,
                "voice": voice_payload,
            },
            headers=gemini_headers(key),
            timeout=120,
        )
        vid = vdata.get("id") if store else vdata.get("key")
        if not vid:
            raise HTTPException(status_code=502, detail="Gemini Voices API returned no replicated voice id/key.")
        if sample_text.strip():
            wav_bytes = gemini_tts_call(key, eff_model, sample_text, "", vid)
            preview_path.write_bytes(wav_bytes)
            normalize_wav_loudness(preview_path)
        else:
            shutil.copyfile(wav_src, preview_path)

        return {
            "ok": True,
            "voice_id": vid,
            "storage_mode": "stateful" if store else "stateless",
            "expire_time": vdata.get("expire_time"),
            "preview_url": f"/workspace_audio/voices/{preview_name}",
            "duration": probe_duration(preview_path),
            "display_name": display_name,
        }
    finally:
        for p in (raw_src, raw_con, wav_src, wav_con, clean_src, clean_con):
            p.unlink(missing_ok=True)


@app.post("/api/qa/audit")
def api_qa_audit(req: QaReq):
    audio_path = resolve_local_audio(req.audio_url)
    seg_list, engine_used = transcribe_audio(audio_path, req.language, req.asr_engine)
    recognized = "".join(s["text"] for s in seg_list)

    exp_clean = strip_tags_and_punct(req.expected_text)
    rec_clean = strip_tags_and_punct(recognized)
    sm = difflib.SequenceMatcher(None, exp_clean, rec_clean)
    score = round(sm.ratio() * 100, 1)

    issues = []
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "equal":
            continue
        issues.append({"type": tag, "expected": exp_clean[i1:i2], "recognized": rec_clean[j1:j2]})

    return {
        "ok": True,
        "engine_used": engine_used,
        "score": score,
        "expected_clean": exp_clean,
        "recognized_clean": rec_clean,
        "issues": issues,
        "segments": seg_list,
    }


@app.post("/api/director")
def api_director(req: DirectorReq):
    system_prompt = (
        "You are an AI Voiceover Director for Sonora (Breeze-TTS-2 & Gemini 3.8 TTS). "
        "Given the user's instruction and current project JSON, return STRICT JSON matching the schema.\n"
        "Rules for Gemini 3.8 TTS:\n"
        "- `text` is a verbatim transcript. Use English inline vocal tags only for point-in-time events: "
        "<short pause>, <long pause>, <breath>, <sigh>, <chuckle>, <laugh>, <gasp>, <whispers>.\n"
        "- `style` is a concise turn-level acting cue (e.g. 'calm, restrained documentary storytelling' or 'whispered urgently'). "
        "NEVER put speaker age/gender/persona essays or meta-instructions like 'keep voice steady' in `style`.\n"
        "- Only include `segments` if script text/style/splitting changed. Keep existing roleId values from project.cast."
    )
    user_prompt = f"Instruction: {req.instruction}\n\nCurrent Project:\n{json.dumps(req.project, ensure_ascii=False)}"
    plan = call_llm_json(user_prompt, system_prompt, req.llm_config, json_schema=DIRECTOR_PLAN_SCHEMA)
    return {"ok": True, "plan": plan}


def _clamp_pause(val) -> float:
    try:
        v = float(val)
    except (TypeError, ValueError):
        return 0.0
    if not (v == v):  # NaN guard
        return 0.0
    return max(0.0, min(10.0, round(v, 3)))


def _make_silence_wav(out_path: Path, sr: int, duration: float) -> Path:
    dur = max(0.01, float(duration))
    run_ffmpeg(
        [
            "ffmpeg", "-y", "-f", "lavfi",
            "-i", f"anullsrc=r={sr}:cl=stereo",
            "-t", f"{dur:.3f}",
            "-c:a", "pcm_s16le",
            str(out_path),
        ],
        err_prefix="Silence generation failed",
    )
    return out_path


@app.post("/api/export/srt")
def api_export_srt(req: ExportSrtReq):
    offset = 0.0
    idx = 1
    blocks = []
    engine_used = req.asr_engine
    total = len(req.items)

    for i, item in enumerate(req.items):
        url = item.get("audio_url")
        dur = float(item.get("duration") or 0.0)
        if url:
            p = resolve_local_audio(url)
            dur = probe_duration(p) or dur
            segs, engine_used = transcribe_audio(p, req.language, req.asr_engine)
            for s in segs:
                txt = s["text"].strip()
                if txt:
                    blocks.append(f"{idx}\n{fmt_srt_ts(offset + s['start'])} --> {fmt_srt_ts(offset + s['end'])}\n{txt}")
                    idx += 1
        offset += dur
        if i < total - 1:
            offset += _clamp_pause(item.get("pause_after"))

    return {"ok": True, "engine_used": engine_used, "srt": "\n\n".join(blocks)}


@app.post("/api/export/master")
def api_export_master(req: ExportMasterReq):
    if not req.items:
        raise HTTPException(status_code=400, detail="No audio items to export.")

    missing = [item.get("title") or f"#{i+1}" for i, item in enumerate(req.items) if not item.get("audio_url")]
    if missing:
        raise HTTPException(
            status_code=400,
            detail=f"Some blocks have no synthesized audio yet: {', '.join(missing[:4])}",
        )

    sr = int(req.sample_rate or 48000)
    af = build_ffmpeg_filter(req.fx)
    job_id = uuid.uuid4().hex[:8]
    job_dir = EXPORTS_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=True)

    try:
        processed_paths: List[Path] = []
        processed_durs: List[float] = []
        gap_paths: List[Optional[Path]] = []
        master_concat_parts: List[Path] = []
        total = len(req.items)

        for i, item in enumerate(req.items):
            src = resolve_local_audio(item.get("audio_url"))
            raw_title = re.sub(r"[^a-zA-Z0-9_\-\u4e00-\u9fff]", "_", item.get("title") or f"part{i+1}")
            safe_title = (raw_title[:48].strip("_") or f"part{i+1}")
            out_p = job_dir / f"{i+1:02d}_{safe_title}.wav"
            cmd = ["ffmpeg", "-y", "-i", str(src), "-ar", str(sr), "-ac", "2"]
            if af:
                cmd += ["-af", af]
            cmd += ["-c:a", "pcm_s16le", str(out_p)]
            run_ffmpeg(cmd, err_prefix=f"Mastering failed on {safe_title}")
            processed_paths.append(out_p)
            processed_durs.append(probe_duration(out_p) or float(item.get("duration") or 0.5))
            master_concat_parts.append(out_p)

            gap_sec = _clamp_pause(item.get("pause_after")) if i < total - 1 else 0.0
            if gap_sec > 0.0:
                gap_wav = _make_silence_wav(job_dir / f"_gap_{i+1:02d}.wav", sr, gap_sec)
                gap_paths.append(gap_wav)
                master_concat_parts.append(gap_wav)
            else:
                gap_paths.append(None)

        concat_list = job_dir / "concat.txt"
        concat_list.write_text("\n".join(_ffmpeg_concat_quote(p) for p in master_concat_parts), encoding="utf-8")
        master_wav = job_dir / "master_voice.wav"
        run_ffmpeg(
            ["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", str(concat_list), "-c", "copy", str(master_wav)],
            err_prefix="Master concat failed",
        )

        if req.format == "wav_voice":
            return FileResponse(
                master_wav,
                media_type="audio/wav",
                filename="master_voice.wav",
                background=BackgroundTask(shutil.rmtree, job_dir, True),
            )

        if req.format == "mp3_voice":
            master_mp3 = job_dir / "master_voice.mp3"
            run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(master_wav), "-c:a", "libmp3lame", "-b:a", "320k", str(master_mp3)],
                err_prefix="MP3 encode failed",
            )
            return FileResponse(
                master_mp3,
                media_type="audio/mpeg",
                filename="master_voice.mp3",
                background=BackgroundTask(shutil.rmtree, job_dir, True),
            )

        srt_items = [
            {**item, "duration": processed_durs[i]}
            for i, item in enumerate(req.items)
        ]
        srt_res = api_export_srt(ExportSrtReq(items=srt_items, language=req.language, asr_engine=req.asr_engine))
        srt_path = job_dir / "subtitles.srt"
        srt_path.write_text(srt_res["srt"], encoding="utf-8")

        # Optional timeline-aligned per-role stems when project has multiple speakers
        role_stem_files: List[tuple[str, Path]] = []
        if req.include_role_stems:
            ordered_roles: List[str] = []
            item_roles: List[str] = []
            for item in req.items:
                rname = str(item.get("role_name") or item.get("role_id") or "default").strip() or "default"
                item_roles.append(rname)
                if rname not in ordered_roles:
                    ordered_roles.append(rname)
            if len(ordered_roles) >= 2:
                seg_silence_cache: dict[int, Path] = {}
                for r_idx, rname in enumerate(ordered_roles):
                    role_parts: List[Path] = []
                    for i in range(total):
                        if item_roles[i] == rname:
                            role_parts.append(processed_paths[i])
                        else:
                            if i not in seg_silence_cache:
                                seg_silence_cache[i] = _make_silence_wav(
                                    job_dir / f"_sil_seg_{i+1:02d}.wav", sr, processed_durs[i]
                                )
                            role_parts.append(seg_silence_cache[i])
                        if gap_paths[i] is not None:
                            role_parts.append(gap_paths[i])
                    raw_role = re.sub(r"[^a-zA-Z0-9_\-\u4e00-\u9fff]", "_", rname)
                    safe_role = (raw_role[:48].strip("_") or f"role{r_idx+1}")
                    r_list = job_dir / f"_concat_role_{r_idx+1:02d}.txt"
                    r_list.write_text("\n".join(_ffmpeg_concat_quote(p) for p in role_parts), encoding="utf-8")
                    r_wav = job_dir / f"role_{r_idx+1:02d}_{safe_role}.wav"
                    run_ffmpeg(
                        ["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", str(r_list), "-c", "copy", str(r_wav)],
                        err_prefix=f"Role stem concat failed for {rname}",
                    )
                    role_stem_files.append((f"stems_by_role/{r_wav.name}", r_wav))

        zip_path = job_dir / "voiceover_delivery_pack.zip"
        with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
            for p in processed_paths:
                zf.write(p, p.name)
            zf.write(master_wav, "master_voice.wav")
            zf.write(srt_path, "subtitles.srt")
            for arcname, r_wav in role_stem_files:
                zf.write(r_wav, arcname)
        return FileResponse(
            zip_path,
            media_type="application/zip",
            filename="voiceover_delivery_pack.zip",
            background=BackgroundTask(shutil.rmtree, job_dir, True),
        )
    except Exception:
        shutil.rmtree(job_dir, ignore_errors=True)
        raise


@app.post("/api/adr/import")
def api_adr_import(
    file: Optional[UploadFile] = File(None),
    demo_path: Optional[str] = Form(None),
    language: str = Form("zh-CN"),
    asr_engine: str = Form("auto"),
):
    sid = uuid.uuid4().hex[:8]
    src_48k = ADR_DIR / f"adr_src_{sid}.wav"
    raw_tmp: Optional[Path] = None
    try:
        if demo_path:
            raw_p = resolve_local_audio(demo_path)
            convert_to_48k_stereo(raw_p, src_48k)
        elif file is not None:
            raw_tmp = ADR_DIR / f"adr_raw_{sid}.bin"
            raw_tmp.write_bytes(_read_upload_limited(file))
            convert_to_48k_stereo(raw_tmp, src_48k)
        else:
            raise HTTPException(status_code=400, detail="Provide an audio file or demo_path.")
    finally:
        if raw_tmp is not None:
            raw_tmp.unlink(missing_ok=True)

    try:
        raw_segs, engine_used, asr_warning = transcribe_audio_with_warning(src_48k, language, asr_engine)
    except Exception:
        src_48k.unlink(missing_ok=True)
        raise

    segments = []
    for i, s in enumerate(raw_segs):
        txt = s["text"].strip()
        if txt:
            segments.append({
                "id": f"line_{i}",
                "index": len(segments),
                "start": round(float(s["start"]), 3),
                "end": round(float(s["end"]), 3),
                "text": txt,
                "orig_text": txt,
                "patched": False,
            })

    return {
        "ok": True,
        "session_id": sid,
        "engine_used": engine_used,
        "asr_warning": asr_warning,
        "audio_url": f"/workspace_audio/adr/{src_48k.name}",
        "duration": probe_duration(src_48k),
        "segments": segments,
    }


def compute_adr_timestamps(
    segs: List[dict],
    target_index: int,
    new_text: str,
    new_line_dur: float,
    has_before: bool,
    has_after: bool,
    cf: float,
) -> List[dict]:
    """Compute exact stitched timestamps after an ADR patch with crossfade overlap."""
    out = [dict(s) for s in segs]
    seg = out[target_index]
    orig_start = float(seg["start"])
    orig_end = float(seg["end"])

    actual_start = round(max(0.0, orig_start - (cf if has_before else 0.0)), 3) if has_before else 0.0
    actual_end = round(actual_start + new_line_dur, 3)
    after_new_start = actual_end - (cf if has_after else 0.0)
    dt = after_new_start - orig_end

    seg["text"] = new_text
    seg["start"] = actual_start
    seg["end"] = actual_end
    seg["patched"] = True

    for j in range(target_index + 1, len(out)):
        out[j]["start"] = round(max(0.0, float(out[j]["start"]) + dt), 3)
        out[j]["end"] = round(max(0.0, float(out[j]["end"]) + dt), 3)
    return out


@app.post("/api/adr/patch")
def api_adr_patch(req: AdrPatchReq):
    src_path = resolve_local_audio(req.audio_url)
    if req.target_index < 0 or req.target_index >= len(req.segments):
        raise HTTPException(status_code=400, detail="Invalid target_index.")

    segs = [dict(s) for s in req.segments]
    seg = segs[req.target_index]
    total_dur = probe_duration(src_path)
    try:
        seg_start = float(seg["start"])
        seg_end = float(seg["end"])
    except (KeyError, TypeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail="Target segment is missing valid numeric start/end.") from exc
    if not (math.isfinite(seg_start) and math.isfinite(seg_end)) or seg_start < 0 or seg_end <= seg_start:
        raise HTTPException(status_code=400, detail="Invalid segment time range (start must be < end and >= 0).")
    if total_dur > 0:
        if seg_start >= total_dur:
            raise HTTPException(status_code=400, detail="Segment start exceeds audio duration.")
        seg_end = min(seg_end, total_dur)
    if not (req.new_text or "").strip():
        raise HTTPException(status_code=400, detail="Replacement text must not be empty.")

    pid = uuid.uuid4().hex[:8]
    raw_line = ADR_DIR / f"raw_line_{pid}.wav"
    ref_24k = ADR_DIR / f"ref_{pid}.wav"
    line_48k = ADR_DIR / f"line48_{pid}.wav"
    before_p = ADR_DIR / f"before_{pid}.wav"
    after_p = ADR_DIR / f"after_{pid}.wav"
    stitched = ADR_DIR / f"adr_patched_{pid}.wav"

    try:
        if req.engine == "breeze_local":
            candidates = [
                s for i, s in enumerate(segs)
                if i != req.target_index
                and not s.get("patched")
                and (s.get("orig_text") or s.get("text") or "").strip()
            ]
            # Prefer longest unpatched segment <= BREEZE_MAX_REF_SEC so audio and transcript match 1:1
            within_cap = [s for s in candidates if (float(s["end"]) - float(s["start"])) <= BREEZE_MAX_REF_SEC]
            if within_cap:
                best = max(within_cap, key=lambda x: float(x["end"]) - float(x["start"]))
                ref_start = max(0.0, float(best["start"]))
                ref_end = min(total_dur, float(best["end"])) if total_dur > 0 else float(best["end"])
                ref_text = (best.get("orig_text") or best.get("text") or "").strip()
            elif candidates:
                best = min(candidates, key=lambda x: float(x["end"]) - float(x["start"]))
                ref_start = max(0.0, float(best["start"]))
                ref_end = min(float(best["end"]), ref_start + BREEZE_MAX_REF_SEC)
                if total_dur > 0:
                    ref_end = min(ref_end, total_dur)
                # Audio was truncated below segment end; let ASR re-align transcript if truncated
                ref_text = "" if ref_end < float(best["end"]) - 0.3 else (best.get("orig_text") or best.get("text") or "").strip()
            else:
                ref_start = seg_start
                ref_end = min(seg_end, seg_start + BREEZE_MAX_REF_SEC)
                ref_text = "" if ref_end < seg_end - 0.3 else (seg.get("orig_text") or "").strip()

            if ref_end <= ref_start + 0.05:
                ref_start, ref_end = 0.0, min(BREEZE_MAX_REF_SEC, total_dur)
                ref_text = ""

            run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(src_path), "-ss", f"{ref_start:.3f}", "-to", f"{ref_end:.3f}", "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(ref_24k)],
                err_prefix="Failed to slice Breeze reference audio",
            )
            wav_bytes = breeze_tts_call(
                req.new_text,
                style=req.style,
                ref_audio_url=f"/workspace_audio/adr/{ref_24k.name}",
                ref_text=ref_text,
                language="zh-CN" if re.search(r"[\u4e00-\u9fff]", req.new_text) else "en-US",
            )
            raw_line.write_bytes(wav_bytes)
        else:
            eff_model = (req.model or "").strip() or DEFAULT_GEMINI_TTS_MODEL
            if eff_model == "breeze-tts-2":
                raise HTTPException(
                    status_code=400,
                    detail="ADR engine 'gemini_api' cannot use model 'breeze-tts-2'. Select a Gemini TTS model.",
                )
            if not (req.voice_id or "").strip():
                raise HTTPException(status_code=400, detail="Gemini API patching requires a selected voice_id.")
            validate_engine_voice(eff_model, req.voice_id)
            wav_bytes = gemini_tts_call(get_gemini_key(), eff_model, req.new_text, req.style, req.voice_id)
            raw_line.write_bytes(wav_bytes)

        orig_lufs = measure_wav_lufs(src_path)
        target_lufs = max(-28.0, min(-10.0, round(orig_lufs, 1))) if orig_lufs is not None else -16.0
        run_ffmpeg(
            ["ffmpeg", "-y", "-i", str(raw_line), "-ar", "48000", "-ac", "2", "-af", f"highpass=f=80,loudnorm=I={target_lufs:.1f}:TP=-1.5:LRA=11", "-c:a", "pcm_s16le", str(line_48k)],
            err_prefix="ADR line normalization failed",
        )
        new_line_dur = probe_duration(line_48k)

        has_before = seg_start > 0.08
        has_after = (total_dur - seg_end) > 0.08
        parts: List[Path] = []
        if has_before:
            run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(src_path), "-ss", "0", "-to", f"{seg_start:.3f}", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(before_p)],
                err_prefix="Failed to slice pre-patch audio",
            )
            parts.append(before_p)
        parts.append(line_48k)
        if has_after:
            run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(src_path), "-ss", f"{seg_end:.3f}", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(after_p)],
                err_prefix="Failed to slice post-patch audio",
            )
            parts.append(after_p)

        min_part_dur = min(probe_duration(p) for p in parts)
        cf = 0.035 if (len(parts) > 1 and min_part_dur >= 0.12) else 0.0

        if len(parts) == 1:
            shutil.copyfile(parts[0], stitched)
        elif cf == 0.0:
            inputs = []
            streams = []
            for idx_p, p in enumerate(parts):
                inputs += ["-i", str(p)]
                streams.append(f"[{idx_p}:a]")
            run_ffmpeg(
                ["ffmpeg", "-y", *inputs, "-filter_complex", f"{''.join(streams)}concat=n={len(parts)}:v=0:a=1[out]", "-map", "[out]", "-c:a", "pcm_s16le", str(stitched)],
                err_prefix="ADR concat failed",
            )
        elif len(parts) == 2:
            run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(parts[0]), "-i", str(parts[1]), "-filter_complex", f"[0:a][1:a]acrossfade=d={cf:.3f}:c1=tri:c2=tri[out]", "-map", "[out]", "-c:a", "pcm_s16le", str(stitched)],
                err_prefix="ADR crossfade failed",
            )
        else:
            run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(parts[0]), "-i", str(parts[1]), "-i", str(parts[2]), "-filter_complex", f"[0:a][1:a]acrossfade=d={cf:.3f}:c1=tri:c2=tri[m];[m][2:a]acrossfade=d={cf:.3f}:c1=tri:c2=tri[out]", "-map", "[out]", "-c:a", "pcm_s16le", str(stitched)],
                err_prefix="ADR 3-way crossfade failed",
            )

        updated_segs = compute_adr_timestamps(segs, req.target_index, req.new_text, new_line_dur, has_before, has_after, cf)
        return {
            "ok": True,
            "stitched_url": f"/workspace_audio/adr/{stitched.name}",
            "duration": probe_duration(stitched),
            "segments": updated_segs,
        }
    finally:
        for p in (ref_24k, raw_line, line_48k, before_p, after_p):
            p.unlink(missing_ok=True)


class BreezeTestReq(BaseModel):
    text: str = "你好，这是本地苹果芯片加速的 Breeze-TTS-2 语音测试。"
    language: str = "zh-CN"
    instructions: str = ""
    ref_audio: Optional[str] = None
    ref_text: str = ""
    guidance_scale: Optional[float] = None
    seed: Optional[int] = None


@app.get("/api/local/breeze/status")
def api_breeze_status():
    return {"ok": True, **breeze_manager.get_status()}


@app.post("/api/local/breeze/start")
def api_breeze_start():
    try:
        breeze_manager.ensure_running()
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {"ok": True, **breeze_manager.get_status()}


@app.post("/api/local/breeze/unload")
def api_breeze_unload():
    breeze_manager.unload()
    return {"ok": True, **breeze_manager.get_status()}


@app.post("/api/local/breeze/install")
def api_breeze_install():
    breeze_manager.start_install()
    return {"ok": True, **breeze_manager.get_status()}


@app.post("/api/local/breeze/test")
def api_breeze_test(req: BreezeTestReq):
    t0 = time.monotonic()
    wav_bytes = breeze_tts_call(
        req.text,
        req.instructions,
        "Warm, clear, natural studio voice",
        req.ref_audio,
        req.ref_text,
        req.language,
        req.guidance_scale,
        req.seed,
    )
    elapsed_ms = int((time.monotonic() - t0) * 1000)
    fname = f"breeze_test_{uuid.uuid4().hex[:8]}.wav"
    out = TAKES_DIR / fname
    out.write_bytes(wav_bytes)
    normalize_wav_loudness(out)
    st = breeze_manager.get_status()
    return {
        "ok": True,
        "audio_url": f"/workspace_audio/takes/{fname}",
        "duration": probe_duration(out),
        "elapsed_ms": elapsed_ms,
        "backend": st["backend"],
        "device_name": st["device_name"],
    }


class DenoiseAudioReq(BaseModel):
    audio_url: str
    strength: Literal["standard", "strong"] = "standard"
    language_code: str = "zh-CN"
    re_transcribe: bool = False
    asr_engine: str = "auto"


@app.post("/api/audio/denoise")
def api_audio_denoise(req: DenoiseAudioReq):
    """Non-destructively denoise a local/workspace audio file and optionally re-transcribe."""
    src = resolve_local_audio(req.audio_url)
    dst = VOICES_DIR / f"clean_{req.strength}_{uuid.uuid4().hex[:8]}.wav"
    method = denoise_wav_file(src, dst, req.strength)

    resolved_ref = ""
    used_asr = ""
    asr_warning = ""
    if req.re_transcribe:
        try:
            segs, used_asr, asr_warning = transcribe_audio_with_warning(
                dst, req.language_code, req.asr_engine or "auto"
            )
            resolved_ref = " ".join(s["text"].strip() for s in segs if s.get("text")).strip()
        except Exception as exc:
            asr_warning = _format_exc_detail(exc)
            logger.warning("Denoise re-transcribe failed: %s", exc)

    return {
        "ok": True,
        "orig_audio": req.audio_url,
        "clean_audio": f"/workspace_audio/voices/{dst.name}",
        "strength": req.strength,
        "method": method,
        "duration": probe_duration(dst),
        "ref_text": resolved_ref,
        "asr_engine": used_asr,
        "asr_warning": asr_warning,
    }


class TranscribeAudioReq(BaseModel):
    audio_url: str
    language_code: str = "zh-CN"
    asr_engine: str = "auto"


@app.post("/api/audio/transcribe")
def api_audio_transcribe(req: TranscribeAudioReq):
    """Transcribe a local/workspace audio file and return joined text + segments."""
    src = resolve_local_audio(req.audio_url)
    asr_warning = ""
    try:
        segs, used_engine, asr_warning = transcribe_audio_with_warning(src, req.language_code, req.asr_engine)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"ASR failed: {exc}") from exc
    ref_text = " ".join(s["text"].strip() for s in segs if s.get("text")).strip()
    return {
        "ok": True,
        "audio_url": req.audio_url,
        "ref_text": ref_text,
        "asr_engine": used_engine,
        "asr_warning": asr_warning,
        "segments": segs,
    }


class WhisperModelReq(BaseModel):
    model_id: str


@app.get("/api/local/whisper/status")
def api_whisper_status():
    return {"ok": True, **get_whisper_status()}


@app.post("/api/local/whisper/select")
def api_whisper_select(req: WhisperModelReq):
    global _WHISPER_ACTIVE_ID, _WHISPER_MODEL, _WHISPER_LOADED_ID
    mid = (req.model_id or "").strip()
    if mid not in WHISPER_MODEL_MAP:
        raise HTTPException(status_code=400, detail=f"Unknown Whisper model: {mid}")
    with _WHISPER_LOCK:
        _WHISPER_ACTIVE_ID = mid
        if _WHISPER_LOADED_ID != mid:
            _WHISPER_MODEL = None
            _WHISPER_LOADED_ID = None
    _invalidate_whisper_status_cache()
    return {"ok": True, **get_whisper_status(force=True)}


@app.post("/api/local/whisper/download")
def api_whisper_download(req: WhisperModelReq):
    mid = (req.model_id or "").strip()
    if mid not in WHISPER_MODEL_MAP:
        raise HTTPException(status_code=400, detail=f"Unknown Whisper model: {mid}")
    spec = WHISPER_MODEL_MAP[mid]
    if _find_whisper_model_cache(spec["repo_id"])[0] is not None:
        return api_whisper_select(req)
    with _WHISPER_DL_LOCK:
        if _WHISPER_DL_STATE.get("state") == "running":
            running_mid = _WHISPER_DL_STATE.get("model_id") or ""
            if running_mid and running_mid != mid:
                raise HTTPException(
                    status_code=409,
                    detail=f"正在下载 {running_mid}，请等待当前下载完成后再下载 {mid}。",
                )
            return {"ok": True, **get_whisper_status(force=True)}
        est_total_mb = round(float(spec["size_gb"]) * 1024.0, 1)
        _WHISPER_DL_STATE.update({
            "state": "running",
            "model_id": mid,
            "percent": 5,
            "downloaded_mb": 0.0,
            "total_mb": est_total_mb,
            "speed_mbps": 0.0,
            "message": f"准备下载 {spec['label_zh']}…",
            "error": "",
        })
    _invalidate_whisper_status_cache()
    t = threading.Thread(target=_download_whisper_model_bg, args=(mid,), daemon=True)
    t.start()
    return {"ok": True, **get_whisper_status(force=True)}


@app.delete("/api/local/whisper/model/{model_id}")
def api_whisper_delete(model_id: str):
    global _WHISPER_ACTIVE_ID, _WHISPER_MODEL, _WHISPER_LOADED_ID
    mid = (model_id or "").strip()
    if mid not in WHISPER_MODEL_MAP:
        raise HTTPException(status_code=400, detail=f"Unknown Whisper model: {mid}")
    with _WHISPER_DL_LOCK:
        if _WHISPER_DL_STATE.get("state") == "running" and _WHISPER_DL_STATE.get("model_id") == mid:
            raise HTTPException(status_code=409, detail="该模型正在下载中，请稍后再试。")
    cache_dir = _whisper_repo_cache_dir(WHISPER_MODEL_MAP[mid]["repo_id"])
    with _WHISPER_LOCK:
        if _WHISPER_LOADED_ID == mid:
            _WHISPER_MODEL = None
            _WHISPER_LOADED_ID = None
        if cache_dir.is_dir():
            try:
                shutil.rmtree(cache_dir)
            except OSError as exc:
                raise HTTPException(status_code=500, detail=f"删除模型缓存失败: {exc}") from exc
        if _WHISPER_ACTIVE_ID == mid:
            _WHISPER_ACTIVE_ID = None
    get_active_whisper_model_id()
    _invalidate_whisper_status_cache()
    return {"ok": True, **get_whisper_status(force=True)}


@app.post("/api/local/breeze/upload-ref")
def api_breeze_upload_ref(
    source_audio: UploadFile = File(...),
    language_code: str = Form("zh-CN"),
    ref_text: str = Form(""),
    asr_engine: str = Form("auto"),
):
    """Normalize uploaded reference audio to 24kHz mono WAV (<=30s) and auto-transcribe."""
    vid = uuid.uuid4().hex[:8]
    raw_tmp = VOICES_DIR / f"breeze_raw_{vid}.bin"
    ref_wav = VOICES_DIR / f"breeze_ref_{vid}.wav"
    orig_dur = 0.0
    max_sec = int(BREEZE_MAX_REF_SEC)
    try:
        raw_tmp.write_bytes(_read_upload_limited(source_audio))
        orig_dur = probe_duration(raw_tmp) or 0.0
        run_ffmpeg(
            ["ffmpeg", "-y", "-i", str(raw_tmp), "-t", str(max_sec), "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(ref_wav)],
            err_prefix="Failed to normalize Breeze reference audio",
        )
        normalize_wav_loudness(ref_wav)
    except Exception:
        ref_wav.unlink(missing_ok=True)
        raise
    finally:
        raw_tmp.unlink(missing_ok=True)

    resolved_ref = ref_text.strip()
    used_asr = ""
    asr_warning = ""
    if not resolved_ref:
        try:
            segs, used_asr, asr_warning = transcribe_audio_with_warning(ref_wav, language_code, asr_engine or "auto")
            resolved_ref = " ".join(s["text"].strip() for s in segs if s.get("text")).strip()
        except HTTPException as exc:
            asr_warning = str(exc.detail)
        except Exception as exc:
            asr_warning = str(exc)

    actual_dur = probe_duration(ref_wav)
    trimmed = bool(orig_dur > BREEZE_MAX_REF_SEC + 0.25)
    return {
        "ok": True,
        "ref_audio": f"/workspace_audio/voices/{ref_wav.name}",
        "ref_text": resolved_ref,
        "duration": round(actual_dur, 2),
        "original_duration": round(orig_dur, 2) if orig_dur > 0 else round(actual_dur, 2),
        "trimmed": trimmed,
        "max_duration": BREEZE_MAX_REF_SEC,
        "asr_engine": used_asr,
        "asr_warning": asr_warning,
    }


@app.post("/api/local/breeze/clone-voice")
def api_breeze_clone_voice(
    display_name: str = Form("Breeze Clone"),
    language_code: str = Form("zh-CN"),
    ref_text: str = Form(""),
    instructions: str = Form(""),
    sample_text: str = Form(""),
    guidance_scale: Optional[float] = Form(None),
    seed: Optional[int] = Form(None),
    asr_engine: str = Form("auto"),
    source_audio: UploadFile = File(...),
):
    vid = uuid.uuid4().hex[:8]
    raw_tmp = VOICES_DIR / f"breeze_raw_{vid}.bin"
    ref_wav = VOICES_DIR / f"breeze_ref_{vid}.wav"
    prev_wav = VOICES_DIR / f"breeze_prev_{vid}.wav"
    max_sec = int(BREEZE_MAX_REF_SEC)
    try:
        raw_tmp.write_bytes(_read_upload_limited(source_audio))
        run_ffmpeg(
            ["ffmpeg", "-y", "-i", str(raw_tmp), "-t", str(max_sec), "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(ref_wav)],
            err_prefix="Failed to normalize Breeze reference audio",
        )
        normalize_wav_loudness(ref_wav)
    except Exception:
        ref_wav.unlink(missing_ok=True)
        raise
    finally:
        raw_tmp.unlink(missing_ok=True)

    resolved_ref = ref_text.strip()
    asr_warning = ""
    if not resolved_ref:
        try:
            segs, _, asr_warning = transcribe_audio_with_warning(ref_wav, language_code, asr_engine or "auto")
            resolved_ref = " ".join(s["text"].strip() for s in segs if s.get("text")).strip()
        except Exception as exc:
            ref_wav.unlink(missing_ok=True)
            raise HTTPException(
                status_code=400,
                detail=f"自动识别参考音频台词失败（{_format_exc_detail(exc)}），请手动填写参考台词后重试。",
            ) from exc

    audition = sample_text.strip() or (
        "有些故事，不需要大声宣讲，时间会替它说话。"
        if language_code.lower().startswith("zh")
        else "Every great story begins with a voice that feels unmistakably real."
    )
    try:
        wav_bytes = breeze_tts_call(
            audition,
            instructions.strip(),
            "",
            f"/workspace_audio/voices/{ref_wav.name}",
            resolved_ref,
            language_code,
            guidance_scale,
            seed,
        )
        prev_wav.write_bytes(wav_bytes)
        normalize_wav_loudness(prev_wav)
    except Exception:
        ref_wav.unlink(missing_ok=True)
        prev_wav.unlink(missing_ok=True)
        raise

    return {
        "ok": True,
        "voice_id": f"breeze_clone_{vid}",
        "display_name": display_name.strip() or "Breeze Clone",
        "language_code": language_code,
        "ref_audio": f"/workspace_audio/voices/{ref_wav.name}",
        "ref_text": resolved_ref,
        "asr_warning": asr_warning,
        "preview_url": f"/workspace_audio/voices/{prev_wav.name}",
        "duration": probe_duration(prev_wav),
    }


SFX_PROMPT_SCHEMA = {
    "type": "object",
    "properties": {
        "english_prompt": {"type": "string"},
    },
    "required": ["english_prompt"],
}


class SfxGenerateReq(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=1200)
    negative_prompt: Optional[str] = Field(default=None, max_length=600)
    duration: float = Field(default=8.0, ge=1.0, le=120.0)
    steps: int = Field(default=12, ge=4, le=32)
    cfg_scale: float = Field(default=2.5, ge=1.0, le=7.0)
    seed: Optional[int] = Field(default=None, ge=0, le=2147483647)
    track_type: Literal["sfx", "music", "instrument"] = "sfx"
    auto_translate: bool = False
    normalize: bool = True
    llm: Optional[dict] = None


class SfxModelReq(BaseModel):
    model_id: str = Field(..., min_length=1, max_length=64)


class SfxInstallReq(BaseModel):
    model_id: Optional[str] = Field(default=None, max_length=64)


def _translate_sfx_prompt_if_needed(
    raw_prompt: str,
    auto_translate: bool,
    llm_cfg: Optional[dict],
    track_type: str = "sfx",
) -> Tuple[str, bool, str]:
    """Optionally polish Chinese/CJK audio prompts into English when explicitly requested."""
    cleaned = raw_prompt.strip()
    has_cjk = bool(re.search(r"[\u4e00-\u9fff]", cleaned))
    if not has_cjk or not auto_translate:
        return cleaned, False, ""

    cfg = llm_cfg or {}
    provider = cfg.get("provider", "gemini")
    has_key = bool((cfg.get("api_key") or os.environ.get("GEMINI_API_KEY") or "").strip())
    if provider == "gemini" and not has_key:
        return (
            cleaned,
            False,
            "未配置翻译模型，已直接使用中文原文生成",
        )

    role_hint = {
        "music": "background music / BGM prompt engineer for Stable Audio 3. Describe genre, instrumentation, tempo/BPM, mood, and mix.",
        "instrument": "solo instrument loop prompt engineer for Stable Audio 3. Describe instrument timbre, playing technique, BPM, key/feel, and clean dry/room tone.",
    }.get(
        track_type,
        "Foley and sound design prompt engineer for Stable Audio 3. Specify material, action, space/reverb, and texture without unwanted music or speech.",
    )
    sys_prompt = (
        f"You are an expert {role_hint} "
        "Translate the user's description into a concise, vivid English prompt (10-30 words). "
        'Return ONLY JSON matching {"english_prompt": "..."}.'
    )
    try:
        out = call_llm_json(cleaned, sys_prompt, cfg, json_schema=SFX_PROMPT_SCHEMA)
        en = str(out.get("english_prompt") or "").strip()
        if en:
            return en, True, ""
    except Exception as exc:
        return (
            cleaned,
            False,
            f"自动译为英文失败，已使用原文生成（{str(exc)[:80]}）",
        )
    return cleaned, False, ""


@app.get("/api/local/sfx/status")
def api_sfx_status():
    return {"ok": True, **sfx_manager.get_status()}


@app.post("/api/local/sfx/select")
def api_sfx_select(req: SfxModelReq):
    try:
        st = sfx_manager.select_model(req.model_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True, **st}


@app.post("/api/local/sfx/start")
def api_sfx_start():
    try:
        st = sfx_manager.ensure_running(warmup=True)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {"ok": True, **st}


@app.post("/api/local/sfx/unload")
def api_sfx_unload():
    st = sfx_manager.unload()
    return {"ok": True, **st}


@app.post("/api/local/sfx/install")
def api_sfx_install(req: Optional[SfxInstallReq] = None):
    target_mid = req.model_id if req is not None else None
    try:
        sfx_manager.start_install(model_id=target_mid)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"ok": True, **sfx_manager.get_status(force=True)}


@app.delete("/api/local/sfx/model/{model_id}")
def api_sfx_delete_model(model_id: str):
    try:
        st = sfx_manager.delete_model(model_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"删除模型缓存失败: {exc}") from exc
    return {"ok": True, **st}


@app.post("/api/sfx/generate")
def api_sfx_generate(req: SfxGenerateReq):
    effective_prompt, translated, translation_note = _translate_sfx_prompt_if_needed(
        req.prompt, req.auto_translate, req.llm, track_type=req.track_type
    )
    uid = uuid.uuid4().hex[:8]
    fname = f"sfx_{uid}.wav"
    out_wav = SFX_DIR / fname
    try:
        res = sfx_manager.generate(
            prompt=effective_prompt,
            out_path=out_wav,
            duration=req.duration,
            steps=req.steps,
            cfg_scale=req.cfg_scale,
            negative_prompt=req.negative_prompt,
            seed=req.seed,
            track_type=req.track_type,
            normalize=req.normalize,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"SFX generation error: {exc}") from exc

    worker_normalized = bool(res.get("normalized"))
    sfx_gain_db = 0.0
    if req.normalize and not worker_normalized:
        sfx_gain_db = normalize_sfx_wav(out_wav) or 0.0
    did_normalize = bool(worker_normalized or (req.normalize and sfx_gain_db != 0.0))
    dur = probe_duration(out_wav) or float(res.get("duration") or req.duration)
    active_mid = sfx_manager.get_active_model_id()
    return {
        "ok": True,
        "id": f"sfx_{uid}",
        "audio_url": f"/workspace_audio/sfx/{fname}",
        "duration": round(dur, 3),
        "sample_rate": int(res.get("sample_rate") or 44100),
        "elapsed_sec": float(res.get("elapsed_sec") or 0.0),
        "gain_db": sfx_gain_db,
        "peak_db": float(res.get("peak_db") or 0.0),
        "seed": int(res.get("seed") or 0),
        "steps": int(res.get("steps") or req.steps),
        "cfg_scale": float(res.get("cfg_scale") or req.cfg_scale),
        "prompt": req.prompt.strip(),
        "effective_prompt": str(res.get("effective_prompt") or effective_prompt),
        "negative_prompt": (req.negative_prompt or "").strip(),
        "track_type": str(res.get("track_type") or req.track_type),
        "normalized": did_normalize,
        "translated": translated,
        "translation_note": translation_note,
        "model_id": active_mid,
        "model": f"stable-audio-3-{active_mid}",
    }


@app.middleware("http")
async def _no_cache_ui_assets(request, call_next):
    response = await call_next(request)
    path = request.url.path or "/"
    if path in ("/", "/index.html") or path.endswith(".html"):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        response.headers["Pragma"] = "no-cache"
        response.headers["Expires"] = "0"
    elif path.startswith("/assets/"):
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    return response


_FAVICON_SVG = (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
    '<rect width="64" height="64" rx="16" fill="#12161f"/>'
    '<circle cx="32" cy="32" r="21" fill="#f5a623"/>'
    '<rect x="27" y="18" width="10" height="18" rx="5" fill="#0e1118"/>'
    '<path d="M21 31a11 11 0 0 0 22 0" fill="none" stroke="#0e1118" stroke-width="3.5" stroke-linecap="round"/>'
    '<rect x="30.5" y="41" width="3" height="7" fill="#0e1118"/>'
    '<rect x="24" y="47" width="16" height="3" rx="1.5" fill="#0e1118"/>'
    "</svg>"
)


def _get_web_dist_dir() -> Path:
    if WEB_DIST_DIR.is_dir():
        return WEB_DIST_DIR.resolve()
    alt = APP_BUNDLE_DIR / "web_dist"
    if alt.is_dir():
        return alt.resolve()
    return WEB_DIST_DIR.resolve()


@app.get("/favicon.ico")
def serve_favicon():
    return Response(content=_FAVICON_SVG, media_type="image/svg+xml")


def _serve_frontend_index():
    dist_root = _get_web_dist_dir()
    target = (dist_root / "index.html").resolve()
    if not target.is_file() or not target.is_relative_to(dist_root):
        raise HTTPException(
            status_code=503,
            detail="Frontend build not found (frontend/dist/index.html). Run 'cd frontend && npm install && npm run build'.",
        )
    return FileResponse(target, media_type="text/html; charset=utf-8")


@app.get("/")
def serve_index_root():
    return _serve_frontend_index()


@app.get("/index.html")
def serve_index_html():
    return _serve_frontend_index()


@app.get("/assets/{file_path:path}")
def serve_frontend_asset(file_path: str):
    if not file_path or "\x00" in file_path:
        raise HTTPException(status_code=404, detail="Frontend asset not found.")
    assets_root = (_get_web_dist_dir() / "assets").resolve()
    if not assets_root.is_dir():
        raise HTTPException(status_code=404, detail="Frontend assets directory not found.")
    target = (assets_root / file_path).resolve()
    if not target.is_relative_to(assets_root) or not target.is_file():
        raise HTTPException(status_code=404, detail="Frontend asset not found.")
    ext = target.suffix.lower()
    if ext in (".js", ".mjs"):
        media_type = "application/javascript; charset=utf-8"
    elif ext == ".css":
        media_type = "text/css; charset=utf-8"
    elif ext == ".svg":
        media_type = "image/svg+xml"
    else:
        media_type, _ = mimetypes.guess_type(str(target))
    return FileResponse(target, media_type=media_type)


app.mount("/demo_audio", StaticFiles(directory=str(DEMO_DIR)), name="demo_audio")
app.mount("/workspace_audio/takes", StaticFiles(directory=str(TAKES_DIR)), name="workspace_takes")
app.mount("/workspace_audio/voices", StaticFiles(directory=str(VOICES_DIR)), name="workspace_voices")
app.mount("/workspace_audio/adr", StaticFiles(directory=str(ADR_DIR)), name="workspace_adr")
app.mount("/workspace_audio/sfx", StaticFiles(directory=str(SFX_DIR)), name="workspace_sfx")


if __name__ == "__main__":
    import multiprocessing

    multiprocessing.freeze_support()
    _host = os.environ.get("HOST", "127.0.0.1").strip() or "127.0.0.1"
    _port = int(os.environ.get("PORT", "8788") or "8788")
    uvicorn.run(app, host=_host, port=_port)
