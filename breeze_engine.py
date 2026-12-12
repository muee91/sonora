"""Managed local Breeze-TTS-2 engine powered by audio.cpp (Metal / CPU)."""

from __future__ import annotations

import atexit
import base64
import binascii
from collections import deque
import hashlib
import http.client
import json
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
from typing import Any, Dict, List, Optional, Tuple

IS_WINDOWS = sys.platform == "win32"
AUDIOCPP_BIN_NAME = "audiocpp_server.exe" if IS_WINDOWS else "audiocpp_server"
MAX_LOG_BYTES = 2 * 1024 * 1024


def _subprocess_kwargs(new_group: bool = False, text: bool = False) -> Dict[str, Any]:
    """Return cross-platform subprocess kwargs (hides console window & enforces UTF-8 on Windows)."""
    kw: Dict[str, Any] = {}
    if IS_WINDOWS:
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        if new_group:
            flags |= getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200)
        kw["creationflags"] = flags
    if text:
        kw["encoding"] = "utf-8"
        kw["errors"] = "replace"
    return kw

AUDIOCPP_VERSION = "v0.9.4"
AUDIOCPP_MAC_ARM64_URL = (
    "https://github.com/0xShug0/audio.cpp/releases/download/v0.9.4/"
    "audio-v0.9.4-bin-macos-arm64-metal.tar.gz"
)
AUDIOCPP_MAC_ARM64_SHA256 = (
    "5722c4f33e56114345965c0dee472a9239218f7499ace6393bba6a951a41b86a"
)

HF_MODEL_REPO = "audio-cpp/audio.cpp-gguf"
HF_MODEL_REVISION = "dc6fecccc2b0c6bdda0a8b2f38fa61394fee0b9c"
HF_MODEL_SUBPATH = "Breeze-TTS-2-GGUF/breeze-tts-2-q8_0.gguf"
HF_MODEL_URL = (
    f"https://huggingface.co/{HF_MODEL_REPO}/resolve/{HF_MODEL_REVISION}/{HF_MODEL_SUBPATH}"
)

DEFAULT_BREEZE_PORT = 17868
DEFAULT_MODEL_ID = "breeze-tts-2-local"

_LOOPBACK_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))
_DEVICE_PROBE_CACHE: Dict[Tuple[str, int], dict] = {}
_PROBE_LOCK = threading.Lock()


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


def find_audiocpp_binary(base_dir: Path) -> Optional[Path]:
    """Locate audiocpp_server[.exe] binary from env, workspace, OmniVoice, or PATH."""
    candidates: List[Path] = []
    for env_key in ("BREEZE_AUDIOCPP_BIN", "OMNIVOICE_AUDIOCPP_BIN"):
        val = os.environ.get(env_key, "").strip()
        if val:
            candidates.append(Path(val))
    for env_key in ("BREEZE_AUDIOCPP_DIR", "OMNIVOICE_AUDIOCPP_DIR"):
        val = os.environ.get(env_key, "").strip()
        if val:
            candidates.append(Path(val) / AUDIOCPP_BIN_NAME)

    candidates.append(base_dir / "models" / "breeze" / "bin" / AUDIOCPP_BIN_NAME)
    if platform.system() == "Darwin":
        omni_root = Path.home() / "Library" / "Application Support" / "OmniVoice" / "engines" / "audio-cpp"
        candidates.append(omni_root / "0.9.4" / "darwin-arm64" / "audiocpp_server")
        if omni_root.is_dir():
            for p in sorted(omni_root.glob("*/darwin-arm64/audiocpp_server"), reverse=True):
                candidates.append(p)

    which_bin = shutil.which(AUDIOCPP_BIN_NAME)
    if which_bin:
        candidates.append(Path(which_bin))

    for cand in candidates:
        if _is_executable_file(cand):
            return cand
    return None


def find_breeze_model(base_dir: Path) -> Optional[Path]:
    """Locate breeze-tts-2-q8_0.gguf from env, workspace, or HuggingFace cache."""
    for env_key in ("BREEZE_MODEL_PATH", "OMNIVOICE_AUDIOCPP_MODEL"):
        val = os.environ.get(env_key, "").strip()
        if val:
            p = Path(val)
            if p.is_file():
                return p
            if p.is_dir():
                inner = p / "breeze-tts-2-q8_0.gguf"
                if inner.is_file():
                    return inner

    ws_model = base_dir / "models" / "breeze" / "breeze-tts-2-q8_0.gguf"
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
            for name in (
                "breeze-tts-2-q8_0.gguf",
                f".breeze-tts-2-q8_0-{HF_MODEL_REVISION[:12]}.audiocpp.gguf",
            ):
                cand = bdir / name
                if cand.is_file():
                    return cand
            for cand in sorted(bdir.glob("*.gguf")):
                if cand.is_file():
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
    with _PROBE_LOCK:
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
) -> dict:
    """Build the exact audio.cpp `/v1/audio/speech` JSON payload."""
    payload: Dict[str, Any] = {
        "model": model_id,
        "input": text,
        "response_format": "json",
    }
    if instructions and instructions.strip():
        payload["instructions"] = instructions.strip()
    if ref_audio_path is not None:
        payload["voice_ref"] = {"type": "path", "path": str(ref_audio_path)}
        if ref_text and ref_text.strip():
            payload["reference_text"] = ref_text.strip()
    if guidance_scale is not None:
        payload["guidance_scale"] = float(guidance_scale)
    if seed is not None:
        payload["seed"] = int(seed)
    return payload


class BreezeTTSManager:
    """Manages local audiocpp_server lifecycle, install, and inference."""

    def __init__(self, base_dir: Path, work_dir: Path) -> None:
        self.base_dir = base_dir
        self.work_dir = work_dir
        self.work_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._infer_lock = threading.Lock()
        self._proc: Optional[subprocess.Popen] = None
        self._port: int = self._resolve_port()
        self._model_id: str = DEFAULT_MODEL_ID
        self._device_info: Optional[dict] = None
        self._probe_started: bool = False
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
        atexit.register(self.shutdown)

    def invalidate_status_cache(self) -> None:
        self._status_cache = None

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
        if self._probe_started:
            return
        self._probe_started = True

        def _worker():
            info = probe_devices(binary)
            if info.get("devices"):
                self._device_info = info
                self._save_cached_device(binary, info)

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
        binary = find_audiocpp_binary(self.base_dir)
        model = find_breeze_model(self.base_dir)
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
        res = {
            "ready": bool(ext or (binary and model)),
            "binary_ready": bool(binary),
            "model_ready": bool(model),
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
            "license_note": "audio.cpp: Apache-2.0 · Breeze-TTS-2 weights: BreezeBlue Research & Non-Commercial License",
        }
        self._status_cache = (now, dict(res))
        return res

    def ensure_running(self) -> str:
        with self._lock:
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

            if self.is_running():
                try:
                    _, models = self._loopback_request("/v1/models", method="GET", timeout=2)
                    data = models.get("data") or []
                    if data and data[0].get("id"):
                        self._model_id = str(data[0]["id"])
                except Exception:
                    pass
                return self._model_id

            binary = find_audiocpp_binary(self.base_dir)
            if not binary:
                raise RuntimeError(
                    "audiocpp_server not found. Install it from 'Engines & Models' or set BREEZE_AUDIOCPP_BIN."
                )
            model = find_breeze_model(self.base_dir)
            if not model:
                raise RuntimeError(
                    "breeze-tts-2-q8_0.gguf not found. Download it from 'Engines & Models' or set BREEZE_MODEL_PATH."
                )

            mat_model = materialize_gguf_path(model)
            dev_info = self._device_info or probe_devices(binary)
            self._device_info = dev_info
            self._model_id = DEFAULT_MODEL_ID

            server_cfg = {
                "host": "127.0.0.1",
                "port": self._port,
                "backend": dev_info["backend"],
                "device": dev_info["device"],
                "threads": 1,
                "lazy_load": True,
                "max_loaded_models": 1,
                "models": [
                    {
                        "id": self._model_id,
                        "family": "breeze_tts",
                        "path": str(mat_model),
                        "task": "tts",
                        "mode": "offline",
                    }
                ],
            }
            cfg_path = self.work_dir / "server.json"
            cfg_path.write_text(json.dumps(server_cfg, indent=2), encoding="utf-8")
            log_path = self.work_dir / "server.log"
            self._truncate_log_if_large(log_path)
            log_fh = open(log_path, "ab")
            try:
                self._proc = subprocess.Popen(
                    [str(binary), "--config", str(cfg_path)],
                    stdout=log_fh,
                    stderr=subprocess.STDOUT,
                    cwd=str(binary.parent),
                    **_subprocess_kwargs(new_group=True),
                )
            finally:
                log_fh.close()
            try:
                self._pid_file().write_text(f"{self._proc.pid}\n", encoding="utf-8")
            except OSError:
                pass

            deadline = time.monotonic() + 45.0
            while time.monotonic() < deadline:
                if self._proc.poll() is not None:
                    tail = ""
                    try:
                        tail = log_path.read_text(encoding="utf-8", errors="ignore")[-400:]
                    except OSError:
                        pass
                    self.invalidate_status_cache()
                    raise RuntimeError(f"audiocpp_server exited early (code {self._proc.returncode}): {tail}")
                try:
                    status, _ = self._loopback_request("/health", method="GET", timeout=2)
                    if status == 200:
                        self.invalidate_status_cache()
                        return self._model_id
                except Exception:
                    pass
                time.sleep(0.25)

            self.shutdown()
            raise RuntimeError("audiocpp_server did not become healthy within 45s.")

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
                raise RuntimeError("Breeze-TTS-2 generation timed out; server was reset.") from exc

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

    def unload(self) -> None:
        with self._infer_lock:
            with self._lock:
                if self.is_running():
                    try:
                        self._loopback_request("/v1/tasks/unload_all_models", payload={}, method="POST", timeout=5)
                    except Exception:
                        pass
                self.shutdown()

    def shutdown(self) -> None:
        with self._lock:
            proc = self._proc
            self._proc = None
            if proc is not None and proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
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
                deadline = time.monotonic() + 3.0
                while time.monotonic() < deadline and self._find_managed_pids():
                    time.sleep(0.15)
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

    def start_install(self) -> None:
        with self._lock:
            if self._install_state.get("state") == "running":
                return
            self._install_state = {
                "state": "running",
                "stage": "preparing",
                "percent": 0,
                "downloaded_mb": 0.0,
                "total_mb": 0.0,
                "speed_mbps": 0.0,
                "message": "正在准备安装 Breeze-TTS-2…",
                "error": "",
            }
            self.invalidate_status_cache()
        t = threading.Thread(target=self._run_install, daemon=True)
        t.start()

    def _download_with_progress(self, url: str, dest: Path, stage: str) -> None:
        dest.parent.mkdir(parents=True, exist_ok=True)
        part = dest.with_suffix(dest.suffix + ".part")
        req = urllib.request.Request(url, headers={"User-Agent": "Sonora/2.0"})
        with urllib.request.urlopen(req, timeout=60) as resp:
            total = int(resp.headers.get("Content-Length") or 0)
            downloaded = 0
            samples: deque = deque()
            last_update = 0.0
            with open(part, "wb") as fh:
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
                    pct = int((downloaded * 100) / total) if total > 0 else 0
                    dl_mb = round(downloaded / (1024.0 * 1024.0), 1)
                    tot_mb = round(total / (1024.0 * 1024.0), 1)
                    if tot_mb >= 1024.0:
                        size_str = f"{dl_mb / 1024.0:.2f} / {tot_mb / 1024.0:.2f} GB"
                    elif tot_mb > 0:
                        size_str = f"{dl_mb:.0f} / {tot_mb:.0f} MB"
                    else:
                        size_str = f"{dl_mb:.1f} MB"
                    spd_str = f" ({speed_mbps:.1f} MB/s)" if speed_mbps > 0.05 else ""
                    with self._lock:
                        self._install_state.update({
                            "state": "running",
                            "stage": stage,
                            "percent": pct,
                            "downloaded_mb": dl_mb,
                            "total_mb": tot_mb,
                            "speed_mbps": speed_mbps,
                            "message": f"正在下载 {stage}… {size_str}{spd_str}",
                            "error": "",
                        })
                        self.invalidate_status_cache()
        os.replace(part, dest)

    def _run_install(self) -> None:
        try:
            models_dir = self.base_dir / "models" / "breeze"
            if not find_audiocpp_binary(self.base_dir):
                if platform.system() == "Darwin" and platform.machine() == "arm64":
                    tgz_path = models_dir / "audio-macos-arm64-metal.tar.gz"
                    self._download_with_progress(AUDIOCPP_MAC_ARM64_URL, tgz_path, "audiocpp_server")
                    digest = hashlib.sha256(tgz_path.read_bytes()).hexdigest()
                    if digest != AUDIOCPP_MAC_ARM64_SHA256:
                        tgz_path.unlink(missing_ok=True)
                        raise RuntimeError("audiocpp_server SHA-256 verification failed.")
                    bin_dir = models_dir / "bin"
                    bin_dir.mkdir(parents=True, exist_ok=True)
                    with tarfile.open(tgz_path, "r:gz") as tf:
                        for member in tf.getmembers():
                            if member.name.startswith("/") or ".." in Path(member.name).parts:
                                continue
                            tf.extract(member, bin_dir, filter="data")
                    for srv in bin_dir.rglob("audiocpp_server"):
                        if srv != bin_dir / "audiocpp_server" and srv.is_file():
                            shutil.copy2(srv, bin_dir / "audiocpp_server")
                    srv_bin = bin_dir / "audiocpp_server"
                    if srv_bin.is_file():
                        srv_bin.chmod(0o755)
                    tgz_path.unlink(missing_ok=True)
                elif platform.system() == "Windows":
                    win_url = os.environ.get("AUDIOCPP_WIN_URL", "").strip()
                    if not win_url:
                        raise RuntimeError(
                            "Windows 暂未提供内置自动下载的 audiocpp_server.exe。请将编译好的 audiocpp_server.exe 放入 "
                            f"'{models_dir / 'bin'}'，或设置环境变量 BREEZE_AUDIOCPP_BIN / AUDIOCPP_WIN_URL；"
                            "也可以直接在「引擎与设置」使用云端 Gemini 3.8 Flash。"
                        )
                    import zipfile
                    dl_path = models_dir / "audio-win.zip"
                    self._download_with_progress(win_url, dl_path, "audiocpp_server.exe")
                    bin_dir = models_dir / "bin"
                    bin_dir.mkdir(parents=True, exist_ok=True)
                    with zipfile.ZipFile(dl_path, "r") as zf:
                        for member in zf.infolist():
                            if member.filename.startswith("/") or ".." in Path(member.filename).parts:
                                continue
                            zf.extract(member, bin_dir)
                    for srv in bin_dir.rglob("audiocpp_server.exe"):
                        if srv != bin_dir / "audiocpp_server.exe" and srv.is_file():
                            shutil.copy2(srv, bin_dir / "audiocpp_server.exe")
                    dl_path.unlink(missing_ok=True)
                else:
                    raise RuntimeError(
                        "One-click audiocpp_server binary download currently supports macOS Apple Silicon (arm64) only. "
                        "Build audio.cpp for your platform and set BREEZE_AUDIOCPP_BIN."
                    )

            if not find_breeze_model(self.base_dir):
                gguf_path = models_dir / "breeze-tts-2-q8_0.gguf"
                self._download_with_progress(HF_MODEL_URL, gguf_path, "breeze-tts-2-q8_0.gguf")

            with self._lock:
                final_mb = float(self._install_state.get("total_mb") or self._install_state.get("downloaded_mb") or 0.0)
                self._install_state = {
                    "state": "done",
                    "stage": "complete",
                    "percent": 100,
                    "downloaded_mb": round(final_mb, 1),
                    "total_mb": round(final_mb, 1),
                    "speed_mbps": 0.0,
                    "message": "Breeze-TTS-2 已就绪。",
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
