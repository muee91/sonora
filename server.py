import asyncio
import array
import base64
from contextlib import asynccontextmanager
import hashlib
import inspect
import io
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
import socket
import sqlite3
import struct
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

import flash_native
import song_projects
import media_assets
from song_dispatch import songs as song_dispatch
from fastapi import Body, FastAPI, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.params import Param as _FastAPIParam
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, model_validator
from pydantic.fields import FieldInfo as _PydanticFieldInfo
try:
    from pydantic_core import PydanticUndefined as _PydanticUndefined
except Exception:  # pragma: no cover
    _PydanticUndefined = ...
from starlette.background import BackgroundTask
import uvicorn

from audiocpp_addons import (
    ACE_STEP_ADDON_IDS, FLASH_ADDON_IDS, SONG_MODEL_IDS, SONG_REGISTRY, STUDIO_ADDONS,
    AudioCppAddonManager, group_qwen3_words_to_segments,
)
from breeze_engine import BreezeTTSManager, adapt_text_for_breeze
import cloud_media
from download_mirrors import get_download_source
from local_llm_engine import LocalLlmManager
from paths_config import (
    TRANSIENT_SKIP_NAMES,
    calc_dir_usage,
    copy_directory_verified,
    disk_free_bytes,
    ensure_non_overlapping,
    open_directory_in_os,
    pick_directory_dialog,
    reveal_file_in_os,
    resolve_runtime_dir,
    resolve_storage_paths,
    save_paths_config,
    unique_export_path,
    validate_directory_target,
)
from remote_control import (
    RemoteControlManager,
    ServerBackendBridge,
    register_desktop_remote_routes,
)
from sfx_engine import SfxEngineManager, is_apple_silicon as _sfx_is_apple_silicon

ALL_SONG_MODEL_IDS: Tuple[str, ...] = tuple(
    dict.fromkeys((*SONG_MODEL_IDS, *FLASH_ADDON_IDS, "ace_music_f16", "yue2", "mulacover", "heartmula"))
)

logger = logging.getLogger("sonora")

for _ca_var in ("SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE", "GRPC_DEFAULT_SSL_ROOTS_FILE_PATH"):
    _ca_val = os.environ.get(_ca_var, "").strip()
    if _ca_val and not Path(_ca_val).is_file():
        os.environ.pop(_ca_var, None)

IS_FROZEN = bool(getattr(sys, "frozen", False))


# A packaged OpenSSL may point at a CA file that exists only on the build Mac.
if IS_FROZEN and sys.platform == "darwin" and Path("/etc/ssl/cert.pem").is_file():
    os.environ.setdefault("SSL_CERT_FILE", "/etc/ssl/cert.pem")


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
MAX_UPLOAD_AUDIO_BYTES = 300 * 1024 * 1024
MAX_UPLOAD_VIDEO_BYTES = 500 * 1024 * 1024
_UPDATE_CHECK_TTL_SEC = 600.0
_UPDATE_CACHE_LOCK = threading.Lock()
_UPDATE_CACHE: Optional[Tuple[float, dict]] = None
_UPDATE_LOCK = threading.Lock()
_STORAGE_MIGRATION_LOCK = threading.Lock()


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
_RAW_GITHUB_REPO = (os.environ.get("SONORA_GITHUB_REPO", "muee91/sonora").strip() or "muee91/sonora").strip("/")
GITHUB_REPO = (
    _RAW_GITHUB_REPO
    if re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", _RAW_GITHUB_REPO)
    else "muee91/sonora"
)
# Per-process identity for desktop shells (Swift/WKWebView shell + Tauri): lets a freshly
# launched app tell its own sidecar / a live sibling app apart from a stale orphan backend
# left behind by a previous launcher before deciding whether to adopt or replace it.
SERVER_INSTANCE_ID = uuid.uuid4().hex


def _current_launcher_pid() -> int:
    try:
        pid = int(str(os.environ.get("SONORA_LAUNCHER_PID", "")).strip() or "0")
        return pid if pid > 0 else 0
    except (TypeError, ValueError):
        return 0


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
    if sys.platform != "win32":
        try:
            mode = target.stat().st_mode & 0o777
            if mode & 0o077:
                os.chmod(target, 0o600)
                logger.warning("Tightened %s permissions from %o to 600 (may hold API keys).", target, mode)
        except OSError:
            pass
    try:
        for raw_line in target.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = _unescape_dotenv_value(v)
            if k and not os.environ.get(k):
                os.environ[k] = v
    except OSError as exc:
        logger.warning("Failed to read .env file %s: %s", target, exc)


def _mask_secret(val: str) -> str:
    s = (val or "").strip()
    if not s:
        return ""
    if len(s) <= 4:
        return "••••"
    return f"••••••••{s[-4:]}"


def _unescape_dotenv_value(raw: str) -> str:
    s = raw.strip()
    if len(s) >= 2 and s[0] == '"' and s[-1] == '"':
        inner = s[1:-1]
        return inner.replace('\\"', '"').replace("\\\\", "\\")
    if len(s) >= 2 and s[0] == "'" and s[-1] == "'":
        return s[1:-1]
    return s


def _write_dotenv_key(key_name: str, value: str, env_path: Optional[Path] = None) -> None:
    """Atomically persist or remove a single key in local .env with 0600 permissions."""
    if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", key_name or ""):
        raise ValueError(f"Invalid .env key name: {key_name!r}")
    if any(ch in value for ch in ("\r", "\n", "\x00")):
        raise ValueError("Environment value must not contain CR/LF/NUL characters.")
    escaped_val = value.replace("\\", "\\\\").replace('"', '\\"')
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
                    out_lines.append(f'{key_name}="{escaped_val}"')
                replaced = True
            else:
                out_lines.append(line)
        if value and not replaced:
            out_lines.append(f'{key_name}="{escaped_val}"')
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

RUNTIME_DIR: Path = resolve_runtime_dir()
RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
_PATH_STATE = resolve_storage_paths(config_dir=DATA_DIR, is_frozen=IS_FROZEN)
PATHS_CONFIG_FILE: Path = _PATH_STATE["paths_file"]
MODELS_DIR: Path = _PATH_STATE["models_dir"]
LORAS_DIR: Path = MODELS_DIR / "loras"
_INITIAL_LORAS_DIR: Path = LORAS_DIR
WORK_DIR: Path = _PATH_STATE["workspace_dir"]
USER_EXPORT_DIR: Path = _PATH_STATE["export_dir"]
AUTO_SAVE_EXPORT: bool = bool(_PATH_STATE["auto_save_to_export_dir"])

DEMO_DIR = APP_BUNDLE_DIR / "demo_audio"
TAKES_DIR = WORK_DIR / "takes"
VOICES_DIR = WORK_DIR / "voices"
EXPORTS_DIR = RUNTIME_DIR / "exports_tmp"
ADR_DIR = WORK_DIR / "adr"
SFX_DIR = WORK_DIR / "sfx"
SONGS_DIR = WORK_DIR / "songs"
COVERS_DIR = WORK_DIR / "covers"
ARTWORK_DIR = WORK_DIR / "artwork"
VC_DIR = WORK_DIR / "vc"
STUDIO_STATE_FILE = RUNTIME_DIR / "studio_state.json"
VOICE_LIBRARY_FILE = WORK_DIR / "voice_library.json"
VOICE_LIBRARY_MAX = 200
_VOICE_LIBRARY_LOCK = threading.Lock()
# Soft-delete bin for workspace audio cleanup: orphans are moved here (never unlinked
# immediately) and purged only after the retention window, so a misclassification can
# always be undone without relying on OS Trash / backups.
WORKSPACE_TRASH_DIR = RUNTIME_DIR / "workspace_trash"
WORKSPACE_TRASH_RETENTION_SEC = 7 * 24 * 3600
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
DENOISE_MODEL_PATH = MODELS_DIR / "denoise" / "rnnoise.rnnn"

WORK_DIR.mkdir(parents=True, exist_ok=True)
(WORK_DIR / "assets").mkdir(exist_ok=True)
EXPORTS_DIR.mkdir(parents=True, exist_ok=True)

breeze_manager = BreezeTTSManager(DATA_DIR, RUNTIME_DIR / "breeze", models_dir=MODELS_DIR)
sfx_manager = SfxEngineManager(
    DATA_DIR,
    RUNTIME_DIR / "sfx_engine",
    bundle_dir=APP_BUNDLE_DIR,
    models_dir=MODELS_DIR,
    sfx_out_dir=SFX_DIR,
)
addon_manager = AudioCppAddonManager(
    DATA_DIR,
    RUNTIME_DIR / "audiocpp_addons",
    breeze_manager=breeze_manager,
    models_dir=MODELS_DIR,
)
local_llm_manager = LocalLlmManager(DATA_DIR, RUNTIME_DIR / "llm", models_dir=MODELS_DIR)
sfx_manager.set_addon_manager(addon_manager)
breeze_manager.set_pre_upgrade_hook(addon_manager.shutdown)

_BEAT_TRACKER_LOCK = threading.Lock()
beat_tracker_manager: Any = None


def _instantiate_beat_tracker(mod: Any) -> Any:
    cls = getattr(mod, "BeatTrackerManager", None)
    if cls is None:
        return None
    for call in (
        lambda: cls(DATA_DIR, RUNTIME_DIR / "beat_tracker", models_dir=MODELS_DIR),
        lambda: cls(DATA_DIR, RUNTIME_DIR / "beat_tracker"),
        lambda: cls(models_dir=MODELS_DIR),
        lambda: cls(),
    ):
        try:
            return call()
        except TypeError:
            continue
    return None


def _get_beat_tracker_manager() -> Any:
    global beat_tracker_manager
    if beat_tracker_manager is not None:
        return beat_tracker_manager
    with _BEAT_TRACKER_LOCK:
        if beat_tracker_manager is not None:
            return beat_tracker_manager
        try:
            import beat_tracker as _bt_mod

            beat_tracker_manager = _instantiate_beat_tracker(_bt_mod)
        except Exception as exc:
            logger.debug("beat_tracker unavailable: %s", exc)
            return None
        return beat_tracker_manager


def _addon_installed(addon_id: str) -> bool:
    try:
        return bool(addon_manager.is_installed(addon_id))
    except Exception:
        return False


def _unwrap_form(val: Any, default: Any = None) -> Any:
    """Safely resolve FastAPI Form/File/Query/FieldInfo default descriptors when endpoints are invoked directly in Python."""
    if isinstance(val, (_FastAPIParam, _PydanticFieldInfo)) or (
        hasattr(val, "default") and type(val).__module__.startswith(("fastapi", "pydantic"))
    ):
        inner = val.default
        if inner is ... or inner is _PydanticUndefined or inner is None:
            return default
        return inner
    return default if val is None else val


_LORA_ALLOWED_SUFFIXES = frozenset({".safetensors", ".gguf"})
_LORA_FAMILY_ALIASES: Dict[str, str] = {
    "fish-s2-pro": "fish_s2",
    "fish_s2_pro": "fish_s2",
    "fish_s2_pro_bf16": "fish_s2",
    "fish_audio": "fish_s2",
    "fish": "fish_s2",
    "cosyvoice3-tts": "cosyvoice3",
    "cosyvoice3_vc": "cosyvoice3",
    "cosyvoice3-vc": "cosyvoice3",
    "qwen3-asr": "qwen3_asr",
    "qwen3_asr_1_7b": "qwen3_asr",
    "ace-step": "ace_step",
    "ace-music": "ace_music",
    "ace_music_f16": "ace_music",
    "ace_music_q4": "ace_music",
    "voxcpm2": "voxcpm2",
    "yue2": "yue2",
}


def _effective_loras_dir() -> Path:
    if LORAS_DIR != _INITIAL_LORAS_DIR:
        return LORAS_DIR
    return MODELS_DIR / "loras"


def _allowed_lora_roots() -> List[Path]:
    roots: List[Path] = []
    for cand in (_effective_loras_dir(), MODELS_DIR / "loras", MODELS_DIR):
        try:
            r = Path(cand).expanduser().resolve()
        except OSError:
            continue
        if r not in roots:
            roots.append(r)
    return roots


def _normalize_lora_family(family: Optional[str]) -> str:
    raw = re.sub(r"[\s]+", "_", (family or "").strip().lower())
    if not raw:
        return ""
    return _LORA_FAMILY_ALIASES.get(raw, raw)


def _resolve_safe_lora_path(raw_path: Optional[str]) -> Optional[str]:
    """Validate & resolve a LoRA adapter path strictly inside managed MODELS_DIR / LORAS_DIR."""
    txt = str(raw_path or "").strip()
    if not txt:
        return None
    if "\x00" in txt:
        raise HTTPException(status_code=400, detail="LoRA 路径包含非法字符。")
    raw_p = Path(txt).expanduser()
    if ".." in raw_p.parts:
        raise HTTPException(status_code=400, detail="LoRA 路径不允许包含上级目录跳转（..）。")
    allowed = _allowed_lora_roots()
    if raw_p.is_absolute():
        candidates = [raw_p]
    else:
        candidates = [root / raw_p for root in allowed]
    resolved: Optional[Path] = None
    for cand in candidates:
        try:
            r = cand.resolve(strict=False)
        except OSError:
            continue
        if any(r.is_relative_to(root) and r != root for root in allowed):
            if r.exists():
                resolved = r
                break
            if resolved is None:
                resolved = r
    if resolved is None:
        raise HTTPException(
            status_code=400,
            detail="LoRA 路径必须位于受管模型目录（MODELS_DIR / loras）内，已拒绝越界读取。",
        )
    if not any(resolved.is_relative_to(root) and resolved != root for root in allowed):
        raise HTTPException(
            status_code=400,
            detail="LoRA 路径必须位于受管模型目录（MODELS_DIR / loras）内，已拒绝越界读取。",
        )
    if not resolved.exists():
        raise HTTPException(status_code=400, detail=f"找不到指定的 LoRA 文件：{txt}")
    if resolved.is_dir():
        files = sorted(
            p for p in resolved.iterdir()
            if p.is_file() and p.suffix.lower() in _LORA_ALLOWED_SUFFIXES
        )
        if len(files) != 1:
            raise HTTPException(
                status_code=400,
                detail="LoRA 目录中必须包含且仅包含一个 .safetensors 或 .gguf 权重文件。",
            )
        resolved = files[0].resolve()
        if not any(resolved.is_relative_to(root) and resolved != root for root in allowed):
            raise HTTPException(status_code=400, detail="LoRA 目录内文件越界，已拒绝读取。")
    if not resolved.is_file() or resolved.suffix.lower() not in _LORA_ALLOWED_SUFFIXES:
        raise HTTPException(status_code=400, detail="LoRA 必须是受管模型目录内的 .safetensors 或 .gguf 文件。")
    return str(resolved)


def _discover_local_loras(family: str = "") -> List[Dict[str, Any]]:
    """Scan managed LORAS_DIR (and family subfolders) for .safetensors/.gguf LoRA files."""
    loras_root = _effective_loras_dir().resolve()
    if not loras_root.is_dir():
        return []
    wanted = _normalize_lora_family(family)
    items: List[Dict[str, Any]] = []
    for dirpath, dirnames, filenames in os.walk(loras_root, followlinks=False):
        dp = Path(dirpath)
        try:
            rel_parts = dp.resolve().relative_to(loras_root).parts
        except ValueError:
            dirnames[:] = []
            continue
        # Cap traversal depth and prune hidden folders.
        dirnames[:] = sorted(d for d in dirnames if not d.startswith("."))
        if len(rel_parts) >= 3:
            dirnames[:] = []
        raw_family = rel_parts[0] if rel_parts else "general"
        norm_family = _normalize_lora_family(raw_family)
        if wanted and norm_family != wanted:
            continue
        for fname in sorted(filenames):
            if fname.startswith("."):
                continue
            fp = dp / fname
            if fp.suffix.lower() not in _LORA_ALLOWED_SUFFIXES:
                continue
            try:
                resolved = fp.resolve(strict=True)
                if not resolved.is_relative_to(loras_root) or not resolved.is_file():
                    continue
                size_mb = round(resolved.stat().st_size / (1024 * 1024), 2)
            except OSError:
                continue
            display_name = (
                resolved.parent.name
                if resolved.name in ("adapter_model.safetensors", "pytorch_lora_weights.safetensors")
                else resolved.stem
            )
            items.append({
                "name": display_name,
                "path": str(resolved),
                "family": raw_family,
                "size_mb": size_mb,
            })
    items.sort(key=lambda it: (str(it["family"]).lower(), str(it["name"]).lower()))
    return items


def _parse_and_validate_lyric_segments(
    raw_segments: Any,
    *,
    offset_sec: float = 0.0,
    max_duration_sec: Optional[float] = None,
) -> Optional[List[Dict[str, Any]]]:
    """Safely parse & normalize YingMusic-Singer+ TranscriptAlignment segments ({start_sec, end_sec, text, line})."""
    if raw_segments is None:
        return None
    if isinstance(raw_segments, str):
        stripped = raw_segments.strip()
        if not stripped:
            return None
        try:
            parsed = json.loads(stripped)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"lyric_segments_json JSON 解析失败：{exc}") from exc
    else:
        parsed = raw_segments
    if not isinstance(parsed, list):
        raise HTTPException(status_code=400, detail="lyric_segments 必须为包含 {start_sec, end_sec, text} 的数组。")
    if len(parsed) > 500:
        raise HTTPException(status_code=400, detail="lyric_segments 条目数不能超过 500。")
    out: List[Dict[str, Any]] = []
    for idx, item in enumerate(parsed):
        if not isinstance(item, dict):
            raise HTTPException(status_code=400, detail=f"lyric_segments[{idx}] 必须为对象。")
        raw_s = item.get("start_sec") if "start_sec" in item else item.get("start")
        raw_e = item.get("end_sec") if "end_sec" in item else item.get("end")
        try:
            s_val = float(raw_s)
            e_val = float(raw_e)
        except (TypeError, ValueError) as exc:
            raise HTTPException(status_code=400, detail=f"lyric_segments[{idx}] 缺少有效的 start_sec / end_sec。") from exc
        if not (math.isfinite(s_val) and math.isfinite(e_val)) or s_val < 0.0 or e_val <= s_val:
            raise HTTPException(
                status_code=400,
                detail=f"lyric_segments[{idx}] 时间区间无效（需满足 0 <= start_sec < end_sec）。",
            )
        text_val = str(item.get("text") if item.get("text") is not None else item.get("line") or "").strip()
        line_val = str(item.get("line") if item.get("line") is not None else text_val).strip()
        if not text_val:
            continue
        adj_s = s_val - float(offset_sec or 0.0)
        adj_e = e_val - float(offset_sec or 0.0)
        if max_duration_sec is not None and max_duration_sec > 0:
            adj_s = max(0.0, min(adj_s, max_duration_sec))
            adj_e = max(0.0, min(adj_e, max_duration_sec))
        else:
            adj_s = max(0.0, adj_s)
            adj_e = max(0.0, adj_e)
        if adj_e <= adj_s + 0.01:
            continue
        out.append({
            "start_sec": round(adj_s, 4),
            "end_sec": round(adj_e, 4),
            "text": text_val[:600],
            "line": (line_val or text_val)[:600],
        })
    return out or None


_ALLOWED_PRECLEAN_ENGINES = frozenset({"voice_isolator", "mossformer2_se_48k", "mossformer2_sr_48k"})


def _preclean_ref_wav_inplace(
    wav_path: Path,
    denoise_engine: str,
    *,
    target_sr: int = 24000,
    strict_mossformer: bool = True,
) -> str:
    """Apply Voice Isolator or MossFormer2 SE/SR 48K pre-clean in-place on a reference WAV."""
    eff_engine = (denoise_engine or "voice_isolator").strip().lower()
    if eff_engine not in _ALLOWED_PRECLEAN_ENGINES:
        raise HTTPException(
            status_code=400,
            detail=f"不支持的预清理降噪引擎：{eff_engine}（仅支持 voice_isolator / mossformer2_se_48k / mossformer2_sr_48k）。",
        )
    uid = uuid.uuid4().hex[:8]
    tmp_48k = wav_path.with_name(f".preclean_48k_{uid}.wav")
    tmp_out = wav_path.with_name(f".preclean_out_{uid}.wav")
    try:
        if eff_engine in ("mossformer2_se_48k", "mossformer2_sr_48k"):
            is_sr = eff_engine == "mossformer2_sr_48k"
            if not _addon_installed(eff_engine) or not hasattr(addon_manager, "run_mossformer2_enhance"):
                if strict_mossformer:
                    label = "MossFormer2 SR 48K 超分修复" if is_sr else "MossFormer2 SE 48K 降噪去混响"
                    raise HTTPException(
                        status_code=400,
                        detail=f"尚未安装 {label}模型，请前往「引擎与设置 → 引擎与模型」下载安装。",
                    )
                denoise_wav_file(wav_path, tmp_out, "standard")
                os.replace(tmp_out, wav_path)
                return "ffmpeg"
            run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(wav_path), "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", str(tmp_48k)],
                err_prefix=f"Failed to prepare 48kHz audio for {eff_engine}",
            )
            enhanced_bytes = _call_with_supported_kwargs(
                addon_manager.run_mossformer2_enhance,
                source_wav=tmp_48k,
                super_res=is_sr,
                timeout=180,
            )
            tmp_48k.write_bytes(enhanced_bytes)
            run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(tmp_48k), "-ar", str(target_sr), "-ac", "1", "-c:a", "pcm_s16le", str(tmp_out)],
                err_prefix=f"Failed to resample {eff_engine} pre-clean output",
            )
            os.replace(tmp_out, wav_path)
            return eff_engine

        if _addon_installed("voice_isolator"):
            run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(wav_path), "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", str(tmp_48k)],
                err_prefix="Failed to prepare 48kHz audio for Voice Isolator pre-clean",
            )
            iso_bytes = addon_manager.run_voice_isolation(tmp_48k)
            tmp_48k.write_bytes(iso_bytes)
            run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(tmp_48k), "-ar", str(target_sr), "-ac", "1", "-c:a", "pcm_s16le", str(tmp_out)],
                err_prefix="Failed to resample Voice Isolator pre-clean output",
            )
            os.replace(tmp_out, wav_path)
            return "voice_isolator"

        denoise_wav_file(wav_path, tmp_out, "standard")
        os.replace(tmp_out, wav_path)
        return "ffmpeg"
    finally:
        tmp_48k.unlink(missing_ok=True)
        tmp_out.unlink(missing_ok=True)


def _has_espeakng_loader() -> bool:
    try:
        import espeakng_loader  # type: ignore[import-not-found]

        lib_p = Path(espeakng_loader.get_library_path())
        data_p = Path(espeakng_loader.get_data_path())
        return lib_p.is_file() and data_p.name == "espeak-ng-data" and (data_p / "phontab").is_file()
    except Exception:
        return False


_ACE_PREVIEW_LOCK = threading.Lock()
_ACE_PREVIEW_STATE: Dict[str, Any] = {
    "active": False,
    "seconds": 0.0,
    "sample_rate": 48000,
    "channels": 2,
    "bytes_written": 0,
    "job_id": "",
}


def _ace_preview_pcm_path() -> Path:
    return SONGS_DIR / ".live_preview.pcm"


def _reset_ace_live_preview(active: bool, job_id: str = "") -> None:
    with _ACE_PREVIEW_LOCK:
        pcm_path = _ace_preview_pcm_path()
        try:
            pcm_path.unlink(missing_ok=True)
        except OSError:
            pass
        _ACE_PREVIEW_STATE.update({
            "active": bool(active),
            "seconds": 0.0,
            "sample_rate": 48000,
            "channels": 2,
            "bytes_written": 0,
            "job_id": job_id if active else "",
        })


def _append_ace_live_preview(pcm: bytes, seconds: float) -> float:
    with _ACE_PREVIEW_LOCK:
        if pcm:
            pcm_path = _ace_preview_pcm_path()
            pcm_path.parent.mkdir(parents=True, exist_ok=True)
            with pcm_path.open("ab") as fh:
                fh.write(pcm)
            _ACE_PREVIEW_STATE["bytes_written"] = int(_ACE_PREVIEW_STATE.get("bytes_written") or 0) + len(pcm)
        sr = int(_ACE_PREVIEW_STATE.get("sample_rate") or 48000)
        ch = int(_ACE_PREVIEW_STATE.get("channels") or 2)
        byte_sec = _ACE_PREVIEW_STATE["bytes_written"] / float(max(1, sr * ch * 2))
        eff_sec = round(max(float(seconds or 0.0), byte_sec), 2)
        _ACE_PREVIEW_STATE["active"] = True
        _ACE_PREVIEW_STATE["seconds"] = eff_sec
        return eff_sec


def _enrich_addon_task_status(task: Any) -> Dict[str, Any]:
    out = dict(task) if isinstance(task, dict) else {}
    with _ACE_PREVIEW_LOCK:
        pv_active = bool(_ACE_PREVIEW_STATE.get("active"))
        pv_secs = float(_ACE_PREVIEW_STATE.get("seconds") or 0.0)
        pv_bytes = int(_ACE_PREVIEW_STATE.get("bytes_written") or 0)
    if out.get("active") and pv_active and (pv_bytes > 0 or pv_secs > 0.0):
        out["preview_url"] = "/api/music/song/stream-preview"
        out["preview_seconds"] = round(pv_secs, 2)
    return out


def _build_pcm_wav_header(data_len: int, sample_rate: int, channels: int, bits_per_sample: int = 16) -> bytes:
    byte_rate = sample_rate * channels * (bits_per_sample // 8)
    block_align = channels * (bits_per_sample // 8)
    return struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF",
        36 + data_len,
        b"WAVE",
        b"fmt ",
        16,
        1,
        channels,
        sample_rate,
        byte_rate,
        block_align,
        bits_per_sample,
        b"data",
        data_len,
    )

_SLOT_EVICT_LOCK = threading.Lock()
_HEAVY_ACTIVITY_SLOTS = Literal["breeze", "addons", "sfx", "flash", "local_llm"]
_LAST_HEAVY_ACTIVITY: Dict[str, float] = {
    "flash": time.monotonic(),
    "breeze": time.monotonic(),
    "addons": time.monotonic(),
    "sfx": time.monotonic(),
    "local_llm": time.monotonic(),
}
# Post-completion grace window (seconds) so engines aren't evicted immediately after a job finishes.
_IDLE_POST_FINISH_GRACE_SEC = 120.0
_IDLE_REAPER_STARTED = False
_IDLE_UNLOAD_ALLOWED = (0, 5, 10, 30)


def _auto_evict_enabled() -> bool:
    raw = os.environ.get("SONORA_AUTO_EVICT_IDLE", "1").strip().lower()
    return raw not in ("0", "false", "no", "off")


def _idle_unload_minutes() -> int:
    raw = os.environ.get("SONORA_IDLE_UNLOAD_MINUTES", "10").strip()
    try:
        val = int(raw)
    except ValueError:
        return 10
    return val if val in _IDLE_UNLOAD_ALLOWED else 10


def _touch_heavy_activity(slot: _HEAVY_ACTIVITY_SLOTS) -> None:
    _LAST_HEAVY_ACTIVITY[slot] = time.monotonic()


def _release_inactive_engines(*, keep=None, stale_before=None) -> List[str]:
    """One busy/eviction policy for engine switches and the idle reaper."""
    released = []
    managers = {
        "flash": flash_native.worker,
        "breeze": breeze_manager,
        "addons": addon_manager,
        "sfx": sfx_manager,
        "local_llm": local_llm_manager,
    }
    if not _SLOT_EVICT_LOCK.acquire(timeout=1.0 if keep is None else 2.0):
        return []
    try:
        now = time.monotonic()
        for slot, manager in managers.items():
            if slot == keep:
                continue
            # Local LLM is small and runs alongside audio engines during interactive work;
            # only the idle reaper (stale_before is not None) auto-unloads it.
            if slot == "local_llm" and stale_before is None:
                continue
            last_act = _LAST_HEAVY_ACTIVITY.get(slot, float("inf"))
            if stale_before is not None:
                if last_act > stale_before:
                    continue
                if slot != "flash" and (now - last_act) < _IDLE_POST_FINISH_GRACE_SEC:
                    continue
            try:
                if slot == "flash":
                    if not manager.running():
                        continue
                    # Do not race a Native launch/session submission. release()
                    # also checks queued, paused and disconnected sessions.
                    with song_dispatch.eviction():
                        manager.release(idle_grace_sec=_IDLE_POST_FINISH_GRACE_SEC if stale_before is not None else 0.0)
                elif slot == "local_llm":
                    if not manager.is_running():
                        continue
                    if manager.is_busy():
                        if stale_before is not None:
                            _touch_heavy_activity("local_llm")
                        continue
                    manager.unload()
                else:
                    loaded = manager.is_heavy_model_loaded() if slot == "addons" else manager.is_running()
                    if not loaded:
                        continue
                    if manager.is_busy():
                        if stale_before is not None:
                            _touch_heavy_activity(slot)
                        continue
                    result = manager.unload(force=False)
                    if isinstance(result, dict) and result.get("skipped_busy"):
                        continue
                released.append(slot)
            except HTTPException as exc:
                if slot == "flash" and stale_before is not None and exc.status_code == 409:
                    _touch_heavy_activity("flash")
                logger.debug("Retained %s: %s", slot, exc.detail)
            except Exception as exc:
                logger.warning("Unload %s skipped: %s", slot, exc)
    finally:
        _SLOT_EVICT_LOCK.release()
    return released


def _run_idle_unload_sweep(now: Optional[float] = None) -> List[str]:
    idle_min = _idle_unload_minutes()
    if idle_min <= 0:
        return []
    ts = time.monotonic() if now is None else now
    unloaded = _release_inactive_engines(stale_before=ts - idle_min * 60.0)
    if unloaded:
        logger.info("Idle auto-unloaded heavy engines after %dm: %s", idle_min, ", ".join(unloaded))
    return unloaded


def _start_idle_reaper_thread() -> None:
    global _IDLE_REAPER_STARTED
    if _IDLE_REAPER_STARTED:
        return
    _IDLE_REAPER_STARTED = True

    def _loop() -> None:
        while True:
            time.sleep(30.0)
            try:
                _run_idle_unload_sweep()
            except Exception as exc:
                logger.warning("Idle reaper tick failed: %s", exc)

    t = threading.Thread(target=_loop, name="sonora-idle-reaper", daemon=True)
    t.start()


def _activate_heavy_audio_slot(target_slot: Literal["breeze", "addons", "sfx", "flash"]) -> None:
    """Enforce single-slot memory eviction across idle heavy local audio engines without deadlocking or killing active jobs."""
    _touch_heavy_activity(target_slot)
    if _auto_evict_enabled():
        _release_inactive_engines(keep=target_slot)


def _addon_cancel_scoped(fn, *task_types: str):
    """Run fn inside an audio.cpp request cancel scope (keeps cancels fired during pre-lock prep)."""

    def _run():
        with addon_manager.task_cancel_scope(*task_types):
            return fn()

    return _run


breeze_manager.set_before_start_hook(lambda: _activate_heavy_audio_slot("breeze"))
addon_manager.set_before_start_hook(lambda: _activate_heavy_audio_slot("addons"))
sfx_manager.set_before_start_hook(lambda: _activate_heavy_audio_slot("sfx"))
_start_idle_reaper_thread()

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
            raise HTTPException(status_code=413, detail=f"上传的音频超过 {mb}MB 上限。")
        chunks.append(chunk)
    if total == 0:
        raise HTTPException(status_code=400, detail="上传的音频文件为空。")
    return b"".join(chunks)


def _stream_upload_to_file(
    upload: UploadFile, dest: Path, max_bytes: int = MAX_UPLOAD_VIDEO_BYTES
) -> int:
    """Stream an UploadFile directly to disk in 256KB chunks without buffering in RAM."""
    total = 0
    try:
        with open(dest, "wb") as fh:
            while True:
                chunk = upload.file.read(1024 * 256)
                if not chunk:
                    break
                total += len(chunk)
                if total > max_bytes:
                    mb = max_bytes // (1024 * 1024)
                    raise HTTPException(
                        status_code=413, detail=f"上传的文件超过 {mb}MB 上限。"
                    )
                fh.write(chunk)
    except Exception:
        dest.unlink(missing_ok=True)
        raise
    return total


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


FFMPEG_DEFAULT_TIMEOUT_SEC = 900


def run_ffmpeg(
    cmd: List[str],
    err_prefix: str = "FFmpeg failed",
    cwd: Optional[str] = None,
    timeout: Optional[float] = FFMPEG_DEFAULT_TIMEOUT_SEC,
) -> subprocess.CompletedProcess:
    """Run an FFmpeg/FFprobe subprocess with a hard timeout and surface stderr on failure."""
    real_cmd = _rewrite_media_cmd(cmd)
    try:
        return subprocess.run(
            real_cmd,
            check=True,
            capture_output=True,
            text=True,
            cwd=cwd,
            timeout=timeout,
            **_subprocess_kwargs(text=True),
        )
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=503,
            detail=f"{err_prefix}: 未找到 ffmpeg/ffprobe，请先安装 FFmpeg 并确保其在 PATH 中。",
        ) from exc
    except subprocess.TimeoutExpired as exc:
        logger.warning("ffmpeg timed out after %ss: %s", timeout, err_prefix)
        raise HTTPException(
            status_code=504,
            detail=f"{err_prefix}: ffmpeg 处理超时（>{timeout}s），已终止该任务。",
        ) from exc
    except subprocess.CalledProcessError as e:
        tail = (e.stderr or e.stdout or str(e)).strip()[-400:]
        low = tail.lower()
        if "rnnoise" in low or ".rnnn" in low:
            logger.warning("ffmpeg rnnoise model error (%s): %s", err_prefix, tail)
            raise HTTPException(
                status_code=500,
                detail="RNNoise 降噪模型文件缺失或无法读取，请改用标准降噪或在模型目录补齐 rnnoise.rnnn。",
            )
        if any(tok in low for tok in ("invalid data found", "does not contain any stream", "moov atom not found", "no such file or directory", "end of file")):
            logger.warning("ffmpeg failed (%s): %s", err_prefix, tail)
            raise HTTPException(
                status_code=422,
                detail="无法解析这个音频/视频文件：请确认文件没有损坏，或换成常见的 WAV / MP3 / M4A / MP4 格式后重试。",
            )
        raise HTTPException(status_code=422, detail=f"{err_prefix}: {tail[:200]}")


SPEECH_TARGET_LUFS = -14.0
SONG_TARGET_LUFS = -9.5
SONG_LIMIT_DB = -1.0
SONG_DEESS_FILTER = (
    "asplit=2[lo][hi];"
    "[lo]lowpass=f=5500:p=2,lowpass=f=5500:p=2[l];"
    "[hi]highpass=f=5500:p=2,highpass=f=5500:p=2,"
    "acompressor=threshold=-25dB:ratio=4:attack=10:release=85:knee=6[h];"
    "[l][h]amix=inputs=2:normalize=0"
)


def _measure_wav_loudness_metrics(
    wav_path: Path, target_lufs: float = SPEECH_TARGET_LUFS
) -> Optional[Tuple[float, Optional[float]]]:
    """Measure integrated loudness (LUFS) and true peak (dBTP) quickly via FFmpeg ebur128 (with loudnorm fallback)."""
    if not wav_path.is_file():
        return None
    ffmpeg_bin = _resolve_ffmpeg() or "ffmpeg"
    # Fast path: ebur128=peak=true is ~7x faster than loudnorm on long 24-bit stereo WAVs.
    try:
        fast = subprocess.run(
            [
                ffmpeg_bin, "-hide_banner", "-i", str(wav_path),
                "-af", "ebur128=peak=true",
                "-f", "null", "-",
            ],
            capture_output=True,
            text=True,
            timeout=120,
            **_subprocess_kwargs(text=True),
        )
        if fast.returncode == 0:
            err = fast.stderr or ""
            mi = re.search(r"Integrated loudness:\s*.*?I:\s*([-\d.]+)\s*LUFS", err, re.S)
            if mi:
                inp_i = float(mi.group(1))
                if math.isfinite(inp_i) and inp_i > -70.0:
                    inp_tp: Optional[float] = None
                    mt = re.search(r"True peak:\s*.*?Peak:\s*([-\d.]+)\s*dBFS", err, re.S)
                    if mt:
                        try:
                            raw_tp = float(mt.group(1))
                            if math.isfinite(raw_tp):
                                inp_tp = raw_tp
                        except ValueError:
                            inp_tp = None
                    return inp_i, inp_tp
    except FileNotFoundError:
        logger.warning("ffmpeg not found during loudness probe of %s", wav_path)
        return None
    except subprocess.TimeoutExpired:
        logger.warning("Loudness probe timed out for %s", wav_path.name)
        return None
    except (ValueError, TypeError):
        pass

    try:
        probe = subprocess.run(
            [
                ffmpeg_bin, "-hide_banner", "-i", str(wav_path),
                "-af", f"loudnorm=I={target_lufs}:TP=-1.5:LRA=11:print_format=json",
                "-f", "null", "-",
            ],
            capture_output=True,
            text=True,
            timeout=120,
            **_subprocess_kwargs(text=True),
        )
    except FileNotFoundError:
        logger.warning("ffmpeg not found during loudness probe of %s", wav_path)
        return None
    except subprocess.TimeoutExpired:
        logger.warning("Loudness probe timed out for %s", wav_path.name)
        return None
    if probe.returncode != 0:
        logger.warning("Loudness probe failed for %s: %s", wav_path.name, (probe.stderr or "")[-200:])
        return None
    m = re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", probe.stderr or "", re.S)
    if not m:
        return None
    try:
        data = json.loads(m.group(0))
        inp_i = float(data["input_i"])
    except (ValueError, KeyError, TypeError, json.JSONDecodeError):
        return None
    if not math.isfinite(inp_i):
        return None
    inp_tp = None
    try:
        raw_tp = float(data.get("input_tp", ""))
        if math.isfinite(raw_tp):
            inp_tp = raw_tp
    except (ValueError, TypeError):
        inp_tp = None
    return inp_i, inp_tp


def measure_wav_lufs(wav_path: Path, target_lufs: float = SPEECH_TARGET_LUFS) -> Optional[float]:
    """Measure integrated loudness (LUFS) of a WAV file via FFmpeg."""
    metrics = _measure_wav_loudness_metrics(wav_path, target_lufs=target_lufs)
    return metrics[0] if metrics is not None else None


def build_denoise_filter(strength: str = "standard", use_rnnoise: Optional[bool] = None) -> Tuple[str, str]:
    """Return (ffmpeg_af, human_label) for non-destructive speech denoising."""
    if strength == "strong":
        rnnoise_ok = DENOISE_MODEL_PATH.is_file() if use_rnnoise is None else bool(use_rnnoise)
        if rnnoise_ok:
            return (
                f"highpass=f=80,adeclick,arnndn=m='rnnoise.rnnn':mix=0.88,afftdn=nr=8:nf=-36:tn=1,loudnorm=I={SPEECH_TARGET_LUFS}:TP=-1.5:LRA=11",
                "RNNoise 神经降噪",
            )
        return (
            f"highpass=f=85,adeclick,afftdn=nr=22:nf=-26:tn=1,anlmdn=s=0.0015:p=0.004:r=0.01,loudnorm=I={SPEECH_TARGET_LUFS}:TP=-1.5:LRA=11",
            "强力双阶降噪",
        )
    return (
        f"highpass=f=75,adeclick,afftdn=nr=14:nf=-32:tn=1,loudnorm=I={SPEECH_TARGET_LUFS}:TP=-1.5:LRA=11",
        "FFT 棚录降噪",
    )


def denoise_wav_file(src: Path, dst: Path, strength: str = "standard") -> str:
    """Denoise and normalize an audio file to 24kHz mono WAV without modifying src."""
    af, label = build_denoise_filter(strength)
    ff_cwd = str(DENOISE_MODEL_PATH.parent) if (strength == "strong" and DENOISE_MODEL_PATH.is_file()) else str(DATA_DIR)
    run_ffmpeg(
        ["ffmpeg", "-y", "-i", str(src), "-af", af, "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(dst)],
        err_prefix="Audio denoising failed",
        cwd=ff_cwd,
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


def _ensure_speech_lead_in_wav(
    wav_path: Path,
    min_lead_ms: int = 90,
    fade_in_ms: int = 6,
    threshold_db: float = -42.0,
) -> bool:
    """Prepend clean digital silence so speech never starts before >=min_lead_ms."""
    try:
        with wave.open(str(wav_path), "rb") as wf:
            nch = wf.getnchannels()
            sw = wf.getsampwidth()
            sr = wf.getframerate()
            nframes = wf.getnframes()
            if sw != 2 or sr <= 0 or nch <= 0 or nframes <= 0:
                return False
            raw = wf.readframes(nframes)
    except Exception:
        return False

    samples = array.array("h")
    samples.frombytes(raw)
    if len(samples) < nframes * nch:
        return False

    thresh = int(round(32768.0 * (10.0 ** (threshold_db / 20.0))))
    first_speech_frame = nframes
    for f_idx in range(nframes):
        base = f_idx * nch
        peak = max(abs(samples[base + c]) for c in range(nch))
        if peak > thresh:
            first_speech_frame = f_idx
            break

    existing_lead_ms = (first_speech_frame / float(sr)) * 1000.0
    if existing_lead_ms >= float(min_lead_ms):
        return False

    pad_frames = max(1, int(round(sr * (float(min_lead_ms) - existing_lead_ms) / 1000.0)))
    fade_frames = max(1, int(round(sr * float(fade_in_ms) / 1000.0)))
    if first_speech_frame < fade_frames:
        ramp_n = min(fade_frames, nframes)
        for f_idx in range(ramp_n):
            gain = float(f_idx + 1) / float(ramp_n)
            base = f_idx * nch
            for c in range(nch):
                samples[base + c] = int(round(samples[base + c] * gain))

    out_samples = array.array("h", [0] * (pad_frames * nch))
    out_samples.extend(samples)
    tmp = wav_path.with_name(f".{wav_path.stem}.{uuid.uuid4().hex[:6]}.lead.wav")
    try:
        with wave.open(str(tmp), "wb") as wf:
            wf.setnchannels(nch)
            wf.setsampwidth(2)
            wf.setframerate(sr)
            wf.writeframes(out_samples.tobytes())
        tmp.replace(wav_path)
    except Exception:
        tmp.unlink(missing_ok=True)
        return False
    return True


def _finalize_speech_wav(
    wav_path: Path,
    *,
    tight_rhythm: bool = False,
    target_lufs: float = SPEECH_TARGET_LUFS,
) -> None:
    if tight_rhythm:
        _tighten_speech_pauses_wav(wav_path)
    normalize_wav_loudness(wav_path, target_lufs=target_lufs)
    _ensure_speech_lead_in_wav(wav_path, min_lead_ms=150)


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
            timeout=60,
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
    wav_path: Path,
    target_lufs: float = SPEECH_TARGET_LUFS,
    max_gain_db: float = 16.0,
    limit_db: float = -1.2,
    deess: bool = False,
) -> Optional[float]:
    """Normalize WAV loudness to target_lufs via optional de-esser + linear gain + 4x oversampled true-peak limiter."""
    metrics = _measure_wav_loudness_metrics(wav_path, target_lufs=target_lufs)
    if metrics is None:
        return None
    inp_i, inp_tp = metrics
    gain = min(max_gain_db, max(-12.0, target_lufs - inp_i))
    # Never bypass the limiter when the source true peak (or post-gain peak) exceeds limit_db,
    # even if integrated loudness is already within 0.8 dB of target_lufs.
    needs_limit = inp_tp is None or inp_tp > limit_db or (inp_tp + gain) > limit_db
    if abs(gain) < 0.8 and not needs_limit and not deess:
        return 0.0
    sampwidth = 2
    orig_sr = 48000
    try:
        with wave.open(str(wav_path), "rb") as w:
            sampwidth = w.getsampwidth()
            orig_sr = int(w.getframerate() or 48000)
    except (wave.Error, OSError, EOFError):
        sampwidth = 2
        orig_sr = 48000
    codec = "pcm_s24le" if sampwidth == 3 else ("pcm_s32le" if sampwidth == 4 else "pcm_s16le")
    tmp = wav_path.with_name(f".{wav_path.stem}.{uuid.uuid4().hex[:6]}.norm.wav")
    os_sr = orig_sr * 4 if 0 < orig_sr <= 48000 else orig_sr
    deess_prefix = f"{SONG_DEESS_FILTER}," if deess else ""
    if os_sr != orig_sr:
        af = (
            f"{deess_prefix}"
            f"volume={gain:.2f}dB,"
            f"aresample={os_sr},"
            f"alimiter=limit={limit_db:.1f}dB:attack=5:release=50:level=false,"
            f"aresample={orig_sr}"
        )
    else:
        af = f"{deess_prefix}volume={gain:.2f}dB,alimiter=limit={limit_db:.1f}dB:attack=5:release=50:level=false"
    ffmpeg_bin = _resolve_ffmpeg() or "ffmpeg"
    try:
        res = subprocess.run(
            [ffmpeg_bin, "-hide_banner", "-y", "-i", str(wav_path), "-af", af, "-c:a", codec, str(tmp)],
            capture_output=True,
            text=True,
            timeout=300,
            **_subprocess_kwargs(text=True),
        )
        if res.returncode != 0 or not tmp.is_file():
            logger.warning("normalize_wav_loudness failed for %s: %s", wav_path.name, (res.stderr or "")[-200:])
            return None
        tmp.replace(wav_path)
    except FileNotFoundError:
        logger.warning("ffmpeg not found during normalize_wav_loudness")
        return None
    except subprocess.TimeoutExpired:
        logger.warning("normalize_wav_loudness timed out for %s", wav_path.name)
        return None
    finally:
        tmp.unlink(missing_ok=True)
    return round(gain, 2)


def normalize_sfx_wav(
    wav_path: Path,
    target_peak_db: float = -1.5,
    target_lufs: float = SPEECH_TARGET_LUFS,
    max_gain_db: float = 30.0,
) -> Optional[float]:
    """Peak-aware + loudness-aware normalization for Stable Audio / Magenta SFX clips.

    Measures 4x-oversampled True Peak (`ebur128=peak=true`) plus sample peak and runs
    4x-oversampled `alimiter` (`level=false`) so inter-sample peaks never exceed -1.0 dBTP.
    """
    if not wav_path.is_file():
        return None
    ffmpeg_bin = _resolve_ffmpeg() or "ffmpeg"
    metrics = _measure_wav_loudness_metrics(wav_path, target_lufs=target_lufs)
    inp_i: Optional[float] = metrics[0] if metrics is not None else None
    true_peak_db: Optional[float] = metrics[1] if metrics is not None else None
    max_vol: Optional[float] = None
    if true_peak_db is None:
        try:
            vol_probe = subprocess.run(
                [ffmpeg_bin, "-hide_banner", "-i", str(wav_path), "-af", "volumedetect", "-f", "null", "-"],
                capture_output=True,
                text=True,
                timeout=120,
                **_subprocess_kwargs(text=True),
            )
        except FileNotFoundError:
            logger.warning("ffmpeg not found during normalize_sfx_wav")
            return None
        except subprocess.TimeoutExpired:
            logger.warning("SFX volumedetect timed out for %s", wav_path.name)
            return None
        if vol_probe.returncode != 0:
            logger.warning("SFX volumedetect failed for %s: %s", wav_path.name, (vol_probe.stderr or "")[-200:])
            return None
        max_m = re.search(r"max_volume:\s*([-\d.]+)\s*dB", vol_probe.stderr or "")
        if not max_m:
            return None
        max_vol = float(max_m.group(1))
    ref_peak = true_peak_db if true_peak_db is not None else max_vol
    if ref_peak is None or not math.isfinite(ref_peak) or ref_peak < -65.0:
        return None

    limit_db = -1.2
    # Never early-return when True Peak exceeds -1.0 dBTP (inter-sample clipping).
    needs_limit = (true_peak_db is not None and true_peak_db > -1.0) or ref_peak > limit_db
    peak_headroom = target_peak_db - ref_peak
    if peak_headroom <= 0.5 and not needs_limit:
        return 0.0

    # When already hot/clipping (peak_headroom <= 0.5), do NOT boost; only soft-limit peaks.
    if peak_headroom <= 0.5:
        gain = 0.0
    else:
        gain = peak_headroom
        if inp_i is not None:
            lufs_gain = target_lufs - inp_i
            # Allow up to +6 dB soft-limited push beyond peak headroom for sparse/quiet clips
            gain = max(peak_headroom, min(lufs_gain, peak_headroom + 6.0))
        gain = min(max_gain_db, max(0.0, gain))
        if gain < 0.8 and not needs_limit:
            return 0.0

    sampwidth = 2
    orig_sr = 44100
    try:
        with wave.open(str(wav_path), "rb") as w:
            sampwidth = w.getsampwidth()
            orig_sr = int(w.getframerate() or 44100)
    except (wave.Error, OSError, EOFError):
        sampwidth = 2
        orig_sr = 44100
    codec = "pcm_s24le" if sampwidth == 3 else ("pcm_s32le" if sampwidth == 4 else "pcm_s16le")
    os_sr = orig_sr * 4 if 0 < orig_sr <= 48000 else orig_sr
    if os_sr != orig_sr:
        af = (
            f"volume={gain:.2f}dB,"
            f"aresample={os_sr},"
            f"alimiter=limit={limit_db:.1f}dB:attack=3:release=40:level=false,"
            f"aresample={orig_sr},"
            f"alimiter=limit={limit_db:.1f}dB:attack=1:release=30:level=false"
        )
    else:
        af = f"volume={gain:.2f}dB,alimiter=limit={limit_db:.1f}dB:attack=3:release=40:level=false"
    tmp = wav_path.with_name(f".{wav_path.stem}.{uuid.uuid4().hex[:6]}.sfxnorm.wav")
    try:
        res = subprocess.run(
            [ffmpeg_bin, "-hide_banner", "-y", "-i", str(wav_path), "-af", af, "-c:a", codec, str(tmp)],
            capture_output=True,
            text=True,
            timeout=300,
            **_subprocess_kwargs(text=True),
        )
        if res.returncode != 0 or not tmp.is_file():
            logger.warning("normalize_sfx_wav failed for %s: %s", wav_path.name, (res.stderr or "")[-200:])
            return None
        tmp.replace(wav_path)
    except FileNotFoundError:
        logger.warning("ffmpeg not found during normalize_sfx_wav")
        return None
    except subprocess.TimeoutExpired:
        logger.warning("normalize_sfx_wav timed out for %s", wav_path.name)
        return None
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
        raise HTTPException(status_code=400, detail="尚未配置 Gemini API Key。请前往「引擎与设置 → 引擎与模型」填写 Gemini API Key，或切换到本地引擎。")
    return key


_LOOPBACK_HTTP_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Refuse redirects on outbound LLM/API calls so auth headers can never follow a hop to another host."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[override]
        raise urllib.error.HTTPError(req.full_url, code, f"Redirect blocked: {newurl}", headers, fp)


_NO_REDIRECT_HTTP_OPENER = urllib.request.build_opener(_NoRedirectHandler())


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
    opener = _LOOPBACK_HTTP_OPENER.open if _is_loopback_host(parsed_host) else _NO_REDIRECT_HTTP_OPENER.open
    try:
        with opener(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw.strip() else {}
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8", errors="ignore")[:500]
        raise HTTPException(status_code=e.code, detail=f"上游接口返回错误（{e.code}）：{err_body}")
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"上游接口请求失败：{e}")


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
            timeout=30,
            **_subprocess_kwargs(),
        ).decode().strip()
        return round(float(out), 3)
    except Exception as exc:
        logger.warning("probe_duration failed for %s: %s (returning 0.0)", path, exc)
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
        (WORK_DIR / "assets").resolve(),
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


def _build_download_headers(stem: str, ext: str, ascii_fallback_default: str = "sonora_export") -> dict[str, str]:
    clean_ext = ext.lstrip(".")
    ascii_fallback = re.sub(r"[^A-Za-z0-9._-]+", "_", stem).strip("._-")
    if not re.search(r"[A-Za-z0-9]", ascii_fallback):
        ascii_fallback = ascii_fallback_default
    utf8_name = urllib.parse.quote(f"{stem}.{clean_ext}", safe="")
    return {
        "Content-Disposition": (
            f'attachment; filename="{ascii_fallback}.{clean_ext}"; filename*=UTF-8\'\'{utf8_name}'
        )
    }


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


LOCAL_SPEECH_MODELS = frozenset({
    "breeze-tts-2",
    "cosyvoice3-tts",
    "fish-s2-pro",
    "indextts-2.5",
    "voxcpm2",
})


def get_gemini_tts_models() -> frozenset[str]:
    return frozenset({
        DEFAULT_GEMINI_TTS_MODEL,
        DEFAULT_GEMINI_TTS_LITE_MODEL,
        "gemini-3.8-flash-tts",
        "gemini-3.8-flash-lite-tts",
    })


def get_supported_speech_models() -> frozenset[str]:
    return LOCAL_SPEECH_MODELS | get_gemini_tts_models()


def is_gemini_tts_model(model: Optional[str]) -> bool:
    return ((model or "").strip() or DEFAULT_GEMINI_TTS_MODEL) in get_gemini_tts_models()


def validate_speech_model(
    model: Optional[str],
    *,
    allowed: Optional[frozenset[str]] = None,
    context: str = "",
) -> str:
    """Validate that a speech model ID is known and supported by the target endpoint."""
    mdl = (model or "").strip() or DEFAULT_GEMINI_TTS_MODEL
    valid = allowed if allowed is not None else get_supported_speech_models()
    if mdl not in valid:
        allowed_txt = ", ".join(sorted(valid))
        raise HTTPException(
            status_code=400,
            detail=f"不支持的语音模型「{mdl}」{('（' + context + '）') if context else ''}。可用模型：{allowed_txt}",
        )
    return mdl


def validate_engine_voice(
    model: str,
    voice_id: str,
    ref_audio: Optional[str] = None,
    voice_persona: str = "",
) -> None:
    """Enforce strict Engine-Voice compatibility (GEMINI.md Rule #4)."""
    mdl = validate_speech_model(model, context="speech synthesis")
    vid = (voice_id or "").strip()
    if mdl in LOCAL_SPEECH_MODELS:
        has_ref = bool((ref_audio or "").strip())
        has_persona = bool((voice_persona or "").strip())
        if mdl == "cosyvoice3-tts":
            if not has_ref:
                raise HTTPException(
                    status_code=400,
                    detail="CosyVoice3 需要带参考音频（ref_audio）的音色，不支持仅凭文字人设合成。请切换 Breeze-TTS-2 或选择克隆/预设音色。",
                )
            return
        if mdl == "indextts-2.5":
            if not has_ref:
                raise HTTPException(
                    status_code=400,
                    detail="IndexTTS-2.5 必须提供参考音频（ref_audio）作为音色基准，无需参考文本。请先选择带参考音频的音色或上传参考音频。",
                )
            return
        if mdl in ("fish-s2-pro", "voxcpm2"):
            if not has_ref and not has_persona:
                is_local_id = (
                    not vid
                    or vid in {"breeze_local", "fish_local", "voxcpm2_local", "__custom__", "default", mdl}
                    or vid.startswith(("breeze_", "fish_", "voxcpm", "indextts_", "cosy_", "recipe_", "voice_saved_", "voice_singer_"))
                )
                if not is_local_id:
                    raise HTTPException(
                        status_code=400,
                        detail=f"Voice '{vid}' is a Gemini cloud voice and cannot be used with local {mdl} without reference audio or persona.",
                    )
            return
        if not has_ref and not has_persona:
            is_local_id = (
                not vid
                or vid in {"breeze_local", "__custom__"}
                or vid.startswith(("breeze_", "recipe_"))
            )
            if not is_local_id:
                raise HTTPException(
                    status_code=400,
                    detail=f"Voice '{vid}' is a Gemini cloud voice and cannot be used with local {mdl} without reference audio or persona.",
                )
        return

    if not vid:
        raise HTTPException(status_code=400, detail="Gemini TTS requires a valid voice_id.")
    if vid.startswith(("breeze_", "fish_", "voxcpm", "indextts_", "cosy_")) or vid == "__custom__":
        raise HTTPException(
            status_code=400,
            detail=f"当前选中的是本地声优「{vid}」，不能用于 Gemini 云端模型「{mdl}」。请把引擎切换为本地配音引擎，或改选一个 Gemini 云端声优。",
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


_FAKE_IP_PROXY_NET = ipaddress.ip_network("198.18.0.0/15")


def _is_disallowed_remote_ip(ip_obj: ipaddress._BaseAddress) -> bool:
    if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
        ip_obj = ip_obj.ipv4_mapped
    # Local proxy tools (Clash/Surge TUN fake-IP mode) answer every domain with 198.18.0.0/15;
    # treat that benchmark range as public so proxied users are not locked out of LLM endpoints.
    if isinstance(ip_obj, ipaddress.IPv4Address) and ip_obj in _FAKE_IP_PROXY_NET:
        return False
    return bool(
        ip_obj.is_private
        or ip_obj.is_link_local
        or ip_obj.is_loopback
        or ip_obj.is_reserved
        or ip_obj.is_multicast
        or ip_obj.is_unspecified
        or (isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.is_site_local)
    )


def _validate_openai_compat_url(raw_url: str) -> str:
    raw = (raw_url or "").strip()
    parsed = urllib.parse.urlparse(raw)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise HTTPException(status_code=400, detail="Invalid OpenAI-compatible base_url.")
    if parsed.username or parsed.password:
        raise HTTPException(status_code=400, detail="OpenAI-compatible base_url must not embed credentials.")
    host = parsed.hostname.strip().lower().rstrip(".")
    if _is_loopback_host(host):
        return raw.rstrip("/")
    allow_remote = os.environ.get("ALLOW_REMOTE_LLM_BASE_URL") == "1"
    if not allow_remote:
        # 1) Literal IP hosts: reject private / link-local / reserved ranges immediately.
        try:
            ip_obj = ipaddress.ip_address(host)
        except ValueError:
            ip_obj = None
        if ip_obj is not None and _is_disallowed_remote_ip(ip_obj):
            raise HTTPException(
                status_code=400,
                detail="Private or link-local OpenAI-compatible base_url is blocked by SSRF guard.",
            )
        # 2) Hostnames: resolve every A/AAAA record and reject any that maps to an internal address
        #    (defeats DNS rebinding / attacker domains pointing at 127.0.0.1 or 169.254.x.x). Fail closed on DNS error.
        if ip_obj is None:
            try:
                infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80), proto=socket.IPPROTO_TCP)
            except OSError as exc:
                raise HTTPException(
                    status_code=400,
                    detail="无法解析 OpenAI 兼容服务地址域名（DNS 解析失败），请检查地址或网络后重试。",
                ) from exc
            if not infos:
                raise HTTPException(
                    status_code=400,
                    detail="OpenAI 兼容服务地址域名未返回任何有效 IP。",
                )
            for info in infos:
                addr = info[4][0]
                try:
                    resolved_ip = ipaddress.ip_address(str(addr).split("%", 1)[0])
                except ValueError:
                    continue
                if _is_disallowed_remote_ip(resolved_ip):
                    raise HTTPException(
                        status_code=400,
                        detail="OpenAI-compatible base_url resolves to a private or link-local address (blocked by SSRF guard).",
                    )
        if parsed.scheme != "https":
            raise HTTPException(
                status_code=400,
                detail="Remote OpenAI-compatible base_url must use https:// (or localhost/127.0.0.1 for local Ollama/LM Studio).",
            )
    return raw.rstrip("/")


def _strip_think_tags(text: str) -> str:
    """Strip closed <think>...</think> blocks AND any truncated unclosed trailing <think>... block."""
    cleaned = re.sub(r"<think>.*?</think>", "", (text or ""), flags=re.S | re.I)
    cleaned = re.sub(r"<think>[\s\S]*$", "", cleaned, flags=re.I)
    return cleaned.strip()


def _extract_balanced_json_object(text: str) -> Optional[dict]:
    """Scan text for the first balanced JSON object {...} honoring string literals and escapes."""
    n = len(text)
    i = 0
    while i < n:
        start = text.find("{", i)
        if start < 0:
            return None
        depth = 0
        in_str = False
        esc = False
        for j in range(start, n):
            ch = text[j]
            if in_str:
                if esc:
                    esc = False
                elif ch == "\\":
                    esc = True
                elif ch == '"':
                    in_str = False
            else:
                if ch == '"':
                    in_str = True
                elif ch == "{":
                    depth += 1
                elif ch == "}":
                    depth -= 1
                    if depth == 0:
                        candidate = text[start : j + 1]
                        try:
                            parsed = json.loads(candidate)
                            if isinstance(parsed, dict):
                                return parsed
                        except json.JSONDecodeError:
                            break
        i = start + 1
    return None


def _parse_json_response(raw_text: str) -> dict:
    cleaned = _strip_think_tags(raw_text or "")
    cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", cleaned, flags=re.S | re.I).strip()
    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass
    balanced = _extract_balanced_json_object(cleaned)
    if balanced is not None:
        return balanced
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
                    "pauseAfter": {"type": "number"},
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


def _resolve_openai_official_key(override: Optional[str] = None) -> str:
    """Resolve official OpenAI API key strictly from OPENAI_API_KEY (never OPENAI_COMPAT_API_KEY)."""
    cand = (override or "").strip()
    if cand:
        return cand
    return (os.environ.get("OPENAI_API_KEY") or "").strip()


def _resolve_openai_llm_model(raw_model: Optional[str] = None) -> str:
    """Resolve official OpenAI LLM model, ignoring stale Gemini/3rd-party IDs."""
    mdl = (raw_model or "").strip()
    low = mdl.lower()
    if mdl and (low.startswith("gpt-") or re.match(r"^o\d", low)):
        return mdl
    return cloud_media.OPENAI_LLM_MODELS[0]


# Built-in preset hosts that are allowed to receive the stored OPENAI_COMPAT_API_KEY when
# the request does not carry an explicit per-request api_key. Custom hosts must be bound
# explicitly via POST /api/settings/llm-key {api_key, base_url} (persisted to .env as
# OPENAI_COMPAT_API_HOSTS). This prevents a stored key from being exfiltrated to an
# attacker-controlled base_url supplied by another local process or a tampered state file.
_DEFAULT_LLM_KEY_HOSTS = frozenset({
    "api.deepseek.com",
    "dashscope.aliyuncs.com",
    "open.bigmodel.cn",
    "api.moonshot.cn",
    "api.siliconflow.cn",
    "openrouter.ai",
})


def _normalize_url_host(base_url: str) -> str:
    try:
        return (urllib.parse.urlparse((base_url or "").strip()).hostname or "").strip().lower().rstrip(".")
    except Exception:
        return ""


def _stored_llm_key_hosts() -> set:
    hosts = set(_DEFAULT_LLM_KEY_HOSTS)
    raw = os.environ.get("OPENAI_COMPAT_API_HOSTS", "")
    for item in raw.split(","):
        h = item.strip().lower().rstrip(".")
        if h and re.fullmatch(r"[a-z0-9.\-:]+", h):
            hosts.add(h)
    return hosts


def _resolve_openai_compat_key(override: Optional[str] = None, base_url: str = "") -> str:
    cand = (override or "").strip()
    if cand:
        return cand
    stored = os.environ.get("OPENAI_COMPAT_API_KEY", "").strip()
    if not stored:
        return ""
    host = _normalize_url_host(base_url)
    if not host or _is_loopback_host(host):
        return ""
    if host in _stored_llm_key_hosts():
        return stored
    return ""


def _resolve_llm_provider(cfg: dict) -> str:
    """Resolve effective LLM provider, seamlessly falling back to local Qwen3.5-4B when Gemini has no key."""
    provider = str(cfg.get("provider") or "gemini").strip() or "gemini"
    if provider == "local_llm":
        return "local_llm"
    if provider == "openai":
        return "openai"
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
                detail="尚未安装内置离线 Qwen3.5-4B 模型，请前往「引擎与设置 → 引擎与模型」一键下载（2.6 GB，免 Key 离线可用）。",
            )
        _touch_heavy_activity("local_llm")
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
        finally:
            _touch_heavy_activity("local_llm")

    if provider == "openai":
        api_key = _resolve_openai_official_key(cfg.get("api_key"))
        if not api_key:
            raise HTTPException(
                status_code=400,
                detail="尚未配置官方 OpenAI API Key。请前往「引擎与设置 → 引擎与模型」填写 OpenAI API Key，或切换其他引擎。",
            )
        model = _resolve_openai_llm_model(cfg.get("model"))
        sys_msg = system_prompt
        if json_schema:
            sys_msg = (
                f"{system_prompt}\nReturn ONLY valid JSON matching this JSON schema:\n"
                f"{json.dumps(json_schema, ensure_ascii=False)}"
            )
        res = http_json(
            f"{cloud_media.OPENAI_OFFICIAL_BASE}/chat/completions",
            payload={
                "model": model,
                "messages": [
                    {"role": "system", "content": sys_msg},
                    {"role": "user", "content": prompt},
                ],
                "response_format": {"type": "json_object"},
            },
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {api_key}",
            },
            timeout=90,
        )
        choices = res.get("choices")
        if not isinstance(choices, list) or not choices:
            raise HTTPException(status_code=502, detail="OpenAI LLM returned no choices.")
        msg = choices[0].get("message") if isinstance(choices[0], dict) else None
        raw_text = msg.get("content") if isinstance(msg, dict) else None
        if not isinstance(raw_text, str) or not raw_text.strip():
            raise HTTPException(status_code=502, detail="OpenAI LLM returned empty message content.")
    elif provider == "openai_compat":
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
        compat_payload: Dict[str, Any] = {
            "model": model,
            "messages": [
                {"role": "system", "content": sys_msg},
                {"role": "user", "content": prompt},
            ],
        }
        # Respect explicit response_format or use json_object when a schema is requested,
        # falling back cleanly without response_format if the third-party server rejects it (400/422).
        req_resp_fmt = cfg.get("response_format")
        if isinstance(req_resp_fmt, dict) and req_resp_fmt:
            compat_payload["response_format"] = req_resp_fmt
        elif json_schema and cfg.get("use_response_format", True):
            compat_payload["response_format"] = {"type": "json_object"}
        try:
            res = http_json(
                f"{base_url}/chat/completions",
                payload=compat_payload,
                headers=headers,
                timeout=90,
            )
        except HTTPException as exc:
            if "response_format" in compat_payload and exc.status_code in (400, 422):
                compat_payload.pop("response_format", None)
                res = http_json(
                    f"{base_url}/chat/completions",
                    payload=compat_payload,
                    headers=headers,
                    timeout=90,
                )
            else:
                raise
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
            raise HTTPException(status_code=400, detail="尚未配置 Gemini API Key。请前往「引擎与设置 → 引擎与模型」填写 Gemini API Key，或切换到本地引擎。")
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
                detail="尚未安装内置离线 Qwen3.5-4B 模型，请前往「引擎与设置 → 引擎与模型」一键下载（2.6 GB，免 Key 离线可用）。",
            )
        _touch_heavy_activity("local_llm")
        try:
            return local_llm_manager.chat_text(prompt, system_prompt=system_prompt, timeout=120.0)
        except TimeoutError as exc:
            raise HTTPException(status_code=504, detail=f"内置 Qwen3.5-4B 推理超时：{exc}") from exc
        except RuntimeError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        finally:
            _touch_heavy_activity("local_llm")

    if provider == "openai":
        api_key = _resolve_openai_official_key(cfg.get("api_key"))
        if not api_key:
            raise HTTPException(
                status_code=400,
                detail="尚未配置官方 OpenAI API Key。请前往「引擎与设置 → 引擎与模型」填写 OpenAI API Key，或切换其他引擎。",
            )
        model = _resolve_openai_llm_model(cfg.get("model"))
        messages: List[Dict[str, str]] = []
        if system_prompt and system_prompt.strip():
            messages.append({"role": "system", "content": system_prompt.strip()})
        messages.append({"role": "user", "content": prompt})
        res = http_json(
            f"{cloud_media.OPENAI_OFFICIAL_BASE}/chat/completions",
            payload={"model": model, "messages": messages},
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {api_key}",
            },
            timeout=90,
        )
        choices = res.get("choices")
        if not isinstance(choices, list) or not choices:
            raise HTTPException(status_code=502, detail="OpenAI LLM returned no choices.")
        msg = choices[0].get("message") if isinstance(choices[0], dict) else None
        raw_text = msg.get("content") if isinstance(msg, dict) else None
        cleaned = _strip_think_tags(str(raw_text or ""))
        if not cleaned:
            raise HTTPException(status_code=502, detail="OpenAI LLM returned empty message content.")
        return cleaned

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
        cleaned = _strip_think_tags(str(raw_text or ""))
        if not cleaned:
            raise HTTPException(status_code=502, detail="OpenAI-compatible LLM returned empty message content.")
        return cleaned

    key = _resolve_gemini_llm_key(cfg.get("api_key"))
    if not key:
        raise HTTPException(status_code=400, detail="尚未配置 Gemini API Key。请前往「引擎与设置 → 引擎与模型」填写 Gemini API Key，或切换到本地引擎。")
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
                detail="音频文件超过 Gemini 转写 14MB 内联上限。",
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
            timeout=180,
            **_subprocess_kwargs(),
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail="未找到 ffmpeg，无法解码音频进行本地识别。") from exc
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(status_code=504, detail="音频解码超时，请检查文件是否过大或损坏。") from exc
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
    audio_path: Path,
    language: str = "zh-CN",
    engine: str = "auto",
    *,
    lora_path: Optional[str] = None,
    lora_scale: float = 1.0,
) -> Tuple[List[dict], str, str]:
    """Unified ASR router that preserves fallback warnings instead of swallowing root errors."""
    _ASR_TLS.last_warning = ""
    if lora_path:
        segs, used_engine = _call_with_supported_kwargs(
            transcribe_audio,
            audio_path=audio_path,
            language=language,
            engine=engine,
            lora_path=lora_path,
            lora_scale=lora_scale,
        )
    else:
        segs, used_engine = transcribe_audio(audio_path, language, engine)
    return segs, used_engine, _pop_last_asr_warning()


def _run_qwen3_asr(
    audio_path: Path,
    language: str = "zh-CN",
    *,
    lora_path: Optional[str] = None,
    lora_scale: float = 1.0,
) -> List[dict]:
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
        if lora_path:
            res = _call_with_supported_kwargs(
                addon_manager.run_qwen3_asr,
                source_wav=tmp_16k,
                language=language,
                return_timestamps=True,
                lora_path=lora_path,
                lora_scale=float(lora_scale),
            )
        else:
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


def transcribe_audio(
    audio_path: Path,
    language: str = "zh-CN",
    engine: str = "auto",
    *,
    lora_path: Optional[str] = None,
    lora_scale: float = 1.0,
) -> Tuple[List[dict], str]:
    """Unified local-first ASR router: Qwen3-ASR (+ForcedAligner) -> Gemini Transcribe."""
    _ASR_TLS.last_warning = ""
    eff_engine = "qwen3_asr" if (engine or "").strip() == "local_whisper" else ((engine or "auto").strip() or "auto")
    has_key = bool(os.environ.get("GEMINI_API_KEY", "").strip())
    has_qwen3 = addon_manager.is_any_asr_installed()

    if eff_engine == "gemini_transcribe":
        return transcribe_with_gemini(audio_path, language), "gemini_transcribe"

    if eff_engine == "openai_transcribe":
        openai_key = _resolve_openai_official_key()
        if not openai_key:
            raise HTTPException(
                status_code=400,
                detail="尚未配置官方 OpenAI API Key，请前往「引擎与设置 → 引擎与模型」填写后再使用 OpenAI Transcribe。",
            )
        try:
            segs = cloud_media.transcribe_openai_audio(
                openai_key,
                audio_path,
                language=language,
                duration_hint=probe_duration(audio_path),
            )
            return segs, "openai_transcribe"
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except RuntimeError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc

    if eff_engine == "qwen3_asr":
        if not has_qwen3:
            raise HTTPException(
                status_code=400,
                detail="尚未安装本地 Qwen3-ASR + 字级对齐模型，请前往「引擎与设置 → 引擎与模型」一键下载安装。",
            )
        try:
            return _run_qwen3_asr(audio_path, language, lora_path=lora_path, lora_scale=lora_scale), "qwen3_asr"
        except HTTPException:
            raise
        except RuntimeError as exc:
            raise HTTPException(status_code=503, detail=f"Qwen3-ASR 识别失败：{exc}") from exc
        except Exception as exc:
            raise HTTPException(status_code=503, detail=f"Qwen3-ASR 识别失败：{exc}") from exc

    # Local-first auto order: Qwen3-ASR -> (opt-in only) Gemini Transcribe.
    # When a local ASR model is installed but fails, audio is NOT uploaded to the cloud unless
    # SONORA_ALLOW_CLOUD_ASR_FALLBACK=1 is explicitly set (privacy-sensitive recordings).
    qwen3_err = ""
    allow_cloud_fallback = os.environ.get("SONORA_ALLOW_CLOUD_ASR_FALLBACK", "0").strip().lower() in ("1", "true", "yes", "on")
    if has_qwen3:
        try:
            return _run_qwen3_asr(audio_path, language, lora_path=lora_path, lora_scale=lora_scale), "qwen3_asr"
        except Exception as q_exc:
            qwen3_err = _format_exc_detail(q_exc)
            logger.warning("Qwen3-ASR failed in auto mode: %s", qwen3_err)
            if not has_key or not allow_cloud_fallback:
                hint = (
                    "为避免本地录音在未授权情况下上传云端，已停止自动回退。可在 .env 设置 SONORA_ALLOW_CLOUD_ASR_FALLBACK=1 后重试，或在识别引擎里手动选择 Gemini。"
                    if has_key
                    else "请检查本地 Qwen3-ASR 模型是否完整，或填写参考台词后重试。"
                )
                raise HTTPException(status_code=503, detail=f"本地 Qwen3-ASR 识别失败：{qwen3_err}。{hint}") from q_exc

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
        detail="尚未安装本地 Qwen3-ASR 识别模型，也未配置 Gemini API Key。请前往「引擎与设置 → 引擎与模型」一键下载 Qwen3-ASR + 对齐，或配置 Gemini API Key。",
    )


_SERVER_PORT = int(os.environ.get("PORT", "8788") or "8788")
_default_origins = f"http://127.0.0.1:8788,http://localhost:8788,http://127.0.0.1:{_SERVER_PORT},http://localhost:{_SERVER_PORT}"
_env_origins = [
    o.strip()
    for o in os.environ.get("ALLOWED_ORIGINS", _default_origins).split(",")
    if o.strip()
]
# Always permit the actual bound loopback port so custom ALLOWED_ORIGINS never breaks ephemeral desktop fallback ports.
allowed_origins = list(dict.fromkeys([
    *_env_origins,
    f"http://127.0.0.1:{_SERVER_PORT}",
    f"http://localhost:{_SERVER_PORT}",
]))


def _shutdown_all_local_engines(fast: bool = True) -> None:
    """Shut down Flash, Breeze, audio.cpp addons, SFX, and local LLM workers in parallel within the desktop quit window."""
    threads = [
        threading.Thread(target=flash_native.worker.close, kwargs={"fast": fast}, daemon=True),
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
    # Restore LAN phone control (enabled flag + paired sessions) from the previous run so
    # restarting the desktop app does not drop paired phones. Opt out: SONORA_REMOTE_AUTORESTORE=0.
    if os.environ.get("SONORA_REMOTE_AUTORESTORE", "1").strip().lower() not in {"0", "false", "no", "off"}:
        try:
            remote_manager.schedule_restore()
        except Exception as exc:  # never block app startup
            logger.warning("Remote auto-restore scheduling failed: %s", exc)
    yield
    await remote_manager.shutdown(timeout_sec=0.8)
    _shutdown_all_local_engines(fast=True)


app = FastAPI(title="Sonora Backend", version=APP_VERSION, lifespan=_app_lifespan)
app.include_router(media_assets.router(
    WORK_DIR, resolve_local_audio, DATA_DIR,
    lambda: _collect_referenced_workspace_paths_with_status(include_projects=False),
    lambda path, title: _prepare_song_audio(path, title),
))
app.include_router(song_projects.router(DATA_DIR, SONGS_DIR))


def _flash_cover_transcribe(audio_path: Path) -> dict:
    """Flash 音频翻唱：先调用本机 SheetSage2 将原曲转成 ABC 乐谱。"""
    if not addon_manager.is_installed("sheetsage2"):
        raise HTTPException(
            status_code=409,
            detail="尚未安装 SheetSage2 扒谱模型，请前往「引擎与设置 → 引擎与模型」下载安装后再试。",
        )
    uid = uuid.uuid4().hex[:8]
    tmp_wav = SONGS_DIR / f".flash_cover_score_{uid}.wav"
    try:
        with addon_manager.task_cancel_scope("score"):
            return _flash_cover_transcribe_scoped(audio_path, tmp_wav)
    finally:
        tmp_wav.unlink(missing_ok=True)


def _flash_cover_transcribe_scoped(audio_path: Path, tmp_wav: Path) -> dict:
    try:
        run_ffmpeg(
            ["ffmpeg", "-y", "-i", str(audio_path), "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", str(tmp_wav)],
            err_prefix="Failed to prepare audio for Flash cover transcription",
        )
        res = addon_manager.transcribe_score_sheetsage2(audio_path=tmp_wav, timeout=420)
        return {"abc": res.get("abc") or ""}
    except HTTPException:
        raise
    except RuntimeError as exc:
        if "TASK_CANCELLED" in str(exc):
            raise HTTPException(status_code=499, detail="任务已取消") from exc
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"SheetSage2 扒谱失败：{exc}") from exc


def _persist_autosaved_native_song(song: dict) -> None:
    """Append an autosaved native Flash/Step/YuE2 song into studio_state.json safely."""
    song_id = str(song.get("id") or "").strip()
    audio_url = str(song.get("audioUrl") or "").strip()
    if not song_id or not audio_url:
        return
    item = dict(song)
    if not item.get("title"):
        item["title"] = str(item.get("stylePrompt") or "")[:40]
    if not item.get("createdAt"):
        item["createdAt"] = time.strftime("%H:%M")
    with _STATE_LOCK:
        state_obj: Dict[str, Any] = {}
        if STUDIO_STATE_FILE.is_file():
            try:
                loaded = json.loads(STUDIO_STATE_FILE.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    state_obj = loaded
            except Exception as exc:
                logger.warning("Failed reading %s during native autosave persist: %s", STUDIO_STATE_FILE, exc)
                return
        raw_history = state_obj.get("songHistory")
        history = [x for x in raw_history if isinstance(x, dict)] if isinstance(raw_history, list) else []
        state_obj["songHistory"] = [item, *[x for x in history if x.get("id") != song_id]][:120]
        payload = json.dumps(state_obj, ensure_ascii=False).encode("utf-8")
        if len(payload) > MAX_STUDIO_STATE_BYTES:
            logger.warning("Skipped native autosave persist for %s: state exceeds limit", song_id)
            return
        _atomic_write_bytes(STUDIO_STATE_FILE, payload)
        _write_state_saved_at(time.time() * 1000.0)


app.include_router(
    flash_native.router(
        SONGS_DIR,
        probe_duration,
        _activate_heavy_audio_slot,
        _touch_heavy_activity,
        resolve_local_audio,
        MODELS_DIR,
        _flash_cover_transcribe,
        normalize=lambda p: normalize_wav_loudness(p, target_lufs=SONG_TARGET_LUFS, limit_db=SONG_LIMIT_DB, deess=True) is not None,
        on_saved=_persist_autosaved_native_song,
    )
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type"],
)


# Built-in casting samples (demo_audio/casting/v01..v09.wav) all narrate this same passage.
BUILTIN_CASTING_REF_TEXT = (
    "许长安离开许家村十年，这十年他从送货员做起，后来创办云洲集团。"
    "这次回来，他只是想看看，自己低调一点，家里人还会不会把他当亲人。"
)
_CASTING_PRESET_RE = re.compile(r"^v0[1-9]\.wav$", re.IGNORECASE)


def _builtin_casting_ref_text(src: Path) -> str:
    try:
        if _CASTING_PRESET_RE.match(src.name) and src.parent.name.lower() == "casting":
            return BUILTIN_CASTING_REF_TEXT
    except Exception:
        pass
    return ""


def _breeze_ready_or_raise() -> None:
    status = breeze_manager.get_status()
    missing = []
    if not status.get("binary_ready"):
        missing.append("推理运行时 audiocpp_server")
    if not status.get("model_ready"):
        missing.append("Breeze-TTS-2 语音模型（约 5.1 GB）")
    if missing:
        raise HTTPException(
            status_code=400,
            detail="本机尚未安装" + "、".join(missing) + "。请前往「引擎与设置 → 引擎与模型」下载 Breeze-TTS-2，或在顶部切换为其它已就绪引擎。",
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
    refs_dir = RUNTIME_DIR / "breeze" / "refs"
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
                builtin_text = _builtin_casting_ref_text(src)
                if builtin_text:
                    # Built-in casting samples ship with their known transcript so preset synthesis
                    # works with Breeze alone (no ASR model required).
                    resolved_text = builtin_text
                    _atomic_write_bytes(cached_txt, resolved_text.encode("utf-8"))
                else:
                    try:
                        segs, _ = transcribe_audio(cached_wav, language, "auto")
                        resolved_text = " ".join(s["text"].strip() for s in segs if s.get("text")).strip()
                        if resolved_text:
                            _atomic_write_bytes(cached_txt, resolved_text.encode("utf-8"))
                    except Exception as exc:
                        logger.warning("Reference audio transcript auto-detection failed: %s", exc)
                        raise HTTPException(
                            status_code=400,
                            detail="无法自动识别这段参考音频的台词：请确认已安装本地 Qwen3-ASR 识别模型（「引擎与设置 → 引擎与模型」），或在「克隆声音」中手动填写参考音频对应的文字后再生成。",
                        ) from exc
    return cached_wav, resolved_text


def _apply_wav_speed(wav_bytes: bytes, speed: Optional[float]) -> bytes:
    """Apply pitch-preserving FFmpeg atempo scaling when speed is specified and != 1.0."""
    if speed is None:
        return wav_bytes
    try:
        factor = float(speed)
    except (TypeError, ValueError):
        return wav_bytes
    if not math.isfinite(factor) or abs(factor - 1.0) < 0.01:
        return wav_bytes
    factor = max(0.5, min(2.0, factor))
    with tempfile.TemporaryDirectory(prefix="sonora_speed_") as td:
        src = Path(td) / "in.wav"
        dst = Path(td) / "out.wav"
        src.write_bytes(wav_bytes)
        run_ffmpeg(
            ["ffmpeg", "-y", "-i", str(src), "-af", f"atempo={factor:.4f}", "-c:a", "pcm_s16le", str(dst)],
            err_prefix="Audio speed adjust failed",
            timeout=60,
        )
        return dst.read_bytes()


def _parse_finite_nonneg_float(value: Any, default: float, field_name: str = "timestamp") -> float:
    try:
        num = float(default if value is None or value == "" else value)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail=f"{field_name} must be numeric.")
    if not math.isfinite(num):
        raise HTTPException(status_code=400, detail=f"{field_name} must be a finite number.")
    return max(0.0, num)


def _wav_duration_from_bytes(wav_bytes: bytes) -> float:
    """Return WAV duration in seconds from in-memory bytes, or 0.0 if unreadable."""
    try:
        with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
            sr = wf.getframerate()
            if sr <= 0:
                return 0.0
            return wf.getnframes() / float(sr)
    except Exception:
        return 0.0


def _estimate_min_breeze_speech_sec(text: str) -> float:
    """Conservative minimum expected 1.0x speech duration for premature-EOS detection."""
    stripped = re.sub(r"\[[^\]]*\]|\([^)]*\)|<[^>]*>", " ", text or "")
    cjk_chars = len(re.findall(r"[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]", stripped))
    en_words = len(re.findall(r"[A-Za-z]+(?:'[A-Za-z]+)?", stripped))
    digits = len(re.findall(r"\d", stripped))
    return cjk_chars * 0.13 + en_words * 0.22 + digits * 0.10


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
        raise HTTPException(status_code=400, detail="台词为空，请先输入要合成的内容。")
    if len(clean_text) > 900:
        raise HTTPException(
            status_code=400,
            detail="单段台词过长（超过 900 字），整段合成容易超时或语气变差。请改用「长篇剧本」自动分段合成。",
        )
    _breeze_ready_or_raise()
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
    min_expected_sec = _estimate_min_breeze_speech_sec(clean_text)
    max_retries = 2 if min_expected_sec >= 1.8 else 0
    best_wav: Optional[bytes] = None
    best_dur = -1.0
    _touch_heavy_activity("breeze")
    try:
        for attempt in range(max_retries + 1):
            if attempt == 0:
                attempt_seed = seed
            elif seed is not None:
                attempt_seed = ((int(seed) + attempt * 7919) & 0x7FFFFFFF) or 1
            else:
                attempt_seed = random.randint(1, 2147483647)
            wav_bytes = breeze_manager.synthesize(
                clean_text,
                instructions=instructions,
                ref_audio_path=ref_wav,
                ref_text=resolved_ref_text,
                guidance_scale=effective_guidance,
                seed=attempt_seed,
            )
            dur = _wav_duration_from_bytes(wav_bytes)
            if dur > best_dur or best_wav is None:
                best_wav = wav_bytes
                best_dur = dur
            if max_retries == 0 or dur <= 0.0 or dur >= min_expected_sec:
                break
            if attempt < max_retries:
                logger.warning(
                    "Breeze-TTS-2 premature EOS suspected (attempt %d/%d seed=%s got %.2fs < min %.2fs for %d chars); retrying",
                    attempt + 1,
                    max_retries + 1,
                    attempt_seed,
                    dur,
                    min_expected_sec,
                    len(clean_text),
                )
        return best_wav if best_wav is not None else b""
    except RuntimeError as exc:
        if "TASK_CANCELLED" in str(exc):
            raise HTTPException(status_code=499, detail="任务已取消") from exc
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    finally:
        _touch_heavy_activity("breeze")


class SynthesizeReq(BaseModel):
    model: str = DEFAULT_GEMINI_TTS_MODEL
    voice_id: str = ""
    text: str
    style: str = ""
    speakers: Optional[List[dict]] = None
    sample_rate: Optional[int] = None
    voice_persona: str = ""
    ref_audio: Optional[str] = None
    ref_text: str = ""
    language: str = "zh-CN"
    guidance_scale: Optional[float] = Field(default=None, ge=0.0, le=10.0)
    seed: Optional[int] = None
    tight_rhythm: bool = False
    polyphone_fixes: Optional[Dict[str, str]] = None
    speed: Optional[float] = Field(default=None, ge=0.5, le=2.0)
    emotion_text: str = ""
    emotion_audio_url: Optional[str] = None
    emotion_vector: Optional[Any] = None
    emotion_alpha: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    duration_scale: Optional[float] = Field(default=None, gt=0.0, le=4.0)
    ultimate_clone: bool = False
    prefer_bf16: bool = False
    lora_path: Optional[str] = Field(default=None, max_length=1024)
    lora_scale: float = Field(default=1.0, gt=0.0, le=2.0)


TtsReq = SynthesizeReq


class DialogueTurn(BaseModel):
    id: str = ""
    speaker: str
    voice_id: str = ""
    text: str
    style: str = ""
    voice_persona: str = ""
    ref_audio: Optional[str] = None
    ref_text: str = ""
    language: str = "zh-CN"
    guidance_scale: Optional[float] = Field(default=None, ge=0.0, le=10.0)
    seed: Optional[int] = None
    tight_rhythm: bool = False
    polyphone_fixes: Optional[Dict[str, str]] = None
    speed: Optional[float] = Field(default=None, ge=0.5, le=2.0)
    emotion_text: str = ""
    emotion_audio_url: Optional[str] = None
    emotion_vector: Optional[Any] = None
    emotion_alpha: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    duration_scale: Optional[float] = Field(default=None, gt=0.0, le=4.0)
    ultimate_clone: bool = False
    prefer_bf16: bool = False
    lora_path: Optional[str] = Field(default=None, max_length=1024)
    lora_scale: float = Field(default=1.0, gt=0.0, le=2.0)


class DialogueSynthesizeReq(BaseModel):
    model: str = DEFAULT_GEMINI_TTS_MODEL
    turns: List[DialogueTurn]
    prefer_native: bool = True
    single_pass_dialogue: bool = True
    lora_path: str = ""
    lora_scale: float = Field(default=1.0, gt=0.0, le=2.0)


DialogueReq = DialogueSynthesizeReq


class VoiceDesignReq(BaseModel):
    display_name: str
    language_code: str = "zh-CN"
    gender: str = "male"
    persona: str
    sample_text: str = ""
    model: str = DEFAULT_GEMINI_TTS_MODEL
    auto_translate_persona: bool = True
    llm_config: Optional[dict] = None
    guidance_scale: Optional[float] = Field(default=None, ge=0.0, le=10.0)
    seed: Optional[int] = None
    prefer_bf16: bool = False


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
    project_name: str = ""


class AdrSegment(BaseModel):
    """Validated ADR segment; extra keys (words, ...) are preserved for round-tripping."""

    model_config = {"extra": "allow"}

    start: float = Field(ge=0, allow_inf_nan=False)
    end: float = Field(gt=0, allow_inf_nan=False)
    text: str = ""
    orig_text: str = ""
    patched: bool = False

    @model_validator(mode="after")
    def _check_range(self) -> "AdrSegment":
        if self.end <= self.start:
            raise ValueError("segment end must be greater than start")
        return self


class AdrPatchReq(BaseModel):
    session_id: str
    audio_url: str
    segments: List[AdrSegment]
    target_index: int
    new_text: str
    engine: Literal["breeze_local", "gemini_api"] = "breeze_local"
    voice_id: str = ""
    style: str = ""
    model: str = DEFAULT_GEMINI_TTS_MODEL
    guidance_scale: Optional[float] = Field(default=None, ge=0.0, le=10.0)
    seed: Optional[int] = Field(None, ge=0, le=2147483647)
    tight_rhythm: bool = False
    polyphone_fixes: Optional[Dict[str, str]] = None
    speed: Optional[float] = Field(default=None, ge=0.5, le=2.0)
    emotion_text: str = ""
    emotion_audio_url: Optional[str] = None
    emotion_vector: Optional[Any] = None
    emotion_alpha: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    duration_scale: Optional[float] = Field(default=None, gt=0.0, le=4.0)
    ultimate_clone: bool = False
    prefer_bf16: bool = False


class DownloadSourceReq(BaseModel):
    download_source: Literal["auto", "cn", "official"] = "auto"


@app.get("/api/settings/download-source")
def api_get_download_source():
    return {"ok": True, "download_source": get_download_source()}


@app.post("/api/settings/download-source")
def api_set_download_source(req: DownloadSourceReq):
    val = req.download_source
    _write_dotenv_key("SONORA_DOWNLOAD_SOURCE", val)
    with _ENV_LOCK:
        os.environ["SONORA_DOWNLOAD_SOURCE"] = val
    return {"ok": True, "download_source": get_download_source()}


class MemoryPolicyReq(BaseModel):
    auto_evict_idle_models: Optional[bool] = None
    idle_unload_minutes: Optional[Literal[0, 5, 10, 30]] = None


@app.get("/api/health")
def api_health():
    raw_key = os.environ.get("GEMINI_API_KEY", "").strip()
    has_key = bool(raw_key)
    raw_openai_key = os.environ.get("OPENAI_API_KEY", "").strip()
    has_openai_key = bool(raw_openai_key)
    raw_llm_key = os.environ.get("OPENAI_COMPAT_API_KEY", "").strip()
    cover_gen_providers = (["gemini"] if has_key else []) + (["openai"] if has_openai_key else [])
    breeze_status = breeze_manager.get_status()
    sfx_status = sfx_manager.get_status()
    addons_status = addon_manager.get_status()
    local_llm_status = local_llm_manager.get_status()
    bt_mgr = _get_beat_tracker_manager()
    beat_tracker_status: Dict[str, Any] = (
        bt_mgr.get_status() if (bt_mgr is not None and hasattr(bt_mgr, "get_status")) else {"installed": False, "ready": False}
    )
    qwen3_ready = addon_manager.is_any_asr_installed()
    return {
        "ok": True,
        "version": APP_VERSION,
        "github_repo": GITHUB_REPO,
        "has_gemini_key": has_key,
        "masked_gemini_key": _mask_secret(raw_key),
        "has_openai_key": has_openai_key,
        "openai_api_key_masked": _mask_secret(raw_openai_key),
        "openai_transcribe_ready": has_openai_key,
        "cover_gen_providers": cover_gen_providers,
        "cover_models": {
            "gemini": list(cloud_media.GEMINI_IMAGE_MODELS),
            "openai": list(cloud_media.OPENAI_IMAGE_MODELS),
        },
        "openai_llm_models": list(cloud_media.OPENAI_LLM_MODELS),
        "has_llm_api_key": bool(raw_llm_key),
        "llm_api_key_masked": _mask_secret(raw_llm_key),
        # Host allowlist only (never the key) so the UI can warn when the stored key is not
        # bound to the currently entered base_url host and would therefore not be sent.
        "llm_key_hosts": sorted(_stored_llm_key_hosts()),
        "pid": os.getpid(),
        "launcher_pid": _current_launcher_pid(),
        "instance_id": SERVER_INSTANCE_ID,
        "ffmpeg_ready": bool(_resolve_ffmpeg()),
        "gemini_transcribe_ready": has_key,
        "qwen3_asr_ready": qwen3_ready,
        "auto_evict_idle_models": _auto_evict_enabled(),
        "idle_unload_minutes": _idle_unload_minutes(),
        "download_source": get_download_source(),
        "asr_model": str(addons_status.get("asr_model") or "qwen3_asr"),
        "voice_isolator_ready": _addon_installed("voice_isolator"),
        "mossformer2_se_ready": _addon_installed("mossformer2_se_48k"),
        "mossformer2_sr_ready": _addon_installed("mossformer2_sr_48k"),
        "mel_band_roformer_ready": _addon_installed("mel_band_roformer"),
        "vc_ready": _addon_installed("cosyvoice3_vc") or _addon_installed("seed_vc") or _addon_installed("vevo2"),
        "cosyvoice3_vc_ready": _addon_installed("cosyvoice3_vc"),
        "cosyvoice3_tts_ready": _addon_installed("cosyvoice3_vc"),
        "fish_s2_pro_ready": _addon_installed("fish_s2_pro") or _addon_installed("fish_s2_pro_bf16"),
        "indextts25_ready": _addon_installed("indextts25"),
        "voxcpm2_ready": _addon_installed("voxcpm2"),
        "stems_6_ready": bool(addons_status.get("stems_6_ready")) or _addon_installed("bs_roformer_6stem_f32"),
        "sheetsage2_ready": bool(addons_status.get("sheetsage2_ready")),
        "muscriptor_ready": _addon_installed("muscriptor_large") or _addon_installed("muscriptor_medium"),
        "soulx_svs_ready": _addon_installed("soulx_singer_svs"),
        "rosvot_ready": _addon_installed("rosvot"),
        "vevo2_ready": _addon_installed("vevo2"),
        "seed_vc_ready": _addon_installed("seed_vc"),
        "beat_tracker_ready": bool(beat_tracker_status.get("ready") or beat_tracker_status.get("installed")),
        "beat_tracker": beat_tracker_status,
        "yue2_ready": bool(addons_status.get("yue2_ready")) or _addon_installed("yue2"),
        "mulacover_ready": bool(addons_status.get("mulacover_ready")) or _addon_installed("mulacover"),
        "heartmula_ready": bool(addons_status.get("heartmula_ready")) or _addon_installed("heartmula"),
        "ace_music_f16_ready": _addon_installed("ace_music_f16"),
        "song_ready": (
            bool(addons_status.get("song_ready"))
            or _addon_installed("ace_music_f16")
            or _addon_installed("yue2")
            or _addon_installed("mulacover")
            or _addon_installed("heartmula")
        ),
        "ace_step_ready": addon_manager.is_ace_step_installed(),
        "bs_roformer_ready": addon_manager.is_bs_roformer_installed() or _addon_installed("mel_band_roformer"),
        "soulx_ready": bool(addons_status.get("soulx_ready")),
        "yingmusic_ready": bool(addons_status.get("yingmusic_ready")),
        "cover_ready": bool(addons_status.get("cover_ready")) or _addon_installed("vevo2") or _addon_installed("seed_vc"),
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
        "tts_models": [
            DEFAULT_GEMINI_TTS_MODEL,
            DEFAULT_GEMINI_TTS_LITE_MODEL,
            "breeze-tts-2",
            "cosyvoice3-tts",
        ],
        "extended_tts_models": [
            "fish-s2-pro",
            "indextts-2.5",
            "voxcpm2",
        ],
        "all_tts_models": [
            DEFAULT_GEMINI_TTS_MODEL,
            DEFAULT_GEMINI_TTS_LITE_MODEL,
            "breeze-tts-2",
            "cosyvoice3-tts",
            "fish-s2-pro",
            "indextts-2.5",
            "voxcpm2",
        ],
        "default_tts_model": DEFAULT_GEMINI_TTS_MODEL,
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
    if sys.platform == "win32":
        cands = (
            Path.home() / ".local" / "bin" / "uv.exe",
            Path(os.environ.get("LOCALAPPDATA", "")) / "uv" / "uv.exe",
            Path.home() / ".cargo" / "bin" / "uv.exe",
        )
        for cand in cands:
            if cand.is_file():
                return str(cand)
        return None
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


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _is_trusted_github_origin_url(remote_url: str, expected_repo: str) -> bool:
    clean_url = (remote_url or "").strip()
    repo = (expected_repo or "").strip().strip("/")
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo):
        return False
    pattern = rf"^(?:https://github\.com/|git@github\.com:|ssh://git@github\.com/){re.escape(repo)}(?:\.git)?/?$"
    return bool(re.fullmatch(pattern, clean_url, flags=re.IGNORECASE))


def _fetch_latest_github_version(repo: str, current_version: str) -> dict:
    """Fetch latest release from GitHub API, with rate-limit/404 fallback to release redirect & raw VERSION."""
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo):
        raise ValueError(f"Invalid GitHub repo identifier: {repo}")
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": f"Sonora/{current_version}",
    }
    gh_token = os.environ.get("GITHUB_TOKEN", "").strip()
    if gh_token:
        headers["Authorization"] = f"Bearer {gh_token}"
    release_api = f"https://api.github.com/repos/{repo}/releases/latest"
    req = urllib.request.Request(release_api, headers=headers, method="GET")
    open_fn = urllib.request.build_opener(_NoRedirectHandler()).open if gh_token else urllib.request.urlopen
    try:
        with open_fn(req, timeout=5) as resp:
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

    # Fallback 2: read raw main/VERSION directly (source checkouts only — frozen desktop
    # packages must never advertise unreleased main commits before a tagged Release exists).
    if IS_FROZEN:
        return {
            "latest_version": "",
            "release_url": f"https://github.com/{repo}/releases",
            "release_notes": "",
            "published_at": "",
            "source": "github_release_unavailable",
        }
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
    is_git_repo = (not IS_FROZEN) and (BASE_DIR / ".git").exists()
    can_one_click = is_git_repo and shutil.which("git") is not None
    current_version = _read_app_version()
    if os.environ.get("SONORA_DISABLE_UPDATE_CHECK", "0").strip().lower() in ("1", "true", "yes", "on"):
        return {
            "ok": False,
            "disabled": True,
            "current_version": current_version,
            "latest_version": "",
            "has_update": False,
            "release_url": f"https://github.com/{GITHUB_REPO}/releases",
            "release_notes": "",
            "published_at": "",
            "is_git_repo": is_git_repo,
            "can_one_click_update": False,
            "source": "disabled",
            "error": "",
        }
    now = time.monotonic()

    if not force:
        with _UPDATE_CACHE_LOCK:
            if _UPDATE_CACHE is not None and (now - _UPDATE_CACHE[0]) < _UPDATE_CHECK_TTL_SEC:
                cached = dict(_UPDATE_CACHE[1])
                cached["current_version"] = current_version
                cached["is_git_repo"] = is_git_repo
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
            "is_git_repo": is_git_repo,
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
            "is_git_repo": is_git_repo,
            "can_one_click_update": can_one_click,
            "source": "error",
            "error": str(exc)[:300],
        }


def _stage_frontend_update(frontend_dir: Path, npm_bin: str):
    """Build on the same volume. Keep the last working dist if Vite fails."""
    dist = frontend_dir / "dist"
    with tempfile.TemporaryDirectory(dir=frontend_dir, prefix=".update-") as directory:
        staged = Path(directory) / "dist"
        _run_update_cmd([npm_bin, "run", "build", "--", "--outDir", str(staged)],
                        "构建前端界面", timeout=180, cwd=frontend_dir)
        if not (staged / "index.html").is_file() or not any(staged.glob("assets/*.js")):
            raise RuntimeError("更新包缺少前端资源")
        backup = frontend_dir / ".dist-previous"
        if dist.exists():
            if backup.exists():
                raise RuntimeError("旧版前端备份尚未恢复")
            dist.rename(backup)
        try:
            staged.rename(dist)
        except Exception:
            if backup.exists() and not dist.exists():
                backup.rename(dist)
            raise
        if backup.exists():
            shutil.rmtree(backup, ignore_errors=True)


def _collect_busy_engines() -> List[str]:
    busy_engines: List[str] = []
    if breeze_manager.is_busy():
        busy_engines.append("Breeze TTS")
    if addon_manager.is_busy():
        busy_engines.append("audio.cpp 扩展模型")
    if sfx_manager.is_busy():
        busy_engines.append("Stable Audio 音效")
    if local_llm_manager.is_busy():
        busy_engines.append("本地大模型")
    if flash_native.worker.installation().get("installing"):
        busy_engines.append("ACE 原生引擎维护/下载")
    elif flash_native.worker.running() or flash_native.worker.sessions:
        try:
            flash_native.worker.require_idle()
        except HTTPException:
            busy_engines.append("ACE 原生引擎")
    # Also guard active Agent runs and queued/running Remote Control tasks before self-update.
    rt = globals().get("agent_runtime")
    if rt is not None:
        try:
            with rt._active_lock:
                if any(t.is_alive() for t in getattr(rt, "_threads", {}).values()):
                    busy_engines.append("AI 制作人 Agent")
        except Exception:
            pass
    rm = globals().get("remote_manager")
    if rm is not None:
        try:
            tasks_queue = getattr(rm, "tasks", None)
            if tasks_queue is not None:
                has_active_remote = tasks_queue.get_active_record() is not None
                if not has_active_remote:
                    has_active_remote = any(
                        getattr(rec, "status", "") in ("queued", "running")
                        for rec in tasks_queue.list_records()
                    )
                if has_active_remote:
                    busy_engines.append("远程控制任务")
        except Exception:
            pass
    return busy_engines


@app.post("/api/app/update")
def api_app_update():
    """Safely fast-forward pull latest Sonora code and update changed deps/frontend."""
    global _UPDATE_CACHE
    if not _UPDATE_LOCK.acquire(blocking=False):
        raise HTTPException(status_code=409, detail="正在执行更新，请等待当前更新完成。")
    try:
        if IS_FROZEN or not (BASE_DIR / ".git").exists() or shutil.which("git") is None:
            raise HTTPException(
                status_code=400,
                detail="当前为独立安装包（或非 Git 仓库），请前往 GitHub Release 页面下载新版安装包更新。",
            )

        busy_engines = _collect_busy_engines()
        if busy_engines:
            raise HTTPException(
                status_code=409,
                detail=f"当前有任务正在运行（{' / '.join(busy_engines)}），请等待完成或取消后再执行更新。",
            )

        remote_url = _run_update_cmd(["git", "remote", "get-url", "origin"], "检查远端仓库", timeout=15).strip()
        expected_repo = GITHUB_REPO.strip().strip("/")
        if not _is_trusted_github_origin_url(remote_url, expected_repo):
            raise HTTPException(
                status_code=400,
                detail=f"origin 远端不是受信任的官方仓库（期望 {expected_repo}，实际 {remote_url or '空'}），已中止一键更新。",
            )

        current_branch = _run_update_cmd(["git", "rev-parse", "--abbrev-ref", "HEAD"], "检查当前分支", timeout=10).strip()
        if not current_branch or current_branch == "HEAD" or not re.fullmatch(r"[A-Za-z0-9._/\-]+", current_branch):
            raise HTTPException(
                status_code=400,
                detail="当前处于分离头指针（detached HEAD）状态或分支名异常，已中止一键更新。",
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

        if flash_native.worker.running():
            try:
                flash_native.worker.release()
            except HTTPException as exc:
                raise HTTPException(status_code=409, detail=f"无法释放 ACE 原生引擎：{exc.detail}") from exc

        old_version = _read_app_version()
        old_head = _run_update_cmd(["git", "rev-parse", "HEAD"], "读取当前版本提交", timeout=10).strip()
        watched_files = (
            BASE_DIR / "requirements.txt",
            BASE_DIR / "VERSION",
            BASE_DIR / "frontend" / "package-lock.json",
        )
        old_hashes = {p: _file_sha256(p) for p in watched_files}

        _run_update_cmd(["git", "fetch", "origin", current_branch], "拉取远端更新 (git fetch)", timeout=60)
        _run_update_cmd(["git", "pull", "--ff-only", "origin", current_branch], "合并最新代码 (git pull --ff-only)", timeout=60)

        new_head = _run_update_cmd(["git", "rev-parse", "HEAD"], "读取更新后提交", timeout=10).strip()
        new_version = _read_app_version()
        new_hashes = {p: _file_sha256(p) for p in watched_files}

        deps_updated = False
        frontend_rebuilt = False
        try:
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

            frontend_dir = BASE_DIR / "frontend"
            if old_head != new_head and (frontend_dir / "package.json").is_file():
                changed_frontend = False
                try:
                    diff_out = _run_update_cmd(
                        ["git", "diff", "--name-only", old_head, new_head, "--", "frontend/"],
                        "检查前端改动",
                        timeout=15,
                    )
                    changed_frontend = bool(diff_out.strip())
                except HTTPException:
                    changed_frontend = True
                npm_bin = shutil.which("npm")
                if npm_bin is None:
                    if changed_frontend:
                        raise HTTPException(
                            status_code=500,
                            detail="本次更新包含前端代码变更，但系统未找到 npm，无法重新构建前端界面。请安装 Node.js/npm 后重试更新。",
                        )
                elif changed_frontend or not (frontend_dir / "dist" / "index.html").is_file():
                    lock_path = frontend_dir / "package-lock.json"
                    if not (frontend_dir / "node_modules").is_dir() or new_hashes[lock_path] != old_hashes[lock_path]:
                        npm_install_cmd = [npm_bin, "ci"] if lock_path.is_file() else [npm_bin, "install"]
                        _run_update_cmd(npm_install_cmd, "安装前端依赖", timeout=180, cwd=frontend_dir)
                    _stage_frontend_update(frontend_dir, npm_bin)
                    frontend_rebuilt = True
        except Exception as exc:
            # Roll back so a failed dependency/build step never leaves new backend code with an old frontend/env.
            if old_head and re.fullmatch(r"[0-9a-fA-F]{7,40}", old_head) and old_head != new_head:
                rb_ok = False
                try:
                    _run_update_cmd(["git", "reset", "--keep", old_head], "回滚到更新前版本", timeout=30)
                    rb_ok = True
                except Exception as rb_exc:
                    logger.error("App update rollback failed (%s); manual recovery: git reset --keep %s", rb_exc, old_head)
                if rb_ok:
                    logger.error(
                        "App update failed after pull; git reset to %s (deps=%s frontend=%s): %s",
                        old_head, deps_updated, frontend_rebuilt, exc,
                    )
                    mutated = []
                    if deps_updated:
                        mutated.append("Python 依赖")
                    if frontend_rebuilt:
                        mutated.append("前端构建产物（dist）")
                    if mutated:
                        rb_msg = f"更新失败，代码已回滚至旧提交，但以下环境已发生变更需手动核对或重装：{'、'.join(mutated)}。详情已写入应用日志。"
                    else:
                        rb_msg = "更新在后续步骤失败，代码已回滚至更新前版本（依赖与构建产物未变更）。详情已写入应用日志。"
                    raise HTTPException(status_code=500, detail=rb_msg) from exc
                raise HTTPException(
                    status_code=500,
                    detail=f"更新失败且自动回滚未成功，请手动执行：git reset --keep {old_head}",
                ) from exc
            logger.error("App update failed before pull completed: %s", exc)
            raise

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
            "restart_required": updated,
            "message": msg,
        }
    finally:
        _UPDATE_LOCK.release()


class StudioStateReq(BaseModel):
    state: Dict[str, Any]
    # Client-side save timestamp (epoch ms). Stored alongside the state so the frontend can
    # resolve "local vs server" conflicts by recency instead of guessing from record counts.
    saved_at: Optional[float] = None


def _state_meta_path() -> Path:
    return STUDIO_STATE_FILE.with_name(STUDIO_STATE_FILE.name + ".meta.json")


def _read_state_saved_at() -> int:
    meta = _state_meta_path()
    try:
        if meta.is_file():
            data = json.loads(meta.read_text(encoding="utf-8"))
            val = float(data.get("saved_at") or 0)
            if math.isfinite(val) and val > 0:
                return int(val)
    except Exception:
        pass
    try:
        if STUDIO_STATE_FILE.is_file():
            return int(STUDIO_STATE_FILE.stat().st_mtime * 1000)
    except OSError:
        pass
    return 0


def _write_state_saved_at(saved_at: float) -> int:
    val = saved_at if (math.isfinite(saved_at) and saved_at > 0) else time.time() * 1000.0
    ts = int(val)
    try:
        _atomic_write_bytes(
            _state_meta_path(),
            json.dumps({"saved_at": ts, "server_time": int(time.time() * 1000)}).encode("utf-8"),
        )
    except OSError as exc:
        logger.warning("Failed to persist studio state meta: %s", exc)
    return ts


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
                        "saved_at": _read_state_saved_at(),
                    }
            except Exception as exc:
                logger.warning("Failed reading %s; attempting legacy recovery: %s", STUDIO_STATE_FILE, exc)

        recovered, source = _recover_legacy_wkwebview_state()
        if recovered is not None:
            scrubbed, _ = _scrub_state_secrets(recovered, migrate_to_env=True)
            payload = json.dumps(scrubbed, ensure_ascii=False, indent=2).encode("utf-8")
            _atomic_write_bytes(STUDIO_STATE_FILE, payload)
            meta_ts = _write_state_saved_at(time.time() * 1000.0)
            return {
                "ok": True,
                "state": scrubbed,
                "recovered_from_legacy": True,
                "source": source,
                "saved_at": meta_ts,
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
        raise HTTPException(status_code=413, detail="工作台状态数据超过 20MB 上限。")
    saved_at_in = req.saved_at
    if saved_at_in is not None and (not math.isfinite(float(saved_at_in)) or float(saved_at_in) <= 0):
        raise HTTPException(status_code=400, detail="saved_at must be a positive epoch-millisecond timestamp.")
    with _STATE_LOCK:
        _atomic_write_bytes(STUDIO_STATE_FILE, payload)
        saved_ts = _write_state_saved_at(float(saved_at_in) if saved_at_in is not None else time.time() * 1000.0)
    return {"ok": True, "saved_bytes": len(payload), "saved_at": saved_ts}


class GeminiKeyReq(BaseModel):
    api_key: str = Field(default="", max_length=512)
    base_url: str = Field(default="", max_length=512)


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


@app.post("/api/settings/openai-key")
def api_set_openai_key(req: GeminiKeyReq):
    """Save or clear official OPENAI_API_KEY in local .env (0600); isolated from OPENAI_COMPAT_API_KEY."""
    val = req.api_key.strip()
    if val and not re.fullmatch(r"[A-Za-z0-9_\-\.:+/=]+", val):
        raise HTTPException(
            status_code=400,
            detail="API Key 格式不合法（不能包含空格、引号、换行或 Shell 特殊字符）。",
        )
    _write_dotenv_key("OPENAI_API_KEY", val)
    with _ENV_LOCK:
        if val:
            os.environ["OPENAI_API_KEY"] = val
        else:
            os.environ.pop("OPENAI_API_KEY", None)
    return {
        "ok": True,
        "has_openai_key": bool(val),
        "openai_api_key_masked": _mask_secret(val),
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
    raw_base_url = getattr(req, "base_url", "") or ""
    bound_host = ""
    if val and raw_base_url.strip():
        _validate_openai_compat_url(raw_base_url)
        cand_host = _normalize_url_host(raw_base_url)
        if cand_host and not _is_loopback_host(cand_host):
            bound_host = cand_host
    if val:
        _write_dotenv_key("OPENAI_COMPAT_API_KEY", val)
        # Replace (not accumulate) bound custom host so replacing a key never keeps authorizing a stale host.
        next_hosts = bound_host if bound_host else ""
        _write_dotenv_key("OPENAI_COMPAT_API_HOSTS", next_hosts)
        with _ENV_LOCK:
            os.environ["OPENAI_COMPAT_API_KEY"] = val
            if next_hosts:
                os.environ["OPENAI_COMPAT_API_HOSTS"] = next_hosts
            else:
                os.environ.pop("OPENAI_COMPAT_API_HOSTS", None)
    else:
        _write_dotenv_key("OPENAI_COMPAT_API_KEY", "")
        _write_dotenv_key("OPENAI_COMPAT_API_HOSTS", "")
        with _ENV_LOCK:
            os.environ.pop("OPENAI_COMPAT_API_KEY", None)
            os.environ.pop("OPENAI_COMPAT_API_HOSTS", None)
    return {
        "ok": True,
        "has_llm_api_key": bool(val),
        "llm_api_key_masked": _mask_secret(val),
        "bound_host": bound_host,
    }


@app.get("/api/local/inference/status")
def inference_status():
    """Report owned worker RSS separately from MLX allocator samples."""
    native = flash_native.worker
    result = {}
    for name, manager in (("flash", native), ("addons", addon_manager),
                          ("breeze", breeze_manager), ("sfx", sfx_manager)):
        proc = manager.process if manager is native else manager._proc
        alive = proc is not None and proc.poll() is None
        busy = bool(native.sessions) and alive if manager is native else manager.is_busy()
        row = dict(running=alive, busy=busy, rssMiB=None)
        if alive and sys.platform == "darwin":
            try:
                rss = subprocess.check_output(
                    ["/bin/ps", "-o", "rss=", "-p", str(proc.pid)],
                    stderr=subprocess.DEVNULL, timeout=1,
                )
                row["rssMiB"] = round(int(rss) / 1024, 1)
            except (OSError, ValueError, subprocess.SubprocessError):
                pass
        result[name] = row
    result["flash"]["mlxMemory"] = native.memory if result["flash"]["running"] else None
    result["addons"]["task"] = _enrich_addon_task_status(addon_manager.get_task_status())
    return result


@app.get("/api/settings/memory-policy")
def api_get_memory_policy():
    return {
        "ok": True,
        "auto_evict_idle_models": _auto_evict_enabled(),
        "idle_unload_minutes": _idle_unload_minutes(),
    }


@app.post("/api/settings/memory-policy")
def api_set_memory_policy(req: MemoryPolicyReq):
    """Toggle single-slot heavy-model eviction and idle auto-unload timeout."""
    if req.auto_evict_idle_models is not None:
        val = "1" if req.auto_evict_idle_models else "0"
        _write_dotenv_key("SONORA_AUTO_EVICT_IDLE", val)
        with _ENV_LOCK:
            os.environ["SONORA_AUTO_EVICT_IDLE"] = val
        if req.auto_evict_idle_models:
            running_flags = [
                ("flash", flash_native.worker.running()),
                ("addons", addon_manager.is_running()),
                ("sfx", sfx_manager.is_running()),
                ("breeze", breeze_manager.is_running()),
            ]
            active = next((name for name, r in running_flags if r), None)
            if active is not None:
                _activate_heavy_audio_slot(active)  # type: ignore[arg-type]
    if req.idle_unload_minutes is not None:
        m_val = str(int(req.idle_unload_minutes))
        _write_dotenv_key("SONORA_IDLE_UNLOAD_MINUTES", m_val)
        with _ENV_LOCK:
            os.environ["SONORA_IDLE_UNLOAD_MINUTES"] = m_val
    return {
        "ok": True,
        "auto_evict_idle_models": _auto_evict_enabled(),
        "idle_unload_minutes": _idle_unload_minutes(),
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


def cosyvoice3_tts_call(
    text: str,
    style: str = "",
    ref_audio_url: Optional[str] = None,
    ref_text: str = "",
    speed: float = 1.0,
    seed: Optional[int] = None,
    lora_path: Optional[str] = None,
    lora_scale: float = 1.0,
) -> bytes:
    """Synthesize speech using local CosyVoice3 (Apache-2.0) via audiocpp_addons."""
    if not addon_manager.is_installed("cosyvoice3_vc"):
        raise HTTPException(
            status_code=400,
            detail="CosyVoice3 本地模型尚未安装，请先在「引擎与设置 → 引擎与模型」中下载 CosyVoice3。",
        )
    ref_url = (ref_audio_url or "").strip()
    if not ref_url:
        raise HTTPException(
            status_code=400,
            detail="CosyVoice3 需要参考音频（Zero-Shot 克隆）来生成音色，请先选择带参考音频的音色或上传 3-15 秒参考音频。",
        )
    resolved_lora = _resolve_safe_lora_path(lora_path)
    ref_path = resolve_local_audio(ref_url)
    _touch_heavy_activity("addons")
    try:
        with addon_manager.task_cancel_scope("tts"):
            call_kwargs: Dict[str, Any] = {
                "text": text,
                "ref_audio_path": ref_path,
                "ref_text": ref_text,
                "instruct": style,
                "speed": speed,
                "seed": seed,
            }
            if resolved_lora:
                call_kwargs["lora_path"] = resolved_lora
                call_kwargs["lora_scale"] = float(lora_scale)
            return _call_with_supported_kwargs(addon_manager.synthesize_tts_cosyvoice3, **call_kwargs)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        if "TASK_CANCELLED" in str(exc):
            raise HTTPException(status_code=499, detail="任务已取消") from exc
        raise HTTPException(status_code=500, detail=f"CosyVoice3 语音合成失败：{exc}") from exc
    finally:
        _touch_heavy_activity("addons")


def _normalize_emotion_vector(raw: Any) -> Optional[str]:
    """Validate and serialize an 8D IndexTTS-2.5 emotion vector as comma-separated floats."""
    if raw is None or raw == "":
        return None
    vals: List[float] = []
    if isinstance(raw, str):
        parts = [p.strip() for p in raw.split(",") if p.strip()]
    elif isinstance(raw, (list, tuple)):
        parts = list(raw)
    else:
        raise HTTPException(status_code=400, detail="emotion_vector 必须为 8 维浮点数组或逗号分隔字符串。")
    if len(parts) != 8:
        raise HTTPException(status_code=400, detail="emotion_vector 必须恰好包含 8 个浮点数。")
    for item in parts:
        try:
            v = float(item)
        except (TypeError, ValueError) as exc:
            raise HTTPException(status_code=400, detail="emotion_vector 包含无效数字。") from exc
        if not math.isfinite(v) or v < 0.0 or v > 2.0:
            raise HTTPException(status_code=400, detail="emotion_vector 元素需为 [0.0, 2.0] 范围内的有限浮点数。")
        vals.append(v)
    return ",".join(f"{v:.4g}" for v in vals)


def _map_indextts_lang(language: str) -> str:
    low = (language or "").strip().lower()
    if low.startswith("zh"):
        return "zh"
    if low.startswith("en"):
        return "en"
    if low.startswith("ja"):
        return "ja"
    if low.startswith("es"):
        return "es"
    if low.startswith("ar"):
        return "ar"
    return "auto"


def _format_voxcpm2_text(text: str, style_prefix: str = "", *, ultimate_clone: bool = False) -> str:
    """Apply VoxCPM2 text_prefix contract: prepend `(style)` unless ultimate_clone or already prefixed."""
    clean = (text or "").strip()
    if not clean or ultimate_clone:
        return clean
    pref = (style_prefix or "").strip()
    if not pref:
        return clean
    if clean.startswith(("(", "（")):
        return clean
    pref_clean = pref.strip("()（）").replace(")", "）")
    return f"({pref_clean}){clean}" if pref_clean else clean


def _call_with_supported_kwargs(fn: Any, **kwargs: Any) -> Any:
    """Invoke an engine method passing only kwargs accepted by its signature (or all if **kwargs)."""
    try:
        sig = inspect.signature(fn)
    except (TypeError, ValueError):
        return fn(**kwargs)
    params = sig.parameters
    if any(p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values()):
        return fn(**kwargs)
    filtered = {k: v for k, v in kwargs.items() if k in params}
    return fn(**filtered)


def fish_s2_tts_call(
    text: str,
    ref_audio_url: Optional[str] = None,
    ref_text: str = "",
    language: str = "zh-CN",
    seed: Optional[int] = None,
    prefer_bf16: bool = False,
    polyphone_fixes: Optional[Dict[str, str]] = None,
    lora_path: Optional[str] = None,
    lora_scale: float = 1.0,
) -> bytes:
    """Synthesize 44.1kHz speech via local Fish Audio S2 Pro (inline acting tags, zero-shot clone)."""
    spoken_text = apply_polyphone_fixes(text, polyphone_fixes).strip()
    if not spoken_text:
        raise HTTPException(status_code=400, detail="台词为空，请先输入要合成的内容。")
    has_q8 = _addon_installed("fish_s2_pro")
    has_bf16 = _addon_installed("fish_s2_pro_bf16")
    if not (has_q8 or has_bf16):
        raise HTTPException(
            status_code=400,
            detail="Fish Audio S2 Pro 本地模型尚未安装，请先在「引擎与设置 → 引擎与模型」中下载。",
        )
    if not hasattr(addon_manager, "synthesize_tts_fish_s2"):
        raise HTTPException(status_code=503, detail="当前 addon 引擎不支持 Fish Audio S2 Pro 合成。")
    resolved_lora = _resolve_safe_lora_path(lora_path)
    use_bf16 = bool((prefer_bf16 and has_bf16) or (has_bf16 and not has_q8))
    ref_wav: Optional[Path] = None
    resolved_ref_text = ""
    if (ref_audio_url or "").strip():
        ref_wav, resolved_ref_text = prepare_breeze_ref(ref_audio_url, ref_text, language)
        if not resolved_ref_text.strip():
            raise HTTPException(
                status_code=400,
                detail="Fish Audio S2 Pro 零样本克隆需要参考音频对应的台词文本（ref_text）。",
            )
    _touch_heavy_activity("addons")
    try:
        with addon_manager.task_cancel_scope("tts"):
            call_kwargs: Dict[str, Any] = {
                "text": spoken_text,
                "ref_audio_path": ref_wav,
                "ref_text": resolved_ref_text,
                "seed": seed,
                "prefer_bf16": use_bf16,
            }
            if resolved_lora:
                call_kwargs["lora_path"] = resolved_lora
                call_kwargs["lora_scale"] = float(lora_scale)
            return _call_with_supported_kwargs(addon_manager.synthesize_tts_fish_s2, **call_kwargs)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        if "TASK_CANCELLED" in str(exc):
            raise HTTPException(status_code=499, detail="任务已取消") from exc
        raise HTTPException(status_code=500, detail=f"Fish Audio S2 Pro 语音合成失败：{exc}") from exc
    finally:
        _touch_heavy_activity("addons")


def indextts25_tts_call(
    text: str,
    ref_audio_url: Optional[str] = None,
    *,
    style: str = "",
    emotion_text: str = "",
    emotion_audio_url: Optional[str] = None,
    emotion_vector: Optional[Any] = None,
    emotion_alpha: Optional[float] = None,
    duration_scale: Optional[float] = None,
    language: str = "zh-CN",
    seed: Optional[int] = None,
    polyphone_fixes: Optional[Dict[str, str]] = None,
) -> bytes:
    """Synthesize 22.05kHz speech via IndexTTS-2.5 with disentangled emotion control & ADR duration_scale."""
    spoken_text = apply_polyphone_fixes(text, polyphone_fixes).strip()
    if not spoken_text:
        raise HTTPException(status_code=400, detail="台词为空，请先输入要合成的内容。")
    if not _addon_installed("indextts25"):
        raise HTTPException(
            status_code=400,
            detail="IndexTTS-2.5 本地模型尚未安装，请先在「引擎与设置 → 引擎与模型」中下载。",
        )
    if not hasattr(addon_manager, "synthesize_tts_indextts25"):
        raise HTTPException(status_code=503, detail="当前 addon 引擎不支持 IndexTTS-2.5 合成。")
    ref_url = (ref_audio_url or "").strip()
    if not ref_url:
        raise HTTPException(
            status_code=400,
            detail="IndexTTS-2.5 必须提供参考音频（ref_audio）来提取音色。",
        )
    ref_path = resolve_local_audio(ref_url)
    emo_path = resolve_local_audio(emotion_audio_url.strip()) if (emotion_audio_url or "").strip() else None
    norm_vec = _normalize_emotion_vector(emotion_vector)
    eff_emo_text = (emotion_text or "").strip()
    if not eff_emo_text and not norm_vec and emo_path is None and (style or "").strip():
        eff_emo_text = style.strip()
    eff_alpha = float(emotion_alpha) if emotion_alpha is not None else 0.8
    _touch_heavy_activity("addons")
    try:
        with addon_manager.task_cancel_scope("tts"):
            return _call_with_supported_kwargs(
                addon_manager.synthesize_tts_indextts25,
                text=spoken_text,
                ref_audio_path=ref_path,
                emotion_audio_path=emo_path,
                emotion_text=eff_emo_text,
                emotion_vector=norm_vec,
                emotion_alpha=eff_alpha,
                duration_scale=duration_scale,
                language=_map_indextts_lang(language),
                seed=seed,
            )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        if "TASK_CANCELLED" in str(exc):
            raise HTTPException(status_code=499, detail="任务已取消") from exc
        raise HTTPException(status_code=500, detail=f"IndexTTS-2.5 语音合成失败：{exc}") from exc
    finally:
        _touch_heavy_activity("addons")


def voxcpm2_tts_call(
    text: str,
    *,
    style: str = "",
    voice_persona: str = "",
    ref_audio_url: Optional[str] = None,
    ref_text: str = "",
    language: str = "zh-CN",
    guidance_scale: Optional[float] = None,
    ultimate_clone: bool = False,
    seed: Optional[int] = None,
    polyphone_fixes: Optional[Dict[str, str]] = None,
    lora_path: Optional[str] = None,
    lora_scale: float = 1.0,
) -> bytes:
    """Synthesize 48kHz speech via VoxCPM2 (Voice Design, Controllable Clone, or Ultimate Clone)."""
    spoken_text = apply_polyphone_fixes(text, polyphone_fixes).strip()
    if not spoken_text:
        raise HTTPException(status_code=400, detail="台词为空，请先输入要合成的内容。")
    if not _addon_installed("voxcpm2"):
        raise HTTPException(
            status_code=400,
            detail="VoxCPM2 48kHz 本地模型尚未安装，请先在「引擎与设置 → 引擎与模型」中下载。",
        )
    if not hasattr(addon_manager, "synthesize_tts_voxcpm2"):
        raise HTTPException(status_code=503, detail="当前 addon 引擎不支持 VoxCPM2 合成。")
    resolved_lora = _resolve_safe_lora_path(lora_path)

    ref_wav: Optional[Path] = None
    resolved_ref_text = ""
    has_ref = bool((ref_audio_url or "").strip())
    if has_ref:
        if ultimate_clone:
            ref_wav, resolved_ref_text = prepare_breeze_ref(ref_audio_url, ref_text, language)
            if not resolved_ref_text.strip():
                raise HTTPException(
                    status_code=400,
                    detail="VoxCPM2 Ultimate Clone 模式需要参考音频对应的台词文本（ref_text）。",
                )
        else:
            ref_wav = resolve_local_audio(ref_audio_url.strip())
    style_parts = [p.strip() for p in (voice_persona or "", style or "") if p and p.strip()]
    merged_style = "，".join(style_parts)
    if not has_ref and not merged_style and not spoken_text.startswith(("(", "（")):
        merged_style = "自然清晰的普通话配音" if re.search(r"[\u4e00-\u9fff]", spoken_text) else "Warm clear studio narrator"
    formatted_text = _format_voxcpm2_text(spoken_text, merged_style, ultimate_clone=bool(ultimate_clone and has_ref))
    eff_guidance = float(guidance_scale) if guidance_scale is not None else 2.0
    _touch_heavy_activity("addons")
    try:
        with addon_manager.task_cancel_scope("tts"):
            call_kwargs: Dict[str, Any] = {
                "text": formatted_text,
                "style": "",
                "ref_audio_path": ref_wav,
                "ref_text": resolved_ref_text,
                "guidance_scale": eff_guidance,
                "ultimate_clone": bool(ultimate_clone and has_ref),
                "seed": seed,
            }
            if resolved_lora:
                call_kwargs["lora_path"] = resolved_lora
                call_kwargs["lora_scale"] = float(lora_scale)
            return _call_with_supported_kwargs(addon_manager.synthesize_tts_voxcpm2, **call_kwargs)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        if "TASK_CANCELLED" in str(exc):
            raise HTTPException(status_code=499, detail="任务已取消") from exc
        raise HTTPException(status_code=500, detail=f"VoxCPM2 语音合成失败：{exc}") from exc
    finally:
        _touch_heavy_activity("addons")


def _dispatch_local_speech_wav(
    eff_model: str,
    *,
    text: str,
    style: str = "",
    voice_persona: str = "",
    ref_audio: Optional[str] = None,
    ref_text: str = "",
    language: str = "zh-CN",
    guidance_scale: Optional[float] = None,
    seed: Optional[int] = None,
    polyphone_fixes: Optional[Dict[str, str]] = None,
    speed: Optional[float] = None,
    emotion_text: str = "",
    emotion_audio_url: Optional[str] = None,
    emotion_vector: Optional[Any] = None,
    emotion_alpha: Optional[float] = None,
    duration_scale: Optional[float] = None,
    ultimate_clone: bool = False,
    prefer_bf16: bool = False,
    lora_path: Optional[str] = None,
    lora_scale: float = 1.0,
) -> bytes:
    if eff_model == "breeze-tts-2":
        wav_bytes = breeze_tts_call(
            text,
            style=style,
            voice_persona=voice_persona,
            ref_audio_url=ref_audio,
            ref_text=ref_text,
            language=language,
            guidance_scale=guidance_scale,
            seed=seed,
            polyphone_fixes=polyphone_fixes,
        )
        return _apply_wav_speed(wav_bytes, speed)
    if eff_model == "cosyvoice3-tts":
        return cosyvoice3_tts_call(
            text,
            style=style,
            ref_audio_url=ref_audio,
            ref_text=ref_text,
            speed=speed if speed is not None else 1.0,
            seed=seed,
            lora_path=lora_path,
            lora_scale=lora_scale,
        )
    if eff_model == "fish-s2-pro":
        wav_bytes = fish_s2_tts_call(
            text,
            ref_audio_url=ref_audio,
            ref_text=ref_text,
            language=language,
            seed=seed,
            prefer_bf16=prefer_bf16,
            polyphone_fixes=polyphone_fixes,
            lora_path=lora_path,
            lora_scale=lora_scale,
        )
        return _apply_wav_speed(wav_bytes, speed)
    if eff_model == "indextts-2.5":
        wav_bytes = indextts25_tts_call(
            text,
            ref_audio_url=ref_audio,
            style=style,
            emotion_text=emotion_text,
            emotion_audio_url=emotion_audio_url,
            emotion_vector=emotion_vector,
            emotion_alpha=emotion_alpha,
            duration_scale=duration_scale,
            language=language,
            seed=seed,
            polyphone_fixes=polyphone_fixes,
        )
        return _apply_wav_speed(wav_bytes, speed)
    if eff_model == "voxcpm2":
        wav_bytes = voxcpm2_tts_call(
            text,
            style=style,
            voice_persona=voice_persona,
            ref_audio_url=ref_audio,
            ref_text=ref_text,
            language=language,
            guidance_scale=guidance_scale,
            ultimate_clone=ultimate_clone,
            seed=seed,
            polyphone_fixes=polyphone_fixes,
            lora_path=lora_path,
            lora_scale=lora_scale,
        )
        return _apply_wav_speed(wav_bytes, speed)
    raise HTTPException(status_code=400, detail=f"不支持的本地语音模型：{eff_model}")


def _sse_event(event_name: str, data: Dict[str, Any]) -> str:
    payload = {"type": event_name, **data}
    return f"event: {event_name}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"


def _extract_wav_pcm_mono(wav_bytes: bytes) -> Tuple[bytes, int]:
    """Extract mono pcm_s16le payload & sample rate from WAV bytes for single-chunk SSE fallback."""
    try:
        with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
            sr = int(wf.getframerate() or 24000)
            nch = int(wf.getnchannels() or 1)
            sw = int(wf.getsampwidth() or 2)
            frames = wf.readframes(wf.getnframes())
            if sw == 2 and nch == 1:
                return frames, sr
            if sw == 2 and nch == 2:
                samples = array.array("h")
                samples.frombytes(frames)
                mono = array.array("h", ((samples[i] + samples[i + 1]) // 2 for i in range(0, len(samples) - 1, 2)))
                return mono.tobytes(), sr
    except Exception:
        pass
    return (wav_bytes[44:] if len(wav_bytes) > 44 and wav_bytes.startswith(b"RIFF") else wav_bytes), 24000


def _measure_wav_peak_and_lufs(wav_path: Path) -> Tuple[float, float]:
    """Return (peak_db, lufs) with safe fallback if ffmpeg metrics probe is unavailable."""
    metrics = _measure_wav_loudness_metrics(wav_path, target_lufs=SPEECH_TARGET_LUFS)
    if metrics is not None:
        lufs_val, tp_val = metrics
        return (round(tp_val, 2) if tp_val is not None else -1.2, round(lufs_val, 2))
    peak_db = -1.2
    try:
        with wave.open(str(wav_path), "rb") as wf:
            if wf.getsampwidth() == 2:
                samples = array.array("h")
                samples.frombytes(wf.readframes(wf.getnframes()))
                if samples:
                    peak = max(abs(int(s)) for s in samples)
                    peak_db = round(20.0 * math.log10(max(1, peak) / 32768.0), 2)
    except Exception:
        pass
    return peak_db, round(float(SPEECH_TARGET_LUFS), 2)


@app.post("/api/tts")
@app.post("/api/tts/synthesize")
def api_synthesize(req: SynthesizeReq):
    eff_model = (req.model or "").strip() or DEFAULT_GEMINI_TTS_MODEL
    validate_engine_voice(eff_model, req.voice_id, req.ref_audio, req.voice_persona)
    if eff_model in LOCAL_SPEECH_MODELS:
        wav_bytes = _dispatch_local_speech_wav(
            eff_model,
            text=req.text,
            style=req.style,
            voice_persona=req.voice_persona,
            ref_audio=req.ref_audio,
            ref_text=req.ref_text,
            language=req.language,
            guidance_scale=req.guidance_scale,
            seed=req.seed,
            polyphone_fixes=req.polyphone_fixes,
            speed=req.speed,
            emotion_text=req.emotion_text,
            emotion_audio_url=req.emotion_audio_url,
            emotion_vector=req.emotion_vector,
            emotion_alpha=req.emotion_alpha,
            duration_scale=req.duration_scale,
            ultimate_clone=req.ultimate_clone,
            prefer_bf16=req.prefer_bf16,
            lora_path=req.lora_path,
            lora_scale=req.lora_scale,
        )
    else:
        key = get_gemini_key()
        wav_bytes = gemini_tts_call(key, eff_model, req.text, req.style, req.voice_id, req.speakers, req.sample_rate)
        wav_bytes = _apply_wav_speed(wav_bytes, req.speed)
    fname = f"take_{uuid.uuid4().hex[:8]}.wav"
    TAKES_DIR.mkdir(parents=True, exist_ok=True)
    out = TAKES_DIR / fname
    out.write_bytes(wav_bytes)
    _finalize_speech_wav(out, tight_rhythm=bool(req.tight_rhythm))
    return {"ok": True, "audio_url": f"/workspace_audio/takes/{fname}", "duration": probe_duration(out), "engine": eff_model}


@app.post("/api/tts/stream")
def api_tts_stream(req: SynthesizeReq):
    """Stream live mono pcm_s16le SSE chunks for Breeze (24k), Fish S2 Pro (44.1k), or VoxCPM2 (48k),
    with single-chunk SSE fallback for offline engines, then master accumulated WAV to -14.0 LUFS."""
    eff_model = (req.model or "").strip() or DEFAULT_GEMINI_TTS_MODEL
    validate_engine_voice(eff_model, req.voice_id, req.ref_audio, req.voice_persona)
    spoken_text = apply_polyphone_fixes(req.text, req.polyphone_fixes).strip()
    if not spoken_text:
        raise HTTPException(status_code=400, detail="台词为空，请先输入要合成的内容。")

    # Pre-validate & prepare engine-specific inputs before opening the SSE response so validation
    # errors return clean HTTP 400 JSON instead of broken streams.
    resolved_lora = _resolve_safe_lora_path(req.lora_path)
    stream_mode = "fallback"
    stream_sr = 24000
    prep: Dict[str, Any] = {}

    if eff_model == "breeze-tts-2" and hasattr(breeze_manager, "synthesize_stream"):
        clean_text, adj_style = adapt_text_for_breeze(spoken_text, req.style)
        if not clean_text:
            raise HTTPException(status_code=400, detail="台词为空，请先输入要合成的内容。")
        if len(clean_text) > 900:
            raise HTTPException(status_code=400, detail="单段台词过长（超过 900 字），请改用「长篇剧本」分段合成。")
        _breeze_ready_or_raise()
        ref_wav, resolved_ref_text = prepare_breeze_ref(req.ref_audio, req.ref_text, req.language)
        if ref_wav is not None and not resolved_ref_text.strip():
            raise HTTPException(status_code=400, detail="无法从参考音频中自动识别出台词，请手动填写参考音频台词。")
        if ref_wav is not None:
            instructions = adj_style
        else:
            parts = [p.strip() for p in (req.voice_persona or "", adj_style) if p and p.strip()]
            default_design = (
                "声音清晰自然、沉稳温和的普通话配音"
                if re.search(r"[\u4e00-\u9fff]", clean_text)
                else "Warm, clear, natural studio voice"
            )
            instructions = ", ".join(parts) if parts else default_design
        eff_guidance = (
            req.guidance_scale
            if req.guidance_scale is not None
            else (2.4 if ref_wav is None else (1.3 if instructions.strip() else 1.2))
        )
        stream_mode = "breeze"
        stream_sr = 24000
        prep = {
            "text": clean_text,
            "instructions": instructions,
            "ref_audio_path": ref_wav,
            "ref_text": resolved_ref_text,
            "guidance_scale": eff_guidance,
            "seed": req.seed,
        }
    elif eff_model == "fish-s2-pro" and hasattr(addon_manager, "synthesize_tts_fish_s2_stream"):
        has_q8 = _addon_installed("fish_s2_pro")
        has_bf16 = _addon_installed("fish_s2_pro_bf16")
        if not (has_q8 or has_bf16):
            raise HTTPException(status_code=400, detail="Fish Audio S2 Pro 本地模型尚未安装。")
        ref_wav = None
        resolved_ref_text = ""
        if (req.ref_audio or "").strip():
            ref_wav, resolved_ref_text = prepare_breeze_ref(req.ref_audio, req.ref_text, req.language)
            if not resolved_ref_text.strip():
                raise HTTPException(status_code=400, detail="Fish Audio S2 Pro 零样本克隆需要参考音频文本（ref_text）。")
        stream_mode = "fish"
        stream_sr = 44100
        prep = {
            "text": spoken_text,
            "ref_audio_path": ref_wav,
            "ref_text": resolved_ref_text,
            "seed": req.seed,
            "prefer_bf16": bool((req.prefer_bf16 and has_bf16) or (has_bf16 and not has_q8)),
        }
        if resolved_lora:
            prep["lora_path"] = resolved_lora
            prep["lora_scale"] = float(req.lora_scale)
    elif eff_model == "voxcpm2" and hasattr(addon_manager, "synthesize_tts_voxcpm2_stream"):
        if not _addon_installed("voxcpm2"):
            raise HTTPException(status_code=400, detail="VoxCPM2 48kHz 本地模型尚未安装。")
        ref_wav = None
        resolved_ref_text = ""
        has_ref = bool((req.ref_audio or "").strip())
        if has_ref:
            if req.ultimate_clone:
                ref_wav, resolved_ref_text = prepare_breeze_ref(req.ref_audio, req.ref_text, req.language)
                if not resolved_ref_text.strip():
                    raise HTTPException(status_code=400, detail="VoxCPM2 Ultimate Clone 需要参考音频文本（ref_text）。")
            else:
                ref_wav = resolve_local_audio(req.ref_audio.strip())
        style_parts = [p.strip() for p in (req.voice_persona or "", req.style or "") if p and p.strip()]
        merged_style = "，".join(style_parts)
        if not has_ref and not merged_style and not spoken_text.startswith(("(", "（")):
            merged_style = "自然清晰的普通话配音" if re.search(r"[\u4e00-\u9fff]", spoken_text) else "Warm clear studio narrator"
        formatted_text = _format_voxcpm2_text(spoken_text, merged_style, ultimate_clone=bool(req.ultimate_clone and has_ref))
        stream_mode = "voxcpm2"
        stream_sr = 48000
        prep = {
            "text": formatted_text,
            "style": "",
            "ref_audio_path": ref_wav,
            "ref_text": resolved_ref_text,
            "guidance_scale": float(req.guidance_scale) if req.guidance_scale is not None else 2.0,
            "ultimate_clone": bool(req.ultimate_clone and has_ref),
            "seed": req.seed,
        }
        if resolved_lora:
            prep["lora_path"] = resolved_lora
            prep["lora_scale"] = float(req.lora_scale)

    def _event_gen():
        pcm_buf = bytearray()
        final_sr = stream_sr
        out_path: Optional[Path] = None
        try:
            if stream_mode == "breeze":
                yield _sse_event("meta", {"sample_rate": 24000, "channels": 1, "engine": eff_model})
                _touch_heavy_activity("breeze")
                try:
                    for chunk in _call_with_supported_kwargs(breeze_manager.synthesize_stream, **prep):
                        if not chunk:
                            continue
                        pcm_buf.extend(chunk)
                        yield _sse_event("chunk", {"audio": base64.b64encode(chunk).decode("ascii")})
                finally:
                    _touch_heavy_activity("breeze")
            elif stream_mode == "fish":
                yield _sse_event("meta", {"sample_rate": 44100, "channels": 1, "engine": eff_model})
                _touch_heavy_activity("addons")
                try:
                    with addon_manager.task_cancel_scope("tts"):
                        for chunk in _call_with_supported_kwargs(addon_manager.synthesize_tts_fish_s2_stream, **prep):
                            if not chunk:
                                continue
                            pcm_buf.extend(chunk)
                            yield _sse_event("chunk", {"audio": base64.b64encode(chunk).decode("ascii")})
                finally:
                    _touch_heavy_activity("addons")
            elif stream_mode == "voxcpm2":
                yield _sse_event("meta", {"sample_rate": 48000, "channels": 1, "engine": eff_model})
                _touch_heavy_activity("addons")
                try:
                    with addon_manager.task_cancel_scope("tts"):
                        for chunk in _call_with_supported_kwargs(addon_manager.synthesize_tts_voxcpm2_stream, **prep):
                            if not chunk:
                                continue
                            pcm_buf.extend(chunk)
                            yield _sse_event("chunk", {"audio": base64.b64encode(chunk).decode("ascii")})
                finally:
                    _touch_heavy_activity("addons")
            else:
                if eff_model in LOCAL_SPEECH_MODELS:
                    wav_bytes = _dispatch_local_speech_wav(
                        eff_model,
                        text=req.text,
                        style=req.style,
                        voice_persona=req.voice_persona,
                        ref_audio=req.ref_audio,
                        ref_text=req.ref_text,
                        language=req.language,
                        guidance_scale=req.guidance_scale,
                        seed=req.seed,
                        polyphone_fixes=req.polyphone_fixes,
                        speed=req.speed,
                        emotion_text=req.emotion_text,
                        emotion_audio_url=req.emotion_audio_url,
                        emotion_vector=req.emotion_vector,
                        emotion_alpha=req.emotion_alpha,
                        duration_scale=req.duration_scale,
                        ultimate_clone=req.ultimate_clone,
                        prefer_bf16=req.prefer_bf16,
                        lora_path=resolved_lora,
                        lora_scale=req.lora_scale,
                    )
                else:
                    key = get_gemini_key()
                    wav_bytes = gemini_tts_call(
                        key, eff_model, req.text, req.style, req.voice_id, req.speakers, req.sample_rate
                    )
                    wav_bytes = _apply_wav_speed(wav_bytes, req.speed)
                raw_pcm, final_sr = _extract_wav_pcm_mono(wav_bytes)
                yield _sse_event("meta", {"sample_rate": final_sr, "channels": 1, "engine": eff_model})
                if raw_pcm:
                    pcm_buf.extend(raw_pcm)
                    yield _sse_event("chunk", {"audio": base64.b64encode(raw_pcm).decode("ascii")})

            if not pcm_buf:
                yield _sse_event("error", {"detail": f"{eff_model} 未返回任何音频数据。", "engine": eff_model})
                return

            # Ensure complete int16 frames before writing WAV.
            valid_len = len(pcm_buf) - (len(pcm_buf) % 2)
            raw_bytes = bytes(pcm_buf[:valid_len])
            fname = f"take_{uuid.uuid4().hex[:8]}.wav"
            TAKES_DIR.mkdir(parents=True, exist_ok=True)
            out_path = TAKES_DIR / fname
            with wave.open(str(out_path), "wb") as wf:
                wf.setnchannels(1)
                wf.setsampwidth(2)
                wf.setframerate(final_sr)
                wf.writeframes(raw_bytes)
            if stream_mode != "fallback" and req.speed is not None and abs(float(req.speed) - 1.0) >= 0.01:
                out_path.write_bytes(_apply_wav_speed(out_path.read_bytes(), req.speed))
            _finalize_speech_wav(out_path, tight_rhythm=bool(req.tight_rhythm))
            dur = round(float(probe_duration(out_path) or (valid_len / float(max(1, final_sr * 2)))), 3)
            peak_db, lufs = _measure_wav_peak_and_lufs(out_path)
            yield _sse_event(
                "done",
                {
                    "audio_url": f"/workspace_audio/takes/{fname}",
                    "duration": dur,
                    "peak_db": peak_db,
                    "lufs": lufs,
                    "engine": eff_model,
                },
            )
        except HTTPException as exc:
            if out_path is not None:
                out_path.unlink(missing_ok=True)
            yield _sse_event("error", {"detail": str(exc.detail), "status_code": exc.status_code, "engine": eff_model})
        except Exception as exc:
            if out_path is not None:
                out_path.unlink(missing_ok=True)
            detail = "任务已取消" if "TASK_CANCELLED" in str(exc) else str(exc)
            yield _sse_event("error", {"detail": detail, "engine": eff_model})

    return StreamingResponse(
        _event_gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.post("/api/tts/dialogue")
def api_tts_dialogue(req: DialogueSynthesizeReq):
    if not req.turns:
        raise HTTPException(status_code=400, detail="No dialogue turns provided.")

    eff_model = (req.model or "").strip() or DEFAULT_GEMINI_TTS_MODEL
    for t in req.turns:
        validate_engine_voice(eff_model, t.voice_id, t.ref_audio, t.voice_persona)
    resolved_dialogue_lora = _resolve_safe_lora_path(req.lora_path)

    if eff_model == "fish-s2-pro" and req.single_pass_dialogue and hasattr(addon_manager, "synthesize_dialogue_fish_s2"):
        has_q8 = _addon_installed("fish_s2_pro")
        has_bf16 = _addon_installed("fish_s2_pro_bf16")
        if not (has_q8 or has_bf16):
            raise HTTPException(
                status_code=400,
                detail="Fish Audio S2 Pro 本地模型尚未安装，请先在「引擎与设置 → 引擎与模型」中下载。",
            )
        # Collect distinct speakers in first-seen order and check if >= 2 resolve to valid (ref_audio_path, ref_text).
        speaker_index_map: Dict[str, int] = {}
        speaker_meta: List[Dict[str, Any]] = []
        turn_speaker_indices: List[int] = []
        for idx, t in enumerate(req.turns):
            s_key = (t.speaker or "").strip() or (t.voice_id or "").strip() or f"speaker_{idx}"
            if s_key not in speaker_index_map:
                speaker_index_map[s_key] = len(speaker_meta)
                speaker_meta.append({
                    "key": s_key,
                    "ref_audio": (t.ref_audio or "").strip(),
                    "ref_text": (t.ref_text or "").strip(),
                    "language": t.language,
                })
            else:
                entry = speaker_meta[speaker_index_map[s_key]]
                if not entry["ref_audio"] and (t.ref_audio or "").strip():
                    entry["ref_audio"] = (t.ref_audio or "").strip()
                if not entry["ref_text"] and (t.ref_text or "").strip():
                    entry["ref_text"] = (t.ref_text or "").strip()
            turn_speaker_indices.append(speaker_index_map[s_key])

        if len(speaker_meta) >= 2:
            resolved_speakers: List[Dict[str, str]] = []
            all_refs_valid = True
            for sp in speaker_meta:
                if not sp["ref_audio"] or not sp["ref_text"]:
                    all_refs_valid = False
                    break
                try:
                    ref_wav, resolved_rt = prepare_breeze_ref(sp["ref_audio"], sp["ref_text"], sp["language"])
                except Exception:
                    all_refs_valid = False
                    break
                if ref_wav is None or not resolved_rt.strip():
                    all_refs_valid = False
                    break
                resolved_speakers.append({"audio": str(ref_wav), "text": resolved_rt.strip()})

            if all_refs_valid and len(resolved_speakers) >= 2:
                tagged_lines: List[str] = []
                for t, sp_idx in zip(req.turns, turn_speaker_indices):
                    spoken = apply_polyphone_fixes(t.text, t.polyphone_fixes).strip()
                    if not spoken:
                        continue
                    if re.match(r"^<\|speaker:\d+\|>", spoken):
                        tagged_lines.append(spoken)
                    else:
                        tagged_lines.append(f"<|speaker:{sp_idx}|>{spoken}")
                if tagged_lines:
                    dialogue_text = "\n".join(tagged_lines)
                    use_bf16 = bool(
                        (any(bool(t.prefer_bf16) for t in req.turns) and has_bf16)
                        or (has_bf16 and not has_q8)
                    )
                    first_seed = next((t.seed for t in req.turns if t.seed is not None), None)
                    TAKES_DIR.mkdir(parents=True, exist_ok=True)
                    master_name = f"dialogue_{uuid.uuid4().hex[:8]}.wav"
                    master_path = TAKES_DIR / master_name
                    _touch_heavy_activity("addons")
                    try:
                        with addon_manager.task_cancel_scope("tts"):
                            fish_kwargs: Dict[str, Any] = {
                                "dialogue_text": dialogue_text,
                                "speakers": resolved_speakers,
                                "seed": first_seed,
                                "prefer_bf16": use_bf16,
                            }
                            if resolved_dialogue_lora:
                                fish_kwargs["lora_path"] = resolved_dialogue_lora
                                fish_kwargs["lora_scale"] = float(req.lora_scale)
                            wav_bytes = _call_with_supported_kwargs(
                                addon_manager.synthesize_dialogue_fish_s2,
                                **fish_kwargs,
                            )
                        master_path.write_bytes(wav_bytes)
                        _finalize_speech_wav(
                            master_path,
                            tight_rhythm=any(bool(t.tight_rhythm) for t in req.turns),
                            target_lufs=SPEECH_TARGET_LUFS,
                        )
                    except HTTPException:
                        master_path.unlink(missing_ok=True)
                        raise
                    except ValueError as exc:
                        master_path.unlink(missing_ok=True)
                        raise HTTPException(status_code=400, detail=str(exc)) from exc
                    except Exception as exc:
                        master_path.unlink(missing_ok=True)
                        if "TASK_CANCELLED" in str(exc):
                            raise HTTPException(status_code=499, detail="任务已取消") from exc
                        raise HTTPException(status_code=500, detail=f"Fish Audio S2 Pro 一段式对话合成失败：{exc}") from exc
                    finally:
                        _touch_heavy_activity("addons")
                    master_url = f"/workspace_audio/takes/{master_name}"
                    return {
                        "ok": True,
                        "single_pass": True,
                        "mode": "fish_s2_single_pass",
                        "master_url": master_url,
                        "audio_url": master_url,
                        "duration": probe_duration(master_path),
                        "segments": [],
                        "speaker_count": len(resolved_speakers),
                        "engine": eff_model,
                    }

    if eff_model in LOCAL_SPEECH_MODELS:
        seg_results = []
        turn_paths: List[Path] = []
        master_path: Optional[Path] = None
        try:
            for idx, t in enumerate(req.turns):
                turn_lora = _resolve_safe_lora_path(t.lora_path) if (t.lora_path or "").strip() else resolved_dialogue_lora
                turn_lora_scale = t.lora_scale if (t.lora_path or "").strip() else req.lora_scale
                wav_bytes = _dispatch_local_speech_wav(
                    eff_model,
                    text=t.text,
                    style=t.style,
                    voice_persona=t.voice_persona,
                    ref_audio=t.ref_audio,
                    ref_text=t.ref_text,
                    language=t.language,
                    guidance_scale=t.guidance_scale,
                    seed=t.seed,
                    polyphone_fixes=t.polyphone_fixes,
                    speed=t.speed,
                    emotion_text=t.emotion_text,
                    emotion_audio_url=t.emotion_audio_url,
                    emotion_vector=t.emotion_vector,
                    emotion_alpha=t.emotion_alpha,
                    duration_scale=t.duration_scale,
                    ultimate_clone=t.ultimate_clone,
                    prefer_bf16=t.prefer_bf16,
                    lora_path=turn_lora,
                    lora_scale=turn_lora_scale,
                )
                fname = f"turn_{uuid.uuid4().hex[:8]}_{idx+1:02d}.wav"
                fpath = TAKES_DIR / fname
                turn_paths.append(fpath)
                fpath.write_bytes(wav_bytes)
                _finalize_speech_wav(fpath, tight_rhythm=bool(t.tight_rhythm))
                seg_results.append({
                    "id": t.id or f"turn_{idx+1}",
                    "audio_url": f"/workspace_audio/takes/{fname}",
                    "duration": probe_duration(fpath),
                })
            master_name = f"dialogue_{uuid.uuid4().hex[:8]}.wav"
            master_path = TAKES_DIR / master_name
            _stitch_wavs_24k(turn_paths, master_path)
        except Exception:
            # Roll back partial outputs so failed multi-turn jobs do not leak orphan WAV files.
            for pth in [*turn_paths, master_path]:
                if pth is not None:
                    pth.unlink(missing_ok=True)
            raise
        return {
            "ok": True,
            "single_pass": False,
            "mode": "per_turn_stitched",
            "master_url": f"/workspace_audio/takes/{master_name}",
            "duration": probe_duration(master_path),
            "segments": seg_results,
            "engine": eff_model,
        }

    key = get_gemini_key()

    speakers_ordered: List[Dict[str, str]] = []
    seen_speakers = set()
    for t in req.turns:
        if t.speaker not in seen_speakers:
            seen_speakers.add(t.speaker)
            speakers_ordered.append({"speaker": t.speaker, "voice": t.voice_id})

    has_custom_voice = any(s["voice"].startswith(("voice_", "voicekey_")) for s in speakers_ordered)
    has_speed_override = any(
        t.speed is not None and abs(float(t.speed) - 1.0) > 1e-3 for t in req.turns
    )
    can_native = (
        req.prefer_native
        and 1 <= len(speakers_ordered) <= 2
        and not has_custom_voice
        and not has_speed_override
    )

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
        _ensure_speech_lead_in_wav(master_path, min_lead_ms=150)
        return {
            "ok": True,
            "mode": "native_multi_speaker",
            "master_url": f"/workspace_audio/takes/{master_name}",
            "duration": probe_duration(master_path),
            "segments": [],
        }

    # Per-turn synthesis for custom voices (voice_...) or >2 speakers
    created_turns: List[Path] = []

    def synth_turn(idx_turn: Tuple[int, DialogueTurn]) -> Tuple[int, dict, Path]:
        idx, t = idx_turn
        wav_bytes = gemini_tts_call(key, eff_model, t.text, t.style, t.voice_id)
        if t.speed is not None and abs(float(t.speed) - 1.0) > 1e-3:
            wav_bytes = _apply_wav_speed(wav_bytes, t.speed)
        fname = f"turn_{uuid.uuid4().hex[:8]}_{idx+1:02d}.wav"
        fpath = TAKES_DIR / fname
        created_turns.append(fpath)
        fpath.write_bytes(wav_bytes)
        _finalize_speech_wav(fpath, tight_rhythm=bool(t.tight_rhythm))
        return idx, {
            "id": t.id or f"turn_{idx+1}",
            "audio_url": f"/workspace_audio/takes/{fname}",
            "duration": probe_duration(fpath),
        }, fpath

    master_path: Optional[Path] = None
    try:
        with ThreadPoolExecutor(max_workers=3) as pool:
            ordered = sorted(pool.map(synth_turn, enumerate(req.turns)), key=lambda x: x[0])

        seg_results = [item[1] for item in ordered]
        turn_paths = [item[2] for item in ordered]
        master_name = f"dialogue_{uuid.uuid4().hex[:8]}.wav"
        master_path = TAKES_DIR / master_name
        _stitch_wavs_24k(turn_paths, master_path)
    except Exception:
        for pth in [*created_turns, master_path]:
            if pth is not None:
                pth.unlink(missing_ok=True)
        raise
    return {
        "ok": True,
        "mode": "per_turn_stitched",
        "master_url": f"/workspace_audio/takes/{master_name}",
        "duration": probe_duration(master_path),
        "segments": seg_results,
    }


def _normalize_library_voice(raw: Any) -> Optional[Dict[str, Any]]:
    if not isinstance(raw, dict):
        return None
    vid = str(raw.get("id") or "").strip()
    if not vid or len(vid) > 128:
        return None
    ref_audio = str(raw.get("refAudio") or raw.get("ref_audio") or raw.get("audio") or "").strip()
    if not ref_audio:
        return None
    name = str(raw.get("name") or raw.get("display_name") or raw.get("nameZh") or "").strip()[:80] or "声优"
    ref_text = str(raw.get("refText") if raw.get("refText") is not None else raw.get("ref_text") or "")[:2000]
    preview_audio = str(raw.get("previewAudio") or raw.get("preview_url") or raw.get("audio_url") or ref_audio)
    gender_raw = str(raw.get("gender") or "neutral").strip().lower()
    gender = gender_raw if gender_raw in {"male", "female", "neutral"} else "neutral"
    source_raw = str(raw.get("source") or "clone").strip()
    source = source_raw if source_raw in {"clone", "design", "remix", "saved_take", "singer"} else "clone"
    try:
        dur = max(0.0, float(raw.get("dur") if raw.get("dur") is not None else raw.get("duration") or 0))
    except (TypeError, ValueError):
        dur = 0.0
    item: Dict[str, Any] = {
        "id": vid,
        "name": name,
        "lang": str(raw.get("lang") or raw.get("language_code") or "zh-CN")[:24],
        "gender": gender,
        "refAudio": ref_audio,
        "origRefAudio": str(raw.get("origRefAudio") or raw.get("orig_ref_audio") or ref_audio),
        "refText": ref_text,
        "previewAudio": preview_audio,
        "dur": round(dur, 3),
        "desc": str(raw.get("desc") or ref_text[:44] or "")[:200],
        "persona": str(raw.get("persona") or "")[:600],
        "denoised": bool(raw.get("denoised")),
        "denoiseStrength": "strong" if raw.get("denoiseStrength") == "strong" else "standard",
        "source": source,
    }
    if raw.get("createdAt"):
        item["createdAt"] = str(raw.get("createdAt"))[:64]
    return item


def load_voice_library() -> List[Dict[str, Any]]:
    with _VOICE_LIBRARY_LOCK:
        if not VOICE_LIBRARY_FILE.is_file():
            return []
        try:
            data = json.loads(VOICE_LIBRARY_FILE.read_text(encoding="utf-8"))
        except Exception:
            return []
        if not isinstance(data, list):
            return []
        out: List[Dict[str, Any]] = []
        seen = set()
        for raw in data:
            item = _normalize_library_voice(raw)
            if not item or item["id"] in seen:
                continue
            seen.add(item["id"])
            out.append(item)
        return out[:VOICE_LIBRARY_MAX]


def _write_voice_library(voices: List[Dict[str, Any]]) -> None:
    payload = json.dumps(voices[:VOICE_LIBRARY_MAX], ensure_ascii=False, indent=2).encode("utf-8")
    _atomic_write_bytes(VOICE_LIBRARY_FILE, payload)


@app.get("/api/voices/library")
def api_voice_library_list():
    voices = load_voice_library()
    return {"ok": True, "voices": voices, "count": len(voices)}


@app.post("/api/voices/library")
def api_voice_library_save(payload: Dict[str, Any] = Body(...)):
    raw = payload.get("voice") if isinstance(payload.get("voice"), dict) else payload
    item = _normalize_library_voice(raw)
    if not item:
        raise HTTPException(status_code=400, detail="声优条目缺少 id 或参考音频 refAudio")
    with _VOICE_LIBRARY_LOCK:
        existing: List[Dict[str, Any]] = []
        if VOICE_LIBRARY_FILE.is_file():
            try:
                data = json.loads(VOICE_LIBRARY_FILE.read_text(encoding="utf-8"))
                if isinstance(data, list):
                    existing = [x for x in (_normalize_library_voice(r) for r in data) if x]
            except Exception:
                existing = []
        merged = [item, *[v for v in existing if v.get("id") != item["id"]]][:VOICE_LIBRARY_MAX]
        _write_voice_library(merged)
    return {"ok": True, "voice": item, "count": len(merged)}


@app.delete("/api/voices/library/{voice_id}")
def api_voice_library_delete(voice_id: str):
    if not re.fullmatch(r"[A-Za-z0-9_.\-]{1,128}", voice_id):
        raise HTTPException(status_code=400, detail="Invalid voice_id format.")
    removed = False
    with _VOICE_LIBRARY_LOCK:
        voices: List[Dict[str, Any]] = []
        if VOICE_LIBRARY_FILE.is_file():
            try:
                data = json.loads(VOICE_LIBRARY_FILE.read_text(encoding="utf-8"))
                if isinstance(data, list):
                    voices = [x for x in (_normalize_library_voice(r) for r in data) if x]
            except Exception:
                voices = []
        kept = [v for v in voices if v.get("id") != voice_id]
        removed = len(kept) != len(voices)
        if removed:
            _write_voice_library(kept)
    return {"ok": True, "deleted_id": voice_id, "removed": removed, "count": len(kept)}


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
    eff_model = validate_speech_model(
        req.model,
        allowed=get_gemini_tts_models() | frozenset({"breeze-tts-2", "voxcpm2"}),
        context="voice design",
    )
    if eff_model in ("breeze-tts-2", "voxcpm2"):
        sample_line = req.sample_text.strip() or (
            "有些故事，不需要大声宣讲，时间会替它说话。"
            if req.language_code.lower().startswith("zh")
            else "Every great story begins with a voice that feels unmistakably real."
        )
        if eff_model == "voxcpm2":
            wav_bytes = voxcpm2_tts_call(
                sample_line,
                voice_persona=persona,
                language=req.language_code,
                guidance_scale=req.guidance_scale,
                ultimate_clone=False,
                seed=req.seed,
            )
            uid = uuid.uuid4().hex[:8]
            preview_name = f"voxcpm2_design_{uid}.wav"
            voice_id_out = f"voxcpm2_design_{uid}"
            sr_out = 48000
        else:
            wav_bytes = breeze_tts_call(
                sample_line,
                "",
                persona,
                None,
                "",
                req.language_code,
                guidance_scale=req.guidance_scale,
                seed=req.seed,
            )
            uid = uuid.uuid4().hex[:8]
            preview_name = f"breeze_design_{uid}.wav"
            voice_id_out = f"breeze_design_{uid}"
            sr_out = 24000
        VOICES_DIR.mkdir(parents=True, exist_ok=True)
        preview_path = VOICES_DIR / preview_name
        preview_path.write_bytes(wav_bytes)
        normalize_wav_loudness(preview_path)
        _ensure_speech_lead_in_wav(preview_path, min_lead_ms=150)
        prev_url = f"/workspace_audio/voices/{preview_name}"
        return {
            "ok": True,
            "voice_id": voice_id_out,
            "preview_url": prev_url,
            "ref_audio": prev_url,
            "ref_text": sample_line,
            "duration": probe_duration(preview_path),
            "display_name": req.display_name,
            "persona": persona,
            "local": True,
            "engine": eff_model,
            "sample_rate": sr_out,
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
        _ensure_speech_lead_in_wav(preview_path, min_lead_ms=150)
        wrote_preview = True
    elif (vdata.get("sample_audio") or {}).get("data"):
        preview_path.write_bytes(base64.b64decode(vdata["sample_audio"]["data"]))
        try:
            _finalize_speech_wav(preview_path)
        except Exception:
            pass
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
    eff_model = validate_speech_model(
        req.model,
        allowed=get_gemini_tts_models() | frozenset({"breeze-tts-2"}),
        context="cast arena",
    )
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
    eff_model = validate_speech_model(req.model, context="voice remix")
    if eff_model in LOCAL_SPEECH_MODELS:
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
        if eff_model in ("cosyvoice3-tts", "indextts-2.5") and not has_ref:
            raise HTTPException(
                status_code=400,
                detail=f"{eff_model} 微调试听需要参考音频（ref_audio），不支持无参考音色的纯文字造音。",
            )
        wav_bytes = _dispatch_local_speech_wav(
            eff_model,
            text=audition,
            style=remix_dir if has_ref else "",
            voice_persona="" if has_ref else merged_persona,
            ref_audio=req.ref_audio,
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

    if req.base_voice.startswith(("breeze_", "recipe_")):
        raise HTTPException(
            status_code=400,
            detail=f"本地音色「{req.base_voice}」不能用于 Gemini 云端微调，请把音色库/引擎切到 Breeze 或 CosyVoice3 后再微调。",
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
            _ensure_speech_lead_in_wav(preview_path, min_lead_ms=150)
        elif (vdata.get("sample_audio") or {}).get("data"):
            preview_path.write_bytes(base64.b64decode(vdata["sample_audio"]["data"]))
            normalize_wav_loudness(preview_path)
            _ensure_speech_lead_in_wav(preview_path, min_lead_ms=150)
        elif vid:
            fallback_line = (
                "有些故事，不需要大声宣讲，时间会替它说话。"
                if req.language_code.lower().startswith("zh")
                else "Every great story begins with a voice that feels unmistakably real."
            )
            wav_bytes = gemini_tts_call(key, eff_model, fallback_line, "", vid)
            preview_path.write_bytes(wav_bytes)
            normalize_wav_loudness(preview_path)
            _ensure_speech_lead_in_wav(preview_path, min_lead_ms=150)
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
        _ensure_speech_lead_in_wav(preview_path, min_lead_ms=150)
        wrote_preview = True
    elif (vdata.get("sample_audio") or {}).get("data"):
        preview_path.write_bytes(base64.b64decode(vdata["sample_audio"]["data"]))
        try:
            _finalize_speech_wav(preview_path)
        except Exception:
            pass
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
    denoise_engine: str = Form("voice_isolator"),
    source_audio: UploadFile = File(...),
    consent_audio: UploadFile = File(...),
):
    eff_model = validate_speech_model(model, allowed=get_gemini_tts_models(), context="voice replication")
    eff_denoise_engine = str(_unwrap_form(denoise_engine, "voice_isolator") or "voice_isolator").strip().lower()
    if denoise and eff_denoise_engine not in _ALLOWED_PRECLEAN_ENGINES:
        raise HTTPException(
            status_code=400,
            detail=f"不支持的预清理降噪引擎：{eff_denoise_engine}。",
        )
    key = get_gemini_key()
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
            if eff_denoise_engine in ("mossformer2_se_48k", "mossformer2_sr_48k"):
                _preclean_ref_wav_inplace(wav_src, eff_denoise_engine, target_sr=24000, strict_mossformer=True)
                _preclean_ref_wav_inplace(wav_con, eff_denoise_engine, target_sr=24000, strict_mossformer=True)
            else:
                denoise_wav_file(wav_src, clean_src, "standard")
                denoise_wav_file(wav_con, clean_con, "standard")
                shutil.move(str(clean_src), str(wav_src))
                shutil.move(str(clean_con), str(wav_con))

        src_bytes = wav_src.read_bytes()
        con_bytes = wav_con.read_bytes()
        if len(src_bytes) > MAX_INLINE_AUDIO_BYTES or len(con_bytes) > MAX_INLINE_AUDIO_BYTES:
            raise HTTPException(
                status_code=413,
                detail="参考或授权音频超过 Gemini 音色复刻 14MB 内联上限。",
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
            _ensure_speech_lead_in_wav(preview_path, min_lead_ms=150)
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


class VoiceExportPackReq(BaseModel):
    voice: Dict[str, Any]


@app.post("/api/voices/export-pack")
def api_voices_export_pack(req: VoiceExportPackReq):
    """Export a local voice (metadata + lossless 24kHz FLAC reference audio) as a .sonora-voice pack."""
    v = req.voice or {}
    name = str(v.get("name") or "").strip()[:80]
    if not name:
        raise HTTPException(status_code=400, detail="音色名称不能为空。")
    ref_url = str(v.get("refAudio") or v.get("ref_audio") or v.get("previewAudio") or "").strip()
    if not ref_url:
        raise HTTPException(status_code=400, detail="该音色缺少本地参考音频，建议改用纯文字分享码。")
    src_path = resolve_local_audio(ref_url)

    tmp_dir = Path(tempfile.mkdtemp(prefix="sonora_vpack_"))
    try:
        flac_path = tmp_dir / "ref.flac"
        run_ffmpeg(
            ["ffmpeg", "-y", "-i", str(src_path), "-ar", "24000", "-ac", "1", "-c:a", "flac", "-compression_level", "6", str(flac_path)],
            err_prefix="Failed to encode voice pack audio",
        )
        audio_bytes = flac_path.read_bytes()
        if not audio_bytes:
            raise HTTPException(status_code=500, detail="编码后的参考音频为空。")
        audio_sha = hashlib.sha256(audio_bytes).hexdigest()
        dur = round(probe_duration(flac_path) or float(v.get("dur") or 0.0), 2)

        manifest = {
            "format": "sonora-voice",
            "version": 1,
            "name": name,
            "lang": str(v.get("lang") or "zh-CN")[:24],
            "gender": str(v.get("gender") or "neutral") if str(v.get("gender") or "neutral") in ("male", "female", "neutral") else "neutral",
            "desc": str(v.get("desc") or "")[:300],
            "persona": str(v.get("persona") or "")[:400],
            "group": str(v.get("group") or "")[:40],
            "moodTag": str(v.get("moodTag") or "")[:40],
            "refText": str(v.get("refText") or "")[:800],
            "source": str(v.get("source") or "clone")[:24],
            "dur": dur,
            "audio_file": "ref.flac",
            "audio_sha256": audio_sha,
            "created_at": int(time.time()),
        }
        pack_path = tmp_dir / "voice.sonora-voice"
        with zipfile.ZipFile(pack_path, "w", zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
            zf.write(flac_path, "ref.flac")

        stem = _safe_export_stem(name, "sonora_voice")
        headers = _build_download_headers(stem, "sonora-voice", "sonora_voice")
        return FileResponse(
            pack_path,
            media_type="application/octet-stream",
            headers=headers,
            background=BackgroundTask(shutil.rmtree, tmp_dir, True),
        )
    except Exception:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise


@app.post("/api/voices/import-pack")
async def api_voices_import_pack(file: UploadFile = File(...)):
    """Import a .sonora-voice zip pack with path-traversal, zip-bomb, and SHA-256 verification."""
    max_upload = 12 * 1024 * 1024
    max_uncompressed = 25 * 1024 * 1024
    chunks: List[bytes] = []
    total = 0
    while True:
        chunk = await file.read(256 * 1024)
        if not chunk:
            break
        total += len(chunk)
        if total > max_upload:
            raise HTTPException(status_code=413, detail="音色包文件不能超过 12 MB。")
        chunks.append(chunk)
    raw = b"".join(chunks)
    if not raw:
        raise HTTPException(status_code=400, detail="上传的音色包为空。")

    tmp_dir = Path(tempfile.mkdtemp(prefix="sonora_vimp_"))
    try:
        pack_path = tmp_dir / "in.sonora-voice"
        pack_path.write_bytes(raw)
        try:
            zf = zipfile.ZipFile(pack_path, "r")
        except zipfile.BadZipFile as exc:
            raise HTTPException(status_code=400, detail="无效的 .sonora-voice 音色包文件。") from exc

        with zf:
            infos = zf.infolist()
            if len(infos) == 0 or len(infos) > 8:
                raise HTTPException(status_code=400, detail="音色包结构异常（文件数量超出限制）。")
            total_uncompressed = 0
            for info in infos:
                nm = info.filename
                if nm.startswith("/") or "\\" in nm or ".." in Path(nm).parts:
                    raise HTTPException(status_code=400, detail="音色包包含非法路径。")
                total_uncompressed += info.file_size
                if total_uncompressed > max_uncompressed:
                    raise HTTPException(status_code=413, detail="音色包解压体积超出限制。")
            if "manifest.json" not in zf.namelist():
                raise HTTPException(status_code=400, detail="音色包缺少 manifest.json。")
            try:
                manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
            except Exception as exc:
                raise HTTPException(status_code=400, detail="manifest.json 解析失败。") from exc
            if not isinstance(manifest, dict) or manifest.get("format") != "sonora-voice" or int(manifest.get("version") or 0) != 1:
                raise HTTPException(status_code=400, detail="不支持的音色包格式或版本。")
            audio_entry = str(manifest.get("audio_file") or "ref.flac")
            if audio_entry not in zf.namelist() or Path(audio_entry).suffix.lower() not in (".flac", ".wav", ".mp3", ".ogg", ".m4a"):
                raise HTTPException(status_code=400, detail="音色包缺少有效的参考音频。")
            audio_bytes = zf.read(audio_entry)
            expected_sha = str(manifest.get("audio_sha256") or "").strip().lower()
            if not re.fullmatch(r"[0-9a-f]{64}", expected_sha):
                raise HTTPException(status_code=400, detail="音色包缺少有效的 audio_sha256 校验值。")
            actual_sha = hashlib.sha256(audio_bytes).hexdigest()
            if actual_sha != expected_sha:
                raise HTTPException(status_code=400, detail="音色包音频 SHA-256 校验失败，文件可能已损坏或被篡改。")

            raw_audio = tmp_dir / f"raw{Path(audio_entry).suffix.lower()}"
            raw_audio.write_bytes(audio_bytes)
            sid = uuid.uuid4().hex[:8]
            VOICES_DIR.mkdir(parents=True, exist_ok=True)
            out_wav = VOICES_DIR / f"imp_{sid}.wav"
            try:
                convert_to_24k_mono(raw_audio, out_wav)
                dur = probe_duration(out_wav)
                if dur < 1.0:
                    raise HTTPException(status_code=400, detail="音色包参考音频过短（需 >= 1 秒）。")
                if dur > 30.5:
                    trimmed = tmp_dir / "trim.wav"
                    run_ffmpeg(
                        ["ffmpeg", "-y", "-i", str(out_wav), "-t", "30", "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(trimmed)],
                        err_prefix="Failed to trim imported voice audio",
                    )
                    shutil.move(str(trimmed), str(out_wav))
                    dur = probe_duration(out_wav)
            except HTTPException:
                out_wav.unlink(missing_ok=True)
                raise
            except Exception as exc:
                out_wav.unlink(missing_ok=True)
                raise HTTPException(status_code=400, detail=f"音色音频解码失败：{exc}") from exc

        gender = str(manifest.get("gender") or "neutral")
        if gender not in ("male", "female", "neutral"):
            gender = "neutral"
        src_kind = str(manifest.get("source") or "clone")
        if src_kind not in ("clone", "design", "remix", "saved_take", "singer"):
            src_kind = "clone"
        url = f"/workspace_audio/voices/{out_wav.name}"
        return {
            "ok": True,
            "voice": {
                "id": f"voice_imp_{sid}",
                "name": str(manifest.get("name") or "导入音色").strip()[:80] or "导入音色",
                "lang": str(manifest.get("lang") or "zh-CN")[:24],
                "gender": gender,
                "refAudio": url,
                "previewAudio": url,
                "refText": str(manifest.get("refText") or "")[:800],
                "desc": str(manifest.get("desc") or "")[:300],
                "persona": str(manifest.get("persona") or "")[:400],
                "group": str(manifest.get("group") or "")[:40] or None,
                "moodTag": str(manifest.get("moodTag") or "")[:40] or None,
                "source": src_kind,
                "dur": round(dur, 2),
                "createdAt": time.strftime("%Y-%m-%d"),
            },
        }
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


@app.post("/api/director")
def api_director(req: DirectorReq):
    active_model = str((req.project or {}).get("model") or DEFAULT_GEMINI_TTS_MODEL).strip()
    if active_model == "cosyvoice3-tts":
        engine_rules = (
            "Active engine: CosyVoice3 (local zero-shot/instruct TTS, speed 0.5-2.0).\n"
            "- Keep `text` clean verbatim speech (do NOT inject Gemini angle-bracket tags like <sigh> or <breath>).\n"
            "- Put concise natural-language delivery instruction in `style` (e.g. '温柔舒缓的旁白').\n"
        )
    elif active_model == "breeze-tts-2":
        engine_rules = (
            "Active engine: Breeze-TTS-2 (local neural TTS).\n"
            "- Keep `text` clean verbatim speech (you may use Breeze-native Chinese cues like [轻笑]/[叹气] sparingly; avoid Gemini angle-bracket tags).\n"
            "- Put concise delivery guidance in `style`.\n"
        )
    else:
        engine_rules = (
            f"Active engine: {active_model} (Gemini TTS).\n"
            "- `text` is a verbatim transcript. Use English inline vocal tags only for point-in-time events: "
            "<short pause>, <long pause>, <breath>, <sigh>, <chuckle>, <laugh>, <gasp>, <whispers>.\n"
            "- `style` is a concise turn-level acting cue (e.g. 'calm, restrained documentary storytelling' or 'whispered urgently'). "
            "NEVER put speaker age/gender/persona essays or meta-instructions like 'keep voice steady' in `style`.\n"
        )
    system_prompt = (
        "You are an AI Voiceover Director for Sonora (supports Breeze-TTS-2, CosyVoice3, and Gemini TTS). "
        "Given the user's instruction and current project JSON, return STRICT JSON matching the schema.\n"
        f"{engine_rules}"
        "- Only include `segments` if script text/style/pauseAfter/splitting changed. Keep existing roleId values from project.cast."
    )
    user_prompt = f"Instruction: {req.instruction}\n\nCurrent Project:\n{json.dumps(req.project, ensure_ascii=False)}"
    plan = call_llm_json(user_prompt, system_prompt, req.llm_config, json_schema=DIRECTOR_PLAN_SCHEMA)
    # Normalize convenience summary alias for clients that read plan.summary
    if isinstance(plan, dict) and not plan.get("summary"):
        plan["summary"] = plan.get("summary_zh") or plan.get("summary_en") or ""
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
        pad_w = max(2, len(str(total)))

        for i, item in enumerate(req.items):
            src = resolve_local_audio(item.get("audio_url"))
            raw_title = re.sub(r"[^a-zA-Z0-9_\-\u4e00-\u9fff]", "_", item.get("title") or f"part{i+1}")
            safe_title = (raw_title[:48].strip("_") or f"part{i+1}")
            out_p = job_dir / f"{i+1:0{pad_w}d}_{safe_title}.wav"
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

        raw_proj = _safe_export_stem(req.project_name, "") if (req.project_name or "").strip() else ""
        master_label = f"{raw_proj} - 配音母带" if raw_proj else "master_voice"
        pack_label = f"{raw_proj} - 交付包" if raw_proj else "voiceover_delivery_pack"

        if req.format == "wav_voice":
            return FileResponse(
                master_wav,
                media_type="audio/wav",
                headers=_build_download_headers(master_label, "wav", "master_voice"),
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
                headers=_build_download_headers(master_label, "mp3", "master_voice"),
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
            headers=_build_download_headers(pack_label, "zip", "voiceover_delivery_pack"),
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
    ADR_DIR.mkdir(parents=True, exist_ok=True)
    src_48k = ADR_DIR / f"adr_src_{sid}.wav"
    raw_tmp: Optional[Path] = None
    try:
        if demo_path:
            raw_p = resolve_local_audio(demo_path)
            convert_to_48k_stereo(raw_p, src_48k)
        elif file is not None:
            raw_tmp = ADR_DIR / f"adr_raw_{sid}.bin"
            _stream_upload_to_file(file, raw_tmp, max_bytes=MAX_UPLOAD_VIDEO_BYTES)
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
    source_name: str = ""


@app.post("/api/adr/export-subtitles")
def api_adr_export_subtitles(req: AdrExportSubtitlesReq):
    """Export ADR segments as standard .srt or word-level karaoke .ass (consuming Qwen3-ForcedAligner words[])."""
    raw_src = Path((req.source_name or "").strip()).stem if (req.source_name or "").strip() else ""
    sub_stem = _safe_export_stem(raw_src, f"sonora_adr_{int(time.time())}")
    if req.format == "srt":
        blocks: List[str] = []
        idx = 1
        for seg in req.segments:
            txt = str(seg.get("text") or "").strip()
            if not txt:
                continue
            s = _parse_finite_nonneg_float(seg.get("start"), 0.0, "Segment start")
            e = max(s + 0.05, _parse_finite_nonneg_float(seg.get("end"), s + 1.0, "Segment end"))
            blocks.append(f"{idx}\n{fmt_srt_ts(s)} --> {fmt_srt_ts(e)}\n{txt}")
            idx += 1
        return {
            "ok": True,
            "format": "srt",
            "filename": f"{sub_stem}.srt",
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
        s = _parse_finite_nonneg_float(seg.get("start"), 0.0, "Segment start")
        e = max(s + 0.05, _parse_finite_nonneg_float(seg.get("end"), s + 1.0, "Segment end"))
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
                ws = max(prev_end, _parse_finite_nonneg_float(w.get("start"), prev_end, "Word start"))
                we = max(ws + 0.02, _parse_finite_nonneg_float(w.get("end"), ws + 0.1, "Word end"))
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
        "filename": f"{sub_stem}.ass",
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


def _safe_seg_dur(seg: Dict[str, Any]) -> float:
    try:
        return float(seg["end"]) - float(seg["start"])
    except (KeyError, TypeError, ValueError):
        return float("inf")


@app.post("/api/adr/patch")
def api_adr_patch(req: AdrPatchReq):
    src_path = resolve_local_audio(req.audio_url)
    if req.target_index < 0 or req.target_index >= len(req.segments):
        raise HTTPException(status_code=400, detail="Invalid target_index.")

    segs = [s.model_dump() for s in req.segments]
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
            within_cap = [s for s in candidates if _safe_seg_dur(s) <= BREEZE_MAX_REF_SEC]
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
            raw_local_model = req.model if ("model" in req.model_fields_set and req.model) else "breeze-tts-2"
            eff_local_model = validate_speech_model(raw_local_model, allowed=LOCAL_SPEECH_MODELS, context="ADR local patching")
            wav_bytes = _dispatch_local_speech_wav(
                eff_local_model,
                text=req.new_text,
                style=req.style,
                ref_audio=f"/workspace_audio/adr/{ref_24k.name}",
                ref_text=ref_text,
                language="zh-CN" if re.search(r"[\u4e00-\u9fff]", req.new_text) else "en-US",
                guidance_scale=req.guidance_scale,
                seed=eff_seed,
                polyphone_fixes=req.polyphone_fixes,
                speed=req.speed,
                emotion_text=req.emotion_text,
                emotion_audio_url=req.emotion_audio_url,
                emotion_vector=req.emotion_vector,
                emotion_alpha=req.emotion_alpha,
                duration_scale=req.duration_scale,
                ultimate_clone=req.ultimate_clone,
                prefer_bf16=req.prefer_bf16,
            )
            raw_line.write_bytes(wav_bytes)
        else:
            eff_model = validate_speech_model(req.model, allowed=get_gemini_tts_models(), context="ADR gemini_api patching")
            if not (req.voice_id or "").strip():
                raise HTTPException(status_code=400, detail="Gemini API patching requires a selected voice_id.")
            validate_engine_voice(eff_model, req.voice_id)
            wav_bytes = gemini_tts_call(get_gemini_key(), eff_model, req.new_text, req.style, req.voice_id)
            raw_line.write_bytes(_apply_wav_speed(wav_bytes, req.speed))

        orig_lufs = measure_wav_lufs(src_path)
        target_lufs = max(-28.0, min(-10.0, round(orig_lufs, 1))) if orig_lufs is not None else SPEECH_TARGET_LUFS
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


class AdrCutReq(BaseModel):
    audio_url: str
    segments: List[Dict[str, Any]]
    cut_start: float
    cut_end: float


def _join_adr_words(words: List[Dict[str, Any]]) -> str:
    parts: List[str] = []
    for w in words:
        t = str(w.get("text") or "").strip()
        if not t:
            continue
        if (
            parts
            and re.match(r"^[A-Za-z0-9]", t)
            and re.search(r"[A-Za-z0-9]$", parts[-1])
        ):
            parts.append(" " + t)
        else:
            parts.append(t)
    return "".join(parts).strip()


class AdrTrimSilencesReq(BaseModel):
    audio_url: str
    max_gap_sec: float = 0.65
    keep_gap_sec: float = 0.25
    threshold_db: float = -38.0


@app.post("/api/adr/trim-silences")
def api_adr_trim_silences(req: AdrTrimSilencesReq):
    """Trim long silent gaps (> max_gap_sec) down to keep_gap_sec using ffmpeg silenceremove."""
    src_path = resolve_local_audio(req.audio_url)
    max_gap = max(0.2, min(5.0, float(req.max_gap_sec or 0.65)))
    keep_gap = max(0.05, min(max_gap, float(req.keep_gap_sec or 0.25)))
    thresh = max(-60.0, min(-15.0, float(req.threshold_db or -38.0)))
    out_name = f"adr_trim_{uuid.uuid4().hex[:8]}.wav"
    out_path = ADR_DIR / out_name
    # Preserve source channel layout (stereo ADR sessions must not be downmixed to mono).
    src_channels = 2
    try:
        with wave.open(str(src_path), "rb") as wf:
            ch = wf.getnchannels()
            if ch in (1, 2):
                src_channels = ch
    except Exception:
        src_channels = 2
    # silenceremove: keep up to keep_gap of silence when silence exceeds max_gap
    af = (
        f"silenceremove=stop_periods=-1:stop_duration={keep_gap:.2f}"
        f":stop_threshold={thresh:.1f}dB:detection=peak"
    )
    run_ffmpeg(
        ["ffmpeg", "-y", "-i", str(src_path), "-af", af, "-ar", "48000", "-ac", str(src_channels), "-c:a", "pcm_s16le", str(out_path)],
        err_prefix="ADR trim silences failed",
    )
    orig_dur = probe_duration(src_path)
    new_dur = probe_duration(out_path)
    trimmed_sec = round(max(0.0, orig_dur - new_dur), 2)
    return {
        "ok": True,
        "audio_url": f"/workspace_audio/adr/{out_name}",
        "duration": new_dur,
        "trimmed_sec": trimmed_sec,
        "channels": src_channels,
        "timestamps_invalidated": trimmed_sec > 0.0,
        "segments": [] if trimmed_sec > 0.0 else None,
        "warning": (
            "已裁切中间气口/静音，原有台词时间轴已失效；如需继续按句修音或导出字幕，请重新识别时间轴。"
            if trimmed_sec > 0.0
            else ""
        ),
    }


@app.post("/api/adr/cut")
def api_adr_cut(req: AdrCutReq):
    src_path = resolve_local_audio(req.audio_url)
    total_dur = probe_duration(src_path)
    try:
        cut_start = float(req.cut_start)
        cut_end = float(req.cut_end)
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail="Invalid cut_start or cut_end.") from exc
    if not (math.isfinite(cut_start) and math.isfinite(cut_end)) or cut_start < 0:
        raise HTTPException(status_code=400, detail="cut_start and cut_end must be finite and >= 0.")
    if total_dur > 0:
        cut_end = min(cut_end, total_dur)
    if cut_end - cut_start < 0.04:
        raise HTTPException(status_code=400, detail="Cut range must be at least 0.04s.")

    eff_start = cut_start
    eff_end = cut_end
    if cut_start > 0.04:
        s_lo = max(0.0, cut_start - 0.025)
        s_hi = min(cut_end - 0.03, cut_start + 0.025)
        if s_hi > s_lo:
            eff_start = max(0.0, min(_find_silence_valley_cut(src_path, s_lo, s_hi, cut_start), cut_end - 0.03))
    if total_dur <= 0 or (total_dur - cut_end) > 0.04:
        e_lo = max(eff_start + 0.03, cut_end - 0.025)
        e_hi = min(total_dur, cut_end + 0.025) if total_dur > 0 else cut_end + 0.025
        if e_hi > e_lo:
            eff_end = max(eff_start + 0.03, _find_silence_valley_cut(src_path, e_lo, e_hi, cut_end))
            if total_dur > 0:
                eff_end = min(eff_end, total_dur)

    has_before = eff_start > 0.04
    has_after = total_dur > 0 and (total_dur - eff_end) > 0.04
    if not has_before and not has_after:
        raise HTTPException(status_code=400, detail="不能删除整段录音 / Cannot delete the entire recording.")

    pid = uuid.uuid4().hex[:8]
    before_p = ADR_DIR / f"cut_before_{pid}.wav"
    after_p = ADR_DIR / f"cut_after_{pid}.wav"
    stitched = ADR_DIR / f"adr_cut_{pid}.wav"

    try:
        parts: List[Path] = []
        if has_before:
            run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(src_path), "-ss", "0", "-to", f"{eff_start:.3f}", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(before_p)],
                err_prefix="Failed to slice pre-cut audio",
            )
            parts.append(before_p)
        if has_after:
            run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(src_path), "-ss", f"{eff_end:.3f}", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(after_p)],
                err_prefix="Failed to slice post-cut audio",
            )
            parts.append(after_p)

        cf = 0.0
        if len(parts) == 1:
            shutil.copyfile(parts[0], stitched)
        else:
            min_part_dur = min(probe_duration(p) for p in parts)
            if min_part_dur >= 0.08:
                cf = 0.025
                run_ffmpeg(
                    ["ffmpeg", "-y", "-i", str(parts[0]), "-i", str(parts[1]), "-filter_complex", f"[0:a][1:a]acrossfade=d={cf:.3f}:c1=tri:c2=tri[out]", "-map", "[out]", "-c:a", "pcm_s16le", str(stitched)],
                    err_prefix="ADR cut crossfade failed",
                )
            else:
                run_ffmpeg(
                    ["ffmpeg", "-y", "-i", str(parts[0]), "-i", str(parts[1]), "-filter_complex", "[0:a][1:a]concat=n=2:v=0:a=1[out]", "-map", "[out]", "-c:a", "pcm_s16le", str(stitched)],
                    err_prefix="ADR cut concat failed",
                )

        removed = (eff_end - eff_start) + (cf if (has_before and has_after) else 0.0)
        updated_segs: List[Dict[str, Any]] = []
        for raw_seg in req.segments:
            seg = dict(raw_seg)
            try:
                s_start = float(seg["start"])
                s_end = float(seg["end"])
            except (KeyError, TypeError, ValueError):
                continue

            if s_start >= eff_start - 0.02 and s_end <= eff_end + 0.02:
                continue

            raw_words = seg.get("words")
            if isinstance(raw_words, list) and len(raw_words) > 0:
                new_words: List[Dict[str, Any]] = []
                removed_any_word = False
                for rw in raw_words:
                    try:
                        ws = float(rw["start"])
                        we = float(rw["end"])
                    except (KeyError, TypeError, ValueError):
                        continue
                    wmid = 0.5 * (ws + we)
                    if (ws >= eff_start - 0.01 and we <= eff_end + 0.01) or (eff_start <= wmid <= eff_end):
                        removed_any_word = True
                        continue
                    nw = dict(rw)
                    if ws >= eff_end:
                        nw["start"] = round(max(0.0, ws - removed), 3)
                        nw["end"] = round(max(nw["start"] + 0.02, we - removed), 3)
                    elif we > eff_start:
                        nw["start"] = round(max(0.0, ws), 3)
                        nw["end"] = round(max(nw["start"] + 0.02, eff_start if we <= eff_end else we - removed), 3)
                    new_words.append(nw)

                if not new_words:
                    continue
                seg["words"] = new_words
                if removed_any_word:
                    rebuilt = _join_adr_words(new_words)
                    if rebuilt:
                        seg["text"] = rebuilt
                        seg["orig_text"] = rebuilt

            if s_start >= eff_end:
                new_s = max(0.0, s_start - removed)
                new_e = max(new_s + 0.02, s_end - removed)
            elif s_end > eff_start:
                new_s = max(0.0, s_start)
                if s_end <= eff_end:
                    new_e = max(new_s + 0.02, eff_start)
                else:
                    new_e = max(new_s + 0.02, s_end - removed)
            else:
                new_s = max(0.0, s_start)
                new_e = max(new_s + 0.02, s_end)

            seg["start"] = round(new_s, 3)
            seg["end"] = round(new_e, 3)
            seg["index"] = len(updated_segs)
            updated_segs.append(seg)

        return {
            "ok": True,
            "stitched_url": f"/workspace_audio/adr/{stitched.name}",
            "duration": probe_duration(stitched),
            "segments": updated_segs,
            "cut_window": [round(eff_start, 3), round(eff_end, 3)],
        }
    finally:
        for p in (before_p, after_p):
            p.unlink(missing_ok=True)


@app.get("/api/local/breeze/status")
def api_breeze_status():
    return {"ok": True, **breeze_manager.get_status()}


@app.post("/api/local/breeze/cancel")
def api_breeze_cancel():
    """Abort an in-flight Breeze synthesis by resetting the local engine process."""
    cancelled = bool(breeze_manager.is_busy())
    if cancelled:
        try:
            breeze_manager.shutdown(fast=True)
        except Exception as exc:
            logger.warning("Breeze cancel shutdown failed: %s", exc)
    return {"ok": True, "cancelled": cancelled}


class BreezeVariantReq(BaseModel):
    variant: Literal["q8_0", "bf16"]


@app.post("/api/local/breeze/variant")
def api_breeze_variant(req: BreezeVariantReq):
    """Switch Breeze-TTS-2 weight variant between q8_0 and bf16."""
    setter = getattr(breeze_manager, "set_model_variant", None)
    if not callable(setter):
        raise HTTPException(status_code=501, detail="当前 Breeze 引擎版本暂不支持切换模型精度（q8_0 / bf16）。")
    try:
        res = setter(req.variant)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    status_out = breeze_manager.get_status()
    merged: Dict[str, Any] = {"ok": True, "variant": req.variant}
    if isinstance(status_out, dict):
        merged.update(status_out)
    if isinstance(res, dict):
        merged.update(res)
    merged["ok"] = True
    return merged


@app.post("/api/local/breeze/install")
def api_breeze_install():
    breeze_manager.start_install()
    return {"ok": True, **breeze_manager.get_status()}


class AddonInstallReq(BaseModel):
    addon_id: str = Field(..., min_length=1, max_length=64)


@app.get("/api/local/addons/status")
def api_addons_status():
    st = dict(addon_manager.get_status() or {})
    task_raw = st.get("task") if isinstance(st.get("task"), dict) else addon_manager.get_task_status()
    st["task"] = _enrich_addon_task_status(task_raw)
    return {"ok": True, **st}


@app.get("/api/local/addons/task-status")
def api_addons_task_status():
    return {"ok": True, **_enrich_addon_task_status(addon_manager.get_task_status())}


@app.post("/api/local/addons/task-cancel")
def api_addons_task_cancel(expected: Optional[str] = None):
    if expected:
        allowed = {x.strip() for x in expected.split(",") if x.strip()}
        task = addon_manager.get_task_status()
        if not task.get("active") or task.get("task_type") not in allowed:
            # The request may still be in pre-lock prep (FFmpeg, waiting for the engine):
            # cancel its scope so it aborts on entry instead of rendering anyway.
            pending = addon_manager.cancel_pending_scopes(allowed)
            return {"ok": True, "cancelled": bool(pending), "was_busy": False}
        return addon_manager.cancel_active_task(allowed)
    return addon_manager.cancel_active_task()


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


@app.get("/api/local/loras")
def api_local_loras(family: str = Query(default="", max_length=64)):
    """Discover local LoRA adapters inside managed MODELS_DIR / loras (optionally filtered by family)."""
    loras = _discover_local_loras(family=family)
    return {
        "ok": True,
        "loras_dir": str(_effective_loras_dir()),
        "family": _normalize_lora_family(family),
        "loras": loras,
    }


class SongModelSelectReq(BaseModel):
    model_id: Literal[ALL_SONG_MODEL_IDS]


@app.post("/api/local/addons/select-song-model")
def api_addons_select_song_model(req: SongModelSelectReq):
    try:
        st = addon_manager.select_song_model(req.model_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True, **st}


class CoverModelSelectReq(BaseModel):
    model_id: Literal[
        "soulx_singer_svc",
        "soulx_singer_svc_f16",
        "yingmusic_singer_plus",
        "yingmusic_singer_plus_f32",
        "vevo2",
        "seed_vc",
    ]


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


class LocalLlmInstallReq(BaseModel):
    tier_id: Optional[str] = Field(default=None, max_length=64)


class LocalLlmTierReq(BaseModel):
    tier_id: str = Field(..., min_length=1, max_length=64)


@app.get("/api/local/llm/status")
def api_local_llm_status():
    return {"ok": True, **local_llm_manager.get_status()}


@app.post("/api/local/llm/install")
def api_local_llm_install(req: Optional[LocalLlmInstallReq] = Body(default=None)):
    tier_id = (req.tier_id or "").strip() if req is not None else ""
    try:
        if tier_id:
            start_fn = local_llm_manager.start_install
            sig = inspect.signature(start_fn)
            if "tier_id" in sig.parameters or any(
                p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values()
            ):
                start_fn(tier_id=tier_id)
            else:
                setter = getattr(local_llm_manager, "set_active_tier", None)
                if callable(setter):
                    setter(tier_id)
                start_fn()
        else:
            local_llm_manager.start_install()
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"ok": True, **local_llm_manager.get_status(force=True)}


@app.post("/api/local/llm/select-tier")
def api_local_llm_select_tier(req: LocalLlmTierReq):
    """Switch the active Local LLM quality tier (e.g. Qwen3.5-4B Q8 / 9B UD-Q6 / 9B Q8)."""
    setter = getattr(local_llm_manager, "set_active_tier", None)
    if not callable(setter):
        raise HTTPException(status_code=501, detail="当前本地 LLM 引擎版本暂不支持切换模型档位。")
    try:
        tier_res = setter(req.tier_id.strip())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    status_out = local_llm_manager.get_status(force=True)
    out: Dict[str, Any] = {"ok": True}
    if isinstance(status_out, dict):
        out.update(status_out)
    if isinstance(tier_res, dict):
        out.update(tier_res)
    out["ok"] = True
    return out


@app.get("/api/local/beats/status")
def api_local_beats_status():
    """Return install & readiness status for the Beat This! ONNX beat/downbeat tracker."""
    mgr = _get_beat_tracker_manager()
    if mgr is None or not hasattr(mgr, "get_status"):
        return {
            "ok": True,
            "installed": False,
            "ready": False,
            "available": False,
            "installing": False,
            "error": "beat_tracker 模块未就绪",
        }
    return {"ok": True, "available": True, **dict(mgr.get_status() or {})}


@app.post("/api/local/beats/install")
def api_local_beats_install():
    """Start lazy download & installation of Beat This! ONNX weights."""
    mgr = _get_beat_tracker_manager()
    if mgr is None or not hasattr(mgr, "start_install"):
        raise HTTPException(status_code=503, detail="Beat This! 节拍追踪模块当前不可用。")
    try:
        mgr.start_install()
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"ok": True, "available": True, **dict(mgr.get_status() or {})}


@app.post("/api/local/beats/cancel")
def api_local_beats_cancel():
    """Cancel an in-flight Beat This! weight download."""
    mgr = _get_beat_tracker_manager()
    if mgr is None or not hasattr(mgr, "cancel_install"):
        return {"ok": True, "cancelled": False}
    res = mgr.cancel_install()
    if isinstance(res, dict):
        return {"ok": True, **res}
    return {"ok": True, "cancelled": bool(res)}


class MusicAnalyzeBeatsReq(BaseModel):
    audio_url: str = Field(..., min_length=1, max_length=512)


@app.post("/api/music/analyze-beats")
async def api_music_analyze_beats(req: MusicAnalyzeBeatsReq):
    """Analyze beats, downbeats, BPM, and meter for a local audio track via Beat This! ONNX."""
    src_path = resolve_local_audio(req.audio_url.strip())
    mgr = _get_beat_tracker_manager()
    analyze_fn = getattr(mgr, "analyze_beats", None) if mgr is not None else None
    if not callable(analyze_fn):
        try:
            import beat_tracker as _bt_mod

            analyze_fn = getattr(_bt_mod, "analyze_beats", None)
        except Exception:
            analyze_fn = None
    if not callable(analyze_fn):
        raise HTTPException(
            status_code=503,
            detail="Beat This! 节拍检测引擎尚未就绪，请先在「引擎与设置」中安装 Beat This! ONNX。",
        )

    t0 = time.monotonic()

    def _run_beats_sync() -> dict:
        try:
            sig = inspect.signature(analyze_fn)
            params = sig.parameters
            if "audio_path" in params or any(p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values()):
                kw: Dict[str, Any] = {"audio_path": src_path}
                if "ffmpeg_fn" in params or any(p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values()):
                    kw["ffmpeg_fn"] = run_ffmpeg
                return analyze_fn(**kw)
        except (TypeError, ValueError):
            pass
        return analyze_fn(src_path)

    try:
        res = await asyncio.to_thread(_run_beats_sync)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"节拍分析失败：{exc}") from exc

    if not isinstance(res, dict):
        raise HTTPException(status_code=502, detail="节拍分析引擎返回格式无效。")
    beats = [round(float(x), 4) for x in (res.get("beats") or [])]
    downbeats = [round(float(x), 4) for x in (res.get("downbeats") or [])]
    bpm = round(float(res.get("bpm") or 0.0), 2)
    meter = res.get("meter", 4)
    return {
        "ok": True,
        "audio_url": req.audio_url.strip(),
        "beats": beats,
        "downbeats": downbeats,
        "bpm": bpm,
        "meter": meter,
        "elapsed_sec": round(time.monotonic() - t0, 2),
    }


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
    _touch_heavy_activity("local_llm")
    try:
        st = local_llm_manager.warmup()
    except RuntimeError as exc:
        if "TASK_CANCELLED" in str(exc):
            raise HTTPException(status_code=499, detail="任务已取消") from exc
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    finally:
        _touch_heavy_activity("local_llm")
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
    opener = _LOOPBACK_HTTP_OPENER.open if _is_loopback_host(parsed_host) else _NO_REDIRECT_HTTP_OPENER.open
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
        url = f"{GEMINI_API_BASE}/models?pageSize=100"
        try:
            data = _llm_raw_request(
                url,
                method="GET",
                headers=gemini_headers(api_key, json_body=False),
                timeout=12.0,
            )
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

    if provider == "openai":
        api_key = _resolve_openai_official_key(req.api_key)
        if not api_key:
            raise HTTPException(
                status_code=400,
                detail="尚未配置官方 OpenAI API Key，请先配置 Key 后再拉取模型列表。",
            )
        try:
            data = _llm_raw_request(
                f"{cloud_media.OPENAI_OFFICIAL_BASE}/models",
                method="GET",
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "User-Agent": "Sonora/2.0",
                },
                timeout=12.0,
            )
        except urllib.error.HTTPError as exc:
            if exc.code in (401, 403):
                raise HTTPException(status_code=400, detail="OpenAI API Key 无效或无权限（HTTP 401/403）") from exc
            if exc.code == 429:
                raise HTTPException(status_code=502, detail="OpenAI 接口限流或额度不足（HTTP 429）") from exc
            raise HTTPException(status_code=502, detail=f"拉取 OpenAI 模型列表失败（HTTP {exc.code}）") from exc
        except Exception as exc:
            if _is_timeout_exc(exc):
                raise HTTPException(status_code=502, detail="拉取 OpenAI 模型列表超时，请检查网络或代理设置") from exc
            raise HTTPException(status_code=502, detail=f"无法连接 OpenAI 接口：{exc}") from exc
        all_ids = _extract_model_ids(data)
        ranked = sorted(
            all_ids,
            key=lambda s: (0 if s.lower().startswith("gpt-") else (1 if re.match(r"^o\d", s.lower()) else 2), s.lower()),
        )
        return {
            "ok": True,
            "provider": "openai",
            "models": ranked,
            "count": len(ranked),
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
                detail="尚未安装内置离线 Qwen3.5-4B 模型，请前往「引擎与设置 → 引擎与模型」一键下载。",
            )
        _touch_heavy_activity("local_llm")
        try:
            reply = local_llm_manager.chat_text("Reply with OK only.", system_prompt="Reply briefly.", timeout=90.0)
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"内置 Qwen3.5-4B 测试失败：{exc}") from exc
        finally:
            _touch_heavy_activity("local_llm")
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

    if provider == "openai":
        api_key = _resolve_openai_official_key(req.api_key)
        if not api_key:
            raise HTTPException(status_code=400, detail="尚未配置官方 OpenAI API Key，请先配置 Key 后再测试连接。")
        model = _resolve_openai_llm_model(req.model)
        try:
            res = _llm_raw_request(
                f"{cloud_media.OPENAI_OFFICIAL_BASE}/chat/completions",
                payload={
                    "model": model,
                    "messages": [{"role": "user", "content": "Reply with OK only."}],
                },
                method="POST",
                headers={
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {api_key}",
                    "User-Agent": "Sonora/2.0",
                },
                timeout=30.0,
            )
        except urllib.error.HTTPError as exc:
            if exc.code in (401, 403):
                raise HTTPException(status_code=400, detail="OpenAI API Key 无效或无权限（HTTP 401/403）") from exc
            if exc.code == 404:
                raise HTTPException(status_code=400, detail=f"模型不存在或无权限（HTTP 404：{model}）") from exc
            if exc.code == 429:
                raise HTTPException(status_code=502, detail="OpenAI 额度不足或触发限流（HTTP 429）") from exc
            err_tail = exc.read().decode("utf-8", errors="ignore")[:200]
            raise HTTPException(status_code=502, detail=f"OpenAI 返回错误（HTTP {exc.code}）：{err_tail}") from exc
        except Exception as exc:
            if _is_timeout_exc(exc):
                raise HTTPException(status_code=502, detail="连接 OpenAI 超时，请检查网络或代理设置") from exc
            raise HTTPException(status_code=502, detail=f"无法连接 OpenAI 接口：{exc}") from exc
        choices = res.get("choices") if isinstance(res, dict) else None
        if not isinstance(choices, list) or not choices:
            raise HTTPException(status_code=502, detail="OpenAI 未返回有效回复（choices 为空）")
        msg = choices[0].get("message") if isinstance(choices[0], dict) else None
        reply = str((msg or {}).get("content") or "").strip() or "OK"
        latency_ms = int((time.perf_counter() - t0) * 1000)
        return {
            "ok": True,
            "provider": "openai",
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
    except HTTPException:
        out_wav.unlink(missing_ok=True)
        raise
    except Exception as exc:
        out_wav.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=f"音频解析失败：{exc}") from exc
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
        "reply_note": {"type": "string"},
    },
    "required": ["style_prompt", "lyrics", "bpm", "keyscale", "timesignature", "duration_sec"],
}


def _song_caption_for_engine(
    family: str,
    style_prompt: str,
    *,
    bpm: Any = None,
    keyscale: Any = "",
    timesignature: Any = "",
) -> str:
    """Build the caption actually sent to an engine; YuE2 appends BPM/key/meter like ace_native.yue_payload."""
    base = (style_prompt or "").strip()
    if str(family or "").lower() != "yue2":
        return base
    parts = [base]
    if bpm is not None and str(bpm).strip():
        try:
            parts.append(f"{int(round(float(bpm)))} BPM")
        except (TypeError, ValueError):
            pass
    key = str(keyscale or "").strip()
    if key and key.lower() != "auto":
        parts.append(key)
    ts = str(timesignature or "").strip()
    if ts and ts.lower() != "auto":
        parts.append(f"{ts}/4")
    return ", ".join(p for p in parts if p)


def _fit_song_prompt_budget(
    family: str,
    style_prompt: str,
    lyrics: str,
    *,
    bpm: Any = None,
    keyscale: Any = "",
    timesignature: Any = "",
) -> tuple[str, str]:
    """Trim caption/lyrics to the 4096-character prompt budget of Flash GGUF and YuE2 GGUF."""
    fam = str(family or "").lower()
    base = (style_prompt or "").strip()
    words = (lyrics or "").strip()
    if fam not in ("ace_music", "yue2"):
        return base, words
    caption = _song_caption_for_engine(fam, base, bpm=bpm, keyscale=keyscale, timesignature=timesignature)
    room = 4096 - len(caption)
    if room < 64 and base:
        suffix_len = max(0, len(caption) - len(base))
        max_style = max(1, 4096 - suffix_len - 64)
        base = base[:max_style].rstrip() or base[:1]
        caption = _song_caption_for_engine(fam, base, bpm=bpm, keyscale=keyscale, timesignature=timesignature)
        room = max(0, 4096 - len(caption))
    if len(words) > room:
        cut = words[:room]
        if "\n" in cut:
            head = cut.rsplit("\n", 1)[0].rstrip()
            words = head if head else cut.strip()
        else:
            words = cut.strip()
    return base, words


def _native_engine_status_summary() -> str:
    """One-line readiness summary for Sonora's native MLX engines (never raises into the agent route)."""
    try:
        root = flash_native.worker.root
        if not flash_native.runtime_present(root):
            return "Native MLX runtime=missing"
        flash_ready = bool(flash_native.FlashRecipe().inspect(root).get("ready"))
        yue_ready = bool(flash_native.YueRecipe(model="yue2").inspect(root).get("ready"))
        step_ready = False
        for lm in ("4B", "0.6B"):
            for dit in ("xl-sft", "turbo", "sft", "xl-turbo"):
                for vae in ("official", "scragvae"):
                    try:
                        if flash_native.StepRecipe(lm=lm, dit=dit, vae=vae).inspect(root).get("ready"):
                            step_ready = True
                            break
                    except Exception:
                        continue
                if step_ready:
                    break
            if step_ready:
                break
        return (
            f"Native MLX runtime=ready, Flash MLX={'ready' if flash_ready else 'missing'}, "
            f"ACE-Step MLX={'ready' if step_ready else 'missing'}, YuE2 MLX={'ready' if yue_ready else 'missing'}"
        )
    except Exception:
        return "Native MLX runtime=unknown"


def _build_music_agent_system_prompt(installed_summary: str) -> str:
    return (
        "You are Sonora's concise Music Producer Agent. You deeply understand Sonora's workspace "
        "(歌词写歌, AI 翻唱, 改词纠音, 分轨提取, 音频扒谱, ACE-Step 局部重绘/续写加长/换风纯音乐, Flash MLX 边听边写/分段重写/LoRA) "
        "and each engine's real boundaries by runtime: "
        "ACE-Step 1.5 GGUF does editing/re-voice and supports LoRA adapters, but NO ABC score input or Flash timestamp retake; "
        "ACE-Step 1.5 MLX (Sonora) does editing/re-voice, streaming preview and one local LoRA adapter, but NO ABC score input or Flash timestamp retake; "
        "Flash MLX supports streaming preview, LM LoRA, ABC score+audio, timestamp/ABC-prefix retake and plan_caption, but NO repaint/extend; "
        "Flash GGUF is full-song generation with optional HoppouAI LM LoRA (lora_path/lora_scale): planner decides BPM/key/meter, "
        "NO explicit BPM/key/meter lock, NO plan editing, NO score input, NO retake/cover/audio editing; "
        "YuE2 takes lyrics + optional reference ABC score up to 360s and 4096 chars (BPM/key/meter are appended into its caption), but NO audio editing.\n"
        f"Currently installed local tool status: {installed_summary}.\n"
        "Map the user's Chinese or English request to concrete tool action(s). Return `action` = the primary action, "
        "and OPTIONAL `steps` (1-4 ordered actions) when the user asks for a compound workflow "
        "(e.g. 写一首并直接做出来 → compose_song, generate_song, evaluate_song; 按当前草稿生成 → generate_song, evaluate_song). "
        "For a simple request omit `steps` or return a single step.\n"
        "Allowed actions:\n"
        "- compose_song: write title, style tags, lyrics, BPM/key & duration with the AI lyricist. params: {idea?, language?, instrumental?}\n"
        "- generate_song: create a brand-new song or instrumental from a prompt. params: {style_prompt, instrumental, idea?, compose? (true = write lyrics with AI first), lyrics?, duration_sec?, use_draft? (true = generate from the current draft below)}\n"
        "- evaluate_song: after generation (or on an existing song) align vocals with ASR and self-check missed lines / duration drift. params: {}\n"
        "- revoice_instrumental: transform an existing song into an instrumental played by new instrument(s) via ACE-Step 1.5. params: {style_prompt (English music descriptor ending in 'instrumental, no vocals'), instrument_preset (piano|violin|cello|guzheng|jazz|chiptune|custom), instrumental: true}\n"
        "- extract_stems: separate vocals/backing track via BS-RoFormer. params: {mode: '2stem' or '6stem'}\n"
        "- transcribe_score: transcribe audio into ABC sheet music via SheetSage2. params: {}\n"
        "- repaint_section: modify part of an existing song's arrangement via ACE-Step 1.5. params: {}\n"
        "- extend_song: lengthen/continue an existing song via ACE-Step 1.5. params: {goal: 'auto'|'section'|'full'|'outro'}\n"
        "- fix_lyric: open 改词纠音 lyric typo/pronunciation fixer. params: {line_index?}\n"
        "- ai_cover: swap singing voice of an existing song via AI 翻唱 (SoulX-Singer / YingMusic-Singer+). params: {}\n"
        "- clarify: request is ambiguous, unrelated to music, or asks about capabilities — explain briefly & honestly in summary_zh/summary_en. params: {}\n"
        "Return strict JSON matching the schema. Pick target_song_id from the provided list if referring to a song."
    )


def _build_song_engine_prompt_context(model_id: str, spec: dict, max_dur_sec: int) -> tuple[str, str]:
    """Return source-verified (engine_name, capability_guidance) for the active Sonora song engine."""
    family = str(spec.get("family") or model_id or "").lower()
    runtime = str(spec.get("runtime") or "").lower()
    is_turbo = bool(spec.get("turbo"))
    if family == "ace_music":
        name = "ACE Music V1 Flash" + (" (MLX native)" if runtime == "native" else " (GGUF)")
        if runtime == "native":
            extra = (
                "Supports Flash LoRA style adapters, live streaming preview (边听边写), plan_caption (<=2048 chars), "
                "optional ABC score prefix + audio output (谱+音频), and timestamp/ABC-prefix retake (从指定秒数重写后续), "
                "explicit BPM/keyscale/timesignature and plan_caption_prompt. "
            )
        else:
            extra = (
                "GGUF Flash build: fast full-song generation up to 600s, supports optional ABC score output (generate_score), loop_depth, "
                "and one local HoppouAI-format Flash LM LoRA (lora_path/lora_scale); "
                "the planner decides BPM/key/meter internally, and it does NOT support explicit bpm/keyscale/timesignature, "
                "plan_caption/plan editing, score input, retake/cover/audio editing. "
            )
        return name, (
            f"Active engine contract ({name}): 48kHz stereo, auto or up to {max_dur_sec}s, 30+ languages (zh/yue/en/ja/ko etc.). "
            f"{extra}"
            "HARD LIMIT: caption + lyrics combined (or caption + '[Instrumental]') MUST be <= 4096 characters; over-limit requests are rejected with 422. "
            "Keep style tags crisp (5-12 English descriptors, primary genre FIRST, concrete instruments/timbres). "
            "Avoid vague adjectives and avoid parenthetical stage cues inside lyrics."
        )
    if family == "yue2":
        return "YuE2", (
            f"Active engine contract (YuE2): auto or 1-{max_dur_sec}s (max 6 min), supports lyrics + optional reference ABC score (melody/full/off CoT). "
            "Does NOT support route cover/repaint/extend, audio editing, reference voice, LoRA, negative prompt, or standalone Flash retake. "
            "HARD LIMIT: caption + BPM/key/time-sig + lyrics combined MUST be <= 4096 characters (over-limit requests are rejected with 422). "
            "Note: Sonora automatically appends BPM, keyscale, and time signature into YuE2's caption (including GGUF runtime), so DO NOT repeat them inside `style_prompt`."
        )
    if runtime == "native":
        return "ACE-Step 1.5 (Step MLX)", (
            f"Active engine contract (Step MLX): auto or 10-{max_dur_sec}s, accepts explicit bpm/keyscale/timesignature, "
            "supports streaming preview, one local LoRA adapter (lora_path/lora_scale), and audio repaint/extend editing. "
            "Does NOT support ABC score input or Flash timestamp retake."
        )
    variant = "XL/Base (rich harmony & structure)" if (spec.get("dit") and not is_turbo) else "Turbo (fast iteration)"
    return f"ACE-Step 1.5 {variant}", (
        f"Active engine contract (ACE-Step 1.5 {variant}, GGUF): auto or 10-{max_dur_sec}s, accepts explicit bpm/keyscale/timesignature, "
        "supports full audio editing (局部重绘 repaint, 续写加长 extend, and 换风纯音乐 re-voice instrumental cover) "
        "and ACE-Step LoRA adapters (lora_path/lora_scale). "
        "Does NOT support ABC score input or Flash timestamp retake. "
        "Repeat identical [chorus] lines so the melody locks tightly across choruses."
    )


class SongInspirationReq(BaseModel):
    story: str = Field(default="", max_length=2000)
    keywords: str = Field(default="", max_length=1500)
    must_include: str = Field(default="", max_length=1500)
    avoid: str = Field(default="", max_length=1500)
    rhyme: str = Field(default="", max_length=300)
    reference_lyrics: str = Field(default="", max_length=6000)


class SongDraftContextReq(BaseModel):
    title: str = Field(default="", max_length=300)
    style_prompt: str = Field(default="", max_length=4000)
    lyrics: str = Field(default="", max_length=20000)
    bpm: Optional[int] = Field(default=None, ge=30, le=300)
    keyscale: str = Field(default="", max_length=64)
    timesignature: str = Field(default="", max_length=16)
    duration_sec: Optional[int] = Field(default=None, ge=-1, le=900)
    language: str = Field(default="", max_length=32)
    instrumental: bool = False


class SongAiComposeReq(BaseModel):
    idea: str = Field(..., min_length=1, max_length=4000)
    language: str = Field(default="zh", max_length=32)
    allow_language_infer: bool = True
    instrumental: bool = False
    model_id: str = Field(default="ace_step", max_length=32)
    llm: Optional[dict] = None
    llm_provider: Optional[str] = None
    llm_model: Optional[str] = None
    llm_base_url: Optional[str] = None
    llm_api_key: Optional[str] = None
    instruction: str = Field(default="", max_length=2000)
    current: Optional[SongDraftContextReq] = None
    history: List[str] = Field(default_factory=list, max_length=8)
    inspiration: Optional[SongInspirationReq] = None
    section_target: Optional[str] = Field(default=None, max_length=64)


SECTION_REWRITE_SCHEMA = {
    "type": "object",
    "properties": {
        "sections": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "index": {"type": "integer"},
                    "lines": {"type": "array", "items": {"type": "string"}},
                },
                "required": ["index", "lines"],
            },
        },
        "reply_note": {"type": "string"},
    },
    "required": ["sections"],
}


def _infer_song_language_from_idea(idea: str, fallback: str = "zh") -> str:
    """Override default UI language when the song idea (or latest refinement) explicitly names a vocal language."""
    raw = (idea or "").strip()
    # During multi-turn refinement, ONLY inspect the latest user refinement instruction —
    # never let English style descriptors like "Current style: 80s Japanese pop production" hijack language.
    ref_match = re.search(r"refinement\s+instruction\s*:\s*(.+)$", raw, flags=re.IGNORECASE | re.DOTALL)
    low = (ref_match.group(1) if ref_match else raw).strip().lower()
    if any(k in low for k in ("粤语", "粵語", "广东话", "廣東話", "粤曲", "cantonese")):
        return "yue"
    # Strip common genre/instrument/production adjectives so "retro Japanese pop" / "Korean R&B" never hijack vocal language.
    cleaned = re.sub(
        r"\bjapanese\s+(?:city\s*pop|pop|funk|retro|synth|jazz|lo-?fi|fusion|rock|indie|disco|vibe|style|production|ballad|r&b)\b",
        " ",
        low,
    )
    cleaned = re.sub(
        r"\bkorean\s+(?:pop|r&b|ballad|rock|indie|drama|style|vibe|production)\b",
        " ",
        cleaned,
    )
    cleaned = re.sub(r"\benglish\s+horn\b", " ", cleaned)
    if any(k in cleaned for k in ("英文歌", "英语歌", "英文", "英语", "english")):
        return "en"
    if any(k in cleaned for k in ("日语歌", "日文歌", "日语", "日文", "japanese", "日本語")):
        return "ja"
    if any(k in cleaned for k in ("韩语歌", "韩文歌", "韩语", "韩文", "korean", "한국어")):
        return "ko"
    if any(k in cleaned for k in ("普通话", "国语", "國語", "华语", "中文歌", "中文唱", "用中文", "中文", "mandarin")):
        return "zh"
    return fallback or "zh"


_SECTION_ALIASES = {
    "verse": "verse", "主歌": "verse",
    "chorus": "chorus", "副歌": "chorus", "refrain": "chorus", "hook": "chorus",
    "pre-chorus": "pre-chorus", "prechorus": "pre-chorus", "预副歌": "pre-chorus",
    "前副歌": "pre-chorus", "导歌": "pre-chorus",
    "post-chorus": "post-chorus", "postchorus": "post-chorus", "后副歌": "post-chorus",
    "bridge": "bridge", "桥段": "bridge", "过渡段": "bridge",
    "outro": "outro", "尾声": "outro", "尾奏": "outro",
    "intro": "intro", "前奏": "intro", "引子": "intro",
}
_SECTION_KW_PATTERNS = (
    ("pre-chorus", r"预副歌|前副歌|导歌|pre[\s_-]?chorus"),
    ("post-chorus", r"后副歌|post[\s_-]?chorus"),
    ("chorus", r"副歌|高潮部分|chorus|refrain"),
    ("verse", r"主歌|verse"),
    ("bridge", r"桥段|过渡段|bridge"),
    ("outro", r"尾声|尾奏|结尾段|outro"),
    ("intro", r"前奏|引子|intro"),
)
_SECTION_EDIT_VERBS = re.compile(
    r"改写|重写|改一下|改成|改为|改成|改|换成|换掉|替换|修改|调整|写成|变短|缩短|精简|删短|删减|删掉|加长|扩写|补写|润色|重做|"
    r"rewrite|redo|change|replace|edit|shorten|trim|lengthen|expand|reword",
    flags=re.IGNORECASE,
)
_ARRANGEMENT_ONLY = re.compile(
    r"钢琴|大提琴|小提琴|吉他|贝斯|bass|鼓点|架子鼓|打击乐|配器|编曲|乐器|混音|音色|声线|声音|唱腔|唱得|演唱|人声|"
    r"男声|女声|rap|说唱|速度|快一点|慢一点|快些|慢些|bpm|调性|升调|降调|加贝斯|加鼓|加弦乐|"
    r"摇滚|流行|爵士|电子|嘻哈|民谣|古风|rock|pop|jazz|edm|electronic|folk|metal|punk",
    flags=re.IGNORECASE,
)
_LYRIC_REF_WORDS = re.compile(r"歌词|词句|句子|这句|这几句|押韵|韵脚|lyric|line\b", flags=re.IGNORECASE)
_CN_DIGITS = {"零": 0, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}


def _parse_cn_number(token: str) -> Optional[int]:
    t = str(token or "").strip()
    if not t:
        return None
    if t.isdigit():
        return int(t)
    if t in ("末", "最后", "最後", "last", "final"):
        return -1
    if "十" in t:
        left, _, right = t.partition("十")
        tens = _CN_DIGITS.get(left, 1) if left else 1
        ones = _CN_DIGITS.get(right, 0) if right else 0
        return tens * 10 + ones
    if len(t) == 1 and t in _CN_DIGITS:
        return _CN_DIGITS[t]
    return None


def _norm_section_type(tag_text: str) -> str:
    low = str(tag_text or "").strip().lower()
    if "pre" in low and "chorus" in low:
        return "pre-chorus"
    if "post" in low and "chorus" in low:
        return "post-chorus"
    for key, value in _SECTION_ALIASES.items():
        if low == key or low.startswith(key + " ") or low.startswith(key + ":") or low.startswith(key + "-") or low.startswith(key + "（") or low.startswith(key + "("):
            return value
    if low.startswith("chorus"):
        return "chorus"
    if low.startswith("verse"):
        return "verse"
    if low.startswith("bridge"):
        return "bridge"
    if low.startswith("outro"):
        return "outro"
    if low.startswith("intro"):
        return "intro"
    return (re.split(r"[\s:(\-（]", low, maxsplit=1)[0] or "section")


def _parse_section_target(value: str):
    raw = (value or "").strip().lower()
    if not raw:
        return None
    parts = [part.strip() for part in raw.split(":") if part.strip()]
    if not parts:
        return None
    target = {"type": None, "occurrence": None, "line_numbers": []}
    i = 0
    while i < len(parts):
        part = parts[i]
        if part in ("line", "lines", "句", "行") and i + 1 < len(parts):
            n = _parse_cn_number(parts[i + 1])
            if n and n > 0:
                target["line_numbers"].append(n)
            i += 2
            continue
        norm = _norm_section_type(part)
        if norm in set(_SECTION_ALIASES.values()):
            target["type"] = norm
            i += 1
            continue
        n = _parse_cn_number(part)
        if n is not None and target["occurrence"] is None:
            target["occurrence"] = n
        i += 1
    return target if (target["type"] or target["line_numbers"]) else None


def _detect_section_instruction(text: str):
    """Detect whether a refinement instruction targets specific lyric section(s)/line(s)."""
    t = (text or "").strip()
    if not t or not _SECTION_EDIT_VERBS.search(t):
        return None
    if _ARRANGEMENT_ONLY.search(t) and not _LYRIC_REF_WORDS.search(t):
        return None
    sec_type = None
    for name, pattern in _SECTION_KW_PATTERNS:
        if re.search(pattern, t, flags=re.IGNORECASE):
            sec_type = name
            break
    line_numbers: List[int] = []
    for m in re.finditer(r"第\s*([一二两三四五六七八九十\d]+)\s*[句行]", t):
        n = _parse_cn_number(m.group(1))
        if n and n > 0 and n not in line_numbers:
            line_numbers.append(n)
    if not sec_type and not line_numbers:
        return None
    occurrence = None
    if sec_type:
        cn = r"[一二两三四五六七八九十\d]+"
        section_words = r"(?:预副歌|前副歌|后副歌|副歌|主歌|桥段|尾声|尾奏|前奏|chorus|verse|bridge|outro|intro)"
        patterns = (
            rf"第\s*({cn})\s*(?:段|遍|个|次)?\s*(?:的)?\s*{section_words}",
            rf"{section_words}\s*(?:第|#)?\s*({cn})(?!\s*[句行])",
            rf"\b(?:chorus|verse|bridge|outro|intro)\s*({cn})\b",
        )
        for pattern in patterns:
            m = re.search(pattern, t, flags=re.IGNORECASE)
            if m:
                n = _parse_cn_number(m.group(1))
                if n is not None:
                    occurrence = n
                    break
        if occurrence is None and re.search(
            rf"(?:最后|最後|末|最终|final|last)\s*(?:一段|一遍|个|的)?\s*{section_words}",
            t,
            flags=re.IGNORECASE,
        ):
            occurrence = -1
        if occurrence == 1:
            occurrence = 1
    return {"type": sec_type, "occurrence": occurrence, "line_numbers": line_numbers}


def _parse_lyric_blocks(lyrics: str):
    lines = (lyrics or "").splitlines()
    blocks = []
    current = None
    for idx, line in enumerate(lines):
        m = re.fullmatch(r"\s*\[([^\]\n]{1,40})\]\s*", line)
        if m:
            current = {
                "tag": m.group(1).strip(),
                "type": _norm_section_type(m.group(1)),
                "tag_idx": idx,
                "line_idxs": [],
            }
            blocks.append(current)
        elif current is not None:
            current["line_idxs"].append(idx)
    for block in blocks:
        block["sung_idxs"] = [i for i in block["line_idxs"] if lines[i].strip()]
    if not blocks:
        sung = [i for i, line in enumerate(lines) if line.strip()]
        if sung:
            blocks.append({
                "tag": "",
                "type": "body",
                "tag_idx": -1,
                "line_idxs": list(range(len(lines))),
                "sung_idxs": sung,
            })
    return lines, blocks


def _resolve_section_rewrite_targets(blocks, lines, target):
    """Return (groups, error_message). Groups hold the blocks to rewrite; repeated identical bodies are grouped."""
    sec_type = (target or {}).get("type")
    occurrence = (target or {}).get("occurrence")
    line_numbers = list((target or {}).get("line_numbers") or [])

    def group_for(block, positions=None):
        ordinal = blocks.index(block) + 1
        return {
            "id": ordinal,
            "tag": block.get("tag") or "",
            "block": block,
            "members": [block],
            "repeats": 1,
            "line_positions": positions,
        }

    if sec_type:
        typed = [b for b in blocks if b["type"] == sec_type and b["sung_idxs"]]
        if not typed:
            typed = [b for b in blocks if b["type"] == sec_type]
        if not typed:
            return None, f"当前草稿里没有找到【{sec_type}】段落标记"
        if occurrence is not None:
            idx = occurrence - 1 if occurrence > 0 else len(typed) - 1
            if idx < 0 or idx >= len(typed):
                return None, f"当前草稿只有 {len(typed)} 段【{sec_type}】，没有第 {occurrence} 段"
            chosen = [typed[idx]]
        else:
            chosen = typed
        positions = None
        if line_numbers:
            positions = list(dict.fromkeys(line_numbers))
            for b in chosen:
                if max(positions) > len(b["sung_idxs"]):
                    return None, f"[{b['tag'] or '段落'}] 只有 {len(b['sung_idxs'])} 句，没有第 {max(positions)} 句"
        buckets = {}
        for b in chosen:
            body_key = "\n".join(lines[i].strip() for i in b["sung_idxs"])
            if body_key in buckets:
                group = buckets[body_key]
                group["members"].append(b)
                group["repeats"] += 1
                continue
            buckets[body_key] = group_for(b, positions)
        return list(buckets.values()), ""

    if line_numbers:
        total = sum(len(b["sung_idxs"]) for b in blocks)
        for n in line_numbers:
            if n < 1 or n > total:
                return None, f"当前草稿共有 {total} 句可唱歌词，没有第 {n} 句"
        groups = []
        offset = 0
        for b in blocks:
            cnt = len(b["sung_idxs"])
            positions = [n - offset for n in line_numbers if offset < n <= offset + cnt]
            if positions:
                groups.append(group_for(b, positions))
            offset += cnt
        return groups, ""
    return None, "未识别到需要改写的段落"


def _build_inspiration_prompt_block(insp: Optional[SongInspirationReq]) -> str:
    if insp is None:
        return ""
    parts = []
    if insp.story.strip():
        parts.append(f"- Story / imagery from the user: {insp.story.strip()}")
    if insp.keywords.strip():
        parts.append(f"- Keywords / motifs to weave in: {insp.keywords.strip()}")
    if insp.must_include.strip():
        parts.append(f"- MUST naturally include these words or phrases: {insp.must_include.strip()}")
    if insp.avoid.strip():
        parts.append(f"- MUST NOT use these words or phrases: {insp.avoid.strip()}")
    if insp.rhyme.strip():
        parts.append(f"- Rhyme / phonetic preference: {insp.rhyme.strip()}")
    if insp.reference_lyrics.strip():
        parts.append(
            "- Reference lyric fragment for tone and imagery ONLY (never copy its lines or phrases verbatim):\n"
            f"{insp.reference_lyrics.strip()}"
        )
    if not parts:
        return ""
    return "Inspiration notes from the user (treat as creative constraints):\n" + "\n".join(parts)


def _coerce_section_lines(value) -> List[str]:
    if isinstance(value, str):
        value = value.splitlines()
    if not isinstance(value, list):
        return []
    out: List[str] = []
    for item in value:
        text = str(item or "").strip()
        if not text:
            continue
        if re.fullmatch(r"\[[^\]\n]+\]", text):
            continue
        out.append(text)
    return out


def _run_section_rewrite(
    *,
    req: SongAiComposeReq,
    current: SongDraftContextReq,
    instruction: str,
    llm_cfg: dict,
    lang_code: str,
    lang_hint: str,
    inst_mode: bool,
    engine_desc: str,
    max_dur_sec: int,
) -> Optional[dict]:
    lyrics = current.lyrics or ""
    if not lyrics.strip() or not instruction:
        return None
    if req.section_target:
        target = _parse_section_target(req.section_target)
    else:
        target = _detect_section_instruction(instruction)
    if not target:
        return None
    lines, blocks = _parse_lyric_blocks(lyrics)
    groups, error = _resolve_section_rewrite_targets(blocks, lines, target)
    if error:
        raise HTTPException(status_code=422, detail=f"无法局部改写：{error}")
    if not groups:
        return None

    sys_prompt = (
        "You are Sonora's expert lyric editor. You rewrite ONLY the requested lyric section(s) of an existing song. "
        "Never rewrite, reorder, or delete any section or line that is not explicitly requested.\n"
        f"Active engine: {engine_desc}.\n"
        f"Lyric language: {lang_hint}.\n"
        "Rules: keep natural singable meter and rhyme; for Chinese (zh/yue) keep lines short (6-11 Chinese characters), "
        "no spaces between Chinese characters, and keep repeated chorus sections identical; "
        "NEVER put stage, production, or instrument directions in parentheses inside lyrics; "
        "do not output section tags like [chorus] inside `lines`; do not add explanation inside `lines`.\n"
        "Return strict JSON matching the schema: {\"sections\": [{\"index\": <section index>, \"lines\": [\"...\", ...]}], \"reply_note\": \"...\"}. "
        "Use the exact section index numbers given in the user prompt and include every requested index exactly once."
    )

    song_lines = [
        f"Song title: {current.title.strip() or '(untitled)'}",
        f"Song idea: {req.idea.strip()}",
        f"Current style: {current.style_prompt.strip() or '(none)'}",
        f"Instrumental only: {'true' if inst_mode else 'false'}",
        f"Target engine: {engine_desc}",
    ]
    if req.history:
        song_lines.append("Previous refinement instructions: " + " | ".join(h.strip() for h in req.history[-6:] if h.strip()))
    insp_block = _build_inspiration_prompt_block(req.inspiration)
    if insp_block:
        song_lines.append(insp_block)
    song_lines.append(f"Full current lyrics (for context, rhyme and structure continuity):\n{lyrics}")
    song_lines.append("Target sections to rewrite:")
    for g in groups:
        body = [lines[i].strip() for i in g["block"]["sung_idxs"]]
        repeat_note = f" (repeats {g['repeats']}x — rewritten lines apply to every identical repeat)" if g["repeats"] > 1 else ""
        if g["line_positions"]:
            pos_note = ", ".join(str(p) for p in g["line_positions"])
            song_lines.append(f"Section index {g['id']} — [{g['tag'] or 'body'}]{repeat_note}; REWRITE ONLY line(s) {pos_note} (1-based inside section):")
            for pos, text in enumerate(body, start=1):
                mark = "  <-- REWRITE THIS LINE" if pos in g["line_positions"] else "  (keep verbatim)"
                song_lines.append(f"{pos}. {text}{mark}")
        else:
            song_lines.append(f"Section index {g['id']} — [{g['tag'] or 'body'}]{repeat_note}:")
            for pos, text in enumerate(body, start=1):
                song_lines.append(f"{pos}. {text}")
    song_lines.append(f"User instruction: {instruction}")
    song_lines.append(
        "Output requirement: return one JSON object; for each Section index return `lines` as an array of lyric lines. "
        "When only specific line numbers are marked, either return the full section with every unmarked line copied verbatim, "
        "or return exactly the replacement lines for the marked positions in order."
    )
    user_prompt = "\n".join(song_lines)

    def parse_and_validate(parsed_obj):
        if not isinstance(parsed_obj, dict):
            return None, "response is not a JSON object"
        raw_sections = parsed_obj.get("sections")
        if not isinstance(raw_sections, list):
            return None, "missing `sections` array"
        by_id = {}
        for item in raw_sections:
            if not isinstance(item, dict):
                continue
            try:
                idx = int(item.get("index"))
            except Exception:
                continue
            clean = _coerce_section_lines(item.get("lines"))
            if clean:
                by_id[idx] = clean
        plans = {}
        for g in groups:
            got = by_id.get(g["id"])
            if not got:
                return None, f"missing section index {g['id']}"
            orig_body = [lines[i].strip() for i in g["block"]["sung_idxs"]]
            if g["line_positions"]:
                pos = g["line_positions"]
                if len(got) == len(orig_body):
                    for p_idx in range(1, len(orig_body) + 1):
                        if p_idx not in pos and got[p_idx - 1] != orig_body[p_idx - 1]:
                            return None, f"section {g['id']} changed line {p_idx}, which must stay verbatim"
                    plans[g["id"]] = {p: got[p - 1] for p in pos}
                elif len(got) == len(pos):
                    plans[g["id"]] = {p: got[k] for k, p in enumerate(pos)}
                else:
                    return None, f"section {g['id']} returned {len(got)} lines; expected {len(orig_body)} or {len(pos)}"
            else:
                if not (1 <= len(got) <= 24):
                    return None, f"section {g['id']} must return between 1 and 24 lines"
                plans[g["id"]] = got
        note = str(parsed_obj.get("reply_note") or "").strip()[:120]
        return {"plans": plans, "note": note}, ""

    parsed_result = None
    last_error = ""
    for attempt in range(2):
        prompt = user_prompt
        if attempt == 1:
            prompt = (
                f"{user_prompt}\n\nCorrection required: {last_error}. "
                "Return the corrected JSON only; do not change any line that must stay verbatim."
            )
        try:
            parsed_obj = call_llm_json(prompt, sys_prompt, llm_config=llm_cfg, json_schema=SECTION_REWRITE_SCHEMA)
        except HTTPException:
            raise
        except Exception as exc:
            last_error = str(exc)
            continue
        parsed_result, last_error = parse_and_validate(parsed_obj)
        if parsed_result is not None:
            break
    if parsed_result is None:
        raise HTTPException(
            status_code=502,
            detail=f"AI 局部改写未通过校验（原稿保持不变）：{last_error or '模型未返回合规 JSON'}",
        )

    new_lines = list(lines)
    replace_ops = []
    for g in groups:
        plan = parsed_result["plans"][g["id"]]
        if g["line_positions"]:
            for member in g["members"]:
                for pos, repl in plan.items():
                    new_lines[member["sung_idxs"][pos - 1]] = repl
        else:
            for member in g["members"]:
                idxs = member["sung_idxs"]
                if idxs:
                    replace_ops.append((idxs[0], idxs[-1], list(plan)))
    for start, end, body in sorted(replace_ops, key=lambda op: op[0], reverse=True):
        new_lines[start:end + 1] = body
    new_lyrics = "\n".join(new_lines).strip()

    title_out = current.title.strip()
    style_out = current.style_prompt.strip()
    if lang_code == "yue" and not inst_mode and style_out:
        lo_style = style_out.lower()
        if "cantopop" not in lo_style and "cantonese" not in lo_style:
            style_out = f"Cantopop, {style_out}"
    if not style_out:
        style_out = req.idea.strip()
    bpm_out = current.bpm if current.bpm else 96
    key_out = (current.keyscale or "C major").strip()[:32]
    ts_raw = (current.timesignature or "4").strip()
    ts_out = ts_raw[0] if ts_raw and ts_raw[0] in ("2", "3", "4", "6") else "4"
    if current.duration_sec is not None and 30 <= int(current.duration_sec) <= max_dur_sec:
        dur_out = int(current.duration_sec)
    else:
        dur_out = _estimate_natural_song_duration_sec(
            new_lyrics, bpm=bpm_out, instrumental=inst_mode, style_prompt=style_out, max_dur_sec=max_dur_sec
        )
    reply_note = parsed_result["note"] or (
        "已只改写指定段落，其余歌词逐字保持原样。"
    )
    return {
        "ok": True,
        "title": title_out,
        "style_prompt": style_out,
        "lyrics": new_lyrics,
        "bpm": bpm_out,
        "keyscale": key_out,
        "timesignature": ts_out,
        "duration_sec": dur_out,
        "language": (current.language or lang_code or "zh"),
        "instrumental": inst_mode,
        "engine": engine_desc,
        "reply_note": reply_note,
        "mode": "section",
        "changed_sections": [{"index": g["id"], "tag": g["tag"]} for g in groups],
    }


def _clamp_composed_duration(
    llm_dur: int,
    est_dur: int,
    *,
    max_dur_sec: int,
    instrumental: bool,
) -> int:
    """Respect the LLM duration estimate but fence it to the natural length so drafts don't collapse to 180s."""
    if not (30 <= llm_dur <= max_dur_sec):
        return est_dur
    if instrumental:
        if llm_dur == 180:
            return est_dur
        lo = max(30, int(round(est_dur * 0.6)))
        hi = min(max_dur_sec, int(round(est_dur * 1.5)))
        return max(lo, min(hi, llm_dur))
    lo = max(30, int(round(est_dur * 0.75)))
    hi = min(max_dur_sec, int(round(est_dur * 1.35)))
    if hi < lo:
        hi = min(max_dur_sec, lo)
    return max(lo, min(hi, llm_dur))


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
    has_openai_key = bool(_resolve_openai_official_key(llm_cfg.get("api_key")))
    has_local_llm = local_llm_manager.is_installed()
    if provider == "local_llm" and not has_local_llm:
        raise HTTPException(
            status_code=400,
            detail="尚未安装内置离线 Qwen3.5-4B 模型，请前往「引擎与设置 → 引擎与模型」一键下载（2.6 GB，免 Key 离线可用）。",
        )
    if provider == "openai" and not has_openai_key:
        raise HTTPException(
            status_code=400,
            detail="尚未配置官方 OpenAI API Key，请前往「引擎与设置 → 引擎与模型」填写 OpenAI API Key，或切换其他大模型。",
        )
    if provider not in ("openai", "openai_compat", "local_llm") and not has_gemini_key and not has_local_llm:
        raise HTTPException(
            status_code=400,
            detail="尚未配置 AI 编曲大模型：请前往「引擎与设置」一键下载内置离线 Qwen3.5-4B（2.6 GB 免 Key），或接入本机 Ollama / DeepSeek / OpenAI / Gemini API Key。",
        )

    req_lang = (req.language or "zh").strip().lower() or "zh"
    legacy_ref_match = re.search(
        r"refinement\s+instruction\s*:\s*(.+)$", idea, flags=re.IGNORECASE | re.DOTALL
    )
    instruction = (req.instruction or "").strip() or (
        legacy_ref_match.group(1).strip() if legacy_ref_match else ""
    )
    lang_source = instruction if (req.current is not None and instruction) else idea
    lang_code = _infer_song_language_from_idea(lang_source, req_lang) if req.allow_language_infer else req_lang
    lang_map = {
        "zh": "Mandarin Chinese (中文普通话)",
        "yue": (
            "Cantonese Chinese (粤语歌词：请使用地道粤语口语用词与粤语韵脚，"
            "例如 佢/喺/嘅/唔/咗/冇/咁/嗰/仲/返 等，绝不要写成普通话书面语歌词)"
        ),
        "en": "English",
        "ja": "Japanese (日本語)",
        "ko": "Korean (한국어 / 韩语歌词)",
        "auto": "match the language of the song idea",
    }
    lang_hint = lang_map.get(lang_code, lang_code)
    mid_low = (req.model_id or "").strip().lower()
    spec = SONG_REGISTRY.get(mid_low, {})
    inst_mode = bool(req.instrumental) or bool(req.current and req.current.instrumental and req.current.lyrics.strip() == "[Instrumental]")
    max_dur_sec = spec.get("maxDuration", 360)
    engine_desc, engine_guidance = _build_song_engine_prompt_context(mid_low, spec, max_dur_sec)

    if req.current is not None and instruction and req.current.lyrics.strip() and not inst_mode:
        section_result = _run_section_rewrite(
            req=req,
            current=req.current,
            instruction=instruction,
            llm_cfg=llm_cfg,
            lang_code=lang_code,
            lang_hint=lang_hint,
            inst_mode=inst_mode,
            engine_desc=engine_desc,
            max_dur_sec=max_dur_sec,
        )
        if section_result is not None:
            fam = str(spec.get("family") or mid_low).lower()
            if fam in ("ace_music", "yue2"):
                fixed_style = str(section_result.get("style_prompt") or "").strip()[:1200].rstrip()
                fixed_style, fixed_lyrics = _fit_song_prompt_budget(
                    fam,
                    fixed_style,
                    str(section_result.get("lyrics") or ""),
                    bpm=section_result.get("bpm") if fam == "yue2" else None,
                    keyscale=section_result.get("keyscale", "") if fam == "yue2" else "",
                    timesignature=section_result.get("timesignature", "") if fam == "yue2" else "",
                )
                section_result["style_prompt"] = fixed_style
                section_result["lyrics"] = fixed_lyrics
            return section_result

    sys_prompt = (
        f"You are Sonora's friendly, expert music producer and lyricist for local AI song generation ({engine_desc}). "
        "You know Sonora's full music workflow: 歌词写歌 (灵感写歌对话 / 专业模式), AI 翻唱 (SoulX-Singer / YingMusic-Singer+), "
        "改词纠音 (with {同音字} pronunciation hints), BS-RoFormer 2/6-stem separation, SheetSage2 ABC transcription, "
        "ACE-Step repaint/extend/re-voice cover, LoRA adapters (Flash MLX / Flash GGUF HoppouAI LM / ACE-Step GGUF & MLX), and Flash streaming preview / timestamp retake. "
        "Never promise an engine feature that the active engine contract below does not support.\n"
        "When a current draft and a refinement instruction are provided, treat the task as an EDIT of THAT song: "
        "keep the title, style, structure, BPM/key and lyrics stable unless the user's instruction asks to change them, "
        "apply the requested change faithfully instead of rewriting everything from scratch, and preserve every line the user asked to keep. "
        "When inspiration notes are provided, honor them strictly: naturally include must-include words, never use forbidden words/phrases, "
        "and use any reference lyric fragment for tone and imagery only — never copy its lines verbatim.\n"
        f"{engine_guidance}\n"
        "Return strict JSON matching the schema with: "
        "0) `title`: a concise, evocative song title (2-8 Chinese characters or 2-4 English words, no quotes or brackets). "
        "1) `style_prompt`: 5-12 concise comma-separated English musical descriptor tags (never exceed 15 tags, which dilutes conditioning). "
        "Always put the primary genre FIRST (for Cantonese/`yue`, start with `Cantopop`; e.g. 'Cantopop, 90s Hong Kong pop ballad, fingerpicked acoustic guitar, lush strings, warm analog synth, emotive male vocal, polished retro production'). "
        "Use concrete instruments and textures (e.g. 'fingerpicked acoustic guitar', '80s gated snare', 'upright bass') instead of vague terms like 'guitar, drums'. "
        "If instrumental=true, omit ALL vocal descriptors (no vocal/singer/choir words) and include 'instrumental, no vocals'. "
        "2) `lyrics`: if instrumental=true, return exactly '[Instrumental]'; otherwise write vivid, singable full-length structured lyrics with lowercase section tags `[verse]`, `[pre-chorus]`, `[chorus]`, `[bridge]`, `[outro]` in the requested language. "
        "NEVER put stage, production, or instrument directions in parentheses inside the lyrics (e.g. '(guitar swells)', '(soft piano)', '(instrumental break)', '(fade out)') — models literally sing or speak them. "
        "To avoid abrupt mid-word cutoffs, always end vocal songs with a resolving `[outro]` section (2-4 gentle closing lines or soft vocal resolution) and, when fitting the mood, include `gentle fade out ending` or `soft acoustic outro` in `style_prompt`. "
        "Unless the user explicitly asks for a short clip/demo/jingle, default to a complete mainstream 3:15-4:00 song structure (about 30-36 short lines total): `[verse]` (4 lines) + `[pre-chorus]` (2-4 lines) + `[chorus]` (4-6 lines) + `[verse]` (4 lines) + `[pre-chorus]` (2-4 lines) + `[chorus]` (identical lyrics) + `[bridge]` (4 lines) + final `[chorus]` (identical lyrics) + `[outro]` (2-4 short lines). "
        "For Chinese (`zh` / `yue`) lyrics: keep each line short and balanced (6-11 Chinese characters, easy to breathe and match beats), write NO spaces between Chinese characters inside a line (e.g. '把今天的疲惫放进路旁', never '把今天的疲惫 放进路旁'), avoid overly dense prose, and keep every repeated `[chorus]` section identical so melody locks in cleanly without dropped lines. "
        "3) `bpm`: integer between 64 and 168 (for gentle Mandarin/Cantonese ballads, prefer 78-94 BPM unless the user explicitly asks for very slow or fast). "
        "4) `keyscale`: standard musical key like 'C major', 'G major', 'A minor', 'D minor', 'F major', 'E minor'. "
        "5) `timesignature`: one of '4', '3', '6', '2'. "
        f"6) `duration_sec`: realistic integer duration in seconds between 30 and {max_dur_sec} estimated naturally from the lyric line count, intro/outro phrasing, and BPM (avoid defaulting lazily to round 180 unless the lyrics truly fit ~3 minutes). "
        "7) `reply_note` (optional): ONE warm, plain, kid-friendly sentence (<= 42 chars) in the user's language briefly explaining the vibe/change crafted — zero jargon, no markdown, no quoting the full lyrics."
    )
    prompt_blocks = [
        f"Song idea: {idea}",
        f"Target lyric language: {lang_hint}",
        f"Instrumental only: {'true' if inst_mode else 'false'}",
        f"Target engine: {engine_desc}",
    ]
    insp_block = _build_inspiration_prompt_block(req.inspiration)
    if insp_block:
        prompt_blocks.append(insp_block)
    if req.current is not None:
        cur = req.current
        cur_meta = []
        cur_meta.append(f"Title: {cur.title.strip() or '(untitled)'}")
        cur_meta.append(f"Style: {cur.style_prompt.strip() or '(none)'}")
        if cur.bpm is not None:
            cur_meta.append(f"BPM: {cur.bpm}")
        if cur.keyscale.strip():
            cur_meta.append(f"Key: {cur.keyscale.strip()}")
        if cur.timesignature.strip():
            cur_meta.append(f"Time signature: {cur.timesignature.strip()}/4")
        if cur.duration_sec is not None and cur.duration_sec > 0:
            cur_meta.append(f"Duration: {cur.duration_sec}s")
        prompt_blocks.append(
            "Current draft of this song (EDIT this draft — keep parts the instruction does not ask to change):\n"
            + "\n".join(cur_meta)
            + f"\nCurrent lyrics:\n{(cur.lyrics or '').strip()}"
        )
        if req.history:
            recent = [h.strip() for h in req.history[-6:] if h and h.strip()]
            if recent:
                prompt_blocks.append("Previous refinement instructions (oldest → newest):\n" + "\n".join(f"- {h}" for h in recent))
        if instruction:
            prompt_blocks.append(f"Refinement instruction (apply this precisely to the current draft): {instruction}")
    user_prompt = "\n\n".join(prompt_blocks)
    try:
        parsed = call_llm_json(user_prompt, sys_prompt, llm_config=llm_cfg, json_schema=SONG_AI_COMPOSE_SCHEMA)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"AI 灵感编曲失败：{exc}") from exc

    title_out = str(parsed.get("title") or "").strip().strip("《》「」\"' ")[:32]
    style_out = str(parsed.get("style_prompt") or "").strip() or idea
    if lang_code == "yue" and not inst_mode:
        lo_style = style_out.lower()
        if "cantopop" not in lo_style and "cantonese" not in lo_style:
            style_out = f"Cantopop, {style_out}"
    if inst_mode and "instrumental" not in style_out.lower():
        style_out = f"{style_out}, instrumental, no vocals"
    lyrics_out = "[Instrumental]" if inst_mode else (str(parsed.get("lyrics") or "").strip() or f"[verse]\n{idea}")
    try:
        bpm_out = max(50, min(200, int(parsed.get("bpm") or 96)))
    except Exception:
        bpm_out = 96
    key_out = str(parsed.get("keyscale") or "C major").strip()[:32]
    ts_raw = str(parsed.get("timesignature") or "4").strip()
    ts_out = ts_raw[0] if ts_raw and ts_raw[0] in ("2", "3", "4", "6") else "4"
    try:
        llm_dur = int(parsed.get("duration_sec") or 0)
    except Exception:
        llm_dur = 0
    est_dur = _estimate_natural_song_duration_sec(
        lyrics_out,
        bpm=bpm_out,
        instrumental=inst_mode,
        style_prompt=style_out,
        max_dur_sec=max_dur_sec,
    )
    dur_out = _clamp_composed_duration(
        llm_dur, est_dur, max_dur_sec=max_dur_sec, instrumental=inst_mode
    )

    compose_family = str(spec.get("family") or mid_low).lower()
    if compose_family in ("ace_music", "yue2"):
        # Guard the strict 4096-char caption(+YuE2 metadata)+lyrics budget so drafted songs never fail 422.
        if len(style_out) > 1200:
            style_out = style_out[:1200].rstrip()
        style_out, lyrics_out = _fit_song_prompt_budget(
            compose_family,
            style_out,
            lyrics_out,
            bpm=bpm_out if compose_family == "yue2" else None,
            keyscale=key_out if compose_family == "yue2" else "",
            timesignature=ts_out if compose_family == "yue2" else "",
        )

    reply_note = str(parsed.get("reply_note") or "").strip()[:120]

    return {
        "ok": True,
        "title": title_out,
        "style_prompt": style_out,
        "lyrics": lyrics_out,
        "bpm": bpm_out,
        "keyscale": key_out,
        "timesignature": ts_out,
        "duration_sec": dur_out,
        "language": lang_code,
        "instrumental": inst_mode,
        "engine": engine_desc,
        "reply_note": reply_note,
        "mode": "full",
    }


SONG_POLYPHONE_MAP: Dict[str, str] = {
    "柏油": "百油",
    "松柏": "松百",
    "翠柏": "翠百",
    "柏树": "百树",
    "重逢": "虫逢",
    "重来": "虫来",
    "重演": "虫演",
    "重叠": "虫叠",
    "重返": "虫返",
    "朝阳": "招阳",
    "朝霞": "招霞",
    "朝露": "招露",
    "朝暮": "招暮",
    "长大": "掌大",
    "成长": "成掌",
    "生长": "生掌",
    "音乐": "音跃",
    "乐章": "跃章",
    "乐曲": "跃曲",
    "还给": "环给",
    "归还": "归环",
    "偿还": "偿环",
    "干声": "甘声",
    "行囊": "形囊",
    "银行": "银航",
    "背包": "杯包",
    "弹琴": "谈琴",
    "子弹": "子旦",
    "投降": "投祥",
    "数不清": "暑不清",
}

_LYRIC_HINT_RE = re.compile(r"\{[\u4e00-\u9fff]{1,4}\}")
_LYRIC_INLINE_REPL_RE = re.compile(r"([\u4e00-\u9fff]+)\{([\u4e00-\u9fff]{1,4})\}")
_CJK_INLINE_SPACE_RE = re.compile(r"(?<=[\u4e00-\u9fff])[ \t\u3000]+(?=[\u4e00-\u9fff])")


def _lyrics_for_display(lyrics: str) -> str:
    """Strip inline {同音字} pronunciation hints for clean UI display and ASR alignment."""
    return _LYRIC_HINT_RE.sub("", lyrics or "")


def _lyrics_for_singing(lyrics: str) -> str:
    """Resolve inline 柏{百} pronunciation overrides, collapse CJK mid-line spaces, and fix polyphone traps."""
    raw = lyrics or ""
    if not raw:
        return ""

    def _apply_inline(m: re.Match[str]) -> str:
        prefix = m.group(1)
        repl = m.group(2)
        k = len(repl)
        return (prefix[:-k] + repl) if len(prefix) >= k else repl

    out_lines: List[str] = []
    for ln in raw.splitlines():
        stripped = ln.strip()
        if stripped.startswith("[") and stripped.endswith("]"):
            out_lines.append(ln)
            continue
        resolved = _LYRIC_INLINE_REPL_RE.sub(_apply_inline, ln)
        resolved = _CJK_INLINE_SPACE_RE.sub("", resolved)
        for src_w, dst_w in SONG_POLYPHONE_MAP.items():
            if src_w in resolved:
                resolved = resolved.replace(src_w, dst_w)
        out_lines.append(resolved)
    return "\n".join(out_lines)


def _tokenize_lyric_text(text: str) -> List[str]:
    """Split text into normalized matching tokens: individual CJK chars + lowercased ASCII words."""
    tokens: List[str] = []
    for m in re.finditer(r"[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]|[A-Za-z0-9]+", text or ""):
        tok = m.group(0).lower()
        if tok:
            tokens.append(tok)
    return tokens


def _estimate_natural_song_duration_sec(
    lyrics: str,
    *,
    bpm: Optional[float] = None,
    instrumental: bool = False,
    style_prompt: str = "",
    max_dur_sec: int = 600,
) -> int:
    """Estimate a realistic song duration (seconds) from lyric density, sections, and BPM.

    Used as the Auto duration source for engines like ACE Music V1 Flash whose binary
    contract requires a concrete positive duration_sec (instead of accepting -1), and to
    avoid LLM compose outputs clustering lazily around a flat 180s.
    """
    if instrumental:
        sp = (style_prompt or "").lower()
        if any(k in sp for k in ("jingle", "stinger", "short loop", "intro cue", "短片", "片头")):
            return max(30, min(max_dur_sec, 45))
        if any(k in sp for k in ("epic", "symphon", "orchestr", "cinematic", "交响", "史诗", "配乐")):
            return max(30, min(max_dur_sec, 145))
        return max(30, min(max_dur_sec, 105))

    clean = _lyrics_for_singing(_lyrics_for_display(lyrics))
    raw_lines = [ln.strip() for ln in clean.splitlines() if ln.strip()]
    section_tags = [
        ln.strip("[] ").lower()
        for ln in raw_lines
        if ln.startswith("[") and ln.endswith("]")
    ]
    lyric_lines = [ln for ln in raw_lines if not (ln.startswith("[") and ln.endswith("]"))]
    if not lyric_lines:
        return max(30, min(max_dur_sec, 95))

    cjk_chars = sum(len(re.findall(r"[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]", ln)) for ln in lyric_lines)
    ascii_words = sum(len(re.findall(r"[A-Za-z0-9]+", ln)) for ln in lyric_lines)
    syllables = cjk_chars + ascii_words * 1.5

    eff_bpm = max(60.0, min(160.0, float(bpm) if bpm and bpm > 0 else 90.0))
    # Sublinear tempo scaling: faster pop packs more syllables per bar than slow ballads.
    tempo_scale = max(0.75, min(1.30, (92.0 / eff_bpm) ** 0.65))
    singing_sec = syllables * 0.42 * tempo_scale
    line_pause_sec = len(lyric_lines) * 1.0 * tempo_scale
    has_bridge = any("bridge" in tag for tag in section_tags)
    num_sections = max(1, len(section_tags))
    structure_sec = 10.0 + 12.0 + max(0, num_sections - 1) * 4.0 + (8.0 if has_bridge else 0.0)
    est = int(round(singing_sec + line_pause_sec + structure_sec))
    return max(30, min(max_dur_sec, est))


def _normalize_extend_lyrics_tags(lyrics: str) -> str:
    """Normalize section tags for ACE-Step 1.5 extended song lyrics.

    - Rewrites any non-final [outro...] tag to [refrain] so ACE-Step never treats
      the middle of the song as the ending.
    - Normalizes bracketed section tags to lowercase (matching ACE-Step 1.5 conventions,
      e.g. [Verse 3] -> [verse], [Pre-Chorus] -> [pre-chorus], [Outro] -> [outro]).
    """
    lines = (lyrics or "").splitlines()
    tag_indices = [
        idx
        for idx, ln in enumerate(lines)
        if re.match(r"^\s*\[[^\]]+\]\s*$", ln)
    ]
    if not tag_indices:
        return lyrics
    last_tag_idx = tag_indices[-1]
    out: List[str] = []
    for idx, ln in enumerate(lines):
        m = re.match(r"^(\s*)\[([^\]]+)\](\s*)$", ln)
        if m:
            raw_tag = m.group(2).strip().lower()
            if idx < last_tag_idx and "outro" in raw_tag:
                out.append(f"{m.group(1)}[refrain]{m.group(3)}")
            else:
                out.append(f"{m.group(1)}[{raw_tag}]{m.group(3)}")
        else:
            out.append(ln)
    return "\n".join(out)


def _pick_vocal_ref_window(
    orig_dur: float,
    rp_start: Optional[float],
    rp_end: Optional[float],
    lyric_timings: Optional[List[Dict[str, Any]]] = None,
) -> Tuple[float, float]:
    """Select up to 30s of reference audio outside the repainted/extended span.

    When matched ASR lyric timings are provided, chooses the window with the highest
    total matched vocal duration (so instrumental interludes do not dominate timbre
    conditioning). Falls back to deterministic offset slicing otherwise.
    """
    src_dur = max(0.0, float(orig_dur or 0.0))
    if src_dur <= 1.0:
        return 0.0, min(30.0, src_dur)

    # Build usable regions strictly outside the repaint / extend span.
    allowed: List[Tuple[float, float]] = []
    if rp_start is None and rp_end is None:
        allowed.append((0.0, src_dur))
    elif rp_end is not None:
        rs = max(0.0, float(rp_start or 0.0))
        re_end = min(src_dur, float(rp_end))
        if rs - 0.5 >= 8.0:
            allowed.append((0.0, rs - 0.5))
        if src_dur - (re_end + 0.8) >= 8.0:
            allowed.append((re_end + 0.8, src_dur))
    else:
        rs = max(0.0, float(rp_start or 0.0))
        if rs - 0.5 >= 8.0:
            allowed.append((0.0, rs - 0.5))

    # Collect valid matched vocal spans.
    spans: List[Tuple[float, float]] = []
    for item in lyric_timings or []:
        if not isinstance(item, dict) or item.get("matched") is False:
            continue
        try:
            s = max(0.0, float(item.get("start", 0.0)))
            e = min(src_dur, float(item.get("end", 0.0)))
        except (TypeError, ValueError):
            continue
        if e > s + 0.15:
            spans.append((s, e))

    if allowed and spans:
        best_score = -1.0
        best_start = 0.0
        best_len = 0.0
        for reg_s, reg_e in allowed:
            win_len = min(30.0, reg_e - reg_s)
            if win_len < 8.0:
                continue
            cand_starts = {reg_s, reg_e - win_len}
            for s, _ in spans:
                if reg_s <= s <= reg_e:
                    cand_starts.add(max(reg_s, min(reg_e - win_len, s)))
            for ws in sorted(cand_starts):
                we = ws + win_len
                vocal_sec = 0.0
                for s, e in spans:
                    ov_s = max(ws, s)
                    ov_e = min(we, e)
                    if ov_e > ov_s:
                        vocal_sec += ov_e - ov_s
                # Prefer denser vocal coverage; break near-ties toward windows closer to the seam.
                if vocal_sec > best_score + 0.5 or (abs(vocal_sec - best_score) <= 0.5 and ws > best_start):
                    best_score = vocal_sec
                    best_start = ws
                    best_len = win_len
        if best_score >= 5.0 and best_len >= 8.0:
            return round(best_start, 2), round(best_len, 2)

    # Fallback heuristic (no matched timings or too little matched vocal).
    if rp_end is not None and src_dur - rp_end >= 12.0:
        ref_ss = min(max(0.0, src_dur - 10.0), rp_end + 0.8)
        ref_len = min(30.0, max(10.0, src_dur - ref_ss))
    elif rp_start is not None and rp_start >= 12.0:
        ref_ss = max(0.0, rp_start - 30.8)
        ref_len = min(30.0, max(10.0, rp_start - 0.5 - ref_ss))
    else:
        ref_ss = min(20.0, max(0.0, src_dur - 30.0)) if src_dur > 35.0 else 0.0
        ref_len = min(30.0, src_dur - ref_ss)
    return round(ref_ss, 2), round(ref_len, 2)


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
        timings.append({
            "index": idx,
            "start": round(s_clean, 2),
            "end": round(e_clean, 2),
            "matched": anchors[idx] is not None,
        })
        prev_start = s_clean + 0.05
    return timings, matched_count


def _plan_forced_align_gap_windows(
    lines: List[str],
    timings: List[Dict[str, Any]],
    duration: float,
    max_lines_per_gap: int = 2,
    max_window_sec: float = 26.0,
    max_windows: int = 8,
) -> List[Dict[str, Any]]:
    """Plan bounded (<= 26s) interior audio windows for isolated ASR-missed lines.

    Deliberately skips leading, trailing, and >=3-line gaps so genuine skipped
    verses/outros remain flagged as unmatched (`疑似漏词`).
    """
    n = len(lines)
    if n < 3 or len(timings) != n:
        return []
    dur = max(float(duration or 0.0), 1.0)
    plans: List[Dict[str, Any]] = []
    i = 0
    while i < n and len(plans) < max_windows:
        if timings[i].get("matched") is not False:
            i += 1
            continue
        j = i
        while j < n and timings[j].get("matched") is False:
            j += 1
        gap_count = j - i
        if (
            i > 0
            and j < n
            and 1 <= gap_count <= max_lines_per_gap
            and timings[i - 1].get("matched") is True
            and timings[j].get("matched") is True
        ):
            prev_t = timings[i - 1]
            next_t = timings[j]
            prev_end = float(prev_t["end"])
            next_start = float(next_t["start"])
            if next_start - prev_end >= 0.5 * gap_count:
                ctx_s = max(0.0, float(prev_t["start"]) - 0.5)
                ctx_e = min(dur, float(next_t["end"]) + 0.5)
                if 1.0 <= (ctx_e - ctx_s) <= max_window_sec:
                    plans.append({
                        "start_idx": i,
                        "end_idx": j,
                        "win_start": round(ctx_s, 3),
                        "win_end": round(ctx_e, 3),
                        "prev_end_bound": prev_end,
                        "next_start_bound": next_start,
                        "target_lines": [lines[i - 1], *lines[i:j], lines[j]],
                        "unmatched_offset": 1,
                        "unmatched_count": gap_count,
                    })
                else:
                    gap_s = max(0.0, prev_end - 0.8)
                    gap_e = min(dur, next_start + 0.8)
                    if 1.0 <= (gap_e - gap_s) <= max_window_sec:
                        plans.append({
                            "start_idx": i,
                            "end_idx": j,
                            "win_start": round(gap_s, 3),
                            "win_end": round(gap_e, 3),
                            "prev_end_bound": prev_end,
                            "next_start_bound": next_start,
                            "target_lines": list(lines[i:j]),
                            "unmatched_offset": 0,
                            "unmatched_count": gap_count,
                        })
        i = j
    return plans


def _map_forced_align_words_to_lines(
    target_lines: List[str],
    words: List[Dict[str, Any]],
    win_start: float,
    unmatched_offset: int,
    unmatched_count: int,
    prev_end_bound: float,
    next_start_bound: float,
    sample_rate: int = 16000,
) -> Optional[List[Tuple[float, float]]]:
    """Map sequential Qwen3-ForcedAligner tokens back onto the target unmatched lines."""
    if not target_lines or not words or unmatched_count <= 0:
        return None
    sr = max(1, int(sample_rate or 16000))
    flat_w: List[Tuple[float, float]] = []
    for w in words:
        raw_word = str(w.get("word") or w.get("text") or "").strip()
        if not raw_word:
            continue
        if "start" in w and "end" in w:
            s_sec = win_start + max(0.0, float(w["start"]))
            e_sec = win_start + max(0.0, float(w["end"]))
        elif "start_sample" in w and "end_sample" in w:
            s_sec = win_start + max(0.0, float(w["start_sample"]) / sr)
            e_sec = win_start + max(0.0, float(w["end_sample"]) / sr)
        else:
            continue
        if e_sec < s_sec:
            e_sec = s_sec
        sub_toks = _tokenize_lyric_text(raw_word)
        if not sub_toks:
            continue
        step = (e_sec - s_sec) / len(sub_toks)
        for k in range(len(sub_toks)):
            flat_w.append((s_sec + k * step, s_sec + (k + 1) * step))

    line_lens = [len(_tokenize_lyric_text(ln)) for ln in target_lines]
    total_expected = sum(line_lens)
    if total_expected <= 0 or abs(len(flat_w) - total_expected) > 2:
        return None

    spans_out: List[Tuple[float, float]] = []
    cursor = 0
    for li, ln_len in enumerate(line_lens):
        if ln_len <= 0:
            if unmatched_offset <= li < unmatched_offset + unmatched_count:
                return None
            continue
        chunk = flat_w[cursor:cursor + ln_len]
        cursor += ln_len
        if not (unmatched_offset <= li < unmatched_offset + unmatched_count):
            continue
        if not chunk:
            return None
        start_s = chunk[0][0]
        if len(chunk) >= 2 and (chunk[1][0] - chunk[0][0]) > 2.5:
            start_s = max(win_start, chunk[1][0] - 0.35)
        end_s = chunk[-1][1]
        if len(chunk) >= 2 and (chunk[-1][1] - chunk[-2][1]) > 2.5:
            end_s = chunk[-2][1] + 0.45
        if end_s - start_s < 0.3:
            return None
        spans_out.append((start_s, end_s))

    if len(spans_out) != unmatched_count:
        return None

    # Validate strict ordering inside the surrounding matched anchor gap
    clamped: List[Tuple[float, float]] = []
    floor_s = prev_end_bound + 0.05
    ceil_e = next_start_bound - 0.05
    for idx, (s_s, e_s) in enumerate(spans_out):
        s_clean = max(floor_s, s_s)
        remaining = unmatched_count - 1 - idx
        line_ceil = ceil_e - remaining * 0.4
        e_clean = min(line_ceil, e_s)
        if e_clean - s_clean < 0.35:
            return None
        clamped.append((round(s_clean, 2), round(e_clean, 2)))
        floor_s = s_clean + 0.05
    return clamped


def _refine_unmatched_timings_with_forced_aligner(
    wav_path: Path,
    lines: List[str],
    timings: List[Dict[str, Any]],
    language: str,
    duration: float,
) -> Tuple[List[Dict[str, Any]], int]:
    """Polish isolated interior unmatched lines using short Qwen3-ForcedAligner clips."""
    probed_dur = 0.0
    try:
        probed_dur = float(probe_duration(wav_path) or 0.0)
    except Exception:
        probed_dur = 0.0
    if probed_dur > 0.0:
        eff_dur = min(float(duration), probed_dur) if duration > 0.0 else probed_dur
    else:
        eff_dur = float(duration)
    plans = _plan_forced_align_gap_windows(lines, timings, eff_dur)
    if not plans:
        return timings, 0

    with tempfile.TemporaryDirectory(prefix="sonora_falign_") as tmpdir:
        clips: List[Tuple[Path, str]] = []
        valid_plans: List[Dict[str, Any]] = []
        for idx, plan in enumerate(plans):
            c_start = max(0.0, min(eff_dur, float(plan["win_start"])))
            c_end = max(c_start, min(eff_dur, float(plan["win_end"])))
            span = c_end - c_start
            if span < 0.1:
                continue
            clip_path = Path(tmpdir) / f"gap_{idx}.wav"
            try:
                run_ffmpeg(
                    [
                        "ffmpeg", "-y",
                        "-ss", f"{c_start:.3f}",
                        "-t", f"{span:.3f}",
                        "-i", str(wav_path),
                        "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le",
                        str(clip_path),
                    ],
                    err_prefix="ForcedAligner slice failed",
                )
            except Exception as exc:
                print(f"[align-lyrics] ForcedAligner slice skipped ({idx}): {exc}")
                continue
            if not clip_path.is_file():
                continue
            if clip_path.stat().st_size >= 44:
                try:
                    with wave.open(str(clip_path), "rb") as wf:
                        if (wf.getnframes() / float(wf.getframerate() or 16000)) < 0.1:
                            continue
                except Exception:
                    continue
            clips.append((clip_path, "\n".join(plan["target_lines"])))
            valid_plans.append(plan)

        if not clips:
            return timings, 0

        align_results = addon_manager.run_qwen3_forced_align_clips(
            clips, language=language, timeout=60,
        )

    updated = [dict(t) for t in timings]
    refined_count = 0
    for plan, res in zip(valid_plans, align_results):
        if not isinstance(res, dict):
            continue
        words = res.get("words") if isinstance(res.get("words"), list) else []
        sr = int(res.get("sample_rate") or 16000)
        spans = _map_forced_align_words_to_lines(
            plan["target_lines"],
            words,
            win_start=plan["win_start"],
            unmatched_offset=plan["unmatched_offset"],
            unmatched_count=plan["unmatched_count"],
            prev_end_bound=plan["prev_end_bound"],
            next_start_bound=plan["next_start_bound"],
            sample_rate=sr,
        )
        if not spans:
            continue
        for off, (s_clean, e_clean) in enumerate(spans):
            ti = plan["start_idx"] + off
            updated[ti] = {
                "index": ti,
                "start": s_clean,
                "end": e_clean,
                "matched": True,
                "refined": True,
            }
            refined_count += 1
    return updated, refined_count


def _select_installed_vocal_separator(*, allow_6stem: bool = True) -> Optional[str]:
    """Select the highest-quality installed vocal separator: Mel-Band RoFormer > BS-RoFormer 2-stem > 6-stem."""
    if _addon_installed("mel_band_roformer") and hasattr(addon_manager, "separate_stems_2_mel_band_roformer"):
        return "mel_band_roformer"
    if addon_manager.is_bs_roformer_installed():
        return "bs_roformer_2stem"
    if allow_6stem:
        if _addon_installed("bs_roformer_6stem_f32"):
            return "bs_roformer_6stem_f32"
        if _addon_installed("bs_roformer_6stem"):
            return "bs_roformer_6stem"
    return None


def _get_cached_vocal_stems(song_path: Path, *, allow_6stem: bool = False) -> Tuple[Path, Optional[Path], str]:
    """Separate vocals (+ instrumental when 2-stem) via best installed separator and cache under SONGS_DIR/.stem_cache."""
    sep_model = _select_installed_vocal_separator(allow_6stem=allow_6stem)
    if sep_model is None:
        raise RuntimeError("未安装人声分离模型（Mel-Band RoFormer / BS-RoFormer）。")
    st = song_path.stat()
    key_src = f"{song_path.resolve()}|{st.st_mtime_ns}|{st.st_size}|{sep_model}".encode("utf-8")
    cache_key = hashlib.sha256(key_src).hexdigest()[:16]
    cache_dir = SONGS_DIR / ".stem_cache" / cache_key
    vocals_wav = cache_dir / "vocals.wav"
    inst_wav = cache_dir / "instrumental.wav"
    if sep_model in ("mel_band_roformer", "bs_roformer_2stem"):
        if vocals_wav.is_file() and vocals_wav.stat().st_size > 44 and inst_wav.is_file() and inst_wav.stat().st_size > 44:
            return vocals_wav, inst_wav, sep_model
    elif vocals_wav.is_file() and vocals_wav.stat().st_size > 44:
        return vocals_wav, (inst_wav if inst_wav.is_file() and inst_wav.stat().st_size > 44 else None), sep_model

    cache_dir.mkdir(parents=True, exist_ok=True)
    if sep_model == "mel_band_roformer":
        res = addon_manager.separate_stems_2_mel_band_roformer(
            song_path, out_dir=cache_dir, ffmpeg_fn=run_ffmpeg, timeout=360
        )
        if isinstance(res, dict):
            v_p = res.get("vocals")
            i_p = res.get("instrumental")
        elif isinstance(res, (tuple, list)) and len(res) >= 2:
            v_p, i_p = res[0], res[1]
        else:
            raise RuntimeError("Mel-Band RoFormer 返回格式无效。")
        if v_p is None or i_p is None:
            raise RuntimeError("Mel-Band RoFormer 未返回完整的人声与伴奏文件。")
        v_path, i_path = Path(v_p), Path(i_p)
        if v_path.resolve() != vocals_wav.resolve():
            shutil.copyfile(str(v_path), str(vocals_wav))
        if i_path.resolve() != inst_wav.resolve():
            shutil.copyfile(str(i_path), str(inst_wav))
        return vocals_wav, inst_wav, sep_model

    if sep_model == "bs_roformer_2stem":
        v_p, i_p = addon_manager.separate_vocals_locked(song_path, out_dir=cache_dir, ffmpeg_fn=run_ffmpeg, timeout=360)
        return Path(v_p), Path(i_p), sep_model

    stem_paths = addon_manager.separate_stems_6_bs_roformer(song_path, out_dir=cache_dir, ffmpeg_fn=run_ffmpeg)
    v_p = stem_paths.get("vocals") if isinstance(stem_paths, dict) else None
    if v_p is None or not Path(v_p).is_file():
        raise RuntimeError("BS-RoFormer 6 轨分轨未返回人声文件。")
    if Path(v_p).resolve() != vocals_wav.resolve():
        shutil.copyfile(str(v_p), str(vocals_wav))
    return vocals_wav, None, sep_model


def _align_windowed_forced_aligner(
    wav_path: Path,
    lines: List[str],
    timings: List[Dict[str, Any]],
    language: str,
    duration: float,
    *,
    max_window_sec: float = 24.0,
    stats: Optional[Dict[str, int]] = None,
) -> Tuple[List[Dict[str, Any]], int]:
    """Run direct windowed Qwen3-ForcedAligner (<=24s chunks) across remaining unmatched lyric runs."""
    def _record_stats(
        planned: int = 0,
        sliced: int = 0,
        succeeded: int = 0,
        failed: int = 0,
        aligned: int = 0,
    ) -> None:
        if isinstance(stats, dict):
            stats.update({
                "planned_chunks": planned,
                "sliced_chunks": sliced,
                "succeeded_chunks": succeeded,
                "failed_clips": failed,
                "newly_aligned": aligned,
            })

    if not lines or duration <= 0.5:
        _record_stats()
        return timings, 0

    # Clamp effective slice ceiling to actual probed audio duration so FFmpeg never writes
    # incomplete/0-frame WAV files past EOF when req.duration > actual_wav_duration.
    probed_dur = 0.0
    try:
        probed_dur = float(probe_duration(wav_path) or 0.0)
    except Exception:
        probed_dur = 0.0
    eff_dur = min(float(duration), probed_dur) if probed_dur > 0.0 else float(duration)
    if eff_dur <= 0.5:
        _record_stats()
        return timings, 0

    n_lines = len(lines)
    updated = [dict(t) for t in timings] if len(timings) == n_lines else _estimate_lyric_timings(lines, eff_dur)

    # Collect contiguous unmatched runs bounded by matched anchor timings (or song edges).
    runs: List[Tuple[int, int, float, float]] = []
    idx = 0
    while idx < n_lines:
        if updated[idx].get("matched"):
            idx += 1
            continue
        start_i = idx
        while idx < n_lines and not updated[idx].get("matched"):
            idx += 1
        end_i = idx
        win_lo = float(updated[start_i - 1]["end"]) if start_i > 0 and updated[start_i - 1].get("matched") else 0.0
        win_hi = float(updated[end_i]["start"]) if end_i < n_lines and updated[end_i].get("matched") else eff_dur
        win_lo = max(0.0, min(eff_dur, win_lo))
        win_hi = max(win_lo, min(eff_dur, win_hi))
        if win_hi - win_lo < 0.1:
            continue
        runs.append((start_i, end_i, win_lo, win_hi))

    if not runs:
        _record_stats()
        return updated, 0

    # Partition each unmatched run into <= max_window_sec chunks proportional to character weights.
    chunk_plans: List[Dict[str, Any]] = []
    for start_i, end_i, win_lo, win_hi in runs:
        run_lines = lines[start_i:end_i]
        span = win_hi - win_lo
        n_chunks = max(1, int(math.ceil(span / max(8.0, float(max_window_sec)))))
        n_chunks = min(n_chunks, len(run_lines))
        weights = [max(1, len(re.sub(r"\s+", "", ln))) for ln in run_lines]
        total_w = float(sum(weights) or 1)
        cur_line = 0
        cur_t = win_lo
        for c_idx in range(n_chunks):
            rem_chunks = n_chunks - c_idx
            if rem_chunks <= 1:
                next_line = len(run_lines)
                next_t = win_hi
            else:
                target_w = total_w / float(n_chunks)
                acc_w = 0.0
                next_line = cur_line
                while next_line < len(run_lines) - (rem_chunks - 1):
                    acc_w += weights[next_line]
                    next_line += 1
                    if acc_w >= target_w:
                        break
                frac = sum(weights[cur_line:next_line]) / total_w
                next_t = min(win_hi, cur_t + min(float(max_window_sec), max(1.0, span * frac)))
            if next_line > cur_line and next_t > cur_t + 0.4:
                c_start = max(0.0, min(eff_dur, cur_t - 0.35))
                c_end = min(eff_dur, min(c_start + float(max_window_sec), next_t + 0.35))
                if c_end - c_start >= 0.4:
                    chunk_plans.append({
                        "start_idx": start_i + cur_line,
                        "end_idx": start_i + next_line,
                        "target_lines": run_lines[cur_line:next_line],
                        "win_start": c_start,
                        "win_end": c_end,
                        "prev_end_bound": max(0.0, min(eff_dur, cur_t)),
                        "next_start_bound": max(0.0, min(eff_dur, next_t)),
                    })
            cur_line = next_line
            cur_t = next_t

    if not chunk_plans:
        _record_stats()
        return updated, 0

    skipped_slices = 0
    with tempfile.TemporaryDirectory(prefix="sonora_falign_full_") as tmpdir:
        clips: List[Tuple[Path, str]] = []
        valid_plans: List[Dict[str, Any]] = []
        for idx_c, plan in enumerate(chunk_plans):
            c_start = max(0.0, min(eff_dur, float(plan["win_start"])))
            c_end = max(c_start, min(eff_dur, float(plan["win_end"])))
            clip_span = min(float(max_window_sec), c_end - c_start)
            if clip_span < 0.1:
                logger.warning(
                    "[align-lyrics] ForcedAligner chunk %d skipped: slice < 100ms (%.3fs at %.3f..%.3f, audio=%.3fs)",
                    idx_c, clip_span, c_start, c_end, eff_dur,
                )
                skipped_slices += 1
                continue
            clip_path = Path(tmpdir) / f"chunk_{idx_c}.wav"
            try:
                run_ffmpeg(
                    [
                        "ffmpeg", "-y",
                        "-ss", f"{c_start:.3f}",
                        "-t", f"{clip_span:.3f}",
                        "-i", str(wav_path),
                        "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le",
                        str(clip_path),
                    ],
                    err_prefix="ForcedAligner full-lyric slice failed",
                )
            except Exception as exc:
                logger.warning("[align-lyrics] ForcedAligner chunk %d skipped: %s", idx_c, exc)
                skipped_slices += 1
                continue
            clip_valid = False
            if clip_path.is_file() and clip_path.stat().st_size > 44:
                try:
                    with wave.open(str(clip_path), "rb") as wf:
                        fr = wf.getframerate() or 16000
                        clip_valid = (wf.getnframes() / float(fr)) >= 0.1
                except Exception:
                    clip_valid = False
            if not clip_valid:
                logger.warning(
                    "[align-lyrics] ForcedAligner chunk %d skipped: empty or <100ms WAV slice",
                    idx_c,
                )
                skipped_slices += 1
                continue
            clips.append((clip_path, "\n".join(plan["target_lines"])))
            valid_plans.append(plan)

        if not clips:
            _record_stats(planned=len(chunk_plans), sliced=0, succeeded=0, failed=skipped_slices, aligned=0)
            return updated, 0

        align_results = addon_manager.run_qwen3_forced_align_clips(
            clips, language=language, timeout=90,
        )

    newly_aligned = 0
    succeeded_chunks = 0
    failed_clips = skipped_slices
    for idx_p, plan in enumerate(valid_plans):
        res = align_results[idx_p] if idx_p < len(align_results) else None
        if not isinstance(res, dict):
            failed_clips += 1
            continue
        words = res.get("words") if isinstance(res.get("words"), list) else []
        sr = int(res.get("sample_rate") or 16000)
        if not words:
            failed_clips += 1
            continue
        spans = _map_forced_align_words_to_lines(
            plan["target_lines"],
            words,
            win_start=plan["win_start"],
            unmatched_offset=0,
            unmatched_count=len(plan["target_lines"]),
            prev_end_bound=plan["prev_end_bound"],
            next_start_bound=plan["next_start_bound"],
            sample_rate=sr,
        )
        if not spans:
            failed_clips += 1
            continue
        succeeded_chunks += 1
        for off, (s_clean, e_clean) in enumerate(spans):
            ti = plan["start_idx"] + off
            updated[ti] = {
                "index": ti,
                "start": s_clean,
                "end": e_clean,
                "matched": True,
                "refined": True,
            }
            newly_aligned += 1
    _record_stats(
        planned=len(chunk_plans),
        sliced=len(valid_plans),
        succeeded=succeeded_chunks,
        failed=failed_clips,
        aligned=newly_aligned,
    )
    return updated, newly_aligned


class MusicSongAlignLyricsReq(BaseModel):
    audio_url: str = Field(..., min_length=1, max_length=512)
    lyrics: str = Field(..., min_length=1, max_length=8000)
    language: Optional[str] = Field(default="", max_length=32)
    duration: Optional[float] = Field(default=None, ge=0.0, le=1200.0)


@app.post("/api/music/song/align-lyrics")
async def api_music_song_align_lyrics(req: MusicSongAlignLyricsReq):
    """Align song lyric lines to audio timestamps via cached vocal separation + local Qwen3-ASR + ForcedAligner."""
    lines = [
        ln.strip()
        for ln in _lyrics_for_display(req.lyrics).splitlines()
        if ln.strip() and not re.match(r"^\[[^\]]+\]$", ln.strip())
    ]
    if not lines:
        return {
            "ok": True,
            "mode": "estimated",
            "matched_lines": 0,
            "total_lines": 0,
            "timings": [],
            "vocals_separated": False,
            "separator_model": "",
        }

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

    vocals_separated = False
    separator_model = ""
    align_audio_path = wav_path

    fallback_reason = "no_asr_installed"
    fallback_warning = ""
    low_match_count: Optional[int] = None
    if not addon_manager.is_any_asr_installed():
        fallback_reason = "no_asr_installed"
        fallback_warning = "尚未安装本地 Qwen3-ASR 语音识别模型，已按字数估算歌词时间轴。"
    elif addon_manager.is_busy():
        fallback_reason = "engine_busy"
        fallback_warning = "本地模型正在忙，已临时按字数估算时间轴，稍后可重试对齐。"
    else:
        # Step 1: Vocal separation (Mel-Band RoFormer > BS-RoFormer 2-stem > 6-stem) before ASR/ForcedAlign
        sep_cand = _select_installed_vocal_separator(allow_6stem=True)
        if sep_cand and not addon_manager.is_busy():
            try:
                v_path, _, used_sep = await asyncio.to_thread(
                    _get_cached_vocal_stems, wav_path, allow_6stem=True
                )
                if v_path.is_file() and v_path.stat().st_size > 44:
                    align_audio_path = v_path
                    vocals_separated = True
                    separator_model = used_sep
            except Exception as exc:
                logger.warning("[align-lyrics] Cached vocal separation skipped (%s): %s", sep_cand, exc)

        try:
            lang = (req.language or "").strip() or "zh-CN"
            asr_res = await asyncio.to_thread(
                addon_manager.run_qwen3_asr,
                align_audio_path,
                lang,
                True,
                "auto",
                180,
            )
            words = asr_res.get("words") or asr_res.get("timestamps") or []
            sr = int(asr_res.get("sample_rate") or 16000)
            timings, matched = _align_lyrics_to_asr_words(lines, words, sr, dur)
            min_confident = min(len(lines), max(2, int(len(lines) * 0.25))) if len(lines) > 1 else 1
            fa_installed = addon_manager.is_qwen3_forced_aligner_installed()

            if matched >= min_confident:
                refined = 0
                if matched < len(lines) and fa_installed:
                    try:
                        timings, refined = await asyncio.to_thread(
                            _refine_unmatched_timings_with_forced_aligner,
                            align_audio_path,
                            lines,
                            timings,
                            lang,
                            dur,
                        )
                        matched += refined
                    except Exception as exc:
                        logger.warning("[align-lyrics] ForcedAligner refinement skipped: %s", exc)
                # If ASR + interior gap refinement match ratio is still < 0.65, run windowed direct
                # ForcedAligner (<=24s chunks) across remaining unmatched spans.
                if fa_installed and matched < len(lines) and (matched / float(len(lines))) < 0.65:
                    try:
                        timings, extra = await asyncio.to_thread(
                            _align_windowed_forced_aligner,
                            align_audio_path,
                            lines,
                            timings,
                            lang,
                            dur,
                        )
                        refined += extra
                        matched += extra
                    except Exception as exc:
                        logger.warning("[align-lyrics] Windowed ForcedAligner skipped: %s", exc)
                return {
                    "ok": True,
                    "mode": "asr",
                    "matched_lines": matched,
                    "refined_lines": refined,
                    "total_lines": len(lines),
                    "timings": timings,
                    "vocals_separated": vocals_separated,
                    "separator_model": separator_model,
                }

            # Low ASR match (< min_confident): try windowed direct ForcedAligner before falling back to estimate.
            if fa_installed and dur > 0.5:
                try:
                    fa_stats: Dict[str, int] = {}
                    fa_timings, fa_matched = await asyncio.to_thread(
                        _align_windowed_forced_aligner,
                        align_audio_path,
                        lines,
                        timings,
                        lang,
                        dur,
                        stats=fa_stats,
                    )
                    total_matched = matched + fa_matched
                    planned_chunks = int(fa_stats.get("planned_chunks") or 0)
                    succeeded_chunks = int(fa_stats.get("succeeded_chunks") or 0)
                    failed_clips = int(fa_stats.get("failed_clips") or 0)
                    fa_min_confident = (
                        min(len(lines), max(min_confident, int(math.ceil(len(lines) * 0.5))))
                        if len(lines) > 1
                        else 1
                    )
                    all_chunks_ok = planned_chunks > 0 and succeeded_chunks > 0 and failed_clips == 0
                    majority_ok = (
                        planned_chunks > 0
                        and succeeded_chunks > 0
                        and failed_clips < succeeded_chunks
                        and total_matched >= max(fa_min_confident, int(math.ceil(len(lines) * 0.65)))
                    )
                    if fa_matched > 0 and total_matched >= fa_min_confident and (all_chunks_ok or majority_ok):
                        return {
                            "ok": True,
                            "mode": "forced_align",
                            "matched_lines": total_matched,
                            "refined_lines": fa_matched,
                            "total_lines": len(lines),
                            "timings": fa_timings,
                            "vocals_separated": vocals_separated,
                            "separator_model": separator_model,
                        }
                    logger.warning(
                        "[align-lyrics] Direct ForcedAligner insufficient/failed "
                        "(fa_matched=%d/%d, succeeded_chunks=%d/%d, failed_clips=%d), falling back to estimate",
                        fa_matched, len(lines), succeeded_chunks, planned_chunks, failed_clips,
                    )
                except Exception as exc:
                    logger.warning("[align-lyrics] Direct ForcedAligner fallback skipped: %s", exc)

            fallback_reason = "low_match"
            low_match_count = matched
            fallback_warning = f"语音识别仅匹配到 {matched}/{len(lines)} 句，已回退为字数估算时间轴。"
            logger.warning("[align-lyrics] Low ASR match (%d/%d), falling back to estimate", matched, len(lines))
        except Exception as exc:
            fallback_reason = "asr_error"
            fallback_warning = f"语音识别对齐失败，已回退为字数估算时间轴（{str(exc)[:120]}）。"
            logger.warning("[align-lyrics] ASR fallback to estimation: %s", exc)

    timings = _estimate_lyric_timings(lines, dur)
    return {
        "ok": True,
        "mode": "estimated",
        "matched_lines": low_match_count if low_match_count is not None else 0,
        "total_lines": len(lines),
        "timings": timings,
        "fallback_reason": fallback_reason,
        "warning": fallback_warning,
        "vocals_separated": vocals_separated,
        "separator_model": separator_model,
    }


class MusicSongReq(BaseModel):
    lyrics: str = Field(default="", max_length=6000)
    style_prompt: str = Field(..., min_length=1, max_length=1200)
    model_id: Literal[("auto", *ALL_SONG_MODEL_IDS)] = "auto"
    route: Literal["text2music", "cover", "cover-nofsq", "repaint", "extend", "extract", "lego", "complete"] = "text2music"
    instrumental: bool = False
    language: Optional[str] = Field(default="", max_length=32)
    duration_sec: float = Field(default=60.0, ge=-1.0, le=600.0)
    bpm: Optional[int] = Field(default=None, ge=40, le=240)
    bpm_float: Optional[float] = Field(default=None, ge=0.0, le=300.0)
    abc_score: Optional[str] = Field(default=None, max_length=60000)
    cot: Optional[Literal["off", "melody", "full"]] = None
    stop_after: Optional[Literal["abc", "semantic", "audio"]] = None
    semantic_prefix: Optional[str] = Field(default=None, max_length=120000)
    export_semantic: bool = False
    lyrics_guidance_scale: Optional[float] = Field(default=None, ge=0.0, le=20.0)
    ar_lora_path: Optional[str] = Field(default=None, max_length=1024)
    ar_lora_scale: float = Field(default=1.0, gt=0.0, le=2.0)
    nar_lora_path: Optional[str] = Field(default=None, max_length=1024)
    nar_lora_scale: float = Field(default=1.0, gt=0.0, le=2.0)
    keyscale: Optional[str] = Field(default=None, max_length=32)
    timesignature: Optional[str] = Field(default=None, max_length=16)
    negative_prompt: Optional[str] = Field(default=None, max_length=600)
    seed: Optional[int] = Field(default=None, ge=0, le=2147483647)
    retake_seed: Optional[int] = Field(default=None, ge=-1, le=2147483647)
    retake_variance: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    track_name: Optional[str] = Field(default=None, max_length=120)
    complete_track_classes: Optional[Any] = None
    audio_codes: Optional[str] = Field(default=None, max_length=120000)
    num_inference_steps: Optional[int] = Field(default=None, ge=1, le=60)
    sampler_mode: Optional[Literal["euler", "heun", "ab3"]] = None
    generate_score: bool = False
    loop_depth: int = Field(default=2, ge=1, le=3)
    shift: Optional[float] = Field(default=None, ge=1.0, le=5.0)
    enable_thinking: Optional[bool] = None
    lm_temperature: Optional[float] = Field(default=None, ge=0.3, le=1.5)
    lm_guidance_scale: Optional[float] = Field(default=None, ge=1.0, le=4.0)
    lm_top_k: Optional[int] = Field(default=None, ge=0, le=500)
    lm_top_p: Optional[float] = Field(default=None, ge=0.1, le=1.0)
    lm_repetition_penalty: Optional[float] = Field(default=None, ge=0.8, le=1.5)
    reference_voice_audio_url: Optional[str] = Field(default=None, max_length=512)
    source_song_url: Optional[str] = Field(default=None, max_length=512)
    source_lyric_timings: Optional[List[Dict[str, Any]]] = None
    audio_cover_strength: float = Field(default=0.85, ge=0.0, le=1.0)
    cover_noise_strength: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    repainting_start: Optional[float] = Field(default=None, ge=0.0)
    repainting_end: Optional[float] = Field(default=None, ge=0.0)
    repaint_mode: Optional[Literal["balanced", "conservative", "aggressive"]] = None
    repaint_strength: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    infinite_mode: bool = False
    temperature: float = Field(default=1.0, ge=0.5, le=1.5)
    guidance_scale: Optional[float] = Field(default=None, ge=0.0, le=20.0)
    top_k: Optional[int] = Field(default=None, ge=10, le=100)
    title: str = Field(default="", max_length=200)
    meta_artist: str = Field(default="", max_length=200)
    meta_album: str = Field(default="", max_length=200)
    meta_year: str = Field(default="", max_length=16)
    meta_genre: str = Field(default="", max_length=120)
    meta_comment: str = Field(default="", max_length=600)
    lora_path: Optional[str] = Field(default=None, max_length=1024)
    lora_scale: Optional[float] = Field(default=None, gt=0.0, le=2.0)


SongGenerateReq = MusicSongReq


class SongExportReq(BaseModel):
    audio_url: str = Field(..., min_length=1, max_length=512)
    format: Literal["wav", "mp3", "flac"] = "wav"
    title: str = Field(default="", max_length=200)
    artist: str = Field(default="", max_length=200)
    album: str = Field(default="", max_length=200)
    year: str = Field(default="", max_length=16)
    genre: str = Field(default="", max_length=120)
    comment: str = Field(default="", max_length=600)
    cover_url: str = Field(default="", max_length=512)
    save_to_export_dir: Optional[bool] = None
    trim_end_sec: Optional[float] = Field(default=None, gt=0.5, le=1200.0)
    fade_out_sec: float = Field(default=0.0, ge=0.0, le=15.0)


class SongSeparateReq(BaseModel):
    audio_url: str
    mode: str = "auto"  # auto | 2stem | 6stem


class SongExtendLyricsReq(BaseModel):
    lyrics: str = Field(..., min_length=1, max_length=6000)
    style_prompt: str = ""
    orig_duration: float = 120.0
    target_duration: float = 240.0
    language: str = "zh"
    goal: Literal["auto", "section", "full", "outro"] = "auto"
    llm: Optional[dict] = None
    llm_provider: Optional[str] = None
    llm_model: Optional[str] = None
    llm_base_url: Optional[str] = None
    llm_api_key: Optional[str] = None


@app.post("/api/music/song/extend-lyrics")
def api_music_song_extend_lyrics(req: SongExtendLyricsReq):
    """Continue existing song lyrics with new Verse 2 / Bridge / Chorus / Outro sections."""
    added_sec = max(20, round(float(req.target_duration or 240.0) - float(req.orig_duration or 120.0)))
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
    has_openai_key = bool(_resolve_openai_official_key(llm_cfg.get("api_key")))
    has_local_llm = local_llm_manager.is_installed()
    if provider == "local_llm" and not has_local_llm:
        raise HTTPException(
            status_code=400,
            detail="尚未安装内置离线 Qwen3.5-4B 模型，请前往「引擎与设置 → 引擎与模型」一键下载。",
        )
    if provider == "openai" and not has_openai_key:
        raise HTTPException(
            status_code=400,
            detail="尚未配置官方 OpenAI API Key，请前往「引擎与设置 → 引擎与模型」填写 OpenAI API Key，或切换其他大模型。",
        )
    if provider not in ("openai", "openai_compat", "local_llm") and not has_gemini_key and not has_local_llm:
        raise HTTPException(
            status_code=400,
            detail="尚未配置 AI 编曲大模型：请前往「引擎与设置」配置 DeepSeek / OpenAI / OpenAI 兼容接口、Gemini API Key 或下载离线 Qwen3.5-4B。",
        )
    target_new_lines = max(3, min(28, round(added_sec / 3.6)))
    req_lang_low = str(req.language or "").strip().lower()
    zh_rule = (
        " For Chinese/Cantonese lyrics, avoid mixing English acronyms (like FM/DJ/VIP) unless they already appear in the original lyrics."
        + (
            " Keep authentic Cantonese phrasing and rhymes matching the original lyrics."
            if req_lang_low == "yue"
            else ""
        )
        if req_lang_low.startswith("zh") or req_lang_low == "yue"
        else ""
    )
    stage_rule = (
        " Never put stage, production, or instrument directions in parentheses inside the lyrics "
        "(e.g. '(guitar solo)', '(soft piano)', '(fade out)') — models literally sing or speak them."
    )
    if req.goal == "outro" or (req.goal == "auto" and added_sec <= 36):
        sys_prompt = (
            "You are a professional songwriter. Keep the user's original sung lines verbatim at the top "
            "(if the original lyrics end with an [outro] tag, rename that mid-song tag to [refrain] so there "
            "is only ONE [outro] at the very end). Use lowercase bracketed section tags ([verse], [pre-chorus], "
            "[chorus], [bridge], [outro]). Append ONLY one concise [outro] closing section "
            f"(2-4 short lines, ~{added_sec} seconds). Do NOT add a new verse, bridge, or chorus, and do NOT "
            f"repeat the exact last lines verbatim. Keep lines concise (4-10 syllables).{zh_rule}{stage_rule} "
            f"Match the language ({req.language}) and style ({req.style_prompt}). "
            'Return JSON with key "extended_lyrics" (string).'
        )
    elif req.goal == "section" or (req.goal == "auto" and added_sec <= 60):
        sys_prompt = (
            "You are a professional songwriter. Keep the user's original sung lines verbatim at the top "
            "(if the original lyrics end with an [outro] tag, rename that mid-song tag to [refrain] so there "
            "is only ONE [outro] at the very end). Use lowercase bracketed section tags ([verse], [pre-chorus], "
            "[chorus], [bridge], [outro]). Append ONE cohesive continuation section (e.g. [bridge] or "
            "[chorus], 4-5 concise lines) followed by ONE concise [outro] (2-3 short lines) — total ~6-8 new lines, "
            f"well paced for adding ~{added_sec} seconds without rushing or looping. Do NOT repeat the "
            f"original closing lines verbatim.{zh_rule}{stage_rule} Match the language ({req.language}) and style ({req.style_prompt}). "
            'Return JSON with key "extended_lyrics" (string).'
        )
    else:
        sys_prompt = (
            "You are a professional songwriter. Keep the user's original sung lines verbatim at the top "
            "(if the original lyrics end with an [outro] tag, rename that mid-song tag to [refrain] so there "
            "is only ONE [outro] at the very end). Use lowercase bracketed section tags ([verse], [pre-chorus], "
            "[chorus], [bridge], [outro]). Seamlessly append enough structured sections (e.g. [verse], [pre-chorus], "
            f"[chorus], [bridge], [chorus], [outro]) totaling ~{target_new_lines} concise lines (4-10 syllables each) "
            f"to fill ~{added_sec} seconds naturally without looping or repeating filler lines "
            "(write the middle verse/chorus/bridge sections first, then finish with a brief 2-4 line [outro]). "
            f"Repeating an established [chorus] once is encouraged for melodic continuity.{zh_rule}{stage_rule} "
            f"Match the language ({req.language}) and style ({req.style_prompt}). "
            'Return JSON with key "extended_lyrics" (string).'
        )
    user_prompt = f"Original lyrics:\n{req.lyrics.strip()}"
    schema = {
        "type": "object",
        "properties": {"extended_lyrics": {"type": "string"}},
        "required": ["extended_lyrics"],
    }
    parsed = call_llm_json(user_prompt, sys_prompt, llm_config=llm_cfg, json_schema=schema)
    ext = _normalize_extend_lyrics_tags(str((parsed or {}).get("extended_lyrics") or "").strip())
    if not ext:
        raise HTTPException(status_code=500, detail="AI 续词未返回有效歌词。")
    return {"ok": True, "extended_lyrics": ext, "provider": str(llm_cfg.get("provider") or "gemini")}


@app.post("/api/music/song/separate")
def api_music_song_separate(req: SongSeparateReq):
    """Separate a generated or uploaded song into 2 stems (Mel-Band RoFormer > BS-RoFormer) or 6 stems."""
    src_path = resolve_local_audio(req.audio_url)
    sid = uuid.uuid4().hex[:8]
    tmp_dir = SONGS_DIR / f"_sep_{sid}"
    t0 = time.time()
    req_mode = (req.mode or "auto").strip().lower()
    use_6stem = req_mode == "6stem" or (
        req_mode == "auto" and (_addon_installed("bs_roformer_6stem_f32") or _addon_installed("bs_roformer_6stem"))
    )
    try:
        if use_6stem:
            try:
                stem_paths = addon_manager.separate_stems_6_bs_roformer(src_path, out_dir=tmp_dir, ffmpeg_fn=run_ffmpeg)
            except RuntimeError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc

            stem_labels = {
                "vocals": ("人声", "Vocals"),
                "drums": ("鼓组", "Drums"),
                "bass": ("贝斯", "Bass"),
                "guitar": ("吉他", "Guitar"),
                "piano": ("钢琴", "Piano"),
                "other": ("其他", "Other"),
            }
            stems_out = []
            vocals_url = ""
            non_vocal_paths: List[Path] = []
            moved_paths: List[Path] = []
            inst_mix_p: Optional[Path] = None
            inst_url = ""
            dur = 0.0
            try:
                for stem_id in ("vocals", "drums", "bass", "guitar", "piano", "other"):
                    p = stem_paths.get(stem_id)
                    if p is None or not p.exists():
                        continue
                    out_p = SONGS_DIR / f"song_{stem_id}_{sid}.wav"
                    shutil.move(str(p), str(out_p))
                    moved_paths.append(out_p)
                    url = f"/workspace_audio/songs/{out_p.name}"
                    if dur <= 0:
                        dur = probe_duration(out_p)
                    if stem_id == "vocals":
                        vocals_url = url
                    else:
                        non_vocal_paths.append(out_p)
                    lz, le = stem_labels.get(stem_id, (stem_id, stem_id))
                    stems_out.append({"id": stem_id, "label_zh": lz, "label_en": le, "url": url})
                if len(non_vocal_paths) >= 2:
                    inst_mix_p = SONGS_DIR / f"song_inst_{sid}.wav"
                    ff_args = ["ffmpeg", "-y"]
                    for np in non_vocal_paths:
                        ff_args.extend(["-i", str(np)])
                    inputs_expr = "".join(f"[{i}:a]" for i in range(len(non_vocal_paths)))
                    ff_args.extend([
                        "-filter_complex",
                        f"{inputs_expr}amix=inputs={len(non_vocal_paths)}:duration=longest:normalize=0,alimiter=limit=-1.2dB:attack=5:release=50:level=false[out]",
                        "-map", "[out]",
                        "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le",
                        str(inst_mix_p),
                    ])
                    run_ffmpeg(ff_args, err_prefix="Failed to sum non-vocal stems")
                    inst_url = f"/workspace_audio/songs/{inst_mix_p.name}"
                elif len(non_vocal_paths) == 1:
                    inst_url = f"/workspace_audio/songs/{non_vocal_paths[0].name}"
            except Exception:
                for mp in moved_paths:
                    mp.unlink(missing_ok=True)
                if inst_mix_p is not None:
                    inst_mix_p.unlink(missing_ok=True)
                raise
            return {
                "ok": True,
                "mode": "6stem",
                "vocals_url": vocals_url,
                "instrumental_url": inst_url,
                "stems": stems_out,
                "duration": dur,
                "elapsed_sec": round(time.time() - t0, 2),
            }

        sep_model = "bs_roformer_2stem"
        try:
            if _addon_installed("mel_band_roformer") and hasattr(addon_manager, "separate_stems_2_mel_band_roformer"):
                sep_model = "mel_band_roformer"
                mel_res = addon_manager.separate_stems_2_mel_band_roformer(
                    src_path,
                    out_dir=tmp_dir,
                    ffmpeg_fn=run_ffmpeg,
                )
                vocals_tmp = Path(mel_res["vocals"])
                inst_tmp = Path(mel_res["instrumental"])
            else:
                vocals_tmp, inst_tmp = addon_manager.separate_vocals_locked(
                    src_path,
                    out_dir=tmp_dir,
                    ffmpeg_fn=run_ffmpeg,
                )
        except RuntimeError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        v_out = SONGS_DIR / f"song_vocals_{sid}.wav"
        i_out = SONGS_DIR / f"song_inst_{sid}.wav"
        try:
            shutil.move(str(vocals_tmp), str(v_out))
            shutil.move(str(inst_tmp), str(i_out))
        except Exception:
            v_out.unlink(missing_ok=True)
            i_out.unlink(missing_ok=True)
            raise
        v_url = f"/workspace_audio/songs/{v_out.name}"
        i_url = f"/workspace_audio/songs/{i_out.name}"
        return {
            "ok": True,
            "mode": "2stem",
            "separator_model": sep_model,
            "vocals_url": v_url,
            "instrumental_url": i_url,
            "stems": [
                {"id": "vocals", "label_zh": "人声", "label_en": "Vocals", "url": v_url},
                {"id": "instrumental", "label_zh": "伴奏", "label_en": "Instrumental", "url": i_url},
            ],
            "duration": probe_duration(v_out),
            "elapsed_sec": round(time.time() - t0, 2),
        }
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


def _pick_best_vocal_window(wav_path: Path, target_sec: float = 16.0) -> Tuple[float, float]:
    """Scan a vocals stem in 1s RMS buckets to pick the cleanest active singing window."""
    dur = probe_duration(wav_path) or 0.0
    if dur <= 0:
        return (0.0, 0.0)
    win_len = max(3.0, min(target_sec, dur, 26.0))
    if dur <= win_len + 1.0:
        return (0.0, round(dur, 2))
    tmp_dir = Path(tempfile.mkdtemp(prefix="sonora_vscan_"))
    try:
        mono_8k = tmp_dir / "scan.wav"
        run_ffmpeg(
            ["ffmpeg", "-y", "-i", str(wav_path), "-ar", "8000", "-ac", "1", "-c:a", "pcm_s16le", str(mono_8k)],
            err_prefix="Failed to scan vocals stem",
        )
        with wave.open(str(mono_8k), "rb") as wf:
            sr = wf.getframerate()
            raw = wf.readframes(wf.getnframes())
        samples = array.array("h")
        samples.frombytes(raw)
        if not samples:
            return (0.0, round(win_len, 2))
        sec_rms: List[float] = []
        n_secs = max(1, len(samples) // sr)
        for s in range(n_secs):
            chunk = samples[s * sr : (s + 1) * sr]
            if not chunk:
                sec_rms.append(0.0)
                continue
            acc = sum(float(x) * float(x) for x in chunk)
            sec_rms.append(math.sqrt(acc / len(chunk)))
        w = max(1, min(int(round(win_len)), len(sec_rms)))
        # Skip the first 10% (often silent/breath intro) when enough song length exists.
        start_min = int(n_secs * 0.08) if n_secs > w + 10 else 0
        start_max = max(start_min, len(sec_rms) - w)
        best_start = start_min
        best_score = -1.0
        for st in range(start_min, start_max + 1):
            slice_e = sec_rms[st : st + w]
            mean_e = sum(slice_e) / len(slice_e)
            quiet_penalty = sum(1 for e in slice_e if e < 450.0) * 180.0
            score = mean_e - quiet_penalty
            if score > best_score:
                best_score = score
                best_start = st
        end_t = min(dur, float(best_start) + win_len)
        return (round(float(best_start), 2), round(end_t, 2))
    except Exception:
        s0 = min(max(0.0, dur * 0.2), max(0.0, dur - win_len))
        return (round(s0, 2), round(min(dur, s0 + win_len), 2))
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


class SaveSongVoiceReq(BaseModel):
    vocals_url: str = Field(..., min_length=1, max_length=512)
    name: str = Field(..., min_length=1, max_length=80)
    lang: str = "zh-CN"
    start_sec: Optional[float] = Field(default=None, ge=0.0)
    end_sec: Optional[float] = Field(default=None, ge=0.0)


@app.post("/api/music/song/save-as-voice")
def api_music_song_save_as_voice(req: SaveSongVoiceReq):
    """Extract a clean solo vocal clip from a separated song's vocals stem and save it to VOICES_DIR."""
    vocals_path = resolve_local_audio(req.vocals_url.strip())
    total_dur = probe_duration(vocals_path) or 0.0
    if total_dur < 2.0:
        raise HTTPException(status_code=400, detail="人声干声时长过短，无法提取歌手音色。")

    if req.start_sec is not None and req.end_sec is not None and req.end_sec > req.start_sec + 2.0:
        s_sec = max(0.0, min(total_dur - 2.0, float(req.start_sec)))
        e_sec = min(total_dur, float(req.end_sec), s_sec + 28.0)
    else:
        s_sec, e_sec = _pick_best_vocal_window(vocals_path, target_sec=16.0)

    clip_dur = max(2.0, e_sec - s_sec)
    sid = uuid.uuid4().hex[:8]
    VOICES_DIR.mkdir(parents=True, exist_ok=True)
    out_wav = VOICES_DIR / f"singer_{sid}.wav"
    try:
        run_ffmpeg(
            [
                "ffmpeg", "-y",
                "-ss", f"{s_sec:.3f}",
                "-t", f"{clip_dur:.3f}",
                "-i", str(vocals_path),
                "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le",
                str(out_wav),
            ],
            err_prefix="Failed to extract singer vocal clip",
        )
        normalize_wav_loudness(out_wav, target_lufs=SPEECH_TARGET_LUFS)
    except Exception:
        out_wav.unlink(missing_ok=True)
        raise

    # Best-effort local-only Qwen3-ASR transcription (never triggers paid cloud API silently).
    ref_text = ""
    if addon_manager.is_installed("qwen3_asr"):
        try:
            segs, _ = transcribe_audio(out_wav, req.lang or "zh-CN", "qwen3_asr")
            ref_text = "".join(str(s.get("text") or "") for s in segs).strip()[:500]
        except Exception:
            ref_text = ""

    final_dur = round(probe_duration(out_wav) or clip_dur, 2)
    url = f"/workspace_audio/voices/{out_wav.name}"
    return {
        "ok": True,
        "voice": {
            "id": f"voice_singer_{sid}",
            "name": req.name.strip()[:80],
            "lang": (req.lang or "zh-CN").strip()[:24],
            "gender": "neutral",
            "refAudio": url,
            "previewAudio": url,
            "refText": ref_text,
            "desc": f"提取自人声干声（{s_sec:.0f}s–{e_sec:.0f}s）",
            "source": "singer",
            "dur": final_dur,
            "createdAt": time.strftime("%Y-%m-%d"),
        },
        "start_sec": round(s_sec, 2),
        "end_sec": round(e_sec, 2),
    }


class ScoreTranscribeReq(BaseModel):
    audio_url: str = Field(..., min_length=1, max_length=512)
    max_tokens: Optional[int] = Field(default=None, ge=64, le=16384)


class ScoreTransposeReq(BaseModel):
    abc: str = Field(..., min_length=1, max_length=60000)
    preset: Optional[Literal["0", "o1", "s5", "o-1", "s-5"]] = None
    semitones: int = Field(default=0, ge=-12, le=12)
    octaves: int = Field(default=0, ge=-2, le=2)


@app.post("/api/music/score/transpose")
def api_music_score_transpose(req: ScoreTransposeReq):
    """Transpose an ABC score by semitones or shift the vocal voice by octaves."""
    from abc_transpose import apply_transpose_preset

    try:
        out_abc, semi, octv = apply_transpose_preset(
            req.abc,
            preset=req.preset,
            semitones=req.semitones,
            octaves=req.octaves,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True, "abc": out_abc, "semitones": semi, "octaves": octv}


@app.post("/api/music/score/transcribe")
async def api_music_score_transcribe(req: ScoreTranscribeReq):
    """Transcribe an audio file into an editable ABC score via SheetSage2."""
    if not addon_manager.is_installed("sheetsage2"):
        raise HTTPException(
            status_code=400,
            detail="尚未安装 SheetSage2 扒谱模型，请前往「引擎与设置 → 引擎与模型」下载安装。",
        )
    src_path = resolve_local_audio(req.audio_url.strip())

    def _run_transcribe_sync() -> dict:
        uid = uuid.uuid4().hex[:8]
        tmp_wav = SONGS_DIR / f".score_in_{uid}.wav"
        t0 = time.monotonic()
        try:
            # Cap at 300s to stay within SheetSage2's attention window bound.
            run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(src_path), "-t", "300", "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", str(tmp_wav)],
                err_prefix="Failed to prepare audio for SheetSage2",
            )
            res = addon_manager.transcribe_score_sheetsage2(
                audio_path=tmp_wav,
                max_tokens=req.max_tokens,
                timeout=420,
            )
            dur = probe_duration(tmp_wav) or 0.0
            return {
                "ok": True,
                "abc": res["abc"],
                "artifact_id": res.get("artifact_id") or "",
                "meta": res.get("meta") or {},
                "duration": round(dur, 3),
                "elapsed_sec": round(time.monotonic() - t0, 2),
            }
        finally:
            tmp_wav.unlink(missing_ok=True)

    try:
        return await asyncio.to_thread(_run_transcribe_sync)
    except HTTPException:
        raise
    except RuntimeError as exc:
        if "TASK_CANCELLED" in str(exc):
            raise HTTPException(status_code=499, detail="任务已取消") from exc
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Score transcription error: {exc}") from exc


class ScoreTranscribeMidiReq(BaseModel):
    audio_url: str = Field(..., min_length=1, max_length=512)
    instruments: str = Field(default="", max_length=256)
    model_id: Literal["muscriptor_large", "muscriptor_medium"] = "muscriptor_large"
    max_tokens: int = Field(default=2000, ge=64, le=16384)


@app.post("/api/music/score/transcribe-midi")
async def api_music_score_transcribe_midi(req: ScoreTranscribeMidiReq):
    """Polyphonic multi-instrument / piano MIDI transcription via native audio.cpp MuScriptor."""
    used_model_id = req.model_id
    if not _addon_installed(used_model_id):
        alt = "muscriptor_medium" if used_model_id == "muscriptor_large" else "muscriptor_large"
        if "model_id" not in req.model_fields_set and _addon_installed(alt):
            used_model_id = alt
        else:
            raise HTTPException(
                status_code=400,
                detail=f"尚未安装 {used_model_id} 复调扒谱模型，请前往「引擎与设置 → 引擎与模型」下载安装。",
            )
    if not hasattr(addon_manager, "transcribe_midi_muscriptor"):
        raise HTTPException(status_code=503, detail="当前 addon 引擎暂不支持 MuScriptor 复调 MIDI 扒谱。")
    src_path = resolve_local_audio(req.audio_url.strip())

    def _run_midi_sync() -> dict:
        t0 = time.monotonic()
        res = _call_with_supported_kwargs(
            addon_manager.transcribe_midi_muscriptor,
            audio_path=src_path,
            instruments=req.instruments.strip(),
            max_tokens=req.max_tokens,
            model_id=used_model_id,
            timeout=300,
        )
        if not isinstance(res, dict):
            raise RuntimeError("MuScriptor 返回格式无效。")
        midi_bytes = res.get("midi_bytes")
        if not isinstance(midi_bytes, (bytes, bytearray)) or len(midi_bytes) == 0:
            raise RuntimeError("MuScriptor 未返回有效的 MIDI 数据。")
        uid = uuid.uuid4().hex[:8]
        SONGS_DIR.mkdir(parents=True, exist_ok=True)
        mid_name = f"midi_{uid}.mid"
        mid_path = SONGS_DIR / mid_name
        mid_path.write_bytes(bytes(midi_bytes))
        return {
            "ok": True,
            "midi_url": f"/workspace_audio/songs/{mid_name}",
            "notes_json": str(res.get("notes_json") or ""),
            "model_id": str(res.get("model_id") or used_model_id),
            "instruments": req.instruments.strip(),
            "elapsed_sec": round(time.monotonic() - t0, 2),
        }

    try:
        return await asyncio.to_thread(_addon_cancel_scoped(_run_midi_sync, "transcribe"))
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        if "TASK_CANCELLED" in str(exc):
            raise HTTPException(status_code=499, detail="任务已取消") from exc
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"MuScriptor MIDI transcription error: {exc}") from exc


_ABC_BASE_MIDI = {"C": 60, "D": 62, "E": 64, "F": 65, "G": 67, "A": 69, "B": 71}


def _tokenize_svs_lyrics(lyrics: str) -> List[str]:
    """Split CJK/English lyrics into singable syllable/character tokens."""
    clean = re.sub(r"\[[^\]]*\]", " ", _lyrics_for_display(lyrics or ""))
    tokens: List[str] = []
    for m in re.finditer(r"[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]|[A-Za-z0-9']+", clean):
        tokens.append(m.group(0))
    return tokens


def _parse_abc_to_svs_metadata(abc_score: str, lyrics: str = "") -> List[Dict[str, Any]]:
    """Parse an ABC melody + lyrics into SoulX-Singer SVS score metadata JSON entries."""
    bpm = 100.0
    unit_beats = 0.5  # L:1/8 default = half a quarter-note beat
    body_lines: List[str] = []
    for raw in (abc_score or "").splitlines():
        line = raw.split("%", 1)[0].strip()
        if not line:
            continue
        if re.match(r"^[A-Za-z]:", line):
            tag = line[0].upper()
            val = line[2:].strip()
            if tag == "Q":
                m_q = re.search(r"(\d+(?:\.\d+)?)\s*$", val)
                if m_q:
                    bpm = max(40.0, min(240.0, float(m_q.group(1))))
            elif tag == "L":
                m_l = re.match(r"(\d+)\s*/\s*(\d+)", val)
                if m_l and int(m_l.group(2)) > 0:
                    unit_beats = 4.0 * (float(m_l.group(1)) / float(m_l.group(2)))
            continue
        body_lines.append(line)

    body = " ".join(body_lines)
    sec_per_unit = (60.0 / bpm) * unit_beats
    note_pat = re.compile(r"(\^{1,2}|_{1,2}|=)?([A-Ga-gzx])([',]*)(\d*(?:/\d*)?)")
    events: List[Tuple[int, float]] = []
    for m in note_pat.finditer(body):
        acc, letter, oct_str, dur_str = m.groups()
        mult = 1.0
        if dur_str:
            if "/" in dur_str:
                num_s, den_s = dur_str.split("/", 1)
                num = float(num_s) if num_s else 1.0
                den = float(den_s) if den_s else 2.0
                mult = num / max(1.0, den)
            else:
                mult = float(dur_str)
        dur_sec = max(0.06, min(4.0, sec_per_unit * mult))
        if letter in ("z", "x"):
            events.append((0, dur_sec))
            continue
        base = _ABC_BASE_MIDI[letter.upper()]
        if letter.islower():
            base += 12
        for ch in oct_str:
            base += 12 if ch == "'" else -12
        if acc == "^":
            base += 1
        elif acc == "^^":
            base += 2
        elif acc == "_":
            base -= 1
        elif acc == "__":
            base -= 2
        events.append((max(24, min(108, base)), dur_sec))

    if not events:
        raise ValueError("无法从 abc_score 解析出有效音符，请检查 ABC 乐谱格式。")

    syllables = _tokenize_svs_lyrics(lyrics)
    phonemes: List[str] = []
    durations: List[str] = []
    pitches: List[str] = []
    note_types: List[str] = []
    syl_idx = 0
    total_sec = 0.0
    for pitch, dur_sec in events:
        total_sec += dur_sec
        if pitch == 0:
            phonemes.append("<SP>")
            durations.append(f"{dur_sec:.3f}")
            pitches.append("0")
            note_types.append("1")
        else:
            tok = syllables[syl_idx % len(syllables)] if syllables else "la"
            syl_idx += 1
            phonemes.append(tok)
            durations.append(f"{dur_sec:.3f}")
            pitches.append(str(pitch))
            note_types.append("2")
    return [
        {
            "time": [0, int(round(total_sec * 1000.0))],
            "phoneme": " ".join(phonemes),
            "duration": " ".join(durations),
            "note_pitch": " ".join(pitches),
            "note_type": " ".join(note_types),
        }
    ]


def _build_svs_metadata_from_rosvot(rosvot_res: Any, lyrics: str = "") -> List[Dict[str, Any]]:
    """Convert ROSVOT extracted note events into SoulX-Singer SVS score metadata JSON entries."""
    notes_raw: List[Dict[str, Any]] = []
    if isinstance(rosvot_res, dict):
        cand = rosvot_res.get("notes")
        if isinstance(cand, list):
            notes_raw = [n for n in cand if isinstance(n, dict)]
        elif isinstance(rosvot_res.get("text"), str):
            try:
                parsed = json.loads(rosvot_res["text"])
                if isinstance(parsed, dict) and isinstance(parsed.get("notes"), list):
                    notes_raw = [n for n in parsed["notes"] if isinstance(n, dict)]
            except Exception:
                pass
    if not notes_raw:
        raise ValueError("ROSVOT 未从参考音频中提取到有效演唱音符。")

    syllables = _tokenize_svs_lyrics(lyrics)
    phonemes: List[str] = []
    durations: List[str] = []
    pitches: List[str] = []
    note_types: List[str] = []
    cursor = 0.0
    syl_idx = 0
    for n in notes_raw:
        s_t = max(cursor, float(n.get("start") or 0.0))
        e_t = max(s_t + 0.05, float(n.get("end") or (s_t + 0.25)))
        if s_t - cursor > 0.06:
            phonemes.append("<SP>")
            durations.append(f"{(s_t - cursor):.3f}")
            pitches.append("0")
            note_types.append("1")
        pitch = int(round(float(n.get("pitch") or 60)))
        dur_sec = max(0.05, e_t - s_t)
        tok = syllables[syl_idx % len(syllables)] if syllables else "la"
        syl_idx += 1
        phonemes.append(tok)
        durations.append(f"{dur_sec:.3f}")
        pitches.append(str(max(24, min(108, pitch))))
        note_types.append("2")
        cursor = e_t

    return [
        {
            "time": [0, int(round(cursor * 1000.0))],
            "phoneme": " ".join(phonemes),
            "duration": " ".join(durations),
            "note_pitch": " ".join(pitches),
            "note_type": " ".join(note_types),
        }
    ]


class MusicSingingSvsReq(BaseModel):
    voice_ref_url: str = Field(..., min_length=1, max_length=512)
    lyrics: str = Field(default="", max_length=4000)
    abc_score: str = Field(default="", max_length=60000)
    source_audio_url: str = Field(default="", max_length=512)
    pitch_shift: int = Field(default=0, ge=-24, le=24)
    auto_pitch_shift: bool = False
    guidance_scale: float = Field(default=3.0, ge=0.0, le=10.0)
    num_steps: int = Field(default=32, ge=1, le=80)
    seed: Optional[int] = Field(default=None, ge=0, le=2147483647)
    control: Literal["score", "melody"] = "score"


@app.post("/api/music/singing/svs")
async def api_music_singing_svs(req: MusicSingingSvsReq):
    """Score-to-Singing synthesis via SoulX-Singer SVS (+ ROSVOT note extraction or ABC score), mastered to -9.5 LUFS."""
    if not _addon_installed("soulx_singer_svs"):
        raise HTTPException(
            status_code=400,
            detail="尚未安装 SoulX-Singer SVS 乐谱直唱模型，请前往「引擎与设置 → 引擎与模型」下载安装。",
        )
    if not hasattr(addon_manager, "synthesize_singing_soulx_svs"):
        raise HTTPException(status_code=503, detail="当前 addon 引擎暂不支持 SoulX-Singer SVS 合成。")

    has_abc = bool(req.abc_score.strip())
    has_src = bool(req.source_audio_url.strip())
    if not has_abc and not has_src:
        raise HTTPException(status_code=400, detail="请提供 ABC 乐谱（abc_score）或旋律源音频（source_audio_url）。")
    if has_src and not has_abc and not _addon_installed("rosvot"):
        raise HTTPException(
            status_code=400,
            detail="从参考旋律音频提取音符需要安装 ROSVOT 模型，请前往「引擎与设置 → 引擎与模型」下载安装。",
        )

    voice_ref_path = resolve_local_audio(req.voice_ref_url.strip())
    source_audio_path = resolve_local_audio(req.source_audio_url.strip()) if has_src else None

    def _run_svs_sync() -> dict:
        t0 = time.monotonic()
        with tempfile.TemporaryDirectory(prefix="sonora_svs_") as tmpdir:
            td = Path(tmpdir)
            if _addon_installed("rosvot") and hasattr(addon_manager, "extract_notes_rosvot"):
                ref_rosvot = _call_with_supported_kwargs(
                    addon_manager.extract_notes_rosvot, audio_path=voice_ref_path, timeout=180
                )
                ref_meta = _build_svs_metadata_from_rosvot(ref_rosvot, "")
            else:
                ref_dur = max(1.0, float(probe_duration(voice_ref_path) or 3.0))
                ref_meta = [
                    {
                        "time": [0, int(round(ref_dur * 1000.0))],
                        "phoneme": "la",
                        "duration": f"{ref_dur:.3f}",
                        "note_pitch": "60",
                        "note_type": "2",
                    }
                ]

            if has_src and not has_abc and source_audio_path is not None:
                if not hasattr(addon_manager, "extract_notes_rosvot"):
                    raise RuntimeError("当前 addon 引擎暂不支持 ROSVOT 音符提取。")
                tgt_rosvot = _call_with_supported_kwargs(
                    addon_manager.extract_notes_rosvot, audio_path=source_audio_path, timeout=180
                )
                target_meta = _build_svs_metadata_from_rosvot(tgt_rosvot, req.lyrics)
            else:
                target_meta = _parse_abc_to_svs_metadata(req.abc_score, req.lyrics)

            ref_meta_path = td / "ref_meta.json"
            target_meta_path = td / "target_meta.json"
            ref_meta_path.write_text(json.dumps(ref_meta, ensure_ascii=False), encoding="utf-8")
            target_meta_path.write_text(json.dumps(target_meta, ensure_ascii=False), encoding="utf-8")

            wav_bytes = _call_with_supported_kwargs(
                addon_manager.synthesize_singing_soulx_svs,
                voice_ref_path=voice_ref_path,
                reference_metadata_path=ref_meta_path,
                target_metadata_path=target_meta_path,
                control=req.control,
                num_steps=req.num_steps,
                guidance_scale=req.guidance_scale,
                pitch_shift=req.pitch_shift,
                auto_pitch_shift=req.auto_pitch_shift,
                seed=req.seed,
                timeout=600,
            )

        uid = uuid.uuid4().hex[:8]
        SONGS_DIR.mkdir(parents=True, exist_ok=True)
        out_wav = SONGS_DIR / f"svs_{uid}.wav"
        try:
            out_wav.write_bytes(wav_bytes)
            normalize_wav_loudness(out_wav, target_lufs=SONG_TARGET_LUFS, limit_db=SONG_LIMIT_DB, deess=True)
            dur = probe_duration(out_wav) or 0.0
        except Exception:
            out_wav.unlink(missing_ok=True)
            raise
        note_count = sum(
            1 for tok in str(target_meta[0].get("note_type") or "").split() if tok == "2"
        )
        return {
            "ok": True,
            "audio_url": f"/workspace_audio/songs/{out_wav.name}",
            "duration": round(dur, 3),
            "sample_rate": 24000,
            "model_id": "soulx_singer_svs",
            "note_count": note_count,
            "elapsed_sec": round(time.monotonic() - t0, 2),
        }

    try:
        return await asyncio.to_thread(
            song_dispatch.run_audio_cpp,
            flash_native.worker,
            _addon_cancel_scoped(_run_svs_sync, "song", "svs"),
        )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        if "TASK_CANCELLED" in str(exc):
            raise HTTPException(status_code=499, detail="任务已取消") from exc
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"SoulX-Singer SVS synthesis error: {exc}") from exc


class MusicAgentSongRef(BaseModel):
    id: str
    title: str = ""
    duration: float = 0.0
    instrumental: bool = False
    has_abc: bool = False


class MusicAgentPlanReq(BaseModel):
    command: str = Field(..., min_length=1, max_length=600)
    active_song_id: Optional[str] = Field(default=None, max_length=128)
    songs: List[MusicAgentSongRef] = Field(default_factory=list, max_length=30)
    draft: Optional[SongDraftContextReq] = None
    llm: Optional[dict] = None
    llm_provider: Optional[str] = None
    llm_model: Optional[str] = None
    llm_base_url: Optional[str] = None
    llm_api_key: Optional[str] = None


_MUSIC_AGENT_ACTION_LABELS: Dict[str, Tuple[str, str]] = {
    "compose_song": ("写词编曲", "Compose lyrics"),
    "generate_song": ("生成歌曲", "Generate song"),
    "evaluate_song": ("对齐自检", "Align & check"),
    "revoice_instrumental": ("换音色重奏", "Re-voice instrumental"),
    "extract_stems": ("分轨提取", "Stem separation"),
    "transcribe_score": ("扒谱", "Transcribe score"),
    "repaint_section": ("局部重绘", "Repaint section"),
    "extend_song": ("续写加长", "Extend song"),
    "fix_lyric": ("改词纠音", "Fix lyrics"),
    "ai_cover": ("AI 翻唱", "AI cover"),
    "clarify": ("需要确认", "Clarify"),
}
_MUSIC_AGENT_ALLOWED = set(_MUSIC_AGENT_ACTION_LABELS)


_AGENT_TIMBRE_KEYWORDS: List[Tuple[Tuple[str, ...], str, str, str, str]] = [
    (
        ("钢琴", "piano"),
        "piano",
        "钢琴独奏",
        "solo grand piano, expressive acoustic piano arrangement, warm concert hall reverb, instrumental, no vocals",
        "genre:[classical]; instrument:[piano]; mood:[warm]; instrumental",
    ),
    (
        ("小提琴", "violin"),
        "violin",
        "小提琴",
        "solo violin with soft acoustic strings, lyrical melody, warm chamber reverb, instrumental, no vocals",
        "genre:[classical]; instrument:[violin]; mood:[lyrical]; instrumental",
    ),
    (
        ("大提琴", "cello"),
        "cello",
        "大提琴",
        "solo cello, deep expressive legato tone, gentle piano accompaniment, warm acoustic studio, instrumental, no vocals",
        "genre:[classical]; instrument:[cello]; mood:[warm]; instrumental",
    ),
    (
        ("古筝", "竹笛", "笛子", "国风", "guzheng", "flute"),
        "guzheng",
        "古筝竹笛",
        "traditional Chinese guzheng and bamboo flute, serene pentatonic melody, airy acoustic texture, instrumental, no vocals",
        "genre:[chinese traditional]; instrument:[guzheng]; mood:[peaceful]; instrumental",
    ),
    (
        ("爵士", "jazz", "三重奏"),
        "jazz",
        "爵士三重奏",
        "intimate acoustic jazz trio, warm grand piano, upright bass, brushed drums, relaxed swing, instrumental, no vocals",
        "genre:[jazz]; instrument:[piano]; mood:[relaxed]; instrumental",
    ),
    (
        ("8-bit", "8bit", "像素", "红白机", "芯片音乐", "chiptune", "合成器", "synth"),
        "chiptune",
        "8-bit 合成器",
        "retro 8-bit chiptune synthesizer, crisp square wave melody, nostalgic arcade arrangement, instrumental, no vocals",
        "genre:[electronic]; instrument:[synthesizer]; mood:[nostalgic]; instrumental",
    ),
]


def _pick_target_song(command: str, active_song_id: Optional[str], songs: List[MusicAgentSongRef]) -> Optional[MusicAgentSongRef]:
    if not songs:
        return None
    low = (command or "").lower()
    for s in songs:
        t = (s.title or "").strip()
        if t and len(t) >= 2 and t.lower() in low:
            return s
    if active_song_id:
        for s in songs:
            if s.id == active_song_id:
                return s
    return songs[0]


def _rule_plan_music_agent(command: str, songs: List[MusicAgentSongRef], active_song_id: Optional[str]) -> Optional[dict]:
    txt = (command or "").strip()
    low = txt.lower()
    target = _pick_target_song(txt, active_song_id, songs)
    tid = target.id if target else None

    if any(k in low for k in ("6轨", "6 轨", "六轨", "分轨", "拆轨", "6-stem", "6 stem")):
        return {"action": "extract_stems", "target_song_id": tid, "params": {"mode": "6stem"}}
    if any(k in low for k in ("纯伴奏", "伴奏", "去掉人声", "去人声", "消除人声", "消音", "人声分离", "伴奏提取", "卡拉ok", "karaoke", "backing track")):
        return {"action": "extract_stems", "target_song_id": tid, "params": {"mode": "2stem"}}
    if any(k in low for k in ("扒谱", "乐谱", "五线谱", "abc", "简谱", "记谱", "transcribe", "sheet music", "照谱", "按谱", "用谱", "照着谱")):
        if any(k in low for k in ("照谱", "按谱", "用谱", "照着谱", "乐谱生成", "乐谱写歌", "重奏")):
            for kws, pid, _zh, prompt, _mt in _AGENT_TIMBRE_KEYWORDS:
                if any(kw in low for kw in kws):
                    return {
                        "action": "revoice_instrumental",
                        "target_song_id": tid,
                        "params": {
                            "style_prompt": prompt,
                            "instrument_preset": pid,
                            "instrumental": True,
                            "from_score_hint": True,
                        },
                    }
            return {
                "action": "clarify",
                "target_song_id": tid,
                "params": {},
                "summary_zh": "当前 GGUF 写歌路径不接受外部 ABC，可切换至 Flash MLX 在编曲微调中输入乐谱；可用 SheetSage2 扒谱查看或导出 .abc，或直接说「改成钢琴/大提琴独奏」由 ACE-Step 1.5 直接重奏。",
                "summary_en": "The GGUF workflow does not accept external ABC. Use Flash MLX arrangement settings. Use SheetSage2 to inspect/export .abc, or say 're-voice to piano/cello' to run directly with ACE-Step 1.5.",
            }
        return {"action": "transcribe_score", "target_song_id": tid, "params": {}}
    if any(k in low for k in ("改词", "错字", "纠音", "念错", "唱错", "多音字", "fix lyric")):
        m_line = re.search(r"第\s*(\d+)\s*句", txt)
        return {
            "action": "fix_lyric",
            "target_song_id": tid,
            "params": {"line_index": int(m_line.group(1)) - 1 if m_line else None},
        }
    if any(k in low for k in ("翻唱", "换声", "ai cover", "声优唱")):
        return {"action": "ai_cover", "target_song_id": tid, "params": {}}
    if any(k in low for k in ("续写", "加长", "延长", "结尾", "extend", "outro")):
        goal = "outro" if any(k in low for k in ("结尾", "收尾", "outro")) else "section"
        return {"action": "extend_song", "target_song_id": tid, "params": {"goal": goal}}
    if any(k in low for k in ("重绘", "局部改", "重新编", "repaint")):
        return {"action": "repaint_section", "target_song_id": tid, "params": {}}

    is_modify_existing = any(k in low for k in ("改成", "换成", "改为", "转为", "换音色", "重奏", "改编", "revoice", "cover"))
    if is_modify_existing or (target and "这首" in low):
        for kws, pid, _zh, prompt, _mt in _AGENT_TIMBRE_KEYWORDS:
            if any(kw in low for kw in kws):
                return {
                    "action": "revoice_instrumental",
                    "target_song_id": tid,
                    "params": {"style_prompt": prompt, "instrument_preset": pid, "instrumental": True},
                }

    if any(k in low for k in ("自检", "漏词", "诊断", "评测", "对齐检查", "检查一下", "检查这", "evaluate", "diagnose", "check song")):
        return {"action": "evaluate_song", "target_song_id": tid, "params": {}}
    if any(k in low for k in ("写一首", "写首", "生成一首", "生成", "做一首", "创作")):
        is_inst = any(k in low for k in ("纯音乐", "背景音乐", "bgm", "器乐", "instrumental"))
        return {
            "action": "generate_song",
            "target_song_id": None,
            "params": {"style_prompt": txt, "instrumental": is_inst},
        }
    return None


def _enrich_music_agent_plan(
    raw: dict,
    command: str,
    songs: List[MusicAgentSongRef],
    active_song_id: Optional[str],
    planner: str,
    llm_available: bool = False,
    draft: Optional[SongDraftContextReq] = None,
) -> dict:
    action = str(raw.get("action") or "clarify").strip()
    if action not in _MUSIC_AGENT_ALLOWED:
        action = "clarify"
    params = dict(raw.get("params") or {}) if isinstance(raw.get("params"), dict) else {}

    target_id = raw.get("target_song_id")
    target: Optional[MusicAgentSongRef] = None
    if target_id:
        for s in songs:
            if s.id == target_id:
                target = s
                break
    if target is None and action not in ("generate_song", "compose_song"):
        target = _pick_target_song(command, active_song_id, songs)
    title = (target.title or "当前歌曲") if target else ""
    t_label = f"《{title}》" if title else "所选歌曲"

    needs_song_upload = action in {
        "revoice_instrumental",
        "extract_stems",
        "transcribe_score",
        "repaint_section",
        "extend_song",
        "fix_lyric",
        "ai_cover",
    } and target is None

    ace_addon = addon_manager.resolve_ace_step_addon()
    sheetsage2_ok = addon_manager.is_installed("sheetsage2")
    bs2_ok = addon_manager.is_bs_roformer_installed()
    bs6_ok = addon_manager.is_installed("bs_roformer_6stem")
    cover_ok = addon_manager.is_installed("soulx_singer_svc") or addon_manager.is_installed("yingmusic_singer_plus")
    visible_song_ids = STUDIO_ADDONS
    any_song_ok = any(addon_manager.is_installed(mid) for mid in visible_song_ids)

    ready = True
    missing_model = ""
    recommended_engine = ""
    summary_zh = ""
    summary_en = ""

    if action == "extract_stems":
        mode = "6stem" if params.get("mode") == "6stem" else "2stem"
        params["mode"] = mode
        if mode == "6stem":
            ready = bs6_ok
            missing_model = "" if bs6_ok else "BS-RoFormer SW · 6 轨分轨 (188 MB)"
            summary_zh = f"将对 {t_label} 拆分 6 条独立音轨（人声/鼓/贝斯/吉他/钢琴/其他）"
            summary_en = f"Split {t_label} into 6 isolated stems"
        else:
            ready = bs2_ok
            missing_model = "" if bs2_ok else "BS-RoFormer 伴奏分离（随 SoulX-Singer 附带）"
            summary_zh = f"将提取 {t_label} 的纯伴奏与人声干声（BS-RoFormer 2 轨）"
            summary_en = f"Extract pure instrumental & vocals from {t_label}"
    elif action == "transcribe_score":
        ready = sheetsage2_ok
        missing_model = "" if sheetsage2_ok else "SheetSage2 · 音频扒谱 (2.52 GB)"
        summary_zh = f"将用 SheetSage2 把 {t_label} 扒成 ABC 五线谱"
        summary_en = f"Transcribe {t_label} into an editable ABC score"
    elif action == "revoice_instrumental":
        if ace_addon:
            recommended_engine = ace_addon
        else:
            ready = False
            missing_model = "ACE-Step 1.5 Turbo"
        preset_zh = ""
        pid = str(params.get("instrument_preset") or "")
        for _kws, k_id, k_zh, k_prompt, _k_mula in _AGENT_TIMBRE_KEYWORDS:
            if pid == k_id:
                preset_zh = k_zh
                if not params.get("style_prompt"):
                    params["style_prompt"] = k_prompt
                break
        if not params.get("style_prompt"):
            params["style_prompt"] = f"{command}, instrumental, no vocals"
        params["instrumental"] = True
        style_hint = preset_zh or str(params.get("style_prompt"))[:28]
        if params.get("from_score_hint"):
            summary_zh = f"当前 GGUF 重奏流程不支持乐谱输入；将改用 ACE-Step 1.5 直接对 {t_label} 换音色重奏（{style_hint}）"
            summary_en = f"The GGUF workflow lacks ABC input; re-voicing {t_label} directly with ACE-Step 1.5 ({style_hint})"
        else:
            summary_zh = f"将切换 ACE-Step 1.5 · 换风纯音乐（{style_hint}）← {t_label}"
            summary_en = f"Switch to ACE-Step 1.5 and re-voice {t_label} as instrumental ({style_hint})"
    elif action == "repaint_section":
        ready = bool(ace_addon)
        recommended_engine = ace_addon or "ace_step"
        missing_model = "" if ace_addon else "ACE-Step 1.5 Turbo"
        summary_zh = f"将载入 {t_label} 进入 ACE-Step 局部重绘"
        summary_en = f"Load {t_label} into ACE-Step Repaint"
    elif action == "extend_song":
        ready = bool(ace_addon)
        recommended_engine = ace_addon or "ace_step"
        missing_model = "" if ace_addon else "ACE-Step 1.5 Turbo"
        summary_zh = f"将载入 {t_label} 进入 ACE-Step 续写加长"
        summary_en = f"Load {t_label} into ACE-Step Extend"
    elif action == "fix_lyric":
        summary_zh = f"将打开「改词纠音」并载入 {t_label}"
        summary_en = f"Open Fix Lyrics with {t_label}"
    elif action == "ai_cover":
        ready = cover_ok
        missing_model = "" if cover_ok else "SoulX-Singer 或 YingMusic-Singer+"
        summary_zh = f"将把 {t_label} 送入「AI 翻唱」更换人声音色"
        summary_en = f"Send {t_label} to AI Vocal Cover"
    elif action == "generate_song":
        ready = any_song_ok
        missing_model = "" if any_song_ok else "AI 写歌引擎（ACE Music V1 Flash / ACE-Step 1.5）"
        is_inst = bool(params.get("instrumental"))
        has_lyrics = bool(str(params.get("lyrics") or "").strip())
        compose_needed = (
            not is_inst
            and not has_lyrics
            and bool(llm_available)
            and params.get("compose") is not False
        )
        if compose_needed:
            params["compose"] = True
        idea_hint = str(params.get("idea") or params.get("style_prompt") or command)[:24]
        uses_draft = bool(params.get("use_draft")) and draft is not None and bool(
            (draft.style_prompt or "").strip() or (draft.lyrics or "").strip()
        )
        if uses_draft:
            params["use_draft"] = True
        if compose_needed:
            summary_zh = f"将按「{idea_hint}」先写词编曲，再生成歌曲，随后自动对齐人声并自检漏词"
            summary_en = "Draft lyrics & arrangement with AI, generate the song, then auto-align vocals and self-check"
        elif uses_draft:
            draft_title = (draft.title or "").strip()[:20] if draft else ""
            summary_zh = f"将按当前草稿{draft_title and f'《{draft_title}》' or ''}生成歌曲并自动对齐自检"
            summary_en = "Generate the song from the current draft, then auto-align and self-check"
        else:
            summary_zh = f"将按「{str(params.get('style_prompt') or command)[:28]}」生成{'纯音乐' if is_inst else '歌曲'}"
            summary_en = f"Generate {'instrumental' if is_inst else 'song'} from prompt"
    elif action == "compose_song":
        ready = bool(llm_available)
        missing_model = "" if ready else "AI 写词大模型（Qwen3.5-4B 或云端 Key）"
        hint = str(params.get("idea") or command)[:28]
        if draft is not None and (draft.lyrics or "").strip():
            summary_zh = f"由 AI 在现有草稿上按指令改写：「{hint}」"
            summary_en = "Rewrite the current draft with AI using the instruction"
        else:
            summary_zh = f"由 AI 写出歌名、歌词与编曲草稿：「{hint}」"
            summary_en = "Draft title, lyrics and arrangement with AI"
    elif action == "evaluate_song":
        ready = True
        summary_zh = f"对齐 {t_label} 的人声时间轴，并自检漏词与时长偏差" if target else "对齐生成后的人声时间轴，并自检漏词与时长偏差"
        summary_en = "Align vocal timings and self-check missed lines / duration drift"
    else:
        summary_zh = str(raw.get("summary_zh") or "没太确定你的操作，试试说：提取纯伴奏 / 改成钢琴独奏 / 扒谱 / 改词")
        summary_en = str(raw.get("summary_en") or "Try: extract instrumental / re-voice to piano / transcribe score / fix lyrics")

    label_zh, label_en = _MUSIC_AGENT_ACTION_LABELS.get(action, ("操作", "Action"))
    return {
        "ok": True,
        "action": action,
        "target_song_id": target.id if target else None,
        "target_song_title": target.title if target else "",
        "params": params,
        "ready": bool(ready),
        "missing_model": missing_model,
        "recommended_engine": recommended_engine,
        "needs_song_upload": bool(needs_song_upload),
        "summary_zh": summary_zh,
        "summary_en": summary_en,
        "label_zh": label_zh,
        "label_en": label_en,
        "planner": planner,
    }


def _finalize_music_agent_plan(
    raw: dict,
    command: str,
    songs: List[MusicAgentSongRef],
    active_song_id: Optional[str],
    planner: str,
    llm_available: bool,
    draft: Optional[SongDraftContextReq],
) -> dict:
    """Build the backward-compatible top-level step plus an ordered multi-step `steps` execution plan."""
    raw = dict(raw or {})
    raw_steps: List[dict] = []
    if isinstance(raw.get("steps"), list):
        for item in raw["steps"][:4]:
            if isinstance(item, dict) and str(item.get("action") or "").strip():
                raw_steps.append(item)
    primary_raw = {
        key: raw.get(key)
        for key in ("action", "target_song_id", "params", "summary_zh", "summary_en")
        if key in raw
    }
    if not primary_raw.get("action") and raw_steps:
        primary_raw = dict(raw_steps[0])
    primary = _enrich_music_agent_plan(
        primary_raw, command, songs, active_song_id, planner, llm_available, draft
    )

    if len(raw_steps) > 1:
        step_raws = raw_steps
    else:
        step_raws = [primary_raw]
    steps = [
        _enrich_music_agent_plan(step, command, songs, active_song_id, planner, llm_available, draft)
        for step in step_raws
    ]

    if len(steps) == 1 and primary["action"] == "generate_song":
        params = primary.get("params") or {}
        is_inst = bool(params.get("instrumental"))
        has_lyrics = bool(str(params.get("lyrics") or "").strip())
        if not is_inst and not has_lyrics and llm_available and params.get("compose") is True:
            idea = params.get("idea") or params.get("style_prompt") or command
            compose_step = _enrich_music_agent_plan(
                {"action": "compose_song", "params": {"idea": idea, "language": (draft.language if draft else "") or None}},
                command, songs, active_song_id, planner, llm_available, draft,
            )
            gen_step = _enrich_music_agent_plan(
                {**primary_raw, "action": "generate_song", "params": {**params, "compose": True}},
                command, songs, active_song_id, planner, llm_available, draft,
            )
            eval_step = _enrich_music_agent_plan(
                {"action": "evaluate_song", "target_song_id": None, "params": {}},
                command, songs, active_song_id, planner, llm_available, draft,
            )
            steps = [compose_step, gen_step, eval_step]
            primary = gen_step

    out = dict(primary)
    out["steps"] = steps
    if len(steps) > 1:
        all_ready = all(bool(step.get("ready")) for step in steps)
        missing = next(
            (step.get("missing_model") for step in steps if not step.get("ready") and step.get("missing_model")),
            "",
        )
        out["ready"] = bool(all_ready)
        out["missing_model"] = missing or ("" if all_ready else out.get("missing_model", ""))
        if planner == "rule":
            out["summary_zh"] = "多步执行：" + " → ".join(step.get("label_zh") or step.get("action", "") for step in steps)
            out["summary_en"] = "Multi-step: " + " → ".join(step.get("label_en") or step.get("action", "") for step in steps)
    return out


@app.post("/api/music/agent/plan")
def api_music_agent_plan(req: MusicAgentPlanReq):
    """Scoped Music Producer Agent: routes natural language to a confirmable 1-N step Sonora music plan."""
    command = req.command.strip()
    if not command:
        raise HTTPException(status_code=400, detail="请输入指令。")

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
    has_openai_key = bool(_resolve_openai_official_key(llm_cfg.get("api_key")))
    has_local_llm = local_llm_manager.is_installed()
    llm_available = (
        has_local_llm
        if provider == "local_llm"
        else (
            has_openai_key
            if provider == "openai"
            else (
                bool(str(llm_cfg.get("base_url") or "").strip())
                and bool(str(llm_cfg.get("model") or "").strip())
                if provider == "openai_compat"
                else (has_gemini_key or has_local_llm)
            )
        )
    )

    # Fast deterministic path for unmistakable single-intent commands (0 LLM latency, works offline)
    rule_hit = _rule_plan_music_agent(command, req.songs, req.active_song_id)
    if rule_hit is not None:
        return _finalize_music_agent_plan(
            rule_hit, command, req.songs, req.active_song_id, "rule", llm_available, req.draft
        )

    if not llm_available:
        return _finalize_music_agent_plan(
            {
                "action": "clarify",
                "summary_zh": "未配置 AI 大模型，当前仅支持直白指令（如：提取纯伴奏 / 改成钢琴独奏 / 扒谱 / 改词 / 翻唱）。",
                "summary_en": "No LLM configured — try direct commands like: extract instrumental, re-voice piano, transcribe score, fix lyrics.",
            },
            command,
            req.songs,
            req.active_song_id,
            "rule",
            llm_available,
            req.draft,
        )

    songs_desc = "\n".join(
        f"- id={s.id} title={s.title or '(untitled)'} dur={s.duration:.0f}s inst={s.instrumental} has_abc={s.has_abc}"
        for s in req.songs[:20]
    ) or "(no songs in library yet)"
    installed_summary = ", ".join([
        f"ACE-Step edit={'ready' if addon_manager.resolve_ace_step_addon() else 'missing'}",
        f"BS-RoFormer 2stem={'ready' if addon_manager.is_bs_roformer_installed() else 'missing'}",
        f"BS-RoFormer 6stem={'ready' if addon_manager.is_installed('bs_roformer_6stem') else 'missing'}",
        f"SheetSage2 ABC={'ready' if addon_manager.is_installed('sheetsage2') else 'missing'}",
        f"AI Cover={'ready' if (addon_manager.is_installed('soulx_singer_svc') or addon_manager.is_installed('yingmusic_singer_plus')) else 'missing'}",
        _native_engine_status_summary(),
    ])
    sys_prompt = _build_music_agent_system_prompt(installed_summary)
    draft_block = ""
    if req.draft is not None:
        d = req.draft
        draft_meta = []
        if d.title.strip():
            draft_meta.append(f"title={d.title.strip()}")
        if d.style_prompt.strip():
            draft_meta.append(f"style={d.style_prompt.strip()[:240]}")
        if d.bpm is not None:
            draft_meta.append(f"bpm={d.bpm}")
        if d.keyscale.strip():
            draft_meta.append(f"key={d.keyscale.strip()}")
        if d.duration_sec is not None:
            draft_meta.append(f"duration_sec={d.duration_sec}")
        if d.lyrics.strip():
            draft_meta.append(f"lyrics=\n{d.lyrics.strip()[:1500]}")
        if draft_meta:
            draft_block = (
                "\nCurrent song draft (for reference; set generate_song params.use_draft=true if the user says 按当前草稿/按这版生成):\n"
                + "\n".join(draft_meta)
                + "\n"
            )
    user_prompt = (
        f"Active song id: {req.active_song_id or 'none'}\n"
        f"Library songs:\n{songs_desc}\n"
        f"{draft_block}\n"
        f"User command: {command}"
    )
    schema = {
        "type": "object",
        "properties": {
            "action": {"type": "string"},
            "target_song_id": {"type": ["string", "null"]},
            "params": {"type": "object"},
            "summary_zh": {"type": "string"},
            "summary_en": {"type": "string"},
            "steps": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "action": {"type": "string"},
                        "target_song_id": {"type": ["string", "null"]},
                        "params": {"type": "object"},
                        "summary_zh": {"type": "string"},
                        "summary_en": {"type": "string"},
                    },
                    "required": ["action", "params"],
                },
            },
        },
        "required": ["action", "params"],
    }
    parsed = call_llm_json(user_prompt, sys_prompt, llm_config=llm_cfg, json_schema=schema)
    return _finalize_music_agent_plan(
        parsed or {}, command, req.songs, req.active_song_id, "llm", llm_available, req.draft
    )


class MusicLoraValidateReq(BaseModel):
    lora_path: str = Field(..., min_length=1, max_length=1024)
    lora_scale: float = Field(default=1.0, gt=0.0, le=2.0)
    model_id: str = Field(default="ace_step", max_length=64)


class MusicLoraPickReq(BaseModel):
    kind: Literal["file", "folder"] = "file"


@app.post("/api/music/lora/pick")
def api_music_lora_pick(req: MusicLoraPickReq):
    from paths_config import pick_directory_dialog, pick_file_dialog

    try:
        if req.kind == "folder":
            picked = pick_directory_dialog("选择 ACE-Step LoRA 适配器目录")
        else:
            picked = pick_file_dialog("选择 LoRA .safetensors 文件", extensions=("safetensors",))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True, "cancelled": picked is None, "path": picked or ""}


@app.post("/api/music/lora/validate")
def api_music_lora_validate(req: MusicLoraValidateReq):
    from audiocpp_addons import ACE_STEP_DIT_MODEL_PATHS
    from lora_utils import validate_ace_step_lora

    target_dit = ACE_STEP_DIT_MODEL_PATHS.get(req.model_id.strip())
    try:
        info = validate_ace_step_lora(req.lora_path, scale=req.lora_scale, target_dit=target_dit)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True, **info}


@app.post("/api/music/song")
async def api_music_song(req: MusicSongReq):
    """Full vocal song generation powered by audio.cpp (ACE-Step 1.5, ACE Music V1 Flash, YuE2 3B, MuLaCover, HeartMuLa 3B)."""
    from audio_mastering import sanitize_song_text_input

    try:
        style_prompt = sanitize_song_text_input(
            req.style_prompt,
            field_label="曲风描述",
            reject_markers=True,
            single_line=True,
        )
        lyrics = sanitize_song_text_input(
            req.lyrics,
            field_label="歌词",
            reject_markers=False,
            single_line=False,
        )
        if req.keyscale:
            req.keyscale = sanitize_song_text_input(
                req.keyscale,
                field_label="调性",
                reject_markers=True,
                single_line=True,
            ) or None
        if req.timesignature:
            req.timesignature = sanitize_song_text_input(
                req.timesignature,
                field_label="拍号",
                reject_markers=True,
                single_line=True,
            ) or None
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not style_prompt:
        raise HTTPException(status_code=400, detail="请填写曲风描述。")

    if req.model_id == "ace_music_f16":
        if not _addon_installed("ace_music_f16"):
            raise HTTPException(
                status_code=400,
                detail="尚未安装 ACE Music V1 Flash (F16)，请前往「引擎与设置 → 引擎与模型」下载安装。",
            )
        used_model = "ace_music_f16"
    else:
        try:
            used_model = addon_manager.resolve_effective_song_model(req.model_id)
        except ValueError as exc:
            if (req.model_id or "auto").strip() in ("", "auto") and _addon_installed("ace_music_f16"):
                used_model = "ace_music_f16"
            else:
                raise HTTPException(status_code=400, detail=str(exc)) from exc

    is_ace_step = used_model in ACE_STEP_ADDON_IDS
    is_ace_music = used_model in FLASH_ADDON_IDS or used_model == "ace_music_f16"
    is_yue2 = used_model == "yue2"
    is_mulacover = used_model == "mulacover"

    def _reject_unsupported(model_label: str, fields: list[str]) -> None:
        if fields:
            raise HTTPException(
                status_code=422,
                detail=f"{model_label} 不支持以下参数：{'、'.join(fields)}。请移除这些参数，或改用支持该能力的引擎。",
            )

    if is_ace_music:
        bad: list[str] = []
        if req.route != "text2music":
            bad.append(f"route={req.route}（覆盖/重绘/续写）")
        if (req.source_song_url or "").strip():
            bad.append("source_song_url")
        if req.bpm is not None or (req.bpm_float is not None and req.bpm_float > 0):
            bad.append("bpm/bpm_float（曲速由 Flash 规划器自动决定）")
        if (req.keyscale or "").strip().lower() not in ("", "auto"):
            bad.append("keyscale")
        if (req.timesignature or "").strip().lower() not in ("", "auto"):
            bad.append("timesignature")
        if (req.abc_score or "").strip():
            bad.append("abc_score")
        if req.cot is not None:
            bad.append("cot")
        if req.stop_after is not None:
            bad.append("stop_after")
        if (req.semantic_prefix or "").strip() or req.export_semantic or req.lyrics_guidance_scale is not None:
            bad.append("semantic_prefix/export_semantic/lyrics_guidance_scale（仅 YuE2）")
        if (req.ar_lora_path or "").strip() or (req.nar_lora_path or "").strip():
            bad.append("ar_lora_path/nar_lora_path（仅 YuE2）")
        if (req.track_name or "").strip() or req.complete_track_classes is not None or (req.audio_codes or "").strip():
            bad.append("track_name/complete_track_classes/audio_codes（仅 ACE-Step）")
        if req.retake_seed is not None or (req.retake_variance is not None and req.retake_variance > 0):
            bad.append("retake_seed/retake_variance")
        if (req.negative_prompt or "").strip():
            bad.append("negative_prompt")
        if (req.lora_path or "").strip():
            from lora_utils import validate_ace_music_lm_lora

            try:
                validate_ace_music_lm_lora(
                    req.lora_path,
                    models_root=getattr(addon_manager, "models_root", None),
                )
            except ValueError as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from exc
        elif req.lora_scale is not None:
            bad.append("lora_scale（需要同时提供 lora_path）")
        if (req.reference_voice_audio_url or "").strip():
            bad.append("reference_voice_audio_url")
        if req.source_lyric_timings:
            bad.append("source_lyric_timings")
        if req.infinite_mode:
            bad.append("infinite_mode")
        if req.cover_noise_strength is not None:
            bad.append("cover_noise_strength")
        if any(v is not None for v in (req.repainting_start, req.repainting_end, req.repaint_mode, req.repaint_strength)):
            bad.append("repaint_* 参数")
        if abs(float(req.audio_cover_strength) - 0.85) > 1e-9:
            bad.append("audio_cover_strength")
        if req.shift is not None:
            bad.append("shift")
        if req.enable_thinking is not None:
            bad.append("enable_thinking")
        if any(
            v is not None
            for v in (
                req.lm_temperature,
                req.lm_guidance_scale,
                req.lm_top_k,
                req.lm_top_p,
                req.lm_repetition_penalty,
            )
        ):
            bad.append("lm_* 采样参数")
        if req.guidance_scale is not None:
            bad.append("guidance_scale")
        if req.top_k is not None:
            bad.append("top_k")
        if abs(float(req.temperature) - 1.0) > 1e-9:
            bad.append("temperature")
        if req.sampler_mode not in (None, "euler", "ab3"):
            bad.append(f"sampler_mode={req.sampler_mode}（仅支持 euler/ab3）")
        _reject_unsupported("ACE Music V1 Flash (GGUF)", bad)

    if is_ace_step:
        ts_raw = (req.timesignature or "").strip()
        if ts_raw and ts_raw.lower() != "auto" and ts_raw not in ("2", "3", "4", "6"):
            raise HTTPException(
                status_code=422,
                detail="ACE-Step 拍号仅支持 2/3/4/6（2/4、3/4、4/4、6/8）或留空自动。",
            )
        if req.complete_track_classes is not None and not isinstance(req.complete_track_classes, (str, list)):
            raise HTTPException(
                status_code=400,
                detail="complete_track_classes 必须为字符串或字符串数组。",
            )

    if is_yue2:
        bad = []
        if req.route != "text2music":
            bad.append(f"route={req.route}（音频编辑）")
        if (req.source_song_url or "").strip():
            bad.append("source_song_url")
        if (req.reference_voice_audio_url or "").strip():
            bad.append("reference_voice_audio_url")
        if (req.lora_path or "").strip() or req.lora_scale is not None:
            bad.append("lora_path/lora_scale")
        if req.generate_score:
            bad.append("generate_score（YuE2 请用 stop_after=abc 或 abc_score）")
        if (req.negative_prompt or "").strip():
            bad.append("negative_prompt")
        if (req.track_name or "").strip() or req.complete_track_classes is not None or (req.audio_codes or "").strip():
            bad.append("track_name/complete_track_classes/audio_codes（仅 ACE-Step）")
        if req.retake_seed is not None or (req.retake_variance is not None and req.retake_variance > 0):
            bad.append("retake_seed/retake_variance")
        if req.source_lyric_timings:
            bad.append("source_lyric_timings")
        if req.infinite_mode:
            bad.append("infinite_mode")
        if req.cover_noise_strength is not None:
            bad.append("cover_noise_strength")
        if any(v is not None for v in (req.repainting_start, req.repainting_end, req.repaint_mode, req.repaint_strength)):
            bad.append("repaint_* 参数")
        if abs(float(req.audio_cover_strength) - 0.85) > 1e-9:
            bad.append("audio_cover_strength")
        if req.shift is not None:
            bad.append("shift")
        if req.enable_thinking is not None:
            bad.append("enable_thinking")
        if req.sampler_mode is not None:
            bad.append(f"sampler_mode={req.sampler_mode}")
        if req.top_k is not None:
            bad.append("top_k")
        if abs(float(req.temperature) - 1.0) > 1e-9:
            bad.append("temperature")
        _reject_unsupported("YuE2 (GGUF)", bad)

    if is_ace_step:
        bad = []
        if req.generate_score:
            bad.append("generate_score（仅 ACE Music / YuE2）")
        if (req.abc_score or "").strip():
            bad.append("abc_score（仅 YuE2）")
        if req.cot is not None:
            bad.append("cot（仅 YuE2）")
        if req.stop_after is not None:
            bad.append("stop_after（仅 YuE2）")
        if (req.semantic_prefix or "").strip() or req.export_semantic or req.lyrics_guidance_scale is not None:
            bad.append("semantic_prefix/export_semantic/lyrics_guidance_scale（仅 YuE2）")
        if (req.ar_lora_path or "").strip() or (req.nar_lora_path or "").strip():
            bad.append("ar_lora_path/nar_lora_path（仅 YuE2）")
        _reject_unsupported("ACE-Step 1.5 (GGUF)", bad)

    resolved_yue_ar_lora = _resolve_safe_lora_path(req.ar_lora_path) if is_yue2 else None
    resolved_yue_nar_lora = _resolve_safe_lora_path(req.nar_lora_path) if is_yue2 else None

    yue_style_prompt = style_prompt
    if is_ace_music or is_yue2:
        check_lyrics = "" if req.instrumental else _lyrics_for_singing(lyrics)
        if is_ace_music:
            prompt_len = len(style_prompt) + len(check_lyrics or "")
            if prompt_len > 4096:
                raise HTTPException(
                    status_code=422,
                    detail=f"ACE Music 曲风描述与歌词合计为 {prompt_len} 字符，超过 4096 字符上限，请精简曲风标签或歌词。",
                )
        else:
            yue_bpm = req.bpm if req.bpm is not None else (
                int(round(req.bpm_float)) if req.bpm_float is not None and req.bpm_float > 0 else None
            )
            yue_style_prompt = _song_caption_for_engine(
                "yue2",
                style_prompt,
                bpm=yue_bpm,
                keyscale=req.keyscale or "",
                timesignature=req.timesignature or "",
            )
            prompt_len = len(yue_style_prompt) + len(check_lyrics or "")
            if prompt_len > 4096:
                raise HTTPException(
                    status_code=422,
                    detail=f"YuE2 曲风描述、编曲参数（BPM/调性/拍号）与歌词合计为 {prompt_len} 字符，超过 4096 字符上限，请精简曲风标签或歌词。",
                )

    if used_model == "heartmula" and req.instrumental:
        raise HTTPException(status_code=400, detail="HeartMuLa 3B 不支持纯音乐模式，请填写歌词或切换为 ACE-Step 1.5 / ACE Music / YuE2。")
    if not req.instrumental and not lyrics and not (
        is_yue2
        and (
            req.stop_after in ("abc", "semantic")
            or bool((req.abc_score or "").strip())
            or bool((req.semantic_prefix or "").strip())
        )
    ):
        raise HTTPException(status_code=400, detail="请填写歌词（或开启纯音乐模式）。")

    ref_src: Optional[Path] = None
    if req.reference_voice_audio_url and req.reference_voice_audio_url.strip():
        ref_src = resolve_local_audio(req.reference_voice_audio_url.strip())

    song_src: Optional[Path] = None
    if req.source_song_url and req.source_song_url.strip():
        song_src = resolve_local_audio(req.source_song_url.strip())

    if is_ace_step and req.route in ("cover", "cover-nofsq", "repaint", "extend", "extract", "lego", "complete") and song_src is None:
        raise HTTPException(status_code=400, detail=f"ACE-Step {req.route} 模式需要先选择或上传原曲音频。")
    if is_mulacover and song_src is None:
        raise HTTPException(status_code=400, detail="MuLaCover 改编需要先选择或上传参考歌曲音频。")

    def _run_song_sync() -> dict:
        uid = uuid.uuid4().hex[:6]
        ts = int(time.time())
        fname = f"song_{ts}_{uid}.wav"
        SONGS_DIR.mkdir(parents=True, exist_ok=True)
        out_wav = SONGS_DIR / fname
        tmp_ref: Optional[Path] = None
        tmp_src: Optional[Path] = None
        t0 = time.monotonic()
        # Always resolve a concrete seed so it can be echoed back, persisted in history and reused.
        used_seed = int(req.seed) if req.seed is not None else random.randint(0, 2147483646)
        variation_seed = req.retake_seed
        if is_ace_step and req.retake_variance and (variation_seed is None or variation_seed < 0):
            # audio.cpp otherwise mixes the base noise with itself.
            variation_seed = used_seed ^ 0x5A17C3D9
        try:
            if ref_src is not None and is_ace_step and not req.instrumental:
                tmp_ref = SONGS_DIR / f".song_ref_{uid}.wav"
                run_ffmpeg(
                    ["ffmpeg", "-y", "-i", str(ref_src), "-t", "30", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(tmp_ref)],
                    err_prefix="Failed to prepare song timbre reference audio",
                )
            elif ref_src is None and is_ace_step and req.route in ("repaint", "extend") and not req.instrumental and song_src is not None:
                # Auto-preserve original singer timbre during local repaint/extend by selecting
                # the densest vocal window outside the rewritten span (avoiding silent/instrumental gaps).
                src_dur = probe_duration(song_src) or 0.0
                rp_s = req.repainting_start
                rp_e = req.repainting_end if req.route == "repaint" else None
                ref_ss, ref_len = _pick_vocal_ref_window(src_dur, rp_s, rp_e, req.source_lyric_timings)
                tmp_ref = SONGS_DIR / f".song_ref_{uid}.wav"
                run_ffmpeg(
                    ["ffmpeg", "-y", "-ss", f"{ref_ss:.2f}", "-i", str(song_src), "-t", f"{ref_len:.2f}", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(tmp_ref)],
                    err_prefix="Failed to extract repaint timbre reference audio",
                )
            src_for_ace: Optional[Path] = None
            ace_route = req.route
            eff_rp_start = req.repainting_start
            eff_rp_end = req.repainting_end
            eff_rp_mode = req.repaint_mode
            eff_rp_strength = req.repaint_strength
            extend_seam_out: Optional[float] = None
            extend_target_out: Optional[float] = None
            if song_src is not None and is_ace_step and req.route == "extend":
                orig_dur = probe_duration(song_src) or 0.0
                if orig_dur >= 595.0:
                    raise HTTPException(status_code=400, detail="ACE-Step 续写上限为 10 分钟（原曲已接近上限，无法继续延长）。")
                raw_start = float(req.repainting_start) if req.repainting_start is not None else max(0.0, round(orig_dur - 5.0, 2))
                eff_rp_start = max(0.0, min(raw_start, max(0.0, orig_dur - 1.0)))
                target_dur = round(
                    min(600.0, max(eff_rp_start + 15.0, float(req.duration_sec if req.duration_sec > 0 else orig_dur + 90.0))),
                    2,
                )
                extend_seam_out = round(eff_rp_start, 2)
                extend_target_out = round(target_dur, 2)
                logger.info(
                    "[song/extend] model=%s orig=%.2fs seam=%.2fs target=%.2fs steps=%s cfg=%s lines=%d",
                    used_model,
                    orig_dur,
                    extend_seam_out,
                    extend_target_out,
                    req.num_inference_steps,
                    req.guidance_scale,
                    len([ln for ln in lyrics.splitlines() if ln.strip() and not ln.strip().startswith("[")]),
                )
                trim_at = round(min(orig_dur, eff_rp_start + 0.5), 2)
                fade_start = round(max(eff_rp_start, trim_at - 0.25), 2)
                fade_dur = round(max(0.0, trim_at - fade_start), 2)
                af_chain = f"atrim=0:{trim_at:.2f}"
                if fade_dur >= 0.05:
                    af_chain += f",afade=t=out:st={fade_start:.2f}:d={fade_dur:.2f}"
                af_chain += f",apad=whole_dur={target_dur:.2f}"
                tmp_src = SONGS_DIR / f".song_src_{uid}.wav"
                run_ffmpeg(
                    [
                        "ffmpeg",
                        "-y",
                        "-i",
                        str(song_src),
                        "-af",
                        af_chain,
                        "-t",
                        f"{target_dur:.2f}",
                        "-ar",
                        "48000",
                        "-ac",
                        "2",
                        "-c:a",
                        "pcm_s16le",
                        str(tmp_src),
                    ],
                    err_prefix="Failed to pad source song for extension",
                )
                src_for_ace = tmp_src
                ace_route = "repaint"
                eff_rp_end = target_dur
                eff_rp_mode = req.repaint_mode or "balanced"
                eff_rp_strength = req.repaint_strength if req.repaint_strength is not None else 0.65
            elif song_src is not None and is_ace_step and req.route in ("cover", "cover-nofsq", "repaint", "extract", "lego", "complete"):
                tmp_src = SONGS_DIR / f".song_src_{uid}.wav"
                run_ffmpeg(
                    ["ffmpeg", "-y", "-i", str(song_src), "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(tmp_src)],
                    err_prefix="Failed to prepare source song audio",
                )
                src_for_ace = tmp_src

            sing_lyrics = _lyrics_for_singing(lyrics)
            if req.route == "extend":
                sing_lyrics = _normalize_extend_lyrics_tags(sing_lyrics)
            semantic_out = ""
            if is_ace_step:
                ace_kwargs: Dict[str, Any] = {
                    "lyrics": sing_lyrics,
                    "style_prompt": style_prompt,
                    "duration_sec": extend_target_out or req.duration_sec,
                    "language": req.language,
                    "bpm": req.bpm,
                    "keyscale": req.keyscale,
                    "timesignature": req.timesignature,
                    "negative_prompt": req.negative_prompt,
                    "seed": used_seed,
                    "reference_audio_path": tmp_ref,
                    "route": ace_route,
                    "source_song_path": src_for_ace,
                    "cover_strength": req.audio_cover_strength,
                    "repainting_start": eff_rp_start,
                    "repainting_end": eff_rp_end,
                    "repaint_mode": eff_rp_mode,
                    "repaint_strength": eff_rp_strength,
                    "instrumental": req.instrumental,
                    "retake_seed": variation_seed,
                    "retake_variance": req.retake_variance,
                    "num_inference_steps": req.num_inference_steps,
                    "guidance_scale": req.guidance_scale,
                    "sampler_mode": req.sampler_mode,
                    "addon_id": used_model,
                    "shift": req.shift,
                    "enable_thinking": req.enable_thinking,
                    "lm_temperature": req.lm_temperature,
                    "lm_guidance_scale": req.lm_guidance_scale,
                    "lm_top_k": req.lm_top_k,
                    "lm_top_p": req.lm_top_p,
                    "lm_repetition_penalty": req.lm_repetition_penalty,
                    "cover_noise_strength": req.cover_noise_strength,
                    "lora_path": req.lora_path,
                    "lora_scale": req.lora_scale,
                }
                if (req.track_name or "").strip():
                    ace_kwargs["track_name"] = req.track_name.strip()
                if req.complete_track_classes is not None:
                    ace_kwargs["complete_track_classes"] = req.complete_track_classes
                if (req.audio_codes or "").strip():
                    ace_kwargs["audio_codes"] = req.audio_codes.strip()
                wav_bytes, sr = _call_with_supported_kwargs(addon_manager.generate_song_ace_step, **ace_kwargs)
            elif is_ace_music:
                ace_meta: Dict[str, Any] = {}
                ace_music_fallback_dur: Optional[float] = None
                if req.duration_sec > 0:
                    ace_music_dur = float(req.duration_sec)
                else:
                    # 加载前不探测能力：由生成器在模型加载完成后决定 natural_duration，
                    # 旧版二进制才使用这里的估算回退时长。
                    ace_music_dur = -1.0
                    est_dur = float(
                        _estimate_natural_song_duration_sec(
                            lyrics,
                            bpm=req.bpm,
                            instrumental=req.instrumental,
                            style_prompt=style_prompt,
                            max_dur_sec=600,
                        )
                    )
                    # Add headroom on legacy audio.cpp builds that treat duration_sec as a hard cutoff.
                    ace_music_fallback_dur = min(600.0, round(est_dur * 1.15, 2))
                _reset_ace_live_preview(active=True, job_id=uid)

                def _on_ace_music_chunk(_pcm: bytes, seconds: float) -> None:
                    pv_sec = _append_ace_live_preview(_pcm, seconds)
                    pct = min(92, 62 + int(max(0.0, pv_sec) / 600.0 * 30))
                    addon_manager._set_task_state(
                        active=True,
                        task_type="song",
                        model_id=used_model,
                        step=2,
                        total_steps=3,
                        percent=pct,
                        stage=f"2/3 · 正在谱曲并合成 48kHz 立体声… 已生成 {pv_sec:.0f}s",
                    )
                    if hasattr(addon_manager, "_task_lock") and hasattr(addon_manager, "_task_state"):
                        with addon_manager._task_lock:
                            addon_manager._task_state["preview_url"] = "/api/music/song/stream-preview"
                            addon_manager._task_state["preview_seconds"] = pv_sec

                try:
                    wav_bytes, sr = addon_manager.generate_song_ace_music(
                        lyrics=sing_lyrics,
                        style_prompt=style_prompt,
                        duration_sec=ace_music_dur,
                        fallback_duration_sec=ace_music_fallback_dur,
                        language=req.language or "auto",
                        instrumental=req.instrumental,
                        generate_score=req.generate_score,
                        loop_depth=req.loop_depth,
                        num_inference_steps=req.num_inference_steps if req.num_inference_steps is not None else 15,
                        sampler_mode=req.sampler_mode or "ab3",
                        seed=used_seed,
                        lora_path=req.lora_path,
                        lora_scale=req.lora_scale if req.lora_scale is not None else 1.0,
                        addon_id=used_model,
                        out_meta=ace_meta,
                        on_audio_chunk=_on_ace_music_chunk,
                        timeout=900,
                    )
                finally:
                    _reset_ace_live_preview(active=False)
                abc_score_out = str(ace_meta.get("abc_score") or "")
            elif is_yue2:
                yue_kwargs: Dict[str, Any] = {
                    "style": yue_style_prompt,
                    "lyrics": "" if req.instrumental else sing_lyrics,
                    "abc": (req.abc_score or "").strip(),
                    "cot": req.cot or "full",
                    "stop_after": req.stop_after or "audio",
                    "seed": used_seed,
                    "num_inference_steps": req.num_inference_steps,
                    "guidance_scale": req.guidance_scale,
                    "timeout": 900,
                }
                if (req.semantic_prefix or "").strip():
                    yue_kwargs["semantic_prefix"] = req.semantic_prefix.strip()
                if req.export_semantic:
                    yue_kwargs["export_semantic"] = True
                if req.lyrics_guidance_scale is not None:
                    yue_kwargs["lyrics_guidance_scale"] = req.lyrics_guidance_scale
                if resolved_yue_ar_lora:
                    yue_kwargs["ar_lora"] = resolved_yue_ar_lora
                    yue_kwargs["ar_lora_scale"] = float(req.ar_lora_scale)
                if resolved_yue_nar_lora:
                    yue_kwargs["nar_lora"] = resolved_yue_nar_lora
                    yue_kwargs["nar_lora_scale"] = float(req.nar_lora_scale)
                yue_out = _call_with_supported_kwargs(addon_manager.generate_song_yue2, **yue_kwargs)
                abc_score_out = str(yue_out.get("abc") or "")
                semantic_out = str(yue_out.get("semantic") or yue_out.get("semantic_tokens") or "")
                if (req.stop_after or "audio") in ("abc", "semantic"):
                    early_out: Dict[str, Any] = {
                        "ok": True,
                        "audio_url": "",
                        "abc_score": abc_score_out,
                        "model_id": used_model,
                        "route": "score" if (req.stop_after or "audio") == "abc" else "semantic",
                        "instrumental": bool(req.instrumental),
                        "duration": 0.0,
                        "sample_rate": 48000,
                        "elapsed_sec": round(time.monotonic() - t0, 2),
                        "seed": used_seed,
                    }
                    if semantic_out:
                        early_out["semantic"] = semantic_out
                    return early_out
                wav_bytes = yue_out["wav_bytes"]
                sr = int(yue_out.get("sample_rate") or 48000)
            elif is_mulacover:
                assert song_src is not None
                tmp_src = SONGS_DIR / f".song_src_{uid}.wav"
                run_ffmpeg(
                    ["ffmpeg", "-y", "-i", str(song_src), "-t", "300", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(tmp_src)],
                    err_prefix="Failed to prepare reference audio for MuLaCover",
                )
                eff_tags = style_prompt
                if req.instrumental and "instrumental" not in eff_tags.lower():
                    eff_tags = f"{eff_tags}; instrumental"
                eff_bpm = float(req.bpm_float) if req.bpm_float is not None else (float(req.bpm) if req.bpm is not None else 0.0)
                wav_bytes, sr = addon_manager.generate_cover_mulacover(
                    source_audio_path=tmp_src,
                    tags=eff_tags,
                    lyrics="" if req.instrumental else sing_lyrics,
                    bpm=eff_bpm,
                    duration_sec=180.0 if req.duration_sec <= 0 else req.duration_sec,
                    seed=used_seed,
                    num_inference_steps=req.num_inference_steps if req.num_inference_steps is not None else 10,
                    guidance_scale=req.guidance_scale if req.guidance_scale is not None else 1.5,
                    timeout=900,
                )
            else:
                hm_dur = 60.0 if req.duration_sec <= 0 else req.duration_sec
                wav_bytes, sr = addon_manager.generate_song_heartmula(
                    lyrics=sing_lyrics,
                    tags=style_prompt,
                    duration_sec=hm_dur,
                    seed=used_seed,
                    infinite_mode=req.infinite_mode,
                    temperature=req.temperature,
                    guidance_scale=req.guidance_scale if req.guidance_scale is not None else 1.5,
                    num_inference_steps=req.num_inference_steps if req.num_inference_steps is not None else 10,
                    top_k=req.top_k if req.top_k is not None else 50,
                    timeout=900,
                )
            out_wav.write_bytes(wav_bytes)
            from audio_mastering import detect_and_guard_song_tail, master_wav_soft_clip

            master_applied = None
            song_metrics = _measure_wav_loudness_metrics(out_wav, target_lufs=SONG_TARGET_LUFS)
            if song_metrics is not None:
                inp_i, _inp_tp = song_metrics
                song_gain_db = min(16.0, max(-12.0, SONG_TARGET_LUFS - inp_i))
                master_applied = master_wav_soft_clip(out_wav, gain_db=song_gain_db)
            if master_applied is None:
                normalize_wav_loudness(out_wav, target_lufs=SONG_TARGET_LUFS, limit_db=SONG_LIMIT_DB, deess=True)
            tail_truncated, tail_rms_db = detect_and_guard_song_tail(out_wav)
            _write_wav_metadata_inplace(
                out_wav,
                title=req.title,
                artist=req.meta_artist,
                album=req.meta_album,
                year=req.meta_year,
                genre=req.meta_genre,
                comment=req.meta_comment,
            )
            dur = probe_duration(out_wav) or (float(req.duration_sec) if req.duration_sec > 0 else 60.0)
            payload_out: dict = {
                "ok": True,
                "audio_url": f"/workspace_audio/songs/{fname}",
                "model_id": used_model,
                "route": "cover" if is_mulacover else (req.route if is_ace_step else "text2music"),
                "instrumental": bool(req.instrumental and (is_ace_step or is_ace_music or is_yue2 or is_mulacover)),
                "duration": round(dur, 3),
                "sample_rate": int(sr or 48000),
                "elapsed_sec": round(time.monotonic() - t0, 2),
                "seed": used_seed,
                "tail_truncated": bool(tail_truncated),
            }
            if is_ace_step and req.retake_variance:
                payload_out["retake_seed"] = variation_seed
            if tail_rms_db is not None:
                payload_out["tail_rms_db"] = tail_rms_db
            if (is_yue2 or is_ace_music) and abc_score_out:
                payload_out["abc_score"] = abc_score_out
            if is_yue2 and semantic_out:
                payload_out["semantic"] = semantic_out
            if extend_seam_out is not None and extend_target_out is not None:
                payload_out["extend_seam_sec"] = extend_seam_out
                payload_out["extend_target_sec"] = extend_target_out
            return payload_out
        except Exception:
            out_wav.unlink(missing_ok=True)
            raise
        finally:
            if tmp_ref is not None:
                tmp_ref.unlink(missing_ok=True)
            if tmp_src is not None:
                tmp_src.unlink(missing_ok=True)

    try:
        return await asyncio.to_thread(
            song_dispatch.run_audio_cpp, flash_native.worker, _addon_cancel_scoped(_run_song_sync, "song")
        )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        if "TASK_CANCELLED" in str(exc):
            raise HTTPException(status_code=499, detail="任务已取消") from exc
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Song generation error: {exc}") from exc


@app.get("/api/music/song/stream-preview")
def api_music_song_stream_preview():
    """Return a valid 48kHz stereo RIFF WAV wrapping the live accumulated ACE Music V1 Flash PCM buffer (or 204 if empty)."""
    with _ACE_PREVIEW_LOCK:
        pcm_path = _ace_preview_pcm_path()
        active = bool(_ACE_PREVIEW_STATE.get("active"))
        sr = int(_ACE_PREVIEW_STATE.get("sample_rate") or 48000)
        ch = int(_ACE_PREVIEW_STATE.get("channels") or 2)
        secs = float(_ACE_PREVIEW_STATE.get("seconds") or 0.0)
        raw_pcm = pcm_path.read_bytes() if pcm_path.is_file() else b""

    frame_bytes = max(2, ch * 2)
    valid_len = len(raw_pcm) - (len(raw_pcm) % frame_bytes)
    if valid_len <= 0:
        return Response(
            status_code=204,
            headers={
                "X-Sonora-Preview-Seconds": "0.00",
                "X-Sonora-Preview-Active": "1" if active else "0",
                "Cache-Control": "no-store",
            },
        )
    pcm_slice = raw_pcm[:valid_len]
    eff_secs = max(secs, valid_len / float(max(1, sr * frame_bytes)))
    wav_payload = _build_pcm_wav_header(valid_len, sr, ch, 16) + pcm_slice
    return Response(
        content=wav_payload,
        media_type="audio/wav",
        headers={
            "X-Sonora-Preview-Seconds": f"{eff_secs:.2f}",
            "X-Sonora-Preview-Active": "1" if active else "0",
            "Cache-Control": "no-store",
        },
    )


@app.post("/api/music/song/upload")
def api_music_song_upload(audio: UploadFile = File(...)):
    """Upload an external song audio file and normalize to 48kHz stereo WAV for lyric fixing."""
    raw_bytes = _read_upload_limited(audio)
    uid = uuid.uuid4().hex[:8]
    raw_tmp = SONGS_DIR / f".song_up_raw_{uid}.bin"
    try:
        raw_tmp.write_bytes(raw_bytes)
        return _prepare_song_audio(raw_tmp, Path(audio.filename or "").stem.strip())
    finally:
        raw_tmp.unlink(missing_ok=True)


def _prepare_song_audio(raw_tmp: Path, title: str):
    uid = uuid.uuid4().hex[:8]
    out_wav = SONGS_DIR / f"song_up_{int(time.time())}_{uid}.wav"
    try:
        run_ffmpeg(
            ["ffmpeg", "-y", "-i", str(raw_tmp), "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(out_wav)],
            err_prefix="Failed to prepare uploaded song audio",
        )
        dur = probe_duration(out_wav) or 0.0
        title = title or f"导入歌曲 {uid}"
        return {
            "ok": True,
            "audio_url": f"/workspace_audio/songs/{out_wav.name}",
            "duration": round(dur, 3),
            "title": title,
        }
    except HTTPException:
        out_wav.unlink(missing_ok=True)
        raise
    except Exception as exc:
        out_wav.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=f"音频解析失败：{exc}") from exc


def _get_cached_bs_roformer_stems(song_path: Path) -> Tuple[Path, Path]:
    """Separate (vocals, instrumental) preferring Mel-Band RoFormer over BS-RoFormer 2-stem, cached by fingerprint."""
    vocals_wav, inst_wav, _ = _get_cached_vocal_stems(song_path, allow_6stem=False)
    assert inst_wav is not None
    return vocals_wav, inst_wav


def _measure_pcm_rms(samples: array.array) -> float:
    if not samples:
        return 0.0
    sq = 0.0
    for s in samples:
        fs = float(s)
        sq += fs * fs
    return math.sqrt(sq / float(len(samples)))


def _splice_vocal_patch_pcm(
    orig_vocals: Path,
    patch_vocal: Path,
    seg_start: float,
    seg_end: float,
    out_vocals: Path,
    crossfade_ms: int = 55,
) -> Tuple[float, float]:
    """Splice patch_vocal into orig_vocals at [seg_start, seg_end] with valley cuts, RMS match & cosine crossfade."""
    sr = 44100
    ch = 2
    tmp_dir = Path(tempfile.mkdtemp(prefix="sonora_vpatch_"))
    try:
        orig_44k = tmp_dir / "orig_44k.wav"
        patch_44k = tmp_dir / "patch_44k.wav"
        patch_fit = tmp_dir / "patch_fit.wav"
        run_ffmpeg(
            ["ffmpeg", "-y", "-i", str(orig_vocals), "-ar", str(sr), "-ac", str(ch), "-c:a", "pcm_s16le", str(orig_44k)],
            err_prefix="Failed to normalize original vocals",
        )
        run_ffmpeg(
            ["ffmpeg", "-y", "-i", str(patch_vocal), "-ar", str(sr), "-ac", str(ch), "-c:a", "pcm_s16le", str(patch_44k)],
            err_prefix="Failed to normalize patch vocal",
        )

        with wave.open(str(orig_44k), "rb") as wf:
            orig_frames = wf.getnframes()
            orig_pcm = array.array("h")
            orig_pcm.frombytes(wf.readframes(orig_frames))

        orig_dur = orig_frames / float(sr)
        s_t = max(0.0, min(float(seg_start), max(0.0, orig_dur - 0.1)))
        e_t = max(s_t + 0.1, min(float(seg_end), orig_dur))
        s_cut = _find_silence_valley_cut(orig_44k, max(0.0, s_t - 0.10), min(orig_dur, s_t + 0.10), s_t)
        e_cut = _find_silence_valley_cut(orig_44k, max(s_cut + 0.1, e_t - 0.10), min(orig_dur, e_t + 0.10), e_t)
        if e_cut <= s_cut + 0.1:
            s_cut, e_cut = s_t, e_t

        start_frame = max(0, min(orig_frames - 1, int(round(s_cut * sr))))
        end_frame = max(start_frame + 1, min(orig_frames, int(round(e_cut * sr))))
        slot_frames = end_frame - start_frame
        slot_dur = slot_frames / float(sr)

        patch_dur = probe_duration(patch_44k) or slot_dur
        if abs(patch_dur - slot_dur) > 0.08 and patch_dur > 0.1 and slot_dur > 0.1:
            tempo = max(0.85, min(1.18, patch_dur / slot_dur))
            run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(patch_44k), "-af", f"atempo={tempo:.4f}", "-ar", str(sr), "-ac", str(ch), "-c:a", "pcm_s16le", str(patch_fit)],
                err_prefix="Failed to time-fit patch vocal",
            )
        else:
            shutil.copyfile(str(patch_44k), str(patch_fit))

        with wave.open(str(patch_fit), "rb") as wf:
            patch_pcm = array.array("h")
            patch_pcm.frombytes(wf.readframes(wf.getnframes()))

        slot_pcm = orig_pcm[start_frame * ch : end_frame * ch]
        orig_rms = _measure_pcm_rms(slot_pcm)
        patch_rms = _measure_pcm_rms(patch_pcm)
        gain = 1.0
        if orig_rms > 25.0 and patch_rms > 25.0:
            gain = max(0.45, min(2.2, orig_rms / patch_rms))

        target_len = slot_frames * ch
        fitted = array.array("h", [0]) * target_len
        copy_len = min(target_len, len(patch_pcm))
        for i in range(copy_len):
            val = int(round(float(patch_pcm[i]) * gain))
            fitted[i] = max(-32768, min(32767, val))

        xfade = min(int(round(sr * (crossfade_ms / 1000.0))), slot_frames // 4)
        out_pcm = array.array("h", orig_pcm)
        base_idx = start_frame * ch
        for f in range(slot_frames):
            alpha = 1.0
            if xfade > 0 and f < xfade:
                alpha = 0.5 * (1.0 - math.cos(math.pi * (f + 1) / float(xfade)))
            elif xfade > 0 and f >= slot_frames - xfade:
                rem = slot_frames - f
                alpha = 0.5 * (1.0 - math.cos(math.pi * rem / float(xfade)))
            for c in range(ch):
                idx = base_idx + f * ch + c
                p_idx = f * ch + c
                blended = int(round((1.0 - alpha) * float(orig_pcm[idx]) + alpha * float(fitted[p_idx])))
                out_pcm[idx] = max(-32768, min(32767, blended))

        with wave.open(str(out_vocals), "wb") as wf:
            wf.setnchannels(ch)
            wf.setsampwidth(2)
            wf.setframerate(sr)
            wf.writeframes(out_pcm.tobytes())
        return round(s_cut, 3), round(e_cut, 3)
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


class SongFixLyricsReq(BaseModel):
    source_song_url: str = Field(..., min_length=1, max_length=500)
    lyrics: str = Field(..., min_length=1, max_length=6000)
    target_line_text: str = Field(default="", max_length=600)
    start_sec: float = Field(..., ge=0.0, le=1800.0)
    end_sec: float = Field(..., gt=0.0, le=1800.0)
    mode: Literal["fast_repaint", "lock_accompaniment"] = "fast_repaint"
    style_prompt: str = Field(default="", max_length=1200)
    language: str = Field(default="zh", max_length=24)
    bpm: Optional[int] = Field(default=None, ge=30, le=300)
    keyscale: str = Field(default="", max_length=40)
    timesignature: str = Field(default="", max_length=20)
    reference_line_start_sec: Optional[float] = Field(default=None, ge=0.0, le=1800.0)
    reference_line_end_sec: Optional[float] = Field(default=None, ge=0.0, le=1800.0)
    reference_line_text: str = Field(default="", max_length=600)
    repaint_strength: float = Field(default=0.92, ge=0.0, le=1.0)
    seed: Optional[int] = Field(default=None, ge=0, le=2147483647)
    lyric_segments_json: str = Field(default="", max_length=120000)
    lyric_segments: Optional[List[Dict[str, Any]]] = None


@app.post("/api/music/song/fix-lyrics")
async def api_music_song_fix_lyrics(req: SongFixLyricsReq):
    """Line-level song lyric fix: fast ACE-Step repaint OR locked-backing BS-RoFormer + YingMusic/ACE-Step stem surgery."""
    song_src = resolve_local_audio(req.source_song_url.strip())
    dur = probe_duration(song_src) or 0.0
    if dur <= 0.2:
        raise HTTPException(status_code=400, detail="原曲音频时长过短或无法读取。")
    if req.end_sec <= req.start_sec + 0.15:
        raise HTTPException(status_code=400, detail="修复区间过短，请至少选择 0.2 秒以上的歌词片段。")
    explicit_lyric_segments = _parse_and_validate_lyric_segments(
        req.lyric_segments if req.lyric_segments is not None else req.lyric_segments_json
    )

    def _run_fix_sync() -> dict:
        uid = uuid.uuid4().hex[:6]
        ts = int(time.time())
        out_wav = SONGS_DIR / f"song_fix_{ts}_{uid}.wav"
        tmp_dir = Path(tempfile.mkdtemp(prefix=f"sonora_fix_{uid}_"))
        t0 = time.monotonic()
        addon_manager.reset_task_cancel_if_idle()

        def _check_cancelled() -> None:
            if addon_manager.is_task_cancelled():
                raise HTTPException(status_code=499, detail="任务已取消")

        try:
            seg_s = max(0.0, min(float(req.start_sec), max(0.0, dur - 0.2)))
            seg_e = max(seg_s + 0.2, min(float(req.end_sec), dur))
            rp_s = max(0.0, round(seg_s - 0.45, 2))
            rp_e = min(dur, round(seg_e + 0.45, 2))
            sing_lyrics = _lyrics_for_singing(req.lyrics.strip())
            style = req.style_prompt.strip() or "clean studio pop vocals, natural singing"

            def _extract_non_overlapping_ref(src: Path, out_ref: Path) -> Path:
                if dur - rp_e >= 12.0:
                    ref_ss = min(max(0.0, dur - 10.0), rp_e + 0.8)
                    ref_len = min(30.0, max(10.0, dur - ref_ss))
                elif rp_s >= 12.0:
                    ref_ss = max(0.0, rp_s - 30.8)
                    ref_len = min(30.0, max(10.0, rp_s - 0.5 - ref_ss))
                else:
                    ref_ss = min(20.0, max(0.0, dur - 30.0)) if dur > 35.0 else 0.0
                    ref_len = 30.0
                run_ffmpeg(
                    ["ffmpeg", "-y", "-ss", f"{ref_ss:.2f}", "-i", str(src), "-t", f"{ref_len:.2f}", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(out_ref)],
                    err_prefix="Failed to extract reference vocal audio",
                )
                return out_ref

            if req.mode == "fast_repaint":
                ace_addon = addon_manager.resolve_ace_step_addon()
                if not ace_addon:
                    raise HTTPException(status_code=400, detail="尚未安装 ACE-Step 1.5 模型，无法使用快速重唱。")
                tmp_src = tmp_dir / "src_48k.wav"
                tmp_ref = _extract_non_overlapping_ref(song_src, tmp_dir / "ref_48k.wav")
                run_ffmpeg(
                    ["ffmpeg", "-y", "-i", str(song_src), "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(tmp_src)],
                    err_prefix="Failed to prepare source song",
                )
                wav_bytes, sr = addon_manager.generate_song_ace_step(
                    lyrics=sing_lyrics,
                    style_prompt=style,
                    duration_sec=dur,
                    language=req.language,
                    bpm=req.bpm,
                    keyscale=req.keyscale,
                    timesignature=req.timesignature,
                    seed=req.seed,
                    reference_audio_path=tmp_ref,
                    route="repaint",
                    source_song_path=tmp_src,
                    repainting_start=rp_s,
                    repainting_end=rp_e,
                    repaint_mode="aggressive",
                    repaint_strength=req.repaint_strength,
                    addon_id=ace_addon,
                    timeout=900,
                )
                out_wav.write_bytes(wav_bytes)
                normalize_wav_loudness(out_wav, target_lufs=SONG_TARGET_LUFS, limit_db=SONG_LIMIT_DB, deess=True)
                return {
                    "ok": True,
                    "audio_url": f"/workspace_audio/songs/{out_wav.name}",
                    "duration": round(probe_duration(out_wav) or dur, 3),
                    "elapsed_sec": round(time.monotonic() - t0, 2),
                    "engine_used": f"{ace_addon}_repaint",
                    "model_id": ace_addon,
                    "engine_label_zh": "快速重唱 · ACE-Step",
                    "engine_label_en": "Fast Repaint · ACE-Step",
                    "accompaniment_locked": False,
                }

            # mode == "lock_accompaniment"
            if not (_addon_installed("mel_band_roformer") or addon_manager.is_bs_roformer_installed()):
                raise HTTPException(status_code=400, detail="锁定原伴奏需要 Mel-Band RoFormer 或 BS-RoFormer 分离模型。")

            orig_vocals, orig_inst = _get_cached_bs_roformer_stems(song_src)
            _check_cancelled()
            target_sing = _lyrics_for_singing(req.target_line_text.strip())
            ref_txt = _lyrics_for_display(req.reference_line_text.strip())
            has_latin = bool(re.search(r"[A-Za-z]", target_sing))
            has_espeak = bool(shutil.which("espeak-ng") or shutil.which("espeak") or _has_espeakng_loader())
            use_yingmusic = (
                (_addon_installed("yingmusic_singer_plus") or _addon_installed("yingmusic_singer_plus_f32"))
                and bool(target_sing)
                and bool(ref_txt)
                and req.reference_line_start_sec is not None
                and req.reference_line_end_sec is not None
                and (not has_latin or has_espeak)
            )

            patch_vocal_path = tmp_dir / "patch_vocal.wav"
            if use_yingmusic:
                seg_vocal = tmp_dir / "seg_vocal.wav"
                ref_vocal = tmp_dir / "ref_vocal.wav"
                run_ffmpeg(
                    ["ffmpeg", "-y", "-ss", f"{seg_s:.3f}", "-to", f"{seg_e:.3f}", "-i", str(orig_vocals), "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", str(seg_vocal)],
                    err_prefix="Failed to slice target vocal segment",
                )
                r_s = max(0.0, float(req.reference_line_start_sec or 0.0))
                r_e = min(dur, max(r_s + 1.5, float(req.reference_line_end_sec or (r_s + 6.0))))
                if r_e - r_s > 25.0:
                    r_e = r_s + 25.0
                run_ffmpeg(
                    ["ffmpeg", "-y", "-ss", f"{r_s:.3f}", "-to", f"{r_e:.3f}", "-i", str(orig_vocals), "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(ref_vocal)],
                    err_prefix="Failed to slice reference vocal segment",
                )
                win_dur = max(0.2, round(seg_e - seg_s, 4))
                if explicit_lyric_segments:
                    # Shift song-time segments into the sliced [seg_s, seg_e] window if they sit in song coordinates.
                    if seg_s > 0.5 and all(s["start_sec"] >= seg_s - 0.5 for s in explicit_lyric_segments):
                        ym_segments = _parse_and_validate_lyric_segments(
                            explicit_lyric_segments, offset_sec=seg_s, max_duration_sec=win_dur
                        )
                    else:
                        ym_segments = _parse_and_validate_lyric_segments(
                            explicit_lyric_segments, offset_sec=0.0, max_duration_sec=win_dur
                        )
                else:
                    # Automatically construct TranscriptAlignment segments from the aligned fix window.
                    target_lines = [ln.strip() for ln in re.split(r"[\r\n|]+", target_sing) if ln.strip()]
                    if len(target_lines) <= 1:
                        ym_segments = [{
                            "start_sec": 0.0,
                            "end_sec": win_dur,
                            "text": target_sing,
                            "line": target_sing,
                        }]
                    else:
                        weights = [max(1, len(ln)) for ln in target_lines]
                        tot_w = float(sum(weights))
                        cur = 0.0
                        ym_segments = []
                        for i_ln, (ln, w) in enumerate(zip(target_lines, weights)):
                            nxt = win_dur if i_ln == len(target_lines) - 1 else round(cur + win_dur * (w / tot_w), 4)
                            if nxt <= cur + 0.01:
                                nxt = min(win_dur, round(cur + 0.05, 4))
                            ym_segments.append({
                                "start_sec": round(cur, 4),
                                "end_sec": round(nxt, 4),
                                "text": ln,
                                "line": ln,
                            })
                            cur = nxt
                ym_res = _call_with_supported_kwargs(
                    addon_manager.singing_lyric_cover_yingmusic,
                    source_audio_path=seg_vocal,
                    target_voice_path=ref_vocal,
                    lyrics=target_sing,
                    reference_text=ref_txt,
                    preserve_accompaniment=False,
                    vocal_polish=False,
                    seed=req.seed,
                    lyric_segments=ym_segments,
                    ffmpeg_fn=run_ffmpeg,
                    timeout=900,
                )
                patch_vocal_path.write_bytes(ym_res["vocals_only_bytes"])
                _check_cancelled()
                engine_used = "yingmusic_stem_patch"
                label_zh = "锁定原伴奏 · YingMusic 干声精修"
                label_en = "Locked Backing · YingMusic Vocal Patch"
            else:
                ace_addon = addon_manager.resolve_ace_step_addon()
                if not ace_addon:
                    raise HTTPException(status_code=400, detail="请先安装 YingMusic-Singer+ 或 ACE-Step 1.5 模型以执行锁定原伴奏修复。")
                tmp_src = tmp_dir / "src_48k.wav"
                tmp_ref = _extract_non_overlapping_ref(song_src, tmp_dir / "ref_48k.wav")
                run_ffmpeg(
                    ["ffmpeg", "-y", "-i", str(song_src), "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(tmp_src)],
                    err_prefix="Failed to prepare source song",
                )
                wav_bytes, _ = addon_manager.generate_song_ace_step(
                    lyrics=sing_lyrics,
                    style_prompt=style,
                    duration_sec=dur,
                    language=req.language,
                    bpm=req.bpm,
                    keyscale=req.keyscale,
                    timesignature=req.timesignature,
                    seed=req.seed,
                    reference_audio_path=tmp_ref,
                    route="repaint",
                    source_song_path=tmp_src,
                    repainting_start=rp_s,
                    repainting_end=rp_e,
                    repaint_mode="aggressive",
                    repaint_strength=req.repaint_strength,
                    addon_id=ace_addon,
                    timeout=900,
                )
                _check_cancelled()
                repainted_mix = tmp_dir / "repainted_mix.wav"
                repainted_mix.write_bytes(wav_bytes)
                win_s = max(0.0, seg_s - 1.5)
                win_e = min(dur, seg_e + 1.5)
                win_mix = tmp_dir / "win_mix.wav"
                run_ffmpeg(
                    ["ffmpeg", "-y", "-ss", f"{win_s:.3f}", "-to", f"{win_e:.3f}", "-i", str(repainted_mix), "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", str(win_mix)],
                    err_prefix="Failed to slice repainted window",
                )
                win_vocals, _ = addon_manager.separate_vocals_locked(win_mix, out_dir=tmp_dir / "win_stems", ffmpeg_fn=run_ffmpeg, timeout=300)
                rel_s = max(0.0, seg_s - win_s)
                rel_e = max(rel_s + 0.1, seg_e - win_s)
                run_ffmpeg(
                    ["ffmpeg", "-y", "-ss", f"{rel_s:.3f}", "-to", f"{rel_e:.3f}", "-i", str(win_vocals), "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", str(patch_vocal_path)],
                    err_prefix="Failed to extract repainted vocal patch",
                )
                engine_used = f"{ace_addon}_stem_surgery"
                label_zh = "锁定原伴奏 · ACE-Step 干声微创"
                label_en = "Locked Backing · ACE-Step Stem Surgery"

            _check_cancelled()
            new_vocals = tmp_dir / "new_vocals.wav"
            addon_manager._set_task_state(
                active=True,
                task_type="fix_lyrics",
                model_id=engine_used,
                step=4,
                total_steps=4,
                percent=92,
                stage="正在缝合干声并混回原伴奏…",
            )
            _splice_vocal_patch_pcm(orig_vocals, patch_vocal_path, seg_s, seg_e, new_vocals)
            run_ffmpeg(
                [
                    "ffmpeg", "-y",
                    "-i", str(new_vocals),
                    "-i", str(orig_inst),
                    "-filter_complex", "amix=inputs=2:duration=longest:normalize=0,alimiter=limit=-1.2dB:attack=5:release=50:level=false",
                    "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le",
                    str(out_wav),
                ],
                err_prefix="Failed to remix patched vocals with original backing",
            )
            normalize_wav_loudness(out_wav, target_lufs=SONG_TARGET_LUFS, limit_db=SONG_LIMIT_DB, deess=True)
            return {
                "ok": True,
                "audio_url": f"/workspace_audio/songs/{out_wav.name}",
                "duration": round(probe_duration(out_wav) or dur, 3),
                "elapsed_sec": round(time.monotonic() - t0, 2),
                "engine_used": engine_used,
                "engine_label_zh": label_zh,
                "engine_label_en": label_en,
                "accompaniment_locked": True,
            }
        except HTTPException:
            out_wav.unlink(missing_ok=True)
            raise
        except Exception:
            out_wav.unlink(missing_ok=True)
            raise
        finally:
            if not addon_manager.is_busy():
                addon_manager._clear_task_state()
            shutil.rmtree(tmp_dir, ignore_errors=True)

    try:
        # Heavy GGUF/SVC work shares song admission so it never co-loads beside a Native render.
        return await asyncio.to_thread(
            song_dispatch.run_audio_cpp,
            flash_native.worker,
            _addon_cancel_scoped(_run_fix_sync, "song", "separate", "cover"),
        )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        if "TASK_CANCELLED" in str(exc) or addon_manager.is_task_cancelled():
            raise HTTPException(status_code=499, detail="任务已取消") from exc
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        if "TASK_CANCELLED" in str(exc) or addon_manager.is_task_cancelled():
            raise HTTPException(status_code=499, detail="任务已取消") from exc
        raise HTTPException(status_code=500, detail=f"Song lyric fix error: {exc}") from exc


def _parse_bool_form(val: str, default: bool = True) -> bool:
    s = (val or "").strip().lower()
    if not s:
        return default
    return s in ("1", "true", "yes", "on")


_VEVO2_ALLOWED_ROUTES = frozenset({
    "style_preserved_svc",
    "style_converted_svc",
    "singing_style_conversion",
    "humming_to_singing",
    "instrument_to_singing",
    "editing",
    "text_to_singing",
    "svs",
})


@app.post("/api/music/cover")
async def api_music_cover(
    source_audio: Optional[UploadFile] = File(None),
    source_audio_url: str = Form(""),
    target_voice_audio_url: str = Form(""),
    target_voice_id: str = Form(""),
    mode: str = Form("svc"),
    engine: str = Form(""),
    style_ref_url: str = Form(""),
    style_ref_audio: Optional[UploadFile] = File(None),
    prosody_ref_url: str = Form(""),
    prosody_ref_audio: Optional[UploadFile] = File(None),
    style_ref_text: str = Form(""),
    vevo2_route: str = Form("singing_style_conversion"),
    use_prosody_code: str = Form("true"),
    source_shift_steps: int = Form(0),
    lyrics: str = Form(""),
    reference_text: str = Form(""),
    lyric_alignment: str = Form("sentence_level"),
    lyric_segments_json: str = Form(""),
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
    """AI Singing Cover powered by audio.cpp v0.9.9 (SoulX-Singer SVC, YingMusic-Singer+, Vevo2, or SeedVC + Mel-Band/BS-RoFormer)."""
    source_audio = _unwrap_form(source_audio, None)
    style_ref_audio = _unwrap_form(style_ref_audio, None)
    prosody_ref_audio = _unwrap_form(prosody_ref_audio, None)
    prosody_ref_url = str(_unwrap_form(prosody_ref_url, "") or "")
    style_ref_text = str(_unwrap_form(style_ref_text, "") or "")
    lyric_segments_json = str(_unwrap_form(lyric_segments_json, "") or "")
    parsed_lyric_segments = _parse_and_validate_lyric_segments(lyric_segments_json)
    eff_mode = (mode or "svc").strip().lower()
    if eff_mode not in ("svc", "lyric_cover"):
        raise HTTPException(status_code=400, detail=f"不支持的翻唱模式：{eff_mode}（仅支持 svc 或 lyric_cover）。")

    eff_engine = (engine or "").strip().lower()
    if eff_engine not in ("", "auto", "soulx_singer_svc", "soulx_singer_svc_f16", "yingmusic_singer_plus", "yingmusic_singer_plus_f32", "vevo2", "seed_vc"):
        raise HTTPException(
            status_code=400,
            detail=f"不支持的翻唱引擎：{eff_engine}（支持 soulx_singer_svc / yingmusic_singer_plus / vevo2 / seed_vc）。",
        )

    eff_vevo2_route = (vevo2_route or "singing_style_conversion").strip().lower()
    if eff_engine == "vevo2":
        if not _addon_installed("vevo2"):
            raise HTTPException(
                status_code=400,
                detail="尚未安装 Vevo2 风格翻唱模型，请前往「引擎与设置 → 引擎与模型」下载安装。",
            )
        if not hasattr(addon_manager, "run_vevo2_singing"):
            raise HTTPException(status_code=503, detail="当前 addon 引擎暂不支持 Vevo2 翻唱。")
        if eff_vevo2_route not in _VEVO2_ALLOWED_ROUTES:
            raise HTTPException(status_code=400, detail=f"不支持的 Vevo2 路由：{eff_vevo2_route}。")
    elif eff_engine == "seed_vc":
        if not _addon_installed("seed_vc"):
            raise HTTPException(
                status_code=400,
                detail="尚未安装 SeedVC 44.1kHz 翻唱模型，请前往「引擎与设置 → 引擎与模型」下载安装。",
            )
        if not hasattr(addon_manager, "run_seed_vc_svc"):
            raise HTTPException(status_code=503, detail="当前 addon 引擎暂不支持 SeedVC 翻唱。")
    elif eff_mode == "svc":
        if not (_addon_installed("soulx_singer_svc") or _addon_installed("soulx_singer_svc_f16")):
            raise HTTPException(
                status_code=400,
                detail="尚未安装 SoulX-Singer AI 翻唱模型（含 BS-RoFormer 伴奏分离），请前往「引擎与设置 → 引擎与模型」下载安装。",
            )
    else:
        if not (_addon_installed("yingmusic_singer_plus") or _addon_installed("yingmusic_singer_plus_f32")):
            raise HTTPException(
                status_code=400,
                detail="尚未安装 YingMusic-Singer+ 改词翻唱模型（含 BS-RoFormer 伴奏分离），请前往「引擎与设置 → 引擎与模型」下载安装。",
            )
        if not (lyrics or "").strip():
            raise HTTPException(status_code=400, detail="改词填词模式需要填写新歌词。")
        if not (reference_text or "").strip():
            raise HTTPException(status_code=400, detail="改词填词模式需要提供目标声优参考音频的对应文本。")

    if pitch_shift < -24 or pitch_shift > 24:
        raise HTTPException(status_code=400, detail="变调微调 pitch_shift 需在 -24 到 24 半音之间。")
    if source_shift_steps < -24 or source_shift_steps > 24:
        raise HTTPException(status_code=400, detail="音高偏移 source_shift_steps 需在 -24 到 24 半音之间。")
    if vocal_gain_db < -9.0 or vocal_gain_db > 9.0:
        raise HTTPException(status_code=400, detail="人声混音增益 vocal_gain_db 需在 -9 到 9 dB 之间。")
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
    use_prosody = _parse_bool_form(use_prosody_code, default=True)

    uid = uuid.uuid4().hex[:8]
    uploaded_bytes: Optional[bytes] = None
    style_ref_bytes: Optional[bytes] = None
    style_ref_path_existing: Optional[Path] = None
    prosody_ref_bytes: Optional[bytes] = None
    prosody_ref_path_existing: Optional[Path] = None
    src_url_clean = (source_audio_url or "").strip()
    existing_src_path: Optional[Path] = None
    if source_audio is not None:
        uploaded_bytes = await asyncio.to_thread(_read_upload_limited, source_audio)
    elif src_url_clean:
        existing_src_path = resolve_local_audio(src_url_clean)
    else:
        raise HTTPException(status_code=400, detail="请上传原曲音频（source_audio）或提供 source_audio_url。")

    if style_ref_audio is not None:
        style_ref_bytes = await asyncio.to_thread(_read_upload_limited, style_ref_audio)
    elif (style_ref_url or "").strip():
        style_ref_path_existing = resolve_local_audio(style_ref_url.strip())

    if prosody_ref_audio is not None:
        prosody_ref_bytes = await asyncio.to_thread(_read_upload_limited, prosody_ref_audio)
    elif (prosody_ref_url or "").strip():
        prosody_ref_path_existing = resolve_local_audio(prosody_ref_url.strip())

    def _run_cover_sync() -> dict:
        t0 = time.monotonic()
        raw_tmp: Optional[Path] = None
        style_raw_tmp: Optional[Path] = None
        style_wav_tmp: Optional[Path] = None
        prosody_raw_tmp: Optional[Path] = None
        prosody_wav_tmp: Optional[Path] = None
        sliced_clip: Optional[Path] = None
        persisted_src_wav = COVERS_DIR / f"cover_src_{uid}.wav"
        COVERS_DIR.mkdir(parents=True, exist_ok=True)
        out_mix_wav = COVERS_DIR / f"cover_{uid}.wav"
        out_vocals_wav = COVERS_DIR / f"cover_vocals_{uid}.wav"
        inst_wav: Optional[Path] = None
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

            resolved_style_ref: Optional[Path] = style_ref_path_existing
            if style_ref_bytes is not None:
                style_raw_tmp = COVERS_DIR / f".cover_style_raw_{uid}.bin"
                style_wav_tmp = COVERS_DIR / f".cover_style_{uid}.wav"
                style_raw_tmp.write_bytes(style_ref_bytes)
                run_ffmpeg(
                    ["ffmpeg", "-y", "-i", str(style_raw_tmp), "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(style_wav_tmp)],
                    err_prefix="Failed to prepare Vevo2 style reference audio",
                )
                resolved_style_ref = style_wav_tmp

            resolved_prosody_ref: Optional[Path] = prosody_ref_path_existing
            if prosody_ref_bytes is not None:
                prosody_raw_tmp = COVERS_DIR / f".cover_prosody_raw_{uid}.bin"
                prosody_wav_tmp = COVERS_DIR / f".cover_prosody_{uid}.wav"
                prosody_raw_tmp.write_bytes(prosody_ref_bytes)
                run_ffmpeg(
                    ["ffmpeg", "-y", "-i", str(prosody_raw_tmp), "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(prosody_wav_tmp)],
                    err_prefix="Failed to prepare Vevo2 prosody reference audio",
                )
                resolved_prosody_ref = prosody_wav_tmp

            effective_lyric_segments = parsed_lyric_segments
            # Optional waveform chorus/range slice before vocal sep & SVC (saves 35s+ pure intro compute)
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
                    if effective_lyric_segments:
                        effective_lyric_segments = _parse_and_validate_lyric_segments(
                            effective_lyric_segments, offset_sec=s_t, max_duration_sec=max(0.5, e_t - s_t)
                        )

            used_engine = eff_engine or ("yingmusic_singer_plus" if eff_mode == "lyric_cover" else "soulx_singer_svc")

            if eff_engine in ("vevo2", "seed_vc"):
                separated = False
                src_vocals = src_for_svc
                sep_inst_path: Optional[Path] = None
                if preserve_acc and _select_installed_vocal_separator(allow_6stem=False) is not None:
                    v_stem, i_stem, _ = _get_cached_vocal_stems(src_for_svc, allow_6stem=False)
                    src_vocals = v_stem
                    sep_inst_path = i_stem
                    separated = True

                if eff_engine == "vevo2":
                    vevo2_kwargs: Dict[str, Any] = {
                        "source_audio_path": src_vocals,
                        "target_voice_path": ref_src,
                        "style_ref_path": resolved_style_ref,
                        "route": eff_vevo2_route,
                        "target_text": lyrics.strip(),
                        "use_prosody_code": use_prosody,
                        "use_pitch_shift": auto_pitch,
                        "source_shift_steps": source_shift_steps,
                        "num_inference_steps": num_steps,
                        "seed": parsed_seed,
                        "timeout": 900,
                    }
                    if resolved_prosody_ref is not None:
                        vevo2_kwargs["prosody_ref"] = resolved_prosody_ref
                    if style_ref_text.strip():
                        vevo2_kwargs["style_ref_text"] = style_ref_text.strip()
                    vocals_bytes = _call_with_supported_kwargs(addon_manager.run_vevo2_singing, **vevo2_kwargs)
                else:
                    vocals_bytes = _call_with_supported_kwargs(
                        addon_manager.run_seed_vc_svc,
                        source_audio_path=src_vocals,
                        target_voice_path=ref_src,
                        pitch_shift=pitch_shift,
                        auto_pitch_shift=auto_pitch,
                        num_inference_steps=num_steps,
                        seed=parsed_seed,
                        timeout=900,
                    )

                out_vocals_wav.write_bytes(vocals_bytes)
                inst_url: Optional[str] = None
                if separated and sep_inst_path is not None and sep_inst_path.is_file():
                    inst_wav = COVERS_DIR / f"inst_{int(time.time())}_{uid}.wav"
                    shutil.copyfile(str(sep_inst_path), str(inst_wav))
                    inst_url = f"/workspace_audio/covers/{inst_wav.name}"
                    fc = addon_manager.build_cover_mix_filter(vocal_gain_db, vocal_polish=use_polish)
                    run_ffmpeg(
                        [
                            "ffmpeg", "-y",
                            "-i", str(out_vocals_wav),
                            "-i", str(inst_wav),
                            "-filter_complex", fc,
                            "-map", "[out]",
                            "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le",
                            str(out_mix_wav),
                        ],
                        err_prefix=f"Failed to remix {eff_engine} cover with accompaniment",
                    )
                else:
                    shutil.copyfile(str(out_vocals_wav), str(out_mix_wav))
                normalize_wav_loudness(out_mix_wav, target_lufs=SONG_TARGET_LUFS, limit_db=SONG_LIMIT_DB, deess=True)
                dur = probe_duration(out_mix_wav)
                out_payload: Dict[str, Any] = {
                    "ok": True,
                    "mode": eff_mode,
                    "engine": used_engine,
                    "audio_url": f"/workspace_audio/covers/{out_mix_wav.name}",
                    "vocals_only_url": f"/workspace_audio/covers/{out_vocals_wav.name}",
                    "instrumental_url": inst_url,
                    "source_audio_url": returned_src_url,
                    "separated": separated,
                    "applied_pitch_shift": int(source_shift_steps if eff_engine == "vevo2" else pitch_shift),
                    "accompaniment_pitch_shifted": False,
                    "vocal_polish": bool(use_polish),
                    "duration": round(dur, 3),
                    "elapsed_sec": round(time.monotonic() - t0, 2),
                    "target_voice_id": (target_voice_id or "").strip() or ref_label,
                }
                if eff_engine == "vevo2":
                    out_payload["vevo2_route"] = eff_vevo2_route
                return out_payload

            if eff_mode == "lyric_cover":
                ym_cover_kwargs: Dict[str, Any] = {
                    "source_audio_path": src_for_svc,
                    "target_voice_path": ref_src,
                    "lyrics": lyrics,
                    "reference_text": reference_text,
                    "lyric_alignment": lyric_alignment,
                    "preserve_accompaniment": preserve_acc,
                    "vocal_gain_db": vocal_gain_db,
                    "num_inference_steps": num_steps,
                    "guidance_scale": guidance_scale,
                    "seed": parsed_seed,
                    "vocal_polish": use_polish,
                    "ffmpeg_fn": run_ffmpeg,
                    "timeout": 900,
                }
                if effective_lyric_segments:
                    ym_cover_kwargs["lyric_segments"] = effective_lyric_segments
                res = _call_with_supported_kwargs(addon_manager.singing_lyric_cover_yingmusic, **ym_cover_kwargs)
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
                    timeout=900,
                )
            out_mix_wav.write_bytes(res["mixed_bytes"])
            normalize_wav_loudness(out_mix_wav, target_lufs=SONG_TARGET_LUFS, limit_db=SONG_LIMIT_DB, deess=True)
            out_vocals_wav.write_bytes(res["vocals_only_bytes"])
            inst_url = None
            inst_bytes = res.get("instrumental_bytes")
            if inst_bytes:
                inst_wav = COVERS_DIR / f"inst_{int(time.time())}_{uid}.wav"
                inst_wav.write_bytes(inst_bytes)
                inst_url = f"/workspace_audio/covers/{inst_wav.name}"
            dur = probe_duration(out_mix_wav)
            return {
                "ok": True,
                "mode": eff_mode,
                "engine": used_engine,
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
            if inst_wav is not None:
                inst_wav.unlink(missing_ok=True)
            if sliced_clip is not None:
                sliced_clip.unlink(missing_ok=True)
            if uploaded_bytes is not None:
                persisted_src_wav.unlink(missing_ok=True)
            raise
        finally:
            for tmp_p in (raw_tmp, style_raw_tmp, style_wav_tmp, prosody_raw_tmp, prosody_wav_tmp):
                if tmp_p is not None:
                    tmp_p.unlink(missing_ok=True)

    try:
        return await asyncio.to_thread(
            song_dispatch.run_audio_cpp,
            flash_native.worker,
            _addon_cancel_scoped(_run_cover_sync, "cover", "separate"),
        )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        if "TASK_CANCELLED" in str(exc):
            raise HTTPException(status_code=499, detail="任务已取消") from exc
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
    COVERS_DIR.mkdir(parents=True, exist_ok=True)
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
        normalize_wav_loudness(out_wav, target_lufs=SONG_TARGET_LUFS, limit_db=SONG_LIMIT_DB, deess=True)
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
                "-af", f"volume={gain_db:.2f}dB,alimiter=limit=-1.2dB:attack=5:release=50:level=false",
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


_SEED_VC_SPEECH_ROUTES = frozenset({"v2_vc", "v1_whisper_bigvgan_vc", "v1_xlsr_hift_vc"})
_VEVO2_SPEECH_ROUTES = frozenset({"style_preserved_vc", "style_converted_vc", "editing"})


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
    engine: str = Form("cosyvoice3"),
    vc_route: str = Form(""),
    voice_anonymization: bool = Form(False),
    intelligibility_guidance_scale: float = Form(0.7),
    similarity_guidance_scale: float = Form(0.7),
    auto_f0_adjust: bool = Form(False),
    semitone_shift: int = Form(0),
    prosody_ref_url: str = Form(""),
    prosody_ref_audio: Optional[UploadFile] = File(None),
    style_ref_url: str = Form(""),
    style_ref_audio: Optional[UploadFile] = File(None),
    target_text: str = Form(""),
    style_ref_text: str = Form(""),
    use_prosody_code: Optional[bool] = Form(None),
    use_pitch_shift: Optional[bool] = Form(None),
    denoise_engine: str = Form("voice_isolator"),
    lora_path: str = Form(""),
    lora_scale: float = Form(1.0),
):
    """Speech-to-Speech Voice Conversion powered by CosyVoice3, SeedVC, or Vevo2."""
    source_audio = _unwrap_form(source_audio, None)
    prosody_ref_audio = _unwrap_form(prosody_ref_audio, None)
    style_ref_audio = _unwrap_form(style_ref_audio, None)
    eff_engine = str(_unwrap_form(engine, "cosyvoice3") or "cosyvoice3").strip().lower()
    if eff_engine in ("cosyvoice3_vc", "cosyvoice3-vc"):
        eff_engine = "cosyvoice3"
    if eff_engine not in ("cosyvoice3", "seed_vc", "vevo2"):
        raise HTTPException(
            status_code=400,
            detail=f"不支持的换声引擎：{eff_engine}（仅支持 cosyvoice3 / seed_vc / vevo2）。",
        )
    eff_vc_route = str(_unwrap_form(vc_route, "") or "").strip().lower()
    eff_anon = bool(_unwrap_form(voice_anonymization, False))
    eff_intel_cfg = float(_unwrap_form(intelligibility_guidance_scale, 0.7))
    eff_sim_cfg = float(_unwrap_form(similarity_guidance_scale, 0.7))
    eff_auto_f0 = bool(_unwrap_form(auto_f0_adjust, False))
    eff_semitone = int(_unwrap_form(semitone_shift, 0))
    eff_prosody_ref_url = str(_unwrap_form(prosody_ref_url, "") or "").strip()
    eff_style_ref_url = str(_unwrap_form(style_ref_url, "") or "").strip()
    eff_target_text = str(_unwrap_form(target_text, "") or "").strip()
    eff_style_ref_text = str(_unwrap_form(style_ref_text, "") or "").strip()
    eff_use_prosody = _unwrap_form(use_prosody_code, None)
    eff_use_pitch = _unwrap_form(use_pitch_shift, None)
    eff_denoise = str(_unwrap_form(denoise_engine, "voice_isolator") or "voice_isolator").strip().lower()
    eff_lora_raw = str(_unwrap_form(lora_path, "") or "").strip()
    eff_lora_scale = float(_unwrap_form(lora_scale, 1.0))

    if eff_denoise not in _ALLOWED_PRECLEAN_ENGINES:
        raise HTTPException(
            status_code=400,
            detail=f"不支持的预清理降噪引擎：{eff_denoise}（支持 voice_isolator / mossformer2_se_48k / mossformer2_sr_48k）。",
        )
    if not math.isfinite(eff_lora_scale) or not (0.0 < eff_lora_scale <= 2.0):
        raise HTTPException(status_code=400, detail="lora_scale 必须在 (0, 2.0] 范围内。")
    resolved_lora = _resolve_safe_lora_path(eff_lora_raw)

    if eff_engine == "cosyvoice3":
        if not addon_manager.is_installed("cosyvoice3_vc"):
            raise HTTPException(
                status_code=400,
                detail="尚未安装 CosyVoice3 原声换音色模型，请前往「引擎与设置 → 引擎与模型」下载安装。",
            )
        if speed < 0.5 or speed > 2.0:
            raise HTTPException(status_code=400, detail="语速倍率 speed 需在 0.5 到 2.0 之间。")
        if num_inference_steps < 1 or num_inference_steps > 30:
            raise HTTPException(status_code=400, detail="精修步数 num_inference_steps 需在 1 到 30 之间。")
    elif eff_engine == "seed_vc":
        if not _addon_installed("seed_vc"):
            raise HTTPException(
                status_code=400,
                detail="尚未安装 SeedVC 44.1kHz 换声模型，请前往「引擎与设置 → 引擎与模型」下载安装。",
            )
        if not hasattr(addon_manager, "run_seed_vc_vc"):
            raise HTTPException(status_code=503, detail="当前 addon 引擎暂不支持 SeedVC 语音换声。")
        eff_vc_route = eff_vc_route or "v2_vc"
        if eff_vc_route not in _SEED_VC_SPEECH_ROUTES:
            raise HTTPException(
                status_code=400,
                detail=f"不支持的 SeedVC 路由：{eff_vc_route}（支持 v2_vc / v1_whisper_bigvgan_vc / v1_xlsr_hift_vc）。",
            )
        if num_inference_steps < 1 or num_inference_steps > 64:
            raise HTTPException(status_code=400, detail="SeedVC 推理步数 num_inference_steps 需在 1 到 64 之间。")
        if eff_semitone < -24 or eff_semitone > 24:
            raise HTTPException(status_code=400, detail="semitone_shift 需在 -24 到 24 半音之间。")
    else:
        if not _addon_installed("vevo2"):
            raise HTTPException(
                status_code=400,
                detail="尚未安装 Vevo2 风格换声模型，请前往「引擎与设置 → 引擎与模型」下载安装。",
            )
        if not hasattr(addon_manager, "run_vevo2_vc"):
            raise HTTPException(status_code=503, detail="当前 addon 引擎暂不支持 Vevo2 语音换声。")
        eff_vc_route = eff_vc_route or "style_preserved_vc"
        if eff_vc_route not in _VEVO2_SPEECH_ROUTES:
            raise HTTPException(
                status_code=400,
                detail=f"不支持的 Vevo2 换声路由：{eff_vc_route}（支持 style_preserved_vc / style_converted_vc / editing）。",
            )
        if num_inference_steps < 1 or num_inference_steps > 64:
            raise HTTPException(status_code=400, detail="Vevo2 推理步数 num_inference_steps 需在 1 到 64 之间。")
        if eff_semitone < -24 or eff_semitone > 24:
            raise HTTPException(status_code=400, detail="semitone_shift 需在 -24 到 24 半音之间。")

    parsed_seed: Optional[int] = None
    if seed is not None and str(seed).strip():
        try:
            parsed_seed = int(str(seed).strip())
            if parsed_seed < 0 or parsed_seed > 2147483647:
                raise ValueError("out of range")
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="随机种子 seed 格式无效。") from exc

    do_preclean = _parse_bool_form(preclean, default=False)
    allow_optional_target = (
        (eff_engine == "seed_vc" and eff_anon and eff_vc_route == "v2_vc")
        or (eff_engine == "vevo2" and eff_vc_route == "editing")
    )
    ref_src: Optional[Path] = None
    ref_label = ""
    if (target_voice_audio_url or "").strip() or (target_voice_id or "").strip() or not allow_optional_target:
        ref_src, ref_label = _resolve_vc_target_audio(target_voice_audio_url, target_voice_id)

    prosody_ref_existing = resolve_local_audio(eff_prosody_ref_url) if eff_prosody_ref_url else None
    style_ref_existing = resolve_local_audio(eff_style_ref_url) if eff_style_ref_url else None

    uid = uuid.uuid4().hex[:8]
    raw_src_tmp: Optional[Path] = None
    persisted_src_wav: Optional[Path] = None
    prep_sr = 44100 if eff_engine == "seed_vc" else 24000
    src_prep = TAKES_DIR / f".vc_src_{uid}.wav"
    src_clean_tmp = TAKES_DIR / f".vc_clean_{uid}.wav"
    src_48k_tmp = TAKES_DIR / f".vc_48k_{uid}.wav"
    ref_prep: Optional[Path] = TAKES_DIR / f".vc_ref_{uid}.wav" if ref_src is not None else None
    prosody_raw_tmp: Optional[Path] = None
    prosody_wav_tmp: Optional[Path] = None
    style_raw_tmp: Optional[Path] = None
    style_wav_tmp: Optional[Path] = None
    out_wav = TAKES_DIR / f"vc_{uid}.wav"
    src_label = (source_audio_url or "").strip()
    returned_src_url = src_label
    t0 = time.monotonic()
    try:
        if source_audio is not None:
            raw_src_tmp = TAKES_DIR / f".vc_raw_{uid}.bin"
            _stream_upload_to_file(source_audio, raw_src_tmp, max_bytes=MAX_UPLOAD_VIDEO_BYTES)
            src_in = raw_src_tmp
            persisted_src_wav = VC_DIR / f"vc_src_{uid}.wav"
            VC_DIR.mkdir(parents=True, exist_ok=True)
            src_prep = persisted_src_wav
            returned_src_url = f"/workspace_audio/vc/{persisted_src_wav.name}"
        elif src_label:
            src_in = resolve_local_audio(src_label)
        else:
            raise HTTPException(status_code=400, detail="请上传原音频文件（source_audio）或提供 source_audio_url。")

        run_ffmpeg(
            ["ffmpeg", "-y", "-i", str(src_in), "-ar", str(prep_sr), "-ac", "1", "-c:a", "pcm_s16le", str(src_prep)],
            err_prefix="Failed to prepare VC source audio",
        )
        vc_input = src_prep
        used_denoise_engine = ""
        if do_preclean:
            cleaned_base = src_prep
            if eff_denoise in ("mossformer2_se_48k", "mossformer2_sr_48k"):
                is_sr = eff_denoise == "mossformer2_sr_48k"
                if not _addon_installed(eff_denoise) or not hasattr(addon_manager, "run_mossformer2_enhance"):
                    label = "MossFormer2 SR 48K 超分修复" if is_sr else "MossFormer2 SE 48K 降噪去混响"
                    raise HTTPException(
                        status_code=400,
                        detail=f"尚未安装 {label}模型，请前往「引擎与设置 → 引擎与模型」下载安装。",
                    )
                run_ffmpeg(
                    ["ffmpeg", "-y", "-i", str(src_prep), "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", str(src_48k_tmp)],
                    err_prefix=f"VC preclean 48k prep failed ({eff_denoise})",
                )
                enh_bytes = _call_with_supported_kwargs(
                    addon_manager.run_mossformer2_enhance,
                    source_wav=src_48k_tmp,
                    super_res=is_sr,
                    timeout=180,
                )
                src_48k_tmp.write_bytes(enh_bytes)
                cleaned_base = src_48k_tmp
                used_denoise_engine = eff_denoise
            elif addon_manager.is_installed("voice_isolator"):
                try:
                    run_ffmpeg(
                        ["ffmpeg", "-y", "-i", str(src_prep), "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", str(src_48k_tmp)],
                        err_prefix="VC preclean 48k prep failed",
                    )
                    iso_bytes = addon_manager.run_voice_isolation(src_48k_tmp)
                    src_48k_tmp.write_bytes(iso_bytes)
                    cleaned_base = src_48k_tmp
                    used_denoise_engine = "voice_isolator"
                except Exception as exc:
                    logger.warning("VC preclean Voice Isolator failed, falling back to FFmpeg denoise: %s", exc)
            af_chain = (
                "silenceremove=start_periods=1:start_silence=0.1:start_threshold=-45dB:stop_periods=-1:stop_silence=0.25:stop_threshold=-45dB"
                if cleaned_base == src_48k_tmp
                else "highpass=f=70,afftdn=nf=-25,silenceremove=start_periods=1:start_silence=0.1:start_threshold=-45dB:stop_periods=-1:stop_silence=0.25:stop_threshold=-45dB"
            )
            if not used_denoise_engine:
                used_denoise_engine = "ffmpeg"
            try:
                run_ffmpeg(
                    ["ffmpeg", "-y", "-i", str(cleaned_base), "-af", af_chain, "-ar", str(prep_sr), "-ac", "1", "-c:a", "pcm_s16le", str(src_clean_tmp)],
                    err_prefix="VC preclean filter failed",
                )
                if src_clean_tmp.is_file() and probe_duration(src_clean_tmp) >= 0.2:
                    vc_input = src_clean_tmp
            except Exception as exc:
                logger.warning("VC preclean trim skipped: %s", exc)

        if ref_src is not None and ref_prep is not None:
            run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(ref_src), "-t", "30", "-ar", str(prep_sr), "-ac", "1", "-c:a", "pcm_s16le", str(ref_prep)],
                err_prefix="Failed to prepare VC target voice reference",
            )

        resolved_prosody_ref: Optional[Path] = prosody_ref_existing
        if prosody_ref_audio is not None:
            prosody_raw_tmp = TAKES_DIR / f".vc_prosody_raw_{uid}.bin"
            prosody_wav_tmp = TAKES_DIR / f".vc_prosody_{uid}.wav"
            _stream_upload_to_file(prosody_ref_audio, prosody_raw_tmp, max_bytes=MAX_UPLOAD_VIDEO_BYTES)
            run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(prosody_raw_tmp), "-t", "30", "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(prosody_wav_tmp)],
                err_prefix="Failed to prepare Vevo2 prosody reference audio",
            )
            resolved_prosody_ref = prosody_wav_tmp

        resolved_style_ref: Optional[Path] = style_ref_existing
        if style_ref_audio is not None:
            style_raw_tmp = TAKES_DIR / f".vc_style_raw_{uid}.bin"
            style_wav_tmp = TAKES_DIR / f".vc_style_{uid}.wav"
            _stream_upload_to_file(style_ref_audio, style_raw_tmp, max_bytes=MAX_UPLOAD_VIDEO_BYTES)
            run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(style_raw_tmp), "-t", "30", "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(style_wav_tmp)],
                err_prefix="Failed to prepare Vevo2 style reference audio",
            )
            resolved_style_ref = style_wav_tmp

        _touch_heavy_activity("addons")
        try:
            with addon_manager.task_cancel_scope("vc"):
                if eff_engine == "seed_vc":
                    wav_bytes = _call_with_supported_kwargs(
                        addon_manager.run_seed_vc_vc,
                        source_audio=vc_input,
                        target_voice=ref_prep,
                        route=eff_vc_route,
                        voice_anonymization=eff_anon,
                        intelligibility_guidance_scale=eff_intel_cfg,
                        similarity_guidance_scale=eff_sim_cfg,
                        auto_f0_adjust=eff_auto_f0,
                        semitone_shift=eff_semitone,
                        steps=int(num_inference_steps),
                        seed=parsed_seed,
                    )
                elif eff_engine == "vevo2":
                    wav_bytes = _call_with_supported_kwargs(
                        addon_manager.run_vevo2_vc,
                        source_audio=vc_input,
                        target_voice=ref_prep,
                        route=eff_vc_route,
                        prosody_ref=resolved_prosody_ref,
                        style_ref=resolved_style_ref,
                        target_text=eff_target_text,
                        style_ref_text=eff_style_ref_text,
                        use_prosody_code=eff_use_prosody,
                        use_pitch_shift=eff_use_pitch,
                        source_shift_steps=eff_semitone,
                        num_inference_steps=int(num_inference_steps),
                        seed=parsed_seed,
                    )
                else:
                    assert ref_prep is not None
                    if resolved_lora:
                        wav_bytes = _call_with_supported_kwargs(
                            addon_manager.run_voice_conversion,
                            source_wav=vc_input,
                            target_ref_wav=ref_prep,
                            speed=float(speed),
                            num_inference_steps=int(num_inference_steps),
                            seed=parsed_seed,
                            lora_path=resolved_lora,
                            lora_scale=eff_lora_scale,
                        )
                    else:
                        wav_bytes = addon_manager.run_voice_conversion(
                            vc_input,
                            ref_prep,
                            speed=float(speed),
                            num_inference_steps=int(num_inference_steps),
                            seed=parsed_seed,
                        )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except RuntimeError as exc:
            if "TASK_CANCELLED" in str(exc):
                raise HTTPException(status_code=499, detail="任务已取消") from exc
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        finally:
            _touch_heavy_activity("addons")

        out_wav.write_bytes(wav_bytes)
        normalize_wav_loudness(out_wav, target_lufs=SPEECH_TARGET_LUFS)
        if eff_engine == "cosyvoice3":
            _match_wav_rms(out_wav, vc_input, max_gain_db=9.0)
        _ensure_speech_lead_in_wav(out_wav, min_lead_ms=150)
    except Exception:
        out_wav.unlink(missing_ok=True)
        if persisted_src_wav is not None:
            persisted_src_wav.unlink(missing_ok=True)
        raise
    finally:
        if raw_src_tmp is not None:
            raw_src_tmp.unlink(missing_ok=True)
        if persisted_src_wav is None:
            src_prep.unlink(missing_ok=True)
        for tmp_p in (src_clean_tmp, src_48k_tmp, ref_prep, prosody_raw_tmp, prosody_wav_tmp, style_raw_tmp, style_wav_tmp):
            if tmp_p is not None:
                tmp_p.unlink(missing_ok=True)

    elapsed_sec = round(time.monotonic() - t0, 2)
    audio_url = f"/workspace_audio/takes/{out_wav.name}"
    model_slug = (
        "seed-vc" if eff_engine == "seed_vc" else ("vevo2-vc" if eff_engine == "vevo2" else "cosyvoice3-vc")
    )
    out_res: Dict[str, Any] = {
        "ok": True,
        "audio": audio_url,
        "audio_url": audio_url,
        "duration": probe_duration(out_wav),
        "elapsed_sec": elapsed_sec,
        "source_audio_url": returned_src_url,
        "source_audio": returned_src_url,
        "target_voice": (target_voice_id or "").strip() or ref_label or ("anonymous" if eff_anon else ""),
        "speed": round(float(speed), 2),
        "engine": eff_engine,
        "model": model_slug,
    }
    if eff_vc_route:
        out_res["vc_route"] = eff_vc_route
    if do_preclean:
        out_res["denoise_engine"] = used_denoise_engine
    return out_res


class DenoiseAudioReq(BaseModel):
    audio_url: str
    strength: Literal["standard", "strong"] = "standard"
    mode: Literal["auto", "voice_isolator", "mossformer2_se_48k", "mossformer2_sr_48k", "ffmpeg_only"] = "auto"
    engine: Optional[Literal["", "auto", "voice_isolator", "mossformer2_se_48k", "mossformer2_sr_48k", "ffmpeg_only"]] = ""
    language_code: str = "zh-CN"
    re_transcribe: bool = False
    asr_engine: str = "auto"


class IsolateAudioReq(BaseModel):
    audio_url: str = Field(..., min_length=1, max_length=512)
    engine: Literal["voice_isolator", "mossformer2_se_48k", "mossformer2_sr_48k", "ffmpeg_only", "auto"] = "voice_isolator"
    strength: Literal["standard", "strong"] = "standard"
    language_code: str = "zh-CN"
    re_transcribe: bool = False
    asr_engine: str = "auto"


def _run_audio_enhance_core(
    src: Path,
    orig_audio_url: str,
    *,
    requested_mode: str = "auto",
    strength: str = "standard",
    language_code: str = "zh-CN",
    re_transcribe: bool = False,
    asr_engine: str = "auto",
) -> Dict[str, Any]:
    """Shared speech enhancement core: Voice Isolator (48kHz), MossFormer2 SE/SR (48kHz), or FFmpeg fallback."""
    eff_mode = (requested_mode or "auto").strip().lower()
    VOICES_DIR.mkdir(parents=True, exist_ok=True)
    engine = "ffmpeg"
    method = ""
    fallback_note = ""
    dst = VOICES_DIR / f"clean_{strength}_{uuid.uuid4().hex[:8]}.wav"

    if eff_mode in ("mossformer2_se_48k", "mossformer2_sr_48k"):
        is_sr = eff_mode == "mossformer2_sr_48k"
        if not _addon_installed(eff_mode):
            label = "MossFormer2 SR 48K 超分修复" if is_sr else "MossFormer2 SE 48K 降噪去混响"
            raise HTTPException(
                status_code=400,
                detail=f"尚未安装 {label}模型，请前往「引擎与设置 → 引擎与模型」下载安装。",
            )
        if not hasattr(addon_manager, "run_mossformer2_enhance"):
            raise HTTPException(status_code=503, detail="当前 addon 引擎暂不支持 MossFormer2 48K 语音增强。")
        tmp_48k = VOICES_DIR / f".mf2_in_{uuid.uuid4().hex[:8]}.wav"
        try:
            run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(src), "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", str(tmp_48k)],
                err_prefix="Failed to prepare 48kHz audio for MossFormer2",
            )
            enhanced_wav = _call_with_supported_kwargs(
                addon_manager.run_mossformer2_enhance,
                source_wav=tmp_48k,
                super_res=is_sr,
                timeout=180,
            )
            tag = "mf2sr" if is_sr else "mf2se"
            dst = VOICES_DIR / f"clean_{tag}_{uuid.uuid4().hex[:8]}.wav"
            dst.write_bytes(enhanced_wav)
            normalize_wav_loudness(dst)
            engine = eff_mode
            method = "MossFormer2 SR 48K 语音超分修复" if is_sr else "MossFormer2 SE 48K 棚录降噪+去混响"
        except HTTPException:
            dst.unlink(missing_ok=True)
            raise
        except Exception as exc:
            dst.unlink(missing_ok=True)
            raise HTTPException(status_code=503, detail=f"{eff_mode} 处理失败：{exc}") from exc
        finally:
            tmp_48k.unlink(missing_ok=True)
    else:
        use_vi = eff_mode != "ffmpeg_only" and _addon_installed("voice_isolator")
        if eff_mode == "voice_isolator" and not _addon_installed("voice_isolator"):
            raise HTTPException(
                status_code=400,
                detail="尚未安装 Voice Isolator 48kHz 降噪模型，请前往「引擎与设置 → 引擎与模型」下载安装。",
            )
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
                method = "Voice Isolator 48kHz 人声降噪隔离（保留自然混响）"
            except Exception as exc:
                dst.unlink(missing_ok=True)
                if eff_mode == "voice_isolator":
                    raise HTTPException(status_code=503, detail=f"Voice Isolator 降噪失败：{exc}") from exc
                fallback_note = f"Voice Isolator 运行异常（{_format_exc_detail(exc)[:100]}），已回退 FFmpeg 降噪。"
                logger.warning("Voice Isolator failed in auto mode; falling back to FFmpeg: %s", exc)
                dst = VOICES_DIR / f"clean_{strength}_{uuid.uuid4().hex[:8]}.wav"
                method = denoise_wav_file(src, dst, strength)
                engine = "ffmpeg"
            finally:
                tmp_48k.unlink(missing_ok=True)
        else:
            method = denoise_wav_file(src, dst, strength)
            engine = "ffmpeg"

    resolved_ref = ""
    used_asr = ""
    asr_warning = fallback_note
    if re_transcribe:
        try:
            segs, used_asr, trans_warn = transcribe_audio_with_warning(
                dst, language_code, asr_engine or "auto"
            )
            resolved_ref = " ".join(s["text"].strip() for s in segs if s.get("text")).strip()
            if trans_warn:
                asr_warning = f"{asr_warning} {trans_warn}".strip()
        except Exception as exc:
            err_txt = _format_exc_detail(exc)
            asr_warning = f"{asr_warning} {err_txt}".strip()
            logger.warning("Denoise re-transcribe failed: %s", exc)

    clean_url = f"/workspace_audio/voices/{dst.name}"
    return {
        "ok": True,
        "orig_audio": orig_audio_url,
        "clean_audio": clean_url,
        "audio_url": clean_url,
        "strength": strength,
        "engine": engine,
        "method": method,
        "duration": probe_duration(dst),
        "ref_text": resolved_ref,
        "asr_engine": used_asr,
        "asr_warning": asr_warning,
    }


@app.post("/api/audio/denoise")
def api_audio_denoise(req: DenoiseAudioReq):
    """Non-destructively enhance/denoise speech via Voice Isolator, MossFormer2 SE/SR 48K, or FFmpeg fallback."""
    src = resolve_local_audio(req.audio_url)
    eff_mode = (req.engine or "").strip() or req.mode
    return _run_audio_enhance_core(
        src,
        req.audio_url,
        requested_mode=eff_mode,
        strength=req.strength,
        language_code=req.language_code,
        re_transcribe=req.re_transcribe,
        asr_engine=req.asr_engine,
    )


@app.post("/api/audio/isolate")
def api_audio_isolate(req: IsolateAudioReq):
    """Isolate / dereverb / super-resolve speech via Voice Isolator or MossFormer2 SE/SR 48K."""
    src = resolve_local_audio(req.audio_url)
    return _run_audio_enhance_core(
        src,
        req.audio_url,
        requested_mode=req.engine,
        strength=req.strength,
        language_code=req.language_code,
        re_transcribe=req.re_transcribe,
        asr_engine=req.asr_engine,
    )


@app.post("/api/audio/isolate/upload")
def api_audio_isolate_upload(
    audio: UploadFile = File(...),
    engine: str = Form("voice_isolator"),
    strength: str = Form("standard"),
    language_code: str = Form("zh-CN"),
    re_transcribe: str = Form("false"),
    asr_engine: str = Form("auto"),
):
    """Multipart upload variant of /api/audio/isolate supporting voice_isolator & mossformer2_se/sr_48k."""
    eff_engine = (engine or "voice_isolator").strip().lower()
    if eff_engine not in ("voice_isolator", "mossformer2_se_48k", "mossformer2_sr_48k", "ffmpeg_only", "auto"):
        raise HTTPException(status_code=400, detail=f"不支持的语音增强引擎：{eff_engine}。")
    eff_strength = "strong" if (strength or "").strip().lower() == "strong" else "standard"
    raw_bytes = _read_upload_limited(audio)
    uid = uuid.uuid4().hex[:8]
    VOICES_DIR.mkdir(parents=True, exist_ok=True)
    raw_tmp = VOICES_DIR / f".iso_up_raw_{uid}.bin"
    try:
        raw_tmp.write_bytes(raw_bytes)
        return _run_audio_enhance_core(
            raw_tmp,
            audio.filename or "",
            requested_mode=eff_engine,
            strength=eff_strength,
            language_code=language_code,
            re_transcribe=_parse_bool_form(re_transcribe, default=False),
            asr_engine=asr_engine,
        )
    finally:
        raw_tmp.unlink(missing_ok=True)


class TranscribeAudioReq(BaseModel):
    audio_url: str
    language_code: str = "zh-CN"
    asr_engine: str = "auto"
    lora_path: Optional[str] = Field(default=None, max_length=1024)
    lora_scale: float = Field(default=1.0, gt=0.0, le=2.0)


@app.post("/api/audio/transcribe")
def api_audio_transcribe(req: TranscribeAudioReq):
    """Transcribe a local/workspace audio file and return joined text + segments."""
    src = resolve_local_audio(req.audio_url)
    resolved_lora = _resolve_safe_lora_path(req.lora_path)
    asr_warning = ""
    try:
        segs, used_engine, asr_warning = transcribe_audio_with_warning(
            src,
            req.language_code,
            req.asr_engine,
            lora_path=resolved_lora,
            lora_scale=float(req.lora_scale),
        )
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


def _resolve_ref_preclean_engine(preclean: Any, denoise_engine: Any) -> Tuple[bool, str]:
    raw_pre = _unwrap_form(preclean, None)
    raw_eng = str(_unwrap_form(denoise_engine, "") or "").strip().lower()
    if raw_eng in ("none", "off"):
        raw_eng = ""
    if raw_eng and raw_eng not in _ALLOWED_PRECLEAN_ENGINES:
        raise HTTPException(
            status_code=400,
            detail=f"不支持的预清理降噪引擎：{raw_eng}（支持 voice_isolator / mossformer2_se_48k / mossformer2_sr_48k）。",
        )
    if raw_pre is not None and str(raw_pre).strip() != "":
        do_clean = _parse_bool_form(str(raw_pre), default=False)
        return do_clean, (raw_eng or "voice_isolator") if do_clean else ""
    if raw_eng:
        return True, raw_eng
    return False, ""


@app.post("/api/local/breeze/upload-ref")
def api_breeze_upload_ref(
    source_audio: UploadFile = File(...),
    language_code: str = Form("zh-CN"),
    ref_text: str = Form(""),
    asr_engine: str = Form("auto"),
    preclean: Optional[str] = Form(None),
    denoise_engine: str = Form(""),
):
    """Normalize uploaded reference audio to 24kHz mono WAV (<=30s), optionally pre-clean, and auto-transcribe."""
    do_preclean, req_denoise = _resolve_ref_preclean_engine(preclean, denoise_engine)
    vid = uuid.uuid4().hex[:8]
    raw_tmp = VOICES_DIR / f"breeze_raw_{vid}.bin"
    ref_wav = VOICES_DIR / f"breeze_ref_{vid}.wav"
    orig_dur = 0.0
    max_sec = int(BREEZE_MAX_REF_SEC)
    used_denoise = ""
    try:
        raw_tmp.write_bytes(_read_upload_limited(source_audio))
        orig_dur = probe_duration(raw_tmp) or 0.0
        run_ffmpeg(
            ["ffmpeg", "-y", "-i", str(raw_tmp), "-t", str(max_sec), "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(ref_wav)],
            err_prefix="Failed to normalize Breeze reference audio",
        )
        if do_preclean:
            used_denoise = _preclean_ref_wav_inplace(ref_wav, req_denoise, target_sr=24000, strict_mossformer=True)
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
        "denoise_engine": used_denoise,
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
    preclean: Optional[str] = Form(None),
    denoise_engine: str = Form(""),
    source_audio: UploadFile = File(...),
):
    do_preclean, req_denoise = _resolve_ref_preclean_engine(preclean, denoise_engine)
    vid = uuid.uuid4().hex[:8]
    raw_tmp = VOICES_DIR / f"breeze_raw_{vid}.bin"
    ref_wav = VOICES_DIR / f"breeze_ref_{vid}.wav"
    prev_wav = VOICES_DIR / f"breeze_prev_{vid}.wav"
    max_sec = int(BREEZE_MAX_REF_SEC)
    used_denoise = ""
    try:
        raw_tmp.write_bytes(_read_upload_limited(source_audio))
        run_ffmpeg(
            ["ffmpeg", "-y", "-i", str(raw_tmp), "-t", str(max_sec), "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(ref_wav)],
            err_prefix="Failed to normalize Breeze reference audio",
        )
        if do_preclean:
            used_denoise = _preclean_ref_wav_inplace(ref_wav, req_denoise, target_sr=24000, strict_mossformer=True)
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
        _ensure_speech_lead_in_wav(prev_wav, min_lead_ms=150)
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
        "denoise_engine": used_denoise,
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


class BackingMixReq(BaseModel):
    source_url: str = Field(min_length=1, max_length=512)
    backing_url: str = Field(min_length=1, max_length=512)
    source_db: float = Field(default=-3, ge=-48, le=6)
    backing_db: float = Field(default=-6, ge=-48, le=6)


@app.post("/api/sfx/mix")
def api_sfx_mix(req: BackingMixReq):
    source = resolve_local_audio(req.source_url)
    backing = resolve_local_audio(req.backing_url)
    if source.parent != SONGS_DIR.resolve() or backing.parent != SFX_DIR.resolve():
        raise HTTPException(400, "请选择录音和对应的伴奏轨")
    if not source.is_file() or not backing.is_file():
        raise HTTPException(404, "录音或伴奏文件已移除")
    duration = probe_duration(source)
    if not 0 < duration <= 380 or abs(duration - probe_duration(backing)) > 0.04:
        raise HTTPException(400, "录音与伴奏时长不匹配")
    uid = f"sfx_{uuid.uuid4().hex}"
    output = SFX_DIR / f"{uid}.wav"
    filters = (f"[0:a]volume={req.source_db}dB[a];[1:a]volume={req.backing_db}dB[b];"
               "[a][b]amix=inputs=2:duration=first:normalize=0,"
               "alimiter=limit=0.95:level=0:latency=1")
    try:
        run_ffmpeg(["ffmpeg", "-nostdin", "-i", str(source), "-i", str(backing),
                    "-filter_complex", filters, "-ar", "48000", "-ac", "2",
                    "-c:a", "pcm_s16le", str(output)], err_prefix="混音失败")
    except Exception:
        output.unlink(missing_ok=True)
        raise
    return {"id": uid, "audio_url": f"/workspace_audio/sfx/{output.name}", "duration": probe_duration(output)}


class RollNote(BaseModel):
    midi: int = Field(ge=0, le=127)
    startBeat: float = Field(ge=0, le=4096)
    durationBeats: float = Field(gt=0, le=4096)


class RollReq(BaseModel):
    notes: List[RollNote] = Field(min_length=1, max_length=8192)
    bpm: float = Field(ge=1, le=600)
    beats: float = Field(gt=0, le=4096)
    style: str = Field(min_length=1, max_length=600)
    job: str = Field(default="", max_length=64)
    seed: int = Field(default_factory=lambda: random.randrange(2**31), ge=0, le=2147483647)
    drums: Optional[int] = Field(default=None, ge=-1, le=1)
    guidance_scale: Optional[float] = Field(default=None, ge=-1.0, le=7.0)
    note_guidance_scale: Optional[float] = Field(default=None, ge=-1.0, le=7.0)
    drum_guidance_scale: Optional[float] = Field(default=None, ge=-1.0, le=7.0)


SfxRollReq = RollReq


def _roll_frames(req: RollReq):
    scale = 1500 / req.bpm
    end = max(req.beats, max(n.startBeat + n.durationBeats for n in req.notes))
    count = math.ceil(end * scale)
    if count > 9500 or not req.style.strip():
        raise HTTPException(400, "请填写配器风格并将乐谱限制在 380 秒内")
    rows = [[0] * 128 for _ in range(count)]
    # Sort so overlapping notes retain re-attacks and never erase longer sustains.
    held = [0] * 128
    for note in sorted(req.notes, key=lambda n: n.startBeat):
        start = min(count - 1, round(note.startBeat * scale))
        stop = max(start + 1, round((note.startBeat + note.durationBeats) * scale))
        pitch = note.midi
        rows[start][pitch] = 2
        for frame in range(max(start + 1, held[pitch]), stop):
            rows[frame][pitch] = 1
        held[pitch] = max(stop, held[pitch])
    return rows


@app.post("/api/sfx/roll")
def api_sfx_roll(req: RollReq):
    rows = _roll_frames(req)
    with tempfile.TemporaryDirectory(prefix="sonora-rt2-") as tmp:
        roll = Path(tmp) / "roll.json"
        roll.write_text(json.dumps(rows, separators=(",", ":")))
        # Engine computes ceil(float32(duration) * 25). Stay inside the last frame.
        options: Dict[str, Any] = {
            "pianoroll_file": str(roll),
            "seed": req.seed,
            "duration_sec": max(0.04, (len(rows) - 0.01) / 25),
        }
        if req.drums is not None:
            options["drums"] = int(req.drums)
        if req.guidance_scale is not None:
            options["guidance_scale"] = round(float(req.guidance_scale), 3)
        if req.note_guidance_scale is not None:
            options["note_guidance_scale"] = round(float(req.note_guidance_scale), 3)
        if req.drum_guidance_scale is not None:
            options["drum_guidance_scale"] = round(float(req.drum_guidance_scale), 3)
        try:
            wav = addon_manager.generate_magenta("magenta_rt2", {"options": options, "text": req.style.strip()}, req.job)
        except RuntimeError as exc:
            raise HTTPException(499 if "TASK_CANCELLED" in str(exc) else 503, str(exc)) from exc
    uid = f"sfx_{uuid.uuid4().hex}"
    SFX_DIR.mkdir(parents=True, exist_ok=True)
    path = SFX_DIR / f"{uid}.wav"
    path.write_bytes(wav)
    duration = probe_duration(path)
    if not duration:
        path.unlink(missing_ok=True)
        raise HTTPException(502, "RT2 未返回有效音频")
    # Peak-safe 4x-oversampled true-peak normalization (Rule 12: <= -1.0 dBTP).
    roll_gain = normalize_sfx_wav(path)
    return {"id": uid, "audio_url": f"/workspace_audio/sfx/{path.name}", "duration": duration,
            "seed": req.seed, "sample_rate": 48000, "normalized": roll_gain is not None}


@app.post("/api/sfx/accompany/{job}/cancel")
def api_sfx_cancel_accompaniment(job: str):
    return {"cancelled": addon_manager.cancel_accompaniment(job)}


class AccompanimentReq(BaseModel):
    job: str = Field(default="", max_length=64)
    source_url: str = Field(min_length=1, max_length=512)
    role: Literal["bass", "drums", "other", "bass+drums", "bass+drums+other"]
    style: str = Field(default="", max_length=1200)
    seed: Optional[int] = Field(default=None, ge=0, le=2147483647)
    guidance_scale: Optional[float] = Field(default=None, ge=-1.0, le=4.0)
    audio_guidance_scale: Optional[float] = Field(default=None, ge=0.0, le=2.0)
    role_guidance_scale: Optional[float] = Field(default=None, ge=-1.0, le=4.0)
    style_rvq_levels: Optional[int] = Field(default=None, ge=0, le=12)


SfxAccompanyReq = AccompanimentReq


def _render_accompaniment(source: Path, req: AccompanimentReq, seed: int) -> bytes:
    # RT3 discards the priming frame and any incomplete final frame.
    with tempfile.TemporaryDirectory(prefix="sonora-rt3-") as tmp:
        padded = Path(tmp) / "recording.wav"
        with wave.open(str(source), "rb") as src:
            frames = src.getnframes()
            if (src.getframerate(), src.getnchannels(), src.getsampwidth()) != (48000, 2, 2):
                raise HTTPException(400, "请重新导入录音以转换为 48 kHz 双声道")
            with wave.open(str(padded), "wb") as dst:
                dst.setparams(src.getparams())
                while chunk := src.readframes(65536):
                    dst.writeframesraw(chunk)
                dst.writeframes(bytes((1920 + (-frames % 1920)) * 4))
        extra_opts: Dict[str, Any] = {}
        if req.guidance_scale is not None:
            extra_opts["guidance_scale"] = round(float(req.guidance_scale), 3)
        if req.audio_guidance_scale is not None:
            extra_opts["audio_guidance_scale"] = round(float(req.audio_guidance_scale), 3)
        if req.role_guidance_scale is not None:
            extra_opts["role_guidance_scale"] = round(float(req.role_guidance_scale), 3)
        if req.style_rvq_levels is not None:
            extra_opts["style_rvq_levels"] = int(req.style_rvq_levels)
        if extra_opts:
            acc_fn = addon_manager.generate_accompaniment
            accepts_extras = False
            try:
                sig = inspect.signature(acc_fn)
                accepts_extras = any(
                    p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values()
                ) or all(k in sig.parameters for k in extra_opts)
            except (TypeError, ValueError):
                accepts_extras = True
            if accepts_extras:
                wav = acc_fn(padded, req.role, req.style, seed, req.job, **extra_opts)
            else:
                rt3_req: Dict[str, Any] = {
                    "audio": str(padded.resolve()),
                    "options": {"target_role": req.role, "seed": seed, **extra_opts},
                }
                if req.style.strip():
                    rt3_req["text"] = req.style.strip()
                wav = addon_manager.generate_magenta("magenta_rt3", rt3_req, req.job)
        else:
            wav = addon_manager.generate_accompaniment(padded, req.role, req.style, seed, req.job)
    with wave.open(io.BytesIO(wav), "rb") as audio:
        if (audio.getframerate(), audio.getnchannels()) != (48000, 2) or audio.getnframes() < frames:
            raise HTTPException(502, "Magenta RT3 返回的音频格式或时长异常")
        if audio.getnframes() == frames:
            return wav
        output = io.BytesIO()
        with wave.open(output, "wb") as dst:
            dst.setparams(audio.getparams())
            dst.writeframes(audio.readframes(frames))
        return output.getvalue()


@app.post("/api/sfx/accompany")
def api_sfx_accompany(req: AccompanimentReq):
    source = resolve_local_audio(req.source_url)
    if not source.is_file():
        raise HTTPException(404, "请重新导入录音")
    duration = probe_duration(source)
    if not duration or not 0.04 <= duration <= 380:
        raise HTTPException(400, "录音长度需为 0.04–380 秒")
    seed = req.seed if req.seed is not None else random.randrange(2**31)
    started = time.monotonic()
    try:
        wav = _render_accompaniment(source, req, seed)
    except (wave.Error, EOFError) as exc:
        raise HTTPException(400, "无法解析录音，请重新导入") from exc
    except RuntimeError as exc:
        raise HTTPException(499 if "TASK_CANCELLED" in str(exc) else 503, str(exc)) from exc
    uid = f"sfx_{uuid.uuid4().hex[:8]}"
    SFX_DIR.mkdir(parents=True, exist_ok=True)
    path = SFX_DIR / f"{uid}.wav"
    path.write_bytes(wav)
    actual = probe_duration(path)
    if not actual:
        path.unlink(missing_ok=True)
        raise HTTPException(502, "Magenta RT3 未返回有效音频")
    # Peak-safe 4x-oversampled true-peak normalization (Rule 12: <= -1.0 dBTP).
    acc_gain = normalize_sfx_wav(path)
    return {
        "ok": True, "id": uid, "audio_url": f"/workspace_audio/sfx/{path.name}",
        "duration": actual, "sample_rate": 48000, "seed": seed, "model_id": "magenta_rt3",
        "prompt": req.style.strip() or req.role, "track_type": "music",
        "normalized": acc_gain is not None, "loop_crossfade": False, "elapsed_sec": time.monotonic() - started,
    }


class SfxGenerateReq(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=1200)
    negative_prompt: Optional[str] = Field(default=None, max_length=600)
    duration: float = Field(default=8.0, ge=1.0, le=380.0)
    steps: int = Field(default=12, ge=4, le=32)
    cfg_scale: float = Field(default=2.5, ge=1.0, le=7.0)
    seed: Optional[int] = Field(default=None, ge=0, le=2147483647)
    track_type: Literal["sfx", "music", "instrument"] = "sfx"
    auto_translate: Optional[bool] = None
    normalize: bool = True
    loop_crossfade: bool = False
    llm: Optional[dict] = None
    source_audio_url: str = Field(default="", max_length=512)
    audio_input_kind: Literal["", "init_audio", "inpaint_audio"] = ""
    init_noise_level: float = Field(default=0.5, ge=0.0, le=1.0)
    inpaint_mask_start_sec: str = Field(default="", max_length=256)
    inpaint_mask_end_sec: str = Field(default="", max_length=256)
    crossfade_unmasked: bool = True


class SfxModelReq(BaseModel):
    model_id: str = Field(..., min_length=1, max_length=64)


class SfxInstallReq(BaseModel):
    model_id: Optional[str] = Field(default=None, max_length=64)


def _sfx_llm_is_available(llm_cfg: Optional[dict]) -> bool:
    cfg = llm_cfg or {}
    provider = str(cfg.get("provider") or "gemini").strip()
    if provider == "local_llm":
        return bool(local_llm_manager.is_installed())
    if provider == "openai_compat":
        return bool(str(cfg.get("base_url") or "").strip())
    if provider == "openai":
        return bool(os.environ.get("OPENAI_API_KEY", "").strip() or str(cfg.get("api_key") or "").strip())
    return bool(_resolve_gemini_llm_key(cfg.get("api_key")) or local_llm_manager.is_installed())


def _translate_sfx_prompt_if_needed(
    raw_prompt: str,
    auto_translate: Optional[bool],
    llm_cfg: Optional[dict],
    track_type: str = "sfx",
) -> Tuple[str, bool, str]:
    """Translate CJK audio prompts into English when auto_translate is True or None (auto when LLM ready)."""
    cleaned = raw_prompt.strip()
    has_cjk = bool(re.search(r"[\u4e00-\u9fff]", cleaned))
    if not has_cjk or auto_translate is False:
        return cleaned, False, ""

    explicit_true = auto_translate is True
    cfg = llm_cfg or {}
    provider = str(cfg.get("provider") or "gemini").strip()
    has_key = bool(_resolve_gemini_llm_key(cfg.get("api_key")))
    has_local_llm = local_llm_manager.is_installed()
    if auto_translate is None and not _sfx_llm_is_available(cfg):
        return cleaned, False, ""
    if provider == "local_llm" and not has_local_llm:
        return (
            cleaned,
            False,
            "尚未下载内置离线 Qwen3.5-4B，已直接使用中文原文生成" if explicit_true else "",
        )
    if provider == "gemini" and not has_key and not has_local_llm:
        return (
            cleaned,
            False,
            "未配置翻译模型，已直接使用中文原文生成" if explicit_true else "",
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


def _validate_inpaint_mask_bounds(start_raw: str, end_raw: str) -> Tuple[str, str, List[Tuple[float, float]]]:
    """Validate comma-separated inpaint mask start/end second strings (`0 <= start < end`)."""
    s_parts = [p.strip() for p in (start_raw or "").split(",") if p.strip()]
    e_parts = [p.strip() for p in (end_raw or "").split(",") if p.strip()]
    if not s_parts or not e_parts:
        raise HTTPException(
            status_code=400,
            detail="inpaint_audio 模式必须填写 inpaint_mask_start_sec 与 inpaint_mask_end_sec（以逗号分隔的秒数）。",
        )
    if len(s_parts) != len(e_parts):
        raise HTTPException(
            status_code=400,
            detail="inpaint_mask_start_sec 与 inpaint_mask_end_sec 的区间数量必须一致。",
        )
    spans: List[Tuple[float, float]] = []
    norm_s: List[str] = []
    norm_e: List[str] = []
    for raw_s, raw_e in zip(s_parts, e_parts):
        try:
            sv = float(raw_s)
            ev = float(raw_e)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="重绘区间时间必须为有效数字。") from exc
        if not (math.isfinite(sv) and math.isfinite(ev)):
            raise HTTPException(status_code=400, detail="重绘区间时间必须为有限数字。")
        if sv < 0.0 or ev <= sv:
            raise HTTPException(
                status_code=400,
                detail=f"无效的重绘时间区间 [{sv}, {ev}]：必须满足 0 <= start < end。",
            )
        spans.append((sv, ev))
        norm_s.append(f"{sv:g}")
        norm_e.append(f"{ev:g}")
    return ",".join(norm_s), ",".join(norm_e), spans


def _resolve_stable_audio_gguf_path() -> Path:
    """Locate an installed Stable Audio 3 GGUF (preferring F16 addon / active model GGUF) for audio-conditioned runs."""
    candidates: List[Path] = []
    # 1. Check installed F16 Stable Audio 3 GGUFs registered in addon_manager (quality-first).
    for aid in ("stable_audio_medium_f16", "stable_audio_small_music_f16", "stable_audio_small_sfx_f16"):
        if _addon_installed(aid):
            try:
                for p in addon_manager.addon_file_paths(aid):
                    if p.is_file() and p.stat().st_size > 0:
                        candidates.append(p)
            except Exception:
                pass
    # 2. Check sfx_manager GGUF paths (active model first, then remaining catalog keys).
    active_mid = ""
    try:
        active_mid = str(sfx_manager.get_active_model_id() or "")
    except Exception:
        active_mid = ""
    for mk in [active_mid, "medium", "small-music", "small-sfx"]:
        if not mk:
            continue
        try:
            p = sfx_manager.gguf_model_path(mk)
            if p.is_file() and p.stat().st_size > 0:
                candidates.append(p)
        except Exception:
            pass
    for cand in candidates:
        if cand.is_file() and cand.stat().st_size > 0:
            return cand
    raise HTTPException(
        status_code=400,
        detail="音频引导/局部重绘/续写模式需要 Stable Audio 3 GGUF 模型权重（MLX 版不含 SAME 编码器），请先在「引擎与设置」下载 Stable Audio 3 GGUF。",
    )


def _crossfade_inpaint_unmasked_pcm(
    src_path: Path,
    gen_wav: Path,
    spans: List[Tuple[float, float]],
    *,
    fade_ms: float = 35.0,
) -> bool:
    """Blend original uncompressed 44.1kHz stereo PCM back outside inpainted spans with smooth cosine edges."""
    if not spans or not src_path.is_file() or not gen_wav.is_file():
        return False
    sr = 44100
    ch = 2
    tmp_dir = Path(tempfile.mkdtemp(prefix="sonora_sfx_xfade_"))
    try:
        src_44k = tmp_dir / "src_44k.wav"
        gen_44k = tmp_dir / "gen_44k.wav"
        run_ffmpeg(
            ["ffmpeg", "-y", "-i", str(src_path), "-ar", str(sr), "-ac", str(ch), "-c:a", "pcm_s16le", str(src_44k)],
            err_prefix="Failed to prepare source PCM for inpaint crossfade",
        )
        run_ffmpeg(
            ["ffmpeg", "-y", "-i", str(gen_wav), "-ar", str(sr), "-ac", str(ch), "-c:a", "pcm_s16le", str(gen_44k)],
            err_prefix="Failed to prepare generated PCM for inpaint crossfade",
        )
        with wave.open(str(src_44k), "rb") as wf:
            src_frames = wf.getnframes()
            src_pcm = array.array("h")
            src_pcm.frombytes(wf.readframes(src_frames))
        with wave.open(str(gen_44k), "rb") as wf:
            gen_frames = wf.getnframes()
            gen_pcm = array.array("h")
            gen_pcm.frombytes(wf.readframes(gen_frames))
        if src_frames <= 0 or gen_frames <= 0:
            return False
        overlap_frames = min(src_frames, gen_frames)
        fade_f = max(1, int(round(sr * (fade_ms / 1000.0))))
        # Build per-frame keep_gen weight: 1.0 inside masked spans (and continuation tail > src_frames),
        # 0.0 outside masked spans, with raised-cosine transition across span boundaries.
        out_pcm = array.array("h", gen_pcm)
        span_frames = [
            (max(0, int(round(s * sr))), min(gen_frames, int(round(e * sr))))
            for s, e in spans
        ]
        for f in range(overlap_frames):
            w_gen = 0.0
            for sf, ef in span_frames:
                if sf <= f < ef:
                    w_gen = 1.0
                    break
                if sf - fade_f <= f < sf:
                    t = float(f - (sf - fade_f)) / float(fade_f)
                    w_gen = max(w_gen, 0.5 * (1.0 - math.cos(math.pi * t)))
                elif ef <= f < ef + fade_f:
                    t = float((ef + fade_f) - f) / float(fade_f)
                    w_gen = max(w_gen, 0.5 * (1.0 - math.cos(math.pi * t)))
            if w_gen >= 0.999:
                continue
            base = f * ch
            if w_gen <= 0.001:
                for c in range(ch):
                    out_pcm[base + c] = src_pcm[base + c]
            else:
                w_src = 1.0 - w_gen
                for c in range(ch):
                    val = int(round(w_src * float(src_pcm[base + c]) + w_gen * float(gen_pcm[base + c])))
                    out_pcm[base + c] = -32768 if val < -32768 else (32767 if val > 32767 else val)
        tmp_out = gen_wav.with_name(f".{gen_wav.stem}.xfade.wav")
        with wave.open(str(tmp_out), "wb") as wf:
            wf.setnchannels(ch)
            wf.setsampwidth(2)
            wf.setframerate(sr)
            wf.writeframes(out_pcm.tobytes())
        os.replace(tmp_out, gen_wav)
        return True
    except Exception as exc:
        logger.warning("Stable Audio 3 inpaint boundary crossfade skipped: %s", exc)
        return False
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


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


@app.post("/api/local/sfx/cancel")
def api_sfx_cancel():
    addon_cancelled = False
    mlx_cancelled = False
    was_busy = False
    task = addon_manager.get_task_status()
    if task.get("active") and task.get("task_type") == "sfx":
        was_busy = True
        res = addon_manager.cancel_active_task()
        addon_cancelled = bool(res.get("cancelled", True)) if isinstance(res, dict) else True
    if _sfx_is_apple_silicon():
        try:
            if sfx_manager.is_busy():
                was_busy = True
                sfx_manager.unload(fast=True, force=True)
                mlx_cancelled = True
        except Exception:
            pass
    try:
        if getattr(sfx_manager, "is_installing", lambda: False)():
            was_busy = True
            inst_res = sfx_manager.cancel_install()
            if isinstance(inst_res, dict) and inst_res.get("cancelled"):
                mlx_cancelled = True
    except Exception:
        pass
    return {
        "ok": True,
        "cancelled": bool(addon_cancelled or mlx_cancelled),
        "was_busy": bool(was_busy),
    }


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
    src_audio_url = (req.source_audio_url or "").strip()
    audio_kind = (req.audio_input_kind or "").strip()
    is_audio_conditioned = bool(src_audio_url or audio_kind)
    src_audio_path: Optional[Path] = None
    mask_start_str = ""
    mask_end_str = ""
    mask_spans: List[Tuple[float, float]] = []

    if is_audio_conditioned:
        if not src_audio_url:
            raise HTTPException(status_code=400, detail="音频引导/重绘模式需要提供 source_audio_url。")
        if audio_kind not in ("init_audio", "inpaint_audio"):
            raise HTTPException(status_code=400, detail="audio_input_kind 必须为 init_audio 或 inpaint_audio。")
        src_audio_path = resolve_local_audio(src_audio_url)
        if audio_kind == "inpaint_audio":
            mask_start_str, mask_end_str, mask_spans = _validate_inpaint_mask_bounds(
                req.inpaint_mask_start_sec, req.inpaint_mask_end_sec
            )

    effective_prompt, translated, translation_note = _translate_sfx_prompt_if_needed(
        req.prompt, req.auto_translate, req.llm, track_type=req.track_type
    )
    uid = uuid.uuid4().hex[:8]
    fname = f"sfx_{uid}.wav"
    SFX_DIR.mkdir(parents=True, exist_ok=True)
    out_wav = SFX_DIR / fname
    used_backend = "mlx"

    if is_audio_conditioned:
        assert src_audio_path is not None
        gguf_path = _resolve_stable_audio_gguf_path()
        from sfx_worker import format_track_prompt

        eff_track_prompt = format_track_prompt(effective_prompt, req.track_type)
        t0 = time.monotonic()
        _touch_heavy_activity("addons")
        try:
            with addon_manager.task_cancel_scope("sfx"):
                wav_bytes, sr = _call_with_supported_kwargs(
                    addon_manager.generate_stable_audio_gguf,
                    gguf_path=gguf_path,
                    prompt=eff_track_prompt,
                    duration_sec=req.duration,
                    negative_prompt=(req.negative_prompt or "").strip(),
                    steps=req.steps,
                    cfg_scale=req.cfg_scale,
                    seed=req.seed,
                    audio_path=src_audio_path,
                    audio_input_kind=audio_kind,
                    init_noise_level=req.init_noise_level,
                    inpaint_mask_start_sec=mask_start_str if audio_kind == "inpaint_audio" else None,
                    inpaint_mask_end_sec=mask_end_str if audio_kind == "inpaint_audio" else None,
                    timeout=480 if req.duration > 60.0 else 240,
                )
        except HTTPException:
            raise
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except RuntimeError as exc:
            if "TASK_CANCELLED" in str(exc):
                raise HTTPException(status_code=499, detail="任务已取消") from exc
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"SFX audio-conditioned generation error: {exc}") from exc
        finally:
            _touch_heavy_activity("addons")

        out_wav.write_bytes(wav_bytes)
        used_backend = "audiocpp_gguf"
        unmasked_crossfaded = False
        if audio_kind == "inpaint_audio" and req.crossfade_unmasked and mask_spans:
            unmasked_crossfaded = _crossfade_inpaint_unmasked_pcm(src_audio_path, out_wav, mask_spans)
        res = {
            "ok": True,
            "sample_rate": int(sr or 44100),
            "duration": probe_duration(out_wav) or req.duration,
            "elapsed_sec": round(time.monotonic() - t0, 2),
            "peak_db": 0.0,
            "seed": req.seed or 0,
            "steps": req.steps,
            "cfg_scale": req.cfg_scale,
            "effective_prompt": eff_track_prompt,
            "track_type": req.track_type,
            "normalized": False,
            "unmasked_crossfaded": unmasked_crossfaded,
        }
    else:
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
            if "TASK_CANCELLED" in str(exc):
                raise HTTPException(status_code=499, detail="任务已取消") from exc
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"SFX generation error: {exc}") from exc

    worker_lufs_normalized = bool(res.get("lufs_normalized"))
    sfx_gain_db = 0.0
    if req.normalize and not worker_lufs_normalized:
        sfx_gain_db = normalize_sfx_wav(out_wav) or 0.0
    did_normalize = bool(res.get("normalized") or (req.normalize and sfx_gain_db != 0.0))
    did_crossfade = False
    if req.loop_crossfade and out_wav.is_file():
        did_crossfade = _apply_loop_crossfade_wav(out_wav, fade_ms=200)
    dur = probe_duration(out_wav) or float(res.get("duration") or req.duration)
    active_mid = sfx_manager.get_active_model_id()
    out_payload: Dict[str, Any] = {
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
    if is_audio_conditioned:
        out_payload["audio_input_kind"] = audio_kind
        out_payload["source_audio_url"] = src_audio_url
        out_payload["backend"] = used_backend
        if audio_kind == "inpaint_audio":
            out_payload["unmasked_crossfaded"] = bool(res.get("unmasked_crossfaded"))
    return out_payload


@app.middleware("http")
async def _track_heavy_activity_middleware(request: Request, call_next):
    path = request.url.path
    slot: Optional[_HEAVY_ACTIVITY_SLOTS] = None
    if request.method == "POST":
        if path.startswith("/api/music/flash"):
            slot = "flash"
        elif path.startswith("/api/local/llm/"):
            slot = "local_llm"
        elif path.startswith("/api/sfx/"):
            slot = "sfx"
        elif path.startswith("/api/vc/") or path.startswith("/api/music/") or path.startswith("/api/audio/"):
            slot = "addons"
        elif (
            path.startswith("/api/tts")
            or path.startswith("/api/voices/")
            or path.startswith("/api/adr/patch")
            or path.startswith("/api/local/breeze/")
        ):
            slot = "breeze"
    if slot:
        _touch_heavy_activity(slot)
    try:
        return await call_next(request)
    finally:
        # Refresh timestamp on completion so long renders never expire idle_unload mid-job
        if slot:
            _touch_heavy_activity(slot)


_UI_CSP = (
    "default-src 'self'; "
    "script-src 'self' 'unsafe-inline'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob:; "
    "media-src 'self' blob: data:; "
    "font-src 'self' data:; "
    "connect-src 'self' blob: data: http://127.0.0.1:* http://localhost:*; "
    "worker-src 'self' blob:; "
    "object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
)


def _host_header_is_local(host_header: str, client_host: str = "") -> bool:
    raw = (host_header or "").strip().lower()
    if not raw:
        return False
    if raw.startswith("["):
        end = raw.find("]")
        hostpart = raw[1:end] if end > 0 else ""
    else:
        parts = raw.split(":")
        hostpart = parts[0] if len(parts) == 2 else raw
    if hostpart in {"127.0.0.1", "localhost", "::1"}:
        return True
    # "testserver" is the in-process FastAPI TestClient host; allow it only for the in-process
    # test client connection so a real local process cannot rely on it.
    return hostpart == "testserver" and (client_host or "").strip().lower() == "testclient"


def _allowed_write_origins() -> set:
    origins = {o.strip().rstrip("/").lower() for o in allowed_origins if o.strip()}
    # Local Vite dev server (npm run dev proxies /api to this backend, keeping the dev Origin).
    origins.update({"http://127.0.0.1:5173", "http://localhost:5173"})
    return origins


@app.middleware("http")
async def _local_request_guard_middleware(request, call_next):
    """Reject DNS-rebinding Host headers and cross-site browser writes (CSRF) against the local API."""
    client_host = getattr(getattr(request, "client", None), "host", "") or ""
    if not _host_header_is_local(request.headers.get("host", ""), client_host):
        return Response(
            content='{"detail":"Forbidden: non-local Host header."}',
            status_code=403,
            media_type="application/json",
        )
    if request.method not in ("GET", "HEAD", "OPTIONS"):
        origin = (request.headers.get("origin") or "").strip()
        if origin:
            # Exact scheme://host[:port] allowlist; "null" (sandboxed iframe / data: / file:) is rejected.
            normalized = origin.rstrip("/").lower()
            if normalized not in _allowed_write_origins():
                return Response(
                    content='{"detail":"Forbidden: cross-origin write request."}',
                    status_code=403,
                    media_type="application/json",
                )
        # Reject oversize bodies from Content-Length before Starlette spools multipart data to disk.
        raw_len = (request.headers.get("content-length") or "").strip()
        if raw_len.isdigit():
            path = request.url.path or ""
            if path.endswith("/upload-cover"):
                limit = 9 * 1024 * 1024
            elif path == "/api/media-assets/restore":
                limit = 1024 * 1024 * 1024
            elif path in ("/api/adr/import", "/api/vc/convert"):
                limit = 520 * 1024 * 1024
            elif path in ("/api/music/song/upload-source", "/api/music/song/upload", "/api/music/cover", "/api/audio/isolate/upload"):
                limit = 310 * 1024 * 1024
            elif path == "/api/music/projects/import":
                # 2 × 256 MiB embedded WAVs (song_projects.MAX_AUDIO) + JSON + ZIP overhead.
                limit = 530 * 1024 * 1024
            elif path == "/api/voices/replicate":
                limit = 105 * 1024 * 1024
            else:
                limit = 64 * 1024 * 1024
            if int(raw_len) > limit:
                return Response(
                    content='{"detail":"上传内容超过大小上限，已拒绝请求。"}',
                    status_code=413,
                    media_type="application/json",
                )
    req_path = request.url.path or "/"
    if req_path.startswith(("/workspace_audio/", "/demo_audio/")):
        parts = [seg for seg in req_path.split("/") if seg]
        if any(seg.startswith(".") for seg in parts):
            return Response(
                content='{"detail":"Forbidden: dotfile access denied."}',
                status_code=403,
                media_type="application/json",
            )
    return await call_next(request)


@app.middleware("http")
async def _no_cache_ui_assets(request, call_next):
    response = await call_next(request)
    path = request.url.path or "/"
    if path in ("/", "/index.html") or path.endswith(".html"):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        response.headers["Pragma"] = "no-cache"
        response.headers["Expires"] = "0"
        response.headers["Content-Security-Policy"] = _UI_CSP
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
    elif path.startswith(("/assets/", "/workspace_audio/", "/demo_audio/")):
        if path.startswith("/assets/"):
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        response.headers["X-Content-Type-Options"] = "nosniff"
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


@app.get("/covers/{file_name}")
def serve_preset_cover(file_name: str):
    if not file_name or "/" in file_name or "\\" in file_name or ".." in file_name or file_name not in _PRESET_COVER_FILES:
        raise HTTPException(status_code=404, detail="Preset cover not found.")
    for root in (_get_web_dist_dir() / "covers", APP_BUNDLE_DIR / "frontend" / "public" / "covers"):
        base = root.resolve()
        target = (base / file_name).resolve()
        if target.parent == base and target.is_file():
            return FileResponse(target, media_type="image/jpeg", headers={"Cache-Control": "public, max-age=86400"})
    raise HTTPException(status_code=404, detail="Preset cover not found.")


_SYSTEM_PROFILE_CACHE: Optional[Tuple[float, Dict[str, Any]]] = None
_SAFE_CLEANUP_EXTS = {".wav", ".mp3", ".flac", ".m4a", ".ogg", ".webm", ".aac", ".zip", ".srt", ".ass"}


def _detect_total_ram_gb() -> Optional[float]:
    try:
        if sys.platform == "darwin":
            out = subprocess.check_output(["sysctl", "-n", "hw.memsize"], text=True, timeout=2).strip()
            return round(int(out) / (1024 ** 3), 1)
        if sys.platform.startswith("linux"):
            with open("/proc/meminfo", "r", encoding="utf-8") as fh:
                for line in fh:
                    if line.startswith("MemTotal:"):
                        kb = int(line.split()[1])
                        return round(kb / (1024 ** 2), 1)
        if sys.platform == "win32":
            import ctypes

            class _MemStatus(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong),
                    ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]

            st = _MemStatus()
            st.dwLength = ctypes.sizeof(_MemStatus)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(st)):
                return round(st.ullTotalPhys / (1024 ** 3), 1)
    except Exception:
        pass
    return None


def _detect_system_profile() -> Dict[str, Any]:
    global _SYSTEM_PROFILE_CACHE

    now = time.monotonic()
    if _SYSTEM_PROFILE_CACHE is not None and (now - _SYSTEM_PROFILE_CACHE[0]) < 60.0:
        static_info = dict(_SYSTEM_PROFILE_CACHE[1])
    else:
        ram_gb = _detect_total_ram_gb()
        if ram_gb is None:
            ram_tier = "unknown"
        elif ram_gb < 15.5:
            ram_tier = "low"
        elif ram_gb < 23.5:
            ram_tier = "mid"
        else:
            ram_tier = "high"

        arch = platform.machine() or ""
        chip_label = ""
        if sys.platform == "darwin":
            try:
                chip_label = subprocess.check_output(
                    ["sysctl", "-n", "machdep.cpu.brand_string"], text=True, timeout=2
                ).strip()
            except Exception:
                chip_label = platform.processor() or arch or "Apple"
            if arch == "arm64" and "Metal" not in chip_label:
                chip_label = f"{chip_label} · Metal"
        else:
            chip_label = platform.processor() or arch or sys.platform
            try:
                import sfx_engine as _sfx_mod

                if _sfx_mod.has_nvidia_gpu():
                    chip_label = f"{chip_label} · NVIDIA CUDA"
            except Exception:
                pass

        static_info = {
            "platform": sys.platform,
            "arch": arch,
            "total_ram_gb": ram_gb,
            "ram_tier": ram_tier,
            "chip_label": chip_label,
        }
        _SYSTEM_PROFILE_CACHE = (now, dict(static_info))

    disk_free_gb = 0.0
    disk_total_gb = 0.0
    try:
        du = shutil.disk_usage(DATA_DIR)
        disk_free_gb = round(du.free / (1024 ** 3), 2)
        disk_total_gb = round(du.total / (1024 ** 3), 2)
    except OSError:
        pass

    return {
        "ok": True,
        **static_info,
        "disk_free_gb": disk_free_gb,
        "disk_total_gb": disk_total_gb,
    }


@app.get("/api/system/profile")
def api_system_profile():
    return _detect_system_profile()


def _workspace_state_files() -> List[Path]:
    """State files that may reference workspace audio: runtime STUDIO_STATE_FILE + legacy WORK_DIR copy."""
    out: List[Path] = []
    seen: set[Path] = set()
    for cand in (STUDIO_STATE_FILE, WORK_DIR / "studio_state.json"):
        try:
            resolved = cand.resolve()
        except OSError:
            continue
        if resolved in seen or not cand.is_file():
            continue
        seen.add(resolved)
        out.append(cand)
    return out


def _collect_referenced_workspace_paths_with_status(
    extra_urls: Optional[List[str]] = None,
    *, include_projects: bool = True,
) -> Tuple[set[Path], List[Path], List[str]]:
    from urllib.parse import unquote

    work_root = WORK_DIR.resolve()
    refs: set[Path] = set()

    def _add_candidate(val: str) -> None:
        if "workspace_audio/" not in val:
            return
        clean = val.split("?", 1)[0].split("#", 1)[0]
        idx = clean.find("workspace_audio/")
        rel = unquote(clean[idx + len("workspace_audio/") :]).lstrip("/")
        if not rel:
            return
        try:
            resolved = (work_root / rel).resolve()
            if resolved.is_relative_to(work_root):
                refs.add(resolved)
        except Exception:
            pass

    def _walk(node: Any) -> None:
        if isinstance(node, str):
            _add_candidate(node)
        elif isinstance(node, dict):
            for v in node.values():
                _walk(v)
        elif isinstance(node, list):
            for v in node:
                _walk(v)

    state_files = _workspace_state_files()
    errors: List[str] = []
    for state_file in state_files:
        try:
            parsed = json.loads(state_file.read_text(encoding="utf-8"))
            if not isinstance(parsed, (dict, list)):
                raise ValueError("状态文件顶层不是对象")
            _walk(parsed)
        except Exception as exc:
            errors.append(f"{state_file}: {exc}")

    if extra_urls:
        for u in extra_urls:
            if isinstance(u, str):
                _add_candidate(u)

    if include_projects:
        try:
            with song_projects.lock:
                files, _ = song_projects.media_references(DATA_DIR)
            refs.update((SONGS_DIR / name).resolve() for name in files)
        except HTTPException as exc:
            errors.append(str(exc.detail))
    return refs, state_files, errors


def _collect_referenced_workspace_paths(extra_urls: Optional[List[str]] = None) -> set[Path]:
    refs, _, _ = _collect_referenced_workspace_paths_with_status(extra_urls=extra_urls)
    return refs


def _scan_workspace_storage(
    extra_urls: Optional[List[str]] = None,
    min_age_sec: int = 600,
    referenced: Optional[set[Path]] = None,
) -> Dict[str, Any]:
    work_root = WORK_DIR.resolve()
    exports_root = EXPORTS_DIR.resolve()
    stem_cache_root = (SONGS_DIR / ".stem_cache").resolve()
    if referenced is None:
        referenced = _collect_referenced_workspace_paths(extra_urls=extra_urls)
    now = time.time()

    scan_dirs = (
        ("takes", TAKES_DIR, work_root),
        ("voices", VOICES_DIR, work_root),
        ("exports", EXPORTS_DIR, exports_root),
        ("adr", ADR_DIR, work_root),
        ("sfx", SFX_DIR, work_root),
        ("songs", SONGS_DIR, work_root),
        ("covers", COVERS_DIR, work_root),
        ("vc", VC_DIR, work_root),
    )

    total_audio_bytes = 0
    ref_count = 0
    ref_bytes = 0
    recent_count = 0
    recent_bytes = 0
    orphan_count = 0
    orphan_bytes = 0
    orphan_paths: List[Path] = []
    breakdown: List[Dict[str, Any]] = []

    for label, folder, root_guard in scan_dirs:
        dir_orphan_count = 0
        dir_orphan_bytes = 0
        if folder.is_dir():
            for p in folder.rglob("*"):
                if p.is_symlink() or not p.is_file():
                    continue
                if p.suffix.lower() not in _SAFE_CLEANUP_EXTS:
                    continue
                try:
                    st = p.stat()
                    resolved = p.resolve()
                except OSError:
                    continue
                if not resolved.is_relative_to(root_guard):
                    continue
                if label == "songs" and resolved.is_relative_to(stem_cache_root):
                    continue
                sz = st.st_size
                total_audio_bytes += sz
                if resolved in referenced:
                    ref_count += 1
                    ref_bytes += sz
                elif (now - st.st_mtime) < min_age_sec:
                    recent_count += 1
                    recent_bytes += sz
                else:
                    orphan_count += 1
                    orphan_bytes += sz
                    dir_orphan_count += 1
                    dir_orphan_bytes += sz
                    orphan_paths.append(resolved)
        if dir_orphan_count > 0:
            breakdown.append(
                {
                    "folder": label,
                    "orphan_count": dir_orphan_count,
                    "orphan_mb": round(dir_orphan_bytes / (1024 ** 2), 2),
                }
            )

    models_bytes = 0
    models_dir = MODELS_DIR
    if models_dir.is_dir():
        try:
            for p in models_dir.rglob("*"):
                if not p.is_symlink() and p.is_file():
                    try:
                        models_bytes += p.stat().st_size
                    except OSError:
                        pass
        except OSError:
            pass

    disk_free_gb = round((disk_free_bytes(WORK_DIR) or 0) / (1024 ** 3), 2)
    models_free_gb = round((disk_free_bytes(MODELS_DIR) or 0) / (1024 ** 3), 2)

    return {
        "ok": True,
        "total_audio_mb": round(total_audio_bytes / (1024 ** 2), 2),
        "referenced_count": ref_count,
        "referenced_mb": round(ref_bytes / (1024 ** 2), 2),
        "recent_protected_count": recent_count,
        "recent_protected_mb": round(recent_bytes / (1024 ** 2), 2),
        "orphan_count": orphan_count,
        "orphan_mb": round(orphan_bytes / (1024 ** 2), 2),
        "models_gb": round(models_bytes / (1024 ** 3), 2),
        "disk_free_gb": disk_free_gb,
        "models_free_gb": models_free_gb,
        "breakdown": breakdown,
        "_orphan_paths": orphan_paths,
    }


@app.get("/api/storage/stats")
def api_storage_stats():
    res = _scan_workspace_storage(min_age_sec=600)
    res.pop("_orphan_paths", None)
    return res


class StorageCleanupRequest(BaseModel):
    keep_urls: List[str] = Field(default_factory=list)
    min_age_sec: int = Field(default=600, ge=0, le=86400)


@app.post("/api/storage/cleanup")
def api_storage_cleanup(req: StorageCleanupRequest):
    work_root = WORK_DIR.resolve()
    exports_root = EXPORTS_DIR.resolve()
    # Fail closed: never delete workspace audio unless the persisted studio state could be read
    # and parsed, otherwise in-use projects would be misclassified as orphans.
    referenced, state_files, state_errors = _collect_referenced_workspace_paths_with_status(extra_urls=req.keep_urls)
    if state_errors:
        raise HTTPException(
            status_code=409,
            detail="状态文件（studio_state.json）无法解析，已取消清理以避免误删在用作品。请修复或恢复状态文件后重试。",
        )
    if not state_files:
        raise HTTPException(
            status_code=409,
            detail="尚未找到已保存的工作台状态（studio_state.json），已取消清理以避免误删作品。请先打开一次工作台并生成一条记录后再试。",
        )
    scan = _scan_workspace_storage(extra_urls=req.keep_urls, min_age_sec=req.min_age_sec, referenced=referenced)
    targets: List[Path] = scan.pop("_orphan_paths", [])
    deleted_count = 0
    failed_count = 0
    freed_bytes = 0
    trash_root = WORKSPACE_TRASH_DIR.resolve()
    trash_batch = trash_root / time.strftime("%Y%m%d-%H%M%S")
    trash_batch_used = False

    # Purge trash batches that outlived the retention window (only soft-deleted leftovers).
    if trash_root.is_dir():
        cutoff = time.time() - WORKSPACE_TRASH_RETENTION_SEC
        try:
            for batch in trash_root.iterdir():
                try:
                    if batch.is_dir() and not batch.is_symlink() and batch.stat().st_mtime < cutoff:
                        shutil.rmtree(batch, ignore_errors=True)
                except OSError:
                    continue
        except OSError:
            pass

    for p in targets:
        try:
            in_work = p.is_relative_to(work_root)
            in_exports = p.is_relative_to(exports_root)
            if p.is_symlink() or not p.is_file() or (not in_work and not in_exports):
                continue
            sz = p.stat().st_size
            rel = p.relative_to(work_root) if in_work else Path("exports_tmp") / p.relative_to(exports_root)
            dest = trash_batch / rel
            if dest.exists():
                dest = dest.with_name(f"{dest.stem}.{uuid.uuid4().hex[:6]}{dest.suffix}")
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(p), str(dest))
            trash_batch_used = True
            deleted_count += 1
            freed_bytes += sz
        except OSError:
            failed_count += 1

    if ADR_DIR.is_dir():
        for sub in sorted(ADR_DIR.rglob("*"), reverse=True):
            if sub.is_dir() and not sub.is_symlink():
                try:
                    sub.rmdir()
                except OSError:
                    pass

    fresh = _scan_workspace_storage(extra_urls=req.keep_urls, min_age_sec=req.min_age_sec, referenced=referenced)
    fresh.pop("_orphan_paths", None)
    return {
        "ok": True,
        "deleted_count": deleted_count,
        "failed_count": failed_count,
        "freed_mb": round(freed_bytes / (1024 ** 2), 2),
        "trashed_count": deleted_count,
        "trash_dir": str(trash_batch) if trash_batch_used else "",
        "trash_retention_days": round(WORKSPACE_TRASH_RETENTION_SEC / 86400, 1),
        "stats": fresh,
    }


def _build_storage_paths_payload() -> Dict[str, Any]:
    resolved = resolve_storage_paths(config_dir=DATA_DIR, is_frozen=IS_FROZEN)
    saved_models = resolved["models_dir"]
    saved_workspace = resolved["workspace_dir"]
    saved_export = resolved["export_dir"]
    _, models_bytes = calc_dir_usage(MODELS_DIR, skip_names=TRANSIENT_SKIP_NAMES)
    _, ws_bytes = calc_dir_usage(WORK_DIR, skip_names=TRANSIENT_SKIP_NAMES)
    restart_required = (saved_models.resolve() != MODELS_DIR.resolve()) or (
        saved_workspace.resolve() != WORK_DIR.resolve()
    )
    return {
        "ok": True,
        "config_file": str(PATHS_CONFIG_FILE),
        "models_dir": str(saved_models),
        "workspace_dir": str(saved_workspace),
        "export_dir": str(saved_export),
        "active_models_dir": str(MODELS_DIR),
        "active_workspace_dir": str(WORK_DIR),
        "default_models_dir": str(resolved["default_models_dir"]),
        "default_workspace_dir": str(resolved["default_workspace_dir"]),
        "default_export_dir": str(resolved["default_export_dir"]),
        "models_source": resolved["models_source"],
        "workspace_source": resolved["workspace_source"],
        "export_source": resolved["export_source"],
        "auto_save_to_export_dir": bool(AUTO_SAVE_EXPORT),
        "models_gb": round(models_bytes / (1024 ** 3), 2),
        "workspace_mb": round(ws_bytes / (1024 ** 2), 1),
        "models_free_gb": round((disk_free_bytes(saved_models) or 0) / (1024 ** 3), 1),
        "workspace_free_gb": round((disk_free_bytes(saved_workspace) or 0) / (1024 ** 3), 1),
        "export_free_gb": round((disk_free_bytes(saved_export) or 0) / (1024 ** 3), 1),
        "restart_required": restart_required,
        "is_frozen": IS_FROZEN,
    }


@app.get("/api/storage/paths")
def api_storage_paths_get():
    return _build_storage_paths_payload()


class StoragePathsUpdateReq(BaseModel):
    models_dir: Optional[str] = None
    workspace_dir: Optional[str] = None
    export_dir: Optional[str] = None
    auto_save_to_export_dir: Optional[bool] = None
    migrate: bool = True


@app.post("/api/storage/paths")
def api_storage_paths_update(req: StoragePathsUpdateReq):
    global USER_EXPORT_DIR, AUTO_SAVE_EXPORT
    resolved = resolve_storage_paths(config_dir=DATA_DIR, is_frozen=IS_FROZEN)
    saved = dict(resolved["saved"])

    next_models = resolved["models_dir"]
    next_workspace = resolved["workspace_dir"]
    next_export = resolved["export_dir"]

    changing_models = False
    changing_workspace = False

    try:
        if req.models_dir is not None:
            cand = validate_directory_target(req.models_dir, label="模型目录", create=False)
            if cand != resolved["models_dir"]:
                if resolved["models_source"] == "env":
                    raise ValueError("模型目录当前由环境变量 SONORA_MODELS_DIR 锁定。")
                next_models = cand
                changing_models = True

        if req.workspace_dir is not None:
            cand = validate_directory_target(req.workspace_dir, label="作品目录", create=False)
            if cand != resolved["workspace_dir"]:
                if resolved["workspace_source"] == "env":
                    raise ValueError("作品目录当前由环境变量 SONORA_WORKSPACE_DIR 锁定。")
                next_workspace = cand
                changing_workspace = True

        if req.export_dir is not None:
            cand = validate_directory_target(req.export_dir, label="导出目录", create=False)
            if cand != resolved["export_dir"] and resolved["export_source"] == "env":
                raise ValueError("导出目录当前由环境变量 SONORA_EXPORT_DIR 锁定。")
            next_export = cand

        ensure_non_overlapping(next_models, next_workspace, "模型目录", "作品目录")
        if req.models_dir is not None and changing_models:
            validate_directory_target(str(next_models), label="模型目录", create=True)
        if req.workspace_dir is not None and changing_workspace:
            validate_directory_target(str(next_workspace), label="作品目录", create=True)
        if req.export_dir is not None and next_export != resolved["export_dir"]:
            validate_directory_target(str(next_export), label="导出目录", create=True)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    migrated: Dict[str, Any] = {}
    if req.migrate and (changing_models or changing_workspace):
        if not _STORAGE_MIGRATION_LOCK.acquire(blocking=False):
            raise HTTPException(
                status_code=409,
                detail="正在执行存储目录迁移，请等待当前迁移完成后再试。",
            )
        try:
            busy_engines = _collect_busy_engines()
            if busy_engines:
                raise HTTPException(
                    status_code=409,
                    detail=f"当前有任务正在运行（{' / '.join(busy_engines)}），请等待完成或取消后再迁移目录。",
                )
            created_targets: List[Path] = []
            try:
                if changing_models:
                    if flash_native.worker.running():
                        try:
                            flash_native.worker.release()
                        except HTTPException as exc:
                            raise HTTPException(status_code=409, detail=f"无法释放 ACE 原生引擎：{exc.detail}") from exc
                    for mgr in (breeze_manager, addon_manager, sfx_manager, local_llm_manager):
                        try:
                            mgr.unload()
                        except Exception as exc:
                            logger.warning("Unload before storage migration failed for %s: %s", type(mgr).__name__, exc)
                    models_target_was_new = (not next_models.exists()) or (next_models.is_dir() and not any(next_models.iterdir()))
                    try:
                        cnt, nbytes = copy_directory_verified(MODELS_DIR, next_models, label="模型目录")
                        if models_target_was_new and cnt > 0:
                            created_targets.append(next_models)
                        migrated["models"] = {"files": cnt, "gb": round(nbytes / (1024 ** 3), 2), "backup_dir": str(MODELS_DIR)}
                    except (ValueError, RuntimeError, OSError) as exc:
                        raise HTTPException(status_code=400, detail=str(exc)) from exc
                if changing_workspace:
                    ws_target_was_new = (not next_workspace.exists()) or (next_workspace.is_dir() and not any(next_workspace.iterdir()))
                    try:
                        cnt, nbytes = copy_directory_verified(WORK_DIR, next_workspace, label="作品目录")
                        if ws_target_was_new and cnt > 0:
                            created_targets.append(next_workspace)
                        migrated["workspace"] = {"files": cnt, "mb": round(nbytes / (1024 ** 2), 1), "backup_dir": str(WORK_DIR)}
                    except (ValueError, RuntimeError, OSError) as exc:
                        raise HTTPException(status_code=400, detail=str(exc)) from exc
            except HTTPException:
                # Roll back copies we created in this request so a failed two-directory migration
                # does not leave tens of GB of unmanaged partial data behind.
                for created in created_targets:
                    try:
                        shutil.rmtree(created, ignore_errors=True)
                    except Exception:
                        pass
                raise
        finally:
            _STORAGE_MIGRATION_LOCK.release()

    if req.models_dir is not None and resolved["models_source"] != "env":
        if next_models == resolved["default_models_dir"]:
            saved.pop("models_dir", None)
        else:
            saved["models_dir"] = str(next_models)
    if req.workspace_dir is not None and resolved["workspace_source"] != "env":
        if next_workspace == resolved["default_workspace_dir"]:
            saved.pop("workspace_dir", None)
        else:
            saved["workspace_dir"] = str(next_workspace)
    if req.export_dir is not None and resolved["export_source"] != "env":
        if next_export == resolved["default_export_dir"]:
            saved.pop("export_dir", None)
        else:
            saved["export_dir"] = str(next_export)
        USER_EXPORT_DIR = next_export
    if req.auto_save_to_export_dir is not None:
        saved["auto_save_to_export_dir"] = bool(req.auto_save_to_export_dir)
        AUTO_SAVE_EXPORT = bool(req.auto_save_to_export_dir)

    save_paths_config(PATHS_CONFIG_FILE, saved)
    out = _build_storage_paths_payload()
    out["migrated"] = migrated
    return out


class StorageFolderReq(BaseModel):
    target: Literal["models", "workspace", "exports"] = "workspace"


@app.post("/api/storage/open-folder")
def api_storage_open_folder(req: StorageFolderReq):
    resolved = resolve_storage_paths(config_dir=DATA_DIR, is_frozen=IS_FROZEN)
    mapping = {
        "models": resolved["models_dir"],
        "workspace": resolved["workspace_dir"],
        "exports": resolved["export_dir"],
    }
    target_path = mapping[req.target]
    try:
        open_directory_in_os(target_path)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"打开目录失败：{exc}") from exc
    return {"ok": True, "path": str(target_path)}


class RevealFileReq(BaseModel):
    path: str = Field(..., min_length=1, max_length=2048)


@app.post("/api/storage/reveal-file")
def api_storage_reveal_file(req: RevealFileReq):
    raw = req.path.strip()
    if not raw or "\x00" in raw:
        raise HTTPException(status_code=400, detail="无效的文件路径。")
    target: Optional[Path] = None
    if raw.startswith(("/workspace_audio/", "/api/")):
        target = resolve_local_audio(raw).resolve()
    else:
        cand = Path(raw).expanduser()
        if not cand.exists() and raw.startswith("/"):
            try:
                target = resolve_local_audio(raw).resolve()
            except HTTPException:
                target = cand.resolve()
        else:
            target = cand.resolve()
    resolved = resolve_storage_paths(config_dir=DATA_DIR, is_frozen=IS_FROZEN)
    allowed_roots = [
        p.resolve()
        for p in (
            resolved["export_dir"],
            resolved["workspace_dir"],
            WORK_DIR,
            USER_EXPORT_DIR,
            RUNTIME_DIR,
        )
    ]
    if not any(target == root or target.is_relative_to(root) for root in allowed_roots):
        raise HTTPException(status_code=403, detail="出于安全限制，仅允许定位导出目录或作品目录内的文件。")
    try:
        if target.is_file():
            reveal_file_in_os(target)
            return {"ok": True, "path": str(target), "revealed": True}
        parent = target if target.is_dir() else target.parent
        if parent.is_dir() and any(parent == root or parent.is_relative_to(root) for root in allowed_roots):
            open_directory_in_os(parent)
            return {"ok": True, "path": str(parent), "revealed": False}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"打开目录失败：{exc}") from exc
    raise HTTPException(status_code=404, detail="目标文件或所在目录不存在。")


@app.post("/api/storage/pick-folder")
def api_storage_pick_folder(req: StorageFolderReq):
    prompts = {
        "models": "选择 Sonora 模型存储目录",
        "workspace": "选择 Sonora 作品与缓存目录",
        "exports": "选择 Sonora 默认导出目录",
    }
    try:
        picked = pick_directory_dialog(prompts[req.target])
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True, "cancelled": picked is None, "path": picked or ""}


MAX_SAVED_COVERS = 12
_PRESET_COVER_FILES = frozenset(
    {
        "sonora_amber_wave.jpg",
        "sonora_midnight_city.jpg",
        "sonora_mist_folk.jpg",
        "sonora_ink_mist.jpg",
        "sonora_vinyl_studio.jpg",
        "sonora_dawn_piano.jpg",
    }
)


def _file_sha256_hex(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _save_artwork_bytes(raw: bytes) -> Dict[str, Any]:
    """Validate image magic bytes and persist to ARTWORK_DIR with SHA-256 deduplication."""
    allowed_exts = {".png", ".jpg", ".jpeg", ".webp"}
    if not raw:
        raise HTTPException(status_code=400, detail="封面图片为空。")
    if len(raw) > 8 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="封面图片不能超过 8 MB。")
    out_ext = cloud_media.validate_image_magic(raw)
    if not out_ext:
        raise HTTPException(status_code=400, detail="文件内容不是有效的 PNG / JPG / WebP 图片。")
    ARTWORK_DIR.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256(raw).hexdigest()
    for existing in ARTWORK_DIR.iterdir():
        if not existing.is_file() or existing.name.startswith("."):
            continue
        if existing.suffix.lower() not in allowed_exts:
            continue
        try:
            if existing.stat().st_size == len(raw) and _file_sha256_hex(existing) == digest:
                os.utime(existing, None)
                return {
                    "ok": True,
                    "cover_url": f"/workspace_audio/artwork/{existing.name}",
                    "deduplicated": True,
                }
        except OSError:
            continue
    fname = f"artwork_{int(time.time())}_{digest[:8]}{out_ext}"
    out_path = ARTWORK_DIR / fname
    out_path.write_bytes(raw)
    return {"ok": True, "cover_url": f"/workspace_audio/artwork/{fname}", "deduplicated": False}


@app.post("/api/music/song/upload-cover")
async def api_music_song_upload_cover(cover: UploadFile = File(...)):
    """Upload PNG/JPEG/WebP album artwork for a song (deduped by SHA-256 so saved slots aren't wasted)."""
    allowed_exts = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}
    orig_name = (cover.filename or "").strip()
    ext = Path(orig_name).suffix.lower()
    ct = (cover.content_type or "").lower()
    if ext not in allowed_exts:
        if "png" in ct:
            ext = ".png"
        elif "webp" in ct:
            ext = ".webp"
        elif "jpeg" in ct or "jpg" in ct:
            ext = ".jpg"
        else:
            raise HTTPException(status_code=400, detail="仅支持 PNG / JPG / WebP 格式的封面图片。")
    max_bytes = 8 * 1024 * 1024
    chunks: List[bytes] = []
    total = 0
    while True:
        chunk = await cover.read(256 * 1024)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise HTTPException(status_code=413, detail="封面图片不能超过 8 MB。")
        chunks.append(chunk)
    raw = b"".join(chunks)
    if not raw:
        raise HTTPException(status_code=400, detail="上传的封面图片为空。")
    return _save_artwork_bytes(raw)


class GenerateCoverReq(BaseModel):
    provider: Optional[Literal["gemini", "openai"]] = None
    model: Optional[str] = Field(default=None, max_length=120)
    title: str = Field(default="", max_length=160)
    style_prompt: str = Field(default="", max_length=800)
    lyrics: str = Field(default="", max_length=4000)
    custom_prompt: str = Field(default="", max_length=1200)


@app.post("/api/music/song/generate-cover")
def api_music_song_generate_cover(req: GenerateCoverReq):
    """Generate a 1:1 album cover via Gemini or official OpenAI and save to ARTWORK_DIR."""
    gemini_key = _resolve_gemini_llm_key()
    openai_key = _resolve_openai_official_key()
    eff_provider = req.provider
    if not eff_provider:
        if gemini_key:
            eff_provider = "gemini"
        elif openai_key:
            eff_provider = "openai"
        else:
            raise HTTPException(
                status_code=400,
                detail="尚未配置生图 API Key。请前往「引擎与设置 → 引擎与模型」配置 Gemini API Key 或官方 OpenAI API Key。",
            )
    prompt = cloud_media.build_album_cover_prompt(
        title=req.title,
        style_prompt=req.style_prompt,
        lyrics=req.lyrics,
        custom_prompt=req.custom_prompt,
    )
    try:
        if eff_provider == "gemini":
            if not gemini_key:
                raise HTTPException(
                    status_code=400,
                    detail="尚未配置 Gemini API Key。请前往「引擎与设置 → 引擎与模型」填写后再试。",
                )
            raw, used_model = cloud_media.generate_cover_gemini(
                gemini_key,
                prompt,
                model=(req.model or "").strip() or cloud_media.GEMINI_IMAGE_MODELS[0],
                http_json_fn=http_json,
            )
        else:
            if not openai_key:
                raise HTTPException(
                    status_code=400,
                    detail="尚未配置官方 OpenAI API Key。请前往「引擎与设置 → 引擎与模型」填写后再试。",
                )
            raw, used_model = cloud_media.generate_cover_openai(
                openai_key,
                prompt,
                model=(req.model or "").strip() or cloud_media.OPENAI_IMAGE_MODELS[0],
                http_json_fn=http_json,
            )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    saved = _save_artwork_bytes(raw)
    return {
        **saved,
        "provider": eff_provider,
        "model": used_model,
        "prompt": prompt,
    }


class OpenAiTtsReq(BaseModel):
    text: str = Field(..., min_length=1, max_length=4096)
    voice: str = Field(default="alloy", max_length=40)
    instructions: str = Field(default="", max_length=1000)
    model: str = Field(default=cloud_media.OPENAI_TTS_MODEL, max_length=80)
    speed: float = Field(default=1.0, ge=0.25, le=4.0)


@app.post("/api/tts/openai")
def api_tts_openai(req: OpenAiTtsReq):
    """Synthesize speech WAV via official OpenAI gpt-4o-mini-tts (OPENAI_API_KEY only)."""
    openai_key = _resolve_openai_official_key()
    if not openai_key:
        raise HTTPException(
            status_code=400,
            detail="尚未配置官方 OpenAI API Key，请前往「引擎与设置 → 引擎与模型」填写。",
        )
    try:
        wav_bytes = cloud_media.synthesize_openai_tts(
            openai_key,
            req.text,
            voice=req.voice,
            instructions=req.instructions,
            model=req.model,
            speed=req.speed,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    TAKES_DIR.mkdir(parents=True, exist_ok=True)
    fname = f"openai_tts_{int(time.time())}_{uuid.uuid4().hex[:6]}.wav"
    out_path = TAKES_DIR / fname
    out_path.write_bytes(wav_bytes)
    _finalize_speech_wav(out_path)
    dur = probe_duration(out_path)
    return {
        "ok": True,
        "audio_url": f"/workspace_audio/takes/{fname}",
        "duration": round(dur, 3),
        "model": req.model.strip() or cloud_media.OPENAI_TTS_MODEL,
        "voice": req.voice.strip().lower() or "alloy",
    }


@app.get("/api/music/covers")
def api_music_list_covers():
    """Return newest unique user-uploaded covers (capped at MAX_SAVED_COVERS) for reuse."""
    allowed = {".png", ".jpg", ".jpeg", ".webp"}
    uploaded: List[Dict[str, Any]] = []
    if ARTWORK_DIR.is_dir():
        candidates = []
        for entry in ARTWORK_DIR.iterdir():
            if not entry.is_file() or entry.name.startswith(".") or entry.suffix.lower() not in allowed:
                continue
            try:
                st = entry.stat()
                candidates.append((st.st_mtime, st.st_size, entry))
            except OSError:
                continue
        candidates.sort(key=lambda t: t[0], reverse=True)
        seen_hashes = set()
        for mtime, size_bytes, entry in candidates:
            try:
                digest = _file_sha256_hex(entry)
            except OSError:
                continue
            if digest in seen_hashes:
                continue
            seen_hashes.add(digest)
            uploaded.append(
                {
                    "filename": entry.name,
                    "cover_url": f"/workspace_audio/artwork/{entry.name}",
                    "size_bytes": size_bytes,
                    "mtime": int(mtime),
                }
            )
            if len(uploaded) >= MAX_SAVED_COVERS:
                break
    return {"ok": True, "max_saved": MAX_SAVED_COVERS, "uploaded": uploaded}


@app.delete("/api/music/covers/{filename}")
def api_music_delete_cover(filename: str):
    """Remove a saved uploaded cover from ARTWORK_DIR with strict traversal guard."""
    clean = (filename or "").strip()
    if not clean or "/" in clean or "\\" in clean or ".." in clean or clean.startswith("."):
        raise HTTPException(status_code=403, detail="非法的封面文件名。")
    if Path(clean).suffix.lower() not in {".png", ".jpg", ".jpeg", ".webp"}:
        raise HTTPException(status_code=400, detail="不支持的封面文件类型。")
    base = ARTWORK_DIR.resolve()
    target = (base / clean).resolve()
    if target.parent != base:
        raise HTTPException(status_code=403, detail="非法的封面文件路径。")
    if not target.is_file():
        raise HTTPException(status_code=404, detail="未找到该封面文件。")
    target.unlink()
    return {"ok": True}


def _clean_song_meta_value(value: Optional[str], max_len: int = 300) -> str:
    if not value:
        return ""
    cleaned = str(value).replace("\x00", "").strip()
    return cleaned[:max_len]


def _build_ffmpeg_meta_args(
    *,
    title: str = "",
    artist: str = "",
    album: str = "",
    year: str = "",
    genre: str = "",
    comment: str = "",
) -> List[str]:
    pairs = [
        ("title", _clean_song_meta_value(title, 200)),
        ("artist", _clean_song_meta_value(artist, 200)),
        ("album", _clean_song_meta_value(album, 200)),
        ("date", _clean_song_meta_value(year, 16)),
        ("genre", _clean_song_meta_value(genre, 120)),
        ("comment", _clean_song_meta_value(comment, 600)),
    ]
    args: List[str] = []
    for k, v in pairs:
        if v:
            args.extend(["-metadata", f"{k}={v}"])
    return args


def _write_wav_metadata_inplace(
    wav_path: Path,
    *,
    title: str = "",
    artist: str = "",
    album: str = "",
    year: str = "",
    genre: str = "",
    comment: str = "",
) -> bool:
    meta_args = _build_ffmpeg_meta_args(
        title=title,
        artist=artist,
        album=album,
        year=year,
        genre=genre,
        comment=comment,
    )
    if not meta_args:
        return False
    tmp_wav = wav_path.with_name(f".{wav_path.stem}.meta.{uuid.uuid4().hex[:6]}.wav")
    try:
        run_ffmpeg(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(wav_path),
                "-map",
                "0:a:0",
                "-c:a",
                "copy",
                "-map_metadata",
                "-1",
                *meta_args,
                str(tmp_wav),
            ],
            err_prefix="Failed to write WAV metadata",
        )
        os.replace(tmp_wav, wav_path)
        return True
    except Exception as exc:
        logger.warning("WAV metadata write skipped for %s: %s", wav_path.name, exc)
        tmp_wav.unlink(missing_ok=True)
        return False


def _resolve_artwork_file(cover_url: Optional[str]) -> Optional[Path]:
    raw = (cover_url or "").strip()
    if not raw:
        return None
    if raw.startswith("http://") or raw.startswith("https://"):
        parsed = urllib.parse.urlparse(raw)
        raw = parsed.path or ""
    norm = raw.lstrip("/")
    if norm.startswith("covers/"):
        rel = norm[len("covers/"):]
        if not rel or "/" in rel or "\\" in rel or ".." in rel or rel not in _PRESET_COVER_FILES:
            raise HTTPException(status_code=403, detail="非法的预设封面路径。")
        for root in (WEB_DIST_DIR / "covers", APP_BUNDLE_DIR / "frontend" / "public" / "covers"):
            base = root.resolve()
            cand = (base / rel).resolve()
            if cand.parent == base and cand.is_file():
                return cand
        raise HTTPException(status_code=404, detail="未找到预设封面图片文件。")
    if not norm.startswith("workspace_audio/artwork/"):
        raise HTTPException(status_code=400, detail="封面路径无效，请重新上传封面图片。")
    rel = norm[len("workspace_audio/artwork/"):]
    if not rel or "/" in rel or "\\" in rel or ".." in rel:
        raise HTTPException(status_code=403, detail="非法的封面文件路径。")
    base = ARTWORK_DIR.resolve()
    target = (base / rel).resolve()
    if target.parent != base or not target.is_file():
        raise HTTPException(status_code=404, detail="未找到封面图片文件。")
    return target


def _prepare_cover_for_embed(cover_path: Path, tmp_dir: Path, fmt: Literal["mp3", "flac"]) -> Path:
    ext = cover_path.suffix.lower()
    if ext in (".jpg", ".jpeg", ".png"):
        return cover_path
    out_img = tmp_dir / ("cover.png" if fmt == "flac" else "cover.jpg")
    cmd = ["ffmpeg", "-y", "-i", str(cover_path)]
    if fmt == "mp3":
        cmd.extend(["-q:v", "2"])
    cmd.append(str(out_img))
    run_ffmpeg(cmd, err_prefix="Failed to convert cover artwork")
    return out_img


def _safe_export_stem(title: str, fallback: str) -> str:
    raw = _clean_song_meta_value(title, 100) or fallback
    sanitized = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "_", raw).strip(" .")
    return sanitized or fallback


@app.post("/api/music/song/export")
def api_music_song_export(req: SongExportReq):
    """Export a song as WAV (text tags), MP3 320k (ID3v2.3 + cover), or FLAC (Vorbis + cover)."""
    src = resolve_local_audio(req.audio_url.strip())
    fmt = req.format
    cover_src: Optional[Path] = None
    if fmt in ("mp3", "flac") and req.cover_url.strip():
        cover_src = _resolve_artwork_file(req.cover_url)

    tmp_dir = Path(tempfile.mkdtemp(prefix="sonora_song_export_"))
    try:
        out_path = tmp_dir / f"export.{fmt}"
        meta_args = _build_ffmpeg_meta_args(
            title=req.title,
            artist=req.artist,
            album=req.album,
            year=req.year,
            genre=req.genre,
            comment=req.comment,
        )
        cover_embed: Optional[Path] = None
        if cover_src is not None and fmt in ("mp3", "flac"):
            cover_embed = _prepare_cover_for_embed(cover_src, tmp_dir, fmt)

        if re.fullmatch(r"flash_[0-9a-f]{32}\.wav", src.name):
            from native_audio import validate_wav
            validate_wav(src)
        cmd: List[str] = ["ffmpeg", "-y", "-xerror", "-i", str(src)]
        if cover_embed is not None:
            cmd.extend(["-i", str(cover_embed)])
        trim_end: Optional[float] = None
        if req.trim_end_sec is not None and math.isfinite(float(req.trim_end_sec)):
            src_dur = probe_duration(src) or 0.0
            trim_end = float(req.trim_end_sec)
            if src_dur > 0.5:
                trim_end = min(src_dur, trim_end)
            trim_end = max(0.5, trim_end)
            cmd.extend(["-t", f"{trim_end:.3f}"])
        fade_sec = max(0.0, min(15.0, float(req.fade_out_sec or 0.0)))
        if fade_sec > 0.05:
            eff_end = trim_end if trim_end is not None else (probe_duration(src) or 0.0)
            if eff_end > 0.5:
                eff_fade = min(fade_sec, eff_end * 0.5)
                fade_start = max(0.0, eff_end - eff_fade)
                cmd.extend(["-af", f"afade=t=out:st={fade_start:.3f}:d={eff_fade:.3f}"])
            else:
                fade_sec = 0.0
        cmd.extend(["-map", "0:a:0"])
        if cover_embed is not None:
            cmd.extend(
                [
                    "-map",
                    "1:v:0",
                    "-c:v",
                    "copy",
                    "-disposition:v:0",
                    "attached_pic",
                    "-metadata:s:v",
                    "title=Album cover",
                    "-metadata:s:v",
                    "comment=Cover (front)",
                ]
            )
        cmd.extend(["-map_metadata", "-1", *meta_args])
        if fmt == "wav":
            is_wav_pcm = src.suffix.lower() == ".wav"
            can_copy = is_wav_pcm and trim_end is None and fade_sec <= 0.05
            if can_copy:
                wav_codec = "copy"
            else:
                sampwidth = 2
                if is_wav_pcm:
                    try:
                        with wave.open(str(src), "rb") as wf:
                            sampwidth = wf.getsampwidth()
                    except (wave.Error, OSError, EOFError):
                        sampwidth = 2
                wav_codec = "pcm_s24le" if sampwidth == 3 else ("pcm_s32le" if sampwidth == 4 else "pcm_s16le")
            cmd.extend(["-c:a", wav_codec])
            media_type = "audio/wav"
        elif fmt == "mp3":
            cmd.extend(["-c:a", "libmp3lame", "-b:a", "320k", "-id3v2_version", "3"])
            media_type = "audio/mpeg"
        else:
            cmd.extend(["-c:a", "flac", "-compression_level", "5"])
            media_type = "audio/flac"

        cmd.append(str(out_path))
        run_ffmpeg(cmd, err_prefix=f"Failed to export {fmt.upper()}")

        if not out_path.is_file() or not ((probe_duration(out_path) or 0) > 0):
            raise HTTPException(422, "导出音频无效，未保存")
        stem = _safe_export_stem(req.title, src.stem or "sonora_song")
        should_save_local = (
            bool(req.save_to_export_dir)
            if req.save_to_export_dir is not None
            else bool(AUTO_SAVE_EXPORT)
        )
        if should_save_local:
            dest = unique_export_path(USER_EXPORT_DIR, f"{stem}.{fmt}")
            try:
                shutil.copy2(out_path, dest)
            except Exception:
                dest.unlink(missing_ok=True)
                raise
            shutil.rmtree(tmp_dir, ignore_errors=True)
            return {
                "ok": True,
                "saved_path": str(dest),
                "filename": dest.name,
                "format": fmt,
            }

        headers = _build_download_headers(stem, fmt, "sonora_song")
        return FileResponse(
            out_path,
            media_type=media_type,
            headers=headers,
            background=BackgroundTask(shutil.rmtree, tmp_dir, True),
        )
    except Exception:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise


remote_manager = RemoteControlManager(
    ServerBackendBridge(sys.modules[__name__]),
    state_path=Path(os.environ.get("SONORA_REMOTE_STATE_FILE", "").strip() or (DATA_DIR / "remote_state.json")),
)
register_desktop_remote_routes(app, remote_manager)

app.mount("/demo_audio", StaticFiles(directory=str(DEMO_DIR), check_dir=False), name="demo_audio")
app.mount("/workspace_audio/assets", StaticFiles(directory=str(WORK_DIR / "assets"), check_dir=False), name="workspace_assets")
app.mount("/workspace_audio/takes", StaticFiles(directory=str(TAKES_DIR), check_dir=False), name="workspace_takes")
app.mount("/workspace_audio/voices", StaticFiles(directory=str(VOICES_DIR), check_dir=False), name="workspace_voices")
app.mount("/workspace_audio/adr", StaticFiles(directory=str(ADR_DIR), check_dir=False), name="workspace_adr")
app.mount("/workspace_audio/sfx", StaticFiles(directory=str(SFX_DIR), check_dir=False), name="workspace_sfx")
app.mount("/workspace_audio/songs", StaticFiles(directory=str(SONGS_DIR), check_dir=False), name="workspace_songs")
app.mount("/workspace_audio/covers", StaticFiles(directory=str(COVERS_DIR), check_dir=False), name="workspace_covers")
app.mount("/workspace_audio/artwork", StaticFiles(directory=str(ARTWORK_DIR), check_dir=False), name="workspace_artwork")
app.mount("/workspace_audio/vc", StaticFiles(directory=str(VC_DIR), check_dir=False), name="workspace_vc")


@app.middleware("http")
async def _workspace_audio_revalidate(request: Request, call_next):
    response = await call_next(request)
    if request.url.path.startswith("/workspace_audio/"):
        response.headers.setdefault("Cache-Control", "no-cache")
    return response


# ---------------------------------------------------------------------------
# Sonora Producer Agent (L3 runtime): durable sessions, run loop, SSE events,
# memory/taste profile, project versions and verification traces.
# ---------------------------------------------------------------------------
from agent_api import agent_router  # noqa: E402
from agent_runtime import AgentRuntime  # noqa: E402
from agent_server_backend import SonoraAgentBackend  # noqa: E402
from agent_store import AgentStore  # noqa: E402

AGENT_DIR = Path(os.environ.get("SONORA_AGENT_DIR", "").strip() or (DATA_DIR / "agent"))
agent_store = AgentStore(AGENT_DIR, db_path=AGENT_DIR / "agent.db")
agent_backend = SonoraAgentBackend(sys.modules[__name__])
agent_runtime = AgentRuntime(agent_store, llm_call=call_llm_json)
try:
    agent_runtime.recover_stale_runs()
except Exception as _agent_recover_exc:
    print(f"[agent] stale run recovery skipped: {_agent_recover_exc}")
app.include_router(agent_router(agent_store, agent_runtime, agent_backend))


if __name__ == "__main__":
    import multiprocessing

    multiprocessing.freeze_support()
    _host = os.environ.get("HOST", "127.0.0.1").strip() or "127.0.0.1"
    _port = int(os.environ.get("PORT", "8788") or "8788")
    uvicorn.run(app, host=_host, port=_port)
