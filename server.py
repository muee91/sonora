import asyncio
import array
import base64
from contextlib import asynccontextmanager
import difflib
import hashlib
import importlib.util
import ipaddress
import json
import logging
import math
import mimetypes
import os
import platform
import random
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
import wave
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

from audiocpp_addons import AudioCppAddonManager, group_qwen3_words_to_segments
from breeze_engine import BreezeTTSManager, adapt_text_for_breeze
from local_llm_engine import LocalLlmManager
from sfx_engine import SfxEngineManager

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
SONGS_DIR = WORK_DIR / "songs"
COVERS_DIR = WORK_DIR / "covers"
VC_DIR = WORK_DIR / "vc"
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

for d in (TAKES_DIR, VOICES_DIR, EXPORTS_DIR, ADR_DIR, SFX_DIR, SONGS_DIR, COVERS_DIR, VC_DIR):
    d.mkdir(parents=True, exist_ok=True)

breeze_manager = BreezeTTSManager(DATA_DIR, WORK_DIR / "breeze")
sfx_manager = SfxEngineManager(DATA_DIR, WORK_DIR / "sfx_engine", bundle_dir=APP_BUNDLE_DIR)
addon_manager = AudioCppAddonManager(DATA_DIR, WORK_DIR / "audiocpp_addons", breeze_manager=breeze_manager)
local_llm_manager = LocalLlmManager(DATA_DIR, WORK_DIR / "llm")
sfx_manager.set_addon_manager(addon_manager)
breeze_manager.set_pre_upgrade_hook(addon_manager.shutdown)

_SLOT_EVICT_LOCK = threading.Lock()


def _auto_evict_enabled() -> bool:
    raw = os.environ.get("SONORA_AUTO_EVICT_IDLE", "1").strip().lower()
    return raw not in ("0", "false", "no", "off")


def _activate_heavy_audio_slot(target_slot: Literal["breeze", "addons", "sfx"]) -> None:
    """Enforce single-slot memory eviction across idle heavy local audio engines without deadlocking or killing active jobs."""
    if not _auto_evict_enabled():
        return
    if not _SLOT_EVICT_LOCK.acquire(timeout=2.0):
        return
    try:
        if target_slot != "breeze":
            try:
                if breeze_manager.is_running() and not breeze_manager.is_busy():
                    breeze_manager.unload()
            except Exception as exc:
                logger.warning("Auto-evict breeze skipped: %s", exc)
        if target_slot != "addons":
            try:
                if addon_manager.is_heavy_model_loaded() and not addon_manager.is_busy():
                    addon_manager.unload()
            except Exception as exc:
                logger.warning("Auto-evict addons skipped: %s", exc)
        if target_slot != "sfx":
            try:
                if sfx_manager.is_running() and not sfx_manager.is_busy():
                    sfx_manager.unload()
            except Exception as exc:
                logger.warning("Auto-evict sfx skipped: %s", exc)
    finally:
        _SLOT_EVICT_LOCK.release()


breeze_manager.set_before_start_hook(lambda: _activate_heavy_audio_slot("breeze"))
addon_manager.set_before_start_hook(lambda: _activate_heavy_audio_slot("addons"))
sfx_manager.set_before_start_hook(lambda: _activate_heavy_audio_slot("sfx"))

GEMINI_API_BASE = os.environ.get("GEMINI_API_BASE", "https://generativelanguage.googleapis.com/v1beta").strip().rstrip("/")
API_REVISION = os.environ.get("GEMINI_API_REVISION", "2026-05-20").strip()
DEFAULT_GEMINI_TTS_MODEL = os.environ.get("GEMINI_TTS_MODEL", "gemini-3.8-flash-tts").strip()
DEFAULT_GEMINI_TTS_LITE_MODEL = os.environ.get("GEMINI_TTS_LITE_MODEL", "gemini-3.8-flash-lite-tts").strip()
DEFAULT_GEMINI_LLM_MODEL = os.environ.get("GEMINI_LLM_MODEL", "gemini-4-hydrogen").strip()
MAX_INLINE_AUDIO_BYTES = 14 * 1024 * 1024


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


DEFAULT_POLYPHONE_FIXES: Dict[str, str] = {
    "干声": "甘声",
    "重录": "崇录",
    "重配": "崇配",
    "重播": "崇播",
    "调音台": "条音台",
}


def apply_polyphone_fixes(text: str, fixes: Optional[Dict[str, str]] = None) -> str:
    """Apply explicit homophone substitutions right before TTS synthesis without mutating source text."""
    out = str(text or "")
    if not fixes or not isinstance(fixes, dict):
        return out
    pairs = [
        (str(k).strip(), str(v).strip())
        for k, v in fixes.items()
        if str(k).strip() and str(v).strip() and str(k).strip() != str(v).strip()
    ]
    if not pairs:
        return out
    pairs.sort(key=lambda kv: len(kv[0]), reverse=True)
    for src, dst in pairs:
        out = out.replace(src, dst)
    return out


def _tighten_speech_pauses_wav(
    wav_path: Path,
    max_pause_ms: int = 260,
    target_pause_ms: int = 170,
    fade_ms: int = 15,
    threshold_db: float = -38.0,
) -> bool:
    """Compress overlong mid-speech punctuation silences (>260ms -> 170ms) with a click-free 15ms crossfade."""
    try:
        with wave.open(str(wav_path), "rb") as wf:
            nch = wf.getnchannels()
            sw = wf.getsampwidth()
            sr = wf.getframerate()
            nframes = wf.getnframes()
            if sw != 2 or sr <= 0 or nch <= 0:
                return False
            raw = wf.readframes(nframes)
    except Exception:
        return False

    frame_ms = 10
    win_frames = max(1, int(sr * frame_ms / 1000))
    if nframes < int(sr * (max_pause_ms + 80) / 1000):
        return False

    samples = array.array("h")
    samples.frombytes(raw)
    if len(samples) < nframes * nch:
        return False

    thresh = 10.0 ** (threshold_db / 20.0)
    silent_flags: List[bool] = []
    num_wins = nframes // win_frames
    for w in range(num_wins):
        start_idx = w * win_frames * nch
        end_idx = start_idx + win_frames * nch
        sq = 0.0
        cnt = 0
        for val in samples[start_idx:end_idx]:
            fv = float(val) / 32768.0
            sq += fv * fv
            cnt += 1
        win_rms = math.sqrt(sq / max(1, cnt))
        silent_flags.append(win_rms < thresh)

    min_silent_wins = max(1, int(math.ceil(max_pause_ms / float(frame_ms))))
    target_frames = max(win_frames * 2, int(round(sr * target_pause_ms / 1000.0)))
    fade_frames = max(8, int(round(sr * fade_ms / 1000.0)))

    # Identify strictly internal silent runs > max_pause_ms (preserve leading & trailing silence)
    cuts: List[Tuple[int, int]] = []
    idx = 0
    while idx < len(silent_flags):
        if not silent_flags[idx]:
            idx += 1
            continue
        run_end = idx
        while run_end < len(silent_flags) and silent_flags[run_end]:
            run_end += 1
        if idx > 0 and run_end < len(silent_flags) and (run_end - idx) > min_silent_wins:
            cuts.append((idx * win_frames, min(nframes, run_end * win_frames)))
        idx = run_end

    if not cuts:
        return False

    segments: List[array.array] = []
    cursor = 0
    for s_frame, e_frame in cuts:
        run_len = e_frame - s_frame
        if run_len <= target_frames + fade_frames:
            continue
        xf = min(fade_frames, target_frames // 3)
        half_left = target_frames // 2
        half_right = target_frames - half_left
        left_keep = s_frame + max(0, half_left - xf)
        right_keep = e_frame - half_right
        if left_keep <= cursor or right_keep >= e_frame or right_keep <= left_keep + xf:
            continue
        segments.append(samples[cursor * nch : left_keep * nch])
        if xf >= 4:
            xfade = array.array("h")
            for k in range(xf):
                t = (k + 1) / float(xf + 1)
                a_off = (left_keep + k) * nch
                b_off = (right_keep - xf + k) * nch
                for c in range(nch):
                    v = int(round(samples[a_off + c] * (1.0 - t) + samples[b_off + c] * t))
                    xfade.append(-32768 if v < -32768 else (32767 if v > 32767 else v))
            segments.append(xfade)
        cursor = right_keep

    if not segments:
        return False
    segments.append(samples[cursor * nch : nframes * nch])
    out_samples = array.array("h")
    for seg in segments:
        out_samples.extend(seg)

    tmp = wav_path.with_name(f".{wav_path.stem}.{uuid.uuid4().hex[:6]}.tight.wav")
    try:
        with wave.open(str(tmp), "wb") as wout:
            wout.setnchannels(nch)
            wout.setsampwidth(2)
            wout.setframerate(sr)
            wout.writeframes(out_samples.tobytes())
        os.replace(tmp, wav_path)
        return True
    except Exception:
        tmp.unlink(missing_ok=True)
        return False


def _finalize_speech_wav(
    wav_path: Path,
    *,
    tight_rhythm: bool = False,
    target_lufs: float = -16.0,
) -> None:
    if tight_rhythm:
        _tighten_speech_pauses_wav(wav_path)
    normalize_wav_loudness(wav_path, target_lufs=target_lufs)


def _find_silence_valley_cut(
    audio_path: Path,
    search_start: float,
    search_end: float,
    fallback_sec: float,
) -> float:
    """Find the lowest-RMS zero-crossing cut point within [search_start, search_end] seconds."""
    s_t = max(0.0, float(search_start))
    e_t = max(s_t, float(search_end))
    span = e_t - s_t
    if span < 0.03:
        return round(float(fallback_sec), 4)

    ffmpeg_bin = _resolve_ffmpeg()
    if not ffmpeg_bin:
        return round(float(fallback_sec), 4)

    sr = 24000
    tmp_clip = audio_path.with_name(f".adr_probe_{uuid.uuid4().hex[:8]}.wav")
    try:
        proc = subprocess.run(
            [
                ffmpeg_bin,
                "-hide_banner",
                "-y",
                "-i",
                str(audio_path),
                "-ss",
                f"{s_t:.4f}",
                "-to",
                f"{e_t:.4f}",
                "-ar",
                str(sr),
                "-ac",
                "1",
                "-c:a",
                "pcm_s16le",
                str(tmp_clip),
            ],
            capture_output=True,
            check=False,
            **_subprocess_kwargs(text=False),
        )
        if proc.returncode != 0 or not tmp_clip.is_file():
            return round(float(fallback_sec), 4)
        with wave.open(str(tmp_clip), "rb") as wf:
            if wf.getsampwidth() != 2 or wf.getframerate() <= 0:
                return round(float(fallback_sec), 4)
            sr = wf.getframerate()
            raw = wf.readframes(wf.getnframes())
    except Exception:
        return round(float(fallback_sec), 4)
    finally:
        tmp_clip.unlink(missing_ok=True)

    samples = array.array("h")
    samples.frombytes(raw)
    win = max(1, int(sr * 0.010))
    step = max(1, int(sr * 0.005))
    if len(samples) < win:
        return round(float(fallback_sec), 4)

    best_idx = 0
    best_sq = float("inf")
    for idx in range(0, len(samples) - win + 1, step):
        sq = 0.0
        for val in samples[idx : idx + win]:
            fv = float(val)
            sq += fv * fv
        if sq < best_sq:
            best_sq = sq
            best_idx = idx

    # Refine to the nearest zero-crossing inside that quietest 10ms window
    best_sample_idx = best_idx + win // 2
    min_abs = 1 << 30
    for k in range(best_idx, min(len(samples), best_idx + win)):
        av = abs(samples[k])
        if av < min_abs:
            min_abs = av
            best_sample_idx = k
        if k > best_idx and ((samples[k - 1] <= 0 < samples[k]) or (samples[k - 1] >= 0 > samples[k])):
            best_sample_idx = k
            break

    return round(s_t + best_sample_idx / float(sr), 4)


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


def get_gemini_key(override: Optional[str] = None) -> str:
    key = (override or os.environ.get("GEMINI_API_KEY") or "").strip()
    if not key:
        raise HTTPException(status_code=400, detail="GEMINI_API_KEY is not set in environment.")
    return key


_LOOPBACK_HTTP_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _is_loopback_host(hostname: Optional[str]) -> bool:
    return (hostname or "").strip().lower() in {"localhost", "127.0.0.1", "::1"}


def http_json(
    url: str,
    payload: Optional[dict] = None,
    method: str = "POST",
    headers: Optional[dict] = None,
    timeout: int = 120,
) -> dict:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(url, data=data, headers=headers or {}, method=method)
    parsed_host = urllib.parse.urlparse(url).hostname
    opener = _LOOPBACK_HTTP_OPENER.open if _is_loopback_host(parsed_host) else urllib.request.urlopen
    try:
        with opener(req, timeout=timeout) as resp:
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
        SONGS_DIR.resolve(),
        COVERS_DIR.resolve(),
        VC_DIR.resolve(),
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
    parsed = urllib.parse.urlparse((raw_url or "").strip())
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise HTTPException(status_code=400, detail="Invalid OpenAI-compatible base_url.")
    host = parsed.hostname.strip().lower()
    if _is_loopback_host(host):
        return raw_url.strip().rstrip("/")
    allow_remote = os.environ.get("ALLOW_REMOTE_LLM_BASE_URL") == "1"
    if not allow_remote:
        try:
            ip_obj = ipaddress.ip_address(host)
            if (
                ip_obj.is_private
                or ip_obj.is_link_local
                or ip_obj.is_loopback
                or ip_obj.is_reserved
                or ip_obj.is_multicast
                or ip_obj.is_unspecified
            ):
                raise HTTPException(
                    status_code=400,
                    detail="Private or link-local OpenAI-compatible base_url is blocked by SSRF guard.",
                )
        except ValueError:
            pass
        if parsed.scheme != "https":
            raise HTTPException(
                status_code=400,
                detail="Remote OpenAI-compatible base_url must use https:// (or localhost/127.0.0.1 for local Ollama/LM Studio).",
            )
    return raw_url.strip().rstrip("/")


def _parse_json_response(raw_text: str) -> dict:
    cleaned = re.sub(r"<think>.*?</think>", "", (raw_text or "").strip(), flags=re.S | re.I).strip()
    cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", cleaned, flags=re.S | re.I).strip()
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


def _resolve_gemini_llm_key(override: Optional[str] = None) -> str:
    """Resolve Gemini key cleanly, ignoring stale 3rd-party sk-... keys in llm_config."""
    cand = (override or "").strip()
    if cand.startswith("AIza"):
        return cand
    return (os.environ.get("GEMINI_API_KEY") or "").strip()


def _resolve_gemini_llm_model(raw_model: Optional[str] = None) -> str:
    """Resolve Gemini LLM model, ignoring stale 3rd-party model IDs (e.g. deepseek-chat)."""
    mdl = (raw_model or "").strip()
    if mdl and mdl.lower().startswith("gemini"):
        return mdl
    return DEFAULT_GEMINI_LLM_MODEL


def _resolve_openai_compat_key(override: Optional[str] = None, base_url: str = "") -> str:
    cand = (override or "").strip()
    if cand:
        return cand
    if base_url:
        try:
            if _is_loopback_host(urllib.parse.urlparse(base_url).hostname):
                return ""
        except Exception:
            pass
    return os.environ.get("OPENAI_COMPAT_API_KEY", "").strip()


def _resolve_llm_provider(cfg: dict) -> str:
    """Resolve effective LLM provider, seamlessly falling back to local Qwen3.5-4B when Gemini has no key."""
    provider = str(cfg.get("provider") or "gemini").strip() or "gemini"
    if provider == "local_llm":
        return "local_llm"
    if provider == "openai_compat":
        return "openai_compat"
    has_gemini_key = bool(_resolve_gemini_llm_key(cfg.get("api_key")))
    if not has_gemini_key and local_llm_manager.is_installed():
        return "local_llm"
    return "gemini"


def call_llm_json(
    prompt: str,
    system_prompt: str,
    llm_config: Optional[dict] = None,
    json_schema: Optional[dict] = None,
) -> dict:
    cfg = llm_config or {}
    provider = _resolve_llm_provider(cfg)
    if provider == "local_llm":
        if not local_llm_manager.is_installed():
            raise HTTPException(
                status_code=400,
                detail="尚未安装内置离线 Qwen3.5-4B 模型，请前往「引擎与设置 → 本地模型管理」一键下载（2.6 GB，免 Key 离线可用）。",
            )
        try:
            return local_llm_manager.chat_json(
                prompt,
                system_prompt=system_prompt,
                json_schema=json_schema,
                timeout=120.0,
            )
        except TimeoutError as exc:
            raise HTTPException(status_code=504, detail=f"内置 Qwen3.5-4B 推理超时：{exc}") from exc
        except RuntimeError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

    if provider == "openai_compat":
        base_url = _validate_openai_compat_url(cfg.get("base_url") or "http://localhost:11434/v1")
        model = cfg.get("model") or "qwen2.5:7b"
        headers = {"Content-Type": "application/json"}
        api_key = _resolve_openai_compat_key(cfg.get("api_key"), base_url)
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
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
        key = _resolve_gemini_llm_key(cfg.get("api_key"))
        if not key:
            raise HTTPException(status_code=400, detail="GEMINI_API_KEY is not set in environment.")
        model = _resolve_gemini_llm_model(cfg.get("model"))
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


def call_llm_text(
    prompt: str,
    system_prompt: str = "",
    llm_config: Optional[dict] = None,
) -> str:
    cfg = llm_config or {}
    provider = _resolve_llm_provider(cfg)
    if provider == "local_llm":
        if not local_llm_manager.is_installed():
            raise HTTPException(
                status_code=400,
                detail="尚未安装内置离线 Qwen3.5-4B 模型，请前往「引擎与设置 → 本地模型管理」一键下载（2.6 GB，免 Key 离线可用）。",
            )
        try:
            return local_llm_manager.chat_text(prompt, system_prompt=system_prompt, timeout=120.0)
        except TimeoutError as exc:
            raise HTTPException(status_code=504, detail=f"内置 Qwen3.5-4B 推理超时：{exc}") from exc
        except RuntimeError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

    if provider == "openai_compat":
        base_url = _validate_openai_compat_url(cfg.get("base_url") or "http://localhost:11434/v1")
        model = cfg.get("model") or "qwen2.5:7b"
        headers = {"Content-Type": "application/json"}
        api_key = _resolve_openai_compat_key(cfg.get("api_key"), base_url)
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        messages: List[Dict[str, str]] = []
        if system_prompt and system_prompt.strip():
            messages.append({"role": "system", "content": system_prompt.strip()})
        messages.append({"role": "user", "content": prompt})
        res = http_json(
            f"{base_url}/chat/completions",
            payload={"model": model, "messages": messages},
            headers=headers,
            timeout=90,
        )
        choices = res.get("choices")
        if not isinstance(choices, list) or not choices:
            raise HTTPException(status_code=502, detail="OpenAI-compatible LLM returned no choices.")
        msg = choices[0].get("message") if isinstance(choices[0], dict) else None
        raw_text = msg.get("content") if isinstance(msg, dict) else None
        cleaned = re.sub(r"<think>.*?</think>", "", str(raw_text or ""), flags=re.S | re.I).strip()
        if not cleaned:
            raise HTTPException(status_code=502, detail="OpenAI-compatible LLM returned empty message content.")
        return cleaned

    key = _resolve_gemini_llm_key(cfg.get("api_key"))
    if not key:
        raise HTTPException(status_code=400, detail="GEMINI_API_KEY is not set in environment.")
    model = _resolve_gemini_llm_model(cfg.get("model"))
    payload: Dict[str, Any] = {
        "model": model,
        "system_instruction": system_prompt,
        "input": [{"type": "user_input", "content": [{"type": "text", "text": prompt}]}],
        "store": False,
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
    text = "".join(chunks).strip()
    if not text:
        raise HTTPException(status_code=502, detail="Gemini LLM returned empty text.")
    return text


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


def _run_qwen3_asr(audio_path: Path, language: str = "zh-CN") -> List[dict]:
    """Run local audio.cpp v0.9.8 Qwen3-ASR + Qwen3-ForcedAligner for dialect-aware word timestamps."""
    tmp_16k = ADR_DIR / f".qwen3_asr_{uuid.uuid4().hex[:8]}.wav"
    try:
        run_ffmpeg(
            [
                "ffmpeg", "-y", "-i", str(audio_path),
                "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", str(tmp_16k),
            ],
            err_prefix="Qwen3-ASR 16kHz conversion failed",
        )
        res = addon_manager.run_qwen3_asr(tmp_16k, language=language, return_timestamps=True)
    finally:
        tmp_16k.unlink(missing_ok=True)
    words = res.get("words") if isinstance(res.get("words"), list) else []
    sr = int(res.get("sample_rate") or 16000)
    fallback_text = str(res.get("text") or "").strip()
    return group_qwen3_words_to_segments(
        words,
        sample_rate=sr,
        fallback_text=fallback_text,
        fallback_duration=probe_duration(audio_path),
    )


def transcribe_audio(audio_path: Path, language: str = "zh-CN", engine: str = "auto") -> Tuple[List[dict], str]:
    """Unified local-first ASR router: Qwen3-ASR (+ForcedAligner) -> Gemini Transcribe."""
    _ASR_TLS.last_warning = ""
    eff_engine = "qwen3_asr" if (engine or "").strip() == "local_whisper" else ((engine or "auto").strip() or "auto")
    has_key = bool(os.environ.get("GEMINI_API_KEY", "").strip())
    has_qwen3 = addon_manager.is_any_asr_installed()

    if eff_engine == "gemini_transcribe":
        return transcribe_with_gemini(audio_path, language), "gemini_transcribe"

    if eff_engine == "qwen3_asr":
        if not has_qwen3:
            raise HTTPException(
                status_code=400,
                detail="尚未安装本地 Qwen3-ASR + 字级对齐模型，请前往「引擎与设置 → 本地模型管理」一键下载安装。",
            )
        try:
            return _run_qwen3_asr(audio_path, language), "qwen3_asr"
        except HTTPException:
            raise
        except RuntimeError as exc:
            raise HTTPException(status_code=503, detail=f"Qwen3-ASR 识别失败：{exc}") from exc
        except Exception as exc:
            raise HTTPException(status_code=503, detail=f"Qwen3-ASR 识别失败：{exc}") from exc

    # Local-first auto order: Qwen3-ASR -> Gemini Transcribe
    qwen3_err = ""
    if has_qwen3:
        try:
            return _run_qwen3_asr(audio_path, language), "qwen3_asr"
        except Exception as q_exc:
            qwen3_err = _format_exc_detail(q_exc)
            logger.warning("Qwen3-ASR failed in auto mode, trying Gemini fallback: %s", qwen3_err)
            if not has_key:
                raise HTTPException(status_code=503, detail=f"Qwen3-ASR 识别失败：{qwen3_err}") from q_exc

    if has_key:
        try:
            segs = transcribe_with_gemini(audio_path, language)
            if qwen3_err:
                _ASR_TLS.last_warning = f"本地 Qwen3-ASR 识别失败（{qwen3_err}），已自动回退云端 Gemini。"
            return segs, "gemini_transcribe"
        except Exception as g_exc:
            if qwen3_err:
                raise HTTPException(
                    status_code=502,
                    detail=f"本地 Qwen3-ASR 识别失败（{qwen3_err}），且云端 Gemini 回退也失败（{_format_exc_detail(g_exc)}）。",
                ) from g_exc
            raise

    raise HTTPException(
        status_code=400,
        detail="尚未安装本地 Qwen3-ASR 识别模型，也未配置 Gemini API Key。请前往「引擎与设置 → 本地模型管理」一键下载 Qwen3-ASR + 对齐，或配置 Gemini API Key。",
    )


_SERVER_PORT = int(os.environ.get("PORT", "8788") or "8788")
_default_origins = f"http://127.0.0.1:8788,http://localhost:8788,http://127.0.0.1:{_SERVER_PORT},http://localhost:{_SERVER_PORT}"
allowed_origins = list(dict.fromkeys(
    o.strip()
    for o in os.environ.get("ALLOWED_ORIGINS", _default_origins).split(",")
    if o.strip()
))


def _shutdown_all_local_engines(fast: bool = True) -> None:
    """Shut down Breeze, audio.cpp addons, SFX, and local LLM workers in parallel within the desktop quit window."""
    threads = [
        threading.Thread(target=breeze_manager.shutdown, kwargs={"fast": fast}, daemon=True),
        threading.Thread(target=addon_manager.shutdown, kwargs={"fast": fast}, daemon=True),
        threading.Thread(target=sfx_manager.shutdown, kwargs={"fast": fast}, daemon=True),
        threading.Thread(target=local_llm_manager.shutdown, kwargs={"fast": fast}, daemon=True),
    ]
    for t in threads:
        t.start()
    deadline = time.monotonic() + (1.6 if fast else 6.0)
    for t in threads:
        rem = max(0.05, deadline - time.monotonic())
        t.join(timeout=rem)


@asynccontextmanager
async def _app_lifespan(_app: FastAPI):
    yield
    _shutdown_all_local_engines(fast=True)


app = FastAPI(title="Sonora Backend", version=APP_VERSION, lifespan=_app_lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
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
    polyphone_fixes: Optional[Dict[str, str]] = None,
) -> bytes:
    """Synthesize speech locally via Breeze-TTS-2 (Voice Clone / Design / Direction)."""
    spoken_text = apply_polyphone_fixes(text, polyphone_fixes)
    clean_text, adj_style = adapt_text_for_breeze(spoken_text, style)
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
    effective_guidance = guidance_scale if guidance_scale is not None else (2.4 if ref_wav is None else (1.3 if instructions.strip() else 1.2))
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
    tight_rhythm: bool = False
    polyphone_fixes: Optional[Dict[str, str]] = None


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
    tight_rhythm: bool = False
    polyphone_fixes: Optional[Dict[str, str]] = None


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
    tight_rhythm: bool = False
    polyphone_fixes: Optional[Dict[str, str]] = None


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
    seed: Optional[int] = Field(None, ge=0, le=2147483647)
    tight_rhythm: bool = False
    polyphone_fixes: Optional[Dict[str, str]] = None


class MemoryPolicyReq(BaseModel):
    auto_evict_idle_models: bool = True


@app.get("/api/health")
def api_health():
    raw_key = os.environ.get("GEMINI_API_KEY", "").strip()
    has_key = bool(raw_key)
    raw_llm_key = os.environ.get("OPENAI_COMPAT_API_KEY", "").strip()
    breeze_status = breeze_manager.get_status()
    sfx_status = sfx_manager.get_status()
    addons_status = addon_manager.get_status()
    local_llm_status = local_llm_manager.get_status()
    qwen3_ready = addon_manager.is_any_asr_installed()
    return {
        "ok": True,
        "version": APP_VERSION,
        "github_repo": GITHUB_REPO,
        "has_gemini_key": has_key,
        "masked_gemini_key": _mask_secret(raw_key),
        "has_llm_api_key": bool(raw_llm_key),
        "llm_api_key_masked": _mask_secret(raw_llm_key),
        "ffmpeg_ready": bool(_resolve_ffmpeg()),
        "gemini_transcribe_ready": has_key,
        "qwen3_asr_ready": qwen3_ready,
        "auto_evict_idle_models": _auto_evict_enabled(),
        "asr_model": str(addons_status.get("asr_model") or "qwen3_asr"),
        "voice_isolator_ready": addon_manager.is_installed("voice_isolator"),
        "vc_ready": addon_manager.is_installed("cosyvoice3_vc"),
        "song_ready": bool(addons_status.get("song_ready")),
        "soulx_ready": bool(addons_status.get("soulx_ready")),
        "yingmusic_ready": bool(addons_status.get("yingmusic_ready")),
        "cover_ready": bool(addons_status.get("cover_ready")),
        "song_model": str(addons_status.get("song_model") or "ace_step"),
        "cover_model": str(addons_status.get("cover_model") or "soulx_singer_svc"),
        "asr_default": (
            "qwen3_asr"
            if qwen3_ready
            else ("gemini_transcribe" if has_key else "none")
        ),
        "breeze_ready": breeze_status["ready"],
        "breeze": breeze_status,
        "addons": addons_status,
        "local_llm_ready": bool(local_llm_status["ready"]),
        "local_llm": local_llm_status,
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


def _scrub_state_secrets(state: Any, migrate_to_env: bool = False) -> Tuple[Any, bool]:
    """Never persist or return plaintext 3rd-party llm.api_key in studio_state.json; optionally migrate once to .env."""
    if not isinstance(state, dict):
        return state, False
    llm = state.get("llm")
    if not isinstance(llm, dict):
        return state, False
    legacy_key = str(llm.get("api_key") or "").strip()
    if not legacy_key:
        if "api_key" in llm and llm["api_key"] != "":
            out_state = dict(state)
            out_llm = dict(llm)
            out_llm["api_key"] = ""
            out_state["llm"] = out_llm
            return out_state, True
        return state, False

    if (
        migrate_to_env
        and not os.environ.get("OPENAI_COMPAT_API_KEY", "").strip()
        and re.fullmatch(r"[A-Za-z0-9_\-\.:+/=]+", legacy_key)
    ):
        try:
            _write_dotenv_key("OPENAI_COMPAT_API_KEY", legacy_key)
            with _ENV_LOCK:
                os.environ["OPENAI_COMPAT_API_KEY"] = legacy_key
        except Exception as exc:
            logger.warning("Failed migrating legacy llm.api_key into .env: %s", exc)

    out_state = dict(state)
    out_llm = dict(llm)
    out_llm["api_key"] = ""
    out_state["llm"] = out_llm
    return out_state, True


@app.get("/api/state")
def api_get_state():
    """Return persistent server-side studio state, auto-recovering once from legacy macOS WKWebView storage."""
    with _STATE_LOCK:
        if STUDIO_STATE_FILE.is_file():
            try:
                parsed = json.loads(STUDIO_STATE_FILE.read_text(encoding="utf-8"))
                if isinstance(parsed, dict):
                    scrubbed, changed = _scrub_state_secrets(parsed, migrate_to_env=True)
                    if changed:
                        _atomic_write_bytes(
                            STUDIO_STATE_FILE,
                            json.dumps(scrubbed, ensure_ascii=False).encode("utf-8"),
                        )
                    return {
                        "ok": True,
                        "state": scrubbed,
                        "recovered_from_legacy": False,
                        "source": "disk",
                    }
            except Exception as exc:
                logger.warning("Failed reading %s; attempting legacy recovery: %s", STUDIO_STATE_FILE, exc)

        recovered, source = _recover_legacy_wkwebview_state()
        if recovered is not None:
            scrubbed, _ = _scrub_state_secrets(recovered, migrate_to_env=True)
            payload = json.dumps(scrubbed, ensure_ascii=False, indent=2).encode("utf-8")
            _atomic_write_bytes(STUDIO_STATE_FILE, payload)
            return {
                "ok": True,
                "state": scrubbed,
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
    """Atomically persist studio state JSON to server disk (outside HTTP mounts), scrubbing plaintext LLM keys."""
    clean_state, _ = _scrub_state_secrets(req.state, migrate_to_env=False)
    payload = json.dumps(clean_state, ensure_ascii=False).encode("utf-8")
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


@app.post("/api/settings/llm-key")
def api_set_llm_key(req: GeminiKeyReq):
    """Save or clear 3rd-party OpenAI-compatible OPENAI_COMPAT_API_KEY in local .env (0600)."""
    val = req.api_key.strip()
    if val and not re.fullmatch(r"[A-Za-z0-9_\-\.:+/=]+", val):
        raise HTTPException(
            status_code=400,
            detail="API Key 格式不合法（不能包含空格、引号、换行或 Shell 特殊字符）。",
        )
    _write_dotenv_key("OPENAI_COMPAT_API_KEY", val)
    with _ENV_LOCK:
        if val:
            os.environ["OPENAI_COMPAT_API_KEY"] = val
        else:
            os.environ.pop("OPENAI_COMPAT_API_KEY", None)
    return {
        "ok": True,
        "has_llm_api_key": bool(val),
        "llm_api_key_masked": _mask_secret(val),
    }


@app.get("/api/settings/memory-policy")
def api_get_memory_policy():
    return {
        "ok": True,
        "auto_evict_idle_models": _auto_evict_enabled(),
    }


@app.post("/api/settings/memory-policy")
def api_set_memory_policy(req: MemoryPolicyReq):
    """Toggle automatic single-slot heavy-model eviction between local audio engines."""
    val = "1" if req.auto_evict_idle_models else "0"
    _write_dotenv_key("SONORA_AUTO_EVICT_IDLE", val)
    with _ENV_LOCK:
        os.environ["SONORA_AUTO_EVICT_IDLE"] = val
    if req.auto_evict_idle_models:
        # Leave at most one currently-running engine warm if user turns eviction on
        running_flags = [
            ("addons", addon_manager.is_running()),
            ("sfx", sfx_manager.is_running()),
            ("breeze", breeze_manager.is_running()),
        ]
        active = next((name for name, r in running_flags if r), None)
        if active is not None:
            _activate_heavy_audio_slot(active)  # type: ignore[arg-type]
    return {
        "ok": True,
        "auto_evict_idle_models": _auto_evict_enabled(),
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
            polyphone_fixes=req.polyphone_fixes,
        )
    else:
        key = get_gemini_key()
        wav_bytes = gemini_tts_call(key, eff_model, req.text, req.style, req.voice_id, req.speakers, req.sample_rate)
    fname = f"take_{uuid.uuid4().hex[:8]}.wav"
    out = TAKES_DIR / fname
    out.write_bytes(wav_bytes)
    _finalize_speech_wav(out, tight_rhythm=bool(req.tight_rhythm))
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
                polyphone_fixes=t.polyphone_fixes,
            )
            fname = f"turn_{uuid.uuid4().hex[:8]}_{idx+1:02d}.wav"
            fpath = TAKES_DIR / fname
            fpath.write_bytes(wav_bytes)
            _finalize_speech_wav(fpath, tight_rhythm=bool(t.tight_rhythm))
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
                polyphone_fixes=req.polyphone_fixes,
            )
            fname = f"take_{uuid.uuid4().hex[:8]}_{idx+1:02d}.wav"
            fpath = TAKES_DIR / fname
            fpath.write_bytes(wav_bytes)
            _finalize_speech_wav(fpath, tight_rhythm=bool(req.tight_rhythm))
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
                "words": list(s.get("words") or []),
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


def _fmt_ass_ts(sec: float) -> str:
    total_cs = max(0, int(round(max(0.0, float(sec)) * 100.0)))
    cs = total_cs % 100
    total_s = total_cs // 100
    s = total_s % 60
    m = (total_s // 60) % 60
    h = total_s // 3600
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"


def _escape_ass_text(text: str) -> str:
    return (text or "").replace("\\", "\\\\").replace("{", "\\{").replace("}", "\\}").replace("\n", "\\N")


class AdrExportSubtitlesReq(BaseModel):
    segments: List[dict]
    format: Literal["srt", "ass"] = "srt"


@app.post("/api/adr/export-subtitles")
def api_adr_export_subtitles(req: AdrExportSubtitlesReq):
    """Export ADR segments as standard .srt or word-level karaoke .ass (consuming Qwen3-ForcedAligner words[])."""
    if req.format == "srt":
        blocks: List[str] = []
        idx = 1
        for seg in req.segments:
            txt = str(seg.get("text") or "").strip()
            if not txt:
                continue
            s = max(0.0, float(seg.get("start") or 0.0))
            e = max(s + 0.05, float(seg.get("end") or (s + 1.0)))
            blocks.append(f"{idx}\n{fmt_srt_ts(s)} --> {fmt_srt_ts(e)}\n{txt}")
            idx += 1
        return {
            "ok": True,
            "format": "srt",
            "filename": f"sonora_adr_{int(time.time())}.srt",
            "content": "\n\n".join(blocks),
        }

    header = [
        "[Script Info]",
        "Title: Sonora ADR Karaoke Subtitles",
        "ScriptType: v4.00+",
        "PlayResX: 1920",
        "PlayResY: 1080",
        "ScaledBorderAndShadow: yes",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        "Style: Default,PingFang SC,56,&H0018B3F5,&H00FFFFFF,&H0012151C,&H80000000,1,0,0,0,100,100,0,0,1,2.5,1,2,40,40,48,1",
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]
    events: List[str] = []
    for seg in req.segments:
        txt = str(seg.get("text") or "").strip()
        if not txt:
            continue
        s = max(0.0, float(seg.get("start") or 0.0))
        e = max(s + 0.05, float(seg.get("end") or (s + 1.0)))
        words = seg.get("words") if isinstance(seg.get("words"), list) else []
        if words:
            parts: List[str] = []
            prev_end = s
            for w in words:
                if not isinstance(w, dict):
                    continue
                w_txt = str(w.get("text") or w.get("word") or "").strip()
                if not w_txt:
                    continue
                ws = max(prev_end, float(w.get("start") or prev_end))
                we = max(ws + 0.02, float(w.get("end") or (ws + 0.1)))
                gap_cs = int(round(max(0.0, ws - prev_end) * 100.0))
                if gap_cs >= 5:
                    parts.append(f"{{\\k{gap_cs}}}")
                dur_cs = max(2, int(round((we - ws) * 100.0)))
                parts.append(f"{{\\kf{dur_cs}}}{_escape_ass_text(w_txt)}")
                prev_end = we
            line_text = "".join(parts) if parts else _escape_ass_text(txt)
        else:
            line_text = _escape_ass_text(txt)
        events.append(f"Dialogue: 0,{_fmt_ass_ts(s)},{_fmt_ass_ts(e)},Default,,0,0,0,,{line_text}")

    return {
        "ok": True,
        "format": "ass",
        "filename": f"sonora_adr_{int(time.time())}.ass",
        "content": "\n".join(header + events),
    }


def compute_adr_timestamps(
    segs: List[dict],
    target_index: int,
    new_text: str,
    new_line_dur: float,
    has_before: bool,
    has_after: bool,
    cf: float,
    orig_start_override: Optional[float] = None,
    orig_end_override: Optional[float] = None,
) -> List[dict]:
    """Compute exact stitched timestamps after an ADR patch with crossfade overlap."""
    out = [dict(s) for s in segs]
    seg = out[target_index]
    orig_start = float(orig_start_override) if orig_start_override is not None else float(seg["start"])
    orig_end = float(orig_end_override) if orig_end_override is not None else float(seg["end"])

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

    eff_seed: Optional[int] = None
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
            eff_seed = req.seed if req.seed is not None else random.SystemRandom().randint(1, 2147483647)
            wav_bytes = breeze_tts_call(
                req.new_text,
                style=req.style,
                ref_audio_url=f"/workspace_audio/adr/{ref_24k.name}",
                ref_text=ref_text,
                language="zh-CN" if re.search(r"[\u4e00-\u9fff]", req.new_text) else "en-US",
                seed=eff_seed,
                polyphone_fixes=req.polyphone_fixes,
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
        if req.tight_rhythm:
            _tighten_speech_pauses_wav(line_48k)
        new_line_dur = probe_duration(line_48k)

        # Refine cut boundaries onto quietest silence-valley zero-crossings to prevent trailing syllable echoes
        eff_start = seg_start
        eff_end = seg_end
        if seg_start > 0.08:
            prev_end = None
            if req.target_index > 0:
                try:
                    prev_end = float(segs[req.target_index - 1]["end"])
                except (KeyError, TypeError, ValueError):
                    prev_end = None
            s_lo = (
                max(0.0, prev_end + (seg_start - prev_end) * 0.35)
                if (prev_end is not None and prev_end < seg_start - 0.02)
                else max(0.0, seg_start - 0.16)
            )
            s_hi = min(seg_end - 0.05, seg_start + 0.02)
            eff_start = max(0.0, min(_find_silence_valley_cut(src_path, s_lo, s_hi, seg_start), seg_end - 0.05))

        if (total_dur - seg_end) > 0.08:
            next_start = None
            if req.target_index + 1 < len(segs):
                try:
                    next_start = float(segs[req.target_index + 1]["start"])
                except (KeyError, TypeError, ValueError):
                    next_start = None
            e_lo = max(eff_start + 0.05, seg_end - 0.02)
            e_hi = (
                min(total_dur, seg_end + min(0.32, (next_start - seg_end) * 0.72))
                if (next_start is not None and next_start > seg_end + 0.02)
                else min(total_dur, seg_end + 0.25)
            )
            eff_end = max(eff_start + 0.05, min(_find_silence_valley_cut(src_path, e_lo, e_hi, seg_end), total_dur))

        has_before = eff_start > 0.08
        has_after = (total_dur - eff_end) > 0.08
        parts: List[Path] = []
        if has_before:
            run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(src_path), "-ss", "0", "-to", f"{eff_start:.3f}", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(before_p)],
                err_prefix="Failed to slice pre-patch audio",
            )
            parts.append(before_p)
        parts.append(line_48k)
        if has_after:
            run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(src_path), "-ss", f"{eff_end:.3f}", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(after_p)],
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

        updated_segs = compute_adr_timestamps(
            segs,
            req.target_index,
            req.new_text,
            new_line_dur,
            has_before,
            has_after,
            cf,
            orig_start_override=eff_start,
            orig_end_override=eff_end,
        )
        return {
            "ok": True,
            "stitched_url": f"/workspace_audio/adr/{stitched.name}",
            "duration": probe_duration(stitched),
            "segments": updated_segs,
            "seed": eff_seed,
            "cut_window": [round(eff_start, 3), round(eff_end, 3)],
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
    tight_rhythm: bool = False
    polyphone_fixes: Optional[Dict[str, str]] = None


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
        polyphone_fixes=req.polyphone_fixes,
    )
    elapsed_ms = int((time.monotonic() - t0) * 1000)
    fname = f"breeze_test_{uuid.uuid4().hex[:8]}.wav"
    out = TAKES_DIR / fname
    out.write_bytes(wav_bytes)
    _finalize_speech_wav(out, tight_rhythm=bool(req.tight_rhythm))
    st = breeze_manager.get_status()
    return {
        "ok": True,
        "audio_url": f"/workspace_audio/takes/{fname}",
        "duration": probe_duration(out),
        "elapsed_ms": elapsed_ms,
        "backend": st["backend"],
        "device_name": st["device_name"],
    }


class AddonInstallReq(BaseModel):
    addon_id: str = Field(..., min_length=1, max_length=64)


@app.get("/api/local/addons/status")
def api_addons_status():
    return {"ok": True, **addon_manager.get_status()}


@app.get("/api/local/addons/task-status")
def api_addons_task_status():
    return {"ok": True, **addon_manager.get_task_status()}


@app.post("/api/local/addons/install")
def api_addons_install(req: AddonInstallReq):
    try:
        addon_manager.start_install(req.addon_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"ok": True, "addon_id": req.addon_id, **addon_manager.get_status(force=True)}


@app.post("/api/local/addons/cancel")
def api_addons_cancel(req: AddonInstallReq):
    try:
        return addon_manager.cancel_install(req.addon_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/local/addons/unload")
def api_addons_unload():
    return {"ok": True, **addon_manager.unload()}


class AsrModelSelectReq(BaseModel):
    model_id: Literal["qwen3_asr", "qwen3_asr_1_7b"]


@app.post("/api/local/addons/select-asr-model")
def api_addons_select_asr_model(req: AsrModelSelectReq):
    try:
        st = addon_manager.select_asr_model(req.model_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True, **st}


class SongModelSelectReq(BaseModel):
    model_id: Literal["ace_step", "heartmula"]


@app.post("/api/local/addons/select-song-model")
def api_addons_select_song_model(req: SongModelSelectReq):
    try:
        st = addon_manager.select_song_model(req.model_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True, **st}


class CoverModelSelectReq(BaseModel):
    model_id: Literal["soulx_singer_svc", "yingmusic_singer_plus"]


@app.post("/api/local/addons/select-cover-model")
def api_addons_select_cover_model(req: CoverModelSelectReq):
    try:
        st = addon_manager.select_cover_model(req.model_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True, **st}


@app.delete("/api/local/addons/{addon_id}")
def api_addons_delete(addon_id: str):
    try:
        st = addon_manager.delete_addon(addon_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"删除扩展模型失败: {exc}") from exc
    return {"ok": True, **st}


@app.get("/api/local/llm/status")
def api_local_llm_status():
    return {"ok": True, **local_llm_manager.get_status()}


@app.post("/api/local/llm/install")
def api_local_llm_install():
    local_llm_manager.start_install()
    return {"ok": True, **local_llm_manager.get_status(force=True)}


@app.post("/api/local/llm/cancel")
def api_local_llm_cancel():
    return local_llm_manager.cancel_install()


@app.post("/api/local/llm/warmup")
def api_local_llm_warmup():
    if not local_llm_manager.is_installed():
        raise HTTPException(
            status_code=400,
            detail="尚未安装内置离线 Qwen3.5-4B 模型，请先点击「一键下载」。",
        )
    try:
        st = local_llm_manager.warmup()
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {"ok": True, **st}


@app.post("/api/local/llm/unload")
def api_local_llm_unload():
    return {"ok": True, **local_llm_manager.unload()}


@app.delete("/api/local/llm/model")
def api_local_llm_delete():
    try:
        st = local_llm_manager.delete_model()
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"删除本地 LLM 模型失败: {exc}") from exc
    return {"ok": True, **st}


def _probe_loopback_json(url: str, timeout: float = 1.2) -> Optional[dict]:
    req = urllib.request.Request(url, headers={"User-Agent": "Sonora/2.0"}, method="GET")
    try:
        with _LOOPBACK_HTTP_OPENER.open(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            parsed = json.loads(raw) if raw.strip() else {}
            return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None


@app.get("/api/llm/discover-local")
def api_llm_discover_local():
    """Probe local Ollama (:11434) and LM Studio (:1234) in parallel with a fast 1.2s timeout."""
    ollama_models: List[Dict[str, str]] = []
    lmstudio_models: List[Dict[str, str]] = []

    def _probe_ollama() -> None:
        data = _probe_loopback_json("http://127.0.0.1:11434/api/tags", timeout=1.2)
        if not data:
            return
        for item in data.get("models") or []:
            if isinstance(item, dict):
                name = str(item.get("name") or item.get("model") or "").strip()
                if name:
                    ollama_models.append({"name": name, "base_url": "http://127.0.0.1:11434/v1"})

    def _probe_lmstudio() -> None:
        data = _probe_loopback_json("http://127.0.0.1:1234/v1/models", timeout=1.2)
        if not data:
            return
        for item in data.get("data") or []:
            if isinstance(item, dict):
                name = str(item.get("id") or "").strip()
                if name:
                    lmstudio_models.append({"name": name, "base_url": "http://127.0.0.1:1234/v1"})

    t1 = threading.Thread(target=_probe_ollama, daemon=True)
    t2 = threading.Thread(target=_probe_lmstudio, daemon=True)
    t1.start()
    t2.start()
    t1.join(timeout=1.6)
    t2.join(timeout=1.6)
    return {
        "ok": True,
        "ollama": ollama_models,
        "lmstudio": lmstudio_models,
    }


class LlmModelsReq(BaseModel):
    provider: str = Field(default="openai_compat", max_length=32)
    base_url: str = Field(default="", max_length=512)
    api_key: str = Field(default="", max_length=512)


class LlmTestReq(BaseModel):
    provider: str = Field(default="openai_compat", max_length=32)
    base_url: str = Field(default="", max_length=512)
    api_key: str = Field(default="", max_length=512)
    model: str = Field(default="", max_length=256)


def _llm_raw_request(
    url: str,
    payload: Optional[dict] = None,
    method: str = "GET",
    headers: Optional[dict] = None,
    timeout: float = 12.0,
) -> Any:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(url, data=data, headers=headers or {}, method=method)
    parsed_host = urllib.parse.urlparse(url).hostname
    opener = _LOOPBACK_HTTP_OPENER.open if _is_loopback_host(parsed_host) else urllib.request.urlopen
    with opener(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8", errors="replace")
        return json.loads(raw) if raw.strip() else {}


def _is_timeout_exc(exc: Exception) -> bool:
    if isinstance(exc, TimeoutError):
        return True
    reason = getattr(exc, "reason", None)
    if isinstance(reason, TimeoutError):
        return True
    return "timed out" in str(exc).lower()


def _extract_model_ids(payload: Any) -> List[str]:
    items: List[Any] = []
    if isinstance(payload, dict):
        if isinstance(payload.get("data"), list):
            items = payload["data"]
        elif isinstance(payload.get("models"), list):
            items = payload["models"]
    elif isinstance(payload, list):
        items = payload
    seen: set[str] = set()
    out: List[str] = []
    for item in items:
        mid = ""
        if isinstance(item, str):
            mid = item.strip()
        elif isinstance(item, dict):
            mid = str(item.get("id") or item.get("name") or item.get("model") or "").strip()
        if mid and mid not in seen:
            seen.add(mid)
            out.append(mid)
    out.sort(key=str.lower)
    return out


@app.post("/api/llm/models")
def api_llm_models(req: LlmModelsReq):
    """Fetch available model IDs from OpenAI-compatible, Gemini, or built-in local LLM."""
    provider = (req.provider or "openai_compat").strip().lower()

    if provider == "local_llm":
        installed = local_llm_manager.is_installed()
        models = ["Qwen3.5-4B-Q4_K_M"] if installed else []
        return {
            "ok": True,
            "provider": "local_llm",
            "models": models,
            "installed": installed,
            "count": len(models),
        }

    if provider == "gemini":
        api_key = _resolve_gemini_llm_key(req.api_key)
        if not api_key:
            raise HTTPException(
                status_code=400,
                detail="尚未配置 Gemini API Key，请先配置 Key 后再拉取模型列表。",
            )
        url = f"{GEMINI_API_BASE}/models?key={urllib.parse.quote(api_key, safe='')}&pageSize=100"
        try:
            data = _llm_raw_request(url, method="GET", headers={"User-Agent": "Sonora/2.0"}, timeout=12.0)
        except urllib.error.HTTPError as exc:
            if exc.code in (400, 401, 403):
                raise HTTPException(status_code=400, detail="API Key 无效或无权限，请检查 Gemini API Key 是否正确") from exc
            if exc.code == 429:
                raise HTTPException(status_code=502, detail="Gemini 接口限流或额度不足（HTTP 429），请稍后重试") from exc
            raise HTTPException(status_code=502, detail=f"拉取 Gemini 模型列表失败（HTTP {exc.code}）") from exc
        except Exception as exc:
            if _is_timeout_exc(exc):
                raise HTTPException(status_code=502, detail="拉取模型列表超时，请检查网络或服务地址") from exc
            raise HTTPException(status_code=502, detail=f"无法连接 Gemini 接口：{exc}") from exc

        raw_models = data.get("models") if isinstance(data, dict) else []
        filtered: List[str] = []
        seen_g: set[str] = set()
        for m in raw_models or []:
            if not isinstance(m, dict):
                continue
            methods = m.get("supportedGenerationMethods") or []
            if methods and "generateContent" not in methods:
                continue
            name = str(m.get("name") or "").strip()
            if name.startswith("models/"):
                name = name[len("models/") :]
            if name and name not in seen_g:
                seen_g.add(name)
                filtered.append(name)
        filtered.sort(key=lambda s: (0 if s.lower().startswith("gemini-") else 1, s.lower()))
        return {
            "ok": True,
            "provider": "gemini",
            "models": filtered,
            "count": len(filtered),
        }

    if provider != "openai_compat":
        raise HTTPException(status_code=400, detail=f"不支持的 LLM 提供商：{provider}")

    raw_base = (req.base_url or "").strip()
    if not raw_base:
        raise HTTPException(
            status_code=400,
            detail="请先填写 Base URL（例如 https://api.deepseek.com/v1 或 http://127.0.0.1:11434/v1）。",
        )
    base_url = _validate_openai_compat_url(raw_base)
    headers = {"User-Agent": "Sonora/2.0"}
    api_key = _resolve_openai_compat_key(req.api_key, base_url)
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    candidates: List[str] = [f"{base_url}/models"]
    if not base_url.lower().endswith("/v1"):
        candidates.append(f"{base_url}/v1/models")
    parsed_base = urllib.parse.urlparse(base_url)
    if _is_loopback_host(parsed_base.hostname) and parsed_base.port == 11434:
        candidates.append(f"{parsed_base.scheme}://{parsed_base.netloc}/api/tags")

    last_404 = False
    for idx, cand_url in enumerate(candidates):
        try:
            data = _llm_raw_request(cand_url, method="GET", headers=headers, timeout=12.0)
            models = _extract_model_ids(data)
            return {
                "ok": True,
                "provider": "openai_compat",
                "models": models,
                "count": len(models),
            }
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                last_404 = True
                if idx + 1 < len(candidates):
                    continue
                raise HTTPException(
                    status_code=400,
                    detail="未找到 /models 接口，请检查 Base URL 是否包含 /v1",
                ) from exc
            if exc.code in (401, 403):
                raise HTTPException(
                    status_code=400,
                    detail="API Key 无效或无权限，请检查 Key 是否正确",
                ) from exc
            if exc.code == 429:
                raise HTTPException(
                    status_code=502,
                    detail="额度不足或触发限流（HTTP 429），请稍后重试",
                ) from exc
            raise HTTPException(
                status_code=502,
                detail=f"拉取模型列表失败（HTTP {exc.code}）",
            ) from exc
        except Exception as exc:
            if _is_timeout_exc(exc):
                raise HTTPException(
                    status_code=502,
                    detail="拉取模型列表超时，请检查网络或服务地址",
                ) from exc
            raise HTTPException(
                status_code=502,
                detail=f"连接被拒绝或服务未启动，请检查 Base URL 与本地/远程服务状态（{exc}）",
            ) from exc

    if last_404:
        raise HTTPException(status_code=400, detail="未找到 /models 接口，请检查 Base URL 是否包含 /v1")
    return {"ok": True, "provider": "openai_compat", "models": [], "count": 0}


@app.post("/api/llm/test")
def api_llm_test(req: LlmTestReq):
    """Send a minimal connectivity probe to the configured LLM and return latency_ms + reply."""
    provider = (req.provider or "openai_compat").strip().lower()
    t0 = time.perf_counter()

    if provider == "local_llm":
        if not local_llm_manager.is_installed():
            raise HTTPException(
                status_code=400,
                detail="尚未安装内置离线 Qwen3.5-4B 模型，请前往「语音与模型」一键下载。",
            )
        try:
            reply = local_llm_manager.chat_text("Reply with OK only.", system_prompt="Reply briefly.", timeout=90.0)
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"内置 Qwen3.5-4B 测试失败：{exc}") from exc
        latency_ms = int((time.perf_counter() - t0) * 1000)
        return {
            "ok": True,
            "provider": "local_llm",
            "model": "Qwen3.5-4B-Q4_K_M",
            "latency_ms": latency_ms,
            "reply": reply.strip()[:60],
        }

    if provider == "gemini":
        api_key = _resolve_gemini_llm_key(req.api_key)
        if not api_key:
            raise HTTPException(status_code=400, detail="尚未配置 Gemini API Key，请先配置 Key 后再测试连接。")
        model = _resolve_gemini_llm_model(req.model)
        payload: Dict[str, Any] = {
            "model": model,
            "system_instruction": "Reply briefly.",
            "input": [{"type": "user_input", "content": [{"type": "text", "text": "Reply with OK only."}]}],
            "store": False,
        }
        try:
            res = _llm_raw_request(
                f"{GEMINI_API_BASE}/interactions",
                payload=payload,
                method="POST",
                headers=gemini_headers(api_key),
                timeout=30.0,
            )
        except urllib.error.HTTPError as exc:
            if exc.code in (401, 403):
                raise HTTPException(status_code=400, detail="Gemini API Key 无效或无权限（HTTP 401/403）") from exc
            if exc.code == 404:
                raise HTTPException(status_code=400, detail=f"模型不存在或接口地址有误（HTTP 404：{model}）") from exc
            if exc.code == 429:
                raise HTTPException(status_code=502, detail="Gemini 额度不足或触发限流（HTTP 429）") from exc
            raise HTTPException(status_code=502, detail=f"Gemini 测试失败（HTTP {exc.code}）") from exc
        except Exception as exc:
            if _is_timeout_exc(exc):
                raise HTTPException(status_code=502, detail="连接 Gemini 超时，请检查网络或代理设置") from exc
            raise HTTPException(status_code=502, detail=f"无法连接 Gemini 接口：{exc}") from exc

        chunks = []
        for step in (res.get("steps") or []) if isinstance(res, dict) else []:
            if isinstance(step, dict) and step.get("type") == "model_output":
                for item in step.get("content") or []:
                    if isinstance(item, dict) and item.get("type") == "text" and item.get("text"):
                        chunks.append(str(item["text"]))
        reply = "".join(chunks).strip() or "OK"
        latency_ms = int((time.perf_counter() - t0) * 1000)
        return {
            "ok": True,
            "provider": "gemini",
            "model": model,
            "latency_ms": latency_ms,
            "reply": reply[:60],
        }

    if provider != "openai_compat":
        raise HTTPException(status_code=400, detail=f"不支持的 LLM 提供商：{provider}")

    raw_base = (req.base_url or "").strip()
    if not raw_base:
        raise HTTPException(status_code=400, detail="请先填写 Base URL 后再测试连接。")
    base_url = _validate_openai_compat_url(raw_base)
    model = (req.model or "").strip()
    if not model:
        raise HTTPException(status_code=400, detail="请先填写或拉取选择模型名称后再测试连接。")

    headers = {"Content-Type": "application/json", "User-Agent": "Sonora/2.0"}
    api_key = _resolve_openai_compat_key(req.api_key, base_url)
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    try:
        res = _llm_raw_request(
            f"{base_url}/chat/completions",
            payload={
                "model": model,
                "messages": [{"role": "user", "content": "Reply with OK only."}],
                "max_tokens": 16,
            },
            method="POST",
            headers=headers,
            timeout=30.0,
        )
    except urllib.error.HTTPError as exc:
        if exc.code in (401, 403):
            raise HTTPException(status_code=400, detail="API Key 无效或无权限（HTTP 401/403）") from exc
        if exc.code == 404:
            raise HTTPException(status_code=400, detail=f"模型不存在或 URL 有误（HTTP 404：{model}）") from exc
        if exc.code == 429:
            raise HTTPException(status_code=502, detail="额度不足或触发限流（HTTP 429）") from exc
        err_tail = exc.read().decode("utf-8", errors="ignore")[:200]
        raise HTTPException(status_code=502, detail=f"服务返回错误（HTTP {exc.code}）：{err_tail}") from exc
    except Exception as exc:
        if _is_timeout_exc(exc):
            raise HTTPException(status_code=502, detail="测试连接超时，请检查网络或服务地址") from exc
        raise HTTPException(status_code=502, detail=f"连接被拒绝或服务未启动：{exc}") from exc

    choices = res.get("choices") if isinstance(res, dict) else None
    if not isinstance(choices, list) or not choices:
        raise HTTPException(status_code=502, detail="上游服务未返回有效回复（choices 为空）")
    msg = choices[0].get("message") if isinstance(choices[0], dict) else None
    raw_reply = ""
    if isinstance(msg, dict):
        raw_reply = str(msg.get("content") or msg.get("reasoning_content") or "")
    reply = re.sub(r"<think>.*?</think>", "", raw_reply, flags=re.S | re.I).strip() or "OK"
    latency_ms = int((time.perf_counter() - t0) * 1000)
    return {
        "ok": True,
        "provider": "openai_compat",
        "model": model,
        "latency_ms": latency_ms,
        "reply": reply[:60],
    }


@app.post("/api/music/song/upload-source")
def api_music_song_upload_source(source_audio: UploadFile = File(...)):
    """Upload and normalize a source song WAV (48kHz stereo) for ACE-Step cover/repaint routes."""
    uploaded_bytes = _read_upload_limited(source_audio)
    uid = uuid.uuid4().hex[:6]
    ts = int(time.time())
    raw_tmp = SONGS_DIR / f".src_raw_{uid}.bin"
    out_wav = SONGS_DIR / f"src_{ts}_{uid}.wav"
    try:
        raw_tmp.write_bytes(uploaded_bytes)
        run_ffmpeg(
            ["ffmpeg", "-y", "-i", str(raw_tmp), "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(out_wav)],
            err_prefix="Failed to prepare uploaded source song",
        )
        dur = probe_duration(out_wav)
        return {
            "ok": True,
            "audio_url": f"/workspace_audio/songs/{out_wav.name}",
            "duration": round(dur, 3),
        }
    except Exception:
        out_wav.unlink(missing_ok=True)
        raise
    finally:
        raw_tmp.unlink(missing_ok=True)


SONG_AI_COMPOSE_SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "style_prompt": {"type": "string"},
        "lyrics": {"type": "string"},
        "bpm": {"type": "integer"},
        "keyscale": {"type": "string"},
        "timesignature": {"type": "string"},
        "duration_sec": {"type": "integer"},
    },
    "required": ["style_prompt", "lyrics", "bpm", "keyscale", "timesignature", "duration_sec"],
}


class SongAiComposeReq(BaseModel):
    idea: str = Field(..., min_length=1, max_length=1200)
    language: str = Field(default="zh", max_length=32)
    instrumental: bool = False
    model_id: str = Field(default="ace_step", max_length=32)
    llm: Optional[dict] = None
    llm_provider: Optional[str] = None
    llm_model: Optional[str] = None
    llm_base_url: Optional[str] = None
    llm_api_key: Optional[str] = None


@app.post("/api/music/song/ai-compose")
def api_music_song_ai_compose(req: SongAiComposeReq):
    """Expand a 1-sentence song inspiration into structured style_prompt, lyrics, BPM, key & duration via LLM."""
    idea = req.idea.strip()
    if not idea:
        raise HTTPException(status_code=400, detail="请先输入一句歌曲灵感描述。")

    llm_cfg = dict(req.llm or {})
    if req.llm_provider:
        llm_cfg["provider"] = req.llm_provider.strip()
    if req.llm_model:
        llm_cfg["model"] = req.llm_model.strip()
    if req.llm_base_url:
        llm_cfg["base_url"] = req.llm_base_url.strip()
    if req.llm_api_key:
        llm_cfg["api_key"] = req.llm_api_key.strip()

    provider = str(llm_cfg.get("provider") or "gemini").strip()
    has_gemini_key = bool(_resolve_gemini_llm_key(llm_cfg.get("api_key")))
    has_local_llm = local_llm_manager.is_installed()
    if provider == "local_llm" and not has_local_llm:
        raise HTTPException(
            status_code=400,
            detail="尚未安装内置离线 Qwen3.5-4B 模型，请前往「引擎与设置 → 本地模型管理」一键下载（2.6 GB，免 Key 离线可用）。",
        )
    if provider not in ("openai_compat", "local_llm") and not has_gemini_key and not has_local_llm:
        raise HTTPException(
            status_code=400,
            detail="尚未配置 AI 编曲大模型：请前往「引擎与设置」一键下载内置离线 Qwen3.5-4B（2.6 GB 免 Key），或接入本机 Ollama / DeepSeek / Gemini API Key。",
        )

    lang_code = (req.language or "zh").strip().lower()
    lang_map = {
        "zh": "Mandarin Chinese (中文普通话)",
        "yue": "Cantonese Chinese (粤语歌词，使用地道粤语用词)",
        "en": "English",
        "ja": "Japanese (日本語)",
        "ko": "Korean (한국어 / 韩语歌词)",
        "auto": "match the language of the song idea",
    }
    lang_hint = lang_map.get(lang_code, lang_code)
    is_hm = (req.model_id or "").strip().lower() == "heartmula"
    inst_mode = bool(req.instrumental and not is_hm)

    sys_prompt = (
        "You are an award-winning music producer and lyricist for local AI song generation (ACE-Step 1.5 / HeartMuLa). "
        "Return strict JSON matching the schema with: "
        "0) `title`: a concise, evocative song title (2-8 Chinese characters or 2-4 English words, no quotes or brackets). "
        "1) `style_prompt`: concise comma-separated English musical style tags covering genre, mood, instruments, vocal texture & production (e.g. 'warm indie folk ballad, acoustic guitar, soft piano, intimate gentle female vocal, rainy night atmosphere'). "
        "2) `lyrics`: if instrumental=true, return exactly '[Instrumental]'; otherwise write vivid, singable structured lyrics with section tags `[verse]`, `[chorus]`, `[bridge]`, `[outro]` in the requested language. "
        "3) `bpm`: integer between 64 and 168. "
        "4) `keyscale`: standard musical key like 'C major', 'G major', 'A minor', 'D minor', 'F major', 'E minor'. "
        "5) `timesignature`: one of '4', '3', '6', '2'. "
        "6) `duration_sec`: recommended integer duration (60, 90, 120, or 180)."
    )
    user_prompt = (
        f"Song idea: {idea}\n"
        f"Target lyric language: {lang_hint}\n"
        f"Instrumental only: {'true' if inst_mode else 'false'}\n"
        f"Target engine: {'HeartMuLa 3B (comma tags + structured lyrics)' if is_hm else 'ACE-Step 1.5 Turbo'}"
    )
    try:
        parsed = call_llm_json(user_prompt, sys_prompt, llm_config=llm_cfg, json_schema=SONG_AI_COMPOSE_SCHEMA)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"AI 灵感编曲失败：{exc}") from exc

    title_out = str(parsed.get("title") or "").strip().strip("《》「」\"' ")[:32]
    style_out = str(parsed.get("style_prompt") or "").strip() or idea
    lyrics_out = "[Instrumental]" if inst_mode else (str(parsed.get("lyrics") or "").strip() or f"[verse]\n{idea}")
    try:
        bpm_out = max(50, min(200, int(parsed.get("bpm") or 96)))
    except Exception:
        bpm_out = 96
    key_out = str(parsed.get("keyscale") or "C major").strip()[:32]
    ts_raw = str(parsed.get("timesignature") or "4").strip()
    ts_out = ts_raw[0] if ts_raw and ts_raw[0] in ("2", "3", "4", "6") else "4"
    try:
        dur_out = max(30, min(300, int(parsed.get("duration_sec") or 120)))
    except Exception:
        dur_out = 120

    return {
        "ok": True,
        "title": title_out,
        "style_prompt": style_out,
        "lyrics": lyrics_out,
        "bpm": bpm_out,
        "keyscale": key_out,
        "timesignature": ts_out,
        "duration_sec": dur_out,
        "instrumental": inst_mode,
    }


def _tokenize_lyric_text(text: str) -> List[str]:
    """Split text into normalized matching tokens: individual CJK chars + lowercased ASCII words."""
    tokens: List[str] = []
    for m in re.finditer(r"[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]|[A-Za-z0-9]+", text or ""):
        tok = m.group(0).lower()
        if tok:
            tokens.append(tok)
    return tokens


def _estimate_lyric_timings(lines: List[str], duration: float) -> List[Dict[str, Any]]:
    """Character-weighted fallback timeline when ASR is unavailable or returns no words."""
    n = len(lines)
    if n == 0:
        return []
    dur = max(float(duration or 0.0), float(n) * 2.0)
    intro = min(8.0, dur * 0.08)
    outro = max(intro + 1.0, dur * 0.94)
    span = max(1.0, outro - intro)
    weights = [max(4, len(_tokenize_lyric_text(line)) or len(line.strip())) for line in lines]
    total_w = float(sum(weights)) or float(n)
    out: List[Dict[str, Any]] = []
    acc = intro
    for idx, w in enumerate(weights):
        seg = span * (w / total_w)
        start = round(acc, 2)
        end = round(min(dur, acc + seg), 2)
        out.append({"index": idx, "start": start, "end": max(start + 0.3, end)})
        acc += seg
    return out


def _align_lyrics_to_asr_words(
    lines: List[str],
    words: List[Dict[str, Any]],
    sample_rate: int,
    duration: float,
) -> Tuple[List[Dict[str, Any]], int]:
    """Align clean lyric lines monotonically onto Qwen3-ASR/ForcedAligner word timestamps.

    Uses true Needleman-Wunsch global monotonic DP (instead of greedy longest-block
    SequenceMatcher) so repeated choruses match Chorus 1 -> Bridge -> Chorus 2 in
    exact chronological order instead of jumping straight to the second chorus.
    """
    n = len(lines)
    if n == 0:
        return [], 0
    sr = max(1, int(sample_rate or 16000))
    dur = max(float(duration or 0.0), 1.0)

    # Flatten ASR words into normalized tokens with (token, start_sec, end_sec)
    asr_tokens: List[Tuple[str, float, float]] = []
    for w in words or []:
        raw_word = str(w.get("word") or w.get("text") or "").strip()
        if not raw_word:
            continue
        if "start_sample" in w and "end_sample" in w:
            s_sec = max(0.0, float(w["start_sample"]) / sr)
            e_sec = max(s_sec, float(w["end_sample"]) / sr)
        else:
            s_sec = max(0.0, float(w.get("start") or 0.0))
            e_sec = max(s_sec, float(w.get("end") or s_sec))
        sub_toks = _tokenize_lyric_text(raw_word)
        if not sub_toks:
            continue
        step = (e_sec - s_sec) / len(sub_toks)
        for k, tok in enumerate(sub_toks):
            asr_tokens.append((tok, s_sec + k * step, s_sec + (k + 1) * step))

    if not asr_tokens:
        return _estimate_lyric_timings(lines, dur), 0

    # Flatten lyric lines while tracking (line_idx, token)
    lyric_flat: List[str] = []
    lyric_line_ids: List[int] = []
    line_weights: List[int] = []
    for idx, line in enumerate(lines):
        toks = _tokenize_lyric_text(line)
        line_weights.append(max(4, len(toks) or len(line.strip())))
        for tok in toks:
            lyric_flat.append(tok)
            lyric_line_ids.append(idx)

    if not lyric_flat:
        return _estimate_lyric_timings(lines, dur), 0

    asr_flat = [t[0] for t in asr_tokens]
    la = len(lyric_flat)
    lb = len(asr_flat)

    # Global monotonic Needleman-Wunsch DP (0=diag, 1=up/skip-lyric, 2=left/skip-asr)
    # Match = +3, mismatch = -1, gap = -1. Pure Python handles ~400x400 in ~15ms.
    MATCH = 3
    MISMATCH = -1
    GAP = -1
    stride = lb + 1
    tb = bytearray((la + 1) * stride)
    prev = [j * GAP for j in range(stride)]
    for j in range(1, stride):
        tb[j] = 2

    for i in range(1, la + 1):
        a_tok = lyric_flat[i - 1]
        curr = [0] * stride
        curr[0] = i * GAP
        row_off = i * stride
        tb[row_off] = 1
        prev_j_minus_1 = prev[0]
        for j in range(1, stride):
            p_j = prev[j]
            s_diag = prev_j_minus_1 + (MATCH if a_tok == asr_flat[j - 1] else MISMATCH)
            s_up = p_j + GAP
            s_left = curr[j - 1] + GAP
            if s_diag >= s_up and s_diag >= s_left:
                curr[j] = s_diag
                tb[row_off + j] = 0
            elif s_up >= s_left:
                curr[j] = s_up
                tb[row_off + j] = 1
            else:
                curr[j] = s_left
                tb[row_off + j] = 2
            prev_j_minus_1 = p_j
        prev = curr

    # Traceback exact matched token pairs
    line_hits: List[List[Tuple[float, float]]] = [[] for _ in range(n)]
    i, j = la, lb
    while i > 0 and j > 0:
        move = tb[i * stride + j]
        if move == 0:
            if lyric_flat[i - 1] == asr_flat[j - 1]:
                li = lyric_line_ids[i - 1]
                _, s_sec, e_sec = asr_tokens[j - 1]
                line_hits[li].append((s_sec, e_sec))
            i -= 1
            j -= 1
        elif move == 1:
            i -= 1
        else:
            j -= 1

    # Extract clean anchor (start, end) per matched line with stray-token outlier guard
    anchors: List[Optional[Tuple[float, float]]] = [None] * n
    matched_count = 0
    for idx, hits in enumerate(line_hits):
        # Require at least 2 matched tokens (or >=50% of short lines) to avoid 1-char false anchors
        min_req = 1 if line_weights[idx] <= 3 else 2
        if len(hits) < min_req:
            continue
        hits.sort(key=lambda x: x[0])
        start_s = hits[0][0]
        if len(hits) >= 2 and (hits[1][0] - hits[0][0]) > 2.5:
            start_s = max(0.0, hits[1][0] - 0.35)
        end_s = hits[-1][1]
        if len(hits) >= 2 and (hits[-1][1] - hits[-2][1]) > 4.0:
            end_s = hits[-2][1] + 0.4
        anchors[idx] = (start_s, max(start_s + 0.4, end_s))
        matched_count += 1

    if matched_count == 0:
        return _estimate_lyric_timings(lines, dur), 0

    # Interpolate any unmatched lines smoothly between surrounding matched anchors
    resolved: List[Tuple[float, float]] = [(0.0, 0.0)] * n
    i = 0
    while i < n:
        if anchors[i] is not None:
            resolved[i] = anchors[i]  # type: ignore[assignment]
            i += 1
            continue
        j = i
        while j < n and anchors[j] is None:
            j += 1
        if i == 0 and j < n and anchors[j] is not None:
            # Leading lines that the AI singer skipped or sang softly during intro:
            # place them cleanly right before the first matched line without claiming 0.0s if intro is long
            first_anchor = anchors[j][0]
            span = min(first_anchor, sum(line_weights[i:j]) * 0.25)
            cursor = max(0.0, first_anchor - span)
            total_w = float(sum(line_weights[i:j])) or float(j - i)
            for k in range(i, j):
                seg = span * (line_weights[k] / total_w)
                resolved[k] = (cursor, cursor + seg)
                cursor += seg
            i = j
            continue
        prev_end = resolved[i - 1][1] if i > 0 else 0.0
        next_start = (
            anchors[j][0]
            if (j < n and anchors[j] is not None)
            else min(dur, prev_end + sum(line_weights[i:j]) * 0.35)
        )
        if next_start <= prev_end + 0.3 * (j - i):
            next_start = min(dur, prev_end + 1.2 * (j - i))
        gap_span = max(0.4 * (j - i), next_start - prev_end)
        total_w = float(sum(line_weights[i:j])) or float(j - i)
        cursor = prev_end
        for k in range(i, j):
            seg = gap_span * (line_weights[k] / total_w)
            resolved[k] = (cursor, min(dur, cursor + seg))
            cursor += seg
        i = j

    # Final strict monotonicity pass so active-line lookup is always glitch-free
    timings: List[Dict[str, Any]] = []
    prev_start = 0.0
    for idx, (s_sec, e_sec) in enumerate(resolved):
        s_clean = max(prev_start, min(dur, s_sec))
        e_clean = max(s_clean + 0.35, min(dur, e_sec))
        timings.append({"index": idx, "start": round(s_clean, 2), "end": round(e_clean, 2)})
        prev_start = s_clean + 0.05
    return timings, matched_count


class MusicSongAlignLyricsReq(BaseModel):
    audio_url: str = Field(..., min_length=1, max_length=512)
    lyrics: str = Field(..., min_length=1, max_length=8000)
    language: Optional[str] = Field(default="", max_length=32)
    duration: Optional[float] = Field(default=None, ge=0.0, le=1200.0)


@app.post("/api/music/song/align-lyrics")
async def api_music_song_align_lyrics(req: MusicSongAlignLyricsReq):
    """Align song lyric lines to audio timestamps via local Qwen3-ASR + ForcedAligner (or weighted fallback)."""
    lines = [
        ln.strip()
        for ln in (req.lyrics or "").splitlines()
        if ln.strip() and not re.match(r"^\[[^\]]+\]$", ln.strip())
    ]
    if not lines:
        return {"ok": True, "mode": "estimated", "matched_lines": 0, "total_lines": 0, "timings": []}

    try:
        wav_path = resolve_local_audio(req.audio_url)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"无效音频路径: {exc}") from exc

    dur = float(req.duration or 0.0)
    if dur <= 0.0:
        try:
            dur = float(probe_duration(wav_path) or 0.0)
        except Exception:
            dur = 0.0

    if addon_manager.is_any_asr_installed() and not addon_manager.is_busy():
        try:
            lang = (req.language or "").strip() or "zh-CN"
            asr_res = await asyncio.to_thread(
                addon_manager.run_qwen3_asr,
                wav_path,
                lang,
                True,
                "auto",
                180,
            )
            words = asr_res.get("words") or asr_res.get("timestamps") or []
            sr = int(asr_res.get("sample_rate") or 16000)
            timings, matched = _align_lyrics_to_asr_words(lines, words, sr, dur)
            if matched > 0:
                return {
                    "ok": True,
                    "mode": "asr",
                    "matched_lines": matched,
                    "total_lines": len(lines),
                    "timings": timings,
                }
        except Exception as exc:
            print(f"[align-lyrics] ASR fallback to estimation: {exc}")

    timings = _estimate_lyric_timings(lines, dur)
    return {
        "ok": True,
        "mode": "estimated",
        "matched_lines": 0,
        "total_lines": len(lines),
        "timings": timings,
    }


class MusicSongReq(BaseModel):
    lyrics: str = Field(default="", max_length=6000)
    style_prompt: str = Field(..., min_length=1, max_length=1200)
    model_id: Literal["auto", "ace_step", "heartmula"] = "auto"
    route: Literal["text2music", "cover", "repaint", "complete"] = "text2music"
    instrumental: bool = False
    language: Optional[str] = Field(default="", max_length=32)
    duration_sec: float = Field(default=60.0, ge=-1.0, le=360.0)
    bpm: Optional[int] = Field(default=None, ge=40, le=240)
    keyscale: Optional[str] = Field(default=None, max_length=32)
    timesignature: Optional[str] = Field(default=None, max_length=16)
    negative_prompt: Optional[str] = Field(default=None, max_length=600)
    seed: Optional[int] = Field(default=None, ge=0, le=2147483647)
    retake_variance: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    num_inference_steps: Optional[int] = Field(default=None, ge=4, le=24)
    sampler_mode: Optional[Literal["euler", "heun"]] = None
    shift: Optional[float] = Field(default=None, ge=1.0, le=5.0)
    enable_thinking: Optional[bool] = None
    lm_temperature: Optional[float] = Field(default=None, ge=0.3, le=1.5)
    lm_guidance_scale: Optional[float] = Field(default=None, ge=1.0, le=4.0)
    lm_top_p: Optional[float] = Field(default=None, ge=0.1, le=1.0)
    lm_repetition_penalty: Optional[float] = Field(default=None, ge=0.8, le=1.5)
    reference_voice_audio_url: Optional[str] = Field(default=None, max_length=512)
    source_song_url: Optional[str] = Field(default=None, max_length=512)
    audio_cover_strength: float = Field(default=0.85, ge=0.0, le=1.0)
    cover_noise_strength: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    repainting_start: Optional[float] = Field(default=None, ge=0.0)
    repainting_end: Optional[float] = Field(default=None, ge=0.0)
    repaint_mode: Optional[Literal["balanced", "conservative", "aggressive"]] = None
    repaint_strength: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    infinite_mode: bool = False
    temperature: float = Field(default=1.0, ge=0.5, le=1.5)
    guidance_scale: Optional[float] = Field(default=None, ge=1.0, le=4.0)
    top_k: Optional[int] = Field(default=None, ge=10, le=100)


@app.post("/api/music/song")
async def api_music_song(req: MusicSongReq):
    """Full vocal song generation powered by audio.cpp v0.9.8 (ACE-Step 1.5 Turbo or HeartMuLa 3B)."""
    lyrics = req.lyrics.strip()
    style_prompt = req.style_prompt.strip()
    if not style_prompt:
        raise HTTPException(status_code=400, detail="请填写曲风描述。")

    try:
        used_model = addon_manager.resolve_effective_song_model(req.model_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if used_model == "heartmula" and req.instrumental:
        raise HTTPException(status_code=400, detail="HeartMuLa 3B 不支持纯音乐模式，请填写歌词或切换为 ACE-Step 1.5。")
    if not req.instrumental and not lyrics:
        raise HTTPException(status_code=400, detail="请填写歌词（或开启 ACE-Step 纯音乐模式）。")

    ref_src: Optional[Path] = None
    if req.reference_voice_audio_url and req.reference_voice_audio_url.strip():
        ref_src = resolve_local_audio(req.reference_voice_audio_url.strip())

    song_src: Optional[Path] = None
    if req.source_song_url and req.source_song_url.strip():
        song_src = resolve_local_audio(req.source_song_url.strip())

    if used_model == "ace_step" and req.route in ("cover", "repaint") and song_src is None:
        raise HTTPException(status_code=400, detail=f"ACE-Step {req.route} 模式需要先选择或上传原曲音频。")

    def _run_song_sync() -> dict:
        uid = uuid.uuid4().hex[:6]
        ts = int(time.time())
        fname = f"song_{ts}_{uid}.wav"
        out_wav = SONGS_DIR / fname
        tmp_ref: Optional[Path] = None
        tmp_src: Optional[Path] = None
        t0 = time.monotonic()
        try:
            if ref_src is not None and used_model == "ace_step" and not req.instrumental:
                tmp_ref = SONGS_DIR / f".song_ref_{uid}.wav"
                run_ffmpeg(
                    ["ffmpeg", "-y", "-i", str(ref_src), "-t", "30", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(tmp_ref)],
                    err_prefix="Failed to prepare song timbre reference audio",
                )
            src_for_ace: Optional[Path] = None
            if song_src is not None and used_model == "ace_step" and req.route in ("cover", "repaint", "complete"):
                tmp_src = SONGS_DIR / f".song_src_{uid}.wav"
                run_ffmpeg(
                    ["ffmpeg", "-y", "-i", str(song_src), "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(tmp_src)],
                    err_prefix="Failed to prepare source song audio",
                )
                src_for_ace = tmp_src

            if used_model == "ace_step":
                wav_bytes, sr = addon_manager.generate_song_ace_step(
                    lyrics=lyrics,
                    style_prompt=style_prompt,
                    duration_sec=req.duration_sec,
                    language=req.language,
                    bpm=req.bpm,
                    keyscale=req.keyscale,
                    timesignature=req.timesignature,
                    negative_prompt=req.negative_prompt,
                    seed=req.seed,
                    reference_audio_path=tmp_ref,
                    route=req.route,
                    source_song_path=src_for_ace,
                    cover_strength=req.audio_cover_strength,
                    repainting_start=req.repainting_start,
                    repainting_end=req.repainting_end,
                    repaint_mode=req.repaint_mode,
                    repaint_strength=req.repaint_strength,
                    instrumental=req.instrumental,
                    retake_variance=req.retake_variance,
                    num_inference_steps=req.num_inference_steps if req.num_inference_steps is not None else 8,
                    sampler_mode=req.sampler_mode,
                    shift=req.shift,
                    enable_thinking=req.enable_thinking,
                    lm_temperature=req.lm_temperature,
                    lm_guidance_scale=req.lm_guidance_scale,
                    lm_top_p=req.lm_top_p,
                    lm_repetition_penalty=req.lm_repetition_penalty,
                    cover_noise_strength=req.cover_noise_strength,
                    timeout=600,
                )
            else:
                hm_dur = 60.0 if req.duration_sec <= 0 else req.duration_sec
                wav_bytes, sr = addon_manager.generate_song_heartmula(
                    lyrics=lyrics,
                    tags=style_prompt,
                    duration_sec=hm_dur,
                    seed=req.seed,
                    infinite_mode=req.infinite_mode,
                    temperature=req.temperature,
                    guidance_scale=req.guidance_scale if req.guidance_scale is not None else 1.5,
                    num_inference_steps=req.num_inference_steps if req.num_inference_steps is not None else 10,
                    top_k=req.top_k if req.top_k is not None else 50,
                    timeout=600,
                )
            out_wav.write_bytes(wav_bytes)
            dur = probe_duration(out_wav) or (float(req.duration_sec) if req.duration_sec > 0 else 60.0)
            return {
                "ok": True,
                "audio_url": f"/workspace_audio/songs/{fname}",
                "model_id": used_model,
                "route": req.route if used_model == "ace_step" else "text2music",
                "instrumental": bool(req.instrumental and used_model == "ace_step"),
                "duration": round(dur, 3),
                "sample_rate": int(sr or 48000),
                "elapsed_sec": round(time.monotonic() - t0, 2),
            }
        except Exception:
            out_wav.unlink(missing_ok=True)
            raise
        finally:
            if tmp_ref is not None:
                tmp_ref.unlink(missing_ok=True)
            if tmp_src is not None:
                tmp_src.unlink(missing_ok=True)

    try:
        return await asyncio.to_thread(_run_song_sync)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Song generation error: {exc}") from exc


def _parse_bool_form(val: str, default: bool = True) -> bool:
    s = (val or "").strip().lower()
    if not s:
        return default
    return s in ("1", "true", "yes", "on")


@app.post("/api/music/cover")
async def api_music_cover(
    source_audio: Optional[UploadFile] = File(None),
    source_audio_url: str = Form(""),
    target_voice_audio_url: str = Form(""),
    target_voice_id: str = Form(""),
    mode: str = Form("svc"),
    lyrics: str = Form(""),
    reference_text: str = Form(""),
    lyric_alignment: str = Form("sentence_level"),
    preserve_accompaniment: str = Form("true"),
    auto_pitch_shift: str = Form("true"),
    pitch_shift: int = Form(0),
    vocal_gain_db: float = Form(2.5),
    vocal_polish: str = Form("true"),
    num_steps: int = Form(36),
    guidance_scale: float = Form(1.8),
    seed: Optional[str] = Form(None),
    source_start_sec: Optional[float] = Form(None),
    source_end_sec: Optional[float] = Form(None),
):
    """AI Singing Cover powered by audio.cpp v0.9.8 (SoulX-Singer SVC or YingMusic-Singer+ Lyric Cover + BS-RoFormer)."""
    eff_mode = (mode or "svc").strip().lower()
    if eff_mode not in ("svc", "lyric_cover"):
        raise HTTPException(status_code=400, detail=f"不支持的翻唱模式：{eff_mode}（仅支持 svc 或 lyric_cover）。")

    if eff_mode == "svc":
        if not addon_manager.is_installed("soulx_singer_svc"):
            raise HTTPException(
                status_code=400,
                detail="尚未安装 SoulX-Singer AI 翻唱模型（含 BS-RoFormer 伴奏分离），请前往「引擎与设置 -> 语音与模型」下载安装。",
            )
    else:
        if not addon_manager.is_installed("yingmusic_singer_plus"):
            raise HTTPException(
                status_code=400,
                detail="尚未安装 YingMusic-Singer+ 改词翻唱模型（含 BS-RoFormer 伴奏分离），请前往「引擎与设置 -> 语音与模型」下载安装。",
            )
        if not (lyrics or "").strip():
            raise HTTPException(status_code=400, detail="改词填词模式需要填写新歌词。")
        if not (reference_text or "").strip():
            raise HTTPException(status_code=400, detail="改词填词模式需要提供目标声优参考音频的对应文本。")

    if pitch_shift < -24 or pitch_shift > 24:
        raise HTTPException(status_code=400, detail="变调微调 pitch_shift 需在 -24 到 24 半音之间。")
    if vocal_gain_db < -6.0 or vocal_gain_db > 6.0:
        raise HTTPException(status_code=400, detail="人声混音增益 vocal_gain_db 需在 -6 到 6 dB 之间。")
    if num_steps < 1 or num_steps > 60:
        raise HTTPException(status_code=400, detail="推理步数 num_steps 需在 1 到 60 之间。")
    if guidance_scale < 0.0 or guidance_scale > 8.0:
        raise HTTPException(status_code=400, detail="引导强度 guidance_scale 需在 0 到 8 之间。")

    parsed_seed: Optional[int] = None
    if seed is not None and str(seed).strip():
        try:
            parsed_seed = int(str(seed).strip())
            if parsed_seed < 0 or parsed_seed > 2147483647:
                raise ValueError("out of range")
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="随机种子 seed 格式无效。") from exc

    ref_src, ref_label = _resolve_vc_target_audio(target_voice_audio_url, target_voice_id)
    preserve_acc = _parse_bool_form(preserve_accompaniment, default=True)
    auto_pitch = _parse_bool_form(auto_pitch_shift, default=True)
    use_polish = _parse_bool_form(vocal_polish, default=True)

    uid = uuid.uuid4().hex[:8]
    uploaded_bytes: Optional[bytes] = None
    src_url_clean = (source_audio_url or "").strip()
    existing_src_path: Optional[Path] = None
    if source_audio is not None:
        uploaded_bytes = _read_upload_limited(source_audio)
    elif src_url_clean:
        existing_src_path = resolve_local_audio(src_url_clean)
    else:
        raise HTTPException(status_code=400, detail="请上传原曲音频（source_audio）或提供 source_audio_url。")

    def _run_cover_sync() -> dict:
        t0 = time.monotonic()
        raw_tmp: Optional[Path] = None
        sliced_clip: Optional[Path] = None
        persisted_src_wav = COVERS_DIR / f"cover_src_{uid}.wav"
        out_mix_wav = COVERS_DIR / f"cover_{uid}.wav"
        out_vocals_wav = COVERS_DIR / f"cover_vocals_{uid}.wav"
        try:
            if uploaded_bytes is not None:
                raw_tmp = COVERS_DIR / f".cover_raw_{uid}.bin"
                raw_tmp.write_bytes(uploaded_bytes)
                run_ffmpeg(
                    ["ffmpeg", "-y", "-i", str(raw_tmp), "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", str(persisted_src_wav)],
                    err_prefix="Failed to prepare cover source audio",
                )
                src_for_svc = persisted_src_wav
                returned_src_url = f"/workspace_audio/covers/{persisted_src_wav.name}"
            else:
                assert existing_src_path is not None
                src_for_svc = existing_src_path
                returned_src_url = src_url_clean

            # Optional waveform chorus/range slice before BS-RoFormer & SVC (saves 35s+ pure intro compute)
            if source_start_sec is not None or source_end_sec is not None:
                full_dur = probe_duration(src_for_svc)
                s_t = max(0.0, float(source_start_sec or 0.0))
                e_t = float(source_end_sec) if source_end_sec is not None else full_dur
                if full_dur > 0:
                    s_t = min(s_t, max(0.0, full_dur - 0.5))
                    e_t = min(e_t, full_dur)
                if e_t <= s_t + 0.5:
                    raise ValueError("截取的演唱片段过短（至少需 0.5 秒），请重新框选包含副歌人声的区间。")
                if s_t > 0.05 or (full_dur > 0 and e_t < full_dur - 0.05):
                    sliced_clip = COVERS_DIR / f"cover_src_clip_{uid}.wav"
                    run_ffmpeg(
                        [
                            "ffmpeg", "-y", "-i", str(src_for_svc),
                            "-ss", f"{s_t:.3f}", "-to", f"{e_t:.3f}",
                            "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le",
                            str(sliced_clip),
                        ],
                        err_prefix="Failed to trim cover source clip",
                    )
                    src_for_svc = sliced_clip
                    returned_src_url = f"/workspace_audio/covers/{sliced_clip.name}"

            if eff_mode == "lyric_cover":
                res = addon_manager.singing_lyric_cover_yingmusic(
                    source_audio_path=src_for_svc,
                    target_voice_path=ref_src,
                    lyrics=lyrics,
                    reference_text=reference_text,
                    lyric_alignment=lyric_alignment,
                    preserve_accompaniment=preserve_acc,
                    vocal_gain_db=vocal_gain_db,
                    num_inference_steps=num_steps,
                    guidance_scale=guidance_scale,
                    seed=parsed_seed,
                    vocal_polish=use_polish,
                    ffmpeg_fn=run_ffmpeg,
                    timeout=600,
                )
            else:
                res = addon_manager.singing_voice_convert(
                    source_audio_path=src_for_svc,
                    target_voice_path=ref_src,
                    preserve_accompaniment=preserve_acc,
                    auto_pitch_shift=auto_pitch,
                    pitch_shift=pitch_shift,
                    num_steps=num_steps,
                    guidance_scale=guidance_scale,
                    seed=parsed_seed,
                    vocal_gain_db=vocal_gain_db,
                    vocal_polish=use_polish,
                    ffmpeg_fn=run_ffmpeg,
                    timeout=600,
                )
            out_mix_wav.write_bytes(res["mixed_bytes"])
            out_vocals_wav.write_bytes(res["vocals_only_bytes"])
            inst_url: Optional[str] = None
            inst_bytes = res.get("instrumental_bytes")
            if inst_bytes:
                inst_wav = COVERS_DIR / f"inst_{int(time.time())}_{uid}.wav"
                inst_wav.write_bytes(inst_bytes)
                inst_url = f"/workspace_audio/covers/{inst_wav.name}"
            dur = probe_duration(out_mix_wav)
            return {
                "ok": True,
                "mode": eff_mode,
                "audio_url": f"/workspace_audio/covers/{out_mix_wav.name}",
                "vocals_only_url": f"/workspace_audio/covers/{out_vocals_wav.name}",
                "instrumental_url": inst_url,
                "source_audio_url": returned_src_url,
                "separated": bool(res["separated"]),
                "applied_pitch_shift": int(res.get("applied_pitch_shift", pitch_shift)),
                "accompaniment_pitch_shifted": bool(res.get("accompaniment_pitch_shifted", False)),
                "vocal_polish": bool(res.get("vocal_polish", use_polish)),
                "duration": round(dur, 3),
                "elapsed_sec": round(time.monotonic() - t0, 2),
                "target_voice_id": (target_voice_id or "").strip() or ref_label,
            }
        except Exception:
            out_mix_wav.unlink(missing_ok=True)
            out_vocals_wav.unlink(missing_ok=True)
            if sliced_clip is not None:
                sliced_clip.unlink(missing_ok=True)
            if uploaded_bytes is not None:
                persisted_src_wav.unlink(missing_ok=True)
            raise
        finally:
            if raw_tmp is not None:
                raw_tmp.unlink(missing_ok=True)

    try:
        return await asyncio.to_thread(_run_cover_sync)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"AI singing cover error: {exc}") from exc


class CoverRemixReq(BaseModel):
    vocals_only_url: str = Field(..., min_length=1, max_length=512)
    instrumental_url: str = Field(..., min_length=1, max_length=512)
    vocal_gain_db: float = Field(default=2.5, ge=-12.0, le=12.0)
    vocal_polish: bool = True


@app.post("/api/music/cover/remix")
def api_music_cover_remix(req: CoverRemixReq):
    """Applio-style instant stem remix (zero GPU re-run): mixes converted vocals + instrumental with target dB."""
    voc_path = resolve_local_audio(req.vocals_only_url.strip())
    inst_path = resolve_local_audio(req.instrumental_url.strip())
    gain = max(-12.0, min(12.0, float(req.vocal_gain_db)))
    uid = uuid.uuid4().hex[:6]
    out_wav = COVERS_DIR / f"remix_{int(time.time())}_{uid}.wav"
    fc = addon_manager.build_cover_mix_filter(gain, vocal_polish=bool(req.vocal_polish))
    try:
        run_ffmpeg(
            [
                "ffmpeg", "-y",
                "-i", str(voc_path),
                "-i", str(inst_path),
                "-filter_complex", fc,
                "-map", "[out]",
                "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le",
                str(out_wav),
            ],
            err_prefix="Instant cover stem remix failed",
        )
        dur = probe_duration(out_wav)
        return {
            "ok": True,
            "audio_url": f"/workspace_audio/covers/{out_wav.name}",
            "duration": round(dur, 3),
            "vocal_gain_db": round(gain, 2),
        }
    except Exception:
        out_wav.unlink(missing_ok=True)
        raise


def _wav_rms_pcm16(path: Path) -> float:
    import array
    import wave

    try:
        with wave.open(str(path), "rb") as wf:
            if wf.getsampwidth() != 2:
                return 0.0
            raw = wf.readframes(wf.getnframes())
        if not raw:
            return 0.0
        samples = array.array("h")
        samples.frombytes(raw)
        if not samples:
            return 0.0
        # Stride subsample for speed on long clips
        step = max(1, len(samples) // 200000)
        sq = 0.0
        cnt = 0
        for v in samples[::step]:
            sq += float(v) * float(v)
            cnt += 1
        return math.sqrt(sq / max(1, cnt)) / 32768.0
    except Exception:
        return 0.0


def _match_wav_rms(target_wav: Path, ref_wav: Path, max_gain_db: float = 9.0) -> None:
    """Match target_wav RMS loudness to ref_wav (bounded +-max_gain_db) for seamless equal-loudness A/B audition."""
    ref_rms = _wav_rms_pcm16(ref_wav)
    tgt_rms = _wav_rms_pcm16(target_wav)
    if ref_rms < 1e-4 or tgt_rms < 1e-4:
        return
    gain_db = 20.0 * math.log10(ref_rms / tgt_rms)
    gain_db = max(-max_gain_db, min(max_gain_db, gain_db))
    if abs(gain_db) < 0.35:
        return
    tmp = target_wav.with_suffix(".rms.wav")
    try:
        run_ffmpeg(
            [
                "ffmpeg", "-y", "-i", str(target_wav),
                "-af", f"volume={gain_db:.2f}dB,alimiter=limit=0.95",
                "-c:a", "pcm_s16le", str(tmp),
            ],
            err_prefix="VC loudness match failed",
        )
        os.replace(tmp, target_wav)
    except Exception:
        tmp.unlink(missing_ok=True)


def _apply_loop_crossfade_wav(wav_path: Path, fade_ms: int = 200) -> bool:
    """Apply an equal-power tail-to-head crossfade to a PCM16 WAV for click-free seamless looping."""
    import array
    import wave

    try:
        with wave.open(str(wav_path), "rb") as wf:
            nch = wf.getnchannels()
            sw = wf.getsampwidth()
            sr = wf.getframerate()
            nframes = wf.getnframes()
            if sw != 2 or sr <= 0 or nch <= 0:
                return False
            fade_frames = int(round(sr * (fade_ms / 1000.0)))
            if fade_frames < 16 or nframes < fade_frames * 3:
                return False
            raw = wf.readframes(nframes)
        samples = array.array("h")
        samples.frombytes(raw)
        out_frames = nframes - fade_frames
        out = array.array("h", samples[: out_frames * nch])
        tail_offset = out_frames * nch
        half_pi = math.pi * 0.5
        for i in range(fade_frames):
            t = i / float(max(1, fade_frames - 1))
            w_head = math.sin(t * half_pi)
            w_tail = math.cos(t * half_pi)
            base_h = i * nch
            base_t = tail_offset + base_h
            for c in range(nch):
                val = int(round(out[base_h + c] * w_head + samples[base_t + c] * w_tail))
                out[base_h + c] = -32768 if val < -32768 else (32767 if val > 32767 else val)
        tmp = wav_path.with_suffix(".loop.wav")
        with wave.open(str(tmp), "wb") as wout:
            wout.setnchannels(nch)
            wout.setsampwidth(2)
            wout.setframerate(sr)
            wout.writeframes(out.tobytes())
        os.replace(tmp, wav_path)
        return True
    except Exception:
        try:
            wav_path.with_suffix(".loop.wav").unlink(missing_ok=True)
        except Exception:
            pass
        return False


def _resolve_vc_target_audio(target_voice_audio_url: str, target_voice_id: str) -> Tuple[Path, str]:
    url_val = (target_voice_audio_url or "").strip()
    vid_val = (target_voice_id or "").strip()
    if url_val:
        return resolve_local_audio(url_val), url_val
    m = re.fullmatch(r"breeze_preset_(0[1-9])", vid_val)
    if m:
        rel = f"demo_audio/casting/v{m.group(1)}.wav"
        return resolve_local_audio(rel), f"/{rel}"
    raise HTTPException(
        status_code=400,
        detail="请提供有效的目标音色音频（target_voice_audio_url 或内置声优 ID breeze_preset_01..09）。",
    )


@app.post("/api/vc/convert")
def api_vc_convert(
    source_audio: Optional[UploadFile] = File(None),
    source_audio_url: str = Form(""),
    target_voice_audio_url: str = Form(""),
    target_voice_id: str = Form(""),
    speed: float = Form(1.0),
    num_inference_steps: int = Form(10),
    seed: Optional[str] = Form(None),
    preclean: str = Form("false"),
):
    """Speech-to-Speech Voice Conversion powered by audio.cpp v0.9.8 CosyVoice3."""
    if not addon_manager.is_installed("cosyvoice3_vc"):
        raise HTTPException(
            status_code=400,
            detail="尚未安装 CosyVoice3 原声换音色模型，请前往「引擎与设置 -> 语音与模型」下载安装。",
        )
    if speed < 0.5 or speed > 2.0:
        raise HTTPException(status_code=400, detail="语速倍率 speed 需在 0.5 到 2.0 之间。")
    if num_inference_steps < 1 or num_inference_steps > 30:
        raise HTTPException(status_code=400, detail="精修步数 num_inference_steps 需在 1 到 30 之间。")

    parsed_seed: Optional[int] = None
    if seed is not None and str(seed).strip():
        try:
            parsed_seed = int(str(seed).strip())
            if parsed_seed < 0 or parsed_seed > 2147483647:
                raise ValueError("out of range")
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="随机种子 seed 格式无效。") from exc

    do_preclean = _parse_bool_form(preclean, default=False)
    ref_src, ref_label = _resolve_vc_target_audio(target_voice_audio_url, target_voice_id)

    uid = uuid.uuid4().hex[:8]
    raw_src_tmp: Optional[Path] = None
    persisted_src_wav: Optional[Path] = None
    src_24k = TAKES_DIR / f".vc_src_{uid}.wav"
    src_clean_tmp = TAKES_DIR / f".vc_clean_{uid}.wav"
    src_48k_tmp = TAKES_DIR / f".vc_48k_{uid}.wav"
    ref_24k = TAKES_DIR / f".vc_ref_{uid}.wav"
    out_wav = TAKES_DIR / f"vc_{uid}.wav"
    src_label = (source_audio_url or "").strip()
    returned_src_url = src_label
    t0 = time.monotonic()
    try:
        if source_audio is not None:
            raw_src_tmp = TAKES_DIR / f".vc_raw_{uid}.bin"
            raw_src_tmp.write_bytes(_read_upload_limited(source_audio))
            src_in = raw_src_tmp
            persisted_src_wav = VC_DIR / f"vc_src_{uid}.wav"
            src_24k = persisted_src_wav
            returned_src_url = f"/workspace_audio/vc/{persisted_src_wav.name}"
        elif src_label:
            src_in = resolve_local_audio(src_label)
        else:
            raise HTTPException(status_code=400, detail="请上传原音频文件（source_audio）或提供 source_audio_url。")

        run_ffmpeg(
            ["ffmpeg", "-y", "-i", str(src_in), "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(src_24k)],
            err_prefix="Failed to prepare VC source audio",
        )
        vc_input = src_24k
        if do_preclean:
            cleaned_base = src_24k
            if addon_manager.is_installed("voice_isolator"):
                try:
                    run_ffmpeg(
                        ["ffmpeg", "-y", "-i", str(src_24k), "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", str(src_48k_tmp)],
                        err_prefix="VC preclean 48k prep failed",
                    )
                    iso_bytes = addon_manager.run_voice_isolation(src_48k_tmp)
                    src_48k_tmp.write_bytes(iso_bytes)
                    cleaned_base = src_48k_tmp
                except Exception as exc:
                    logger.warning("VC preclean Voice Isolator failed, falling back to FFmpeg denoise: %s", exc)
            af_chain = (
                "silenceremove=start_periods=1:start_silence=0.1:start_threshold=-45dB:stop_periods=-1:stop_silence=0.25:stop_threshold=-45dB"
                if cleaned_base == src_48k_tmp
                else "highpass=f=70,afftdn=nf=-25,silenceremove=start_periods=1:start_silence=0.1:start_threshold=-45dB:stop_periods=-1:stop_silence=0.25:stop_threshold=-45dB"
            )
            try:
                run_ffmpeg(
                    ["ffmpeg", "-y", "-i", str(cleaned_base), "-af", af_chain, "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(src_clean_tmp)],
                    err_prefix="VC preclean filter failed",
                )
                if src_clean_tmp.is_file() and probe_duration(src_clean_tmp) >= 0.2:
                    vc_input = src_clean_tmp
            except Exception as exc:
                logger.warning("VC preclean trim skipped: %s", exc)

        run_ffmpeg(
            ["ffmpeg", "-y", "-i", str(ref_src), "-t", "30", "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(ref_24k)],
            err_prefix="Failed to prepare VC target voice reference",
        )
        try:
            wav_bytes = addon_manager.run_voice_conversion(
                vc_input,
                ref_24k,
                speed=float(speed),
                num_inference_steps=int(num_inference_steps),
                seed=parsed_seed,
            )
        except RuntimeError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        out_wav.write_bytes(wav_bytes)
        normalize_wav_loudness(out_wav)
        _match_wav_rms(out_wav, vc_input, max_gain_db=9.0)
    except Exception:
        out_wav.unlink(missing_ok=True)
        if persisted_src_wav is not None:
            persisted_src_wav.unlink(missing_ok=True)
        raise
    finally:
        if raw_src_tmp is not None:
            raw_src_tmp.unlink(missing_ok=True)
        if persisted_src_wav is None:
            src_24k.unlink(missing_ok=True)
        src_clean_tmp.unlink(missing_ok=True)
        src_48k_tmp.unlink(missing_ok=True)
        ref_24k.unlink(missing_ok=True)

    elapsed_sec = round(time.monotonic() - t0, 2)
    audio_url = f"/workspace_audio/takes/{out_wav.name}"
    return {
        "ok": True,
        "audio": audio_url,
        "audio_url": audio_url,
        "duration": probe_duration(out_wav),
        "elapsed_sec": elapsed_sec,
        "source_audio_url": returned_src_url,
        "source_audio": returned_src_url,
        "target_voice": (target_voice_id or "").strip() or ref_label,
        "speed": round(float(speed), 2),
        "model": "cosyvoice3-vc",
    }


class DenoiseAudioReq(BaseModel):
    audio_url: str
    strength: Literal["standard", "strong"] = "standard"
    mode: Literal["auto", "voice_isolator", "ffmpeg_only"] = "auto"
    language_code: str = "zh-CN"
    re_transcribe: bool = False
    asr_engine: str = "auto"


@app.post("/api/audio/denoise")
def api_audio_denoise(req: DenoiseAudioReq):
    """Non-destructively denoise audio via audio.cpp Voice Isolator (48kHz) when installed, with FFmpeg fallback."""
    src = resolve_local_audio(req.audio_url)
    use_vi = req.mode != "ffmpeg_only" and addon_manager.is_installed("voice_isolator")
    if req.mode == "voice_isolator" and not addon_manager.is_installed("voice_isolator"):
        raise HTTPException(
            status_code=400,
            detail="尚未安装 Voice Isolator 48kHz 降噪模型，请前往「引擎与设置 -> 语音与模型」下载安装。",
        )

    engine = "ffmpeg"
    method = ""
    fallback_note = ""
    dst = VOICES_DIR / f"clean_{req.strength}_{uuid.uuid4().hex[:8]}.wav"

    if use_vi:
        tmp_48k = VOICES_DIR / f".vi_in_{uuid.uuid4().hex[:8]}.wav"
        try:
            run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(src), "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", str(tmp_48k)],
                err_prefix="Failed to prepare 48kHz audio for Voice Isolator",
            )
            isolated_wav = addon_manager.run_voice_isolation(tmp_48k)
            dst = VOICES_DIR / f"clean_vi_{uuid.uuid4().hex[:8]}.wav"
            dst.write_bytes(isolated_wav)
            normalize_wav_loudness(dst)
            engine = "voice_isolator"
            method = "Voice Isolator 48kHz 神经人声分离"
        except Exception as exc:
            dst.unlink(missing_ok=True)
            if req.mode == "voice_isolator":
                raise HTTPException(status_code=503, detail=f"Voice Isolator 降噪失败：{exc}") from exc
            fallback_note = f"Voice Isolator 运行异常（{_format_exc_detail(exc)[:100]}），已回退 FFmpeg 降噪。"
            logger.warning("Voice Isolator failed in auto mode; falling back to FFmpeg: %s", exc)
            dst = VOICES_DIR / f"clean_{req.strength}_{uuid.uuid4().hex[:8]}.wav"
            method = denoise_wav_file(src, dst, req.strength)
            engine = "ffmpeg"
        finally:
            tmp_48k.unlink(missing_ok=True)
    else:
        method = denoise_wav_file(src, dst, req.strength)
        engine = "ffmpeg"

    resolved_ref = ""
    used_asr = ""
    asr_warning = fallback_note
    if req.re_transcribe:
        try:
            segs, used_asr, trans_warn = transcribe_audio_with_warning(
                dst, req.language_code, req.asr_engine or "auto"
            )
            resolved_ref = " ".join(s["text"].strip() for s in segs if s.get("text")).strip()
            if trans_warn:
                asr_warning = f"{asr_warning} {trans_warn}".strip()
        except Exception as exc:
            err_txt = _format_exc_detail(exc)
            asr_warning = f"{asr_warning} {err_txt}".strip()
            logger.warning("Denoise re-transcribe failed: %s", exc)

    return {
        "ok": True,
        "orig_audio": req.audio_url,
        "clean_audio": f"/workspace_audio/voices/{dst.name}",
        "strength": req.strength,
        "engine": engine,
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
    inferred_gender = addon_manager.infer_voice_gender_from_wav(ref_wav)
    return {
        "ok": True,
        "ref_audio": f"/workspace_audio/voices/{ref_wav.name}",
        "ref_text": resolved_ref,
        "duration": round(actual_dur, 2),
        "original_duration": round(orig_dur, 2) if orig_dur > 0 else round(actual_dur, 2),
        "trimmed": trimmed,
        "max_duration": BREEZE_MAX_REF_SEC,
        "inferred_gender": inferred_gender,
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
    duration: float = Field(default=8.0, ge=1.0, le=380.0)
    steps: int = Field(default=12, ge=4, le=32)
    cfg_scale: float = Field(default=2.5, ge=1.0, le=7.0)
    seed: Optional[int] = Field(default=None, ge=0, le=2147483647)
    track_type: Literal["sfx", "music", "instrument"] = "sfx"
    auto_translate: bool = False
    normalize: bool = True
    loop_crossfade: bool = False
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
    provider = str(cfg.get("provider") or "gemini").strip()
    has_key = bool(_resolve_gemini_llm_key(cfg.get("api_key")))
    has_local_llm = local_llm_manager.is_installed()
    if provider == "local_llm" and not has_local_llm:
        return (
            cleaned,
            False,
            "尚未下载内置离线 Qwen3.5-4B，已直接使用中文原文生成",
        )
    if provider == "gemini" and not has_key and not has_local_llm:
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
    did_crossfade = False
    if req.loop_crossfade and out_wav.is_file():
        did_crossfade = _apply_loop_crossfade_wav(out_wav, fade_ms=200)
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
        "loop_crossfade": did_crossfade,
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
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">'
    '<rect width="64" height="64" rx="16" fill="#0E1118"/>'
    "<path d='M14 33.5C25.5 33.5 27.5 18.2 42.5 18.2' stroke='#F59E0B' stroke-width='4.6' stroke-linecap='round'/>"
    "<path d='M14 39.5C28 39.5 30.8 24.2 49.5 24.2' stroke='#F97316' stroke-width='4.6' stroke-linecap='round'/>"
    "<path d='M21 45.5C34 45.5 36.5 30.2 49.5 30.2' stroke='#FB7144' stroke-width='4.6' stroke-linecap='round'/>"
    "<path d='M20.8 39.2C25.6 38.2 28.6 33.2 31.8 29' stroke='#F8FAFC' stroke-width='2.4' stroke-linecap='round'/>"
    "<circle cx='34.8' cy='26.4' r='1.6' fill='#F8FAFC'/>"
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
    elif ext == ".png":
        media_type = "image/png"
    else:
        media_type, _ = mimetypes.guess_type(str(target))
    return FileResponse(target, media_type=media_type)


app.mount("/demo_audio", StaticFiles(directory=str(DEMO_DIR)), name="demo_audio")
app.mount("/workspace_audio/takes", StaticFiles(directory=str(TAKES_DIR)), name="workspace_takes")
app.mount("/workspace_audio/voices", StaticFiles(directory=str(VOICES_DIR)), name="workspace_voices")
app.mount("/workspace_audio/adr", StaticFiles(directory=str(ADR_DIR)), name="workspace_adr")
app.mount("/workspace_audio/sfx", StaticFiles(directory=str(SFX_DIR)), name="workspace_sfx")
app.mount("/workspace_audio/songs", StaticFiles(directory=str(SONGS_DIR)), name="workspace_songs")
app.mount("/workspace_audio/covers", StaticFiles(directory=str(COVERS_DIR)), name="workspace_covers")
app.mount("/workspace_audio/vc", StaticFiles(directory=str(VC_DIR)), name="workspace_vc")


if __name__ == "__main__":
    import multiprocessing

    multiprocessing.freeze_support()
    _host = os.environ.get("HOST", "127.0.0.1").strip() or "127.0.0.1"
    _port = int(os.environ.get("PORT", "8788") or "8788")
    uvicorn.run(app, host=_host, port=_port)
