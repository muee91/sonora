"""Managed offline local LLM runtime (`llama.cpp b13895` + `Qwen3.5-4B-Q4_K_M.gguf`).

Runs a dedicated lazy-started `llama-server` instance on loopback port `:17872` so Sonora's
AI Lyrics/Songwriting (`AI 写词与编曲`), AI Director (`AI 导演`), and SFX prompt polishing
work 100% offline with zero API keys while keeping `Breeze-TTS-2` (`:17868`) and
`audiocpp_addons` (`:17871`) untouched.
"""

from __future__ import annotations

import atexit
import http.client
import json
import os
import platform
import re
import shutil
import signal
import subprocess
import tarfile
import threading
import time
import urllib.error
import urllib.request
import zipfile
import model_download
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from breeze_engine import IS_WINDOWS, MAX_LOG_BYTES, _subprocess_kwargs

LLAMA_CPP_VERSION = "b13895"
DEFAULT_LOCAL_LLM_PORT = 17872

LLAMA_MAC_ARM64_URL = (
    "https://github.com/ggml-org/llama.cpp/releases/download/b13895/"
    "llama-b13895-bin-macos-arm64.tar.gz"
)
LLAMA_MAC_ARM64_SIZE = 18000338
LLAMA_MAC_ARM64_SHA256 = "64fbdb46d3868fc7782ecd2f1e4e17d6002773afa1a6c900b7d7fef910c90fc1"

LLAMA_WIN_VULKAN_URL = (
    "https://github.com/ggml-org/llama.cpp/releases/download/b13895/"
    "llama-b13895-bin-win-vulkan-x64.zip"
)
LLAMA_WIN_VULKAN_SIZE = 31271768
LLAMA_WIN_VULKAN_SHA256 = "6ac73346eb5f5f1b561ea5e15e33f1db6199ea00d85c093d8ba399024a752c40"

LLAMA_WIN_CPU_URL = (
    "https://github.com/ggml-org/llama.cpp/releases/download/b13895/"
    "llama-b13895-bin-win-cpu-x64.zip"
)
LLAMA_WIN_CPU_SIZE = 27846400
LLAMA_WIN_CPU_SHA256 = "9e87a9f60fbe5dede619faf3e40b4926008b3c6f6c8e9438ec98ce192b1e9fe4"

LOCAL_LLM_MODEL_ID = "qwen3.5-4b"
LOCAL_LLM_MODEL_FILENAME = "Qwen3.5-4B-Q4_K_M.gguf"
LOCAL_LLM_MODEL_URL = (
    "https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/e87f176479d0855a907a41277aca2f8ee7a09523/Qwen3.5-4B-Q4_K_M.gguf"
)
LOCAL_LLM_MODEL_SIZE_BYTES = 2740937888
LOCAL_LLM_MODEL_SHA256 = "00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4"
LOCAL_LLM_MODEL_SIZE_GB = round(LOCAL_LLM_MODEL_SIZE_BYTES / (1024.0 ** 3), 2)
LOCAL_LLM_LABEL_ZH = "Qwen3.5-4B · 本地写词与导演"
LOCAL_LLM_LABEL_EN = "Qwen3.5-4B · Local Lyrics & Director"

QWEN35_4B_REPO = "unsloth/Qwen3.5-4B-GGUF"
QWEN35_4B_REVISION = "e87f176479d0855a907a41277aca2f8ee7a09523"
QWEN35_9B_REPO = "unsloth/Qwen3.5-9B-GGUF"
QWEN35_9B_REVISION = "3885219b6810b007914f3a7950a8d1b469d598a5"

DEFAULT_LOCAL_LLM_TIER = "qwen3.5-4b-q8"
LEGACY_LOCAL_LLM_TIER = "qwen3.5-4b-q4"

LOCAL_LLM_TIERS: Dict[str, Dict[str, Any]] = {
    "qwen3.5-4b-q4": {
        "id": "qwen3.5-4b-q4",
        "model_id": "qwen3.5-4b",
        "repo": QWEN35_4B_REPO,
        "revision": QWEN35_4B_REVISION,
        "filename": LOCAL_LLM_MODEL_FILENAME,
        "url": LOCAL_LLM_MODEL_URL,
        "size_bytes": LOCAL_LLM_MODEL_SIZE_BYTES,
        "size_gb": round(LOCAL_LLM_MODEL_SIZE_BYTES / (1024.0 ** 3), 2),
        "sha256": LOCAL_LLM_MODEL_SHA256,
        "min_ram_gb": 8,
        "recommended": False,
        "label_zh": "Qwen3.5-4B Q4_K_M · 轻量兼容",
        "label_en": "Qwen3.5-4B Q4_K_M · Compact Legacy",
        "desc_zh": "经典 4-bit 量化（2.55 GiB），已有模型无缝兼容",
        "desc_en": "Classic 4-bit quant (2.55 GiB), seamless legacy compatibility",
    },
    "qwen3.5-4b-ud-q4": {
        "id": "qwen3.5-4b-ud-q4",
        "model_id": "qwen3.5-4b",
        "repo": QWEN35_4B_REPO,
        "revision": QWEN35_4B_REVISION,
        "filename": "Qwen3.5-4B-UD-Q4_K_XL.gguf",
        "url": (
            f"https://huggingface.co/{QWEN35_4B_REPO}/resolve/"
            f"{QWEN35_4B_REVISION}/Qwen3.5-4B-UD-Q4_K_XL.gguf"
        ),
        "size_bytes": 2912109728,
        "size_gb": round(2912109728 / (1024.0 ** 3), 2),
        "sha256": "b252c5610a42ca82d20fe2a12813e9d069eed89292907e26c783eeb0bc961bc7",
        "min_ram_gb": 8,
        "recommended": False,
        "label_zh": "Qwen3.5-4B UD-Q4_K_XL · 8–16GB 动态 4-bit",
        "label_en": "Qwen3.5-4B UD-Q4_K_XL · Low-RAM Dynamic 4-bit",
        "desc_zh": "Unsloth Dynamic 2.0 保留敏感 SSM 层高精度（2.71 GiB），适合 8–16 GB 内存",
        "desc_en": "Unsloth Dynamic 2.0 preserving sensitive SSM precision (2.71 GiB, 8–16 GB RAM)",
    },
    "qwen3.5-4b-q8": {
        "id": "qwen3.5-4b-q8",
        "model_id": "qwen3.5-4b",
        "repo": QWEN35_4B_REPO,
        "revision": QWEN35_4B_REVISION,
        "filename": "Qwen3.5-4B-Q8_0.gguf",
        "url": (
            f"https://huggingface.co/{QWEN35_4B_REPO}/resolve/"
            f"{QWEN35_4B_REVISION}/Qwen3.5-4B-Q8_0.gguf"
        ),
        "size_bytes": 4482403488,
        "size_gb": round(4482403488 / (1024.0 ** 3), 2),
        "sha256": "10cc391b403021dd11c614679d2fd92f611c3681d29e29651b717316965d61e1",
        "min_ram_gb": 16,
        "recommended": True,
        "label_zh": "Qwen3.5-4B Q8_0 · 推荐高质 4B",
        "label_en": "Qwen3.5-4B Q8_0 · Recommended Quality 4B",
        "desc_zh": "高保真 8-bit 量化（4.17 GiB），质量优先默认 4B 档位",
        "desc_en": "High-fidelity 8-bit quant (4.17 GiB), recommended quality-first 4B",
    },
    "qwen3.5-9b-ud-q6": {
        "id": "qwen3.5-9b-ud-q6",
        "model_id": "qwen3.5-9b",
        "repo": QWEN35_9B_REPO,
        "revision": QWEN35_9B_REVISION,
        "filename": "Qwen3.5-9B-UD-Q6_K_XL.gguf",
        "url": (
            f"https://huggingface.co/{QWEN35_9B_REPO}/resolve/"
            f"{QWEN35_9B_REVISION}/Qwen3.5-9B-UD-Q6_K_XL.gguf"
        ),
        "size_bytes": 8756929760,
        "size_gb": round(8756929760 / (1024.0 ** 3), 2),
        "sha256": "33b0050fb9c19abcf815647a78464dad959a06dadaecb0b96af798669f9074d4",
        "min_ram_gb": 24,
        "recommended": False,
        "label_zh": "Qwen3.5-9B UD-Q6_K_XL · 9B Pro 旗舰",
        "label_en": "Qwen3.5-9B UD-Q6_K_XL · 9B Pro Quality",
        "desc_zh": "9B 动态 6-bit XL（8.16 GiB），写词编曲与导演推理更强（建议 ≥24 GB 内存）",
        "desc_en": "9B Dynamic 6-bit XL (8.16 GiB), flagship songwriting & Agent reasoning (>=24 GB RAM)",
    },
    "qwen3.5-9b-q8": {
        "id": "qwen3.5-9b-q8",
        "model_id": "qwen3.5-9b",
        "repo": QWEN35_9B_REPO,
        "revision": QWEN35_9B_REVISION,
        "filename": "Qwen3.5-9B-Q8_0.gguf",
        "url": (
            f"https://huggingface.co/{QWEN35_9B_REPO}/resolve/"
            f"{QWEN35_9B_REVISION}/Qwen3.5-9B-Q8_0.gguf"
        ),
        "size_bytes": 9527502048,
        "size_gb": round(9527502048 / (1024.0 ** 3), 2),
        "sha256": "809626574d0cb43d4becfa56169980da2bb448f2299270f7be443cb89d0a6ae4",
        "min_ram_gb": 32,
        "recommended": False,
        "label_zh": "Qwen3.5-9B Q8_0 · 9B 全 8-bit 满血",
        "label_en": "Qwen3.5-9B Q8_0 · 9B Uniform 8-bit",
        "desc_zh": "9B 均匀 8-bit 高精度（8.87 GiB），适合 ≥32 GB 内存工作站",
        "desc_en": "9B uniform 8-bit precision (8.87 GiB), ideal for >=32 GB RAM workstations",
    },
}

_LOOPBACK_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


class _DownloadCancelled(Exception):
    """Internal signal raised when the local LLM download is paused/cancelled."""


def _fmt_size_mb(v: float) -> str:
    val = max(0.0, float(v))
    if val >= 1024.0:
        return f"{val / 1024.0:.2f} GB"
    return f"{val:.1f} MB" if val < 100.0 else f"{val:.0f} MB"


def strip_thinking_and_fences(raw_text: str) -> str:
    """Strip any stray <think>...</think> blocks (including truncated unclosed tags) and markdown code fences."""
    text = str(raw_text or "").strip()
    text = re.sub(r"<think>.*?</think>", "", text, flags=re.S | re.I).strip()
    # If max_tokens cut off mid-thought before </think>, strip the unclosed CoT prefix too.
    text = re.sub(r"<think>[\s\S]*$", "", text, flags=re.I).strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.S | re.I).strip()
    return text


def _extract_balanced_json_dict(text: str) -> Optional[dict]:
    """Scan for the first balanced JSON object `{...}` outside string literals."""
    decoder = json.JSONDecoder()
    for match in re.finditer(r"\{", text):
        try:
            obj, _ = decoder.raw_decode(text[match.start():])
            if isinstance(obj, dict):
                return obj
        except json.JSONDecodeError:
            continue
    return None


def parse_llm_json_text(raw_text: str) -> dict:
    """Parse strict JSON dict from LLM text, stripping accidental think tags or markdown fences."""
    cleaned = strip_thinking_and_fences(raw_text)
    if not cleaned:
        raise RuntimeError("本地 Qwen3.5-4B 返回内容为空。")
    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass
    balanced = _extract_balanced_json_dict(cleaned)
    if balanced is not None:
        return balanced
    raise RuntimeError("本地 Qwen3.5-4B 返回了无法解析的 JSON 格式。")


def _is_safe_tar_member(member: tarfile.TarInfo, dest_root: Path) -> bool:
    name = (member.name or "").strip()
    if not name or name.startswith("/") or ".." in Path(name).parts:
        return False
    if member.issym() or member.islnk():
        linkname = (member.linkname or "").strip()
        if not linkname or linkname.startswith("/"):
            return False
        try:
            parent = (dest_root / name).parent.resolve()
            target = (parent / linkname).resolve()
            root_resolved = dest_root.resolve()
            target.relative_to(root_resolved)
        except Exception:
            return False
    return True


def _is_llama_companion_posix(entry: Path) -> bool:
    name = entry.name
    if name == "llama-server":
        return True
    if name.endswith(".dylib") or ".dylib." in name:
        return True
    if name.endswith(".metallib") or name.endswith(".so") or ".so." in name:
        return True
    return False


def _atomic_swap_entries(stage_dir: Path, bin_dir: Path) -> None:
    """Atomically swap regular files and symlinks from stage_dir into bin_dir via os.replace."""
    bin_dir.mkdir(parents=True, exist_ok=True)
    for item in list(stage_dir.iterdir()):
        dest = bin_dir / item.name
        if dest.is_dir() and not dest.is_symlink():
            shutil.rmtree(dest, ignore_errors=True)
        os.replace(item, dest)


def extract_llama_tarball(tgz_path: Path, bin_dir: Path) -> Path:
    """Extract `llama-server` + ALL sibling `lib*.dylib` preserving symlinks atomically into bin_dir."""
    parent_dir = bin_dir.parent
    parent_dir.mkdir(parents=True, exist_ok=True)
    stamp = f"{os.getpid()}_{int(time.time() * 1000)}"
    extract_dir = parent_dir / f".llama_extract_{stamp}"
    stage_dir = parent_dir / f".llama_stage_{stamp}"
    extract_dir.mkdir(parents=True, exist_ok=True)
    stage_dir.mkdir(parents=True, exist_ok=True)
    try:
        with tarfile.open(tgz_path, "r:gz") as tf:
            for member in tf.getmembers():
                if not _is_safe_tar_member(member, extract_dir):
                    continue
                if member.isdir():
                    (extract_dir / member.name).mkdir(parents=True, exist_ok=True)
                elif member.issym():
                    dst = extract_dir / member.name
                    dst.parent.mkdir(parents=True, exist_ok=True)
                    if dst.exists() or dst.is_symlink():
                        dst.unlink()
                    os.symlink(member.linkname, dst)
                elif member.isreg():
                    dst = extract_dir / member.name
                    dst.parent.mkdir(parents=True, exist_ok=True)
                    src_fh = tf.extractfile(member)
                    if src_fh is not None:
                        with src_fh, open(dst, "wb") as out_fh:
                            shutil.copyfileobj(src_fh, out_fh)
                        if member.mode:
                            try:
                                os.chmod(dst, member.mode & 0o777)
                            except OSError:
                                pass

        server_src: Optional[Path] = None
        for cand in extract_dir.rglob("llama-server"):
            if cand.is_file() or cand.is_symlink():
                server_src = cand
                break
        if server_src is None:
            raise RuntimeError(f"llama-server 未在 {LLAMA_CPP_VERSION} 压缩包中找到。")

        src_dir = server_src.parent
        for sib in list(src_dir.iterdir()):
            if not (sib.is_symlink() or sib.is_file()):
                continue
            if not _is_llama_companion_posix(sib):
                continue
            dst = stage_dir / sib.name
            os.replace(sib, dst)
            if sib.name == "llama-server" and not dst.is_symlink():
                try:
                    dst.chmod(0o755)
                except OSError:
                    pass

        if not (stage_dir / "llama-server").exists():
            raise RuntimeError(f"llama-server 暂存失败（{LLAMA_CPP_VERSION}）。")
        (stage_dir / ".llama_version").write_text(f"{LLAMA_CPP_VERSION}\n", encoding="utf-8")
        _atomic_swap_entries(stage_dir, bin_dir)
    finally:
        shutil.rmtree(extract_dir, ignore_errors=True)
        shutil.rmtree(stage_dir, ignore_errors=True)

    final_bin = bin_dir / "llama-server"
    if not final_bin.is_symlink():
        try:
            final_bin.chmod(0o755)
        except OSError:
            pass
    return final_bin


def extract_llama_zip(zip_path: Path, bin_dir: Path) -> Path:
    """Extract `llama-server.exe` + ALL sibling `.dll` files atomically into bin_dir."""
    parent_dir = bin_dir.parent
    parent_dir.mkdir(parents=True, exist_ok=True)
    stamp = f"{os.getpid()}_{int(time.time() * 1000)}"
    extract_dir = parent_dir / f".llama_extract_{stamp}"
    stage_dir = parent_dir / f".llama_stage_{stamp}"
    extract_dir.mkdir(parents=True, exist_ok=True)
    stage_dir.mkdir(parents=True, exist_ok=True)
    try:
        with zipfile.ZipFile(zip_path, "r") as zf:
            for member in zf.infolist():
                if member.filename.startswith("/") or ".." in Path(member.filename).parts:
                    continue
                zf.extract(member, extract_dir)

        server_src: Optional[Path] = None
        for cand in extract_dir.rglob("llama-server.exe"):
            if cand.is_file():
                server_src = cand
                break
        if server_src is None:
            raise RuntimeError(f"llama-server.exe 未在 {LLAMA_CPP_VERSION} 压缩包中找到。")

        src_dir = server_src.parent
        for sib in list(src_dir.iterdir()):
            if not sib.is_file():
                continue
            low = sib.name.lower()
            if low == "llama-server.exe" or low.endswith(".dll"):
                os.replace(sib, stage_dir / sib.name)

        if not (stage_dir / "llama-server.exe").is_file():
            raise RuntimeError(f"llama-server.exe 暂存失败（{LLAMA_CPP_VERSION}）。")
        (stage_dir / ".llama_version").write_text(f"{LLAMA_CPP_VERSION}\n", encoding="utf-8")
        _atomic_swap_entries(stage_dir, bin_dir)
    finally:
        shutil.rmtree(extract_dir, ignore_errors=True)
        shutil.rmtree(stage_dir, ignore_errors=True)
    return bin_dir / "llama-server.exe"


def find_llama_binary(base_dir: Path, models_dir: Optional[Path] = None) -> Optional[Path]:
    """Locate managed `llama-server` binary (or explicit `SONORA_LLAMA_SERVER_BIN` override)."""
    models_root = Path(models_dir) if models_dir is not None else (base_dir / "models")
    env_bin = os.environ.get("SONORA_LLAMA_SERVER_BIN", "").strip()
    if env_bin:
        p = Path(env_bin)
        if p.is_file():
            return p
    exe_name = "llama-server.exe" if IS_WINDOWS else "llama-server"
    managed = models_root / "llm" / "bin" / exe_name
    if managed.is_file():
        return managed
    return None


def read_llama_binary_version(base_dir: Path, models_dir: Optional[Path] = None) -> str:
    models_root = Path(models_dir) if models_dir is not None else (base_dir / "models")
    ver_file = models_root / "llm" / "bin" / ".llama_version"
    try:
        if ver_file.is_file():
            v = ver_file.read_text(encoding="utf-8").strip()
            if v:
                return v
    except OSError:
        pass
    return LLAMA_CPP_VERSION if find_llama_binary(base_dir, models_dir=models_root) is not None else ""


class LocalLlmManager:
    """Lazy-started offline `llama-server` manager running Qwen3.5 4B/9B GGUF tiers on `:17872`."""

    def __init__(self, base_dir: Path, work_dir: Optional[Path] = None, models_dir: Optional[Path] = None) -> None:
        self.base_dir = Path(base_dir)
        self.models_root = Path(models_dir).resolve() if models_dir is not None else (self.base_dir / "models")
        self.work_dir = Path(work_dir) if work_dir is not None else (self.base_dir / "workspace_audio" / "llm")
        self.work_dir.mkdir(parents=True, exist_ok=True)
        self._port = self._resolve_port()
        self._lock = threading.RLock()
        # Lifecycle lock for cold start (llama-server can take up to 90s to load).
        # Status polling / shutdown only need self._lock so they never wait on startup.
        self._start_lock = threading.Lock()
        self._infer_lock = threading.Lock()
        self._proc: Optional[subprocess.Popen] = None
        self._running_tier_id: Optional[str] = None
        self._status_cache: Optional[Tuple[float, dict]] = None
        self._cancel_event: Optional[threading.Event] = None
        self._worker_thread: Optional[threading.Thread] = None
        init_spec = self.active_tier_spec()
        self._install_state: Dict[str, Any] = {
            "state": "idle",
            "addon_id": "local_llm",
            "tier_id": init_spec["id"],
            "percent": 0,
            "downloaded_mb": 0.0,
            "total_mb": round(init_spec["size_bytes"] / (1024.0 * 1024.0), 1),
            "speed_mbps": 0.0,
            "eta_sec": None,
            "message": "",
            "error": "",
        }
        atexit.register(self.shutdown)

    @staticmethod
    def _resolve_port() -> int:
        raw = (os.environ.get("SONORA_LOCAL_LLM_PORT") or os.environ.get("LOCAL_LLM_PORT") or "").strip()
        if raw.isdigit() and 1 <= int(raw) <= 65535:
            return int(raw)
        return DEFAULT_LOCAL_LLM_PORT

    def invalidate_status_cache(self) -> None:
        self._status_cache = None

    def _base_url(self) -> str:
        return f"http://127.0.0.1:{self._port}"

    def models_dir(self) -> Path:
        return self.models_root / "llm"

    def bin_dir(self) -> Path:
        return self.models_dir() / "bin"

    def _tier_file(self) -> Path:
        return self.work_dir / "tier.json"

    def _tier_model_path(self, tier_id: str) -> Path:
        spec = LOCAL_LLM_TIERS[tier_id]
        return self.models_dir() / spec["filename"]

    def _is_tier_installed(self, tier_id: str) -> bool:
        mp = self._tier_model_path(tier_id)
        try:
            return mp.is_file() and mp.stat().st_size > 0
        except OSError:
            return False

    def _tier_partial_mb(self, tier_id: str) -> float:
        if self._is_tier_installed(tier_id):
            return 0.0
        mp = self._tier_model_path(tier_id)
        part = mp.with_suffix(mp.suffix + ".part")
        if part.is_file():
            try:
                return round(part.stat().st_size / (1024.0 * 1024.0), 1)
            except OSError:
                return 0.0
        return 0.0

    def get_active_tier(self) -> str:
        """Return active tier ID, honoring `work_dir/tier.json`, auto-detecting legacy Q4_K_M, or defaulting to 4B Q8."""
        tf = self._tier_file()
        try:
            if tf.is_file():
                data = json.loads(tf.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    raw = str(data.get("tier_id") or data.get("active_tier") or "").strip()
                    if raw in LOCAL_LLM_TIERS:
                        return raw
        except Exception:
            pass
        # Auto-detect existing installed weights so legacy Q4_K_M users keep working seamlessly.
        if self._is_tier_installed(DEFAULT_LOCAL_LLM_TIER):
            return DEFAULT_LOCAL_LLM_TIER
        if self._is_tier_installed(LEGACY_LOCAL_LLM_TIER):
            return LEGACY_LOCAL_LLM_TIER
        for tid in LOCAL_LLM_TIERS:
            if self._is_tier_installed(tid):
                return tid
        return DEFAULT_LOCAL_LLM_TIER

    def active_tier_spec(self) -> Dict[str, Any]:
        return LOCAL_LLM_TIERS[self.get_active_tier()]

    def _write_tier_selection(self, tier_id: str) -> str:
        tid = str(tier_id or "").strip()
        if tid not in LOCAL_LLM_TIERS:
            raise ValueError(
                f"Unsupported local LLM tier: {tier_id!r} (expected one of {list(LOCAL_LLM_TIERS.keys())})"
            )
        tf = self._tier_file()
        tf.parent.mkdir(parents=True, exist_ok=True)
        tmp = tf.with_suffix(".json.tmp")
        tmp.write_text(json.dumps({"tier_id": tid}, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, tf)
        return tid

    def list_model_tiers(self) -> List[dict]:
        """List all verified Qwen3.5 4B/9B quality tiers with install/active state."""
        active_id = self.get_active_tier()
        out: List[dict] = []
        for tid, spec in LOCAL_LLM_TIERS.items():
            out.append({
                "id": tid,
                "model_id": spec["model_id"],
                "repo": spec["repo"],
                "revision": spec["revision"],
                "filename": spec["filename"],
                "url": spec["url"],
                "size_bytes": spec["size_bytes"],
                "size_gb": spec["size_gb"],
                "sha256": spec["sha256"],
                "min_ram_gb": spec["min_ram_gb"],
                "recommended": spec["recommended"],
                "label_zh": spec["label_zh"],
                "label_en": spec["label_en"],
                "desc_zh": spec["desc_zh"],
                "desc_en": spec["desc_en"],
                "installed": self._is_tier_installed(tid),
                "partial_mb": self._tier_partial_mb(tid),
                "active": tid == active_id,
            })
        return out

    def set_active_tier(self, tier_id: str) -> dict:
        """Persist selected local LLM tier in `work_dir/tier.json` and return updated status."""
        tid = str(tier_id or "").strip()
        if tid not in LOCAL_LLM_TIERS:
            raise ValueError(
                f"Unsupported local LLM tier: {tier_id!r} (expected one of {list(LOCAL_LLM_TIERS.keys())})"
            )
        with self._lock:
            if self._install_state.get("state") in ("running", "queued"):
                raise RuntimeError("正在下载本地大模型，请先暂停或等待下载完成后再切换档位。")
            prev = self.get_active_tier()
            self._write_tier_selection(tid)
            spec = LOCAL_LLM_TIERS[tid]
            tot_mb = round(spec["size_bytes"] / (1024.0 * 1024.0), 1)
            partial_mb = self._tier_partial_mb(tid)
            pct = (
                100
                if self._is_tier_installed(tid)
                else (
                    max(0, min(95, int(round((partial_mb / tot_mb) * 100))))
                    if (partial_mb > 0 and tot_mb > 0)
                    else 0
                )
            )
            self._install_state = {
                "state": "idle",
                "addon_id": "local_llm",
                "tier_id": tid,
                "percent": pct,
                "downloaded_mb": partial_mb,
                "total_mb": tot_mb,
                "speed_mbps": 0.0,
                "eta_sec": None,
                "message": "",
                "error": "",
            }
        if prev != tid and self.is_running() and not self.is_busy():
            self.shutdown(fast=True)
        self.invalidate_status_cache()
        return self.get_status(force=True)

    def model_path(self, tier_id: Optional[str] = None) -> Path:
        tid = tier_id if (tier_id and tier_id in LOCAL_LLM_TIERS) else self.get_active_tier()
        return self._tier_model_path(tid)

    def _pid_file(self) -> Path:
        return self.work_dir / "llama_server.pid"

    def _log_file(self) -> Path:
        return self.work_dir / "llama_server.log"

    def is_binary_ready(self) -> bool:
        return find_llama_binary(self.base_dir, models_dir=self.models_root) is not None

    def is_model_installed(self, tier_id: Optional[str] = None) -> bool:
        mp = self.model_path(tier_id)
        try:
            return mp.is_file() and mp.stat().st_size > 0
        except OSError:
            return False

    def is_installed(self) -> bool:
        """True when both `llama-server` binary and active tier GGUF are ready for offline inference."""
        return bool(self.is_binary_ready() and self.is_model_installed())

    def _partial_mb(self, tier_id: Optional[str] = None) -> float:
        tid = tier_id if (tier_id and tier_id in LOCAL_LLM_TIERS) else self.get_active_tier()
        return self._tier_partial_mb(tid)

    def _model_size_gb(self, tier_id: Optional[str] = None) -> float:
        tid = tier_id if (tier_id and tier_id in LOCAL_LLM_TIERS) else self.get_active_tier()
        mp = self._tier_model_path(tid)
        if mp.is_file():
            try:
                sz = mp.stat().st_size
                if sz > 0:
                    return round(sz / (1024.0 ** 3), 2)
            except OSError:
                pass
        return float(LOCAL_LLM_TIERS[tid]["size_gb"])

    @staticmethod
    def _compute_eta_sec(cur_bytes: int, total_bytes: int, speed_mbps: float) -> Optional[int]:
        if speed_mbps <= 0.05 or total_bytes <= cur_bytes:
            return None
        rem = float(total_bytes - cur_bytes)
        bps = float(speed_mbps) * 1024.0 * 1024.0
        return max(1, int(round(rem / bps)))

    def _loopback_request(
        self,
        path: str,
        payload: Optional[dict] = None,
        method: str = "GET",
        timeout: float = 30.0,
    ) -> Tuple[int, dict]:
        url = f"{self._base_url()}{path}"
        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        headers = {"Content-Type": "application/json"} if payload is not None else {}
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with _LOOPBACK_OPENER.open(req, timeout=timeout) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                parsed = json.loads(raw) if raw.strip() else {}
                return int(getattr(resp, "status", 200) or 200), parsed
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", errors="ignore")[:500]
            try:
                err_obj = json.loads(body)
                err_inner = err_obj.get("error")
                if isinstance(err_inner, dict):
                    detail = err_inner.get("message") or body
                else:
                    detail = err_obj.get("detail") or body
            except Exception:
                detail = body
            raise RuntimeError(f"llama-server HTTP {e.code}: {detail}") from e
        except (urllib.error.URLError, http.client.HTTPException, ConnectionError) as e:
            if isinstance(getattr(e, "reason", None), TimeoutError):
                raise TimeoutError(str(e)) from e
            raise RuntimeError(f"llama-server connection error: {e}") from e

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
        except OSError:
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
                    if "llama-server" in (out.stdout or "").lower():
                        verified_win.append(pid)
                except Exception:
                    pass
            return verified_win

        try:
            out = subprocess.run(
                ["lsof", f"-tiTCP:{self._port}", "-sTCP:LISTEN"],
                capture_output=True,
                text=True,
                timeout=2,
                check=False,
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
                    capture_output=True,
                    text=True,
                    timeout=1,
                    check=False,
                )
                if "llama-server" in (cmd_out.stdout or ""):
                    verified.append(pid)
            except Exception:
                pass
        return verified

    def _get_process_rss_mb(self) -> int:
        pids = self._find_managed_pids()
        if not pids:
            return 0
        total_kb = 0
        if IS_WINDOWS:
            for pid in pids:
                try:
                    out = subprocess.run(
                        ["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"],
                        capture_output=True,
                        text=True,
                        timeout=2,
                        check=False,
                        **_subprocess_kwargs(text=True),
                    )
                    m = re.search(r"\"([\d,]+)\s*K\"", out.stdout or "")
                    if m:
                        total_kb += int(m.group(1).replace(",", ""))
                except Exception:
                    pass
            return int(round(total_kb / 1024)) if total_kb > 0 else 0
        for pid in pids:
            try:
                out = subprocess.run(
                    ["ps", "-o", "rss=", "-p", str(pid)],
                    capture_output=True,
                    text=True,
                    timeout=1,
                    check=False,
                )
                val = (out.stdout or "").strip()
                if val.isdigit():
                    total_kb += int(val)
            except Exception:
                pass
        return int(round(total_kb / 1024)) if total_kb > 0 else 0

    def is_running(self) -> bool:
        if self._proc is not None and self._proc.poll() is not None:
            self._proc = None
        try:
            status, body = self._loopback_request("/health", method="GET", timeout=0.6)
            return status == 200 and str(body.get("status") or "").lower() == "ok"
        except Exception:
            return False

    def get_status(self, force: bool = False) -> dict:
        with self._lock:
            inst_copy = dict(self._install_state)
        now = time.monotonic()
        if (
            not force
            and inst_copy.get("state") not in ("running", "queued")
            and self._status_cache is not None
            and (now - self._status_cache[0]) < 2.5
        ):
            cached = dict(self._status_cache[1])
            cached["install"] = inst_copy
            return cached

        bin_ready = self.is_binary_ready()
        bin_ver = read_llama_binary_version(self.base_dir, models_dir=self.models_root) if bin_ready else ""
        active_tier = self.get_active_tier()
        spec = LOCAL_LLM_TIERS[active_tier]
        tiers = self.list_model_tiers()
        model_inst = self.is_model_installed(active_tier)
        ready = bool(bin_ready and model_inst)
        running = self.is_running()
        memory_mb = self._get_process_rss_mb() if running else 0
        family_name = "Qwen3.5-9B" if spec["model_id"] == "qwen3.5-9b" else "Qwen3.5-4B"
        res = {
            "binary_ready": bin_ready,
            "binary_version": bin_ver,
            "installed": model_inst,
            "ready": ready,
            "running": running,
            "memory_mb": memory_mb,
            "active_tier": active_tier,
            "tiers": tiers,
            "model_size_gb": self._model_size_gb(active_tier),
            "partial_mb": self._partial_mb(active_tier),
            "model_label_zh": spec["label_zh"],
            "model_label_en": spec["label_en"],
            "port": self._port,
            "install": inst_copy,
            "license_tier": "commercial",
            "license_label_zh": "Apache-2.0 可商用",
            "license_label_en": "Apache-2.0",
            "license_note": f"{family_name}: Apache-2.0 License · llama.cpp: MIT",
        }
        self._status_cache = (now, dict(res))
        return res

    def _set_install(
        self,
        state: str,
        percent: int,
        message: str,
        downloaded_mb: Optional[float] = None,
        total_mb: Optional[float] = None,
        speed_mbps: Optional[float] = None,
        eta_sec: Optional[int] = None,
        error: str = "",
        expected_cancel_ev: Optional[threading.Event] = None,
        tier_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        with self._lock:
            if expected_cancel_ev is not None and self._cancel_event is not expected_cancel_ev:
                return dict(self._install_state)
            prev = self._install_state
            entry: Dict[str, Any] = {
                "state": state,
                "addon_id": "local_llm",
                "tier_id": tier_id or prev.get("tier_id") or self.get_active_tier(),
                "percent": max(0, min(100, int(percent))),
                "downloaded_mb": round(
                    float(prev.get("downloaded_mb", 0.0) if downloaded_mb is None else downloaded_mb), 1
                ),
                "total_mb": round(float(prev.get("total_mb", 0.0) if total_mb is None else total_mb), 1),
                "speed_mbps": round(
                    float(prev.get("speed_mbps", 0.0) if speed_mbps is None else speed_mbps), 1
                ),
                "eta_sec": int(eta_sec) if eta_sec is not None else None,
                "message": message,
                "error": error,
            }
            self._install_state = entry
            self.invalidate_status_cache()
            return dict(entry)

    def start_install(self, tier_id: Optional[str] = None) -> dict:
        if tier_id is not None:
            req_tid = str(tier_id or "").strip()
            if req_tid not in LOCAL_LLM_TIERS:
                raise ValueError(
                    f"Unsupported local LLM tier: {tier_id!r} (expected one of {list(LOCAL_LLM_TIERS.keys())})"
                )
        else:
            req_tid = None

        prev_worker: Optional[threading.Thread] = None
        with self._lock:
            if self._install_state.get("state") in ("running", "queued"):
                return dict(self._install_state)
            prev_worker = self._worker_thread
        if prev_worker is not None and prev_worker.is_alive():
            prev_worker.join(timeout=1.5)
            if prev_worker.is_alive():
                raise RuntimeError("正在停止上一次下载，请稍候。")
        need_shutdown = False
        with self._lock:
            if self._install_state.get("state") in ("running", "queued"):
                return dict(self._install_state)
            if self._worker_thread is not None and self._worker_thread.is_alive():
                raise RuntimeError("正在停止上一次下载，请稍候。")
            if req_tid is not None:
                prev_tid = self.get_active_tier()
                self._write_tier_selection(req_tid)
                need_shutdown = prev_tid != req_tid
                target_tid = req_tid
            else:
                target_tid = self.get_active_tier()
            spec = dict(LOCAL_LLM_TIERS[target_tid])
            tot_mb = round(spec["size_bytes"] / (1024.0 * 1024.0), 1)
            partial_mb = self._tier_partial_mb(target_tid)
            init_pct = (
                max(0, min(95, int(round((partial_mb / tot_mb) * 100))))
                if (partial_mb > 0 and tot_mb > 0)
                else 0
            )
            cancel_ev = threading.Event()
            self._cancel_event = cancel_ev
            entry: Dict[str, Any] = {
                "state": "running",
                "addon_id": "local_llm",
                "tier_id": target_tid,
                "percent": init_pct,
                "downloaded_mb": partial_mb,
                "total_mb": tot_mb,
                "speed_mbps": 0.0,
                "eta_sec": None,
                "message": f"正在准备下载 {spec['label_zh']}…",
                "error": "",
            }
            self._install_state = entry
            self.invalidate_status_cache()
            worker = threading.Thread(
                target=self._install_worker,
                args=(cancel_ev, spec),
                daemon=True,
                name="sonora-local-llm-install",
            )
            self._worker_thread = worker
        if need_shutdown and self.is_running() and not self.is_busy():
            self.shutdown(fast=True)
        worker.start()
        return dict(entry)

    def cancel_install(self) -> dict:
        with self._lock:
            if self._cancel_event is not None:
                self._cancel_event.set()
            active_tid = self._install_state.get("tier_id") or self.get_active_tier()
            if active_tid not in LOCAL_LLM_TIERS:
                active_tid = self.get_active_tier()
            spec = LOCAL_LLM_TIERS[active_tid]
            tot_mb = round(spec["size_bytes"] / (1024.0 * 1024.0), 1)
            partial_mb = self._tier_partial_mb(active_tid)
            pct = (
                max(0, min(95, int(round((partial_mb / tot_mb) * 100))))
                if (partial_mb > 0 and tot_mb > 0)
                else 0
            )
            self._install_state = {
                "state": "idle",
                "addon_id": "local_llm",
                "tier_id": active_tid,
                "percent": pct,
                "downloaded_mb": partial_mb,
                "total_mb": tot_mb,
                "speed_mbps": 0.0,
                "eta_sec": None,
                "message": "已暂停下载（已保留断点续传）",
                "error": "",
            }
            self.invalidate_status_cache()
        return {"ok": True, **self.get_status(force=True)}

    def _download_file_with_resume(
        self,
        url: str,
        dest: Path,
        label: str,
        pct_min: int,
        pct_max: int,
        cancel_event: Optional[threading.Event] = None,
        *,
        expected_bytes: int,
        expected_digest: str,
    ) -> int:
        part = dest.with_suffix(dest.suffix + ".part")

        def report(downloaded, file_total, speed_mbps):
            tot_bytes = max(file_total, downloaded)
            dl_mb = round(downloaded / (1024.0 * 1024.0), 1)
            tot_mb = round(tot_bytes / (1024.0 * 1024.0), 1)
            frac = min(1.0, downloaded / float(max(1, tot_bytes)))
            pct = int(round(pct_min + (pct_max - pct_min) * frac))
            eta_sec = self._compute_eta_sec(downloaded, tot_bytes, speed_mbps)
            size_str = (
                f"{_fmt_size_mb(dl_mb)} / {_fmt_size_mb(tot_mb)}"
                if tot_mb > 0.0
                else _fmt_size_mb(dl_mb)
            )
            spd_str = f" ({speed_mbps:.1f} MB/s)" if speed_mbps > 0.05 else ""
            self._set_install(
                "running",
                pct,
                f"正在下载 {label}… {size_str}{spd_str}",
                downloaded_mb=dl_mb,
                total_mb=tot_mb,
                speed_mbps=speed_mbps,
                eta_sec=eta_sec,
                error="",
                expected_cancel_ev=cancel_event,
            )

        try:
            return model_download.download(
                url, dest, part, expected_bytes, expected_digest,
                cancel_event or threading.Event(), model_download.metered(part, expected_bytes, report),
            )
        except model_download.Paused:
            raise _DownloadCancelled() from None

    def _install_llama_binary(self, cancel_ev: threading.Event) -> Path:
        sys_name = platform.system()
        mach = platform.machine().lower()
        mdir = self.models_dir()
        bdir = self.bin_dir()
        mdir.mkdir(parents=True, exist_ok=True)

        if sys_name == "Darwin" and mach in ("arm64", "aarch64"):
            tgz = mdir / f"llama-{LLAMA_CPP_VERSION}-bin-macos-arm64.tar.gz"
            try:
                self._download_file_with_resume(
                    LLAMA_MAC_ARM64_URL,
                    tgz,
                    f"llama-server {LLAMA_CPP_VERSION} (Metal)",
                    pct_min=1,
                    pct_max=8,
                    cancel_event=cancel_ev,
                    expected_bytes=LLAMA_MAC_ARM64_SIZE,
                    expected_digest=LLAMA_MAC_ARM64_SHA256,
                )
                self._set_install("running", 9, f"正在解压 llama-server {LLAMA_CPP_VERSION}…", expected_cancel_ev=cancel_ev)
                self.shutdown(fast=True)
                return extract_llama_tarball(tgz, bdir)
            finally:
                tgz.unlink(missing_ok=True)

        if sys_name == "Windows":
            pref = os.environ.get("SONORA_LLAMA_WIN_BACKEND", "vulkan").strip().lower()
            if pref == "cpu":
                candidates = [
                    (
                        LLAMA_WIN_CPU_URL,
                        LLAMA_WIN_CPU_SIZE,
                        LLAMA_WIN_CPU_SHA256,
                        f"llama-server {LLAMA_CPP_VERSION} (CPU)",
                    )
                ]
            else:
                candidates = [
                    (
                        LLAMA_WIN_VULKAN_URL,
                        LLAMA_WIN_VULKAN_SIZE,
                        LLAMA_WIN_VULKAN_SHA256,
                        f"llama-server {LLAMA_CPP_VERSION} (Vulkan)",
                    ),
                    (
                        LLAMA_WIN_CPU_URL,
                        LLAMA_WIN_CPU_SIZE,
                        LLAMA_WIN_CPU_SHA256,
                        f"llama-server {LLAMA_CPP_VERSION} (CPU)",
                    ),
                ]
            last_err: Optional[Exception] = None
            for url, expected_sz, expected_sha, label in candidates:
                zpath = mdir / f"llama-{LLAMA_CPP_VERSION}-win.zip"
                try:
                    self._download_file_with_resume(
                        url,
                        zpath,
                        label,
                        pct_min=1,
                        pct_max=8,
                        cancel_event=cancel_ev,
                        expected_bytes=expected_sz,
                        expected_digest=expected_sha,
                    )
                    self._set_install("running", 9, f"正在解压 {label}…", expected_cancel_ev=cancel_ev)
                    self.shutdown(fast=True)
                    extracted = extract_llama_zip(zpath, bdir)
                    # Probe binary startup so missing vulkan-1.dll (0xC0000135) falls back to CPU zip.
                    try:
                        probe = subprocess.run(
                            [str(extracted), "--version"],
                            capture_output=True,
                            timeout=10,
                            check=False,
                            cwd=str(extracted.parent),
                            **_subprocess_kwargs(),
                        )
                        if probe.returncode != 0:
                            err_out = (probe.stderr or probe.stdout or b"").decode("utf-8", errors="ignore").strip()[:240]
                            raise RuntimeError(
                                f"{label} 启动自检失败 (exit {probe.returncode}){': ' + err_out if err_out else ''}"
                            )
                    except Exception:
                        shutil.rmtree(bdir, ignore_errors=True)
                        raise
                    return extracted
                except _DownloadCancelled:
                    raise
                except Exception as exc:
                    last_err = exc
                finally:
                    zpath.unlink(missing_ok=True)
            raise RuntimeError(f"Windows llama-server {LLAMA_CPP_VERSION} 安装失败：{last_err}")

        raise RuntimeError(
            f"内置 llama-server {LLAMA_CPP_VERSION} 一键下载目前支持 macOS Apple Silicon (arm64) 与 Windows x64；"
            "其他平台可自行安装 llama-server 并设置 SONORA_LLAMA_SERVER_BIN，或接入本机 Ollama。"
        )

    def _install_worker(self, cancel_ev: threading.Event, tier_spec: Optional[Dict[str, Any]] = None) -> None:
        spec = dict(tier_spec) if tier_spec is not None else dict(self.active_tier_spec())
        tid = spec["id"]
        tot_mb = round(spec["size_bytes"] / (1024.0 * 1024.0), 1)
        try:
            if not self.is_binary_ready():
                self._install_llama_binary(cancel_ev)

            if cancel_ev.is_set():
                raise _DownloadCancelled()

            mp = self._tier_model_path(tid)
            if not self._is_tier_installed(tid):
                self._download_file_with_resume(
                    spec["url"],
                    mp,
                    spec["filename"],
                    pct_min=10,
                    pct_max=99,
                    cancel_event=cancel_ev,
                    expected_bytes=spec["size_bytes"],
                    expected_digest=spec["sha256"],
                )

            final_mb = round(mp.stat().st_size / (1024.0 * 1024.0), 1) if mp.is_file() else tot_mb
            self._set_install(
                "done",
                100,
                f"{spec['label_zh']} 已就绪。",
                downloaded_mb=final_mb,
                total_mb=final_mb,
                speed_mbps=0.0,
                eta_sec=0,
                error="",
                expected_cancel_ev=cancel_ev,
                tier_id=tid,
            )
        except _DownloadCancelled:
            partial_mb = self._tier_partial_mb(tid)
            pct = (
                max(0, min(95, int(round((partial_mb / tot_mb) * 100))))
                if (partial_mb > 0 and tot_mb > 0)
                else 0
            )
            self._set_install(
                "idle",
                pct,
                "已暂停下载（已保留断点续传）",
                downloaded_mb=partial_mb,
                total_mb=tot_mb,
                speed_mbps=0.0,
                eta_sec=None,
                error="",
                expected_cancel_ev=cancel_ev,
                tier_id=tid,
            )
        except Exception as exc:
            if cancel_ev.is_set():
                partial_mb = self._tier_partial_mb(tid)
                pct = (
                    max(0, min(95, int(round((partial_mb / tot_mb) * 100))))
                    if (partial_mb > 0 and tot_mb > 0)
                    else 0
                )
                self._set_install(
                    "idle",
                    pct,
                    "已暂停下载（已保留断点续传）",
                    downloaded_mb=partial_mb,
                    total_mb=tot_mb,
                    speed_mbps=0.0,
                    eta_sec=None,
                    error="",
                    expected_cancel_ev=cancel_ev,
                    tier_id=tid,
                )
            else:
                self._set_install(
                    "error",
                    0,
                    str(exc),
                    speed_mbps=0.0,
                    eta_sec=None,
                    error=str(exc),
                    expected_cancel_ev=cancel_ev,
                    tier_id=tid,
                )
        finally:
            with self._lock:
                if self._worker_thread is threading.current_thread():
                    self._worker_thread = None
                if self._cancel_event is cancel_ev:
                    self._cancel_event = None

    def _truncate_log_if_large(self, log_path: Path) -> None:
        try:
            if log_path.is_file() and log_path.stat().st_size > MAX_LOG_BYTES:
                data = log_path.read_bytes()[-262144:]
                log_path.write_bytes(data)
        except OSError:
            pass

    def ensure_running(self, startup_timeout: float = 90.0) -> None:
        with self._start_lock:
            spec = self.active_tier_spec()
            active_tid = spec["id"]
            if self.is_running():
                if self._running_tier_id is not None and self._running_tier_id != active_tid:
                    self.shutdown(fast=True)
                else:
                    return
            binary = find_llama_binary(self.base_dir, models_dir=self.models_root)
            if binary is None:
                raise RuntimeError(
                    f"尚未安装内置 llama-server 引擎。请前往「引擎与设置 → 引擎与模型」一键下载 {spec['label_zh']}。"
                )
            mp = self.model_path()
            if not self.is_model_installed():
                raise RuntimeError(
                    f"尚未下载 {spec['label_zh']} 离线模型。请前往「引擎与设置 → 引擎与模型」一键下载。"
                )

            self.shutdown(fast=True)
            log_path = self._log_file()
            log_path.parent.mkdir(parents=True, exist_ok=True)
            self._truncate_log_if_large(log_path)

            ngl_env = os.environ.get("SONORA_LLAMA_NGL", "").strip()
            if ngl_env.lstrip("-").isdigit():
                ngl_candidates = [ngl_env]
            else:
                ngl_candidates = ["99", "0"]

            last_exit_err: Optional[RuntimeError] = None
            for idx, ngl_val in enumerate(ngl_candidates):
                if idx > 0:
                    self.shutdown(fast=True)
                cmd = [
                    str(binary),
                    "--host",
                    "127.0.0.1",
                    "--port",
                    str(self._port),
                    "-m",
                    str(mp),
                    "-c",
                    "8192",
                    "-ngl",
                    ngl_val,
                    "--jinja",
                    "--chat-template-kwargs",
                    '{"enable_thinking":false}',
                    "--reasoning-budget",
                    "0",
                    "--no-webui",
                ]
                log_fh = open(log_path, "ab")
                try:
                    with self._lock:
                        proc = subprocess.Popen(
                            cmd,
                            stdout=log_fh,
                            stderr=subprocess.STDOUT,
                            cwd=str(binary.parent),
                            **_subprocess_kwargs(new_group=True),
                        )
                        self._proc = proc
                        self._running_tier_id = active_tid
                        try:
                            self._pid_file().write_text(f"{proc.pid}\n", encoding="utf-8")
                        except OSError:
                            pass
                finally:
                    log_fh.close()

                deadline = time.monotonic() + float(startup_timeout)
                exited_early = False
                while time.monotonic() < deadline:
                    if proc.poll() is not None:
                        tail = ""
                        try:
                            tail = log_path.read_text(encoding="utf-8", errors="ignore")[-500:]
                        except OSError:
                            pass
                        self.invalidate_status_cache()
                        last_exit_err = RuntimeError(
                            f"llama-server (-ngl {ngl_val}) 意外退出（exit {proc.returncode}）：{tail}"
                        )
                        exited_early = True
                        break
                    try:
                        status, body = self._loopback_request("/health", method="GET", timeout=2.0)
                        if status == 200 and str(body.get("status") or "").lower() == "ok":
                            self.invalidate_status_cache()
                            return
                    except Exception:
                        pass
                    time.sleep(0.3)

                if exited_early and idx + 1 < len(ngl_candidates):
                    continue
                if last_exit_err is not None and exited_early:
                    raise last_exit_err
                break

            self.shutdown(fast=True)
            raise RuntimeError(f"内置 {spec['label_zh']} 在 {int(startup_timeout)} 秒内未能完成加载启动。")

    def warmup(self) -> dict:
        with self._infer_lock:
            self.ensure_running()
            return self.get_status(force=True)

    def chat_text(
        self,
        prompt: str,
        system_prompt: str = "",
        timeout: float = 120.0,
    ) -> str:
        with self._infer_lock:
            self.ensure_running()
            spec = self.active_tier_spec()
            messages: List[Dict[str, str]] = []
            if system_prompt and system_prompt.strip():
                messages.append({"role": "system", "content": system_prompt.strip()})
            messages.append({"role": "user", "content": prompt})
            payload: Dict[str, Any] = {
                "model": spec["model_id"],
                "messages": messages,
                "temperature": 0.7,
                "max_tokens": 2048,
            }
            _, res = self._loopback_request(
                "/v1/chat/completions",
                payload=payload,
                method="POST",
                timeout=timeout,
            )
            choices = res.get("choices")
            if not isinstance(choices, list) or not choices:
                raise RuntimeError(f"本地 {spec['label_zh']} 未返回有效回复。")
            msg = choices[0].get("message") if isinstance(choices[0], dict) else None
            content = msg.get("content") if isinstance(msg, dict) else None
            cleaned = strip_thinking_and_fences(str(content or ""))
            if not cleaned:
                raise RuntimeError(f"本地 {spec['label_zh']} 返回了空内容。")
            self.invalidate_status_cache()
            return cleaned

    def chat_json(
        self,
        prompt: str,
        system_prompt: str = "",
        json_schema: Optional[dict] = None,
        timeout: float = 120.0,
        max_tokens: Optional[int] = None,
    ) -> dict:
        with self._infer_lock:
            self.ensure_running()
            spec = self.active_tier_spec()
            sys_msg = (system_prompt or "").strip()
            if json_schema:
                schema_hint = (
                    "Return ONLY a single valid JSON object matching this JSON schema:\n"
                    f"{json.dumps(json_schema, ensure_ascii=False)}"
                )
                sys_msg = f"{sys_msg}\n{schema_hint}".strip() if sys_msg else schema_hint
            messages: List[Dict[str, str]] = []
            if sys_msg:
                messages.append({"role": "system", "content": sys_msg})
            messages.append({"role": "user", "content": prompt})
            if isinstance(max_tokens, int) and max_tokens > 0:
                eff_max_tokens = max(64, min(int(max_tokens), 4096))
            elif (
                isinstance(json_schema, dict)
                and isinstance(json_schema.get("properties"), dict)
                and {"thought", "tool", "arguments", "final"} <= set(json_schema["properties"].keys())
            ):
                # Agent planner step decisions are compact JSON (<400 tokens); capping at 768
                # leaves >=7,400 input tokens inside the 8,192 context window.
                eff_max_tokens = 768
            else:
                eff_max_tokens = 2048
            has_strict_schema = (
                isinstance(json_schema, dict)
                and bool(json_schema.get("properties") or json_schema.get("anyOf") or json_schema.get("oneOf"))
            )
            response_format: Dict[str, Any] = (
                {
                    "type": "json_schema",
                    "json_schema": {
                        "name": "sonora_schema",
                        "strict": True,
                        "schema": json_schema,
                    },
                }
                if has_strict_schema
                else {"type": "json_object"}
            )
            payload: Dict[str, Any] = {
                "model": spec["model_id"],
                "messages": messages,
                "temperature": 0.6,
                "max_tokens": eff_max_tokens,
                "response_format": response_format,
            }
            try:
                _, res = self._loopback_request(
                    "/v1/chat/completions",
                    payload=payload,
                    method="POST",
                    timeout=timeout,
                )
            except RuntimeError as exc:
                # Fall back to generic json_object only if the server rejects the GBNF schema.
                err_low = str(exc).lower()
                if has_strict_schema and any(
                    tok in err_low for tok in ("http 400", "http 422", "json_schema", "grammar", "schema")
                ):
                    fallback_payload = {**payload, "response_format": {"type": "json_object"}}
                    _, res = self._loopback_request(
                        "/v1/chat/completions",
                        payload=fallback_payload,
                        method="POST",
                        timeout=timeout,
                    )
                else:
                    raise
            choices = res.get("choices")
            if not isinstance(choices, list) or not choices:
                raise RuntimeError(f"本地 {spec['label_zh']} 未返回有效回复。")
            msg = choices[0].get("message") if isinstance(choices[0], dict) else None
            content = msg.get("content") if isinstance(msg, dict) else None
            self.invalidate_status_cache()
            return parse_llm_json_text(str(content or ""))

    def is_busy(self) -> bool:
        return self._infer_lock.locked()

    def unload(self) -> dict:
        with self._infer_lock:
            self.shutdown(fast=False)
            return self.get_status(force=True)

    def delete_model(self, tier_id: Optional[str] = None) -> dict:
        if tier_id is not None and tier_id not in LOCAL_LLM_TIERS:
            raise ValueError(
                f"Unsupported local LLM tier: {tier_id!r} (expected one of {list(LOCAL_LLM_TIERS.keys())})"
            )
        target_tid = tier_id or self.get_active_tier()
        is_active = target_tid == self.get_active_tier()
        if is_active:
            self.cancel_install()
            worker = self._worker_thread
            if worker is not None and worker.is_alive():
                worker.join(timeout=2.5)
        with self._infer_lock:
            if is_active or self._running_tier_id == target_tid:
                self.shutdown(fast=True)
            mp = self._tier_model_path(target_tid)
            for cand in (mp, mp.with_suffix(mp.suffix + ".part")):
                try:
                    cand.unlink(missing_ok=True)
                except OSError:
                    pass
            with self._lock:
                if is_active:
                    spec = LOCAL_LLM_TIERS[target_tid]
                    self._install_state = {
                        "state": "idle",
                        "addon_id": "local_llm",
                        "tier_id": target_tid,
                        "percent": 0,
                        "downloaded_mb": 0.0,
                        "total_mb": round(spec["size_bytes"] / (1024.0 * 1024.0), 1),
                        "speed_mbps": 0.0,
                        "eta_sec": None,
                        "message": "",
                        "error": "",
                    }
                self.invalidate_status_cache()
            return self.get_status(force=True)

    def shutdown(self, fast: bool = False) -> None:
        wait_sec = 1.0 if fast else 5.0
        kill_wait = 0.8 if fast else 3.0
        with self._lock:
            proc = self._proc
            self._proc = None
            self._running_tier_id = None
            if proc is not None and proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=wait_sec)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    try:
                        proc.wait(timeout=kill_wait)
                    except subprocess.TimeoutExpired:
                        pass
            for pid in self._find_managed_pids():
                if IS_WINDOWS:
                    try:
                        subprocess.run(
                            ["taskkill", "/F", "/T", "/PID", str(pid)],
                            capture_output=True,
                            timeout=3,
                            check=False,
                            **_subprocess_kwargs(),
                        )
                    except Exception:
                        pass
                else:
                    try:
                        os.kill(pid, signal.SIGTERM)
                    except OSError:
                        continue
                    deadline = time.monotonic() + wait_sec
                    alive = True
                    while time.monotonic() < deadline:
                        try:
                            os.kill(pid, 0)
                        except OSError:
                            alive = False
                            break
                        time.sleep(0.05)
                    if alive:
                        try:
                            os.kill(pid, signal.SIGKILL)
                        except OSError:
                            pass
            try:
                self._pid_file().unlink(missing_ok=True)
            except OSError:
                pass
            self.invalidate_status_cache()
