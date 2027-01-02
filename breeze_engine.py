"""Managed local Breeze-TTS-2 engine powered by audio.cpp (Metal / CPU)."""

from __future__ import annotations

import atexit
import base64
import binascii
from collections import deque
import gzip
import hashlib
import http.client
import json
import logging
import math
import os
import platform
import re
import shutil
import signal
import subprocess
import sys
import tarfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable, Dict, Iterator, List, Optional, Tuple

import model_download
from download_mirrors import resolve_download_urls
from speech_addons import parse_speech_sse_line

logger = logging.getLogger("sonora.breeze")
IS_WINDOWS = sys.platform == "win32"
AUDIOCPP_BIN_NAME = "audiocpp_server.exe" if IS_WINDOWS else "audiocpp_server"
MAX_LOG_BYTES = 2 * 1024 * 1024


def _sha256_file(path: Path, chunk_bytes: int = 1024 * 1024) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        while True:
            chunk = fh.read(chunk_bytes)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def _subprocess_kwargs(new_group: bool = False, text: bool = False) -> Dict[str, Any]:
    """Return cross-platform subprocess kwargs (hides console window & enforces UTF-8 on Windows)."""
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

AUDIOCPP_MAC_VERSION = "v0.9.10-preview"
AUDIOCPP_WIN_VERSION = "v0.9.10-preview"
AUDIOCPP_VERSION = (
    AUDIOCPP_MAC_VERSION
    if (sys.platform == "darwin" and platform.machine() == "arm64")
    else AUDIOCPP_WIN_VERSION
)
AUDIOCPP_MAC_ARM64_URL = (
    "https://github.com/0xShug0/audio.cpp/releases/download/v0.9.10-preview/"
    "audio-v0.9.10-preview-bin-macos-arm64-metal.tar.gz"
)
AUDIOCPP_MAC_ARM64_SIZE_BYTES = 47503546
AUDIOCPP_MAC_ARM64_SHA256 = (
    "090b762746f191343b185a98378f4c2c69d916f28d4a0cf5c943a90a6414fc9d"
)
AUDIOCPP_MAC_ARM64_GZ_SHA256 = AUDIOCPP_MAC_ARM64_SHA256
AUDIOCPP_WIN_VULKAN_URL = (
    "https://github.com/0xShug0/audio.cpp/releases/download/v0.9.10-preview/"
    "audio-v0.9.10-preview-bin-windows-x64-vulkan-portable.zip"
)
AUDIOCPP_WIN_VULKAN_SIZE_BYTES = 60376256
AUDIOCPP_WIN_VULKAN_SHA256 = (
    "3a80ed863d0e1fd348e27234ee64f9846135f12c135acd8e770a66658374e5b2"
)
AUDIOCPP_WIN_CPU_URL = (
    "https://github.com/0xShug0/audio.cpp/releases/download/v0.9.10-preview/"
    "audio-v0.9.10-preview-bin-windows-x64-cpu-portable.zip"
)
AUDIOCPP_WIN_CPU_SIZE_BYTES = 43041333
AUDIOCPP_WIN_CPU_SHA256 = (
    "31a4b8efeeaedd77214d04f3b8e41374ff15028bcae4367d7847befac25b8bf4"
)
AUDIOCPP_WIN_CUDA_URL = (
    "https://github.com/0xShug0/audio.cpp/releases/download/v0.9.10-preview/"
    "audio-v0.9.10-preview-bin-windows-x64-cuda12.4.zip"
)
AUDIOCPP_WIN_CUDA_SIZE_BYTES = 480756143
AUDIOCPP_WIN_CUDA_SHA256 = (
    "cc7571c5a2181002818d93a47e98d3aa3a99fa69b6f0ac956e8a6ccaa843872d"
)

HF_MODEL_LEGACY_REVISION = "dc6fecccc2b0c6bdda0a8b2f38fa61394fee0b9c"
HF_MODEL_LEGACY_SHA256 = "0de52d61560f9f6b2dfeca79f9100f8fce0c2b17c52ec30622e23e150df1ad88"
HF_MODEL_LEGACY_SIZE_BYTES = 5079668352

HF_MODEL_REPO = "audio-cpp/audio.cpp-gguf"
HF_MODEL_REVISION = "b0cc520b36ebcf0434a97184224a670677379895"
HF_MODEL_SUBPATH = "Breeze-TTS-2-GGUF/breeze-tts-2-q8_0.gguf"
HF_MODEL_URL = (
    f"https://huggingface.co/{HF_MODEL_REPO}/resolve/{HF_MODEL_REVISION}/{HF_MODEL_SUBPATH}"
)
# Pinned SHA-256 / size of breeze-tts-2-q8_0.gguf at HF_MODEL_REVISION (HuggingFace LFS oid).
HF_MODEL_SHA256 = "b17b89b1c21107c44e8d556ab0a856d7acd06bdd0c914e68e0e57f6e33f555a3"
HF_MODEL_SIZE_BYTES = 5079670336

# Updated audio-cpp/audio.cpp-gguf commit with optional max-quality BF16 weights.
HF_MODEL_BF16_REVISION = "b0cc520b36ebcf0434a97184224a670677379895"
HF_MODEL_BF16_SUBPATH = "Breeze-TTS-2-GGUF/breeze-tts-2-bf16.gguf"
HF_MODEL_BF16_URL = (
    f"https://huggingface.co/{HF_MODEL_REPO}/resolve/{HF_MODEL_BF16_REVISION}/{HF_MODEL_BF16_SUBPATH}"
)
HF_MODEL_BF16_SHA256 = "5620623371e2011e9bb22389f12252d3969061adad139b3cdda6b1473a82a0d5"
HF_MODEL_BF16_SIZE_BYTES = 7342918784
HF_MODEL_Q8_UPDATED_SIZE_BYTES = HF_MODEL_SIZE_BYTES
HF_MODEL_Q8_UPDATED_SHA256 = HF_MODEL_SHA256

BREEZE_SAMPLE_RATE = 24000
BREEZE_MODEL_VARIANTS = ("q8_0", "bf16")
BREEZE_MODEL_VARIANT_SPECS: Dict[str, Dict[str, Any]] = {
    "q8_0": {
        "id": "q8_0",
        "filename": "breeze-tts-2-q8_0.gguf",
        "url": HF_MODEL_URL,
        "size_bytes": HF_MODEL_SIZE_BYTES,
        "sha256": HF_MODEL_SHA256,
        "size_gb": round(HF_MODEL_SIZE_BYTES / (1024.0 ** 3), 2),
        "label_zh": "Q8_0 标准高质量 (4.73 GB)",
        "label_en": "Q8_0 Standard High Quality (4.73 GB)",
    },
    "bf16": {
        "id": "bf16",
        "filename": "breeze-tts-2-bf16.gguf",
        "url": HF_MODEL_BF16_URL,
        "size_bytes": HF_MODEL_BF16_SIZE_BYTES,
        "sha256": HF_MODEL_BF16_SHA256,
        "size_gb": round(HF_MODEL_BF16_SIZE_BYTES / (1024.0 ** 3), 2),
        "label_zh": "BF16 原精度最高音质 (6.84 GB)",
        "label_en": "BF16 Full Precision Max Quality (6.84 GB)",
    },
}

DEFAULT_BREEZE_PORT = 17868
DEFAULT_MODEL_ID = "breeze-tts-2-local"

_LOOPBACK_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))
_DEVICE_PROBE_CACHE: Dict[Tuple[str, int], dict] = {}
_BINARY_VERSION_CACHE: Dict[Tuple[str, int], str] = {}
# Device discovery can hold its single-flight lock for five seconds. Version
# cache reads are on the status path and must never wait for that subprocess.
_DEVICE_PROBE_LOCK = threading.Lock()
_VERSION_CACHE_LOCK = threading.Lock()


def parse_version_tuple(ver: str) -> Tuple[int, int, int, int, int]:
    m = re.search(
        r"(\d+)\.(\d+)\.(\d+)(?:-(preview|alpha\d*|beta\d*|rc\d*)|-mr(\d+))?",
        ver or "",
        re.IGNORECASE,
    )
    if not m:
        return (0, 0, 0, 0, 0)
    is_prerelease = bool(m.group(4))
    mr_num = int(m.group(5) or 0)
    return (int(m.group(1)), int(m.group(2)), int(m.group(3)), 0 if is_prerelease else 1, mr_num)


def is_binary_at_least(ver: str, min_ver: str = AUDIOCPP_VERSION) -> bool:
    return parse_version_tuple(ver) >= parse_version_tuple(min_ver)


def probe_binary_version(binary: Optional[Path]) -> str:
    """Return audiocpp_server version string (e.g. 'v0.9.10-preview'), cached by (path, mtime)."""
    if binary is None or not binary.is_file():
        return ""
    try:
        resolved = binary.resolve()
        cache_key = (str(resolved), resolved.stat().st_mtime_ns)
    except OSError:
        return ""
    with _VERSION_CACHE_LOCK:
        cached = _BINARY_VERSION_CACHE.get(cache_key)
    if cached is not None:
        return cached

    detected = ""
    try:
        proc = subprocess.run(
            [str(resolved), "--version"],
            capture_output=True,
            text=True,
            timeout=3,
            check=False,
            **_subprocess_kwargs(text=True),
        )
        combined = f"{proc.stdout or ''}\n{proc.stderr or ''}"
        if "f259fede" in combined:
            detected = "v0.9.9-sonora-f259fede"
        elif "97ec890" in combined:
            detected = "v0.9.9-97ec890"
        else:
            m = re.search(
                r"v?(\d+\.\d+\.\d+(?:-(?:preview|alpha\d*|beta\d*|rc\d*|mr\d+(?:-[a-z0-9]+)?|sonora-[a-z0-9]+))?)",
                combined,
                re.IGNORECASE,
            )
            if m:
                detected = f"v{m.group(1).lower()}"
    except Exception:
        pass
    if not detected:
        # Fallback: infer from parent directory name (e.g. .../audio-cpp/0.9.10-preview/darwin-arm64/audiocpp_server)
        for part in reversed(resolved.parts):
            m = re.fullmatch(r"v?(\d+\.\d+\.\d+(?:-preview)?)", part, re.IGNORECASE)
            if m:
                detected = f"v{m.group(1).lower()}"
                break
    with _VERSION_CACHE_LOCK:
        _BINARY_VERSION_CACHE[cache_key] = detected
    return detected


def _default_device_hint() -> dict:
    sys_name = platform.system()
    if sys_name == "Darwin" and platform.machine() == "arm64":
        return {"backend": "metal", "device": 0, "device_name": "Apple Metal", "devices": []}
    if sys_name == "Windows":
        return {"backend": "cpu", "device": 0, "device_name": "Windows CUDA / Vulkan / CPU", "devices": []}
    if sys_name == "Linux":
        return {"backend": "cpu", "device": 0, "device_name": "Linux CPU", "devices": []}
    return {"backend": "cpu", "device": 0, "device_name": "CPU", "devices": []}


def _has_cjk(text: str) -> bool:
    return bool(re.search(r"[\u4e00-\u9fff]", text or ""))


def _is_executable_file(path: Path) -> bool:
    if not path.is_file():
        return False
    if IS_WINDOWS:
        return True
    return os.access(path, os.X_OK)


def find_audiocpp_binary(base_dir: Path, models_dir: Optional[Path] = None) -> Optional[Path]:
    """Locate audiocpp_server[.exe] binary from managed bin (>= AUDIOCPP_VERSION), env, workspace, or PATH."""
    models_root = Path(models_dir) if models_dir is not None else (base_dir / "models")
    managed_bin = models_root / "breeze" / "bin" / AUDIOCPP_BIN_NAME
    if _is_executable_file(managed_bin) and is_binary_at_least(probe_binary_version(managed_bin), AUDIOCPP_VERSION):
        return managed_bin

    candidates: List[Path] = []
    val = os.environ.get("BREEZE_AUDIOCPP_BIN", "").strip()
    if val:
        candidates.append(Path(val))
    val = os.environ.get("BREEZE_AUDIOCPP_DIR", "").strip()
    if val:
        candidates.append(Path(val) / AUDIOCPP_BIN_NAME)

    candidates.append(managed_bin)

    which_bin = shutil.which(AUDIOCPP_BIN_NAME)
    if which_bin:
        candidates.append(Path(which_bin))

    for cand in candidates:
        if _is_executable_file(cand):
            return cand
    return None


def find_breeze_model(
    base_dir: Path,
    models_dir: Optional[Path] = None,
    variant: Optional[str] = None,
) -> Optional[Path]:
    """Locate Breeze-TTS-2 GGUF (`q8_0` or `bf16`) from env, workspace, or HuggingFace cache."""
    models_root = Path(models_dir) if models_dir is not None else (base_dir / "models")
    var = str(variant or "q8_0").strip().lower()
    if var not in BREEZE_MODEL_VARIANT_SPECS:
        var = "q8_0"
    target_filename = BREEZE_MODEL_VARIANT_SPECS[var]["filename"]

    env_val = os.environ.get("BREEZE_MODEL_PATH", "").strip()
    if env_val:
        p = Path(env_val)
        if p.is_file():
            low_name = p.name.lower()
            if variant is None:
                return p
            if var == "bf16" and "bf16" in low_name:
                return p
            if var == "q8_0" and "bf16" not in low_name:
                return p
        if p.is_dir():
            inner = p / target_filename
            if inner.is_file():
                return inner

    ws_model = models_root / "breeze" / target_filename
    if ws_model.is_file():
        return ws_model

    hf_snaps = (
        Path.home()
        / ".cache"
        / "huggingface"
        / "hub"
        / "models--audio-cpp--audio.cpp-gguf"
        / "snapshots"
    )
    if hf_snaps.is_dir():
        for snap in sorted(hf_snaps.iterdir(), reverse=True):
            bdir = snap / "Breeze-TTS-2-GGUF"
            if not bdir.is_dir():
                continue
            if var == "bf16":
                for name in (
                    "breeze-tts-2-bf16.gguf",
                    f".breeze-tts-2-bf16-{HF_MODEL_BF16_REVISION[:12]}.audiocpp.gguf",
                ):
                    cand = bdir / name
                    if cand.is_file():
                        return cand
            else:
                for name in (
                    "breeze-tts-2-q8_0.gguf",
                    f".breeze-tts-2-q8_0-{HF_MODEL_REVISION[:12]}.audiocpp.gguf",
                    f".breeze-tts-2-q8_0-{HF_MODEL_LEGACY_REVISION[:12]}.audiocpp.gguf",
                ):
                    cand = bdir / name
                    if cand.is_file():
                        return cand
                for cand in sorted(bdir.glob("*.gguf")):
                    if cand.is_file() and "bf16" not in cand.name.lower():
                        return cand
    return None


def materialize_gguf_path(model_file: Path) -> Path:
    """Ensure audio.cpp receives a real .gguf path (not a symlink to an extensionless HF blob)."""
    resolved = model_file.resolve()
    if resolved.suffix.lower() == ".gguf":
        return model_file
    if model_file.suffix.lower() != ".gguf":
        raise RuntimeError(f"audio.cpp model must be a .gguf file: {model_file}")

    alias = model_file.with_name(
        f".{model_file.stem}-{HF_MODEL_REVISION[:12]}.audiocpp.gguf"
    )

    def _link(target_alias: Path) -> Path:
        for attempt in range(2):
            try:
                os.link(resolved, target_alias)
                return target_alias
            except FileExistsError:
                if (
                    not target_alias.is_symlink()
                    and target_alias.is_file()
                    and os.path.samefile(resolved, target_alias)
                ):
                    return target_alias
                if attempt == 0 and target_alias.is_symlink():
                    target_alias.unlink()
                    continue
                raise RuntimeError(f"Model alias points to a different file: {target_alias}") from None
        raise RuntimeError(f"Could not create model alias: {target_alias}")

    try:
        return _link(alias)
    except OSError:
        fallback_alias = resolved.with_name(
            f".{resolved.name}-{HF_MODEL_REVISION[:12]}.audiocpp.gguf"
        )
        return _link(fallback_alias)


def parse_devices_output(output: str) -> dict:
    """Parse `audiocpp_server --list-devices` stdout into backend + device_name."""
    devices: List[dict] = []
    for raw in (output or "").splitlines():
        line = raw.strip()
        registry, colon, detail = line.partition(":")
        if not colon or registry not in {"MTL", "Metal", "CPU", "CUDA", "HIP", "ROCm", "Vulkan"}:
            continue
        idx_str, _, rest = detail.strip().partition(" ")
        if not idx_str.isdigit():
            continue
        kind_start = rest.rfind("[")
        kind = rest[kind_start + 1 : -1].strip().upper() if kind_start >= 0 and rest.endswith("]") else "CPU"
        name_part = rest[:kind_start].strip() if kind_start >= 0 else rest.strip()
        if len(name_part) >= 2 and name_part[0] == '"' and name_part[-1] == '"':
            name_part = name_part[1:-1]
        backend = "metal" if registry in {"MTL", "Metal"} else ("cpu" if kind == "CPU" else registry.lower())
        devices.append({"registry": registry, "backend": backend, "index": int(idx_str), "name": name_part, "kind": kind})

    metal_devs = [d for d in devices if d["backend"] == "metal" and d["kind"] != "CPU"]
    if metal_devs:
        chosen = metal_devs[0]
        return {"backend": "metal", "device": chosen["index"], "device_name": chosen["name"] or "Apple Metal", "devices": devices}
    gpu_devs = [d for d in devices if d["backend"] in ("cuda", "vulkan", "hip", "rocm") and d["kind"] != "CPU"]
    if gpu_devs:
        gpu_devs.sort(key=lambda d: 0 if d["backend"] == "cuda" else 1)
        chosen = gpu_devs[0]
        return {"backend": chosen["backend"], "device": chosen["index"], "device_name": chosen["name"] or chosen["backend"].upper(), "devices": devices}
    cpu_devs = [d for d in devices if d["backend"] == "cpu"]
    if cpu_devs:
        chosen = cpu_devs[0]
        return {"backend": "cpu", "device": chosen["index"], "device_name": chosen["name"] or "CPU", "devices": devices}
    return {"backend": "cpu", "device": 0, "device_name": "CPU", "devices": devices}


def probe_devices(binary: Path) -> dict:
    """Run `audiocpp_server --list-devices` to detect Metal/CPU, single-flight and cached by binary mtime."""
    try:
        key = (str(binary.resolve()), binary.stat().st_mtime_ns)
    except OSError:
        key = None
    if key is not None and key in _DEVICE_PROBE_CACHE:
        return dict(_DEVICE_PROBE_CACHE[key])
    with _DEVICE_PROBE_LOCK:
        if key is not None and key in _DEVICE_PROBE_CACHE:
            return dict(_DEVICE_PROBE_CACHE[key])
        try:
            proc = subprocess.run(
                [str(binary), "--list-devices"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=5,
                check=False,
                **_subprocess_kwargs(),
            )
            if proc.returncode == 0 and proc.stdout.strip():
                parsed = parse_devices_output(proc.stdout)
                if key is not None:
                    _DEVICE_PROBE_CACHE[key] = dict(parsed)
                return parsed
        except Exception:
            pass
    return _default_device_hint()


def adapt_text_for_breeze(text: str, style: str = "") -> Tuple[str, str]:
    """Convert Gemini vocal cue tags into Breeze-TTS-2 native inline tags."""
    raw = str(text or "")
    cjk = _has_cjk(raw)
    adj_style = str(style or "").strip()

    if re.search(r"<whispers>", raw, re.IGNORECASE):
        raw = re.sub(r"<whispers>", "", raw, flags=re.IGNORECASE)
        if "whisper" not in adj_style.lower() and "耳语" not in adj_style:
            whisper_cue = "轻声耳语" if (cjk and (not adj_style or _has_cjk(adj_style))) else "soft whispered voice"
            adj_style = f"{adj_style}, {whisper_cue}".strip(", ")

    replacements = [
        (r"<short pause>", "，" if cjk else ", "),
        (r"<long pause>", "……" if cjk else "... "),
        (r"<laugh>", "[笑]" if cjk else "(laugh)"),
        (r"<chuckle>", "[轻笑]" if cjk else "(chuckle)"),
        (r"<(?:sigh|exhales)>", "[叹气]" if cjk else "(sigh)"),
        (r"<gasp>", "[吸气]" if cjk else "(gasp)"),
        (r"<cough>", "[咳嗽]" if cjk else "(cough)"),
        (r"<throat-clearing>", "[清嗓子]" if cjk else "(clears throat)"),
        (r"<(?:breath|heavy breath)>", ""),
    ]
    for pat, rep in replacements:
        raw = re.sub(pat, rep, raw, flags=re.IGNORECASE)

    # Strip any remaining unknown <...> tags and |backchannel| pipes
    raw = re.sub(r"<[^>]+>", "", raw)
    raw = re.sub(r"\|([^|]+)\|", r"\1", raw)
    raw = re.sub(r"[ \t]{2,}", " ", raw).strip()
    return raw, adj_style


def build_speech_payload(
    model_id: str,
    text: str,
    instructions: str = "",
    ref_audio_path: Optional[Path] = None,
    ref_text: str = "",
    guidance_scale: Optional[float] = None,
    seed: Optional[int] = None,
    stream: bool = False,
    text_chunk_mode: str = "tag_aware",
    stream_chunk_policy: str = "grow",
    stream_frames_per_event: int = 16,
    stream_lookahead_margin: int = 0,
    options: Optional[Dict[str, Any]] = None,
) -> dict:
    """Build the verified audio.cpp `/v1/audio/speech` JSON payload for Breeze-TTS-2.

    Contracts enforced:
    - Always sets `options.text_chunk_mode` (default `"tag_aware"`) so inline cues
      like `[笑]` / `[叹气]` / `(laugh)` are never split across chunk boundaries.
    - Never sends both `"instruct"` and `"instructions"` (top-level uses `"instructions"` only).
    - Validates `guidance_scale >= 0.0` when provided.
    - When `stream=True`, sets `stream=True`, `stream_format="sse"`, `response_format="pcm"`
      (never `"json"`), plus `stream_chunk_policy`, `stream_frames_per_event`, and
      `stream_lookahead_margin` inside `options`.
    """
    opts: Dict[str, Any] = dict(options or {})
    chunk_mode = str(text_chunk_mode or "tag_aware").strip() or "tag_aware"
    opts["text_chunk_mode"] = chunk_mode

    payload: Dict[str, Any] = {
        "model": model_id,
        "input": text,
    }
    if instructions and instructions.strip():
        payload["instructions"] = instructions.strip()
        # Never send conflicting instruct alongside instructions.
        opts.pop("instruct", None)
    if ref_audio_path is not None:
        payload["voice_ref"] = {"type": "path", "path": str(ref_audio_path)}
        if ref_text and ref_text.strip():
            payload["reference_text"] = ref_text.strip()
    if guidance_scale is not None:
        gs = float(guidance_scale)
        if not math.isfinite(gs) or gs < 0.0:
            raise ValueError(f"guidance_scale must be >= 0.0, got {guidance_scale}")
        payload["guidance_scale"] = gs
    if seed is not None:
        payload["seed"] = int(seed)

    if stream:
        payload["stream"] = True
        payload["stream_format"] = "sse"
        payload["response_format"] = "pcm"
        opts["stream_chunk_policy"] = str(stream_chunk_policy or "grow")
        opts["stream_frames_per_event"] = int(stream_frames_per_event)
        opts["stream_lookahead_margin"] = int(stream_lookahead_margin)
    else:
        payload["response_format"] = "json"

    payload["options"] = opts
    return payload


class BreezeTTSManager:
    """Manages local audiocpp_server lifecycle, install, and inference."""

    def __init__(self, base_dir: Path, work_dir: Path, models_dir: Optional[Path] = None) -> None:
        self.base_dir = base_dir
        self.models_root = Path(models_dir).resolve() if models_dir is not None else (base_dir / "models")
        self.work_dir = work_dir
        self.work_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        # Separate lock for cold-start lifecycle: held while spawning/waiting for the
        # child process to become healthy (up to 45s). get_status()/shutdown() only
        # take self._lock so status polling is never blocked by a cold start.
        self._start_lock = threading.Lock()
        self._infer_lock = threading.Lock()
        self._proc: Optional[subprocess.Popen] = None
        self._port: int = self._resolve_port()
        self._model_id: str = DEFAULT_MODEL_ID
        self._running_variant: Optional[str] = None
        self._device_info: Optional[dict] = None
        self._probe_started: bool = False
        self._probe_started_at: float = 0.0
        self._probe_done: bool = False
        self._pre_upgrade_hook: Optional[Any] = None
        self._before_start_hook: Optional[Any] = None
        self._status_cache: Optional[Tuple[float, dict]] = None
        self._install_state: Dict[str, Any] = {
            "state": "idle",
            "stage": "",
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

    def set_pre_upgrade_hook(self, hook: Optional[Any]) -> None:
        """Register a callback invoked before swapping the shared audiocpp_server binary."""
        self._pre_upgrade_hook = hook

    def set_before_start_hook(self, hook: Optional[Any]) -> None:
        """Register a callback invoked before activating Breeze (for single-slot memory eviction)."""
        self._before_start_hook = hook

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
        raw = os.environ.get("BREEZE_PORT", "").strip()
        if raw.isdigit() and 1 <= int(raw) <= 65535:
            return int(raw)
        return DEFAULT_BREEZE_PORT

    @staticmethod
    def _external_url() -> str:
        return os.environ.get("BREEZE_TTS_URL", "").strip().rstrip("/")

    def _base_url(self) -> str:
        ext = self._external_url()
        return ext if ext else f"http://127.0.0.1:{self._port}"

    def _loopback_request(
        self,
        path: str,
        payload: Optional[dict] = None,
        method: str = "GET",
        timeout: int = 10,
    ) -> Tuple[int, dict]:
        url = f"{self._base_url()}{path}"
        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        headers = {"Content-Type": "application/json"} if payload is not None else {}
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with _LOOPBACK_OPENER.open(req, timeout=timeout) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                try:
                    parsed = json.loads(raw) if raw.strip() else {}
                except json.JSONDecodeError as exc:
                    raise RuntimeError(f"audio.cpp returned invalid JSON: {raw[:200]}") from exc
                return resp.status, parsed
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", errors="ignore")[:400]
            raise RuntimeError(f"audio.cpp HTTP {e.code}: {body}") from e
        except (urllib.error.URLError, http.client.HTTPException, ConnectionError) as e:
            if isinstance(getattr(e, "reason", None), TimeoutError):
                raise TimeoutError(str(e)) from e
            raise RuntimeError(f"audio.cpp connection error: {e}") from e

    def _device_cache_path(self) -> Path:
        return self.work_dir / "device_cache.json"

    def _load_cached_device(self, binary: Path) -> Optional[dict]:
        try:
            key = f"{binary.resolve()}:{binary.stat().st_mtime_ns}"
            data = json.loads(self._device_cache_path().read_text(encoding="utf-8"))
            if data.get("key") == key and isinstance(data.get("info"), dict):
                return data["info"]
        except Exception:
            pass
        return None

    def _save_cached_device(self, binary: Path, info: dict) -> None:
        try:
            key = f"{binary.resolve()}:{binary.stat().st_mtime_ns}"
            self._device_cache_path().write_text(json.dumps({"key": key, "info": info}, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass

    def _start_bg_device_probe(self, binary: Path) -> None:
        # Allow periodic retries when a previous probe failed or returned nothing (instead of a
        # one-shot flag that silently kept the default device hint forever).
        now = time.monotonic()
        if self._probe_done or (self._probe_started and (now - self._probe_started_at) < 30.0):
            return
        self._probe_started = True
        self._probe_started_at = now

        def _worker():
            try:
                info = probe_devices(binary)
                if info.get("devices"):
                    self._device_info = info
                    self._probe_done = True
                    self._save_cached_device(binary, info)
            except Exception as exc:
                logger.debug("Breeze device probe failed: %s", exc)

        threading.Thread(target=_worker, daemon=True, name="breeze-device-probe").start()

    def _pid_file(self) -> Path:
        return self.work_dir / "audiocpp.pid"

    def _find_managed_pids(self) -> List[int]:
        if self._external_url():
            return []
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
                        capture_output=True,
                        text=True,
                        timeout=2,
                        check=False,
                        **_subprocess_kwargs(text=True),
                    )
                    if "audiocpp_server" in (out.stdout or "").lower():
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
                if "audiocpp_server" in (cmd_out.stdout or ""):
                    verified.append(pid)
            except Exception:
                pass
        return verified

    def _get_process_rss_mb(self) -> int:
        pids = self._find_managed_pids()
        if not pids:
            return 0
        if IS_WINDOWS:
            total_kb = 0
            for pid in pids:
                try:
                    out = subprocess.run(
                        ["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"],
                        capture_output=True, text=True, timeout=2, check=False,
                        **_subprocess_kwargs(text=True),
                    )
                    m = re.search(r"\"([\d,]+)\s*K\"", out.stdout or "")
                    if m:
                        total_kb += int(m.group(1).replace(",", ""))
                except Exception:
                    pass
            return int(round(total_kb / 1024)) if total_kb > 0 else 0
        total_kb = 0
        for pid in pids:
            try:
                out = subprocess.run(
                    ["ps", "-o", "rss=", "-p", str(pid)],
                    capture_output=True, text=True, timeout=1, check=False,
                )
                val = (out.stdout or "").strip()
                if val.isdigit():
                    total_kb += int(val)
            except Exception:
                pass
        return int(round(total_kb / 1024)) if total_kb > 0 else 0

    def _query_model_loaded(self) -> bool:
        try:
            _, res = self._loopback_request("/v1/models", method="GET", timeout=0.5)
            return any(bool(m.get("loaded")) for m in (res.get("data") or []))
        except Exception:
            return False

    def is_running(self) -> bool:
        if self._proc is not None and self._proc.poll() is not None:
            self._proc = None
        try:
            status, _ = self._loopback_request("/health", method="GET", timeout=0.5)
            return status == 200
        except Exception:
            return False

    def _variant_file(self) -> Path:
        return self.work_dir / "variant.json"

    def get_model_variant(self) -> str:
        """Return active Breeze-TTS-2 weight variant (`"q8_0"` or `"bf16"`)."""
        vf = self._variant_file()
        try:
            if vf.is_file():
                data = json.loads(vf.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    raw = str(data.get("variant") or "").strip().lower()
                    if raw in BREEZE_MODEL_VARIANT_SPECS:
                        return raw
        except Exception:
            pass
        # Preserve backward compatibility: prefer existing Q8_0 if installed; auto-detect BF16 if only BF16 exists.
        if find_breeze_model(self.base_dir, models_dir=self.models_root, variant="q8_0") is not None:
            return "q8_0"
        if find_breeze_model(self.base_dir, models_dir=self.models_root, variant="bf16") is not None:
            return "bf16"
        return "q8_0"

    def _write_model_variant(self, variant: str) -> str:
        var = str(variant or "").strip().lower()
        if var not in BREEZE_MODEL_VARIANT_SPECS:
            raise ValueError(
                f"Unsupported Breeze-TTS-2 variant: {variant!r} (expected one of {BREEZE_MODEL_VARIANTS})"
            )
        vf = self._variant_file()
        vf.parent.mkdir(parents=True, exist_ok=True)
        tmp = vf.with_suffix(".json.tmp")
        tmp.write_text(json.dumps({"variant": var}, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, vf)
        return var

    def set_model_variant(self, variant: str) -> dict:
        """Select active Breeze-TTS-2 weight variant (`"q8_0"` or `"bf16"`) and persist it."""
        var = str(variant or "").strip().lower()
        if var not in BREEZE_MODEL_VARIANT_SPECS:
            raise ValueError(
                f"Unsupported Breeze-TTS-2 variant: {variant!r} (expected one of {BREEZE_MODEL_VARIANTS})"
            )
        with self._lock:
            if self._install_state.get("state") == "running":
                raise RuntimeError("Breeze-TTS-2 正在下载中，请等待下载完成后再切换精度档位。")
            prev = self.get_model_variant()
            self._write_model_variant(var)
        if prev != var and self.is_running() and not self.is_busy():
            self.shutdown(fast=True)
        self.invalidate_status_cache()
        return self.get_status(force=True)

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

        ext = self._external_url()
        active_variant = self.get_model_variant()
        binary = find_audiocpp_binary(self.base_dir, models_dir=self.models_root)
        model = find_breeze_model(self.base_dir, models_dir=self.models_root, variant=active_variant)
        running = self.is_running()
        if self._device_info is not None:
            dev_info = self._device_info
        elif binary:
            cached_dev = self._load_cached_device(binary)
            if cached_dev:
                self._device_info = cached_dev
                dev_info = cached_dev
            else:
                if not running:
                    self._start_bg_device_probe(binary)
                dev_info = _default_device_hint()
        else:
            dev_info = _default_device_hint()
        size_gb = 0.0
        if model and model.exists():
            try:
                size_gb = round(model.resolve().stat().st_size / (1024 ** 3), 2)
            except OSError:
                pass
        binary_ver = probe_binary_version(binary) if binary else ""
        variants_info = []
        for vid in BREEZE_MODEL_VARIANTS:
            vspec = BREEZE_MODEL_VARIANT_SPECS[vid]
            vpath = model if vid == active_variant else find_breeze_model(
                self.base_dir, models_dir=self.models_root, variant=vid
            )
            variants_info.append({
                "id": vid,
                "filename": vspec["filename"],
                "size_bytes": vspec["size_bytes"],
                "size_gb": vspec["size_gb"],
                "label_zh": vspec["label_zh"],
                "label_en": vspec["label_en"],
                "installed": bool(vpath),
                "active": vid == active_variant,
            })
        res = {
            "ready": bool(ext or (binary and model)),
            "binary_ready": bool(binary),
            "binary_version": binary_ver,
            "binary_target_version": AUDIOCPP_VERSION,
            "binary_up_to_date": bool(
                ext or (binary and is_binary_at_least(binary_ver, AUDIOCPP_VERSION))
            ),
            "model_ready": bool(model),
            "model_variant": active_variant,
            "model_variants": variants_info,
            "sample_rate": BREEZE_SAMPLE_RATE,
            "supports_streaming": True,
            "running": running,
            "model_loaded": (self._query_model_loaded() if running else False),
            "memory_mb": (self._get_process_rss_mb() if running else 0),
            "external_url": ext,
            "port": self._port,
            "backend": dev_info["backend"],
            "device_name": dev_info["device_name"],
            "binary_path": str(binary) if binary else "",
            "model_path": str(model) if model else "",
            "model_size_gb": size_gb,
            "install": inst_copy,
            "license_tier": "non_commercial",
            "license_label_zh": "仅非商研究",
            "license_label_en": "Non-Commercial",
            "license_note": "audio.cpp: Apache-2.0 · Breeze-TTS-2 weights: BreezeBlue Research & Non-Commercial License",
        }
        self._status_cache = (now, dict(res))
        return res

    def ensure_running(self) -> str:
        before_hook = self._before_start_hook
        if before_hook is not None and not self._external_url():
            before_hook()
        with self._start_lock:
            ext = self._external_url()
            if ext:
                try:
                    status, _ = self._loopback_request("/health", method="GET", timeout=5)
                    if status != 200:
                        raise RuntimeError(f"External Breeze server {ext} unhealthy (HTTP {status})")
                    _, models = self._loopback_request("/v1/models", method="GET", timeout=5)
                    data = models.get("data") or []
                    if data and data[0].get("id"):
                        self._model_id = str(data[0]["id"])
                    return self._model_id
                except Exception as exc:
                    raise RuntimeError(f"External Breeze-TTS-2 server unavailable at {ext}: {exc}") from exc

            active_variant = self.get_model_variant()
            if self.is_running():
                if self._running_variant is not None and self._running_variant != active_variant:
                    self.shutdown(fast=True)
                else:
                    try:
                        _, models = self._loopback_request("/v1/models", method="GET", timeout=2)
                        data = models.get("data") or []
                        if data and data[0].get("id"):
                            self._model_id = str(data[0]["id"])
                    except Exception:
                        pass
                    return self._model_id

            binary = find_audiocpp_binary(self.base_dir, models_dir=self.models_root)
            if not binary:
                raise RuntimeError(
                    "本机尚未安装 Breeze-TTS-2 的推理运行时。请前往「引擎与设置 → 引擎与模型」下载 Breeze-TTS-2。"
                )
            model = find_breeze_model(self.base_dir, models_dir=self.models_root, variant=active_variant)
            if not model:
                vspec = BREEZE_MODEL_VARIANT_SPECS[active_variant]
                raise RuntimeError(
                    f"本机尚未下载 Breeze-TTS-2 ({active_variant.upper()}，约 {vspec['size_gb']} GB) 语音模型。请前往「引擎与设置 → 引擎与模型」下载。"
                )

            mat_model = materialize_gguf_path(model)
            dev_info = self._device_info or probe_devices(binary)
            self._device_info = dev_info
            self._model_id = DEFAULT_MODEL_ID

            model_entry: Dict[str, Any] = {
                "id": self._model_id,
                "family": "breeze_tts",
                "path": str(mat_model),
                "task": "tts",
                "mode": "streaming",
            }
            if os.environ.get("BREEZE_BF16_ACTIVATIONS", "").strip().lower() in ("1", "true", "on"):
                model_entry["options"] = {"breeze_tts.bf16_activations": "on"}

            server_cfg = {
                "host": "127.0.0.1",
                "port": self._port,
                "backend": dev_info["backend"],
                "device": dev_info["device"],
                "threads": 1,
                "lazy_load": True,
                "max_loaded_models": 1,
                "models": [model_entry],
            }
            cfg_path = self.work_dir / "server.json"
            cfg_path.write_text(json.dumps(server_cfg, indent=2), encoding="utf-8")
            log_path = self.work_dir / "server.log"
            self._truncate_log_if_large(log_path)
            log_fh = open(log_path, "ab")
            try:
                with self._lock:
                    proc = subprocess.Popen(
                        [str(binary), "--config", str(cfg_path)],
                        stdout=log_fh,
                        stderr=subprocess.STDOUT,
                        cwd=str(binary.parent),
                        **_subprocess_kwargs(new_group=True),
                    )
                    self._proc = proc
                    self._running_variant = active_variant
                    try:
                        self._pid_file().write_text(f"{proc.pid}\n", encoding="utf-8")
                    except OSError:
                        pass
            finally:
                log_fh.close()

            deadline = time.monotonic() + 45.0
            while time.monotonic() < deadline:
                if proc.poll() is not None:
                    tail = ""
                    try:
                        tail = log_path.read_text(encoding="utf-8", errors="ignore")[-400:]
                    except OSError:
                        pass
                    self.invalidate_status_cache()
                    raise RuntimeError(f"audiocpp_server exited early (code {proc.returncode}): {tail}")
                try:
                    status, _ = self._loopback_request("/health", method="GET", timeout=2)
                    if status == 200:
                        self.invalidate_status_cache()
                        return self._model_id
                except Exception:
                    pass
                time.sleep(0.25)

            self.shutdown()
            raise RuntimeError("Breeze-TTS-2 语音引擎启动超时（45 秒），请检查内存是否充足后重试。")

    def synthesize_stream(
        self,
        text: str,
        instructions: str = "",
        ref_audio_path: Optional[Path] = None,
        ref_text: str = "",
        guidance_scale: Optional[float] = None,
        seed: Optional[int] = None,
        timeout: int = 240,
    ) -> Iterator[bytes]:
        """Stream live 24000 Hz mono `pcm_s16le` audio chunks via `POST /v1/audio/speech` SSE."""
        with self._infer_lock:
            model_id = self.ensure_running()
            payload = build_speech_payload(
                model_id=model_id,
                text=text,
                instructions=instructions,
                ref_audio_path=ref_audio_path,
                ref_text=ref_text,
                guidance_scale=guidance_scale,
                seed=seed,
                stream=True,
            )
            url = f"{self._base_url()}/v1/audio/speech"
            data = json.dumps(payload).encode("utf-8")
            headers = {
                "Content-Type": "application/json",
                "Accept": "text/event-stream",
            }
            req = urllib.request.Request(url, data=data, headers=headers, method="POST")
            yielded_any = False
            seen_done = False
            try:
                with _LOOPBACK_OPENER.open(req, timeout=timeout) as resp:
                    ctype = str(resp.headers.get("Content-Type") or "").lower()
                    if "application/octet-stream" in ctype:
                        while True:
                            chunk = resp.read(8192)
                            if not chunk:
                                break
                            yielded_any = True
                            yield chunk
                        seen_done = True
                    else:
                        for raw_line in resp:
                            ev = parse_speech_sse_line(raw_line)
                            if ev is None:
                                continue
                            ev_type = ev.get("type")
                            if ev_type == "delta":
                                pcm = ev.get("pcm") or b""
                                if pcm:
                                    yielded_any = True
                                    yield pcm
                            elif ev_type == "done":
                                seen_done = True
                            elif ev_type == "eof":
                                seen_done = True
                                break
            except urllib.error.HTTPError as e:
                body = e.read().decode("utf-8", errors="ignore")[:400]
                raise RuntimeError(f"audio.cpp HTTP {e.code}: {body}") from e
            except TimeoutError as exc:
                self.shutdown()
                raise RuntimeError(
                    "Breeze-TTS-2 流式合成超时（文本可能过长），引擎已自动重置；请缩短单段文本或改用「长篇剧本」分段合成。"
                ) from exc
            except (urllib.error.URLError, http.client.HTTPException, ConnectionError) as e:
                if isinstance(getattr(e, "reason", None), TimeoutError):
                    self.shutdown()
                    raise RuntimeError(
                        "Breeze-TTS-2 流式合成超时（文本可能过长），引擎已自动重置；请缩短单段文本或改用「长篇剧本」分段合成。"
                    ) from e
                raise RuntimeError(f"audio.cpp connection error: {e}") from e
            finally:
                self.invalidate_status_cache()

            if not yielded_any and not seen_done:
                raise RuntimeError("Breeze-TTS-2 流式响应未返回任何音频数据。")

    def synthesize(
        self,
        text: str,
        instructions: str = "",
        ref_audio_path: Optional[Path] = None,
        ref_text: str = "",
        guidance_scale: Optional[float] = None,
        seed: Optional[int] = None,
        timeout: int = 240,
    ) -> bytes:
        with self._infer_lock:
            model_id = self.ensure_running()
            payload = build_speech_payload(
                model_id=model_id,
                text=text,
                instructions=instructions,
                ref_audio_path=ref_audio_path,
                ref_text=ref_text,
                guidance_scale=guidance_scale,
                seed=seed,
            )
            try:
                _, res = self._loopback_request("/v1/audio/speech", payload=payload, method="POST", timeout=timeout)
            except TimeoutError as exc:
                self.shutdown()
                raise RuntimeError("Breeze-TTS-2 合成超时（文本可能过长），引擎已自动重置；请缩短单段文本或改用「长篇剧本」分段合成。") from exc

            b64_audio = res.get("audio")
            if not b64_audio:
                raise RuntimeError(f"Breeze-TTS-2 returned no audio: {res.get('error', res)}")
            try:
                wav_bytes = base64.b64decode(b64_audio)
            except (binascii.Error, ValueError) as exc:
                raise RuntimeError("Breeze-TTS-2 returned malformed base64 audio.") from exc
            if len(wav_bytes) < 44 or not wav_bytes.startswith(b"RIFF"):
                raise RuntimeError("Breeze-TTS-2 returned invalid WAV data.")
            self.invalidate_status_cache()
            return wav_bytes

    def is_busy(self) -> bool:
        return self._infer_lock.locked()

    def unload(self, force: bool = False) -> Optional[dict]:
        acquired = self._infer_lock.acquire(timeout=1.5)
        if not acquired and not force:
            return {"ok": True, "skipped_busy": True, "running": True}
        try:
            with self._lock:
                if self.is_running():
                    try:
                        self._loopback_request("/v1/tasks/unload_all_models", payload={}, method="POST", timeout=2 if not acquired else 5)
                    except Exception:
                        pass
                self.shutdown(fast=not acquired)
        finally:
            if acquired:
                self._infer_lock.release()

    def shutdown(self, fast: bool = False) -> None:
        wait_sec = 1.0 if fast else 5.0
        kill_wait = 0.8 if fast else 3.0
        with self._lock:
            proc = self._proc
            self._proc = None
            self._running_variant = None
            if proc is not None and proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=wait_sec)
                except subprocess.TimeoutExpired:
                    proc.kill()
            for pid in self._find_managed_pids():
                try:
                    if IS_WINDOWS:
                        subprocess.run(
                            ["taskkill", "/PID", str(pid), "/T", "/F"],
                            capture_output=True, check=False, timeout=5, **_subprocess_kwargs(),
                        )
                    else:
                        os.kill(pid, signal.SIGTERM)
                except OSError:
                    pass
            if not IS_WINDOWS and self._find_managed_pids():
                deadline = time.monotonic() + kill_wait
                while time.monotonic() < deadline and self._find_managed_pids():
                    time.sleep(0.1)
                for pid in self._find_managed_pids():
                    try:
                        os.kill(pid, signal.SIGKILL)
                    except OSError:
                        pass
            try:
                self._pid_file().unlink(missing_ok=True)
            except OSError:
                pass
            self.invalidate_status_cache()

    def start_install(self, variant: Optional[str] = None) -> None:
        if variant is not None:
            var = str(variant or "").strip().lower()
            if var not in BREEZE_MODEL_VARIANT_SPECS:
                raise ValueError(
                    f"Unsupported Breeze-TTS-2 variant: {variant!r} (expected one of {BREEZE_MODEL_VARIANTS})"
                )
        with self._lock:
            if self._install_state.get("state") == "running":
                return
            if variant is not None:
                self._write_model_variant(variant)
            target_variant = self.get_model_variant()
            self._install_state = {
                "state": "running",
                "stage": "preparing",
                "variant": target_variant,
                "percent": 0,
                "downloaded_mb": 0.0,
                "total_mb": 0.0,
                "speed_mbps": 0.0,
                "message": f"正在准备安装 Breeze-TTS-2 ({target_variant.upper()})…",
                "error": "",
            }
            self.invalidate_status_cache()
        t = threading.Thread(target=self._run_install, args=(target_variant,), daemon=True)
        t.start()

    def _download_with_progress(
        self,
        url: str,
        dest: Path,
        stage: str,
        progress_cb: Optional[Any] = None,
    ) -> None:
        dest.parent.mkdir(parents=True, exist_ok=True)
        part = dest.with_suffix(dest.suffix + ".part")
        candidates = resolve_download_urls(url) or [url]
        last_err: Optional[Exception] = None

        def _fmt_mb(v: float) -> str:
            if v >= 1024.0:
                return f"{v / 1024.0:.2f} GB"
            return f"{v:.1f} MB" if v < 100.0 else f"{v:.0f} MB"

        def _report(done_bytes: int, total_bytes: int, speed_mbps: float) -> None:
            pct = int((done_bytes * 100) / total_bytes) if total_bytes > 0 else 0
            pct = max(0, min(100, pct))
            dl_mb = round(done_bytes / (1024.0 * 1024.0), 1)
            tot_mb = round(total_bytes / (1024.0 * 1024.0), 1)
            size_str = f"{_fmt_mb(dl_mb)} / {_fmt_mb(tot_mb)}" if tot_mb > 0.0 else _fmt_mb(dl_mb)
            spd_str = f" ({speed_mbps:.1f} MB/s)" if speed_mbps > 0.05 else ""
            msg = f"正在下载 {stage}… {size_str}{spd_str}"
            if progress_cb is not None:
                progress_cb(pct, dl_mb, tot_mb, speed_mbps, msg)
            else:
                with self._lock:
                    self._install_state.update({
                        "state": "running",
                        "stage": stage,
                        "percent": pct,
                        "downloaded_mb": dl_mb,
                        "total_mb": tot_mb,
                        "speed_mbps": speed_mbps,
                        "message": msg,
                        "error": "",
                    })
                    self.invalidate_status_cache()

        pinned = {
            HF_MODEL_URL: (HF_MODEL_SIZE_BYTES, HF_MODEL_SHA256),
            HF_MODEL_BF16_URL: (HF_MODEL_BF16_SIZE_BYTES, HF_MODEL_BF16_SHA256),
            AUDIOCPP_MAC_ARM64_URL: (AUDIOCPP_MAC_ARM64_SIZE_BYTES, AUDIOCPP_MAC_ARM64_SHA256),
            AUDIOCPP_WIN_CPU_URL: (AUDIOCPP_WIN_CPU_SIZE_BYTES, AUDIOCPP_WIN_CPU_SHA256),
            AUDIOCPP_WIN_VULKAN_URL: (AUDIOCPP_WIN_VULKAN_SIZE_BYTES, AUDIOCPP_WIN_VULKAN_SHA256),
            AUDIOCPP_WIN_CUDA_URL: (AUDIOCPP_WIN_CUDA_SIZE_BYTES, AUDIOCPP_WIN_CUDA_SHA256),
        }
        if url in pinned:
            size, digest = pinned[url]
            model_download.download(
                url, dest, part, size, digest, threading.Event(),
                model_download.metered(part, size, _report),
            )
            return

        for cand_url in candidates:
            part_bytes = part.stat().st_size if part.is_file() else 0
            headers = {"User-Agent": "Sonora/2.0", "Accept-Encoding": "identity"}
            if part_bytes > 0:
                headers["Range"] = f"bytes={part_bytes}-"
            req = urllib.request.Request(cand_url, headers=headers)
            try:
                with urllib.request.urlopen(req, timeout=60) as resp:
                    status = int(getattr(resp, "status", 200) or 200)
                    clen = int(resp.headers.get("Content-Length") or 0)
                    if status == 206:
                        cr = resp.headers.get("Content-Range", "")
                        match = re.fullmatch(r"bytes (\d+)-(\d+)/(\d+)", cr)
                        if not match or not part_bytes:
                            raise IOError("下载源返回了无效的续传范围")
                        start, end, total = map(int, match.groups())
                        if start != part_bytes or end != total - 1 or end < start or (clen and clen != total - start):
                            raise IOError("下载源返回了不匹配的续传范围")
                        mode = "ab"
                        downloaded = part_bytes
                    else:
                        # Mirror ignored Range or fresh download: restart this candidate from zero.
                        mode = "wb"
                        downloaded = 0
                        total = clen
                    samples: deque = deque()
                    now0 = time.monotonic()
                    samples.append((now0, downloaded))
                    last_update = 0.0
                    with open(part, mode) as fh:
                        while True:
                            chunk = resp.read(1024 * 256)
                            if not chunk:
                                break
                            fh.write(chunk)
                            downloaded += len(chunk)
                            now = time.monotonic()
                            if (now - last_update) < 0.15 and (total <= 0 or downloaded < total):
                                continue
                            last_update = now
                            samples.append((now, downloaded))
                            while len(samples) > 2 and (now - samples[0][0]) > 2.0:
                                samples.popleft()
                            speed_mbps = 0.0
                            if len(samples) >= 2:
                                dt = samples[-1][0] - samples[0][0]
                                db = max(0, samples[-1][1] - samples[0][1])
                                if dt >= 0.15:
                                    speed_mbps = round((db / (1024.0 * 1024.0)) / dt, 1)
                            _report(downloaded, max(total, downloaded), speed_mbps)
                if not downloaded or (total > 0 and downloaded != total):
                    # Interrupted stream: keep .part so the next attempt resumes via Range.
                    raise IOError(f"下载未完成（{_fmt_mb(downloaded / 1048576.0)} / {_fmt_mb(total / 1048576.0)}），已保留断点，可重试续传。")
                os.replace(part, dest)
                return
            except urllib.error.HTTPError as exc:
                if exc.code == 416 and part_bytes > 0:
                    # Stale/oversized partial file: drop it and retry from scratch.
                    part.unlink(missing_ok=True)
                    last_err = exc
                    continue
                last_err = exc
                continue
            except Exception as exc:
                last_err = exc
                continue
        if last_err is not None:
            raise last_err

    @staticmethod
    def _atomic_swap_tree(stage_dir: Path, bin_dir: Path) -> None:
        """Atomically swap staged files/dirs into bin_dir using os.replace (never truncating live Mach-O inodes)."""
        bin_dir.mkdir(parents=True, exist_ok=True)
        for item in list(stage_dir.iterdir()):
            dest = bin_dir / item.name
            if item.is_dir():
                backup = bin_dir / f".{item.name}.old_{os.getpid()}"
                if backup.exists():
                    shutil.rmtree(backup, ignore_errors=True)
                if dest.exists():
                    os.replace(dest, backup)
                try:
                    os.replace(item, dest)
                except Exception:
                    if backup.exists() and not dest.exists():
                        os.replace(backup, dest)
                    raise
                if backup.exists():
                    shutil.rmtree(backup, ignore_errors=True)
            else:
                os.replace(item, dest)

    def _managed_bin_dir(self) -> Path:
        return (self.models_root / "breeze" / "bin").resolve()

    def _binary_marker(self) -> Path:
        return self._managed_bin_dir() / ".audiocpp_server.sha256"

    def _record_binary_hash(self, binary: Path) -> None:
        try:
            self._binary_marker().write_text(_sha256_file(binary) + "\n", encoding="utf-8")
        except OSError as exc:
            logger.warning("Failed to record audiocpp_server hash marker: %s", exc)

    def _binary_reuse_ok(self, existing: Optional[Path]) -> bool:
        """Reuse an existing managed binary only if its recorded SHA-256 still matches."""
        if existing is None or not is_binary_at_least(probe_binary_version(existing), AUDIOCPP_VERSION):
            return False
        try:
            resolved = existing.resolve()
        except OSError:
            return False
        if resolved.parent != self._managed_bin_dir():
            # External override (BREEZE_AUDIOCPP_BIN / PATH): not managed by us; accept with a warning.
            logger.warning("Using externally supplied audiocpp_server without managed hash: %s", existing)
            return True
        marker = self._binary_marker()
        if not marker.is_file():
            # Legacy install predating hash markers: trust-on-first-use and record for future checks.
            self._record_binary_hash(resolved)
            return True
        expected = marker.read_text(encoding="utf-8", errors="ignore").strip().lower()
        try:
            actual = _sha256_file(resolved)
        except OSError:
            return False
        if actual != expected:
            logger.warning("Managed audiocpp_server failed SHA-256 integrity check; will reinstall.")
            return False
        return True

    def _install_audiocpp_binary(self, progress_cb: Optional[Any] = None) -> Path:
        """Download, SHA-256 verify, and atomically stage+swap audiocpp_server AUDIOCPP_VERSION into models/breeze/bin."""
        models_dir = self.models_root / "breeze"
        bin_dir = models_dir / "bin"
        bin_dir.mkdir(parents=True, exist_ok=True)
        sys_name = platform.system()
        mach = platform.machine()

        if sys_name == "Darwin" and mach == "arm64":
            is_raw_gz = AUDIOCPP_MAC_ARM64_URL.endswith(".gz") and not AUDIOCPP_MAC_ARM64_URL.endswith(".tar.gz")
            dl_ext = ".gz" if is_raw_gz else ".tar.gz"
            dl_path = models_dir / f"audio-{AUDIOCPP_VERSION}-bin-macos-arm64-metal{dl_ext}"
            self._download_with_progress(
                AUDIOCPP_MAC_ARM64_URL, dl_path, f"audiocpp_server {AUDIOCPP_VERSION}", progress_cb=progress_cb
            )
            stage_dir = models_dir / f".bin_stage_{os.getpid()}_{int(time.time() * 1000)}"
            stage_dir.mkdir(parents=True, exist_ok=True)
            try:
                if is_raw_gz:
                    staged_bin = stage_dir / "audiocpp_server"
                    with gzip.open(dl_path, "rb") as gz_in, open(staged_bin, "wb") as bin_out:
                        shutil.copyfileobj(gz_in, bin_out, length=1024 * 1024)
                    bin_digest = _sha256_file(staged_bin)
                    if bin_digest != AUDIOCPP_MAC_ARM64_SHA256:
                        raise RuntimeError(f"audiocpp_server {AUDIOCPP_VERSION} binary SHA-256 verification failed.")
                else:
                    digest = _sha256_file(dl_path)
                    if digest != AUDIOCPP_MAC_ARM64_SHA256:
                        dl_path.unlink(missing_ok=True)
                        raise RuntimeError(f"audiocpp_server {AUDIOCPP_VERSION} SHA-256 verification failed.")
                    with tarfile.open(dl_path, "r:gz") as tf:
                        for member in tf.getmembers():
                            if member.name.startswith("/") or ".." in Path(member.name).parts:
                                continue
                            tf.extract(member, stage_dir, filter="data")
                    for srv in stage_dir.rglob("audiocpp_server"):
                        if srv.is_file() and srv.parent != stage_dir:
                            for sib in list(srv.parent.iterdir()):
                                if sib.is_file() and (sib.name == "audiocpp_server" or sib.suffix in (".dylib", ".metallib")):
                                    shutil.copy2(sib, stage_dir / sib.name)
                                elif sib.is_dir() and sib.name == "model_specs" and not (stage_dir / "model_specs").exists():
                                    shutil.copytree(sib, stage_dir / "model_specs")
                            break
                staged_bin = stage_dir / "audiocpp_server"
                if not staged_bin.is_file():
                    raise RuntimeError(f"audiocpp_server not found inside {AUDIOCPP_VERSION} archive.")
                staged_bin.chmod(0o755)
                self._atomic_swap_tree(stage_dir, bin_dir)
                # Remove stale external model_specs from older tar.gz installs so embedded/managed specs take effect.
                stale_specs = bin_dir / "model_specs"
                if is_raw_gz and stale_specs.is_dir():
                    shutil.rmtree(stale_specs, ignore_errors=True)
            finally:
                shutil.rmtree(stage_dir, ignore_errors=True)
                dl_path.unlink(missing_ok=True)
            srv_bin = bin_dir / "audiocpp_server"
            srv_bin.chmod(0o755)
            self._record_binary_hash(srv_bin)
            return srv_bin

        if sys_name == "Windows":
            import zipfile

            env_url = os.environ.get("AUDIOCPP_WIN_URL", "").strip()
            win_pref = os.environ.get("AUDIOCPP_WIN_BACKEND", "vulkan").strip().lower()
            if env_url:
                candidates = [(env_url, "audiocpp_server.exe")]
            elif win_pref == "cpu":
                candidates = [(AUDIOCPP_WIN_CPU_URL, f"audiocpp_server {AUDIOCPP_VERSION} (CPU)")]
            elif win_pref == "cuda":
                candidates = [
                    (AUDIOCPP_WIN_CUDA_URL, f"audiocpp_server {AUDIOCPP_VERSION} (CUDA 12.4)"),
                    (AUDIOCPP_WIN_VULKAN_URL, f"audiocpp_server {AUDIOCPP_VERSION} (Vulkan)"),
                    (AUDIOCPP_WIN_CPU_URL, f"audiocpp_server {AUDIOCPP_VERSION} (CPU)"),
                ]
            else:
                candidates = [
                    (AUDIOCPP_WIN_VULKAN_URL, f"audiocpp_server {AUDIOCPP_VERSION} (Vulkan)"),
                    (AUDIOCPP_WIN_CPU_URL, f"audiocpp_server {AUDIOCPP_VERSION} (CPU)"),
                ]
            last_err: Optional[Exception] = None
            for url, label in candidates:
                dl_path = models_dir / f"audio-{AUDIOCPP_VERSION}-{hashlib.sha256(url.encode()).hexdigest()[:12]}-win.zip"
                stage_dir = models_dir / f".bin_stage_{os.getpid()}_{int(time.time() * 1000)}"
                try:
                    self._download_with_progress(url, dl_path, label, progress_cb=progress_cb)
                    stage_dir.mkdir(parents=True, exist_ok=True)
                    with zipfile.ZipFile(dl_path, "r") as zf:
                        for member in zf.infolist():
                            if member.filename.startswith("/") or ".." in Path(member.filename).parts:
                                continue
                            zf.extract(member, stage_dir)
                    for srv in stage_dir.rglob("audiocpp_server.exe"):
                        if srv.is_file() and srv.parent != stage_dir:
                            for sib in list(srv.parent.iterdir()):
                                if sib.is_file() and (sib.name.lower() == "audiocpp_server.exe" or sib.suffix.lower() == ".dll"):
                                    shutil.copy2(sib, stage_dir / sib.name)
                                elif sib.is_dir() and sib.name == "model_specs" and not (stage_dir / "model_specs").exists():
                                    shutil.copytree(sib, stage_dir / "model_specs")
                            break
                    if not (stage_dir / "audiocpp_server.exe").is_file():
                        raise RuntimeError(f"audiocpp_server.exe not found inside {AUDIOCPP_VERSION} zip.")
                    self._atomic_swap_tree(stage_dir, bin_dir)
                    dl_path.unlink(missing_ok=True)
                    self._record_binary_hash(bin_dir / "audiocpp_server.exe")
                    return bin_dir / "audiocpp_server.exe"
                except Exception as exc:
                    dl_path.unlink(missing_ok=True)
                    last_err = exc
                finally:
                    shutil.rmtree(stage_dir, ignore_errors=True)
            raise RuntimeError(f"Windows audiocpp_server {AUDIOCPP_VERSION} 安装失败：{last_err}")

        raise RuntimeError(
            f"One-click audiocpp_server {AUDIOCPP_VERSION} download supports macOS Apple Silicon (arm64) and Windows x64. "
            "Build audio.cpp for your platform and set BREEZE_AUDIOCPP_BIN."
        )

    def _stop_all_before_binary_swap(self) -> None:
        if self.is_running():
            self.shutdown()
        hook = self._pre_upgrade_hook
        if callable(hook):
            try:
                hook()
            except Exception:
                pass

    def ensure_binary_current(self, progress_cb: Optional[Any] = None) -> Path:
        """Ensure audiocpp_server >= AUDIOCPP_VERSION is installed locally, upgrading older builds cleanly."""
        with self._infer_lock:
            existing = find_audiocpp_binary(self.base_dir, models_dir=self.models_root)
            if self._binary_reuse_ok(existing):
                return existing
            self._stop_all_before_binary_swap()
            new_bin = self._install_audiocpp_binary(progress_cb=progress_cb)
            self._device_info = None
            self.invalidate_status_cache()
            return new_bin

    def _set_install_progress_message(self, message: str) -> None:
        with self._lock:
            self._install_state.update({"state": "running", "message": message})
            self.invalidate_status_cache()

    def start_binary_upgrade(self, on_complete: Optional[Callable[[], None]] = None) -> dict:
        """Upgrade only the managed audiocpp_server binary in the background without touching GGUF weights."""
        with self._lock:
            if self._install_state.get("state") == "running":
                return self.get_status()
            self._install_state = {
                "state": "running",
                "stage": "binary_upgrade",
                "percent": 0,
                "downloaded_mb": 0.0,
                "total_mb": 0.0,
                "speed_mbps": 0.0,
                "message": f"正在升级 audio.cpp 运行环境至 {AUDIOCPP_VERSION}…",
                "error": "",
            }
            self.invalidate_status_cache()
        t = threading.Thread(
            target=self._run_binary_upgrade,
            args=(on_complete,),
            daemon=True,
        )
        t.start()
        return self.get_status(force=True)

    def _run_binary_upgrade(self, on_complete: Optional[Callable[[], None]] = None) -> None:
        try:
            def _progress_cb(state: Dict[str, Any]) -> None:
                with self._lock:
                    cur = dict(self._install_state)
                    cur.update(state)
                    cur["state"] = "running"
                    cur["stage"] = "binary_upgrade"
                    self._install_state = cur
                    self.invalidate_status_cache()

            self.ensure_binary_current(progress_cb=_progress_cb)
            if on_complete is not None:
                try:
                    on_complete()
                except Exception as exc:
                    logger.warning("on_complete callback after audiocpp binary upgrade failed: %s", exc)
            with self._lock:
                final_mb = float(self._install_state.get("total_mb") or self._install_state.get("downloaded_mb") or 0.0)
                self._install_state = {
                    "state": "done",
                    "stage": "binary_upgrade",
                    "percent": 100,
                    "downloaded_mb": round(final_mb, 1),
                    "total_mb": round(final_mb, 1),
                    "speed_mbps": 0.0,
                    "message": f"audio.cpp 已升级至 {AUDIOCPP_VERSION}。",
                    "error": "",
                }
                self.invalidate_status_cache()
        except Exception as exc:
            with self._lock:
                self._install_state = {
                    "state": "error",
                    "stage": "binary_upgrade",
                    "percent": 0,
                    "downloaded_mb": 0.0,
                    "total_mb": 0.0,
                    "speed_mbps": 0.0,
                    "message": str(exc),
                    "error": str(exc),
                }
                self.invalidate_status_cache()

    def _run_install(self, variant: Optional[str] = None) -> None:
        try:
            target_variant = (variant or self.get_model_variant()).strip().lower()
            if target_variant not in BREEZE_MODEL_VARIANT_SPECS:
                target_variant = "q8_0"
            vspec = BREEZE_MODEL_VARIANT_SPECS[target_variant]
            models_dir = self.models_root / "breeze"
            with self._infer_lock:
                existing_bin = find_audiocpp_binary(self.base_dir, models_dir=self.models_root)
                if not self._binary_reuse_ok(existing_bin):
                    self._stop_all_before_binary_swap()
                    self._install_audiocpp_binary()

            gguf_path = models_dir / vspec["filename"]
            existing_model = find_breeze_model(
                self.base_dir, models_dir=self.models_root, variant=target_variant
            )
            valid_sizes = (
                (HF_MODEL_SIZE_BYTES, HF_MODEL_LEGACY_SIZE_BYTES)
                if target_variant == "q8_0"
                else (HF_MODEL_BF16_SIZE_BYTES,)
            )
            model_ok = False
            if existing_model is not None:
                try:
                    same_default_file = existing_model.resolve() == gguf_path.resolve()
                    # Managed default weight must match the pinned size; verify full SHA-256 when installing.
                    model_ok = (not same_default_file) or (existing_model.stat().st_size in valid_sizes)
                except OSError:
                    model_ok = False
            if not model_ok:
                self._download_with_progress(vspec["url"], gguf_path, vspec["filename"])

            with self._lock:
                final_mb = float(self._install_state.get("total_mb") or self._install_state.get("downloaded_mb") or 0.0)
                self._install_state = {
                    "state": "done",
                    "stage": "complete",
                    "variant": target_variant,
                    "percent": 100,
                    "downloaded_mb": round(final_mb, 1),
                    "total_mb": round(final_mb, 1),
                    "speed_mbps": 0.0,
                    "message": f"Breeze-TTS-2 ({target_variant.upper()}) 已就绪。",
                    "error": "",
                }
                self.invalidate_status_cache()
        except Exception as exc:
            with self._lock:
                self._install_state = {
                    "state": "error",
                    "stage": "error",
                    "percent": 0,
                    "downloaded_mb": 0.0,
                    "total_mb": 0.0,
                    "speed_mbps": 0.0,
                    "message": str(exc),
                    "error": str(exc),
                }
                self.invalidate_status_cache()


BreezeEngineManager = BreezeTTSManager
