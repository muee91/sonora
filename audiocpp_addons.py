"""Managed audio.cpp v0.9.8 complementary addon models (VC, Voice Isolator, Qwen3-ASR + Forced Aligner).

Runs a dedicated lazy-started `audiocpp_server v0.9.8` instance (with `ui_management: true` and
`max_loaded_models: 1`) on its own loopback port so `Breeze-TTS-2` on `:17868` stays 100% untouched.
"""

from __future__ import annotations

import array
import atexit
import base64
import binascii
import contextlib
from collections import deque
import hashlib
import http.client
import io
import json
import logging
import math
import os
import re
import shutil
import signal
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
import uuid
import wave
from pathlib import Path
from typing import Any, Callable, Dict, Iterator, List, Optional, Sequence, Tuple

import model_download
from breeze_engine import (
    AUDIOCPP_MAC_VERSION,
    AUDIOCPP_VERSION,
    BreezeTTSManager,
    IS_WINDOWS,
    MAX_LOG_BYTES,
    _subprocess_kwargs,
    find_audiocpp_binary,
    is_binary_at_least,
    probe_binary_version,
    probe_devices,
)

logger = logging.getLogger("sonora.audiocpp")


class _CancelScope:
    """Per-request cancel flag registered by AudioCppAddonManager.task_cancel_scope()."""

    __slots__ = ("task_types", "cancelled")

    def __init__(self, task_types: frozenset) -> None:
        self.task_types = task_types
        self.cancelled = False

DEFAULT_ADDON_PORT = 17871
MAX_CONCURRENT_DOWNLOADS = 3
ASR_MODEL_IDS = ("qwen3_asr", "qwen3_asr_1_7b")
DEFAULT_ASR_MODEL = "qwen3_asr"
BS_ROFORMER_6_STEM_IDS = frozenset({"vocals", "drums", "bass", "guitar", "piano", "other"})
QWEN3_FORCED_ALIGNER_SUPPORTED_LANGS = frozenset({
    "zh", "en", "yue", "fr", "de", "it", "ja", "ko", "pt", "ru", "es",
})
# Shared with the studio. The JSON is also bundled by build_sidecar.py.
SONG_REGISTRY = json.loads(
    (Path(__file__).parent / "frontend/src/lib/songRegistry.json").read_text(encoding="utf-8")
)
STUDIO_ADDONS = tuple(k for k, v in SONG_REGISTRY.items() if v["runtime"] == "audiocpp")
ACE_STEP_DIT_MODEL_PATHS = {k: SONG_REGISTRY[k]["dit"] for k in STUDIO_ADDONS if SONG_REGISTRY[k]["family"] == "ace_step"}
ACE_STEP_TURBO_IDS = tuple(k for k in ACE_STEP_DIT_MODEL_PATHS if SONG_REGISTRY[k]["turbo"])
ACE_STEP_NON_TURBO_IDS = tuple(k for k in ACE_STEP_DIT_MODEL_PATHS if not SONG_REGISTRY[k]["turbo"])
ACE_STEP_ADDON_IDS = ACE_STEP_TURBO_IDS + ACE_STEP_NON_TURBO_IDS
FLASH_ADDON_IDS = tuple(k for k in STUDIO_ADDONS if SONG_REGISTRY[k]["family"] == "ace_music") + (
    ("ace_music_f16",) if "ace_music_f16" not in STUDIO_ADDONS else ()
)
# Keep API-only engines out of the studio picker.
SONG_MODEL_IDS = STUDIO_ADDONS + ("yue2", "mulacover", "heartmula")
DEFAULT_SONG_MODEL = "ace_step"
COVER_MODEL_IDS = ("soulx_singer_svc", "yingmusic_singer_plus")
DEFAULT_COVER_MODEL = "soulx_singer_svc"
MEL_BAND_2_STEM_IDS = frozenset({"vocals", "instrumental"})
MUSCRIPTOR_MODEL_IDS = ("muscriptor_large", "muscriptor_medium")
VEVO2_SVC_ROUTES = frozenset({
    "style_preserved_svc",
    "style_converted_svc",
    "singing_style_conversion",
    "humming_to_singing",
    "instrument_to_singing",
})
VEVO2_VC_ROUTES = frozenset({
    "style_preserved_vc",
    "style_converted_vc",
})
VEVO2_S2S_ROUTES = frozenset({"editing"})
VEVO2_TTS_ROUTES = frozenset({"text_to_singing", "svs"})
SEED_VC_VC_ROUTES = frozenset({
    "v2_vc",
    "v1_whisper_bigvgan_vc",
    "v1_xlsr_hift_vc",
})
ACE_STEP_ROUTES = frozenset({
    "text2music",
    "cover",
    "cover-nofsq",
    "repaint",
    "extract",
    "lego",
    "complete",
})
_FISH_SPEAKER_TAG_RE = re.compile(r"<\|speaker:\d+\|>")
_LOOPBACK_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))
_HOST_MEMORY_CACHE: Dict[str, Optional[float]] = {}


def _is_valid_espeak_data_dir(path: Path) -> bool:
    """Verify the strict audio.cpp invariant: leaf dir MUST be literally 'espeak-ng-data' containing 'phontab'."""
    try:
        return path.is_dir() and path.name == "espeak-ng-data" and (path / "phontab").is_file()
    except OSError:
        return False


def _resolve_espeak_ng_paths() -> Tuple[Optional[str], Optional[str]]:
    """Locate (libespeak-ng shared library, espeak-ng-data dir) for YingMusic-Singer+ English phonemization.

    Prefers the bundled ``espeakng-loader`` wheel (``espeakng_loader.get_library_path()`` &
    ``espeakng_loader.get_data_path()``), falling back to env overrides and Homebrew/system paths.
    Always verifies that the data directory leaf name is literally ``espeak-ng-data`` containing
    ``phontab`` (required by ``espeak_phonemizer.cpp:109,165``).
    """
    # 1. Preferred: espeakng-loader Python wheel (cross-platform macOS/Windows/Linux)
    try:
        import espeakng_loader  # type: ignore[import-not-found]

        lib_raw = espeakng_loader.get_library_path()
        data_raw = espeakng_loader.get_data_path()
        if lib_raw and data_raw:
            lib_p = Path(str(lib_raw))
            data_p = Path(str(data_raw))
            if lib_p.is_file() and _is_valid_espeak_data_dir(data_p):
                return str(lib_p.resolve()), str(data_p.resolve())
    except Exception:
        pass

    # 2. Fallback: explicit environment overrides or Homebrew / system paths
    env_lib = os.environ.get("ESPEAK_NG_LIBRARY_PATH", "").strip()
    env_data = os.environ.get("ESPEAK_NG_DATA_PATH", "").strip()

    lib_candidates: List[Path] = []
    if env_lib:
        lib_candidates.append(Path(env_lib))
    if IS_WINDOWS:
        lib_candidates.extend([
            Path(r"C:\Program Files\eSpeak NG\libespeak-ng.dll"),
            Path(r"C:\Program Files (x86)\eSpeak NG\libespeak-ng.dll"),
        ])
    else:
        lib_candidates.extend([
            Path("/opt/homebrew/lib/libespeak-ng.dylib"),
            Path("/usr/local/lib/libespeak-ng.dylib"),
            Path("/opt/homebrew/opt/espeak-ng/lib/libespeak-ng.dylib"),
            Path("/usr/local/opt/espeak-ng/lib/libespeak-ng.dylib"),
            Path("/usr/lib/x86_64-linux-gnu/libespeak-ng.so.1"),
            Path("/usr/lib/aarch64-linux-gnu/libespeak-ng.so.1"),
            Path("/usr/lib64/libespeak-ng.so.1"),
            Path("/usr/lib/libespeak-ng.so.1"),
            Path("/usr/lib/libespeak-ng.so"),
        ])

    data_candidates: List[Path] = []
    if env_data:
        data_candidates.append(Path(env_data))
    if IS_WINDOWS:
        data_candidates.extend([
            Path(r"C:\Program Files\eSpeak NG\espeak-ng-data"),
            Path(r"C:\Program Files (x86)\eSpeak NG\espeak-ng-data"),
        ])
    else:
        data_candidates.extend([
            Path("/opt/homebrew/share/espeak-ng-data"),
            Path("/usr/local/share/espeak-ng-data"),
            Path("/opt/homebrew/opt/espeak-ng/share/espeak-ng-data"),
            Path("/usr/local/opt/espeak-ng/share/espeak-ng-data"),
            Path("/usr/share/espeak-ng-data"),
            Path("/usr/lib/x86_64-linux-gnu/espeak-ng-data"),
            Path("/usr/lib/aarch64-linux-gnu/espeak-ng-data"),
        ])

    found_lib: Optional[Path] = next((p for p in lib_candidates if p.is_file()), None)
    found_data: Optional[Path] = next((p for p in data_candidates if _is_valid_espeak_data_dir(p)), None)
    if found_lib is not None and found_data is not None:
        return str(found_lib.resolve()), str(found_data.resolve())
    return None, None


def _parse_float_series(raw: Any, field_name: str) -> List[float]:
    """Parse a comma-separated string, single number, or sequence of numbers into finite floats."""
    if raw is None:
        return []
    if isinstance(raw, (int, float)) and not isinstance(raw, bool):
        val = float(raw)
        if not math.isfinite(val):
            raise ValueError(f"{field_name} must be finite.")
        return [val]
    if isinstance(raw, str):
        parts = [tok.strip() for tok in raw.split(",") if tok.strip()]
        if not parts:
            return []
        vals: List[float] = []
        for tok in parts:
            try:
                v = float(tok)
            except ValueError as exc:
                raise ValueError(f"{field_name} contains invalid float: {tok!r}") from exc
            if not math.isfinite(v):
                raise ValueError(f"{field_name} must be finite.")
            vals.append(v)
        return vals
    if isinstance(raw, Sequence):
        vals = []
        for item in raw:
            try:
                v = float(item)
            except (TypeError, ValueError) as exc:
                raise ValueError(f"{field_name} contains invalid float: {item!r}") from exc
            if not math.isfinite(v):
                raise ValueError(f"{field_name} must be finite.")
            vals.append(v)
        return vals
    raise ValueError(f"Unsupported type for {field_name}: {type(raw).__name__}")


def _format_inpaint_masks(start_sec: Any, end_sec: Any) -> Tuple[str, str]:
    """Validate and format Stable Audio 3 inpaint mask spans as exact comma-separated float strings."""
    starts = _parse_float_series(start_sec, "inpaint_mask_start_sec")
    ends = _parse_float_series(end_sec, "inpaint_mask_end_sec")
    if not starts or not ends:
        raise ValueError("inpaint_audio requires both inpaint_mask_start_sec and inpaint_mask_end_sec.")
    if len(starts) != len(ends):
        raise ValueError(
            f"inpaint_mask_start_sec ({len(starts)}) and inpaint_mask_end_sec ({len(ends)}) must have equal length."
        )
    for idx, (s, e) in enumerate(zip(starts, ends)):
        if s < 0.0 or e <= s:
            raise ValueError(
                f"Invalid inpaint mask span #{idx}: expected 0 <= start < end, got ({s}, {e})."
            )
    return ",".join(str(float(v)) for v in starts), ",".join(str(float(v)) for v in ends)


def _format_emotion_vector_8d(raw: Any) -> str:
    """Validate an 8-element IndexTTS-2.5 emotion vector and return comma-separated float string."""
    vals = _parse_float_series(raw, "emotion_vector")
    if len(vals) != 8:
        raise ValueError(f"IndexTTS-2.5 emotion_vector requires exactly 8 floats, got {len(vals)}.")
    return ",".join(f"{v:g}" for v in vals)


def _format_voxcpm2_text(text: str, style: str, *, ultimate_clone: bool) -> str:
    """Apply VoxCPM2 text_prefix contract: prepend '(style)' unless ultimate_clone or already prefixed."""
    clean_text = (text or "").strip()
    if not clean_text:
        raise ValueError("合成文本不能为空。")
    if ultimate_clone:
        return clean_text
    clean_style = (style or "").strip()
    if not clean_style:
        return clean_text
    if clean_text.startswith("(") and ")" in clean_text:
        return clean_text
    clean_style = clean_style.strip("()（）").strip()
    return f"({clean_style}){clean_text}" if clean_style else clean_text


def _build_yingmusic_lyric_alignment_artifact(
    lyric_segments: Optional[Sequence[Dict[str, Any]]],
    sample_rate: int = 44100,
) -> Optional[Dict[str, Any]]:
    """Build YingMusic-Singer+ TranscriptAlignment artifact payload (base64 JSON) for `/v1/tasks/run` `artifacts`."""
    if not lyric_segments:
        return None
    sr = int(sample_rate)
    if sr <= 0:
        raise ValueError(f"Invalid sample_rate for lyric alignment: {sample_rate!r}")
    built: List[Dict[str, Any]] = []
    for seg in lyric_segments:
        if not isinstance(seg, dict):
            raise ValueError("Each lyric_segments entry must be a dict with start_sec/end_sec/text.")
        text = str(seg.get("text") or "").strip()
        if not text:
            continue
        if seg.get("start_sec") is not None or seg.get("start") is not None:
            raw_start = seg.get("start_sec") if seg.get("start_sec") is not None else seg.get("start")
            raw_end = seg.get("end_sec") if seg.get("end_sec") is not None else seg.get("end")
            if raw_end is None:
                raise ValueError(f"Lyric segment missing end_sec: {seg!r}")
            s_val = float(raw_start)
            e_val = float(raw_end)
            if not (math.isfinite(s_val) and math.isfinite(e_val)):
                raise ValueError(f"Lyric segment timing must be finite: {seg!r}")
            start_sample = int(round(s_val * sr))
            end_sample = int(round(e_val * sr))
        elif seg.get("start_sample") is not None and seg.get("end_sample") is not None:
            start_sample = int(seg["start_sample"])
            end_sample = int(seg["end_sample"])
        else:
            raise ValueError(f"Lyric segment requires start_sec/end_sec (or start_sample/end_sample): {seg!r}")
        if start_sample < 0 or end_sample <= start_sample:
            raise ValueError(
                f"Invalid lyric segment sample span [{start_sample}, {end_sample}] for text {text!r}."
            )
        line_idx = int(seg["line"]) if seg.get("line") is not None else len(built)
        built.append({
            "start_sample": start_sample,
            "end_sample": end_sample,
            "line": line_idx,
            "text": text,
        })
    if not built:
        return None
    raw_json = json.dumps(
        {"sample_rate": sr, "segments": built},
        ensure_ascii=False,
        separators=(",", ":"),
    ).encode("utf-8")
    return {
        "id": "lyrics",
        "kind": "transcript_alignment",
        "payload": base64.b64encode(raw_json).decode("ascii"),
    }


def _apply_magenta_rt2_options(
    options: Dict[str, Any],
    *,
    drums: Optional[int] = None,
    guidance_scale: Optional[float] = None,
    note_guidance_scale: Optional[float] = None,
    drum_guidance_scale: Optional[float] = None,
) -> Dict[str, Any]:
    """Validate and merge Magenta RealTime 2 request options against `magenta_realtime_2.json` bounds."""
    out = dict(options)
    if drums is not None:
        out["drums"] = drums
    if guidance_scale is not None:
        out["guidance_scale"] = guidance_scale
    if note_guidance_scale is not None:
        out["note_guidance_scale"] = note_guidance_scale
    if drum_guidance_scale is not None:
        out["drum_guidance_scale"] = drum_guidance_scale

    if "drums" in out and out["drums"] is not None:
        d = int(out["drums"])
        if d not in (-1, 0, 1):
            raise ValueError(f"Magenta RT2 drums must be -1, 0, or 1, got {out['drums']!r}.")
        out["drums"] = d
    for key in ("guidance_scale", "note_guidance_scale", "drum_guidance_scale"):
        if key in out and out[key] is not None:
            val = float(out[key])
            if not math.isfinite(val) or val < -1.0 or val > 7.0:
                raise ValueError(f"Magenta RT2 {key} must be within [-1.0, 7.0], got {out[key]!r}.")
            out[key] = round(val, 3)
    return out


def _apply_magenta_rt3_options(
    options: Dict[str, Any],
    *,
    guidance_scale: Optional[float] = None,
    audio_guidance_scale: Optional[float] = None,
    role_guidance_scale: Optional[float] = None,
    style_rvq_levels: Optional[int] = None,
) -> Dict[str, Any]:
    """Validate and merge Magenta RealTime 3 request options against `magenta_realtime_3.json` bounds."""
    out = dict(options)
    if guidance_scale is not None:
        out["guidance_scale"] = guidance_scale
    if audio_guidance_scale is not None:
        out["audio_guidance_scale"] = audio_guidance_scale
    if role_guidance_scale is not None:
        out["role_guidance_scale"] = role_guidance_scale
    if style_rvq_levels is not None:
        out["style_rvq_levels"] = style_rvq_levels

    for key, lo, hi in (
        ("guidance_scale", -1.0, 4.0),
        ("audio_guidance_scale", 0.0, 2.0),
        ("role_guidance_scale", -1.0, 4.0),
    ):
        if key in out and out[key] is not None:
            val = float(out[key])
            if not math.isfinite(val) or val < lo or val > hi:
                raise ValueError(f"Magenta RT3 {key} must be within [{lo}, {hi}], got {out[key]!r}.")
            out[key] = round(val, 3)
    if "style_rvq_levels" in out and out["style_rvq_levels"] is not None:
        lv = int(out["style_rvq_levels"])
        if lv < 0 or lv > 12:
            raise ValueError(f"Magenta RT3 style_rvq_levels must be within [0, 12], got {out['style_rvq_levels']!r}.")
        out["style_rvq_levels"] = lv
    return out


def _detect_host_memory_gb(backend: str) -> Optional[float]:
    """Detect effective GPU VRAM (CUDA) or unified system RAM (macOS/Metal) in GiB, cached per backend."""
    key = (backend or "").strip().lower() or "auto"
    if key in _HOST_MEMORY_CACHE:
        return _HOST_MEMORY_CACHE[key]
    detected: Optional[float] = None
    try:
        if key == "metal" or (os.uname().sysname == "Darwin" if hasattr(os, "uname") else False):
            out = subprocess.check_output(["sysctl", "-n", "hw.memsize"], text=True, timeout=2).strip()
            total_bytes = int(out)
            if total_bytes > 0:
                detected = total_bytes / (1024 ** 3)
        elif key == "cuda":
            out = subprocess.check_output(
                ["nvidia-smi", "--query-gpu=memory.total", "--format=csv,noheader,nounits"],
                text=True,
                timeout=2,
            ).strip()
            first = out.splitlines()[0].strip() if out else ""
            if first:
                detected = float(first) / 1024.0
    except Exception:
        detected = None
    if detected is None and hasattr(os, "sysconf"):
        try:
            pages = int(os.sysconf("SC_PHYS_PAGES"))
            page_size = int(os.sysconf("SC_PAGE_SIZE"))
            if pages > 0 and page_size > 0 and key == "metal":
                detected = (pages * page_size) / (1024 ** 3)
        except Exception:
            pass
    _HOST_MEMORY_CACHE[key] = detected
    return detected


def should_use_mem_saver(addon_id: str, backend: str = "metal", *, long_song: bool = False) -> bool:
    """Return whether `*.mem_saver` should be enabled based on env override and real GPU/unified memory."""
    raw = os.environ.get("SONORA_MEM_SAVER", "").strip().lower()
    if raw in ("1", "true", "yes", "on"):
        return True
    if raw in ("0", "false", "no", "off"):
        return False
    if long_song:
        return True
    mem_gb = _detect_host_memory_gb(backend)
    if mem_gb is None:
        return True
    is_metal = (backend or "").strip().lower() == "metal"
    if addon_id in ("yue2", "ace_step_xl_sft_q8dit", "ace_step_xl_turbo_q8dit", "ace_music_f16", "fish_s2_pro_bf16"):
        return mem_gb < (
            32.0
            if is_metal and addon_id in ("ace_step_xl_sft_q8dit", "ace_step_xl_turbo_q8dit", "ace_music_f16", "fish_s2_pro_bf16")
            else (48.0 if is_metal else 24.0)
        )
    return mem_gb < (24.0 if is_metal else 16.0)


class _DownloadCancelled(Exception):
    """Internal signal raised when an individual addon download is paused/cancelled."""


def file_sha256(path: Path, cancel_event: Optional[threading.Event] = None, chunk_bytes: int = 1024 * 1024) -> str:
    """Stream a file through SHA-256 (supports cooperative cancellation for multi-GB weights)."""
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        while True:
            if cancel_event is not None and cancel_event.is_set():
                raise _DownloadCancelled()
            chunk = fh.read(chunk_bytes)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def _fmt_size_mb(v: float) -> str:
    val = max(0.0, float(v))
    if val >= 1024.0:
        return f"{val / 1024.0:.2f} GB"
    return f"{val:.1f} MB" if val < 100.0 else f"{val:.0f} MB"

ADDON_CATALOG: List[Dict[str, Any]] = [
    {
        "id": "cosyvoice3_vc",
        "family": "cosyvoice3",
        "task": "vc",
        "server_model_id": "addon-cosyvoice3-vc",
        "label_zh": "CosyVoice3 · 原声换音色 (VC)",
        "label_en": "CosyVoice3 · Speech-to-Speech VC",
        "desc_zh": "保留原音频语气节奏与停顿，直接替换为目标音色，免转写且支持长音频无缝分段",
        "desc_en": "Preserve cadence & pauses while swapping speaker timbre, zero transcript needed",
        "size_gb": 2.10,
        "files": [
            {
                "filename": "cosyvoice3-q8_0.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/CosyVoice3-GGUF/cosyvoice3-q8_0.gguf",
                "size_bytes": 2257658336,
                "sha256": "d13bd731ead92d6d514d5749d9b59ea1b3ae735569fa46978250caaf5c983133",
            }
        ],
    },
    {
        "id": "voice_isolator",
        "family": "voice_isolator",
        "task": "s2s",
        "server_model_id": "addon-voice-isolator",
        "label_zh": "Voice Isolator · 48kHz 前景人声隔离",
        "label_en": "Voice Isolator · 48kHz Voice & Noise Isolation",
        "desc_zh": "48 kHz 神经前景人声隔离，精准去除环境底噪与背景音乐（保留自然空间声学，非去混响；仅 244 MB）",
        "desc_en": "48 kHz neural foreground voice & noise/BGM isolation preserving natural room acoustics (not dereverb; 244 MB)",
        "size_gb": 0.24,
        "files": [
            {
                "filename": "voice-isolator-offline-f32.gguf",
                "url": "https://huggingface.co/Etherll/voice-isolator-GGUF/resolve/main/voice-isolator-offline-f32.gguf",
                "size_bytes": 256289664,
                "sha256": "2ad7c614f2a1b8258f314167a62e124683c2a28511b0c5b17cda4625fde9ca54",
            }
        ],
    },
    {
        "id": "qwen3_asr",
        "family": "qwen3_asr",
        "task": "asr",
        "server_model_id": "addon-qwen3-asr",
        "label_zh": "Qwen3-ASR + 字级对齐 (方言增强)",
        "label_en": "Qwen3-ASR + Forced Aligner (Dialects)",
        "desc_zh": "0.6B 多语种与中文方言高精度识别 + 0.6B 毫秒级字/句对齐，ADR 与字幕更精准",
        "desc_en": "0.6B multilingual/dialect ASR + 0.6B word-level forced aligner for ADR & SRT",
        "size_gb": 2.14,
        "files": [
            {
                "filename": "qwen3-asr-0.6b-q8_0.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/Qwen3-ASR-0.6B-GGUF/qwen3-asr-0.6b-q8_0.gguf",
                "size_bytes": 1151279968,
                "sha256": "5c53bbb9a6b2ade85c16c290c560658ca18b78a23c323378528f1f945683fcbe",
            },
            {
                "filename": "qwen3-forced-aligner-0.6b-q8_0.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/Qwen3-ForcedAligner-0.6B-GGUF/qwen3-forced-aligner-0.6b-q8_0.gguf",
                "size_bytes": 1142622368,
                "sha256": "d37d7be5f34ee71a495fe7f391267f1cab88e91b7b7b257df07061eecdea936e",
                "shared_addon_dir": "qwen3_asr",
            },
        ],
    },
    {
        "id": "qwen3_asr_1_7b",
        "family": "qwen3_asr",
        "task": "asr",
        "server_model_id": "addon-qwen3-asr-1-7b",
        "label_zh": "Qwen3-ASR 1.7B 高精 + 字级对齐",
        "label_en": "Qwen3-ASR 1.7B Pro + Forced Aligner",
        "desc_zh": "1.7B 旗舰多语种与 22 种中文方言高精度识别 + 共享 0.6B 毫秒级字/句对齐",
        "desc_en": "1.7B flagship multilingual/22-dialect ASR + shared 0.6B word-level aligner",
        "size_gb": 3.37,
        "files": [
            {
                "filename": "qwen3-asr-1.7b-q8_0.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/Qwen3-ASR-1.7B-GGUF/qwen3-asr-1.7b-q8_0.gguf",
                "size_bytes": 2473017600,
                "sha256": "3bc2462eca3a3a8f56abcd860d0943ffdc0546547dde55a9d08589607d6f3936",
            },
            {
                "filename": "qwen3-forced-aligner-0.6b-q8_0.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/Qwen3-ForcedAligner-0.6B-GGUF/qwen3-forced-aligner-0.6b-q8_0.gguf",
                "size_bytes": 1142622368,
                "sha256": "d37d7be5f34ee71a495fe7f391267f1cab88e91b7b7b257df07061eecdea936e",
                "shared_addon_dir": "qwen3_asr",
            },
        ],
    },
    {
        "id": "ace_step",
        "family": "ace_step",
        "task": "gen",
        "server_model_id": "addon-ace-step",
        "label_zh": "ACE-Step 1.5 Turbo · 全能写歌",
        "label_en": "ACE-Step 1.5 Turbo · Full Song",
        "desc_zh": "8 步极速生成 48kHz 立体声完整歌曲，支持歌词结构、BPM/调性与音色参考（BF16）",
        "desc_en": "8-step 48kHz stereo vocal songs with lyrics, BPM/key & timbre reference (BF16)",
        "size_gb": 10.09,
        "files": [
            {
                "filename": "ace-step-1.5-turbo-bf16.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/ACE-Step1.5-GGUF/turbo/ace-step-1.5-turbo-bf16.gguf",
                "size_bytes": 10090406336,
                "sha256": "7aa8cc911bb7e47647bba619cf25afc22a42e35c568a102cd9a3b28a54b94013",
            }
        ],
    },
    {
        "id": "heartmula",
        "family": "heartmula",
        "task": "gen",
        "server_model_id": "addon-heartmula",
        "label_zh": "HeartMuLa 3B · 轻量写歌",
        "label_en": "HeartMuLa 3B · Compact Song",
        "desc_zh": "7.66 GB 单文件 48kHz 立体声写歌模型，16GB 内存友好，支持中英歌词与标签",
        "desc_en": "7.66 GB 48kHz stereo vocal song model, 16GB RAM friendly",
        "size_gb": 7.66,
        "files": [
            {
                "filename": "heartmula-q8_0.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/HeartMuLa-GGUF/heartmula-q8_0.gguf",
                "size_bytes": 7659762592,
                "sha256": "5c3e42171ec012ba7420e3841e2a36e68e36177863b5e76793393afecd10cfbd",
            }
        ],
    },
    {
        "id": "soulx_singer_svc",
        "family": "soulx_singer",
        "task": "svc",
        "server_model_id": "addon-soulx-svc",
        "label_zh": "SoulX-Singer · AI 声音翻唱",
        "label_en": "SoulX-Singer · AI Vocal Cover",
        "desc_zh": "内置 BS-RoFormer 伴奏分离 + SoulX-Singer SVC 换声，支持自动适配音域与保留原伴奏",
        "desc_en": "Bundled BS-RoFormer stem separation + SoulX-Singer SVC with auto pitch adaptation",
        "size_gb": 1.77,
        "files": [
            {
                "filename": "soulx-singer-svc-q8_0.gguf",
                "url": "https://huggingface.co/audio-cpp/SoulX-Singer-GGUF/resolve/main/SoulX-Singer-SVC-GGUF/soulx-singer-svc-q8_0.gguf",
                "size_bytes": 1593903776,
                "sha256": "1ed47055d338ddaadd7951fd8e19057fb9c367725c91e21b1b3761515db39bbb",
            },
            {
                "filename": "bs-roformer-ep368-q8_0.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/BS-RoFormer-ep368-GGUF/bs-roformer-ep368-q8_0.gguf",
                "size_bytes": 172533760,
                "sha256": "c3d3fc0ebf20a21f6dec38df66f919c892efed680dd006de367ec462611200bc",
                "shared_addon_dir": "soulx_singer_svc",
            },
        ],
    },
    {
        "id": "yingmusic_singer_plus",
        "family": "yingmusic_singer_plus",
        "task": "gen",
        "server_model_id": "addon-yingmusic-singer",
        "label_zh": "YingMusic-Singer+ · 改词翻唱",
        "label_en": "YingMusic-Singer+ · Lyric Cover",
        "desc_zh": "保留原曲旋律与伴奏，用目标声优音色演唱全新中文歌词（44.1kHz 立体声，共享 BS-RoFormer）",
        "desc_en": "Keep original melody & backing while singing brand-new lyrics in target timbre (44.1kHz stereo)",
        "size_gb": 1.90,
        "files": [
            {
                "filename": "yingmusic-singer-plus-f16.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/YingMusic-Singer-Plus-GGUF/yingmusic-singer-plus-f16.gguf",
                "size_bytes": 1869101408,
                "sha256": "49e4d29ff8f5c71490073811c5ee56c9ac5d77d11f4d567057ccd5d3fe4526de",
            },
            {
                "filename": "bs-roformer-ep368-q8_0.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/BS-RoFormer-ep368-GGUF/bs-roformer-ep368-q8_0.gguf",
                "size_bytes": 172533760,
                "sha256": "c3d3fc0ebf20a21f6dec38df66f919c892efed680dd006de367ec462611200bc",
                "shared_addon_dir": "soulx_singer_svc",
            },
        ],
    },
    {
        "id": "ace_step_q8",
        "family": "ace_step",
        "task": "gen",
        "server_model_id": "addon-ace-step-q8",
        "label_zh": "ACE-Step 1.5 Turbo · Q8 轻量版",
        "label_en": "ACE-Step 1.5 Turbo · Q8 Compact",
        "desc_zh": "ACE-Step 1.5 Turbo Q8_0 量化版（6.19 GB，比 Q4 音质更稳且体积远小于 BF16 全量版）",
        "desc_en": "ACE-Step 1.5 Turbo Q8_0 quantized (6.19 GB, higher fidelity than Q4 while much smaller than BF16)",
        "size_gb": 5.76,
        "files": [
            {
                "filename": "ace-step-1.5-turbo-q8_0.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/ACE-Step1.5-GGUF/turbo/ace-step-1.5-turbo-q8_0.gguf",
                "size_bytes": 6185468096,
                "sha256": "1f0015f81c10a1182531e6207c7aeaa060b8cad3470a2f88daa3cb74ed636e63",
            }
        ],
    },
    {
        "id": "ace_step_base_q8",
        "family": "ace_step",
        "task": "gen",
        "server_model_id": "addon-ace-step-base-q8",
        "label_zh": "ACE-Step 1.5 Base · Q8 精绘版",
        "label_en": "ACE-Step 1.5 Base · Q8 CFG",
        "desc_zh": "非蒸馏全 CFG 精绘版（5.76 GB，重绘/续写更稳，默认 32 步 · CFG 7.0，推理较慢）",
        "desc_en": "Non-distilled Base Q8_0 with full CFG (5.76 GB, steadier repaint/extend, default 32 steps · CFG 7.0)",
        "size_gb": 5.76,
        "files": [
            {
                "filename": "ace-step-1.5-base-q8_0.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/ACE-Step1.5-GGUF/base/ace-step-1.5-base-q8_0.gguf",
                "size_bytes": 6185466944,
                "sha256": "2fb7bc3627c79bc99486510619d4264da22d40814edff0415dd3337164336e4a",
            }
        ],
    },
    {
        "id": "ace_step_xl_turbo_q8dit",
        "family": "ace_step",
        "task": "gen",
        "server_model_id": "addon-ace-step-xl-turbo-q8dit",
        "label_zh": "ACE-Step 1.5 XL Turbo · Q8 DiT",
        "label_en": "ACE-Step 1.5 XL Turbo · Q8 DiT",
        "desc_zh": "4B 旗舰蒸馏极速版（9.97 GB · Q8 DiT + BF16 规划器，8 步极速出歌，建议 24GB+ 内存，仅 HF / hf-mirror）",
        "desc_en": "4B XL Turbo flagship (9.97 GB · Q8_0 DiT + BF16 planner, fast 8-step generation, 24GB+ RAM recommended)",
        "size_gb": 9.97,
        "files": [
            {
                "filename": "ace-step-1.5-xl-turbo-q8dit.gguf",
                "url": "https://huggingface.co/CaptainArni/audio.cpp-gguf/resolve/main/ACE-Step1.5-GGUF/xl-turbo-q8dit/ace-step-1.5-xl-turbo-q8dit.gguf",
                "size_bytes": 10710565056,
                "sha256": "60ddf6d4ebec685c89fb451af8a7983aca65c58baa6aa6e5e25d168b4b7613f8",
            }
        ],
    },
    {
        "id": "ace_step_xl_sft_q8dit",
        "family": "ace_step",
        "task": "gen",
        "server_model_id": "addon-ace-step-xl-sft-q8dit",
        "label_zh": "ACE-Step 1.5 XL SFT · Q8 DiT",
        "label_en": "ACE-Step 1.5 XL SFT · Q8 DiT",
        "desc_zh": "4B 旗舰非蒸馏精绘版（9.97 GB · Q8 DiT + BF16 规划器，建议 24GB+ 内存，仅 HF / hf-mirror）",
        "desc_en": "4B XL SFT full-CFG flagship (9.97 GB · Q8_0 DiT + BF16 planner, 24GB+ RAM recommended, HF / hf-mirror)",
        "size_gb": 9.97,
        "files": [
            {
                "filename": "ace-step-1.5-xl-sft-q8dit.gguf",
                "url": "https://huggingface.co/CaptainArni/audio.cpp-gguf/resolve/main/ACE-Step1.5-GGUF/xl-sft-q8dit/ace-step-1.5-xl-sft-q8dit.gguf",
                "size_bytes": 10710562816,
                "sha256": "e33cc4507844073d6f34c29e7ea5d1468e3eea9313dab00363cc9c4b001b1604",
            }
        ],
    },
    {
        "id": "ace_music",
        "family": "ace_music",
        "task": "gen",
        "server_model_id": "addon-ace-music",
        "label_zh": "ACE Music V1 Flash · Q8 推荐",
        "label_en": "ACE Music V1 Flash · Q8 Recommended",
        "desc_zh": "ACE Music 新一代写歌引擎（6.31 GB，支持先生成 ABC 乐谱、最长 600s、30 种语言与纯音乐）",
        "desc_en": "ACE Music V1 Flash Q8_0 (6.31 GB, ABC score planning, up to 600s, 30 languages & instrumental)",
        "size_gb": 6.31,
        "files": [
            {
                "filename": "ace-music-v1-flash-q8_0.gguf",
                "url": "https://huggingface.co/audio-cpp/ACE-Music-V1-Flash-GGUF/resolve/main/ace-music-v1-flash-q8_0.gguf",
                "size_bytes": 6772986560,
                "sha256": "ba4214d5165a7868c36971936d96da79d521d120c6bbadaa79bf7952400ea485",
            }
        ],
    },
    {
        "id": "ace_music_q4",
        "family": "ace_music",
        "task": "gen",
        "server_model_id": "addon-ace-music-q4",
        "label_zh": "ACE Music V1 Flash · Q4 轻量",
        "label_en": "ACE Music V1 Flash · Q4 Compact",
        "desc_zh": "ACE Music V1 Flash Q4_0（4.55 GB，极省显存但偶有漏词，长词推荐 Q8）",
        "desc_en": "ACE Music V1 Flash Q4_0 (4.55 GB, ultra-low VRAM; Q8_0 recommended for full lyric coverage)",
        "size_gb": 4.55,
        "files": [
            {
                "filename": "ace-music-v1-flash-q4_0.gguf",
                "url": "https://huggingface.co/audio-cpp/ACE-Music-V1-Flash-GGUF/resolve/main/ace-music-v1-flash-q4_0.gguf",
                "size_bytes": 4889678528,
                "sha256": "6c29a9a25f1f4f4d303f36437f0a7055d4ecffcedb7d6a8885d61370fb66b9b3",
            }
        ],
    },
    {
        "id": "magenta_rt2",
        "family": "magenta_realtime_2",
        "task": "music",
        "server_model_id": "addon-magenta-rt2",
        "label_zh": "Magenta RT2 · 卷帘配器",
        "label_en": "Magenta RT2 · Piano roll",
        "desc_zh": "以钢琴卷帘音符引导器乐生成",
        "desc_en": "Instrumental generation from piano roll notes",
        "size_gb": 1.24,
        "files": [{
            "filename": "magenta-rt2-small-q8_0.gguf",
            "url": "https://huggingface.co/audio-cpp/Magenta-RealTime-2-GGUF/resolve/16ebc99233e394fdb673ca1de94f1c81b560b5a0/magenta-rt2-small-q8_0.gguf",
            "size_bytes": 1326277984,
            "sha256": "0b09d7a32bbb0e389fc204dd7be996a5c908699db34fbf0b3eb42f27ae2d3d99",
        }],
    },
    {
        "id": "magenta_rt3",
        "family": "magenta_realtime_3",
        "task": "music",
        "server_model_id": "addon-magenta-rt3",
        "label_zh": "Magenta RT3 · 录音伴奏 Q8",
        "label_en": "Magenta RT3 · Accompaniment Q8",
        "desc_zh": "根据录音生成鼓、贝斯等伴奏轨 · Google Magenta / audio.cpp GGUF · CC BY 4.0",
        "desc_en": "Generate backing parts from audio · Google Magenta / audio.cpp GGUF · CC BY 4.0",
        "size_gb": 3.35,
        "files": [{
            "filename": "magenta-rt3-base-q8_0.gguf",
            "url": "https://huggingface.co/audio-cpp/Magenta-RealTime-3-GGUF/resolve/fb49737d6362de908cd4528406252ca534791cd1/magenta-rt3-base-q8_0.gguf",
            "size_bytes": 3594652384,
            "sha256": "a2446c79d8dac9d6558a8decefbc7f442008caf31c05ee1a744de0980ae5a429",
        }],
    },
    {
        "id": "bs_roformer_6stem",
        "family": "bs_roformer",
        "task": "sep",
        "server_model_id": "addon-bs-roformer-6stem",
        "label_zh": "BS-RoFormer SW · 6 轨分轨 (伴奏/鼓/贝斯/吉他/钢琴)",
        "label_en": "BS-RoFormer SW · 6-Stem Split",
        "desc_zh": "一键将歌曲拆分为 人声 / 鼓组 / 贝斯 / 吉他 / 钢琴 / 其他 6 条独立音轨（仅 188 MB）",
        "desc_en": "Split any song into 6 isolated stems: vocals, drums, bass, guitar, piano, other (188 MB)",
        "size_gb": 0.18,
        "files": [
            {
                "filename": "bs-roformer-sw-q8_0.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/BS-RoFormer-SW-GGUF/bs-roformer-sw-q8_0.gguf",
                "size_bytes": 188281088,
                "sha256": "eaaa4319db0d486f228beb277849055f02fac20c51338b411d9f2aca97618c1c",
            }
        ],
    },
    {
        "id": "sheetsage2",
        "family": "sheetsage2",
        "task": "midi",
        "server_model_id": "addon-sheetsage2",
        "label_zh": "SheetSage2 · 音频扒谱 (ABC)",
        "label_en": "SheetSage2 · Audio to ABC Score",
        "desc_zh": "提取歌曲旋律、和弦、调性、BPM 与段落结构，生成可编辑五线谱（ABC）并支持送入 YuE2 照谱重奏",
        "desc_en": "Transcribe melody, chords, key, BPM & sections into editable ABC sheet music (FP32 orig)",
        "size_gb": 2.52,
        "files": [
            {
                "filename": "sheetsage2-orig.gguf",
                "url": "https://huggingface.co/audio-cpp/SheetSage2-GGUF/resolve/main/sheetsage2-orig.gguf",
                "size_bytes": 2708224256,
                "sha256": "d858bfdf5ac7be16261ac6ee38754d6fca502149131b44a5262b4039fb72876e",
            }
        ],
    },
    {
        "id": "yue2",
        "family": "yue2",
        "task": "music",
        "server_model_id": "addon-yue2",
        "label_zh": "YuE2 3B · Q8 乐谱写歌",
        "label_en": "YuE2 3B · Q8 Score-to-Song",
        "desc_zh": "支持先写/导入 ABC 乐谱再生成歌曲或纯音乐换音色重奏（含 VAE 与分词配置，4.22 GB）",
        "desc_en": "Symbolic ABC score planning & score-conditioned song/instrumental generation (4.22 GB)",
        "size_gb": 4.22,
        "files": [
            {
                "filename": "yue2-3b-q8_0.gguf",
                "url": "https://huggingface.co/audio-cpp/Yue2-3B-GGUF/resolve/main/yue2-3b-q8_0.gguf",
                "size_bytes": 4264195616,
                "sha256": "52be345b5155bf9ef0b2411e7df8d1d2b8e13b6d977a2f70c35612ec69b1f591",
            },
            {
                "filename": "yue2-vae-f16.gguf",
                "url": "https://huggingface.co/audio-cpp/Yue2-3B-GGUF/resolve/main/yue2-vae-f16.gguf",
                "size_bytes": 265218656,
                "sha256": "d4f4a05d8f291ae820cd1e43609da3fa91b56465810091a2b08c3350b751719d",
            },
            {
                "filename": "sidecars/yue2-model-config.json",
                "url": "https://huggingface.co/audio-cpp/Yue2-3B-GGUF/resolve/main/sidecars/yue2-model-config.json",
                "size_bytes": 959,
                "sha256": "ad3477bbef890bf98ae196c1e4b44779494a6231c4ab66f32708eabadf265329",
            },
            {
                "filename": "sidecars/yue2-generation-config.json",
                "url": "https://huggingface.co/audio-cpp/Yue2-3B-GGUF/resolve/main/sidecars/yue2-generation-config.json",
                "size_bytes": 466,
                "sha256": "203830cebde6e3644eb291925362990d198e66c3b6006cd11f1aaa21904bcc61",
            },
            {
                "filename": "sidecars/yue2-qwen.tiktoken",
                "url": "https://huggingface.co/audio-cpp/Yue2-3B-GGUF/resolve/main/sidecars/yue2-qwen.tiktoken",
                "size_bytes": 2561218,
                "sha256": "b2b1b8dfb5cc5f024bafc373121c6aba3f66f9a5a0269e243470a1de16a33186",
            },
            {
                "filename": "sidecars/yue2-vae-config.json",
                "url": "https://huggingface.co/audio-cpp/Yue2-3B-GGUF/resolve/main/sidecars/yue2-vae-config.json",
                "size_bytes": 1378,
                "sha256": "f0191bb9694009956de44e0c361a6f1334760be4c8f848e599bde242a54a0970",
            },
        ],
    },
    {
        "id": "mulacover",
        "family": "mulacover",
        "task": "music",
        "server_model_id": "addon-mulacover",
        "label_zh": "MuLaCover · Q8 旋律改编",
        "label_en": "MuLaCover · Q8 Reference Cover",
        "desc_zh": "根据参考音频自动提取主旋律与和弦，换风格、换乐器音色或填新词重新演绎（7.66 GB）",
        "desc_en": "Re-arrange reference audio melody & chords with new style tags, instruments or lyrics (7.66 GB)",
        "size_gb": 7.66,
        "files": [
            {
                "filename": "mulacover-q8_0.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/MuLaCover-GGUF/mulacover-q8_0.gguf",
                "size_bytes": 8220378496,
                "sha256": "5daca50ce959c63dcfef3be1e3a7cd855eee753a91cab1a3475da1af781e4518",
            }
        ],
    },
    {
        "id": "ace_music_f16",
        "family": "ace_music",
        "task": "gen",
        "server_model_id": "addon-ace-music-f16",
        "label_zh": "ACE Music V1 Flash · F16 旗舰画质",
        "label_en": "ACE Music V1 Flash · F16 Max Quality",
        "desc_zh": "ACE Music V1 Flash F16 半精度满血版（10.30 GB，支持 640ms 低延迟流式预览、ABC 乐谱与 600s 写歌）",
        "desc_en": "ACE Music V1 Flash F16 max quality (10.30 GB, 640ms streaming preview, ABC planning, up to 600s)",
        "size_gb": 10.30,
        "files": [
            {
                "filename": "ace-music-v1-flash-f16.gguf",
                "url": "https://huggingface.co/audio-cpp/ACE-Music-V1-Flash-GGUF/resolve/61ee69f3f79198fad2618a53cb94059f6c5697f7/ace-music-v1-flash-f16.gguf",
                "size_bytes": 10301631456,
                "sha256": "b6cc18103fd0ab6292abfed3390697f4767b4ee9f6d897f8ad54a9d85cccfb92",
            }
        ],
    },
    {
        "id": "yingmusic_singer_plus_f32",
        "family": "yingmusic_singer_plus",
        "task": "gen",
        "server_model_id": "addon-yingmusic-singer-f32",
        "label_zh": "YingMusic-Singer+ · F32 旗舰改词翻唱",
        "label_en": "YingMusic-Singer+ · F32 Max Quality Lyric Cover",
        "desc_zh": "FP32 全精度改词翻唱（2.52 GB），支持中英文歌词（内置 eSpeak-ng 音素化）与共享 BS-RoFormer",
        "desc_en": "FP32 full-precision lyric rewrite cover (2.52 GB) with zh/en eSpeak-ng phonemization & shared BS-RoFormer",
        "size_gb": 2.52,
        "files": [
            {
                "filename": "yingmusic-singer-plus-f32.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/b0cc520b36ebcf0434a97184224a670677379895/YingMusic-Singer-Plus-GGUF/yingmusic-singer-plus-f32.gguf",
                "size_bytes": 2515155296,
                "sha256": "7ca1dc215128bbbd1b0fcb30d701a303c4a71cacd7da8f4c1377bc980ca27b82",
            },
            {
                "filename": "bs-roformer-ep368-q8_0.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/BS-RoFormer-ep368-GGUF/bs-roformer-ep368-q8_0.gguf",
                "size_bytes": 172533760,
                "sha256": "c3d3fc0ebf20a21f6dec38df66f919c892efed680dd006de367ec462611200bc",
                "shared_addon_dir": "soulx_singer_svc",
            },
        ],
    },
    {
        "id": "stable_audio_medium_f16",
        "family": "stable_audio",
        "task": "gen",
        "server_model_id": "addon-stable-audio-medium-f16",
        "label_zh": "Stable Audio 3 Medium · F16 全能音效/重绘",
        "label_en": "Stable Audio 3 Medium · F16 Max Quality & Inpaint",
        "desc_zh": "F16 最高精度 GGUF（5.83 GB，支持 380s、音频引导 init_audio、局部重绘 inpaint_audio 与向后续写）",
        "desc_en": "F16 max-quality GGUF (5.83 GB, up to 380s, native SAME encoder for init_audio / inpaint_audio / continuation)",
        "size_gb": 5.83,
        "files": [
            {
                "filename": "stable-audio-3-medium-f16.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/b0cc520b36ebcf0434a97184224a670677379895/Stable-Audio-3-Medium-GGUF/stable-audio-3-medium-f16.gguf",
                "size_bytes": 5834365856,
                "sha256": "539df1f5794242c01152894f00e3454182f8974e07952f72417786c08ff33dcc",
            }
        ],
    },
    {
        "id": "stable_audio_small_music_f16",
        "family": "stable_audio",
        "task": "gen",
        "server_model_id": "addon-stable-audio-small-music-f16",
        "label_zh": "Stable Audio 3 Small-Music · F16 配乐/重绘",
        "label_en": "Stable Audio 3 Small-Music · F16 BGM & Inpaint",
        "desc_zh": "F16 轻量配乐与乐器循环 GGUF（2.36 GB，最长 120s，支持音频引导与局部重绘/续写）",
        "desc_en": "F16 fast BGM & instrument loop GGUF (2.36 GB, up to 120s, native audio-to-audio & inpainting)",
        "size_gb": 2.36,
        "files": [
            {
                "filename": "stable-audio-3-small-music-f16.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/b0cc520b36ebcf0434a97184224a670677379895/Stable-Audio-3-Small-Music-GGUF/stable-audio-3-small-music-f16.gguf",
                "size_bytes": 2358473088,
                "sha256": "560ea1505deadf6c37689b672bda13be6cfbc6e996eaf574cac7f546347e3754",
            }
        ],
    },
    {
        "id": "stable_audio_small_sfx_f16",
        "family": "stable_audio",
        "task": "gen",
        "server_model_id": "addon-stable-audio-small-sfx-f16",
        "label_zh": "Stable Audio 3 Small-SFX · F16 拟音/重绘",
        "label_en": "Stable Audio 3 Small-SFX · F16 Foley & Inpaint",
        "desc_zh": "F16 轻量拟音与音效 GGUF（2.36 GB，最长 120s，支持音频引导与局部重绘/续写）",
        "desc_en": "F16 fast foley & SFX GGUF (2.36 GB, up to 120s, native audio-to-audio & inpainting)",
        "size_gb": 2.36,
        "files": [
            {
                "filename": "stable-audio-3-small-sfx-f16.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/b0cc520b36ebcf0434a97184224a670677379895/Stable-Audio-3-Small-SFX-GGUF/stable-audio-3-small-sfx-f16.gguf",
                "size_bytes": 2358472992,
                "sha256": "0ecda5dbf3b4107eb63678535b387e6e53289b622db2164f17ff13f9d0eb19a9",
            }
        ],
    },
    {
        "id": "mel_band_roformer",
        "family": "mel_band_roformer",
        "task": "sep",
        "server_model_id": "addon-mel-band-roformer",
        "label_zh": "Mel-Band RoFormer · 60 频段人声/伴奏 F16",
        "label_en": "Mel-Band RoFormer · 2-Stem Vocal Split F16",
        "desc_zh": "60 频段 Kim 旗舰人声/伴奏 2 轨分离（F16 456 MB，4x 重叠平滑，翻唱与歌词对齐更纯净）",
        "desc_en": "60-band Kim flagship 2-stem vocal/instrumental split (F16 456 MB, 4x overlap, cleaner cover & alignment)",
        "size_gb": 0.46,
        "files": [
            {
                "filename": "mel-band-roformer-f16.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/b0cc520b36ebcf0434a97184224a670677379895/Mel-Band-RoFormer-GGUF/mel-band-roformer-f16.gguf",
                "size_bytes": 456514816,
                "sha256": "cbdf174dc716615dcd304678f67fc1d2ac6286fbc647e72837b5a6d447a07add",
            }
        ],
    },
    {
        "id": "bs_roformer_6stem_f32",
        "family": "bs_roformer",
        "task": "sep",
        "server_model_id": "addon-bs-roformer-6stem-f32",
        "label_zh": "BS-RoFormer SW · 6 轨分轨 F32 旗舰版",
        "label_en": "BS-RoFormer SW · 6-Stem Split F32 Max Quality",
        "desc_zh": "FP32 无损精度 6 轨分离（人声 / 鼓 / 贝斯 / 吉他 / 钢琴 / 其他，699 MB）",
        "desc_en": "FP32 full-precision 6-stem separation: vocals, drums, bass, guitar, piano, other (699 MB)",
        "size_gb": 0.70,
        "files": [
            {
                "filename": "bs-roformer-sw-f32.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/b0cc520b36ebcf0434a97184224a670677379895/BS-RoFormer-SW-GGUF/bs-roformer-sw-f32.gguf",
                "size_bytes": 698919136,
                "sha256": "de0f33a28874ebda0f7abfb6dd4fcbc812b58c93be4833c8e084f44b5a0eaae0",
            }
        ],
    },
    {
        "id": "mossformer2_se_48k",
        "family": "mossformer2",
        "task": "s2s",
        "server_model_id": "addon-mossformer2-se-48k",
        "label_zh": "MossFormer2 SE 48K · 棚录降噪与去混响 (F32)",
        "label_en": "MossFormer2 SE 48K · 48kHz Speech Enhancement (F32)",
        "desc_zh": "48 kHz FP32 神经语音增强，同时强效去除房间混响与环境噪声，输出 48 kHz 单声道棚录干声（221 MB）",
        "desc_en": "48 kHz FP32 neural speech enhancement removing room reverb & noise to clean 48 kHz mono studio voice (221 MB)",
        "size_gb": 0.22,
        "files": [
            {
                "filename": "mossformer2-se-48k-f32.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/b0cc520b36ebcf0434a97184224a670677379895/MossFormer2-GGUF/mossformer2-se-48k-f32.gguf",
                "size_bytes": 221204900,
                "sha256": "5bf9c8bfc1b08a0c7a655a3cbd408967f0c807ad8cab3a3365cad5b8f743246c",
            }
        ],
    },
    {
        "id": "mossformer2_sr_48k",
        "family": "mossformer2",
        "task": "s2s",
        "server_model_id": "addon-mossformer2-sr-48k",
        "label_zh": "MossFormer2 SR 48K · 语音高频超分修复 (F16)",
        "label_en": "MossFormer2 SR 48K · 48kHz Speech Super-Resolution (F16)",
        "desc_zh": "48 kHz F16 神经带宽扩展与高频细节修复，拯救电话音与低采样率旧录音（220 MB）",
        "desc_en": "48 kHz F16 neural speech super-resolution restoring crisp highs for low-bandwidth recordings (220 MB)",
        "size_gb": 0.22,
        "files": [
            {
                "filename": "mossformer2-sr-48k-f16.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/b0cc520b36ebcf0434a97184224a670677379895/MossFormer2-GGUF/mossformer2-sr-48k-f16.gguf",
                "size_bytes": 219883232,
                "sha256": "03cc96163a039b64ee048c9852731395661fd647d88ff752dc4035ff3b7ff680",
            }
        ],
    },
    {
        "id": "fish_s2_pro",
        "family": "fish_audio",
        "task": "tts",
        "server_model_id": "addon-fish-s2-pro",
        "label_zh": "Fish Audio S2 Pro · Q8 情绪演技配音",
        "label_en": "Fish Audio S2 Pro · Q8 Expressive TTS",
        "desc_zh": "44.1 kHz 流式情绪演技语音模型（6.32 GB），支持内联 [whisper]/[sigh] 表演标签、零样本克隆与多角色对话",
        "desc_en": "44.1 kHz streaming expressive TTS (6.32 GB) with inline acting tags, zero-shot clone & multi-speaker dialogue",
        "size_gb": 6.32,
        "files": [
            {
                "filename": "fish-audio-s2-pro-q8_0.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/b0cc520b36ebcf0434a97184224a670677379895/Fish-Audio-S2-Pro-GGUF/fish-audio-s2-pro-q8_0.gguf",
                "size_bytes": 6317915552,
                "sha256": "4f051347079cfb61f9ef2996f67057229e486fefce31374721b5690940dfc34a",
            }
        ],
    },
    {
        "id": "fish_s2_pro_bf16",
        "family": "fish_audio",
        "task": "tts",
        "server_model_id": "addon-fish-s2-pro-bf16",
        "label_zh": "Fish Audio S2 Pro · BF16 旗舰演技配音",
        "label_en": "Fish Audio S2 Pro · BF16 Max Quality TTS",
        "desc_zh": "44.1 kHz BF16 满血版情绪演技配音（10.23 GB，推荐 24GB+ 内存，支持低延迟流式输出与内联表演标签）",
        "desc_en": "44.1 kHz BF16 max-quality expressive streaming TTS (10.23 GB, 24GB+ RAM recommended)",
        "size_gb": 10.23,
        "files": [
            {
                "filename": "fish-audio-s2-pro-bf16.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/b0cc520b36ebcf0434a97184224a670677379895/Fish-Audio-S2-Pro-GGUF/fish-audio-s2-pro-bf16.gguf",
                "size_bytes": 10229282400,
                "sha256": "b938ecf9968fc0a432c04d2b05cc6f729663017d1b1c0a079c90e3c504750447",
            }
        ],
    },
    {
        "id": "indextts25",
        "family": "index_tts2",
        "task": "tts",
        "server_model_id": "addon-indextts25",
        "label_zh": "IndexTTS-2.5 · F16 音色情绪解耦与控时",
        "label_en": "IndexTTS-2.5 · F16 Disentangled Emotion & ADR Duration",
        "desc_zh": "22.05 kHz F16（4.55 GB），音色/情绪独立控制（情绪参考音/文本/8D向量）、精确 ADR 时长缩放与 <字|拼音> 读音纠偏",
        "desc_en": "22.05 kHz F16 (4.55 GB) with 3 disentangled emotion modes, ADR duration scaling & inline <text|phoneme> overrides",
        "size_gb": 4.55,
        "files": [
            {
                "filename": "index-tts2_5-f16.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/b0cc520b36ebcf0434a97184224a670677379895/IndexTTS2.5-GGUF/index-tts2_5-f16.gguf",
                "size_bytes": 4547359840,
                "sha256": "505f896d83aa5d309a3180e5e72f95a9b192c95930d6d9d534b93c0ca8b42e73",
            }
        ],
    },
    {
        "id": "voxcpm2",
        "family": "voxcpm2",
        "task": "tts",
        "server_model_id": "addon-voxcpm2",
        "label_zh": "VoxCPM2 · BF16 48kHz 商用语音设计/克隆",
        "label_en": "VoxCPM2 · BF16 48kHz Voice Design & Clone",
        "desc_zh": "48 kHz Apache-2.0 商用旗舰（4.77 GB BF16），支持无参考音色捏声、风格可控克隆、终极克隆与 48kHz 流式输出",
        "desc_en": "48 kHz Apache-2.0 BF16 flagship (4.77 GB) for voice design, controllable/ultimate clone & 48kHz streaming",
        "size_gb": 4.77,
        "files": [
            {
                "filename": "voxcpm2-bf16.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/b0cc520b36ebcf0434a97184224a670677379895/VoxCPM2-GGUF/voxcpm2-bf16.gguf",
                "size_bytes": 4772295296,
                "sha256": "dc48028ebf08b9fd2456cbf5fa1ab52568d16660e34d0fa418c35e251ca1ecab",
            }
        ],
    },
    {
        "id": "soulx_singer_svs",
        "family": "soulx_singer",
        "task": "gen",
        "server_model_id": "addon-soulx-svs",
        "label_zh": "SoulX-Singer SVS · F16 乐谱直出演唱",
        "label_en": "SoulX-Singer SVS · F16 Score-to-Singing",
        "desc_zh": "24 kHz F16 零样本乐谱/音符直出演唱合成（1.54 GB，配合 ROSVOT 音符元数据按指定音高时值歌唱）",
        "desc_en": "24 kHz F16 zero-shot score-to-singing synthesis (1.54 GB, driven by score/ROSVOT note metadata)",
        "size_gb": 1.54,
        "files": [
            {
                "filename": "soulx-singer-f16.gguf",
                "url": "https://huggingface.co/audio-cpp/SoulX-Singer-GGUF/resolve/ded36295f789661e590e4bf6ad49a25470cf830d/SoulX-Singer-GGUF/soulx-singer-f16.gguf",
                "size_bytes": 1536394464,
                "sha256": "1b346c8b61b0bc2655dfb48ef8b52f58f4692d247c81230808f8addf057edc3b",
            }
        ],
    },
    {
        "id": "soulx_singer_svc_f16",
        "family": "soulx_singer",
        "task": "svc",
        "server_model_id": "addon-soulx-svc-f16",
        "label_zh": "SoulX-Singer SVC · F16 旗舰翻唱",
        "label_en": "SoulX-Singer SVC · F16 Max Quality Vocal Cover",
        "desc_zh": "F16 无损精度歌声转换（1.96 GB，共享 BS-RoFormer 伴奏分离，音色还原度优于 Q8 版）",
        "desc_en": "F16 high-precision singing voice conversion (1.96 GB, shared BS-RoFormer vocal separation)",
        "size_gb": 1.96,
        "files": [
            {
                "filename": "soulx-singer-svc-f16.gguf",
                "url": "https://huggingface.co/audio-cpp/SoulX-Singer-GGUF/resolve/ded36295f789661e590e4bf6ad49a25470cf830d/SoulX-Singer-SVC-GGUF/soulx-singer-svc-f16.gguf",
                "size_bytes": 1956616608,
                "sha256": "8cc3a1ad94426d2d5e6907079dc45d37734c3c03475bf53b08dc3d3e6f59d11e",
            },
            {
                "filename": "bs-roformer-ep368-q8_0.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/BS-RoFormer-ep368-GGUF/bs-roformer-ep368-q8_0.gguf",
                "size_bytes": 172533760,
                "sha256": "c3d3fc0ebf20a21f6dec38df66f919c892efed680dd006de367ec462611200bc",
                "shared_addon_dir": "soulx_singer_svc",
            },
        ],
    },
    {
        "id": "rosvot",
        "family": "rosvot",
        "task": "midi",
        "server_model_id": "addon-rosvot",
        "label_zh": "ROSVOT · 演唱音符与词边界提取 (F32)",
        "label_en": "ROSVOT · Singing Note & Word Boundary Extractor (F32)",
        "desc_zh": "FP32 歌声转 MIDI 音符与词边界提取器（456 MB，为 SoulX-Singer SVS 与人声扒谱提供精准音高时值）",
        "desc_en": "FP32 singing-to-MIDI note & word-boundary extractor (456 MB, companion for SoulX-Singer SVS)",
        "size_gb": 0.46,
        "files": [
            {
                "filename": "rosvot-f32.gguf",
                "url": "https://huggingface.co/audio-cpp/SoulX-Singer-GGUF/resolve/ded36295f789661e590e4bf6ad49a25470cf830d/ROSVOT-GGUF/rosvot-f32.gguf",
                "size_bytes": 456486848,
                "sha256": "2b034b15126b21bd3f8ba7008f35aca51500f0443e5c36bdc85eba957c02ee38",
            }
        ],
    },
    {
        "id": "vevo2",
        "family": "vevo2",
        "task": "svc",
        "server_model_id": "addon-vevo2",
        "label_zh": "Vevo2 · F16 唱腔风格转换与哼唱变唱",
        "label_en": "Vevo2 · F16 Singing Style Conversion & Humming-to-Singing",
        "desc_zh": "24 kHz F16 自包含唱腔迁移模型（5.02 GB），支持音色/唱腔风格分离转换、哼唱转演唱与器乐旋律转演唱",
        "desc_en": "24 kHz F16 singing style/timbre conversion, humming-to-singing & instrument-to-singing (5.02 GB)",
        "size_gb": 5.02,
        "files": [
            {
                "filename": "vevo2-f16.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/b0cc520b36ebcf0434a97184224a670677379895/Vevo2-GGUF/vevo2-f16.gguf",
                "size_bytes": 5021117120,
                "sha256": "6cb7111e4ad1ae04b4272c458b6413a6938706b21bbad4804e1caf4cfb56bd87",
            }
        ],
    },
    {
        "id": "seed_vc",
        "family": "seed_vc",
        "task": "svc",
        "server_model_id": "addon-seed-vc",
        "label_zh": "SeedVC · F16 44.1kHz 高保真翻唱",
        "label_en": "SeedVC · F16 44.1kHz BigVGAN SVC",
        "desc_zh": "44.1 kHz F16 BigVGAN 歌声转换（3.63 GB，v1_svc 路由支持 F0 音高条件与自动/手动移调）",
        "desc_en": "44.1 kHz F16 BigVGAN singing voice conversion (3.63 GB, v1_svc route with F0 conditioning & pitch shift)",
        "size_gb": 3.63,
        "files": [
            {
                "filename": "seed-vc-mlx-f16.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/b0cc520b36ebcf0434a97184224a670677379895/SeedVC-MLX-GGUF/seed-vc-mlx-f16.gguf",
                "size_bytes": 3629186752,
                "sha256": "39b79042fd5560a1c642ac96cef451dbc81c08880f85e9c4b92b685add60f500",
            }
        ],
    },
    {
        "id": "muscriptor_large",
        "family": "muscriptor",
        "task": "midi",
        "server_model_id": "addon-muscriptor-large",
        "label_zh": "MuScriptor Large · F32 多乐器复调转 MIDI",
        "label_en": "MuScriptor Large · F32 Polyphonic Audio-to-MIDI",
        "desc_zh": "1.37B FP32 旗舰多乐器/钢琴复调转 MIDI（5.47 GB），直接输出标准 .mid 文件与音符事件 JSON",
        "desc_en": "1.37B FP32 flagship polyphonic multi-instrument & piano audio-to-MIDI transcription (5.47 GB)",
        "size_gb": 5.47,
        "files": [
            {
                "filename": "muscriptor-large-f32.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/b0cc520b36ebcf0434a97184224a670677379895/MuScriptor-Small-GGUF/muscriptor-large-f32.gguf",
                "size_bytes": 5465656576,
                "sha256": "570e1048c5d9c01c6a8f698d5c0bfd9d4d5927a20bfbf2bb0c2b99f17bb9c971",
            }
        ],
    },
    {
        "id": "muscriptor_medium",
        "family": "muscriptor",
        "task": "midi",
        "server_model_id": "addon-muscriptor-medium",
        "label_zh": "MuScriptor Medium · F32 轻量多乐器转 MIDI",
        "label_en": "MuScriptor Medium · F32 Compact Audio-to-MIDI",
        "desc_zh": "307M FP32 轻量多乐器/钢琴复调转 MIDI（1.23 GB），内存占用小、推理更快",
        "desc_en": "307M FP32 compact polyphonic multi-instrument & piano audio-to-MIDI transcription (1.23 GB)",
        "size_gb": 1.23,
        "files": [
            {
                "filename": "muscriptor-medium-f32.gguf",
                "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/b0cc520b36ebcf0434a97184224a670677379895/MuScriptor-Small-GGUF/muscriptor-medium-f32.gguf",
                "size_bytes": 1228154944,
                "sha256": "24302a7d9c6a78c1db2ca0d29c6e48c9fddbf35ff937f56358b0b125d2250ce9",
            }
        ],
    },
]
ADDON_MAP: Dict[str, Dict[str, Any]] = {spec["id"]: spec for spec in ADDON_CATALOG}

_ADDON_LICENSE_MAP: Dict[str, Dict[str, str]] = {
    "cosyvoice3_vc": {
        "license_tier": "commercial",
        "license_label_zh": "Apache-2.0 可商用",
        "license_label_en": "Apache-2.0",
        "license_note": "CosyVoice3: Apache-2.0 License",
    },
    "voice_isolator": {
        "license_tier": "commercial",
        "license_label_zh": "Apache-2.0 可商用",
        "license_label_en": "Apache-2.0",
        "license_note": "Voice Isolator (Inworld): Apache-2.0 License",
    },
    "qwen3_asr": {
        "license_tier": "commercial",
        "license_label_zh": "Apache-2.0 可商用",
        "license_label_en": "Apache-2.0",
        "license_note": "Qwen3-ASR & ForcedAligner: Apache-2.0 License",
    },
    "qwen3_asr_1_7b": {
        "license_tier": "commercial",
        "license_label_zh": "Apache-2.0 可商用",
        "license_label_en": "Apache-2.0",
        "license_note": "Qwen3-ASR & ForcedAligner: Apache-2.0 License",
    },
    "ace_step": {
        "license_tier": "commercial",
        "license_label_zh": "Apache-2.0 可商用",
        "license_label_en": "Apache-2.0",
        "license_note": "ACE-Step 1.5: Apache-2.0 License",
    },
    "ace_step_q8": {
        "license_tier": "commercial",
        "license_label_zh": "Apache-2.0 可商用",
        "license_label_en": "Apache-2.0",
        "license_note": "ACE-Step 1.5 Q8: Apache-2.0 License",
    },
    "ace_step_base_q8": {
        "license_tier": "commercial",
        "license_label_zh": "Apache-2.0 可商用",
        "license_label_en": "Apache-2.0",
        "license_note": "ACE-Step 1.5 Base Q8: Apache-2.0 License",
    },
    "ace_step_xl_turbo_q8dit": {
        "license_tier": "commercial",
        "license_label_zh": "Apache-2.0 可商用",
        "license_label_en": "Apache-2.0",
        "license_note": "ACE-Step 1.5 XL Turbo Q8 DiT (BF16 planner): Apache-2.0 License",
    },
    "ace_step_xl_sft_q8dit": {
        "license_tier": "commercial",
        "license_label_zh": "Apache-2.0 可商用",
        "license_label_en": "Apache-2.0",
        "license_note": "ACE-Step 1.5 XL SFT Q8 DiT (BF16 planner): Apache-2.0 License",
    },
    "ace_music": {
        "license_tier": "community_commercial",
        "license_label_zh": "社区商用 (<$500K · 需署名)",
        "license_label_en": "Community (<$500K)",
        "license_note": "ACE Music v1 Flash Community License Agreement (<$500K/yr, acemusic.ai attribution required)",
    },
    "ace_music_q4": {
        "license_tier": "community_commercial",
        "license_label_zh": "社区商用 (<$500K · 需署名)",
        "license_label_en": "Community (<$500K)",
        "license_note": "ACE Music v1 Flash Community License Agreement (<$500K/yr, acemusic.ai attribution required)",
    },
    "bs_roformer_6stem": {
        "license_tier": "commercial",
        "license_label_zh": "MIT 可商用",
        "license_label_en": "MIT",
        "license_note": "BS-RoFormer-SW: MIT License",
    },
    "heartmula": {
        "license_tier": "commercial",
        "license_label_zh": "Apache-2.0 可商用",
        "license_label_en": "Apache-2.0",
        "license_note": "HeartMuLa-oss-3B: Apache-2.0 License",
    },
    "soulx_singer_svc": {
        "license_tier": "commercial",
        "license_label_zh": "Apache-2.0 可商用",
        "license_label_en": "Apache-2.0",
        "license_note": "SoulX-Singer: Apache-2.0 · BS-RoFormer: MIT",
    },
    "yingmusic_singer_plus": {
        "license_tier": "community_commercial",
        "license_label_zh": "社区限额商用",
        "license_label_en": "Community (<$1M)",
        "license_note": "YingMusic-Singer+: CC BY 4.0 · VAE under Stability AI Community License (<$1M/yr) · BS-RoFormer: MIT",
    },
    "magenta_rt2": {
        "license_tier": "commercial",
        "license_label_zh": "CC BY 4.0 需署名",
        "license_label_en": "CC BY 4.0",
        "license_note": "Google Magenta RealTime 2 · audio-cpp/Magenta-RealTime-2-GGUF (Q8_0) · https://creativecommons.org/licenses/by/4.0/",
    },
    "magenta_rt3": {
        "license_tier": "commercial",
        "license_label_zh": "CC BY 4.0 需署名",
        "license_label_en": "CC BY 4.0",
        "license_note": "Google Magenta RealTime 3 · audio-cpp/Magenta-RealTime-3-GGUF (Q8_0) · https://creativecommons.org/licenses/by/4.0/",
    },
    "sheetsage2": {
        "license_tier": "non_commercial",
        "license_label_zh": "CC BY-NC 4.0 非商",
        "license_label_en": "CC BY-NC 4.0",
        "license_note": "SheetSage2 & MERT-v2: CC BY-NC 4.0 (Non-commercial only; attribute m-a-p/SheetSage2 & MERT-v2)",
    },
    "yue2": {
        "license_tier": "non_commercial",
        "license_label_zh": "CC BY-NC 4.0 非商",
        "license_label_en": "CC BY-NC 4.0",
        "license_note": "YuE2-3B: CC BY-NC 4.0 (Non-commercial weights & research use; attribute m-a-p/YuE2-3B)",
    },
    "mulacover": {
        "license_tier": "non_commercial",
        "license_label_zh": "CC BY-NC 4.0 非商",
        "license_label_en": "CC BY-NC 4.0",
        "license_note": "MuLaCover by MuLa Labs: CC BY-NC 4.0 (Non-commercial weights & generated audio; attribution required)",
    },
    "ace_music_f16": {
        "license_tier": "community_commercial",
        "license_label_zh": "社区商用 (<$500K · 需署名)",
        "license_label_en": "Community (<$500K)",
        "license_note": "ACE Music v1 Flash Community License Agreement (<$500K/yr, acemusic.ai attribution required)",
    },
    "yingmusic_singer_plus_f32": {
        "license_tier": "community_commercial",
        "license_label_zh": "社区限额商用",
        "license_label_en": "Community (<$1M)",
        "license_note": "YingMusic-Singer+: CC BY 4.0 · VAE under Stability AI Community License (<$1M/yr) · BS-RoFormer: MIT",
    },
    "stable_audio_medium_f16": {
        "license_tier": "community_commercial",
        "license_label_zh": "社区限额商用",
        "license_label_en": "Community (<$1M)",
        "license_note": "Stable Audio 3 Medium: Stability AI Community License (free commercial use under $1M/yr)",
    },
    "stable_audio_small_music_f16": {
        "license_tier": "community_commercial",
        "license_label_zh": "社区限额商用",
        "license_label_en": "Community (<$1M)",
        "license_note": "Stable Audio 3 Small-Music: Stability AI Community License (free commercial use under $1M/yr)",
    },
    "stable_audio_small_sfx_f16": {
        "license_tier": "community_commercial",
        "license_label_zh": "社区限额商用",
        "license_label_en": "Community (<$1M)",
        "license_note": "Stable Audio 3 Small-SFX: Stability AI Community License (free commercial use under $1M/yr)",
    },
    "mel_band_roformer": {
        "license_tier": "commercial",
        "license_label_zh": "MIT 可商用",
        "license_label_en": "MIT",
        "license_note": "Mel-Band RoFormer Vocal (Kim): MIT License",
    },
    "bs_roformer_6stem_f32": {
        "license_tier": "commercial",
        "license_label_zh": "MIT 可商用",
        "license_label_en": "MIT",
        "license_note": "BS-RoFormer-SW F32: MIT License",
    },
    "mossformer2_se_48k": {
        "license_tier": "commercial",
        "license_label_zh": "Apache-2.0 可商用",
        "license_label_en": "Apache-2.0",
        "license_note": "MossFormer2 SE 48K (ClearerVoice-Studio): Apache-2.0 License",
    },
    "mossformer2_sr_48k": {
        "license_tier": "commercial",
        "license_label_zh": "Apache-2.0 可商用",
        "license_label_en": "Apache-2.0",
        "license_note": "MossFormer2 SR 48K (ClearerVoice-Studio): Apache-2.0 License",
    },
    "fish_s2_pro": {
        "license_tier": "non_commercial",
        "license_label_zh": "研究非商用",
        "license_label_en": "Research (NC)",
        "license_note": "Fish Audio S2 Pro: Fish Audio Research License (Non-Commercial)",
    },
    "fish_s2_pro_bf16": {
        "license_tier": "non_commercial",
        "license_label_zh": "研究非商用",
        "license_label_en": "Research (NC)",
        "license_note": "Fish Audio S2 Pro BF16: Fish Audio Research License (Non-Commercial)",
    },
    "indextts25": {
        "license_tier": "community_commercial",
        "license_label_zh": "bilibili 模型协议",
        "license_label_en": "bilibili Model License",
        "license_note": "IndexTTS-2.5: bilibili IndexTTS Model License",
    },
    "voxcpm2": {
        "license_tier": "commercial",
        "license_label_zh": "Apache-2.0 可商用",
        "license_label_en": "Apache-2.0",
        "license_note": "VoxCPM2: Apache-2.0 License",
    },
    "soulx_singer_svs": {
        "license_tier": "commercial",
        "license_label_zh": "Apache-2.0 可商用",
        "license_label_en": "Apache-2.0",
        "license_note": "SoulX-Singer SVS: Apache-2.0 License",
    },
    "soulx_singer_svc_f16": {
        "license_tier": "commercial",
        "license_label_zh": "Apache-2.0 可商用",
        "license_label_en": "Apache-2.0",
        "license_note": "SoulX-Singer SVC F16: Apache-2.0 · BS-RoFormer: MIT",
    },
    "rosvot": {
        "license_tier": "commercial",
        "license_label_zh": "Apache-2.0 可商用",
        "license_label_en": "Apache-2.0",
        "license_note": "ROSVOT Singing-Note Extractor: Apache-2.0 License",
    },
    "vevo2": {
        "license_tier": "non_commercial",
        "license_label_zh": "CC BY-NC-ND 4.0 非商",
        "license_label_en": "CC BY-NC-ND 4.0",
        "license_note": "Amphion Vevo2: CC BY-NC-ND 4.0 License (Non-Commercial)",
    },
    "seed_vc": {
        "license_tier": "community_commercial",
        "license_label_zh": "GPL-3.0 协议",
        "license_label_en": "GPL-3.0",
        "license_note": "Seed-VC: GNU GPL-3.0 License",
    },
    "muscriptor_large": {
        "license_tier": "commercial",
        "license_label_zh": "上游协议",
        "license_label_en": "Upstream Card",
        "license_note": "MuScriptor Large F32 via audio-cpp/audio.cpp-gguf (check upstream MuScriptor model card)",
    },
    "muscriptor_medium": {
        "license_tier": "commercial",
        "license_label_zh": "上游协议",
        "license_label_en": "Upstream Card",
        "license_note": "MuScriptor Medium F32 via audio-cpp/audio.cpp-gguf (check upstream MuScriptor model card)",
    },
}
# Lightweight helper models exempt from single-slot heavy eviction so Breeze cloning & ADR stay warm
LIGHTWEIGHT_ADDON_IDS = frozenset({
    "qwen3_asr",
    "qwen3_asr_1_7b",
    "voice_isolator",
    "mossformer2_se_48k",
    "mossformer2_sr_48k",
})
LIGHTWEIGHT_SERVER_MODEL_IDS = frozenset({
    "addon-qwen3-asr",
    "addon-qwen3-asr-1-7b",
    "addon-voice-isolator",
    "addon-mossformer2-se-48k",
    "addon-mossformer2-sr-48k",
})


def _map_qwen3_lang(language: str) -> str:
    raw = (language or "").strip().lower()
    if not raw or raw == "auto":
        return ""
    if raw.startswith("zh"):
        return "zh"
    if raw.startswith("yue") or "cantonese" in raw:
        return "yue"
    if raw.startswith("en"):
        return "en"
    if raw.startswith("ja"):
        return "ja"
    if raw.startswith("ko"):
        return "ko"
    return raw.split("-", 1)[0]


def group_qwen3_words_to_segments(
    words: List[dict],
    sample_rate: int,
    fallback_text: str = "",
    fallback_duration: float = 0.0,
) -> List[dict]:
    """Group audio.cpp Qwen3 word-level timestamps into sentence-level ADR/SRT segments."""
    sr = max(1, int(sample_rate or 16000))
    norm_words: List[Tuple[str, float, float]] = []
    for w in words or []:
        tok = str(w.get("word") or w.get("text") or "").strip()
        if not tok:
            continue
        if "start" in w and "end" in w:
            s_sec = float(w["start"])
            e_sec = float(w["end"])
        else:
            s_sec = float(w.get("start_sample", 0)) / float(sr)
            e_sec = float(w.get("end_sample", 0)) / float(sr)
        if e_sec < s_sec:
            e_sec = s_sec
        norm_words.append((tok, s_sec, e_sec))

    if not norm_words:
        txt = (fallback_text or "").strip()
        if not txt:
            return []
        return [{"start": 0.0, "end": round(max(0.5, float(fallback_duration or 1.0)), 3), "text": txt}]

    segments: List[dict] = []
    cur_tokens: List[str] = []
    cur_word_objs: List[dict] = []
    cur_start: Optional[float] = None
    cur_end: float = 0.0

    def _join_tokens(toks: List[str]) -> str:
        out = ""
        for tok in toks:
            if not out:
                out = tok
            elif re.match(r"^[A-Za-z0-9]", tok) and re.search(r"[A-Za-z0-9]$", out):
                out += " " + tok
            else:
                out += tok
        return out.strip()

    def _flush() -> None:
        nonlocal cur_tokens, cur_word_objs, cur_start, cur_end
        if cur_tokens and cur_start is not None:
            text = _join_tokens(cur_tokens)
            if text:
                segments.append({
                    "start": round(cur_start, 3),
                    "end": round(max(cur_end, cur_start + 0.08), 3),
                    "text": text,
                    "words": list(cur_word_objs),
                })
        cur_tokens = []
        cur_word_objs = []
        cur_start = None
        cur_end = 0.0

    for tok, s_sec, e_sec in norm_words:
        if cur_start is not None:
            gap = s_sec - cur_end
            cur_len = sum(len(t) for t in cur_tokens)
            if gap >= 0.55 or (cur_end - cur_start >= 8.0 and cur_len >= 12):
                _flush()
        if cur_start is None:
            cur_start = s_sec
        cur_tokens.append(tok)
        cur_word_objs.append({"text": tok, "start": round(s_sec, 3), "end": round(e_sec, 3)})
        cur_end = max(cur_end, e_sec)
        if re.search(r"[。！？!?；;…\n]$", tok):
            _flush()
    _flush()

    # If punctuation wasn't attached to word tokens but fallback_text has punctuation, keep aligned bounds cleanly
    if not segments and (fallback_text or "").strip():
        return [{
            "start": round(norm_words[0][1], 3),
            "end": round(max(norm_words[-1][2], norm_words[0][1] + 0.1), 3),
            "text": fallback_text.strip(),
            "words": [{"text": tok, "start": round(s, 3), "end": round(e, 3)} for tok, s, e in norm_words],
        }]
    return segments


class AudioCppAddonManager:
    """Manages audio.cpp v0.9.8 complementary addon models (VC, Voice Isolator, Qwen3-ASR)."""

    def __init__(
        self,
        base_dir: Path,
        work_dir: Path,
        breeze_manager: Optional[BreezeTTSManager] = None,
        models_dir: Optional[Path] = None,
    ) -> None:
        self.base_dir = base_dir
        self.models_root = Path(models_dir).resolve() if models_dir is not None else (base_dir / "models")
        self.work_dir = work_dir
        self.work_dir.mkdir(parents=True, exist_ok=True)
        self.breeze_manager = breeze_manager
        self._port = self._resolve_port()
        self._lock = threading.RLock()
        # Cold-start lifecycle lock (spawning audiocpp_server can wait up to 20s).
        # get_status()/shutdown() only take self._lock so status polling stays responsive.
        self._start_lock = threading.Lock()
        self._backing_lock = threading.Lock()
        self._backing_job = ""
        self._infer_lock = threading.Lock()
        self._file_dl_locks_guard = threading.Lock()
        self._file_dl_locks: Dict[str, threading.Lock] = {}
        self._proc: Optional[subprocess.Popen] = None
        self._backend_name: str = ""
        self._loaded_model_id: str = ""
        self._loaded_model_sig: str = ""
        self._loaded_model_params: Dict[str, Any] = {}
        self._loaded_model_session_opts: set[str] = set()
        self._static_server_mode: Optional[bool] = None
        self._loaded_stable_audio_path: str = ""
        self._loaded_seed_vc_route: str = ""
        self._before_start_hook: Optional[Any] = None
        self._status_cache: Optional[Tuple[float, dict]] = None
        self._download_sem = threading.Semaphore(MAX_CONCURRENT_DOWNLOADS)
        self._binary_upgrade_lock = threading.Lock()
        self._task_lock = threading.Lock()
        self._task_state: Dict[str, Any] = {
            "active": False,
            "task_type": "",
            "model_id": "",
            "step": 0,
            "total_steps": 0,
            "percent": 0,
            "stage": "",
            "started_at": 0.0,
            "elapsed_sec": 0.0,
            "error": "",
        }
        self._install_states: Dict[str, Dict[str, Any]] = {}
        self._cancel_events: Dict[str, threading.Event] = {}
        self._task_cancel_event = threading.Event()
        # Request-scoped cancel flags so a cancel fired during pre-lock prep survives the
        # reset_task_cancel() performed when the task finally enters _infer_lock.
        self._pending_scopes: set = set()
        self._cancel_scope = threading.local()
        self._worker_threads: Dict[str, threading.Thread] = {}
        self._last_install_state: Dict[str, Any] = {
            "state": "idle",
            "addon_id": "",
            "percent": 0,
            "downloaded_mb": 0.0,
            "total_mb": 0.0,
            "speed_mbps": 0.0,
            "eta_sec": None,
            "message": "",
            "error": "",
        }
        if os.environ.get("SONORA_DISABLE_ENGINE_ATEXIT") != "1":
            atexit.register(self.shutdown)

    @staticmethod
    def _resolve_port() -> int:
        raw = os.environ.get("AUDIOCPP_ADDON_PORT", "").strip()
        if raw.isdigit() and 1 <= int(raw) <= 65535:
            return int(raw)
        return DEFAULT_ADDON_PORT

    def invalidate_status_cache(self) -> None:
        self._status_cache = None

    def set_before_start_hook(self, hook: Optional[Any]) -> None:
        """Register callback invoked before starting/using the audio.cpp addon server."""
        self._before_start_hook = hook

    def _set_task_state(
        self,
        *,
        active: bool,
        task_type: str = "",
        model_id: str = "",
        step: int = 0,
        total_steps: int = 0,
        percent: int = 0,
        stage: str = "",
        error: str = "",
    ) -> None:
        now = time.monotonic()
        with self._task_lock:
            started_at = float(self._task_state.get("started_at") or 0.0) if active else 0.0
            if active and (not self._task_state.get("active") or started_at <= 0.0):
                started_at = now
            self._task_state = {
                "active": bool(active),
                "task_type": task_type,
                "model_id": model_id,
                "step": int(step),
                "total_steps": int(total_steps),
                "percent": max(0, min(100, int(percent))),
                "stage": stage,
                "started_at": started_at,
                "elapsed_sec": round(max(0.0, now - started_at), 1) if active and started_at > 0 else 0.0,
                "error": error,
            }

    def _clear_task_state(self) -> None:
        self._set_task_state(active=False)

    def get_task_status(self) -> dict:
        with self._task_lock:
            st = dict(self._task_state)
            if st.get("active") and float(st.get("started_at") or 0.0) > 0.0:
                st["elapsed_sec"] = round(max(0.0, time.monotonic() - float(st["started_at"])), 1)
            st.pop("started_at", None)
            return st

    @contextlib.contextmanager
    def task_cancel_scope(self, *task_types: str):
        """Register the current request thread as a pending cancellable task.

        Open it at route/render entry, before any pre-lock prep (FFmpeg reference extraction,
        stem separation between steps, waiting for ``_infer_lock``). A cancel fired while the
        scope is open marks it cancelled, so ``reset_task_cancel()`` inside ``_infer_lock``
        re-arms the cancel instead of wiping it and the request aborts with TASK_CANCELLED.
        """
        outer = getattr(self._cancel_scope, "scope", None)
        if outer is not None:
            yield outer
            return
        scope = _CancelScope(frozenset(t for t in task_types if t))
        with self._task_lock:
            self._pending_scopes.add(scope)
        self._cancel_scope.scope = scope
        try:
            yield scope
        finally:
            self._cancel_scope.scope = None
            with self._task_lock:
                self._pending_scopes.discard(scope)

    def _scope_cancelled(self) -> bool:
        scope = getattr(self._cancel_scope, "scope", None)
        return bool(scope is not None and scope.cancelled)

    def reset_task_cancel(self) -> None:
        with self._task_lock:
            if self._scope_cancelled():
                # This request was cancelled during pre-lock prep: keep (re-arm) it.
                self._task_cancel_event.set()
                return
            self._task_cancel_event.clear()

    def _finish_task_cancel(self) -> None:
        """Clear a consumed cancel at task exit so it cannot leak into the next request.

        Request-scoped callers keep their cancel through their scope flag.
        """
        with self._task_lock:
            self._task_cancel_event.clear()

    def _raise_if_cancelled(self, exc: Optional[BaseException] = None) -> None:
        if self.is_task_cancelled():
            if exc is not None:
                raise RuntimeError("TASK_CANCELLED") from exc
            raise RuntimeError("TASK_CANCELLED")

    def _run_task_cancellable(self, payload: dict, *, timeout: float) -> dict:
        """POST /v1/tasks/run, surfacing cancel-induced shutdown errors as TASK_CANCELLED."""
        self._raise_if_cancelled()
        try:
            _, res = self._loopback_request("/v1/tasks/run", payload=payload, method="POST", timeout=timeout)
        except Exception as exc:
            self._raise_if_cancelled(exc)
            raise
        self._raise_if_cancelled()
        return res

    def reset_task_cancel_if_idle(self) -> bool:
        """Clear cancel flag only when no inference lock holder is active."""
        acquired = self._infer_lock.acquire(blocking=False)
        if not acquired:
            return False
        try:
            self.reset_task_cancel()
            return True
        finally:
            self._infer_lock.release()

    def is_task_cancelled(self) -> bool:
        return self._task_cancel_event.is_set() or self._scope_cancelled()

    def pending_task_types(self) -> set:
        with self._task_lock:
            out: set = set()
            for scope in self._pending_scopes:
                out |= scope.task_types
            return out

    def _mark_scopes_cancelled(self, task_types: Optional[set]) -> int:
        """Mark pending request scopes cancelled (all when task_types is None). Caller holds _task_lock."""
        hits = 0
        for scope in self._pending_scopes:
            if task_types is None or not scope.task_types or scope.task_types & task_types:
                scope.cancelled = True
                hits += 1
        return hits

    def cancel_pending_scopes(self, task_types: Optional[set] = None) -> int:
        """Cancel requests still in pre-lock prep without touching an unrelated active task."""
        with self._task_lock:
            return self._mark_scopes_cancelled(set(task_types) if task_types is not None else None)

    def cancel_active_task(self, task_types: Optional[set] = None) -> dict:
        """Signal cooperative cancellation and fast-shutdown the active audio.cpp inference process."""
        was_busy = self.is_busy() or bool(self._task_state.get("active"))
        with self._task_lock:
            self._mark_scopes_cancelled(set(task_types) if task_types is not None else None)
            self._task_cancel_event.set()
        self._clear_task_state()
        if was_busy or self.is_running():
            self.shutdown(fast=True)
        return {"ok": True, "cancelled": True, "was_busy": was_busy}

    @staticmethod
    def validate_singing_vocals_activity(
        wav_path: Path,
        *,
        min_active_sec: float = 0.6,
        min_global_rms: float = 0.0025,
        frame_ms: int = 50,
        frame_rms_thresh: float = 0.008,
    ) -> Tuple[float, float]:
        """Reject pure-instrumental / silent separated vocal tracks before slow SVC inference."""
        try:
            with wave.open(str(wav_path), "rb") as wf:
                nch = wf.getnchannels()
                sw = wf.getsampwidth()
                sr = wf.getframerate()
                nframes = wf.getnframes()
                raw = wf.readframes(nframes)
        except Exception:
            return 0.0, 0.0

        if sw != 2 or sr <= 0 or nch <= 0 or nframes <= 0 or not raw:
            raise ValueError("未检测到有效人声轨（音频为空或格式异常），请确认源音频包含演唱部分。")

        samples = array.array("h")
        samples.frombytes(raw)
        if not samples:
            raise ValueError("未检测到有效人声轨，请截取包含演唱人声的片段再试。")

        total_dur = nframes / float(sr)
        step = max(1, (sr * nch * frame_ms) // 1000)
        sq_total = 0.0
        count_total = 0
        active_frames = 0
        total_windows = 0

        for idx in range(0, len(samples), step):
            chunk = samples[idx : idx + step]
            if not chunk:
                continue
            sub_stride = max(1, len(chunk) // 240)
            sq_w = 0.0
            cnt_w = 0
            for val in chunk[::sub_stride]:
                fv = float(val) / 32768.0
                sq_w += fv * fv
                cnt_w += 1
            win_rms = math.sqrt(sq_w / max(1, cnt_w))
            sq_total += sq_w
            count_total += cnt_w
            total_windows += 1
            if win_rms >= frame_rms_thresh:
                active_frames += 1

        global_rms = math.sqrt(sq_total / max(1, count_total))
        active_sec = total_dur * (active_frames / float(max(1, total_windows)))
        active_ratio = active_sec / max(0.01, total_dur)

        if global_rms < min_global_rms or (active_sec < min_active_sec and (total_dur >= 1.2 or active_ratio < 0.04)):
            raise ValueError(
                f"未检测到清晰人声（有效演唱仅约 {active_sec:.1f}s），请裁剪掉纯前奏/间奏或换用包含主唱的片段再试。"
            )
        return round(global_rms, 5), round(active_sec, 2)

    @staticmethod
    def estimate_median_f0_hz(
        wav_path: Path,
        *,
        fmin_hz: float = 75.0,
        fmax_hz: float = 520.0,
    ) -> Optional[float]:
        """Lightweight zero-dependency autocorrelation F0 estimator returning median voiced pitch in Hz."""
        try:
            with wave.open(str(wav_path), "rb") as wf:
                nch = wf.getnchannels()
                sw = wf.getsampwidth()
                sr = wf.getframerate()
                nframes = wf.getnframes()
                raw = wf.readframes(nframes)
        except Exception:
            return None
        if sw != 2 or sr < 4000 or nch <= 0 or nframes <= 0 or not raw:
            return None

        pcm = array.array("h")
        pcm.frombytes(raw)
        if not pcm:
            return None

        # Downsample cleanly to ~8-12 kHz mono for fast, crisp autocorrelation
        decim = max(1, sr // 10000)
        eff_sr = sr / float(decim)
        mono: List[float] = []
        stride = nch * decim
        if nch == 1:
            mono = [v / 32768.0 for v in pcm[::stride]]
        else:
            for i in range(0, len(pcm) - nch + 1, stride):
                s = 0.0
                for c in range(nch):
                    s += pcm[i + c]
                mono.append((s / nch) / 32768.0)

        win = max(64, int(round(eff_sr * 0.040)))
        if len(mono) < win:
            return None
        min_lag = max(4, int(math.floor(eff_sr / max(1.0, fmax_hz))))
        max_lag = min(win - 2, int(math.ceil(eff_sr / max(1.0, fmin_hz))))
        if max_lag <= min_lag:
            return None

        # Sample up to 90 evenly spaced windows across the clip
        total_starts = max(1, (len(mono) - win) // win + 1)
        hop = max(win, (len(mono) - win) // min(90, total_starts)) if total_starts > 90 else win

        f0_vals: List[float] = []
        for start in range(0, len(mono) - win + 1, max(1, hop)):
            frame = mono[start : start + win]
            mean = sum(frame) / win
            centered = [x - mean for x in frame]
            energy = sum(x * x for x in centered)
            if energy / win < 0.00018:
                continue
            best_lag = -1
            best_corr = 0.0
            for lag in range(min_lag, max_lag + 1):
                n = win - lag
                num = 0.0
                e1 = 0.0
                e2 = 0.0
                for j in range(n):
                    a = centered[j]
                    b = centered[j + lag]
                    num += a * b
                    e1 += a * a
                    e2 += b * b
                denom = math.sqrt(e1 * e2)
                if denom > 1e-9:
                    corr = num / denom
                    if corr > best_corr:
                        best_corr = corr
                        best_lag = lag
            if best_lag > 0 and best_corr >= 0.45:
                f0 = eff_sr / float(best_lag)
                if fmin_hz <= f0 <= fmax_hz:
                    f0_vals.append(f0)

        if len(f0_vals) < 3:
            return None
        f0_vals.sort()
        mid = len(f0_vals) // 2
        if len(f0_vals) % 2 == 1:
            return round(f0_vals[mid], 2)
        return round(0.5 * (f0_vals[mid - 1] + f0_vals[mid]), 2)

    @classmethod
    def infer_voice_gender_from_wav(cls, wav_path: Path) -> str:
        """Infer 'male', 'female', or 'neutral' from median F0 Hz."""
        f0 = cls.estimate_median_f0_hz(wav_path)
        if f0 is None:
            return "neutral"
        return "male" if f0 < 165.0 else "female"

    @staticmethod
    def snap_octave_pitch_shift(src_f0_hz: Optional[float], ref_f0_hz: Optional[float]) -> int:
        """Snap F0 ratio to the nearest musical octave (-12, 0, or +12 st) so vocals stay in key with accompaniment."""
        if not src_f0_hz or not ref_f0_hz or src_f0_hz <= 0 or ref_f0_hz <= 0:
            return 0
        delta_st = 12.0 * math.log2(ref_f0_hz / src_f0_hz)
        if abs(delta_st) <= 6.0:
            return 0
        snapped = int(round(delta_st / 12.0)) * 12
        return max(-12, min(12, snapped))

    @staticmethod
    def _build_atempo_chain(tempo: float) -> str:
        """Split arbitrary tempo ratio into FFmpeg-valid atempo stages in [0.5, 2.0]."""
        t = max(0.2, min(5.0, float(tempo)))
        parts: List[str] = []
        while t < 0.5:
            parts.append("atempo=0.5")
            t /= 0.5
        while t > 2.0:
            parts.append("atempo=2.0")
            t /= 2.0
        parts.append(f"atempo={t:.6f}")
        return ",".join(parts)

    @classmethod
    def _pitch_shift_wav_ffmpeg(
        cls,
        in_path: Path,
        out_path: Path,
        semitones: int,
        ffmpeg_fn: Optional[Any],
        err_prefix: str = "Accompaniment pitch-shift failed",
    ) -> None:
        """Transpose accompaniment by exact semitones while preserving original tempo/duration."""
        sr = 44100
        factor = 2.0 ** (float(semitones) / 12.0)
        atempo = cls._build_atempo_chain(1.0 / factor)
        af = f"aresample={sr},asetrate={sr * factor:.3f},aresample={sr},{atempo}"
        cls._run_ffmpeg_helper(
            [
                "ffmpeg", "-y",
                "-i", str(in_path),
                "-af", af,
                "-ar", str(sr), "-ac", "2", "-c:a", "pcm_s16le",
                str(out_path),
            ],
            ffmpeg_fn,
            err_prefix,
        )

    @staticmethod
    def build_cover_mix_filter(vocal_gain_db: float, *, vocal_polish: bool = True) -> str:
        """Build FFmpeg filter_complex for mixing converted vocals with accompaniment."""
        gain = max(-12.0, min(12.0, float(vocal_gain_db)))
        if vocal_polish:
            # Subtle studio polish: clean rumble, soften 2.1k/3.8k nasal-metallic peaks, light room glue
            v_chain = (
                "aresample=44100,aformat=channel_layouts=stereo,"
                "highpass=f=85,"
                "equalizer=f=2100:t=q:w=1.8:g=-2.2,"
                "equalizer=f=3800:t=q:w=2.0:g=-2.0,"
                "aecho=0.85:0.88:32|58:0.12|0.08,"
                f"volume={gain:.2f}dB"
            )
        else:
            v_chain = f"aresample=44100,aformat=channel_layouts=stereo,volume={gain:.2f}dB"
        return (
            f"[0:a]{v_chain}[v];"
            "[1:a]aresample=44100,aformat=channel_layouts=stereo[inst];"
            "[v][inst]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=-1.2dB:attack=5:release=50:level=false[out]"
        )

    @classmethod
    def _mix_vocals_and_instrumental(
        cls,
        vocals_path: Path,
        instrumental_path: Path,
        out_path: Path,
        vocal_gain_db: float,
        ffmpeg_fn: Optional[Any],
        err_prefix: str,
        *,
        vocal_polish: bool = True,
    ) -> bytes:
        gain = max(-9.0, min(9.0, float(vocal_gain_db)))
        fc = cls.build_cover_mix_filter(gain, vocal_polish=vocal_polish)
        cls._run_ffmpeg_helper(
            [
                "ffmpeg", "-y",
                "-i", str(vocals_path),
                "-i", str(instrumental_path),
                "-filter_complex", fc,
                "-map", "[out]",
                "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le",
                str(out_path),
            ],
            ffmpeg_fn,
            err_prefix,
        )
        return out_path.read_bytes()

    def _base_url(self) -> str:
        return f"http://127.0.0.1:{self._port}"

    def _pid_file(self) -> Path:
        return self.work_dir / "audiocpp_addons.pid"

    def _log_file(self) -> Path:
        return self.work_dir / "audiocpp_addons.log"

    def _config_file(self) -> Path:
        return self.work_dir / "server.json"

    def _resolved_backend_name(self) -> str:
        """Return the active audio.cpp backend name ('metal', 'cuda', etc.)."""
        if self._backend_name:
            return self._backend_name
        try:
            cfg_path = self._config_file()
            if cfg_path.is_file():
                cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
                b = str(cfg.get("backend") or "").strip().lower()
                if b:
                    self._backend_name = b
                    return b
        except Exception:
            pass
        return "metal" if (hasattr(os, "uname") and os.uname().sysname == "Darwin") else "cpu"

    def _prefs_file(self) -> Path:
        return self.models_root / "audiocpp" / "config.json"

    def _read_prefs(self) -> Dict[str, Any]:
        pf = self._prefs_file()
        try:
            if pf.is_file():
                loaded = json.loads(pf.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    return loaded
        except Exception:
            pass
        return {}

    def _write_pref(self, key: str, value: str) -> None:
        with self._lock:
            pf = self._prefs_file()
            pf.parent.mkdir(parents=True, exist_ok=True)
            data = self._read_prefs()
            data[key] = value
            tmp = pf.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp, pf)
            self.invalidate_status_cache()

    def get_asr_model(self) -> str:
        val = str(self._read_prefs().get("asr_model") or "").strip()
        return val if val in ASR_MODEL_IDS else DEFAULT_ASR_MODEL

    def select_asr_model(self, model_id: str) -> dict:
        mid = (model_id or "").strip()
        if mid not in ASR_MODEL_IDS:
            raise ValueError(f"Unsupported ASR model: {mid} (expected one of {ASR_MODEL_IDS})")
        self._write_pref("asr_model", mid)
        return self.get_status(force=True)

    def is_any_asr_installed(self) -> bool:
        return any(self.is_installed(aid) for aid in ASR_MODEL_IDS)

    def resolve_effective_asr_model(self, requested: str = "auto") -> str:
        req = (requested or "auto").strip()
        if req in ASR_MODEL_IDS:
            if not self.is_installed(req):
                label = ADDON_MAP[req]["label_zh"]
                raise ValueError(f"尚未安装 {label}，请前往「引擎与设置 → 引擎与模型」下载安装。")
            return req
        pref = self.get_asr_model()
        if self.is_installed(pref):
            return pref
        for alt in ASR_MODEL_IDS:
            if self.is_installed(alt):
                return alt
        raise ValueError("尚未安装本地 Qwen3-ASR + 字级对齐模型，请前往「引擎与设置 → 引擎与模型」一键下载安装。")

    def get_cover_model(self) -> str:
        val = str(self._read_prefs().get("cover_model") or "").strip()
        return val if val in COVER_MODEL_IDS else DEFAULT_COVER_MODEL

    def select_cover_model(self, model_id: str) -> dict:
        mid = (model_id or "").strip()
        if mid not in COVER_MODEL_IDS:
            raise ValueError(f"Unsupported cover model: {mid} (expected one of {COVER_MODEL_IDS})")
        self._write_pref("cover_model", mid)
        return self.get_status(force=True)

    def resolve_effective_cover_model(self, requested: str = "auto") -> str:
        req = (requested or "auto").strip()
        if req in COVER_MODEL_IDS:
            if not self.is_installed(req):
                label = ADDON_MAP[req]["label_zh"]
                raise ValueError(f"尚未安装 {label}，请前往「引擎与设置 → 引擎与模型」下载安装。")
            return req
        pref = self.get_cover_model()
        if self.is_installed(pref):
            return pref
        for alt in COVER_MODEL_IDS:
            if self.is_installed(alt):
                return alt
        raise ValueError("尚未安装 AI 翻唱模型（SoulX-Singer 或 YingMusic-Singer+），请前往「引擎与设置」下载安装。")

    def get_song_model(self) -> str:
        val = str(self._read_prefs().get("song_model") or "").strip()
        return val if val in SONG_MODEL_IDS else DEFAULT_SONG_MODEL

    def select_song_model(self, model_id: str) -> dict:
        mid = (model_id or "").strip()
        if mid not in SONG_MODEL_IDS:
            raise ValueError(f"Unsupported song model: {mid} (expected one of {SONG_MODEL_IDS})")
        self._write_pref("song_model", mid)
        return self.get_status(force=True)

    def resolve_effective_song_model(self, requested: str = "auto") -> str:
        req = (requested or "auto").strip()
        if req in SONG_MODEL_IDS:
            if not self.is_installed(req):
                label = ADDON_MAP[req]["label_zh"]
                raise ValueError(f"尚未安装 {label}，请前往「引擎与设置 → 引擎与模型」下载安装。")
            return req
        if req not in ("", "auto"):
            raise ValueError(f"Unsupported song model: {req}")
        pref = self.get_song_model()
        if self.is_installed(pref):
            return pref
        for alt in SONG_MODEL_IDS:
            if self.is_installed(alt):
                return alt
        raise ValueError("尚未安装 AI 写歌模型（ACE-Step 1.5 Turbo 或 HeartMuLa 3B），请前往「引擎与设置」下载安装。")

    def addon_dir(self, addon_id: str) -> Path:
        return self.models_root / "audiocpp" / addon_id

    def addon_file_paths(self, addon_id: str) -> List[Path]:
        spec = ADDON_MAP[addon_id]
        paths: List[Path] = []
        for f in spec["files"]:
            owner_dir = str(f.get("shared_addon_dir") or addon_id)
            paths.append(self.addon_dir(owner_dir) / f["filename"])
        return paths

    def is_installed(self, addon_id: str) -> bool:
        if addon_id not in ADDON_MAP:
            return False
        for p in self.addon_file_paths(addon_id):
            if not p.is_file() or p.stat().st_size <= 0:
                return False
        return True

    def is_bs_roformer_installed(self) -> bool:
        bs_path = self.addon_file_paths("soulx_singer_svc")[1]
        return bool(bs_path.is_file() and bs_path.stat().st_size > 0)

    def is_ace_step_installed(self) -> bool:
        return any(self.is_installed(aid) for aid in ACE_STEP_ADDON_IDS)

    def resolve_ace_step_addon(self) -> Optional[str]:
        preferred = self.get_song_model()
        if preferred in ACE_STEP_ADDON_IDS and self.is_installed(preferred):
            return preferred
        for aid in ACE_STEP_ADDON_IDS:
            if self.is_installed(aid):
                return aid
        return None

    def _addon_size_mb(self, addon_id: str) -> float:
        total = 0
        for p in self.addon_file_paths(addon_id):
            if p.is_file():
                try:
                    total += p.stat().st_size
                except OSError:
                    pass
        return round(total / (1024.0 * 1024.0), 1)

    def _addon_partial_mb(self, addon_id: str) -> float:
        if addon_id not in ADDON_MAP or self.is_installed(addon_id):
            return 0.0
        total = 0
        for p in self.addon_file_paths(addon_id):
            part = p.with_suffix(p.suffix + ".part")
            for cand in (p, part):
                if cand.is_file():
                    try:
                        total += cand.stat().st_size
                    except OSError:
                        pass
        return round(total / (1024.0 * 1024.0), 1)

    @staticmethod
    def _compute_eta_sec(cur_bytes: int, total_bytes: int, speed_mbps: float) -> Optional[int]:
        if speed_mbps <= 0.05 or total_bytes <= cur_bytes:
            return None
        rem = float(total_bytes - cur_bytes)
        bps = float(speed_mbps) * 1024.0 * 1024.0
        return max(1, int(round(rem / bps)))

    def _snapshot_installs(self) -> Tuple[Dict[str, Dict[str, Any]], Dict[str, Any], int, int, float]:
        with self._lock:
            all_states = {aid: dict(st) for aid, st in self._install_states.items()}
            last_copy = dict(self._last_install_state)
        installs = {aid: st for aid, st in all_states.items() if st.get("state") != "idle"}
        running_list = [st for st in installs.values() if st.get("state") == "running"]
        queued_list = [st for st in installs.values() if st.get("state") == "queued"]
        active_downloads = len(running_list)
        queued_downloads = len(queued_list)
        total_speed = round(sum(float(st.get("speed_mbps") or 0.0) for st in running_list), 1)
        if running_list:
            primary = dict(running_list[0])
        elif queued_list:
            primary = dict(queued_list[0])
        else:
            primary = last_copy
        return installs, primary, active_downloads, queued_downloads, total_speed

    def _loopback_request(
        self,
        path: str,
        payload: Optional[dict] = None,
        method: str = "GET",
        timeout: int = 30,
    ) -> Tuple[int, dict]:
        url = f"{self._base_url()}{path}"
        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        headers = {"Content-Type": "application/json"} if payload is not None else {}
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with _LOOPBACK_OPENER.open(req, timeout=timeout) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                parsed = json.loads(raw) if raw.strip() else {}
                return resp.status, parsed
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
            raise RuntimeError(f"audio.cpp addon HTTP {e.code}: {detail}") from e
        except (urllib.error.URLError, http.client.HTTPException, ConnectionError) as e:
            if isinstance(getattr(e, "reason", None), TimeoutError):
                if path == "/v1/tasks/run":
                    self.shutdown(fast=True)
                raise TimeoutError(str(e)) from e
            raise RuntimeError(f"audio.cpp addon connection error: {e}") from e
        except TimeoutError:
            if path == "/v1/tasks/run":
                self.shutdown(fast=True)
            raise

    def _loopback_task_stream(
        self,
        payload: dict,
        *,
        timeout: float = 900,
        on_audio_chunk: Optional[Callable[[bytes, float], None]] = None,
    ) -> Tuple[int, dict]:
        """Streaming /v1/tasks/stream with the same cancel contract as /v1/tasks/run.

        Cancel fast-shuts the server, which surfaces here as a truncated stream or a
        connection error; report that as TASK_CANCELLED (HTTP 499) rather than a failure.
        """
        self._raise_if_cancelled()
        try:
            result = self._loopback_task_stream_raw(payload, timeout=timeout, on_audio_chunk=on_audio_chunk)
        except Exception as exc:
            if "TASK_CANCELLED" in str(exc):
                raise
            self._raise_if_cancelled(exc)
            raise
        self._raise_if_cancelled()
        return result

    def _loopback_task_stream_raw(
        self,
        payload: dict,
        *,
        timeout: float = 900,
        on_audio_chunk: Optional[Callable[[bytes, float], None]] = None,
    ) -> Tuple[int, dict]:
        """POST /v1/tasks/stream with SSE; relay PCM chunks and return the final result."""
        path = "/v1/tasks/stream"
        url = f"{self._base_url()}{path}"
        data = json.dumps(payload).encode("utf-8")
        headers = {"Content-Type": "application/json", "Accept": "text/event-stream"}
        req = urllib.request.Request(url, data=data, headers=headers, method="POST")
        total_frames = 0
        final_result: Optional[dict] = None

        def handle_event(event: Any) -> None:
            nonlocal total_frames
            if not isinstance(event, dict):
                return
            b64 = event.get("audio") or ""
            if not b64:
                return
            try:
                wav_bytes = base64.b64decode(b64, validate=False)
                with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
                    if wf.getnchannels() != 2 or wf.getsampwidth() != 2:
                        raise ValueError("expected stereo PCM16 WAV")
                    frames = wf.readframes(wf.getnframes())
            except (binascii.Error, ValueError, wave.Error, EOFError) as exc:
                raise RuntimeError(f"audio.cpp streaming event 音频格式无效：{exc}") from exc
            if not frames:
                return
            total_frames += len(frames) // 4
            if on_audio_chunk is not None:
                on_audio_chunk(frames, total_frames / 48000.0)

        try:
            with _LOOPBACK_OPENER.open(req, timeout=timeout) as resp:
                ctype = str(resp.headers.get("Content-Type") or "").lower()
                if "text/event-stream" in ctype:
                    for raw_line in resp:
                        if self.is_task_cancelled():
                            raise RuntimeError("TASK_CANCELLED")
                        line = raw_line.decode("utf-8", errors="replace").strip()
                        if not line or line.startswith(":") or not line.startswith("data:"):
                            continue
                        body = line[5:].strip()
                        if body == "[DONE]":
                            break
                        try:
                            obj = json.loads(body)
                        except ValueError as exc:
                            raise RuntimeError("audio.cpp 流式响应 JSON 无效") from exc
                        if not isinstance(obj, dict):
                            continue
                        kind = obj.get("type")
                        if kind == "task.stream.event":
                            handle_event(obj.get("event"))
                        elif kind == "task.stream.done":
                            result = obj.get("result")
                            if isinstance(result, dict):
                                final_result = result
                        elif kind == "error":
                            err = obj.get("error")
                            msg = err.get("message") if isinstance(err, dict) else str(err)
                            raise RuntimeError(f"audio.cpp 流式生成失败：{msg}")
                else:
                    raw = resp.read().decode("utf-8", errors="replace")
                    parsed = json.loads(raw) if raw.strip() else {}
                    if isinstance(parsed, dict) and parsed.get("error"):
                        err = parsed.get("error")
                        msg = err.get("message") if isinstance(err, dict) else str(err)
                        raise RuntimeError(f"audio.cpp 流式生成失败：{msg}")
                    if isinstance(parsed, dict):
                        for event in parsed.get("events") or []:
                            handle_event(event)
                        result = parsed.get("result")
                        if isinstance(result, dict):
                            final_result = result
                        elif parsed.get("audio"):
                            final_result = parsed
                status = resp.status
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
            raise RuntimeError(f"audio.cpp addon HTTP {e.code}: {detail}") from e
        except (urllib.error.URLError, http.client.HTTPException, ConnectionError) as e:
            if isinstance(getattr(e, "reason", None), TimeoutError):
                self.shutdown(fast=True)
                raise TimeoutError(str(e)) from e
            raise RuntimeError(f"audio.cpp addon connection error: {e}") from e
        except TimeoutError:
            self.shutdown(fast=True)
            raise
        if final_result is None or not (
            final_result.get("audio") or final_result.get("named_audio_outputs")
        ):
            raise RuntimeError("audio.cpp 流式响应未返回最终音频结果")
        return status, final_result

    def _loopback_multipart(
        self,
        path: str,
        fields: Dict[str, str],
        file_field: str,
        file_name: str,
        file_bytes: bytes,
        content_type: str = "audio/wav",
        timeout: int = 60,
    ) -> Tuple[int, dict]:
        boundary = f"----SonoraBoundary{uuid.uuid4().hex}"
        chunks: List[bytes] = []
        for k, v in fields.items():
            chunks.append(
                (
                    f"--{boundary}\r\n"
                    f'Content-Disposition: form-data; name="{k}"\r\n\r\n'
                    f"{v}\r\n"
                ).encode("utf-8")
            )
        safe_name = os.path.basename(file_name or "clip.wav").replace('"', "_")
        chunks.append(
            (
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="{file_field}"; filename="{safe_name}"\r\n'
                f"Content-Type: {content_type}\r\n\r\n"
            ).encode("utf-8")
        )
        chunks.append(file_bytes)
        chunks.append(f"\r\n--{boundary}--\r\n".encode("utf-8"))
        body = b"".join(chunks)

        url = f"{self._base_url()}{path}"
        headers = {
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "Content-Length": str(len(body)),
        }
        req = urllib.request.Request(url, data=body, headers=headers, method="POST")
        try:
            with _LOOPBACK_OPENER.open(req, timeout=timeout) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                parsed = json.loads(raw) if raw.strip() else {}
                return resp.status, parsed
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="ignore")[:500]
            try:
                err_obj = json.loads(err_body)
                err_inner = err_obj.get("error")
                if isinstance(err_inner, dict):
                    detail = err_inner.get("message") or err_body
                else:
                    detail = err_obj.get("detail") or err_body
            except Exception:
                detail = err_body
            raise RuntimeError(f"audio.cpp addon HTTP {e.code}: {detail}") from e
        except (urllib.error.URLError, http.client.HTTPException, ConnectionError) as e:
            if isinstance(getattr(e, "reason", None), TimeoutError):
                raise TimeoutError(str(e)) from e
            raise RuntimeError(f"audio.cpp addon connection error: {e}") from e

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
                        capture_output=True, text=True, timeout=2, check=False,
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
        total_kb = 0
        if IS_WINDOWS:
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

    def _query_loaded_model_ids(self) -> List[str]:
        try:
            _, res = self._loopback_request("/v1/models", method="GET", timeout=0.6)
            ids: List[str] = []
            for m in (res.get("data") or []):
                if isinstance(m, dict) and m.get("loaded") and m.get("id"):
                    ids.append(str(m["id"]))
            return ids
        except Exception:
            return [self._loaded_model_id] if self._loaded_model_id else []

    def is_running(self) -> bool:
        if self._proc is not None and self._proc.poll() is not None:
            self._proc = None
        try:
            status, _ = self._loopback_request("/health", method="GET", timeout=1)
            return status == 200
        except Exception:
            return False

    def is_heavy_model_loaded(self) -> bool:
        """Return True only when the addon server currently hosts a heavy model (not lightweight ASR/Isolator)."""
        if not self.is_running():
            return False
        loaded_ids = self._query_loaded_model_ids()
        if not loaded_ids and self._loaded_model_id:
            loaded_ids = [self._loaded_model_id]
        return any(mid not in LIGHTWEIGHT_SERVER_MODEL_IDS for mid in loaded_ids)

    def get_status(self, force: bool = False) -> dict:
        installs, inst_copy, active_dl, queued_dl, total_speed = self._snapshot_installs()
        now = time.monotonic()
        if (
            not force
            and active_dl == 0
            and queued_dl == 0
            and self._status_cache is not None
            and (now - self._status_cache[0]) < 2.5
        ):
            cached = dict(self._status_cache[1])
            cached["install"] = inst_copy
            cached["installs"] = installs
            cached["active_downloads"] = active_dl
            cached["queued_downloads"] = queued_dl
            cached["total_speed_mbps"] = total_speed
            return cached

        binary = find_audiocpp_binary(self.base_dir, models_dir=self.models_root)
        bin_ver = probe_binary_version(binary) if binary else ""
        bin_v098 = bool(binary is not None and is_binary_at_least(bin_ver, AUDIOCPP_VERSION))
        running = self.is_running()
        live_loaded_ids = self._query_loaded_model_ids() if running else []
        loaded_set = set(live_loaded_ids)
        active_loaded_id = live_loaded_ids[0] if live_loaded_ids else (self._loaded_model_id if running else "")
        if running:
            self._loaded_model_id = active_loaded_id
        else:
            self._loaded_model_id = ""
        memory_mb = self._get_process_rss_mb() if running else 0
        addons_list: List[Dict[str, Any]] = []
        installed_ids: List[str] = []
        for spec in ADDON_CATALOG:
            aid = spec["id"]
            inst = self.is_installed(aid)
            if inst:
                installed_ids.append(aid)
            is_loaded = bool(
                running
                and (
                    spec["server_model_id"] in loaded_set
                    or (aid in COVER_MODEL_IDS and "addon-bs-roformer" in loaded_set)
                )
            )
            addon_inst = installs.get(aid)
            addons_list.append({
                "id": aid,
                "family": spec["family"],
                "task": spec["task"],
                "label_zh": spec["label_zh"],
                "label_en": spec["label_en"],
                "desc_zh": spec["desc_zh"],
                "desc_en": spec["desc_en"],
                "size_gb": spec["size_gb"],
                "installed": inst,
                "size_mb": self._addon_size_mb(aid) if inst else 0.0,
                "partial_mb": 0.0 if inst else self._addon_partial_mb(aid),
                "ready": bool(inst and bin_v098),
                "loaded": is_loaded,
                "install": dict(addon_inst) if addon_inst is not None else None,
                **_ADDON_LICENSE_MAP.get(
                    aid,
                    {
                        "license_tier": "commercial",
                        "license_label_zh": "Apache-2.0 可商用",
                        "license_label_en": "Apache-2.0",
                        "license_note": "Apache-2.0 License",
                    },
                ),
            })

        asr_model = self.get_asr_model()
        song_model = self.get_song_model()
        cover_model = self.get_cover_model()
        song_ready = bool(any(self.is_installed(aid) for aid in (*SONG_MODEL_IDS, "ace_music_f16")))
        stems_6_ready = bool(self.is_installed("bs_roformer_6stem") or self.is_installed("bs_roformer_6stem_f32"))
        mel_band_roformer_ready = bool(self.is_installed("mel_band_roformer"))
        mossformer2_se_ready = bool(self.is_installed("mossformer2_se_48k"))
        mossformer2_sr_ready = bool(self.is_installed("mossformer2_sr_48k"))
        sheetsage2_ready = bool(self.is_installed("sheetsage2"))
        yue2_ready = bool(self.is_installed("yue2"))
        mulacover_ready = bool(self.is_installed("mulacover"))
        soulx_ready = bool(self.is_installed("soulx_singer_svc") or self.is_installed("soulx_singer_svc_f16"))
        yingmusic_ready = bool(self.is_installed("yingmusic_singer_plus") or self.is_installed("yingmusic_singer_plus_f32"))
        vevo2_ready = bool(self.is_installed("vevo2"))
        seed_vc_ready = bool(self.is_installed("seed_vc"))
        soulx_svs_ready = bool(self.is_installed("soulx_singer_svs"))
        rosvot_ready = bool(self.is_installed("rosvot"))
        fish_s2_ready = bool(self.is_installed("fish_s2_pro") or self.is_installed("fish_s2_pro_bf16"))
        indextts25_ready = bool(self.is_installed("indextts25"))
        voxcpm2_ready = bool(self.is_installed("voxcpm2"))
        muscriptor_ready = bool(self.is_installed("muscriptor_large") or self.is_installed("muscriptor_medium"))
        cover_ready = bool(soulx_ready or yingmusic_ready or vevo2_ready or seed_vc_ready)
        espeak_lib, espeak_data = _resolve_espeak_ng_paths()
        res = {
            "binary_ready": bool(binary),
            "binary_version": bin_ver,
            "binary_target_version": AUDIOCPP_VERSION,
            "binary_v098_ready": bin_v098,
            "running": running,
            "loaded_model_id": active_loaded_id,
            "memory_mb": memory_mb,
            "port": self._port,
            "asr_model": asr_model,
            "song_model": song_model,
            "cover_model": cover_model,
            "song_ready": song_ready,
            "stems_6_ready": stems_6_ready,
            "mel_band_roformer_ready": mel_band_roformer_ready,
            "mossformer2_se_ready": mossformer2_se_ready,
            "mossformer2_sr_ready": mossformer2_sr_ready,
            "sheetsage2_ready": sheetsage2_ready,
            "yue2_ready": yue2_ready,
            "mulacover_ready": mulacover_ready,
            "soulx_ready": soulx_ready,
            "yingmusic_ready": yingmusic_ready,
            "vevo2_ready": vevo2_ready,
            "seed_vc_ready": seed_vc_ready,
            "soulx_svs_ready": soulx_svs_ready,
            "rosvot_ready": rosvot_ready,
            "fish_s2_ready": fish_s2_ready,
            "indextts25_ready": indextts25_ready,
            "voxcpm2_ready": voxcpm2_ready,
            "muscriptor_ready": muscriptor_ready,
            "espeak_ng_ready": bool(espeak_lib and espeak_data),
            "cover_ready": cover_ready,
            "installed_addons": installed_ids,
            "addons": addons_list,
            "install": inst_copy,
            "installs": installs,
            "active_downloads": active_dl,
            "queued_downloads": queued_dl,
            "total_speed_mbps": total_speed,
        }
        self._status_cache = (now, dict(res))
        return res

    def _set_install(
        self,
        state: str,
        addon_id: str,
        percent: int,
        message: str,
        downloaded_mb: Optional[float] = None,
        total_mb: Optional[float] = None,
        speed_mbps: Optional[float] = None,
        eta_sec: Optional[int] = None,
        error: str = "",
        expected_cancel_ev: Optional[threading.Event] = None,
    ) -> Dict[str, Any]:
        aid = (addon_id or "").strip()
        with self._lock:
            if expected_cancel_ev is not None and self._cancel_events.get(aid) is not expected_cancel_ev:
                return dict(self._install_states.get(aid) or self._last_install_state)
            prev = self._install_states.get(aid) or self._last_install_state
            entry: Dict[str, Any] = {
                "state": state,
                "addon_id": aid or prev.get("addon_id") or "",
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
            if aid:
                self._install_states[aid] = entry
            self._last_install_state = dict(entry)
            self.invalidate_status_cache()
            return dict(entry)

    def start_install(self, addon_id: str) -> dict:
        aid = (addon_id or "").strip()
        if aid not in ADDON_MAP:
            raise ValueError(f"Unknown audio.cpp addon: {aid}")
        spec = ADDON_MAP[aid]
        prev_worker: Optional[threading.Thread] = None
        with self._lock:
            existing = self._install_states.get(aid)
            if existing and existing.get("state") in ("running", "queued"):
                return dict(existing)
            prev_worker = self._worker_threads.get(aid)
        if prev_worker is not None and prev_worker.is_alive():
            prev_worker.join(timeout=1.5)
            if prev_worker.is_alive():
                raise RuntimeError("正在停止上一次下载，请稍候。")
        with self._lock:
            existing = self._install_states.get(aid)
            if existing and existing.get("state") in ("running", "queued"):
                return dict(existing)
            cur_worker = self._worker_threads.get(aid)
            if cur_worker is not None and cur_worker.is_alive():
                raise RuntimeError("正在停止上一次下载，请稍候。")
            tot_mb = round(sum(int(f["size_bytes"]) for f in spec["files"]) / (1024.0 * 1024.0), 1)
            partial_mb = self._addon_partial_mb(aid)
            init_pct = max(0, min(95, int(round((partial_mb / tot_mb) * 100)))) if (partial_mb > 0 and tot_mb > 0) else 0
            cancel_ev = threading.Event()
            self._cancel_events[aid] = cancel_ev
            entry: Dict[str, Any] = {
                "state": "queued",
                "addon_id": aid,
                "percent": init_pct,
                "downloaded_mb": partial_mb,
                "total_mb": tot_mb,
                "speed_mbps": 0.0,
                "eta_sec": None,
                "message": "排队等待下载槽位…",
                "error": "",
            }
            self._install_states[aid] = entry
            self._last_install_state = dict(entry)
            self.invalidate_status_cache()
            worker = threading.Thread(
                target=self._install_worker,
                args=(aid, cancel_ev),
                daemon=True,
                name=f"audiocpp-addon-install-{aid}",
            )
            self._worker_threads[aid] = worker
        worker.start()
        return dict(entry)

    def cancel_install(self, addon_id: str) -> dict:
        aid = (addon_id or "").strip()
        if aid not in ADDON_MAP:
            raise ValueError(f"Unknown audio.cpp addon: {aid}")
        with self._lock:
            ev = self._cancel_events.get(aid)
            if ev is not None:
                ev.set()
            prev = self._install_states.get(aid)
            tot_mb = (
                float(prev.get("total_mb") or 0.0)
                if prev
                else round(sum(int(f["size_bytes"]) for f in ADDON_MAP[aid]["files"]) / (1024.0 * 1024.0), 1)
            )
            partial_mb = self._addon_partial_mb(aid)
            entry: Dict[str, Any] = {
                "state": "idle",
                "addon_id": aid,
                "percent": max(0, min(95, int(round((partial_mb / tot_mb) * 100)))) if (partial_mb > 0 and tot_mb > 0) else 0,
                "downloaded_mb": partial_mb,
                "total_mb": tot_mb,
                "speed_mbps": 0.0,
                "eta_sec": None,
                "message": "已暂停下载（已保留断点续传）",
                "error": "",
            }
            self._install_states[aid] = entry
            self._last_install_state = dict(entry)
            self.invalidate_status_cache()
        return {
            "ok": True,
            "addon_id": aid,
            "partial_mb": self._addon_partial_mb(aid),
            **self.get_status(force=True),
        }

    def _download_file_with_progress(
        self,
        url: str,
        dest: Path,
        addon_id: str,
        label: str,
        offset_bytes: int,
        grand_total_bytes: int,
        cancel_event: Optional[threading.Event] = None,
        *,
        expected_bytes: int,
        expected_digest: str,
    ) -> int:
        if expected_bytes <= 0 or not re.fullmatch(r"[a-f0-9]{64}", expected_digest):
            raise ValueError("模型清单缺少有效的大小或 SHA-256")
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest_key = str(dest.resolve())
        with self._file_dl_locks_guard:
            file_lock = self._file_dl_locks.setdefault(dest_key, threading.Lock())
        with file_lock:
            if dest.is_file():
                current = dest.stat().st_size
                if current == expected_bytes and file_sha256(dest, cancel_event=cancel_event) == expected_digest:
                    return current
            return self._download_file_locked(
                url=url,
                dest=dest,
                addon_id=addon_id,
                label=label,
                offset_bytes=offset_bytes,
                grand_total_bytes=grand_total_bytes,
                cancel_event=cancel_event,
                expected_bytes=expected_bytes,
                expected_digest=expected_digest,
            )

    def _download_file_locked(
        self,
        url: str,
        dest: Path,
        *,
        addon_id: str,
        label: str,
        offset_bytes: int,
        grand_total_bytes: int,
        cancel_event: Optional[threading.Event] = None,
        expected_bytes: int,
        expected_digest: str,
    ) -> int:
        part = dest.with_suffix(dest.suffix + ".part")
        eff_grand_total = max(grand_total_bytes, offset_bytes + expected_bytes)
        file_total = expected_bytes
        last_update = 0.0
        samples = deque([(time.monotonic(), offset_bytes + (part.stat().st_size if part.is_file() else 0))])

        def report(downloaded: int):
            nonlocal last_update
            now = time.monotonic()
            if (now - last_update) < 0.15 and (file_total <= 0 or downloaded < file_total):
                return
            last_update = now
            cur_total = offset_bytes + downloaded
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
            tot_bytes_now = max(eff_grand_total, cur_total)
            tot_mb = round(tot_bytes_now / (1024.0 * 1024.0), 1)
            pct = int(round(10 + 88 * min(1.0, cur_total / float(max(1, tot_bytes_now)))))
            pct = max(10, min(98, pct))
            eta_sec = self._compute_eta_sec(cur_total, tot_bytes_now, speed_mbps)
            size_str = f"{_fmt_size_mb(dl_mb)} / {_fmt_size_mb(tot_mb)}" if tot_mb > 0.0 else _fmt_size_mb(dl_mb)
            spd_str = f" ({speed_mbps:.1f} MB/s)" if speed_mbps > 0.05 else ""
            self._set_install(
                "running",
                addon_id,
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
                cancel_event or threading.Event(), report,
            )
        except model_download.Paused:
            raise _DownloadCancelled() from None

    def _install_worker(self, addon_id: str, cancel_ev: threading.Event) -> None:
        spec = ADDON_MAP[addon_id]
        label = spec["label_zh"]
        grand_total = sum(int(f["size_bytes"]) for f in spec["files"])
        tot_mb = round(grand_total / (1024.0 * 1024.0), 1)
        acquired = False
        try:
            while not acquired:
                if cancel_ev.is_set():
                    raise _DownloadCancelled()
                acquired = self._download_sem.acquire(timeout=0.2)
            if cancel_ev.is_set():
                raise _DownloadCancelled()

            partial_mb = self._addon_partial_mb(addon_id)
            init_pct = max(2, min(95, int(round((partial_mb / tot_mb) * 100)))) if (partial_mb > 0 and tot_mb > 0) else 2
            self._set_install(
                "running",
                addon_id,
                init_pct,
                f"准备下载 {label}…",
                downloaded_mb=partial_mb,
                total_mb=tot_mb,
                speed_mbps=0.0,
                eta_sec=None,
                error="",
                expected_cancel_ev=cancel_ev,
            )

            # 1. Ensure audiocpp_server >= v0.9.8 (coordinated across concurrent downloads)
            existing = find_audiocpp_binary(self.base_dir, models_dir=self.models_root)
            if existing is None or not is_binary_at_least(probe_binary_version(existing), AUDIOCPP_VERSION):
                got_bin_lock = self._binary_upgrade_lock.acquire(blocking=False)
                if not got_bin_lock:
                    self._set_install(
                        "running",
                        addon_id,
                        init_pct,
                        f"等待运行环境 {AUDIOCPP_VERSION} 升级完成…",
                        downloaded_mb=partial_mb,
                        total_mb=tot_mb,
                        speed_mbps=0.0,
                        eta_sec=None,
                        error="",
                        expected_cancel_ev=cancel_ev,
                    )
                    while not got_bin_lock:
                        if cancel_ev.is_set():
                            raise _DownloadCancelled()
                        got_bin_lock = self._binary_upgrade_lock.acquire(timeout=0.2)
                try:
                    if cancel_ev.is_set():
                        raise _DownloadCancelled()
                    recheck = find_audiocpp_binary(self.base_dir, models_dir=self.models_root)
                    if recheck is None or not is_binary_at_least(probe_binary_version(recheck), AUDIOCPP_VERSION):
                        if self.is_running():
                            self.shutdown()
                        if self.breeze_manager is not None:
                            def _bin_cb(pct: int, dl_mb: float, b_tot_mb: float, spd: float, msg: str) -> None:
                                mapped = max(2, min(10, int(round(2 + pct * 0.08))))
                                self._set_install(
                                    "running", addon_id, mapped, msg,
                                    downloaded_mb=dl_mb, total_mb=b_tot_mb, speed_mbps=spd, eta_sec=None, error="",
                                    expected_cancel_ev=cancel_ev,
                                )
                            self.breeze_manager.ensure_binary_v098(progress_cb=_bin_cb)
                        else:
                            raise RuntimeError(f"请先安装 audiocpp_server {AUDIOCPP_VERSION}。")
                finally:
                    self._binary_upgrade_lock.release()

            if cancel_ev.is_set():
                raise _DownloadCancelled()

            # 2. Download all required GGUF files for this addon (reusing shared aligner/BS-RoFormer when present)
            offset = 0
            file_paths = self.addon_file_paths(addon_id)
            for fspec, dest in zip(spec["files"], file_paths):
                if cancel_ev.is_set():
                    raise _DownloadCancelled()
                expected_sha = str(fspec.get("sha256") or "").strip().lower()
                expected_size = int(fspec.get("size_bytes") or 0)

                got = self._download_file_with_progress(
                    fspec["url"],
                    dest,
                    addon_id,
                    label,
                    offset,
                    grand_total,
                    cancel_event=cancel_ev,
                    expected_bytes=expected_size,
                    expected_digest=expected_sha,
                )
                offset += got

            final_mb = self._addon_size_mb(addon_id)
            self._set_install(
                "done",
                addon_id,
                100,
                f"{label} 安装完成（{_fmt_size_mb(final_mb)}），可立即使用。",
                downloaded_mb=final_mb,
                total_mb=final_mb,
                speed_mbps=0.0,
                eta_sec=None,
                error="",
                expected_cancel_ev=cancel_ev,
            )
        except _DownloadCancelled:
            cur_partial = self._addon_partial_mb(addon_id)
            pct = max(0, min(95, int(round((cur_partial / tot_mb) * 100)))) if (cur_partial > 0 and tot_mb > 0) else 0
            self._set_install(
                "idle",
                addon_id,
                pct,
                "已暂停下载（已保留断点续传）",
                downloaded_mb=cur_partial,
                total_mb=tot_mb,
                speed_mbps=0.0,
                eta_sec=None,
                error="",
                expected_cancel_ev=cancel_ev,
            )
        except Exception as exc:
            if cancel_ev.is_set():
                cur_partial = self._addon_partial_mb(addon_id)
                pct = max(0, min(95, int(round((cur_partial / tot_mb) * 100)))) if (cur_partial > 0 and tot_mb > 0) else 0
                self._set_install(
                    "idle",
                    addon_id,
                    pct,
                    "已暂停下载（已保留断点续传）",
                    downloaded_mb=cur_partial,
                    total_mb=tot_mb,
                    speed_mbps=0.0,
                    eta_sec=None,
                    error="",
                    expected_cancel_ev=cancel_ev,
                )
            else:
                self._set_install(
                    "error",
                    addon_id,
                    0,
                    f"安装失败：{exc}",
                    downloaded_mb=self._addon_partial_mb(addon_id),
                    total_mb=tot_mb,
                    speed_mbps=0.0,
                    eta_sec=None,
                    error=str(exc),
                    expected_cancel_ev=cancel_ev,
                )
        finally:
            if acquired:
                self._download_sem.release()
            with self._lock:
                if self._worker_threads.get(addon_id) is threading.current_thread():
                    self._worker_threads.pop(addon_id, None)
                if self._cancel_events.get(addon_id) is cancel_ev:
                    self._cancel_events.pop(addon_id, None)

    def delete_addon(self, addon_id: str) -> dict:
        aid = (addon_id or "").strip()
        if aid not in ADDON_MAP:
            raise ValueError(f"Unknown audio.cpp addon: {aid}")
        worker: Optional[threading.Thread] = None
        with self._lock:
            st = self._install_states.get(aid)
            if st and st.get("state") in ("running", "queued"):
                ev = self._cancel_events.get(aid)
                if ev is not None:
                    ev.set()
                worker = self._worker_threads.get(aid)
        if worker is not None and worker.is_alive():
            worker.join(timeout=2.5)
        with self._lock:
            self._install_states.pop(aid, None)
            self._cancel_events.pop(aid, None)
            if self._loaded_model_id == ADDON_MAP[aid]["server_model_id"] and self.is_running():
                if self._static_server_mode:
                    self.shutdown()
                else:
                    try:
                        self._loopback_request(
                            "/v1/models/unload",
                            payload={"id": self._loaded_model_id},
                            method="POST",
                            timeout=10,
                        )
                    except Exception:
                        self.shutdown()
                    self._loaded_model_id = ""
                    self._loaded_model_sig = ""
                    self._loaded_model_params = {}
                    self._loaded_model_session_opts = set()
            # Preserve shared helper files (e.g. ForcedAligner / BS-RoFormer) if sibling variant is still installed
            sibling_keep: set[Path] = set()
            for other_id in ADDON_MAP:
                if other_id != aid and self.is_installed(other_id):
                    for op in self.addon_file_paths(other_id):
                        sibling_keep.add(op.resolve())
            for fp in self.addon_file_paths(aid):
                if fp.resolve() in sibling_keep:
                    continue
                fp.unlink(missing_ok=True)
                fp.with_suffix(fp.suffix + ".part").unlink(missing_ok=True)
            target_dir = self.addon_dir(aid)
            if target_dir.is_dir():
                for child in list(target_dir.iterdir()):
                    if child.is_dir() and not any(child.iterdir()):
                        shutil.rmtree(child, ignore_errors=True)
                if not any(target_dir.iterdir()):
                    shutil.rmtree(target_dir, ignore_errors=True)
            self.invalidate_status_cache()
        return self.get_status(force=True)

    def _prefers_static_server_mode(self, binary: Optional[Path]) -> bool:
        if self._static_server_mode is not None:
            return self._static_server_mode
        if binary is not None and probe_binary_version(binary) == AUDIOCPP_MAC_VERSION:
            return True
        return False

    def supports_ace_music_natural_duration(self) -> bool:
        """Return True when the active/installed audio.cpp supports ace_music natural_duration."""
        if "natural_duration" in self._loaded_model_params:
            return True
        binary = find_audiocpp_binary(self.base_dir, models_dir=self.models_root)
        if binary is not None and is_binary_at_least(probe_binary_version(binary), AUDIOCPP_MAC_VERSION):
            return True
        return False

    def _refresh_model_capabilities(self, model_id: str) -> Dict[str, Any]:
        """Inspect /v1/models?include_params=true&include_spec=true and cache active model schema."""
        self._loaded_model_params = {}
        self._loaded_model_session_opts = set()
        try:
            _, res = self._loopback_request(
                "/v1/models?include_params=true&include_spec=true",
                method="GET",
                timeout=3,
            )
            items = res.get("data") or []
            target = next((m for m in items if isinstance(m, dict) and m.get("id") == model_id), None)
            if isinstance(target, dict):
                params: Dict[str, Any] = {}
                for p in (target.get("params") or []):
                    if isinstance(p, dict) and p.get("name"):
                        params[str(p["name"])] = p
                spec = target.get("spec") if isinstance(target.get("spec"), dict) else {}
                opts = spec.get("options") if isinstance(spec.get("options"), dict) else {}
                sess_names = {
                    str(o["name"])
                    for o in (opts.get("session") or [])
                    if isinstance(o, dict) and o.get("name")
                }
                self._loaded_model_params = params
                self._loaded_model_session_opts = sess_names
                return target
        except Exception as exc:
            logger.debug("Failed to probe model capabilities for %s: %s", model_id, exc)
        return {}

    def _build_ace_music_spec_override(self, spec: Dict[str, Any], ver_tag: str) -> Optional[Path]:
        """Write a managed ace_music spec override derived from the server's own embedded spec."""
        if not isinstance(spec, dict) or not isinstance(spec.get("options"), dict):
            return None
        patched = json.loads(json.dumps(spec))
        req_opts = patched["options"].setdefault("request", [])
        sess_opts = patched["options"].setdefault("session", [])
        changed = False
        if not any(isinstance(x, dict) and x.get("name") == "natural_duration" for x in req_opts):
            req_opts.insert(
                1,
                {
                    "name": "natural_duration",
                    "type": "bool",
                    "description": "Keep the model's plan duration and generate until the music end token.",
                    "default": False,
                    "required": False,
                },
            )
            changed = True
        if not any(isinstance(x, dict) and x.get("name") == "decoder_implicit_gemm" for x in sess_opts):
            sess_opts.append(
                {
                    "name": "decoder_implicit_gemm",
                    "type": "bool",
                    "description": "Use implicit GEMM for GGML decoder convolutions on supported backends.",
                    "default": True,
                    "required": False,
                },
            )
            changed = True
        if not changed:
            return None
        safe_tag = re.sub(r"[^a-zA-Z0-9._-]+", "_", ver_tag or "unknown")
        spec_dir = self.work_dir / "model_specs"
        spec_dir.mkdir(parents=True, exist_ok=True)
        out_path = spec_dir / f"ace_music_{safe_tag}.json"
        out_path.write_text(json.dumps(patched, indent=2, ensure_ascii=False), encoding="utf-8")
        return out_path

    def _spawn_server_with_config(self, binary: Path, cfg: Dict[str, Any], *, timeout: float = 20.0) -> None:
        cfg_path = self._config_file()
        cfg_path.write_text(json.dumps(cfg, indent=2, ensure_ascii=False), encoding="utf-8")

        log_path = self._log_file()
        try:
            if log_path.is_file() and log_path.stat().st_size > MAX_LOG_BYTES:
                log_path.write_bytes(log_path.read_bytes()[-512 * 1024 :])
        except OSError:
            pass
        cli_args = [str(binary), "--config", str(cfg_path)]
        if not cfg.get("ui_management"):
            cli_args.append("--no-ui")
        log_fh = open(log_path, "ab")
        try:
            with self._lock:
                proc = subprocess.Popen(
                    cli_args,
                    cwd=str(binary.parent),
                    stdout=log_fh,
                    stderr=subprocess.STDOUT,
                    **_subprocess_kwargs(new_group=True),
                )
                self._proc = proc
                try:
                    self._pid_file().write_text(str(proc.pid), encoding="utf-8")
                except OSError:
                    pass
        finally:
            log_fh.close()

        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if proc.poll() is not None:
                tail = ""
                try:
                    tail = log_path.read_text(encoding="utf-8", errors="ignore")[-400:]
                except OSError:
                    pass
                raise RuntimeError(f"audio.cpp 扩展服务启动失败 (exit {proc.returncode}): {tail}")
            if self.is_running():
                return
            time.sleep(0.2)
        self.shutdown()
        raise RuntimeError("audio.cpp 扩展服务启动超时（20s）。")

    def _ensure_server_running_for_model(
        self,
        load_payload: Dict[str, Any],
        *,
        heavy: bool = True,
        timeout: int = 180,
    ) -> str:
        """Ensure the requested model is ready, using dynamic /v1/models/load when available or static restart on 97ec890."""
        # Both dynamic and static servers use the gen route for music models.
        if load_payload.get("task") == "music":
            load_payload = {**load_payload, "task": "gen"}
        model_id = str(load_payload["id"])
        sig = json.dumps(load_payload, sort_keys=True, ensure_ascii=False)
        binary = find_audiocpp_binary(self.base_dir, models_dir=self.models_root)

        if not self._prefers_static_server_mode(binary):
            try:
                self._ensure_server_running(heavy=heavy)
            except RuntimeError as exc:
                err_txt = str(exc)
                if "UI model management is not available" in err_txt or "DAUDIOCPP_BUILD_NATIVE_MODEL_MANAGER" in err_txt:
                    self._static_server_mode = True
                else:
                    raise
            else:
                if self._loaded_model_id == model_id and self._loaded_model_sig == sig:
                    return model_id
                try:
                    dyn_payload = {k: v for k, v in load_payload.items() if k != "_lora_sha256"}
                    self._loopback_request("/v1/models/load", payload=dyn_payload, method="POST", timeout=timeout)
                except RuntimeError as exc:
                    if "dynamic model management is disabled" in str(exc):
                        self._static_server_mode = True
                    else:
                        raise
                else:
                    self._loaded_model_id = model_id
                    self._loaded_model_sig = sig
                    self._refresh_model_capabilities(model_id)
                    self.invalidate_status_cache()
                    return model_id

        # Static single-model mode (official audio.cpp 97ec890 built without native model manager)
        if heavy:
            before_hook = self._before_start_hook
            if before_hook is not None:
                before_hook()
        with self._start_lock:
            self._static_server_mode = True
            if self.is_running() and self._loaded_model_id == model_id and self._loaded_model_sig == sig:
                return model_id
            binary = find_audiocpp_binary(self.base_dir, models_dir=self.models_root)
            if binary is None:
                raise RuntimeError(f"未找到 audiocpp_server {AUDIOCPP_VERSION}，请前往「引擎与设置」下载。")
            ver = probe_binary_version(binary)
            if not is_binary_at_least(ver, AUDIOCPP_VERSION):
                raise RuntimeError(
                    f"当前 audiocpp_server 版本为 {ver or '旧版'}，需要 {AUDIOCPP_VERSION} 及以上，请先在「引擎与设置」更新安装。"
                )

            dev_info = probe_devices(binary)
            self._backend_name = str(dev_info.get("backend") or "").strip().lower()
            entry = json.loads(json.dumps(load_payload))
            entry.pop("_lora_sha256", None)

            safe_tag = re.sub(r"[^a-zA-Z0-9._-]+", "_", ver or "unknown")
            cached_override = self.work_dir / "model_specs" / f"ace_music_{safe_tag}.json"
            if entry.get("family") == "ace_music" and cached_override.is_file():
                entry["model_spec_override"] = str(cached_override)

            cfg: Dict[str, Any] = {
                "host": "127.0.0.1",
                "port": self._port,
                "backend": dev_info["backend"],
                "device": dev_info["device"],
                "threads": min(8, max(4, os.cpu_count() or 4)),
                "ui": False,
                "lazy_load": True,
                "max_loaded_models": 1,
                "models": [entry],
            }
            self.shutdown()
            self._spawn_server_with_config(binary, cfg, timeout=20.0)
            model_info = self._refresh_model_capabilities(model_id)

            # One-time bootstrap: if the server's embedded ace_music spec omits natural_duration
            # or decoder_implicit_gemm (as in 97ec890), synthesize an override from its own spec.
            if (
                entry.get("family") == "ace_music"
                and not entry.get("model_spec_override")
                and isinstance(model_info.get("spec"), dict)
            ):
                ov_path = self._build_ace_music_spec_override(model_info["spec"], ver)
                if ov_path is not None:
                    entry["model_spec_override"] = str(ov_path)
                    cfg["models"] = [entry]
                    self.shutdown()
                    self._spawn_server_with_config(binary, cfg, timeout=20.0)
                    self._refresh_model_capabilities(model_id)

            self._loaded_model_id = model_id
            self._loaded_model_sig = sig
            self.invalidate_status_cache()
            return model_id

    def _ensure_server_running(self, *, heavy: bool = True) -> None:
        if heavy:
            before_hook = self._before_start_hook
            if before_hook is not None:
                before_hook()
        with self._start_lock:
            if self.is_running():
                return
            binary = find_audiocpp_binary(self.base_dir, models_dir=self.models_root)
            if binary is None:
                raise RuntimeError(f"未找到 audiocpp_server {AUDIOCPP_VERSION}，请前往「引擎与设置」下载。")
            ver = probe_binary_version(binary)
            if not is_binary_at_least(ver, AUDIOCPP_VERSION):
                raise RuntimeError(
                    f"当前 audiocpp_server 版本为 {ver or '旧版'}，需要 {AUDIOCPP_VERSION} 及以上，请先在「引擎与设置」更新安装。"
                )

            dev_info = probe_devices(binary)
            self._backend_name = str(dev_info.get("backend") or "").strip().lower()
            cfg = {
                "host": "127.0.0.1",
                "port": self._port,
                "backend": dev_info["backend"],
                "device": dev_info["device"],
                "threads": min(8, max(4, os.cpu_count() or 4)),
                "ui": False,
                "ui_management": True,
                "max_loaded_models": 1,
                "models": [],
            }
            self._spawn_server_with_config(binary, cfg, timeout=20.0)
            self._loaded_model_id = ""
            self._loaded_model_sig = ""
            self._loaded_model_params = {}
            self._loaded_model_session_opts = set()
            self._loaded_seed_vc_route = ""
            self.invalidate_status_cache()

    @staticmethod
    def _lora_session_options(
        prefix: str,
        lora_path: Optional[str],
        lora_scale: float = 1.0,
    ) -> Optional[Dict[str, Any]]:
        """Build exact `<family>.lora` & `<family>.lora_scale` session options when a LoRA path is supplied."""
        clean = str(lora_path).strip() if lora_path is not None else ""
        if not clean:
            return None
        scale = float(1.0 if lora_scale is None else lora_scale)
        if not math.isfinite(scale):
            raise ValueError(f"{prefix}.lora_scale must be finite, got {lora_scale!r}.")
        return {
            f"{prefix}.lora": clean,
            f"{prefix}.lora_scale": round(scale, 4),
        }

    def _ensure_addon_loaded(
        self,
        addon_id: str,
        *,
        lora_info: Optional[Dict[str, Any]] = None,
        flash_lora_info: Optional[Dict[str, Any]] = None,
        long_song: bool = False,
        mode: str = "offline",
        task_override: Optional[str] = None,
        session_options_override: Optional[Dict[str, Any]] = None,
    ) -> str:
        spec = ADDON_MAP[addon_id]
        if not self.is_installed(addon_id):
            raise RuntimeError(f"尚未安装 {spec['label_zh']}，请前往「引擎与设置 → 引擎与模型」下载安装。")
        model_id = spec["server_model_id"]

        files = self.addon_file_paths(addon_id)
        if addon_id in ("fish_s2_pro", "fish_s2_pro_bf16"):
            eff_mode = "streaming"
        elif addon_id in FLASH_ADDON_IDS or addon_id == "voxcpm2":
            eff_mode = mode if mode in ("offline", "streaming") else "offline"
        else:
            eff_mode = "offline"
        load_payload: Dict[str, Any] = {
            "id": model_id,
            "path": str(files[0].resolve()),
            "family": spec["family"],
            "task": (task_override or spec["task"]),
            "mode": eff_mode,
        }
        if addon_id in ASR_MODEL_IDS and len(files) >= 2:
            load_payload["session_options"] = {
                "qwen3_asr.forced_aligner_path": str(files[1].resolve()),
            }
        elif addon_id == "cosyvoice3_vc":
            backend_name = self._resolved_backend_name()
            load_payload["session_options"] = {
                "cosyvoice3.mem_saver": should_use_mem_saver(addon_id, backend_name),
            }
        elif addon_id in ("yingmusic_singer_plus", "yingmusic_singer_plus_f32"):
            espeak_lib, espeak_data = _resolve_espeak_ng_paths()
            if espeak_lib and espeak_data:
                load_payload["session_options"] = {
                    "yingmusic_singer_plus.espeak_library_path": espeak_lib,
                    "yingmusic_singer_plus.espeak_data_path": espeak_data,
                }
        elif addon_id in ("stable_audio_medium_f16", "stable_audio_small_music_f16", "stable_audio_small_sfx_f16"):
            backend_name = self._resolved_backend_name()
            load_payload["session_options"] = {
                "stable_audio.weight_type": "native",
                "stable_audio.mem_saver": should_use_mem_saver(addon_id, backend_name),
            }
        elif addon_id == "mel_band_roformer":
            load_payload["session_options"] = {
                "mel_band_roformer.weight_type": "native",
                "mel_band_roformer.num_overlap": 4,
            }
        elif addon_id in ("fish_s2_pro", "fish_s2_pro_bf16"):
            load_payload["session_options"] = {
                "fish_audio.mem_saver": True,
                "fish_audio.codec_window_frames": 32,
            }
        elif addon_id == "voxcpm2":
            load_payload["session_options"] = {
                "voxcpm2.mem_saver": True,
            }
        elif addon_id == "soulx_singer_svs":
            load_payload["session_options"] = {
                "soulx_singer.weight_type": "native",
                "soulx_singer.attention": "auto",
            }
        elif addon_id == "seed_vc":
            load_payload["session_options"] = {
                "seed_vc.weight_type": "native",
            }
        elif addon_id in MUSCRIPTOR_MODEL_IDS:
            load_payload["session_options"] = {
                "muscriptor.perf_mode": "flash_attention",
                "muscriptor.weight_type": "native",
            }
        elif addon_id in ACE_STEP_ADDON_IDS:
            backend_name = self._resolved_backend_name()
            load_payload["load_options"] = {
                "ace_step.dit_model_path": ACE_STEP_DIT_MODEL_PATHS[addon_id],
            }
            sess_opts: Dict[str, Any] = {
                "ace_step.mem_saver": should_use_mem_saver(addon_id, backend_name, long_song=long_song),
            }
            if lora_info and lora_info.get("path"):
                sess_opts["ace_step.lora"] = str(lora_info["path"])
                sess_opts["ace_step.lora_scale"] = float(lora_info.get("scale", 1.0))
                if lora_info.get("sha256"):
                    load_payload["_lora_sha256"] = str(lora_info["sha256"])
            load_payload["session_options"] = sess_opts
        elif addon_id in FLASH_ADDON_IDS:
            backend_name = self._resolved_backend_name()
            mem_saver = should_use_mem_saver(addon_id, backend_name)
            binary = find_audiocpp_binary(self.base_dir, models_dir=self.models_root)
            bin_ver = probe_binary_version(binary) if binary is not None else ""
            is_vae_naming = "sonora" in bin_ver or "f259fede" in bin_ver
            streaming = mode == "streaming"
            if flash_lora_info and flash_lora_info.get("path") and not is_vae_naming:
                raise RuntimeError(
                    "当前 audio.cpp 版本不支持 ACE Music Flash LM LoRA，请先在「引擎与设置」更新 audio.cpp 运行时。"
                )
            if is_vae_naming:
                opts: Dict[str, Any] = {
                    "mem_saver": mem_saver,
                    "vae_implicit_gemm": True,
                }
                # audio.cpp 的 stage_release 与 streaming 模式不兼容（官方 v21 spec 限制）。
                if not streaming:
                    opts["stage_release"] = True
                if not mem_saver:
                    opts["vae_tile_frames"] = 128
                if flash_lora_info and flash_lora_info.get("path"):
                    opts["lora"] = str(flash_lora_info["path"])
                    opts["lora_scale"] = float(flash_lora_info.get("scale", 1.0))
                if binary is not None:
                    bundled_spec = binary.parent / "model_specs" / "ace_music.json"
                    if bundled_spec.is_file():
                        load_payload["model_spec_override"] = str(bundled_spec.resolve())
            else:
                opts = {
                    "ace_music.mem_saver": mem_saver,
                }
                if not mem_saver:
                    opts["ace_music.decoder_tile_frames"] = 128
                if binary is not None and is_binary_at_least(bin_ver, AUDIOCPP_MAC_VERSION):
                    opts["ace_music.decoder_implicit_gemm"] = True
            load_payload["session_options"] = opts
        elif addon_id == "heartmula":
            backend_name = self._resolved_backend_name()
            load_payload["session_options"] = {
                "heartmula.mem_saver": should_use_mem_saver(addon_id, backend_name),
            }
        elif addon_id == "sheetsage2":
            load_payload["session_options"] = {
                "sheetsage2.attention_tile_rows": 1024,
            }
        elif addon_id == "yue2":
            backend_name = self._resolved_backend_name()
            load_payload["session_options"] = {
                "yue2.model_gguf": "yue2-3b-q8_0.gguf",
                "yue2.vae_gguf": "yue2-vae-f16.gguf",
                "yue2.mem_saver": should_use_mem_saver(addon_id, backend_name),
            }

        if session_options_override:
            merged_sess = dict(load_payload.get("session_options") or {})
            merged_sess.update(session_options_override)
            load_payload["session_options"] = merged_sess

        return self._ensure_server_running_for_model(
            load_payload,
            heavy=addon_id not in LIGHTWEIGHT_ADDON_IDS,
            timeout=180,
        )

    def find_qwen3_forced_aligner_path(self) -> Optional[Path]:
        for aid in ASR_MODEL_IDS:
            files = self.addon_file_paths(aid)
            if len(files) >= 2 and files[1].is_file() and files[1].stat().st_size > 0:
                return files[1]
        return None

    def is_qwen3_forced_aligner_installed(self) -> bool:
        return self.find_qwen3_forced_aligner_path() is not None

    def _ensure_qwen3_aligner_loaded(self) -> str:
        aligner_path = self.find_qwen3_forced_aligner_path()
        if aligner_path is None:
            raise RuntimeError("尚未安装 Qwen3-ForcedAligner（随 Qwen3-ASR 附带），请前往「引擎与设置 → 引擎与模型」下载安装。")
        model_id = "addon-qwen3-forced-aligner"
        load_payload = {
            "id": model_id,
            "path": str(aligner_path.resolve()),
            "family": "qwen3_forced_aligner",
            "task": "align",
            "mode": "offline",
        }
        return self._ensure_server_running_for_model(load_payload, heavy=False, timeout=120)

    def _ensure_bs_roformer_loaded(self) -> str:
        bs_path = self.addon_file_paths("soulx_singer_svc")[1]
        if not bs_path.is_file() or bs_path.stat().st_size <= 0:
            raise RuntimeError("尚未安装 BS-RoFormer 伴奏分离模型（随 SoulX-Singer / YingMusic-Singer+ 附带），请前往「引擎与设置」下载安装。")
        model_id = "addon-bs-roformer"
        load_payload = {
            "id": model_id,
            "path": str(bs_path.resolve()),
            "family": "bs_roformer",
            "task": "sep",
            "mode": "offline",
        }
        return self._ensure_server_running_for_model(load_payload, heavy=False, timeout=120)

    def generate_song_ace_step(
        self,
        *,
        lyrics: str,
        style_prompt: str,
        duration_sec: float = 60.0,
        language: Optional[str] = "",
        bpm: Optional[int] = None,
        keyscale: Optional[str] = None,
        timesignature: Optional[str] = None,
        negative_prompt: Optional[str] = None,
        seed: Optional[int] = None,
        reference_audio_path: Optional[Path] = None,
        route: str = "text2music",
        source_song_path: Optional[Path] = None,
        cover_strength: float = 0.85,
        repainting_start: Optional[float] = None,
        repainting_end: Optional[float] = None,
        repaint_mode: Optional[str] = None,
        repaint_strength: Optional[float] = None,
        instrumental: bool = False,
        track_name: Optional[str] = None,
        complete_track_classes: Optional[Any] = None,
        retake_seed: Optional[int] = None,
        retake_variance: Optional[float] = None,
        audio_codes: Optional[str] = None,
        num_inference_steps: Optional[int] = None,
        guidance_scale: Optional[float] = None,
        sampler_mode: Optional[str] = None,
        shift: Optional[float] = None,
        enable_thinking: Optional[bool] = None,
        lm_temperature: Optional[float] = None,
        lm_guidance_scale: Optional[float] = None,
        lm_top_k: Optional[int] = None,
        lm_top_p: Optional[float] = None,
        lm_repetition_penalty: Optional[float] = None,
        cover_noise_strength: Optional[float] = None,
        lora_path: Optional[str] = None,
        lora_scale: Optional[float] = None,
        addon_id: str = "ace_step",
        timeout: Optional[int] = None,
    ) -> Tuple[bytes, int]:
        eff_route = (route or "text2music").strip().lower()
        if eff_route not in ACE_STEP_ROUTES:
            raise ValueError(
                f"ACE-Step 1.5 不支持的路由：{eff_route}（支持 {', '.join(sorted(ACE_STEP_ROUTES))}）。"
            )
        clean_audio_codes = (audio_codes or "").strip()
        if eff_route in ("cover", "cover-nofsq", "repaint", "extract", "lego") and source_song_path is None and not clean_audio_codes:
            raise ValueError(f"ACE-Step {eff_route} 路由需要提供原曲音频（source_song_url）。")
        if eff_route == "repaint":
            if repainting_start is None or repainting_end is None:
                raise ValueError("局部重绘（repaint）需要指定起止时间（repainting_start / repainting_end）。")
            if float(repainting_start) < 0.0 or float(repainting_end) <= float(repainting_start):
                raise ValueError("局部重绘起止时间无效：结束时间必须大于开始时间。")
        elif eff_route == "lego" and repainting_start is not None and repainting_end is not None:
            if float(repainting_start) < 0.0 or float(repainting_end) <= float(repainting_start):
                raise ValueError("ACE-Step lego 区间无效：结束时间必须大于开始时间。")
        ts_raw = (timesignature or "").strip()
        if ts_raw and ts_raw.lower() != "auto" and ts_raw not in ("2", "3", "4", "6"):
            raise ValueError(
                "ACE-Step 拍号仅支持 2/3/4/6（2/4、3/4、4/4、6/8）或留空自动。"
            )

        eff_addon = addon_id if addon_id in ACE_STEP_ADDON_IDS else "ace_step"
        is_turbo = eff_addon in ACE_STEP_TURBO_IDS
        variant_label = (
            "ACE-Step 1.5 XL Turbo"
            if eff_addon == "ace_step_xl_turbo_q8dit"
            else (
                "ACE-Step 1.5 XL SFT"
                if eff_addon == "ace_step_xl_sft_q8dit"
                else ("ACE-Step 1.5 Base" if eff_addon == "ace_step_base_q8" else "ACE-Step 1.5")
            )
        )
        lora_info: Optional[Dict[str, Any]] = None
        if lora_path and str(lora_path).strip():
            from lora_utils import validate_ace_step_lora

            lora_info = validate_ace_step_lora(
                str(lora_path).strip(),
                scale=1.0 if lora_scale is None else float(lora_scale),
                target_dit=ACE_STEP_DIT_MODEL_PATHS[eff_addon],
            )
        with self._infer_lock:
            self.reset_task_cancel()
            self._set_task_state(
                active=True,
                task_type="song",
                model_id=eff_addon,
                step=1,
                total_steps=3,
                percent=18,
                stage=f"1/3 · 加载 {variant_label} 并准备编曲参数…",
            )
            try:
                if self.is_task_cancelled():
                    raise RuntimeError("TASK_CANCELLED")
                long_song = float(duration_sec) > 360
                model_id = self._ensure_addon_loaded(
                    eff_addon, lora_info=lora_info, long_song=long_song
                )
                lang_val = (language or "").strip()
                raw_dur = float(duration_sec)
                eff_dur: float = -1.0 if raw_dur <= 0 else round(max(10.0, min(600.0, raw_dur)), 2)
                eff_prompt = style_prompt.strip()
                eff_lyrics = lyrics.strip()
                if instrumental:
                    eff_lyrics = "[Instrumental]"
                    if "instrumental" not in eff_prompt.lower() and "纯音乐" not in eff_prompt:
                        eff_prompt = f"{eff_prompt}, instrumental, no vocals".strip(", ")
                # Official audio.cpp ace_step.json request contract:
                # - turbo checkpoints cap num_inference_steps at 8 and ignore diffusion guidance_scale (1.0)
                # - non-turbo (base, xl-sft) take full CFG (default 7.0) and higher denoising steps (default 32, up to 60)
                if is_turbo:
                    eff_steps = max(4, min(8, int(num_inference_steps if num_inference_steps is not None else 8)))
                    eff_guidance = 1.0
                else:
                    eff_steps = max(8, min(60, int(num_inference_steps if num_inference_steps is not None else 32)))
                    eff_guidance = round(max(1.0, min(15.0, float(guidance_scale if guidance_scale is not None else 7.0))), 2)
                options: Dict[str, Any] = {
                    "route": eff_route,
                    "lyrics": eff_lyrics,
                    "num_inference_steps": eff_steps,
                    "guidance_scale": eff_guidance,
                }
                if sampler_mode and sampler_mode.strip().lower() in ("euler", "heun"):
                    options["sampler_mode"] = sampler_mode.strip().lower()
                if shift is not None:
                    options["shift"] = round(max(1.0, min(5.0, float(shift))), 2)
                elif not is_turbo:
                    options["shift"] = 3.0
                if enable_thinking is not None:
                    options["enable_thinking"] = bool(enable_thinking)
                if lm_temperature is not None:
                    options["lm_temperature"] = round(max(0.3, min(1.5, float(lm_temperature))), 2)
                if lm_guidance_scale is not None:
                    options["lm_guidance_scale"] = round(max(1.0, min(4.0, float(lm_guidance_scale))), 2)
                if lm_top_k is not None:
                    options["lm_top_k"] = max(0, min(500, int(lm_top_k)))
                if lm_top_p is not None:
                    options["lm_top_p"] = round(max(0.1, min(1.0, float(lm_top_p))), 2)
                if lm_repetition_penalty is not None:
                    options["lm_repetition_penalty"] = round(max(0.8, min(1.5, float(lm_repetition_penalty))), 2)
                if eff_route in ("text2music", "complete"):
                    options["duration_sec"] = eff_dur
                if lang_val and lang_val.lower() != "auto" and not instrumental:
                    options["language"] = lang_val
                if bpm is not None:
                    options["bpm"] = int(bpm)
                if keyscale and keyscale.strip() and keyscale.strip().lower() != "auto":
                    options["keyscale"] = keyscale.strip()
                ts_val = (timesignature or "").strip()
                if ts_val and ts_val.lower() != "auto":
                    if ts_val not in ("2", "3", "4", "6"):
                        raise ValueError(
                            "ACE-Step 拍号仅支持 2/3/4/6（2/4、3/4、4/4、6/8）或留空自动。"
                        )
                    options["timesignature"] = ts_val
                neg_val = (negative_prompt or "").strip()
                if neg_val:
                    options["negative_prompt"] = neg_val
                if seed is not None:
                    options["seed"] = int(seed)
                if track_name is not None and str(track_name).strip():
                    options["track_name"] = str(track_name).strip()
                if complete_track_classes is not None:
                    if isinstance(complete_track_classes, (list, tuple)):
                        cleaned_classes = [str(c).strip() for c in complete_track_classes if str(c).strip()]
                        if cleaned_classes:
                            options["complete_track_classes"] = json.dumps(cleaned_classes, ensure_ascii=False)
                    elif isinstance(complete_track_classes, str) and complete_track_classes.strip():
                        options["complete_track_classes"] = complete_track_classes.strip()
                if retake_seed is not None and int(retake_seed) >= -1:
                    options["retake_seed"] = int(retake_seed)
                if retake_variance is not None:
                    options["retake_variance"] = round(max(0.0, min(1.0, float(retake_variance))), 3)
                if clean_audio_codes:
                    options["audio_codes"] = clean_audio_codes
                if eff_route in ("cover", "cover-nofsq"):
                    options["audio_cover_strength"] = max(0.0, min(1.0, float(cover_strength)))
                    if cover_noise_strength is not None:
                        options["cover_noise_strength"] = round(
                            max(0.0, min(1.0, float(cover_noise_strength))), 3
                        )
                elif eff_route == "repaint":
                    options["repainting_start"] = round(float(repainting_start), 3)
                    options["repainting_end"] = round(float(repainting_end), 3)
                    rm = (repaint_mode or "balanced").strip().lower()
                    if rm in ("balanced", "conservative", "aggressive"):
                        options["repaint_mode"] = rm
                    if repaint_strength is not None:
                        options["repaint_strength"] = max(0.0, min(1.0, float(repaint_strength)))
                elif eff_route == "lego" and repainting_start is not None and repainting_end is not None:
                    options["repainting_start"] = round(float(repainting_start), 3)
                    options["repainting_end"] = round(float(repainting_end), 3)
                if reference_audio_path is not None and not instrumental:
                    options["reference_audio"] = str(Path(reference_audio_path).resolve())
                    # CRITICAL (#258): prevent planner from rewriting into instrumental when timbre reference is set
                    options["use_cot_caption"] = False

                req_obj: Dict[str, Any] = {
                    "text": eff_prompt,
                    "options": options,
                }
                if source_song_path is not None and eff_route in ("cover", "cover-nofsq", "repaint", "extract", "lego", "complete"):
                    req_obj["audio"] = str(Path(source_song_path).resolve())

                self._set_task_state(
                    active=True,
                    task_type="song",
                    model_id=eff_addon,
                    step=2,
                    total_steps=3,
                    percent=58,
                    stage=(
                        "2/3 · 正在编曲并合成 48kHz 立体声人声歌曲…"
                        if is_turbo
                        else f"2/3 · {variant_label} CFG 精绘中（{eff_steps} 步 · 请稍候）…"
                    ),
                )
                if self.is_task_cancelled():
                    raise RuntimeError("TASK_CANCELLED")
                if timeout is None:
                    timeout = max(900, int(max(0, eff_dur) * (3 if is_turbo else 6)))
                payload = {"model": model_id, "request": req_obj}
                try:
                    _, res = self._loopback_request("/v1/tasks/run", payload=payload, method="POST", timeout=timeout)
                except Exception as exc:
                    if self.is_task_cancelled():
                        raise RuntimeError("TASK_CANCELLED") from exc
                    raise
                if self.is_task_cancelled():
                    raise RuntimeError("TASK_CANCELLED")
                self._set_task_state(
                    active=True,
                    task_type="song",
                    model_id=eff_addon,
                    step=3,
                    total_steps=3,
                    percent=94,
                    stage="3/3 · 正在导出立体声歌曲母带…",
                )
                wav_bytes = self._extract_wav_bytes(res, "ACE-Step 1.5")
                return wav_bytes, int(res.get("sample_rate") or 48000)
            finally:
                self._clear_task_state()

    def generate_song_heartmula(
        self,
        *,
        lyrics: str,
        tags: str,
        duration_sec: float = 60.0,
        seed: Optional[int] = None,
        infinite_mode: bool = False,
        temperature: float = 1.0,
        guidance_scale: float = 1.5,
        num_inference_steps: int = 10,
        top_k: int = 50,
        timeout: int = 900,
    ) -> Tuple[bytes, int]:
        lyr = (lyrics or "").strip()
        tg = (tags or "").strip()
        if not lyr or not tg:
            raise ValueError("HeartMuLa requires both non-empty lyrics and style tags.")
        dur_val = round(max(10.0, min(360.0, float(duration_sec))), 2)
        eff_infinite = bool(infinite_mode or dur_val > 240.0)
        eff_temp = max(0.5, min(1.5, float(temperature)))
        with self._infer_lock:
            self.reset_task_cancel()
            self._set_task_state(
                active=True,
                task_type="song",
                model_id="heartmula",
                step=1,
                total_steps=3,
                percent=20,
                stage="1/3 · 加载 HeartMuLa 3B 模型…",
            )
            try:
                model_id = self._ensure_addon_loaded("heartmula")
                options: Dict[str, Any] = {
                    "lyrics": lyr,
                    "tags": tg,
                    "duration_sec": dur_val,
                    "temperature": round(eff_temp, 2),
                    "top_k": max(10, min(100, int(top_k or 50))),
                    "guidance_scale": round(max(1.0, min(4.0, float(guidance_scale))), 2),
                    "num_inference_steps": max(4, min(24, int(num_inference_steps or 10))),
                    "infinite_mode": eff_infinite,
                }
                if seed is not None:
                    options["seed"] = int(seed)
                self._set_task_state(
                    active=True,
                    task_type="song",
                    model_id="heartmula",
                    step=2,
                    total_steps=3,
                    percent=60,
                    stage="2/3 · 正在编写旋律与人声歌曲…",
                )
                # Note (#258): HeartMuLa rejects requests carrying an `artifacts` key
                payload = {"model": model_id, "request": {"options": options}}
                res = self._run_task_cancellable(payload, timeout=timeout)
                self._set_task_state(
                    active=True,
                    task_type="song",
                    model_id="heartmula",
                    step=3,
                    total_steps=3,
                    percent=94,
                    stage="3/3 · 正在导出 48kHz 立体声成品…",
                )
                wav_bytes = self._extract_wav_bytes(res, "HeartMuLa 3B")
                return wav_bytes, int(res.get("sample_rate") or 48000)
            finally:
                self._clear_task_state()
                self._finish_task_cancel()

    def generate_song_ace_music(
        self,
        *,
        lyrics: str,
        style_prompt: str,
        duration_sec: float = 60.0,
        fallback_duration_sec: Optional[float] = None,
        language: str = "auto",
        instrumental: bool = False,
        generate_score: bool = False,
        loop_depth: int = 2,
        num_inference_steps: int = 15,
        sampler_mode: str = "ab3",
        seed: Optional[int] = None,
        lora_path: Optional[str] = None,
        lora_scale: float = 1.0,
        addon_id: str = "ace_music",
        model_id: Optional[str] = None,
        out_meta: Optional[Dict[str, Any]] = None,
        on_audio_chunk: Optional[Callable[[bytes, float], None]] = None,
        timeout: int = 900,
    ) -> Tuple[bytes, int]:
        """Generate 48kHz stereo song or instrumental via ACE Music V1 Flash."""
        req_addon = model_id if (model_id and model_id in FLASH_ADDON_IDS) else addon_id
        eff_addon = req_addon if req_addon in FLASH_ADDON_IDS else "ace_music"
        cap = (style_prompt or "").strip()
        lyr = "" if instrumental else (lyrics or "").strip()
        if not cap:
            raise ValueError("请填写曲风描述。")
        if not instrumental and not lyr:
            raise ValueError("请填写歌词（或开启纯音乐模式）。")
        if len(cap) + len(lyr or "[Instrumental]") > 4096:
            raise ValueError("ACE Music 曲风描述与歌词合计不能超过 4096 字符。")
        sampler_choice = (sampler_mode or "").strip().lower()
        if sampler_choice not in ("", "euler", "ab3"):
            raise ValueError(f"ACE Music 不支持 sampler_mode={sampler_mode}（仅支持 euler/ab3）。")
        flash_lora: Optional[Dict[str, Any]] = None
        if (lora_path or "").strip():
            from lora_utils import validate_ace_music_lm_lora

            flash_lora = validate_ace_music_lm_lora(
                lora_path,
                scale=lora_scale if lora_scale is not None else 1.0,
                models_root=self.models_root,
            )
        with self._infer_lock:
            self.reset_task_cancel()
            self._set_task_state(
                active=True,
                task_type="song",
                model_id=eff_addon,
                step=1,
                total_steps=3,
                percent=20,
                stage="1/3 · 加载 ACE Music V1 Flash 模型…",
            )
            try:
                if self.is_task_cancelled():
                    raise RuntimeError("TASK_CANCELLED")
                model_id = self._ensure_addon_loaded(
                    eff_addon,
                    flash_lora_info=flash_lora,
                    mode="streaming" if on_audio_chunk is not None else "offline",
                )
                use_natural_duration = (
                    duration_sec <= 0 and self.supports_ace_music_natural_duration()
                )
                options: Dict[str, Any] = {
                    "lyrics": lyr,
                    "language": "zxx" if instrumental else ((language or "").strip() or "auto"),
                    "generate_score": bool(generate_score),
                    "loop_depth": max(1, min(3, int(loop_depth or 2))),
                    "num_inference_steps": max(1, min(60, int(num_inference_steps or 15))),
                    "sampler_mode": "euler" if (sampler_mode or "").strip().lower() == "euler" else "ab3",
                }
                if use_natural_duration:
                    options["natural_duration"] = True
                else:
                    if duration_sec > 0:
                        target_dur = float(duration_sec)
                    elif (
                        fallback_duration_sec is not None
                        and math.isfinite(float(fallback_duration_sec))
                        and float(fallback_duration_sec) > 0
                    ):
                        target_dur = float(fallback_duration_sec)
                    else:
                        target_dur = 45.0 if instrumental else 90.0
                    options["duration_sec"] = round(
                        max(1.0, min(600.0, target_dur)),
                        2,
                    )
                if seed is not None:
                    options["seed"] = int(seed)
                self._set_task_state(
                    active=True,
                    task_type="song",
                    model_id=eff_addon,
                    step=2,
                    total_steps=3,
                    percent=62,
                    stage="2/3 · 正在谱曲并合成 48kHz 立体声…",
                )
                if self.is_task_cancelled():
                    raise RuntimeError("TASK_CANCELLED")
                streaming = on_audio_chunk is not None
                if duration_sec > 0:
                    est_seconds = float(duration_sec)
                elif use_natural_duration:
                    est_seconds = 600.0
                else:
                    est_seconds = float(fallback_duration_sec or 90.0)
                request_timeout = max(float(timeout or 900), min(7200.0, est_seconds * 8.0))
                if streaming:
                    options["stream_frames_per_event"] = 256
                    options["stream_chunk_policy"] = "grow"
                    payload = {
                        "model": model_id,
                        "stream_format": "sse",
                        "request": {
                            "text": cap,
                            "options": options,
                        },
                    }
                    _, res = self._loopback_task_stream(
                        payload,
                        timeout=request_timeout,
                        on_audio_chunk=on_audio_chunk,
                    )
                else:
                    payload = {
                        "model": model_id,
                        "request": {
                            "text": cap,
                            "options": options,
                        },
                    }
                    try:
                        _, res = self._loopback_request(
                            "/v1/tasks/run", payload=payload, method="POST", timeout=request_timeout
                        )
                    except Exception as exc:
                        if self.is_task_cancelled():
                            raise RuntimeError("TASK_CANCELLED") from exc
                        raise
                if self.is_task_cancelled():
                    raise RuntimeError("TASK_CANCELLED")
                self._set_task_state(
                    active=True,
                    task_type="song",
                    model_id=eff_addon,
                    step=3,
                    total_steps=3,
                    percent=94,
                    stage="3/3 · 正在导出 48kHz 立体声成品…",
                )
                wav_bytes = self._extract_wav_bytes(res, "ACE Music V1 Flash")
                if out_meta is not None:
                    abc_text, _, _ = self._extract_abc_artifact(res)
                    if abc_text:
                        out_meta["abc_score"] = abc_text
                return wav_bytes, int(res.get("sample_rate") or 48000)
            finally:
                self._clear_task_state()
                self._finish_task_cancel()

    def transcribe_score_sheetsage2(
        self,
        *,
        audio_path: Path,
        max_tokens: Optional[int] = None,
        timeout: int = 420,
    ) -> Dict[str, Any]:
        """Transcribe an audio file into an editable ABC notation score via SheetSage2 (FP32 orig)."""
        with self._infer_lock:
            self.reset_task_cancel()
            self._set_task_state(
                active=True,
                task_type="score",
                model_id="sheetsage2",
                step=1,
                total_steps=3,
                percent=20,
                stage="1/3 · 加载 SheetSage2 扒谱模型…",
            )
            try:
                model_id = self._ensure_addon_loaded("sheetsage2")
                if self.is_task_cancelled():
                    raise RuntimeError("TASK_CANCELLED")
                options: Dict[str, Any] = {}
                if max_tokens is not None and int(max_tokens) >= 1:
                    options["max_tokens"] = int(max_tokens)
                self._set_task_state(
                    active=True,
                    task_type="score",
                    model_id="sheetsage2",
                    step=2,
                    total_steps=3,
                    percent=60,
                    stage="2/3 · 正在分析旋律、和弦与段落结构…",
                )
                req_obj: Dict[str, Any] = {"audio": str(Path(audio_path).resolve())}
                if options:
                    req_obj["options"] = options
                _, res = self._loopback_request(
                    "/v1/tasks/run",
                    payload={"model": model_id, "request": req_obj},
                    method="POST",
                    timeout=timeout,
                )
                if self.is_task_cancelled():
                    raise RuntimeError("TASK_CANCELLED")
                self._set_task_state(
                    active=True,
                    task_type="score",
                    model_id="sheetsage2",
                    step=3,
                    total_steps=3,
                    percent=94,
                    stage="3/3 · 正在解析 ABC 乐谱…",
                )
                abc_text, artifact_id, meta = self._extract_abc_artifact(res)
                if not abc_text:
                    raise RuntimeError(f"SheetSage2 未返回有效的 ABC 乐谱产物：{str(res)[:240]}")
                return {
                    "abc": abc_text,
                    "artifact_id": artifact_id,
                    "meta": meta,
                }
            finally:
                self._clear_task_state()

    def generate_song_yue2(
        self,
        *,
        style: str,
        lyrics: str = "",
        abc: str = "",
        cot: Optional[str] = "full",
        stop_after: Optional[str] = "audio",
        semantic_prefix: Optional[Any] = None,
        export_semantic: bool = False,
        seed: Optional[int] = None,
        num_inference_steps: Optional[int] = None,
        guidance_scale: Optional[float] = None,
        lyrics_guidance_scale: Optional[float] = None,
        ar_lora: Optional[str] = None,
        ar_lora_scale: float = 1.0,
        nar_lora: Optional[str] = None,
        nar_lora_scale: float = 1.0,
        ar_lora_path: Optional[str] = None,
        nar_lora_path: Optional[str] = None,
        timeout: int = 900,
    ) -> Dict[str, Any]:
        """Generate ABC score, semantic tokens, and/or 48kHz stereo song/instrumental via YuE2 3B."""
        eff_style = (style or "").strip()
        if not eff_style:
            raise ValueError("YuE2 需要填写曲风/乐器描述（style）。")
        eff_lyrics = (lyrics or "").strip()
        if len(eff_style) + len(eff_lyrics) > 4096:
            raise ValueError("YuE2 曲风描述（含 BPM/调性/拍号）与歌词合计不能超过 4096 字符。")
        eff_cot = (cot or "full").strip().lower()
        if eff_cot not in ("off", "melody", "full"):
            eff_cot = "full"
        eff_stop = (stop_after or "audio").strip().lower()
        if eff_stop not in ("abc", "semantic", "audio"):
            eff_stop = "audio"
        eff_abc = (abc or "").strip()
        if eff_abc and eff_cot == "off":
            eff_cot = "full"

        eff_semantic_prefix: Optional[str] = None
        if semantic_prefix is not None:
            if isinstance(semantic_prefix, (list, tuple)):
                parsed_ints = [int(v) for v in semantic_prefix]
                if parsed_ints:
                    eff_semantic_prefix = json.dumps(parsed_ints, separators=(",", ":"))
            elif isinstance(semantic_prefix, str):
                stripped = semantic_prefix.strip()
                if stripped:
                    parsed_arr = json.loads(stripped)
                    if not isinstance(parsed_arr, list):
                        raise ValueError("YuE2 semantic_prefix 必须是整数 JSON 数组。")
                    eff_semantic_prefix = json.dumps([int(v) for v in parsed_arr], separators=(",", ":"))
            else:
                raise ValueError(f"Unsupported type for YuE2 semantic_prefix: {type(semantic_prefix).__name__}")

        sess_override: Dict[str, Any] = {}
        eff_ar_lora = str(ar_lora if ar_lora is not None else (ar_lora_path or "")).strip()
        eff_nar_lora = str(nar_lora if nar_lora is not None else (nar_lora_path or "")).strip()
        if eff_ar_lora:
            ar_scale = float(1.0 if ar_lora_scale is None else ar_lora_scale)
            if not math.isfinite(ar_scale):
                raise ValueError(f"yue2.ar_lora_scale must be finite, got {ar_lora_scale!r}.")
            sess_override["yue2.ar_lora"] = eff_ar_lora
            sess_override["yue2.ar_lora_scale"] = round(ar_scale, 4)
        if eff_nar_lora:
            nar_scale = float(1.0 if nar_lora_scale is None else nar_lora_scale)
            if not math.isfinite(nar_scale):
                raise ValueError(f"yue2.nar_lora_scale must be finite, got {nar_lora_scale!r}.")
            sess_override["yue2.nar_lora"] = eff_nar_lora
            sess_override["yue2.nar_lora_scale"] = round(nar_scale, 4)

        with self._infer_lock:
            self.reset_task_cancel()
            self._set_task_state(
                active=True,
                task_type="song",
                model_id="yue2",
                step=1,
                total_steps=3,
                percent=18,
                stage="1/3 · 加载 YuE2 3B 乐谱写歌模型…",
            )
            try:
                if sess_override:
                    model_id = self._ensure_addon_loaded("yue2", session_options_override=sess_override)
                else:
                    model_id = self._ensure_addon_loaded("yue2")
                if self.is_task_cancelled():
                    raise RuntimeError("TASK_CANCELLED")
                options: Dict[str, Any] = {
                    "style": eff_style,
                    "lyrics": (lyrics or "").strip(),
                    "cot": eff_cot,
                    "stop_after": eff_stop,
                }
                if num_inference_steps is not None:
                    options["num_inference_steps"] = max(1, min(32, int(num_inference_steps)))
                if eff_abc:
                    options["abc"] = eff_abc
                if eff_semantic_prefix:
                    options["semantic_prefix"] = eff_semantic_prefix
                if export_semantic:
                    options["export_semantic"] = True
                if guidance_scale is not None:
                    options["guidance_scale"] = round(max(0.0, min(20.0, float(guidance_scale))), 3)
                if lyrics_guidance_scale is not None:
                    options["lyrics_guidance_scale"] = round(max(0.0, min(20.0, float(lyrics_guidance_scale))), 3)
                if seed is not None:
                    options["seed"] = max(0, int(seed))
                stage_msg = (
                    "2/3 · 正在编写 ABC 乐谱…"
                    if eff_stop == "abc"
                    else (
                        "2/3 · 正在生成语义编码…"
                        if eff_stop == "semantic"
                        else ("2/3 · 正在照谱编曲并合成立体声…" if eff_abc else "2/3 · 正在谱曲并合成 48kHz 立体声…")
                    )
                )
                self._set_task_state(
                    active=True,
                    task_type="song",
                    model_id="yue2",
                    step=2,
                    total_steps=3,
                    percent=60,
                    stage=stage_msg,
                )
                _, res = self._loopback_request(
                    "/v1/tasks/run",
                    payload={"model": model_id, "request": {"options": options}},
                    method="POST",
                    timeout=timeout,
                )
                if self.is_task_cancelled():
                    raise RuntimeError("TASK_CANCELLED")
                abc_out, _, _ = self._extract_abc_artifact(res)
                semantic_out = self._extract_semantic_artifact(res)
                if eff_stop == "abc":
                    if not abc_out and not eff_abc:
                        raise RuntimeError(f"YuE2 未返回 ABC 乐谱：{str(res)[:240]}")
                    return {
                        "wav_bytes": None,
                        "sample_rate": 48000,
                        "abc": abc_out or eff_abc,
                    }
                if eff_stop == "semantic":
                    if not semantic_out:
                        raise RuntimeError(f"YuE2 未返回语义编码产物：{str(res)[:240]}")
                    return {
                        "wav_bytes": None,
                        "sample_rate": 48000,
                        "abc": abc_out or eff_abc,
                        "semantic": semantic_out,
                    }
                self._set_task_state(
                    active=True,
                    task_type="song",
                    model_id="yue2",
                    step=3,
                    total_steps=3,
                    percent=94,
                    stage="3/3 · 正在导出立体声成品…",
                )
                wav_bytes = self._extract_wav_bytes(res, "YuE2 3B")
                out: Dict[str, Any] = {
                    "wav_bytes": wav_bytes,
                    "sample_rate": int(res.get("sample_rate") or 48000),
                    "abc": abc_out or eff_abc,
                }
                if semantic_out:
                    out["semantic"] = semantic_out
                return out
            finally:
                self._clear_task_state()

    def cancel_accompaniment(self, job: str) -> bool:
        with self._backing_lock:
            if not job or job != self._backing_job:
                return False
            self.cancel_active_task()
            return True

    def generate_accompaniment(
        self,
        source: Path,
        role: str,
        style: str,
        seed: int,
        job: str = "",
        *,
        guidance_scale: Optional[float] = None,
        audio_guidance_scale: Optional[float] = None,
        role_guidance_scale: Optional[float] = None,
        style_rvq_levels: Optional[int] = None,
    ) -> bytes:
        return self.generate_accompaniment_magenta_rt3(
            source=source,
            role=role,
            style=style,
            seed=seed,
            job=job,
            guidance_scale=guidance_scale,
            audio_guidance_scale=audio_guidance_scale,
            role_guidance_scale=role_guidance_scale,
            style_rvq_levels=style_rvq_levels,
        )

    def generate_accompaniment_magenta_rt2(
        self,
        *,
        style: str = "",
        pianoroll_file: Optional[Path] = None,
        duration_sec: Optional[float] = None,
        seed: Optional[int] = None,
        drums: Optional[int] = None,
        guidance_scale: Optional[float] = None,
        note_guidance_scale: Optional[float] = None,
        drum_guidance_scale: Optional[float] = None,
        temperature: Optional[float] = None,
        top_k: Optional[int] = None,
        use_mapper: Optional[bool] = None,
        audio_style_path: Optional[Path] = None,
        job: str = "",
    ) -> bytes:
        """Generate 48kHz stereo instrumental music via Magenta RealTime 2 with piano-roll / drum / CFG controls."""
        options: Dict[str, Any] = {}
        if pianoroll_file is not None:
            options["pianoroll_file"] = str(Path(pianoroll_file).resolve())
        if duration_sec is not None:
            options["duration_sec"] = max(0.04, float(duration_sec))
        if seed is not None:
            options["seed"] = max(0, int(seed))
        if temperature is not None:
            options["temperature"] = max(0.0, float(temperature))
        if top_k is not None:
            options["top_k"] = max(0, min(1024, int(top_k)))
        if use_mapper is not None:
            options["use_mapper"] = bool(use_mapper)
        options = _apply_magenta_rt2_options(
            options,
            drums=drums,
            guidance_scale=guidance_scale,
            note_guidance_scale=note_guidance_scale,
            drum_guidance_scale=drum_guidance_scale,
        )
        req_obj: Dict[str, Any] = {"options": options}
        if audio_style_path is not None:
            req_obj["audio"] = str(Path(audio_style_path).resolve())
        if (style or "").strip():
            req_obj["text"] = style.strip()
        return self.generate_magenta("magenta_rt2", req_obj, job)

    def generate_accompaniment_magenta_rt3(
        self,
        source: Optional[Path] = None,
        role: str = "masked",
        style: str = "",
        seed: Optional[int] = None,
        job: str = "",
        *,
        duration_sec: Optional[float] = None,
        guidance_scale: Optional[float] = None,
        audio_guidance_scale: Optional[float] = None,
        role_guidance_scale: Optional[float] = None,
        style_rvq_levels: Optional[int] = None,
        temperature: Optional[float] = None,
        top_k: Optional[int] = None,
        use_mapper: Optional[bool] = None,
        style_audio_path: Optional[Path] = None,
    ) -> bytes:
        """Generate 48kHz stereo accompaniment via Magenta RealTime 3 with style/audio/role CFG & RVQ controls."""
        options: Dict[str, Any] = {"target_role": (role or "masked").strip() or "masked"}
        if seed is not None:
            options["seed"] = max(0, int(seed))
        if source is None and duration_sec is not None:
            options["duration_sec"] = max(0.04, float(duration_sec))
        if temperature is not None:
            options["temperature"] = max(0.0, float(temperature))
        if top_k is not None:
            options["top_k"] = max(0, min(1024, int(top_k)))
        if use_mapper is not None:
            options["use_mapper"] = bool(use_mapper)
        options = _apply_magenta_rt3_options(
            options,
            guidance_scale=guidance_scale,
            audio_guidance_scale=audio_guidance_scale,
            role_guidance_scale=role_guidance_scale,
            style_rvq_levels=style_rvq_levels,
        )
        req_obj: Dict[str, Any] = {"options": options}
        if source is not None:
            req_obj["audio"] = str(Path(source).resolve())
        if style_audio_path is not None:
            req_obj["voice_ref"] = str(Path(style_audio_path).resolve())
        elif (style or "").strip():
            req_obj["text"] = style.strip()
        return self.generate_magenta("magenta_rt3", req_obj, job)

    def generate_magenta(
        self,
        addon: str,
        request: dict,
        job: str,
        *,
        drums: Optional[int] = None,
        guidance_scale: Optional[float] = None,
        note_guidance_scale: Optional[float] = None,
        drum_guidance_scale: Optional[float] = None,
        audio_guidance_scale: Optional[float] = None,
        role_guidance_scale: Optional[float] = None,
        style_rvq_levels: Optional[int] = None,
    ) -> bytes:
        label = ADDON_MAP[addon]["label_zh"]
        req_copy = dict(request)
        opts = dict(req_copy.get("options") or {})
        if addon == "magenta_rt2":
            opts = _apply_magenta_rt2_options(
                opts,
                drums=drums,
                guidance_scale=guidance_scale,
                note_guidance_scale=note_guidance_scale,
                drum_guidance_scale=drum_guidance_scale,
            )
        elif addon == "magenta_rt3":
            opts = _apply_magenta_rt3_options(
                opts,
                guidance_scale=guidance_scale,
                audio_guidance_scale=audio_guidance_scale,
                role_guidance_scale=role_guidance_scale,
                style_rvq_levels=style_rvq_levels,
            )
        if opts or "options" in req_copy:
            req_copy["options"] = opts
        with self._infer_lock:
            self.reset_task_cancel()
            with self._backing_lock:
                self._backing_job = job
            try:
                self._set_task_state(active=True, task_type="sfx", model_id=addon,
                                     step=1, total_steps=2, percent=10, stage=f"加载 {label}…")
                model = self._ensure_addon_loaded(addon)
                if self.is_task_cancelled():
                    raise RuntimeError("TASK_CANCELLED")
                self._set_task_state(active=True, task_type="sfx", model_id=addon,
                                     step=2, total_steps=2, percent=40, stage=f"{label} · 生成配乐…")
                _, result = self._loopback_request(
                    "/v1/tasks/run", payload={"model": model, "request": req_copy},
                    method="POST", timeout=900,
                )
                if self.is_task_cancelled():
                    raise RuntimeError("TASK_CANCELLED")
                return self._extract_wav_bytes(result, label)
            finally:
                with self._backing_lock:
                    self._backing_job = ""
                self._clear_task_state()

    def generate_cover_mulacover(
        self,
        *,
        source_audio_path: Path,
        tags: str,
        lyrics: str = "",
        bpm: float = 0.0,
        duration_sec: float = 180.0,
        seed: Optional[int] = None,
        num_inference_steps: int = 10,
        guidance_scale: float = 1.5,
        timeout: int = 900,
    ) -> Tuple[bytes, int]:
        """Re-arrange a reference song's melody & chords into a new style/instrumentation via MuLaCover."""
        eff_tags = (tags or "").strip()
        if not eff_tags:
            raise ValueError("MuLaCover 需要填写风格/乐器标签（tags）。")
        with self._infer_lock:
            self.reset_task_cancel()
            self._set_task_state(
                active=True,
                task_type="song",
                model_id="mulacover",
                step=1,
                total_steps=3,
                percent=18,
                stage="1/3 · 加载 MuLaCover 旋律改编模型…",
            )
            try:
                model_id = self._ensure_addon_loaded("mulacover")
                if self.is_task_cancelled():
                    raise RuntimeError("TASK_CANCELLED")
                options: Dict[str, Any] = {
                    "tags": eff_tags,
                    "lyrics": (lyrics or "").strip(),
                    "duration_sec": round(max(10.0, min(300.0, float(duration_sec if duration_sec > 0 else 180.0))), 2),
                    "bpm": round(max(0.0, float(bpm or 0.0)), 2),
                    "num_inference_steps": max(1, min(32, int(num_inference_steps or 10))),
                    "guidance_scale": round(max(0.0, min(10.0, float(guidance_scale or 1.5))), 2),
                }
                if seed is not None:
                    options["seed"] = max(0, int(seed))
                self._set_task_state(
                    active=True,
                    task_type="song",
                    model_id="mulacover",
                    step=2,
                    total_steps=3,
                    percent=60,
                    stage="2/3 · 正在提取旋律/和弦并重新编曲演奏…",
                )
                req_obj: Dict[str, Any] = {
                    "audio": str(Path(source_audio_path).resolve()),
                    "options": options,
                }
                if (lyrics or "").strip():
                    req_obj["text"] = (lyrics or "").strip()
                _, res = self._loopback_request(
                    "/v1/tasks/run",
                    payload={"model": model_id, "request": req_obj},
                    method="POST",
                    timeout=timeout,
                )
                if self.is_task_cancelled():
                    raise RuntimeError("TASK_CANCELLED")
                self._set_task_state(
                    active=True,
                    task_type="song",
                    model_id="mulacover",
                    step=3,
                    total_steps=3,
                    percent=94,
                    stage="3/3 · 正在导出改编音频…",
                )
                wav_bytes = self._extract_wav_bytes(res, "MuLaCover")
                return wav_bytes, int(res.get("sample_rate") or 48000)
            finally:
                self._clear_task_state()

    @staticmethod
    def _run_ffmpeg_helper(args: List[str], ffmpeg_fn: Optional[Any], err_prefix: str) -> None:
        if ffmpeg_fn is not None:
            ffmpeg_fn(args, err_prefix=err_prefix)
            return
        try:
            proc = subprocess.run(
                args,
                capture_output=True,
                text=True,
                check=False,
                timeout=600,
                **_subprocess_kwargs(text=True),
            )
        except subprocess.TimeoutExpired as exc:
            raise RuntimeError(f"{err_prefix}: ffmpeg timed out (>600s)") from exc
        if proc.returncode != 0:
            tail = (proc.stderr or proc.stdout or f"exit {proc.returncode}").strip()[-300:]
            raise RuntimeError(f"{err_prefix}: {tail}")

    def separate_vocals_bs_roformer(
        self,
        source_audio_path: Path,
        out_dir: Path,
        ffmpeg_fn: Optional[Any] = None,
        timeout: int = 300,
    ) -> Tuple[Path, Path]:
        """Separate a mixed song into (vocals_path, instrumental_path) via BS-RoFormer."""
        out_dir.mkdir(parents=True, exist_ok=True)
        wav_44k = out_dir / "mix_44k.wav"
        self._run_ffmpeg_helper(
            ["ffmpeg", "-y", "-i", str(source_audio_path), "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", str(wav_44k)],
            ffmpeg_fn,
            "BS-RoFormer 44.1kHz preparation failed",
        )
        model_id = self._ensure_bs_roformer_loaded()
        payload = {
            "model": model_id,
            "request": {"audio": str(wav_44k.resolve())},
        }
        _, res = self._loopback_request("/v1/tasks/run", payload=payload, method="POST", timeout=timeout)
        outputs = res.get("named_audio_outputs")
        if not isinstance(outputs, list):
            raise RuntimeError(f"BS-RoFormer returned no named_audio_outputs: {str(res)[:200]}")

        stems: Dict[str, bytes] = {}
        for entry in outputs:
            if not isinstance(entry, dict):
                continue
            stem_id = str(entry.get("id") or "").strip().lower()
            b64 = entry.get("audio") or ""
            if stem_id in ("vocals", "instrumental") and b64:
                try:
                    raw = base64.b64decode(b64)
                except (binascii.Error, ValueError) as exc:
                    raise RuntimeError(f"BS-RoFormer returned invalid base64 for stem '{stem_id}'.") from exc
                if len(raw) < 44 or not raw.startswith(b"RIFF"):
                    raise RuntimeError(f"BS-RoFormer returned malformed WAV for stem '{stem_id}'.")
                stems[stem_id] = raw

        if "vocals" not in stems or "instrumental" not in stems:
            raise RuntimeError(f"BS-RoFormer missing vocals/instrumental stems (got {sorted(stems.keys())}).")

        vocals_path = out_dir / "vocals.wav"
        inst_path = out_dir / "instrumental.wav"
        vocals_path.write_bytes(stems["vocals"])
        inst_path.write_bytes(stems["instrumental"])
        return vocals_path, inst_path

    def separate_vocals_locked(
        self,
        source_audio_path: Path,
        out_dir: Path,
        ffmpeg_fn: Optional[Any] = None,
        timeout: int = 300,
    ) -> Tuple[Path, Path]:
        """Thread-safe BS-RoFormer 2-stem separation with task state reporting."""
        with self._infer_lock:
            self._set_task_state(
                active=True,
                task_type="separate",
                model_id="bs_roformer",
                step=1,
                total_steps=1,
                percent=35,
                stage="BS-RoFormer 正在分离原曲人声与伴奏…",
            )
            try:
                return self.separate_vocals_bs_roformer(
                    source_audio_path=source_audio_path,
                    out_dir=out_dir,
                    ffmpeg_fn=ffmpeg_fn,
                    timeout=timeout,
                )
            finally:
                self._clear_task_state()

    def singing_voice_convert(
        self,
        *,
        source_audio_path: Path,
        target_voice_path: Path,
        preserve_accompaniment: bool = True,
        auto_pitch_shift: bool = True,
        pitch_shift: int = 0,
        num_steps: int = 36,
        guidance_scale: float = 1.8,
        seed: Optional[int] = None,
        vocal_gain_db: float = 2.5,
        vocal_polish: bool = True,
        addon_id: str = "auto",
        ffmpeg_fn: Optional[Any] = None,
        timeout: int = 900,
    ) -> Dict[str, Any]:
        """Full AI singing cover pipeline: optional BS-RoFormer split -> vocal check -> SoulX-Singer SVC -> FFmpeg mix."""
        if addon_id in ("soulx_singer_svc", "soulx_singer_svc_f16"):
            eff_addon = addon_id
        else:
            eff_addon = "soulx_singer_svc_f16" if self.is_installed("soulx_singer_svc_f16") else "soulx_singer_svc"
        with self._infer_lock:
            self.reset_task_cancel()
            self._set_task_state(
                active=True,
                task_type="cover",
                model_id=eff_addon,
                step=1,
                total_steps=4,
                percent=16,
                stage="1/4 · BS-RoFormer 分离人声与伴奏…" if preserve_accompaniment else "1/4 · 规范化源唱人声音轨…",
            )
            try:
                if self.is_task_cancelled():
                    raise RuntimeError("TASK_CANCELLED")
                with tempfile.TemporaryDirectory(prefix="sonora_cover_") as td:
                    tmp_dir = Path(td)
                    instrumental_path: Optional[Path] = None
                    separated = False
                    if preserve_accompaniment:
                        vocals_in, instrumental_path = self.separate_vocals_bs_roformer(
                            source_audio_path, tmp_dir, ffmpeg_fn=ffmpeg_fn, timeout=min(timeout, 360)
                        )
                        separated = True
                    else:
                        vocals_in = tmp_dir / "source_vocals.wav"
                        self._run_ffmpeg_helper(
                            ["ffmpeg", "-y", "-i", str(source_audio_path), "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(vocals_in)],
                            ffmpeg_fn,
                            "SVC source audio preparation failed",
                        )

                    self._set_task_state(
                        active=True,
                        task_type="cover",
                        model_id=eff_addon,
                        step=2,
                        total_steps=4,
                        percent=34,
                        stage="2/4 · 检测有效演唱人声并加载 SoulX-Singer…",
                    )
                    self.validate_singing_vocals_activity(vocals_in)

                    ref_wav = tmp_dir / "target_ref.wav"
                    self._run_ffmpeg_helper(
                        ["ffmpeg", "-y", "-i", str(target_voice_path), "-t", "30", "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(ref_wav)],
                        ffmpeg_fn,
                        "SVC target voice preparation failed",
                    )

                    if self.is_task_cancelled():
                        raise RuntimeError("TASK_CANCELLED")
                    model_id = self._ensure_addon_loaded(eff_addon)
                    requested_shift = max(-24, min(24, int(pitch_shift)))
                    if preserve_accompaniment:
                        # Prevent out-of-key vocal/accompaniment clashes:
                        # snap auto pitch matching to pure octaves (-12 / 0 / +12 st), never arbitrary semitones.
                        if auto_pitch_shift and requested_shift == 0:
                            src_f0 = self.estimate_median_f0_hz(vocals_in)
                            ref_f0 = self.estimate_median_f0_hz(ref_wav)
                            applied_pitch_shift = self.snap_octave_pitch_shift(src_f0, ref_f0)
                        else:
                            applied_pitch_shift = requested_shift
                        model_auto_pitch = False
                    else:
                        applied_pitch_shift = requested_shift
                        model_auto_pitch = bool(auto_pitch_shift) and requested_shift == 0

                    options: Dict[str, Any] = {
                        "auto_pitch_shift": model_auto_pitch,
                        "pitch_shift": applied_pitch_shift,
                        "num_steps": max(1, min(60, int(num_steps))),
                        "guidance_scale": max(0.0, min(8.0, float(guidance_scale))),
                    }
                    if seed is not None:
                        options["seed"] = int(seed)

                    self._set_task_state(
                        active=True,
                        task_type="cover",
                        model_id="soulx_singer_svc",
                        step=3,
                        total_steps=4,
                        percent=66,
                        stage="3/4 · 提取音高旋律并合成目标唱腔（约 1–3 分钟）…",
                    )
                    if self.is_task_cancelled():
                        raise RuntimeError("TASK_CANCELLED")
                    payload = {
                        "model": model_id,
                        "request": {
                            "audio": str(vocals_in.resolve()),
                            "voice_ref": str(ref_wav.resolve()),
                            "options": options,
                        },
                    }
                    try:
                        _, res = self._loopback_request("/v1/tasks/run", payload=payload, method="POST", timeout=timeout)
                    except Exception as exc:
                        if self.is_task_cancelled():
                            raise RuntimeError("TASK_CANCELLED") from exc
                        raise
                    if self.is_task_cancelled():
                        raise RuntimeError("TASK_CANCELLED")
                    vocals_only_bytes = self._extract_wav_bytes(res, "SoulX-Singer SVC")

                    self._set_task_state(
                        active=True,
                        task_type="cover",
                        model_id="soulx_singer_svc",
                        step=4,
                        total_steps=4,
                        percent=92,
                        stage="4/4 · 混音人声与伴奏并导出立体声母带…",
                    )
                    accompaniment_pitch_shifted = False
                    if separated and instrumental_path is not None and instrumental_path.is_file():
                        mix_inst_path = instrumental_path
                        # If the user manually chose a non-octave shift (e.g. -3 st), transpose accompaniment to stay in key
                        if applied_pitch_shift % 12 != 0:
                            shifted_inst = tmp_dir / "instrumental_shifted.wav"
                            self._pitch_shift_wav_ffmpeg(
                                instrumental_path,
                                shifted_inst,
                                applied_pitch_shift,
                                ffmpeg_fn,
                                "Cover accompaniment pitch-shift failed",
                            )
                            mix_inst_path = shifted_inst
                            accompaniment_pitch_shifted = True
                        vocals_only_path = tmp_dir / "converted_vocals.wav"
                        mixed_path = tmp_dir / "cover_mixed.wav"
                        vocals_only_path.write_bytes(vocals_only_bytes)
                        mixed_bytes = self._mix_vocals_and_instrumental(
                            vocals_only_path,
                            mix_inst_path,
                            mixed_path,
                            vocal_gain_db,
                            ffmpeg_fn,
                            "Cover vocal + instrumental mix failed",
                            vocal_polish=bool(vocal_polish),
                        )
                        instrumental_bytes: Optional[bytes] = mix_inst_path.read_bytes()
                    else:
                        mixed_bytes = vocals_only_bytes
                        instrumental_bytes = None

                    return {
                        "mixed_bytes": mixed_bytes,
                        "vocals_only_bytes": vocals_only_bytes,
                        "instrumental_bytes": instrumental_bytes,
                        "separated": separated,
                        "applied_pitch_shift": applied_pitch_shift,
                        "accompaniment_pitch_shifted": accompaniment_pitch_shifted,
                        "vocal_polish": bool(vocal_polish),
                    }
            finally:
                self._clear_task_state()

    def singing_lyric_cover_yingmusic(
        self,
        *,
        source_audio_path: Path,
        target_voice_path: Path,
        lyrics: str,
        reference_text: str,
        lyric_alignment: str = "sentence_level",
        lyric_segments: Optional[List[Dict[str, Any]]] = None,
        preserve_accompaniment: bool = True,
        vocal_gain_db: float = 2.5,
        num_inference_steps: int = 36,
        guidance_scale: float = 1.8,
        audio_chunk_duration_sec: Optional[float] = None,
        seed: Optional[int] = None,
        vocal_polish: bool = True,
        addon_id: str = "auto",
        ffmpeg_fn: Optional[Any] = None,
        timeout: int = 900,
    ) -> Dict[str, Any]:
        """Melody-conditioned lyric rewrite cover via YingMusic-Singer-Plus (44.1kHz stereo) + optional BS-RoFormer."""
        alignment_artifact = _build_yingmusic_lyric_alignment_artifact(lyric_segments, sample_rate=44100)
        lines = [ln.strip() for ln in re.split(r"[\r\n|]+", lyrics or "") if ln.strip()]
        if not lines and lyric_segments:
            lines = [str(seg.get("text") or "").strip() for seg in lyric_segments if isinstance(seg, dict) and str(seg.get("text") or "").strip()]
        norm_lyrics = "|".join(lines)
        ref_txt = (reference_text or "").strip()
        if not norm_lyrics:
            raise ValueError("改词填词翻唱需要填写新歌词（每行一句）。")
        if not ref_txt:
            raise ValueError("改词填词翻唱需要提供目标声优参考音频的对应文本（reference_text）。")
        align_val = (lyric_alignment or "sentence_level").strip().lower()
        if align_val not in ("sentence_level", "put_to_front"):
            raise ValueError(f"Unsupported lyric_alignment: {align_val} (expected 'sentence_level' or 'put_to_front')")
        if addon_id in ("yingmusic_singer_plus", "yingmusic_singer_plus_f32"):
            eff_addon = addon_id
        else:
            eff_addon = "yingmusic_singer_plus_f32" if self.is_installed("yingmusic_singer_plus_f32") else "yingmusic_singer_plus"

        with self._infer_lock:
            self.reset_task_cancel()
            self._set_task_state(
                active=True,
                task_type="cover",
                model_id=eff_addon,
                step=1,
                total_steps=4,
                percent=16,
                stage="1/4 · BS-RoFormer 提取原曲人声与伴奏…" if preserve_accompaniment else "1/4 · 规范化原曲旋律参考音轨…",
            )
            try:
                if self.is_task_cancelled():
                    raise RuntimeError("TASK_CANCELLED")
                with tempfile.TemporaryDirectory(prefix="sonora_ymcover_") as td:
                    tmp_dir = Path(td)
                    instrumental_path: Optional[Path] = None
                    separated = False
                    if preserve_accompaniment:
                        vocals_in, instrumental_path = self.separate_vocals_bs_roformer(
                            source_audio_path, tmp_dir, ffmpeg_fn=ffmpeg_fn, timeout=min(timeout, 360)
                        )
                        separated = True
                    else:
                        vocals_in = tmp_dir / "melody_vocals.wav"
                        self._run_ffmpeg_helper(
                            ["ffmpeg", "-y", "-i", str(source_audio_path), "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", str(vocals_in)],
                            ffmpeg_fn,
                            "YingMusic melody source preparation failed",
                        )

                    self._set_task_state(
                        active=True,
                        task_type="cover",
                        model_id=eff_addon,
                        step=2,
                        total_steps=4,
                        percent=34,
                        stage="2/4 · 校验主唱旋律活动并加载 YingMusic-Singer+…",
                    )
                    self.validate_singing_vocals_activity(vocals_in)

                    ref_wav = tmp_dir / "target_ref.wav"
                    self._run_ffmpeg_helper(
                        ["ffmpeg", "-y", "-i", str(target_voice_path), "-t", "30", "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(ref_wav)],
                        ffmpeg_fn,
                        "YingMusic target voice preparation failed",
                    )

                    if self.is_task_cancelled():
                        raise RuntimeError("TASK_CANCELLED")
                    model_id = self._ensure_addon_loaded(eff_addon)
                    options: Dict[str, Any] = {
                        "reference_text": ref_txt,
                        "lyric_alignment": align_val,
                        "num_inference_steps": max(1, min(60, int(num_inference_steps))),
                        "guidance_scale": max(0.0, min(8.0, float(guidance_scale))),
                    }
                    # Strict C++ invariant (yingmusic_singer_plus/session.cpp:59):
                    # audio_chunk_duration_sec is rejected unless a lyrics TranscriptAlignment artifact is attached.
                    if alignment_artifact is not None and audio_chunk_duration_sec is not None and float(audio_chunk_duration_sec) > 0:
                        options["audio_chunk_duration_sec"] = round(float(audio_chunk_duration_sec), 2)
                    if seed is not None:
                        options["seed"] = int(seed)

                    self._set_task_state(
                        active=True,
                        task_type="cover",
                        model_id=eff_addon,
                        step=3,
                        total_steps=4,
                        percent=66,
                        stage="3/4 · 正在按新歌词填词对齐并合成演唱…",
                    )
                    req_obj: Dict[str, Any] = {
                        "audio": str(vocals_in.resolve()),
                        "voice_ref": str(ref_wav.resolve()),
                        "text": norm_lyrics,
                        "options": options,
                    }
                    if alignment_artifact is not None:
                        req_obj["artifacts"] = [alignment_artifact]
                    payload = {
                        "model": model_id,
                        "request": req_obj,
                    }
                    if self.is_task_cancelled():
                        raise RuntimeError("TASK_CANCELLED")
                    try:
                        _, res = self._loopback_request("/v1/tasks/run", payload=payload, method="POST", timeout=timeout)
                    except RuntimeError as exc:
                        if self.is_task_cancelled():
                            raise RuntimeError("TASK_CANCELLED") from exc
                        if "espeak" in str(exc).lower():
                            raise RuntimeError(
                                "英文填词翻唱需要 espeak-ng（请安装 espeakng-loader 或系统 espeak-ng）；纯中文歌词可直接使用。"
                            ) from exc
                        raise
                    if self.is_task_cancelled():
                        raise RuntimeError("TASK_CANCELLED")
                    vocals_only_bytes = self._extract_wav_bytes(res, "YingMusic-Singer+")

                    self._set_task_state(
                        active=True,
                        task_type="cover",
                        model_id=eff_addon,
                        step=4,
                        total_steps=4,
                        percent=92,
                        stage="4/4 · 正在混音新词演唱与原曲伴奏…",
                    )
                    if separated and instrumental_path is not None and instrumental_path.is_file():
                        vocals_only_path = tmp_dir / "converted_vocals.wav"
                        mixed_path = tmp_dir / "cover_mixed.wav"
                        vocals_only_path.write_bytes(vocals_only_bytes)
                        mixed_bytes = self._mix_vocals_and_instrumental(
                            vocals_only_path,
                            instrumental_path,
                            mixed_path,
                            vocal_gain_db,
                            ffmpeg_fn,
                            "Lyric cover vocal + instrumental mix failed",
                            vocal_polish=bool(vocal_polish),
                        )
                        instrumental_bytes: Optional[bytes] = instrumental_path.read_bytes()
                    else:
                        mixed_bytes = vocals_only_bytes
                        instrumental_bytes = None

                    return {
                        "mixed_bytes": mixed_bytes,
                        "vocals_only_bytes": vocals_only_bytes,
                        "instrumental_bytes": instrumental_bytes,
                        "separated": separated,
                        "applied_pitch_shift": 0,
                        "accompaniment_pitch_shifted": False,
                        "vocal_polish": bool(vocal_polish),
                    }
            finally:
                self._clear_task_state()

    run_lyric_cover_yingmusic = singing_lyric_cover_yingmusic

    def generate_stable_audio_gguf(
        self,
        *,
        gguf_path: Path,
        prompt: str,
        duration_sec: float = 8.0,
        negative_prompt: str = "",
        steps: int = 8,
        cfg_scale: float = 1.0,
        seed: Optional[int] = None,
        audio_path: Optional[Path] = None,
        audio_input_kind: Optional[str] = None,
        init_noise_level: float = 0.5,
        inpaint_mask_start_sec: Optional[Any] = None,
        inpaint_mask_end_sec: Optional[Any] = None,
        timeout: int = 480,
    ) -> Tuple[bytes, int]:
        """Run Stable Audio 3 GGUF via audio.cpp (text-to-audio, init_audio, inpaint_audio & continuation)."""
        resolved = str(Path(gguf_path).resolve())
        kind = (audio_input_kind or "").strip().lower()
        if audio_path is not None and not kind:
            raise ValueError("audio_input_kind must be 'init_audio' or 'inpaint_audio' when audio_path is provided.")
        if kind and kind not in ("init_audio", "inpaint_audio"):
            raise ValueError(f"Unsupported Stable Audio 3 audio_input_kind: {kind!r} (expected 'init_audio' or 'inpaint_audio').")
        resolved_audio: Optional[str] = None
        mask_start_csv: Optional[str] = None
        mask_end_csv: Optional[str] = None
        if kind:
            if audio_path is None:
                raise ValueError(f"Stable Audio 3 {kind} requires audio_path.")
            ap = Path(audio_path)
            if not ap.is_file():
                raise ValueError(f"Stable Audio 3 input audio file does not exist: {ap}")
            resolved_audio = str(ap.resolve())
            if kind == "inpaint_audio":
                mask_start_csv, mask_end_csv = _format_inpaint_masks(inpaint_mask_start_sec, inpaint_mask_end_sec)
            elif kind == "init_audio":
                lvl = float(init_noise_level)
                if not math.isfinite(lvl) or lvl < 0.0 or lvl > 1.0:
                    raise ValueError(f"init_noise_level must be within [0.0, 1.0], got {init_noise_level!r}.")

        with self._infer_lock:
            self.reset_task_cancel()
            try:
                return self._generate_stable_audio_gguf_locked(
                    resolved=resolved,
                    prompt=prompt,
                    duration_sec=duration_sec,
                    negative_prompt=negative_prompt,
                    steps=steps,
                    cfg_scale=cfg_scale,
                    seed=seed,
                    resolved_audio=resolved_audio,
                    audio_input_kind=kind,
                    init_noise_level=float(init_noise_level),
                    mask_start_csv=mask_start_csv,
                    mask_end_csv=mask_end_csv,
                    timeout=timeout,
                )
            finally:
                self._finish_task_cancel()

    def _generate_stable_audio_gguf_locked(
        self,
        *,
        resolved: str,
        prompt: str,
        duration_sec: float,
        negative_prompt: str,
        steps: int,
        cfg_scale: float,
        seed: Optional[int],
        resolved_audio: Optional[str] = None,
        audio_input_kind: str = "",
        init_noise_level: float = 0.5,
        mask_start_csv: Optional[str] = None,
        mask_end_csv: Optional[str] = None,
        timeout: int = 480,
    ) -> Tuple[bytes, int]:
        model_id = "addon-stable-audio"
        load_payload = {
            "id": model_id,
            "family": "stable_audio",
            "path": resolved,
            "task": "gen",
            "mode": "offline",
            "session_options": {
                "stable_audio.weight_type": "native",
                "stable_audio.mem_saver": should_use_mem_saver(
                    "stable_audio", self._resolved_backend_name()
                ),
            },
        }
        self._raise_if_cancelled()
        self._ensure_server_running_for_model(load_payload, heavy=True, timeout=180)
        self._loaded_stable_audio_path = resolved

        neg = (negative_prompt or "").strip()
        cfg = float(cfg_scale)
        if neg and cfg <= 1.0:
            cfg = 3.0
        options: Dict[str, Any] = {
            "duration_sec": max(0.5, min(380.0, float(duration_sec))),
            "num_inference_steps": max(1, min(64, int(steps))),
            "guidance_scale": cfg,
            "truncate_output_to_duration": True,
            "chunked_decode": True,
        }
        if neg:
            options["negative_prompt"] = neg
        if seed is not None:
            options["seed"] = int(seed)
        req_obj: Dict[str, Any] = {
            "text": (prompt or "").strip(),
            "options": options,
        }
        if audio_input_kind and resolved_audio:
            req_obj["audio"] = resolved_audio
            options["audio_input_kind"] = audio_input_kind
            if audio_input_kind == "init_audio":
                options["init_noise_level"] = round(max(0.0, min(1.0, float(init_noise_level))), 4)
            elif audio_input_kind == "inpaint_audio" and mask_start_csv and mask_end_csv:
                options["inpaint_mask_start_sec"] = mask_start_csv
                options["inpaint_mask_end_sec"] = mask_end_csv

        payload = {
            "model": model_id,
            "request": req_obj,
        }
        res = self._run_task_cancellable(payload, timeout=timeout)
        wav_bytes = self._extract_wav_bytes(res, "Stable Audio 3 GGUF")
        return wav_bytes, int(res.get("sample_rate") or 44100)

    def run_voice_conversion(
        self,
        source_wav: Path,
        target_ref_wav: Path,
        speed: float = 1.0,
        num_inference_steps: int = 10,
        seed: Optional[int] = None,
        timeout: int = 240,
        lora_path: Optional[str] = None,
        lora_scale: float = 1.0,
    ) -> bytes:
        lora_opts = self._lora_session_options("cosyvoice3", lora_path, lora_scale)
        with self._infer_lock:
            self.reset_task_cancel()
            self._set_task_state(
                active=True,
                task_type="vc",
                model_id="cosyvoice3_vc",
                step=1,
                total_steps=3,
                percent=20,
                stage="1/3 · 加载 CosyVoice3 换声模型…",
            )
            try:
                if lora_opts:
                    model_id = self._ensure_addon_loaded("cosyvoice3_vc", session_options_override=lora_opts)
                else:
                    model_id = self._ensure_addon_loaded("cosyvoice3_vc")
                spd = max(0.5, min(2.0, float(speed)))
                opts: Dict[str, Any] = {
                    "speed": f"{spd:.2f}",
                    "num_inference_steps": max(1, min(30, int(num_inference_steps))),
                }
                if seed is not None:
                    opts["seed"] = max(0, int(seed))
                self._set_task_state(
                    active=True,
                    task_type="vc",
                    model_id="cosyvoice3_vc",
                    step=2,
                    total_steps=3,
                    percent=62,
                    stage="2/3 · 迁移目标音色与说话韵律…",
                )
                payload = {
                    "model": model_id,
                    "request": {
                        "audio": str(source_wav.resolve()),
                        "voice_ref": str(target_ref_wav.resolve()),
                        "options": opts,
                    },
                }
                res = self._run_task_cancellable(payload, timeout=timeout)
                self._set_task_state(
                    active=True,
                    task_type="vc",
                    model_id="cosyvoice3_vc",
                    step=3,
                    total_steps=3,
                    percent=94,
                    stage="3/3 · 匹配响度并导出音频…",
                )
                return self._extract_wav_bytes(res, "CosyVoice3 VC")
            finally:
                self._clear_task_state()
                self._finish_task_cancel()

    def run_voice_isolation(self, source_wav: Path, timeout: int = 180) -> bytes:
        with self._infer_lock:
            model_id = self._ensure_addon_loaded("voice_isolator")
            payload = {
                "model": model_id,
                "request": {
                    "audio": str(source_wav.resolve()),
                },
            }
            _, res = self._loopback_request("/v1/tasks/run", payload=payload, method="POST", timeout=timeout)
            return self._extract_wav_bytes(res, "Voice Isolator")

    def run_mossformer2_enhance(
        self,
        source_wav: Path,
        super_res: bool = False,
        timeout: int = 180,
        *,
        normalize_output: bool = False,
    ) -> bytes:
        """Run 48 kHz MossFormer2 Speech Enhancement (dereverb+denoise, FP32) or Super-Resolution (F16).

        Returns 48000 Hz mono WAV bytes.
        """
        addon_id = "mossformer2_sr_48k" if super_res else "mossformer2_se_48k"
        label = "MossFormer2 SR 48K" if super_res else "MossFormer2 SE 48K"
        with self._infer_lock:
            self.reset_task_cancel()
            self._set_task_state(
                active=True,
                task_type="enhance",
                model_id=addon_id,
                step=1,
                total_steps=2,
                percent=25,
                stage=f"1/2 · 加载 {label} 模型…",
            )
            try:
                model_id = self._ensure_addon_loaded(addon_id)
                self._set_task_state(
                    active=True,
                    task_type="enhance",
                    model_id=addon_id,
                    step=2,
                    total_steps=2,
                    percent=65,
                    stage=f"2/2 · 正在执行 48kHz {'高频超分修复' if super_res else '棚录降噪与去混响'}…",
                )
                payload = {
                    "model": model_id,
                    "request": {
                        "audio": str(Path(source_wav).resolve()),
                        "options": {
                            "normalize_output": bool(normalize_output),
                        },
                    },
                }
                res = self._run_task_cancellable(payload, timeout=timeout)
                return self._extract_wav_bytes(res, label)
            finally:
                self._clear_task_state()
                self._finish_task_cancel()

    def separate_stems_2_mel_band_roformer(
        self,
        audio_path: Path,
        out_dir: Path,
        ffmpeg_fn: Optional[Any] = None,
        num_overlap: int = 4,
        timeout: int = 300,
    ) -> Dict[str, Path]:
        """Split an audio file into vocals + instrumental via Mel-Band RoFormer F16 (STRICT 44.1kHz input)."""
        out_dir = Path(out_dir)
        out_dir.mkdir(parents=True, exist_ok=True)
        wav_44k = out_dir / "mel_band_mix_44k.wav"
        eff_overlap = max(1, min(8, int(num_overlap or 4)))
        with self._infer_lock:
            self.reset_task_cancel()
            self._set_task_state(
                active=True,
                task_type="stems",
                model_id="mel_band_roformer",
                step=1,
                total_steps=2,
                percent=22,
                stage="1/2 · 重采样至 44.1kHz 并加载 Mel-Band RoFormer F16…",
            )
            try:
                self._raise_if_cancelled()
                # CRITICAL (roformer/session.cpp:181): input MUST be 44100 Hz or C++ throws InvalidRequestError.
                self._run_ffmpeg_helper(
                    [
                        "ffmpeg", "-y", "-i", str(audio_path),
                        "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le",
                        str(wav_44k),
                    ],
                    ffmpeg_fn,
                    "Mel-Band RoFormer 44.1kHz preparation failed",
                )
                self._raise_if_cancelled()
                model_id = self._ensure_addon_loaded(
                    "mel_band_roformer",
                    session_options_override={
                        "mel_band_roformer.weight_type": "native",
                        "mel_band_roformer.num_overlap": eff_overlap,
                    },
                )
                self._set_task_state(
                    active=True,
                    task_type="stems",
                    model_id="mel_band_roformer",
                    step=2,
                    total_steps=2,
                    percent=62,
                    stage="2/2 · Mel-Band RoFormer 正在分离纯净人声与伴奏…",
                )
                payload = {
                    "model": model_id,
                    "request": {
                        "audio": str(wav_44k.resolve()),
                    },
                }
                res = self._run_task_cancellable(payload, timeout=timeout)
                named = res.get("named_audio_outputs") or []
                stems: Dict[str, Path] = {}
                for item in named:
                    if not isinstance(item, dict):
                        continue
                    stem_id = str(item.get("id") or "").strip().lower()
                    if stem_id not in MEL_BAND_2_STEM_IDS:
                        logger.warning("Mel-Band RoFormer ignored unexpected stem id %r", stem_id[:40])
                        continue
                    b64 = item.get("audio")
                    if not b64:
                        continue
                    try:
                        wav_bytes = base64.b64decode(b64)
                    except (binascii.Error, ValueError):
                        continue
                    if len(wav_bytes) < 44 or not wav_bytes.startswith(b"RIFF") or wav_bytes[8:12] != b"WAVE":
                        logger.warning("Mel-Band RoFormer returned malformed WAV for %s", stem_id)
                        continue
                    stem_path = out_dir / f"{stem_id}.wav"
                    stem_path.write_bytes(wav_bytes)
                    stems[stem_id] = stem_path
                if "vocals" not in stems or "instrumental" not in stems:
                    raise RuntimeError(
                        f"Mel-Band RoFormer missing vocals/instrumental stems (got {sorted(stems.keys())})."
                    )
                return stems
            finally:
                wav_44k.unlink(missing_ok=True)
                self._clear_task_state()
                self._finish_task_cancel()

    def separate_stems_6_bs_roformer(
        self,
        audio_path: Path,
        out_dir: Path,
        ffmpeg_fn: Optional[Any] = None,
        timeout: int = 300,
        addon_id: str = "auto",
    ) -> Dict[str, Path]:
        """Split an audio file into 6 stems (vocals, drums, bass, guitar, piano, other) using BS-RoFormer SW."""
        out_dir.mkdir(parents=True, exist_ok=True)
        wav_44k = out_dir / "mix_44k.wav"
        if addon_id in ("bs_roformer_6stem", "bs_roformer_6stem_f32"):
            eff_addon = addon_id
        else:
            eff_addon = "bs_roformer_6stem_f32" if self.is_installed("bs_roformer_6stem_f32") else "bs_roformer_6stem"
        with self._infer_lock:
            self.reset_task_cancel()
            self._set_task_state(
                active=True,
                task_type="stems",
                model_id=eff_addon,
                step=1,
                total_steps=2,
                percent=22,
                stage="1/2 · 准备 44.1kHz 音频并加载 BS-RoFormer SW 6 轨分轨模型…",
            )
            try:
                if self.is_task_cancelled():
                    raise RuntimeError("TASK_CANCELLED")
                # BS-RoFormer requires 44.1kHz stereo input (ACE-Step / ACE Music output 48kHz).
                self._run_ffmpeg_helper(
                    [
                        "ffmpeg", "-y", "-i", str(audio_path),
                        "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le",
                        str(wav_44k),
                    ],
                    ffmpeg_fn,
                    "BS-RoFormer 6-Stem 44.1kHz preparation failed",
                )
                if self.is_task_cancelled():
                    raise RuntimeError("TASK_CANCELLED")
                model_id = self._ensure_addon_loaded(eff_addon)
                if self.is_task_cancelled():
                    raise RuntimeError("TASK_CANCELLED")
                self._set_task_state(
                    active=True,
                    task_type="stems",
                    model_id=eff_addon,
                    step=2,
                    total_steps=2,
                    percent=62,
                    stage="2/2 · 正在拆分人声/鼓/贝斯/吉他/钢琴/其他 6 条音轨…",
                )
                payload = {
                    "model": model_id,
                    "request": {
                        "audio": str(wav_44k.resolve()),
                    },
                }
                try:
                    _, res = self._loopback_request("/v1/tasks/run", payload=payload, method="POST", timeout=timeout)
                except Exception as exc:
                    if self.is_task_cancelled():
                        raise RuntimeError("TASK_CANCELLED") from exc
                    raise
                if self.is_task_cancelled():
                    raise RuntimeError("TASK_CANCELLED")
                named = res.get("named_audio_outputs") or []
                stems: Dict[str, Path] = {}
                for item in named:
                    if not isinstance(item, dict):
                        continue
                    stem_id = str(item.get("id") or "").strip().lower()
                    # Never derive a filesystem path from an unvalidated server-supplied id.
                    if stem_id not in BS_ROFORMER_6_STEM_IDS:
                        logger.warning("BS-RoFormer 6-Stem ignored unexpected stem id %r", stem_id[:40])
                        continue
                    b64 = item.get("audio")
                    if not b64:
                        continue
                    try:
                        wav_bytes = base64.b64decode(b64)
                    except (binascii.Error, ValueError):
                        continue
                    if len(wav_bytes) < 44 or not wav_bytes.startswith(b"RIFF") or wav_bytes[8:12] != b"WAVE":
                        logger.warning("BS-RoFormer 6-Stem returned malformed WAV for %s", stem_id)
                        continue
                    stem_path = out_dir / f"{stem_id}.wav"
                    stem_path.write_bytes(wav_bytes)
                    stems[stem_id] = stem_path
                if not stems:
                    raise RuntimeError("BS-RoFormer 6-Stem 未返回有效的分轨音频数据。")
                return stems
            finally:
                wav_44k.unlink(missing_ok=True)
                self._clear_task_state()

    def synthesize_tts_cosyvoice3(
        self,
        *,
        text: str,
        ref_audio_path: Path,
        ref_text: str = "",
        instruct: str = "",
        speed: float = 1.0,
        num_inference_steps: int = 10,
        seed: Optional[int] = None,
        lora_path: Optional[str] = None,
        lora_scale: float = 1.0,
        timeout: int = 240,
    ) -> bytes:
        """Synthesize speech using CosyVoice3 (Apache-2.0) via already-installed cosyvoice3_vc GGUF."""
        clean_text = (text or "").strip()
        if not clean_text:
            raise ValueError("合成文本不能为空。")
        lora_opts = self._lora_session_options("cosyvoice3", lora_path, lora_scale)
        with self._infer_lock:
            self.reset_task_cancel()
            self._set_task_state(
                active=True,
                task_type="tts",
                model_id="cosyvoice3_vc",
                step=1,
                total_steps=2,
                percent=25,
                stage="1/2 · 加载 CosyVoice3 语音模型…",
            )
            try:
                if lora_opts:
                    model_id = self._ensure_addon_loaded("cosyvoice3_vc", session_options_override=lora_opts)
                else:
                    model_id = self._ensure_addon_loaded("cosyvoice3_vc")
                clean_instruct = (instruct or "").strip()
                clean_ref_text = (ref_text or "").strip()
                if clean_instruct:
                    template_name = "instruct"
                elif clean_ref_text:
                    template_name = "zero_shot"
                else:
                    template_name = "cross_lingual"
                opts: Dict[str, Any] = {
                    "template_name": template_name,
                    "text_chunk_mode": "tag_aware",
                    "speed": f"{max(0.5, min(2.0, float(speed or 1.0))):.2f}",
                    "num_inference_steps": max(4, min(32, int(num_inference_steps or 10))),
                }
                if template_name == "zero_shot":
                    opts["reference_text"] = clean_ref_text
                elif template_name == "instruct":
                    opts["instruct"] = clean_instruct
                if seed is not None:
                    opts["seed"] = int(seed)
                self._set_task_state(
                    active=True,
                    task_type="tts",
                    model_id="cosyvoice3_vc",
                    step=2,
                    total_steps=2,
                    percent=68,
                    stage="2/2 · 合成语音…",
                )
                payload = {
                    "model": model_id,
                    "request": {
                        "text": clean_text,
                        "voice_ref": str(ref_audio_path.resolve()),
                        "options": opts,
                    },
                }
                res = self._run_task_cancellable(payload, timeout=timeout)
                return self._extract_wav_bytes(res, "CosyVoice3 TTS")
            finally:
                self._clear_task_state()
                self._finish_task_cancel()

    def _stream_speech_pcm_sse(
        self,
        payload: dict,
        *,
        timeout: float = 240,
    ) -> Iterator[bytes]:
        """Stream raw pcm_s16le byte chunks from POST /v1/audio/speech (SSE or raw binary)."""
        self._raise_if_cancelled()
        url = f"{self._base_url()}/v1/audio/speech"
        data = json.dumps(payload).encode("utf-8")
        headers = {
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
        }
        req = urllib.request.Request(url, data=data, headers=headers, method="POST")
        try:
            with _LOOPBACK_OPENER.open(req, timeout=timeout) as resp:
                ctype = str(resp.headers.get("Content-Type") or "").lower()
                if "text/event-stream" in ctype:
                    for raw_line in resp:
                        self._raise_if_cancelled()
                        line = raw_line.decode("utf-8", errors="replace").strip()
                        if not line or line.startswith(":") or not line.startswith("data:"):
                            continue
                        body = line[5:].strip()
                        if body == "[DONE]":
                            break
                        try:
                            obj = json.loads(body)
                        except ValueError as exc:
                            raise RuntimeError("audio.cpp 语音流式响应 JSON 无效") from exc
                        if not isinstance(obj, dict):
                            continue
                        kind = obj.get("type")
                        if kind == "speech.audio.delta":
                            b64 = obj.get("audio") or ""
                            if b64:
                                try:
                                    chunk = base64.b64decode(b64, validate=False)
                                except (binascii.Error, ValueError) as exc:
                                    raise RuntimeError(f"audio.cpp 语音流式块 base64 无效：{exc}") from exc
                                if chunk:
                                    yield chunk
                        elif kind == "speech.audio.done":
                            break
                        elif kind == "error":
                            err = obj.get("error")
                            msg = err.get("message") if isinstance(err, dict) else str(err)
                            raise RuntimeError(f"audio.cpp 语音流式合成失败：{msg}")
                else:
                    while True:
                        self._raise_if_cancelled()
                        chunk = resp.read(16384)
                        if not chunk:
                            break
                        yield chunk
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", errors="ignore")[:500]
            try:
                err_obj = json.loads(body)
                err_inner = err_obj.get("error")
                detail = err_inner.get("message") if isinstance(err_inner, dict) else (err_obj.get("detail") or body)
            except Exception:
                detail = body
            raise RuntimeError(f"audio.cpp addon HTTP {e.code}: {detail}") from e
        except (urllib.error.URLError, http.client.HTTPException, ConnectionError) as e:
            if self.is_task_cancelled():
                raise RuntimeError("TASK_CANCELLED") from e
            if isinstance(getattr(e, "reason", None), TimeoutError):
                self.shutdown(fast=True)
                raise TimeoutError(str(e)) from e
            raise RuntimeError(f"audio.cpp addon connection error: {e}") from e
        except TimeoutError:
            self.shutdown(fast=True)
            raise

    def _resolve_fish_s2_addon(self, prefer_bf16: bool = False) -> str:
        if prefer_bf16 and self.is_installed("fish_s2_pro_bf16"):
            return "fish_s2_pro_bf16"
        if not prefer_bf16 and self.is_installed("fish_s2_pro"):
            return "fish_s2_pro"
        if self.is_installed("fish_s2_pro_bf16"):
            return "fish_s2_pro_bf16"
        if self.is_installed("fish_s2_pro"):
            return "fish_s2_pro"
        return "fish_s2_pro_bf16" if prefer_bf16 else "fish_s2_pro"

    def _build_fish_s2_options(
        self,
        *,
        multi_reference_cond: Optional[List[Dict[str, str]]] = None,
        temperature: float = 0.8,
        top_p: float = 0.8,
        top_k: int = 30,
        max_tokens: int = 1024,
        text_chunk_size: int = 200,
        seed: Optional[int] = None,
    ) -> Dict[str, Any]:
        opts: Dict[str, Any] = {
            "text_chunk_mode": "tag_aware",
            "text_chunk_size": max(32, min(2048, int(text_chunk_size or 200))),
            "max_tokens": max(64, min(4096, int(max_tokens or 1024))),
            "temperature": round(max(0.05, min(1.95, float(temperature))), 3),
            "top_p": round(max(0.05, min(1.0, float(top_p))), 3),
            "top_k": max(1, min(200, int(top_k or 30))),
        }
        if seed is not None:
            opts["seed"] = int(seed)
        if multi_reference_cond:
            opts["multi_reference_cond"] = json.dumps(multi_reference_cond, ensure_ascii=False)
        return opts

    def synthesize_tts_fish_s2(
        self,
        text: str,
        ref_audio_path: Optional[Path] = None,
        ref_text: str = "",
        *,
        multi_reference_cond: Optional[List[Dict[str, str]]] = None,
        temperature: float = 0.8,
        top_p: float = 0.8,
        top_k: int = 30,
        max_tokens: int = 1024,
        text_chunk_size: int = 200,
        seed: Optional[int] = None,
        prefer_bf16: bool = False,
        lora_path: Optional[str] = None,
        lora_scale: float = 1.0,
        timeout: int = 240,
    ) -> bytes:
        """Synthesize 44.1 kHz mono WAV speech via Fish Audio S2 Pro (inline tags, zero-shot clone)."""
        clean_text = (text or "").strip()
        if not clean_text:
            raise ValueError("Fish Audio S2 Pro 合成文本不能为空。")
        clean_ref_text = (ref_text or "").strip()
        if ref_audio_path is not None and not clean_ref_text:
            raise ValueError("Fish Audio S2 Pro 零样本克隆必须提供参考音频对应的逐字文本 (ref_text)。")
        eff_addon = self._resolve_fish_s2_addon(prefer_bf16=prefer_bf16)
        lora_opts = self._lora_session_options("fish_audio", lora_path, lora_scale)
        opts = self._build_fish_s2_options(
            multi_reference_cond=multi_reference_cond,
            temperature=temperature,
            top_p=top_p,
            top_k=top_k,
            max_tokens=max_tokens,
            text_chunk_size=text_chunk_size,
            seed=seed,
        )
        with self._infer_lock:
            self.reset_task_cancel()
            self._set_task_state(
                active=True,
                task_type="tts",
                model_id=eff_addon,
                step=1,
                total_steps=2,
                percent=25,
                stage="1/2 · 加载 Fish Audio S2 Pro 模型…",
            )
            try:
                if lora_opts:
                    model_id = self._ensure_addon_loaded(eff_addon, mode="streaming", session_options_override=lora_opts)
                else:
                    model_id = self._ensure_addon_loaded(eff_addon, mode="streaming")
                self._set_task_state(
                    active=True,
                    task_type="tts",
                    model_id=eff_addon,
                    step=2,
                    total_steps=2,
                    percent=65,
                    stage="2/2 · 正在合成 44.1kHz 情绪演技语音…",
                )
                req_obj: Dict[str, Any] = {
                    "text": clean_text,
                    "options": opts,
                }
                if ref_audio_path is not None:
                    req_obj["voice_ref"] = str(Path(ref_audio_path).resolve())
                    req_obj["reference_text"] = clean_ref_text
                payload = {"model": model_id, "request": req_obj}
                res = self._run_task_cancellable(payload, timeout=timeout)
                return self._extract_wav_bytes(res, "Fish Audio S2 Pro")
            finally:
                self._clear_task_state()
                self._finish_task_cancel()

    def synthesize_tts_fish_s2_stream(
        self,
        text: str,
        ref_audio_path: Optional[Path] = None,
        ref_text: str = "",
        *,
        multi_reference_cond: Optional[List[Dict[str, str]]] = None,
        temperature: float = 0.8,
        top_p: float = 0.8,
        top_k: int = 30,
        max_tokens: int = 1024,
        text_chunk_size: int = 200,
        seed: Optional[int] = None,
        prefer_bf16: bool = False,
        lora_path: Optional[str] = None,
        lora_scale: float = 1.0,
        timeout: int = 240,
    ) -> Iterator[bytes]:
        """Stream raw 44.1 kHz mono pcm_s16le chunks from Fish Audio S2 Pro via POST /v1/audio/speech SSE."""
        clean_text = (text or "").strip()
        if not clean_text:
            raise ValueError("Fish Audio S2 Pro 合成文本不能为空。")
        clean_ref_text = (ref_text or "").strip()
        if ref_audio_path is not None and not clean_ref_text:
            raise ValueError("Fish Audio S2 Pro 零样本克隆必须提供参考音频对应的逐字文本 (ref_text)。")
        eff_addon = self._resolve_fish_s2_addon(prefer_bf16=prefer_bf16)
        lora_opts = self._lora_session_options("fish_audio", lora_path, lora_scale)
        opts = self._build_fish_s2_options(
            multi_reference_cond=multi_reference_cond,
            temperature=temperature,
            top_p=top_p,
            top_k=top_k,
            max_tokens=max_tokens,
            text_chunk_size=text_chunk_size,
            seed=seed,
        )

        def _gen() -> Iterator[bytes]:
            with self._infer_lock:
                self.reset_task_cancel()
                self._set_task_state(
                    active=True,
                    task_type="tts",
                    model_id=eff_addon,
                    step=1,
                    total_steps=2,
                    percent=20,
                    stage="1/2 · 加载 Fish Audio S2 Pro 流式模型…",
                )
                try:
                    if lora_opts:
                        model_id = self._ensure_addon_loaded(eff_addon, mode="streaming", session_options_override=lora_opts)
                    else:
                        model_id = self._ensure_addon_loaded(eff_addon, mode="streaming")
                    self._set_task_state(
                        active=True,
                        task_type="tts",
                        model_id=eff_addon,
                        step=2,
                        total_steps=2,
                        percent=60,
                        stage="2/2 · 正在流式输出 44.1kHz 语音…",
                    )
                    payload: Dict[str, Any] = {
                        "model": model_id,
                        "input": clean_text,
                        "stream": True,
                        "stream_format": "sse",
                        "response_format": "pcm",
                        "options": opts,
                    }
                    if ref_audio_path is not None:
                        payload["voice_ref"] = str(Path(ref_audio_path).resolve())
                        payload["reference_text"] = clean_ref_text
                    yield from self._stream_speech_pcm_sse(payload, timeout=timeout)
                finally:
                    self._clear_task_state()
                    self._finish_task_cancel()

        return _gen()

    def synthesize_dialogue_fish_s2(
        self,
        dialogue_text: str,
        speakers: List[dict],
        temperature: float = 0.8,
        top_p: float = 0.8,
        top_k: int = 30,
        seed: Optional[int] = None,
        prefer_bf16: bool = False,
        lora_path: Optional[str] = None,
        lora_scale: float = 1.0,
        timeout: int = 360,
    ) -> bytes:
        """Synthesize native single-pass multi-speaker dialogue via Fish Audio S2 Pro (44.1 kHz mono WAV).

        Each entry in ``speakers`` is ``{"audio": str|Path, "text": str}`` ordered by speaker index
        ``0, 1, ...``; missing ``<|speaker:N|>`` prefixes are added automatically, and ``multi_reference_cond``
        is serialized as a JSON array string alongside ``<|speaker:N|>`` tagged ``dialogue_text``.
        """
        clean_dialogue = (dialogue_text or "").strip()
        if not clean_dialogue:
            raise ValueError("Fish Audio S2 Pro 多角色对话文本不能为空。")
        if not speakers or not isinstance(speakers, (list, tuple)):
            raise ValueError("Fish Audio S2 Pro 多角色对话至少需要提供一位角色的参考音频与文本。")
        cond_entries: List[Dict[str, str]] = []
        for idx, sp in enumerate(speakers):
            if not isinstance(sp, dict):
                raise ValueError(f"speakers[{idx}] must be a dict with 'audio' and 'text'.")
            raw_audio = sp.get("audio")
            raw_text = str(sp.get("text") or "").strip()
            if not raw_audio or not str(raw_audio).strip():
                raise ValueError(f"speakers[{idx}] 缺少参考音频路径 (audio)。")
            if not raw_text:
                raise ValueError(f"speakers[{idx}] 缺少参考音频对应的逐字文本 (text)。")
            tagged_text = raw_text if _FISH_SPEAKER_TAG_RE.search(raw_text) else f"<|speaker:{idx}|>{raw_text}"
            cond_entries.append({
                "audio": str(Path(raw_audio).resolve()),
                "text": tagged_text,
            })

        eff_addon = self._resolve_fish_s2_addon(prefer_bf16=prefer_bf16)
        lora_opts = self._lora_session_options("fish_audio", lora_path, lora_scale)
        opts = self._build_fish_s2_options(
            multi_reference_cond=cond_entries,
            temperature=temperature,
            top_p=top_p,
            top_k=top_k,
            max_tokens=2048,
            text_chunk_size=512,
            seed=seed,
        )
        with self._infer_lock:
            self.reset_task_cancel()
            self._set_task_state(
                active=True,
                task_type="tts",
                model_id=eff_addon,
                step=1,
                total_steps=2,
                percent=22,
                stage="1/2 · 加载 Fish Audio S2 Pro 多角色对戏模型…",
            )
            try:
                if lora_opts:
                    model_id = self._ensure_addon_loaded(eff_addon, mode="streaming", session_options_override=lora_opts)
                else:
                    model_id = self._ensure_addon_loaded(eff_addon, mode="streaming")
                self._set_task_state(
                    active=True,
                    task_type="tts",
                    model_id=eff_addon,
                    step=2,
                    total_steps=2,
                    percent=62,
                    stage="2/2 · 正在原生一段式合成 44.1kHz 多角色对话…",
                )
                payload = {
                    "model": model_id,
                    "request": {
                        "text": clean_dialogue,
                        "options": opts,
                    },
                }
                res = self._run_task_cancellable(payload, timeout=timeout)
                return self._extract_wav_bytes(res, "Fish Audio S2 Pro Dialogue")
            finally:
                self._clear_task_state()
                self._finish_task_cancel()

    def synthesize_tts_indextts25(
        self,
        text: str,
        ref_audio_path: Path,
        emotion_audio_path: Optional[Path] = None,
        emotion_text: str = "",
        emotion_vector: Optional[Any] = None,
        emotion_alpha: float = 0.8,
        duration_scale: Optional[float] = None,
        language: str = "auto",
        seed: Optional[int] = None,
        timeout: int = 240,
    ) -> bytes:
        """Synthesize 22.05 kHz mono WAV speech via IndexTTS-2.5 (required voice_ref, 3 emotion modes, ADR duration_scale)."""
        clean_text = (text or "").strip()
        if not clean_text:
            raise ValueError("IndexTTS-2.5 合成文本不能为空。")
        if ref_audio_path is None:
            raise ValueError("IndexTTS-2.5 需要提供说话人参考音频 (ref_audio_path)。")
        alpha = round(max(0.0, min(1.0, float(emotion_alpha))), 3)

        req_obj: Dict[str, Any] = {
            "text": clean_text,
            "voice_ref": str(Path(ref_audio_path).resolve()),
        }
        opts: Dict[str, Any] = {
            "language": (language or "auto").strip().lower() or "auto",
        }

        # Disentangled emotion priority: emotion_vector > emotion_text > emotion_audio_path
        clean_emo_text = (emotion_text or "").strip()
        if emotion_vector is not None and emotion_vector != "" and emotion_vector != []:
            opts["emotion_vector"] = _format_emotion_vector_8d(emotion_vector)
            opts["emotion_alpha"] = alpha
        elif clean_emo_text:
            req_obj["emotion"] = clean_emo_text
            opts["emotion_alpha"] = alpha
        elif emotion_audio_path is not None:
            req_obj["audio"] = str(Path(emotion_audio_path).resolve())
            opts["emotion_alpha"] = alpha

        if duration_scale is not None:
            ds = float(duration_scale)
            if not math.isfinite(ds) or ds <= 0.0:
                raise ValueError(f"IndexTTS-2.5 duration_scale must be > 0, got {duration_scale!r}.")
            opts["duration_scale"] = round(ds, 4)
        if seed is not None:
            opts["seed"] = int(seed)
        req_obj["options"] = opts

        with self._infer_lock:
            self.reset_task_cancel()
            self._set_task_state(
                active=True,
                task_type="tts",
                model_id="indextts25",
                step=1,
                total_steps=2,
                percent=25,
                stage="1/2 · 加载 IndexTTS-2.5 F16 模型…",
            )
            try:
                model_id = self._ensure_addon_loaded("indextts25", mode="offline")
                self._set_task_state(
                    active=True,
                    task_type="tts",
                    model_id="indextts25",
                    step=2,
                    total_steps=2,
                    percent=65,
                    stage="2/2 · 正在合成 22.05kHz 情绪解耦语音…",
                )
                payload = {"model": model_id, "request": req_obj}
                res = self._run_task_cancellable(payload, timeout=timeout)
                return self._extract_wav_bytes(res, "IndexTTS-2.5")
            finally:
                self._clear_task_state()
                self._finish_task_cancel()

    def _prepare_voxcpm2_inputs(
        self,
        *,
        text: str,
        style: str,
        instructions: str,
        ref_audio_path: Optional[Path],
        ref_text: str,
        guidance_scale: float,
        num_inference_steps: int,
        ultimate_clone: bool,
        retry_badcase: bool,
        seed: Optional[int],
        streaming: bool,
    ) -> Tuple[str, Optional[str], Optional[str], Dict[str, Any]]:
        eff_style = (style or instructions or "").strip()
        clean_ref_text = (ref_text or "").strip()
        is_ultimate = bool(ultimate_clone)
        if is_ultimate:
            if ref_audio_path is None or not clean_ref_text:
                raise ValueError("VoxCPM2 终极克隆 (ultimate_clone=True) 需要同时提供参考音频与参考文本。")
        effective_text = _format_voxcpm2_text(text, eff_style, ultimate_clone=is_ultimate)
        voice_ref = str(Path(ref_audio_path).resolve()) if ref_audio_path is not None else None
        # Mode 2 (Controllable Clone) MUST omit reference_text; Mode 3 (Ultimate Clone) requires it.
        eff_ref_text = clean_ref_text if (is_ultimate and voice_ref is not None) else None
        opts: Dict[str, Any] = {
            "guidance_scale": round(max(0.0, float(guidance_scale)), 3),
            "num_inference_steps": max(1, int(num_inference_steps or 10)),
            "ultimate_clone": is_ultimate,
            "retry_badcase": False if streaming else bool(retry_badcase),
        }
        if not streaming:
            opts["chunk_strategy"] = "continuation"
            opts["text_chunk_mode"] = "tag_aware"
            opts["text_chunk_size"] = 2048
        if seed is not None:
            opts["seed"] = int(seed)
        return effective_text, voice_ref, eff_ref_text, opts

    def synthesize_tts_voxcpm2(
        self,
        text: str,
        style: str = "",
        ref_audio_path: Optional[Path] = None,
        ref_text: str = "",
        *,
        instructions: str = "",
        guidance_scale: float = 2.0,
        num_inference_steps: int = 10,
        ultimate_clone: bool = False,
        retry_badcase: bool = True,
        seed: Optional[int] = None,
        lora_path: Optional[str] = None,
        lora_scale: float = 1.0,
        timeout: int = 240,
    ) -> bytes:
        """Synthesize 48 kHz mono WAV speech via VoxCPM2 (Voice Design, Controllable Clone, Ultimate Clone)."""
        lora_opts = self._lora_session_options("voxcpm2", lora_path, lora_scale)
        eff_text, voice_ref, eff_ref_text, opts = self._prepare_voxcpm2_inputs(
            text=text,
            style=style,
            instructions=instructions,
            ref_audio_path=ref_audio_path,
            ref_text=ref_text,
            guidance_scale=guidance_scale,
            num_inference_steps=num_inference_steps,
            ultimate_clone=ultimate_clone,
            retry_badcase=retry_badcase,
            seed=seed,
            streaming=False,
        )
        with self._infer_lock:
            self.reset_task_cancel()
            self._set_task_state(
                active=True,
                task_type="tts",
                model_id="voxcpm2",
                step=1,
                total_steps=2,
                percent=25,
                stage="1/2 · 加载 VoxCPM2 48kHz 模型…",
            )
            try:
                if lora_opts:
                    model_id = self._ensure_addon_loaded("voxcpm2", mode="offline", session_options_override=lora_opts)
                else:
                    model_id = self._ensure_addon_loaded("voxcpm2", mode="offline")
                self._set_task_state(
                    active=True,
                    task_type="tts",
                    model_id="voxcpm2",
                    step=2,
                    total_steps=2,
                    percent=65,
                    stage="2/2 · 正在合成 48kHz 高清语音…",
                )
                req_obj: Dict[str, Any] = {
                    "text": eff_text,
                    "options": opts,
                }
                if voice_ref is not None:
                    req_obj["voice_ref"] = voice_ref
                if eff_ref_text is not None:
                    req_obj["reference_text"] = eff_ref_text
                payload = {"model": model_id, "request": req_obj}
                res = self._run_task_cancellable(payload, timeout=timeout)
                return self._extract_wav_bytes(res, "VoxCPM2")
            finally:
                self._clear_task_state()
                self._finish_task_cancel()

    def synthesize_tts_voxcpm2_stream(
        self,
        text: str,
        style: str = "",
        ref_audio_path: Optional[Path] = None,
        ref_text: str = "",
        *,
        instructions: str = "",
        guidance_scale: float = 2.0,
        num_inference_steps: int = 10,
        ultimate_clone: bool = False,
        seed: Optional[int] = None,
        lora_path: Optional[str] = None,
        lora_scale: float = 1.0,
        timeout: int = 240,
    ) -> Iterator[bytes]:
        """Stream raw 48 kHz mono pcm_s16le chunks from VoxCPM2 (forces retry_badcase=False)."""
        lora_opts = self._lora_session_options("voxcpm2", lora_path, lora_scale)
        eff_text, voice_ref, eff_ref_text, opts = self._prepare_voxcpm2_inputs(
            text=text,
            style=style,
            instructions=instructions,
            ref_audio_path=ref_audio_path,
            ref_text=ref_text,
            guidance_scale=guidance_scale,
            num_inference_steps=num_inference_steps,
            ultimate_clone=ultimate_clone,
            retry_badcase=False,
            seed=seed,
            streaming=True,
        )

        def _gen() -> Iterator[bytes]:
            with self._infer_lock:
                self.reset_task_cancel()
                self._set_task_state(
                    active=True,
                    task_type="tts",
                    model_id="voxcpm2",
                    step=1,
                    total_steps=2,
                    percent=20,
                    stage="1/2 · 加载 VoxCPM2 48kHz 流式模型…",
                )
                try:
                    if lora_opts:
                        model_id = self._ensure_addon_loaded("voxcpm2", mode="streaming", session_options_override=lora_opts)
                    else:
                        model_id = self._ensure_addon_loaded("voxcpm2", mode="streaming")
                    self._set_task_state(
                        active=True,
                        task_type="tts",
                        model_id="voxcpm2",
                        step=2,
                        total_steps=2,
                        percent=60,
                        stage="2/2 · 正在流式输出 48kHz 语音…",
                    )
                    payload: Dict[str, Any] = {
                        "model": model_id,
                        "input": eff_text,
                        "stream": True,
                        "stream_format": "sse",
                        "response_format": "pcm",
                        "options": opts,
                    }
                    if voice_ref is not None:
                        payload["voice_ref"] = voice_ref
                    if eff_ref_text is not None:
                        payload["reference_text"] = eff_ref_text
                    yield from self._stream_speech_pcm_sse(payload, timeout=timeout)
                finally:
                    self._clear_task_state()
                    self._finish_task_cancel()

        return _gen()

    def extract_notes_rosvot(
        self,
        audio_path: Path,
        output_format: str = "json",
        note_boundary_threshold: float = 0.85,
        word_boundary_threshold: float = 0.5,
        timeout: int = 180,
    ) -> Dict[str, Any]:
        """Extract singing notes & word boundaries via ROSVOT F32."""
        fmt = (output_format or "json").strip().lower()
        if fmt not in ("json", "midi"):
            raise ValueError(f"ROSVOT output_format must be 'json' or 'midi', got {output_format!r}.")
        with self._infer_lock:
            self.reset_task_cancel()
            self._set_task_state(
                active=True,
                task_type="score",
                model_id="rosvot",
                step=1,
                total_steps=2,
                percent=25,
                stage="1/2 · 加载 ROSVOT 歌声转音符模型…",
            )
            try:
                model_id = self._ensure_addon_loaded("rosvot")
                self._set_task_state(
                    active=True,
                    task_type="score",
                    model_id="rosvot",
                    step=2,
                    total_steps=2,
                    percent=65,
                    stage="2/2 · 正在提取人声旋律音符与词边界…",
                )
                payload = {
                    "model": model_id,
                    "request": {
                        "audio": str(Path(audio_path).resolve()),
                        "options": {
                            "output_format": fmt,
                            "note_boundary_threshold": round(max(0.0, min(1.0, float(note_boundary_threshold))), 3),
                            "word_boundary_threshold": round(max(0.0, min(1.0, float(word_boundary_threshold))), 3),
                        },
                    },
                }
                res = self._run_task_cancellable(payload, timeout=timeout)
                raw_text = str(res.get("text") or "")
                notes: List[Any] = []
                if raw_text.strip():
                    try:
                        parsed = json.loads(raw_text)
                        if isinstance(parsed, dict) and isinstance(parsed.get("notes"), list):
                            notes = parsed["notes"]
                        elif isinstance(parsed, list):
                            notes = parsed
                    except ValueError:
                        pass
                midi_bytes = self._extract_midi_artifact(res)
                return {
                    "notes": notes,
                    "notes_json": raw_text,
                    "midi_bytes": midi_bytes,
                    "output_format": fmt,
                    "model_id": "rosvot",
                }
            finally:
                self._clear_task_state()
                self._finish_task_cancel()

    def synthesize_singing_soulx_svs(
        self,
        voice_ref_path: Path,
        reference_metadata_file: Path,
        target_metadata_file: Path,
        control: str = "score",
        num_steps: int = 32,
        guidance_scale: float = 3.0,
        pitch_shift: int = 0,
        auto_pitch_shift: bool = False,
        seed: Optional[int] = None,
        timeout: int = 420,
    ) -> bytes:
        """Synthesize 24 kHz mono singing vocals from score/melody metadata via SoulX-Singer SVS F16."""
        ctrl = (control or "score").strip().lower()
        if ctrl not in ("score", "melody"):
            raise ValueError(f"SoulX-Singer SVS control must be 'score' or 'melody', got {control!r}.")
        with self._infer_lock:
            self.reset_task_cancel()
            self._set_task_state(
                active=True,
                task_type="cover",
                model_id="soulx_singer_svs",
                step=1,
                total_steps=2,
                percent=25,
                stage="1/2 · 加载 SoulX-Singer SVS 乐谱演唱模型…",
            )
            try:
                model_id = self._ensure_addon_loaded("soulx_singer_svs")
                opts: Dict[str, Any] = {
                    "reference_metadata_file": str(Path(reference_metadata_file).resolve()),
                    "target_metadata_file": str(Path(target_metadata_file).resolve()),
                    "control": ctrl,
                    "num_steps": max(1, min(60, int(num_steps or 32))),
                    "guidance_scale": round(max(0.0, min(10.0, float(guidance_scale))), 3),
                    "pitch_shift": max(-24, min(24, int(pitch_shift or 0))),
                    "auto_pitch_shift": bool(auto_pitch_shift),
                }
                if seed is not None:
                    opts["seed"] = int(seed)
                self._set_task_state(
                    active=True,
                    task_type="cover",
                    model_id="soulx_singer_svs",
                    step=2,
                    total_steps=2,
                    percent=65,
                    stage="2/2 · 正在按乐谱与目标声优音色合成 24kHz 演唱…",
                )
                payload = {
                    "model": model_id,
                    "request": {
                        "voice_ref": str(Path(voice_ref_path).resolve()),
                        "options": opts,
                    },
                }
                res = self._run_task_cancellable(payload, timeout=timeout)
                return self._extract_wav_bytes(res, "SoulX-Singer SVS")
            finally:
                self._clear_task_state()
                self._finish_task_cancel()

    def run_vevo2_singing(
        self,
        source_audio_path: Path,
        target_voice_path: Path,
        route: str = "singing_style_conversion",
        style_ref_path: Optional[Path] = None,
        target_text: str = "",
        use_prosody_code: bool = True,
        use_pitch_shift: bool = True,
        source_shift_steps: int = 0,
        num_inference_steps: int = 32,
        audio_chunk_mode: str = "auto",
        audio_chunk_duration_sec: float = 20.0,
        cross_fade_duration_sec: float = 1.0,
        seed: Optional[int] = None,
        timeout: int = 480,
        prosody_ref: Optional[Path] = None,
        style_ref_text: str = "",
    ) -> bytes:
        """Run Vevo2 F16 singing style/timbre conversion, humming-to-singing, or editing (24 kHz mono WAV).

        Always passes explicit ``options.target_voice`` (never ``request.voice_ref``) because
        ``source_audio`` outranks ``voice_ref`` in Vevo2's reference fallback chain.
        """
        eff_route = (route or "singing_style_conversion").strip().lower()
        if eff_route in VEVO2_SVC_ROUTES:
            eff_task = "svc"
        elif eff_route in VEVO2_S2S_ROUTES:
            eff_task = "s2s"
        elif eff_route in VEVO2_TTS_ROUTES:
            eff_task = "tts"
        else:
            raise ValueError(f"Unsupported Vevo2 route: {route!r}")
        with self._infer_lock:
            self.reset_task_cancel()
            self._set_task_state(
                active=True,
                task_type="cover",
                model_id="vevo2",
                step=1,
                total_steps=2,
                percent=22,
                stage="1/2 · 加载 Vevo2 F16 唱腔转换模型…",
            )
            try:
                model_id = self._ensure_addon_loaded("vevo2", task_override=eff_task)
                resolved_source = str(Path(source_audio_path).resolve())
                opts: Dict[str, Any] = {
                    "route": eff_route,
                    "source_audio": resolved_source,
                    "target_voice": str(Path(target_voice_path).resolve()),
                    "use_prosody_code": bool(use_prosody_code),
                    "use_pitch_shift": bool(use_pitch_shift),
                    "source_shift_steps": max(-24, min(24, int(source_shift_steps or 0))),
                    "num_inference_steps": max(1, min(64, int(num_inference_steps or 32))),
                    "audio_chunk_mode": (audio_chunk_mode or "auto").strip() or "auto",
                    "audio_chunk_duration_sec": round(max(5.0, min(60.0, float(audio_chunk_duration_sec or 20.0))), 2),
                    "cross_fade_duration_sec": round(max(0.0, min(5.0, float(cross_fade_duration_sec or 1.0))), 2),
                }
                if prosody_ref is not None:
                    opts["prosody_ref"] = str(Path(prosody_ref).resolve())
                elif eff_route in ("humming_to_singing", "instrument_to_singing"):
                    # Per vevo2/session.cpp:1124-1139, MelodyControl routes require explicit prosody_ref.
                    opts["prosody_ref"] = resolved_source
                if style_ref_path is not None:
                    opts["style_ref"] = str(Path(style_ref_path).resolve())
                if (target_text or "").strip():
                    opts["target_text"] = target_text.strip()
                if (style_ref_text or "").strip():
                    opts["style_ref_text"] = style_ref_text.strip()
                if seed is not None:
                    opts["seed"] = int(seed)
                self._set_task_state(
                    active=True,
                    task_type="cover",
                    model_id="vevo2",
                    step=2,
                    total_steps=2,
                    percent=65,
                    stage="2/2 · Vevo2 正在迁移唱腔风格与目标音色…",
                )
                payload = {
                    "model": model_id,
                    "request": {
                        "options": opts,
                    },
                }
                res = self._run_task_cancellable(payload, timeout=timeout)
                return self._extract_wav_bytes(res, "Vevo2")
            finally:
                self._clear_task_state()
                self._finish_task_cancel()

    def run_vevo2_vc(
        self,
        source_audio: Path,
        target_voice: Optional[Path] = None,
        route: str = "style_preserved_vc",
        prosody_ref: Optional[Path] = None,
        style_ref: Optional[Path] = None,
        target_text: str = "",
        style_ref_text: str = "",
        use_prosody_code: Optional[bool] = None,
        use_pitch_shift: Optional[bool] = None,
        source_shift_steps: int = 0,
        num_inference_steps: int = 32,
        seed: Optional[int] = None,
        timeout: int = 360,
    ) -> bytes:
        """Run Vevo2 speech voice conversion (`task="vc"`) or speech editing (`task="s2s"`, `route="editing"`).

        Always passes explicit ``options.source_audio``, ``options.target_voice``, and ``options.prosody_ref``
        (never ``request.voice_ref``) so Vevo2's reference precedence never shadows ``target_voice``.
        """
        eff_route = (route or "style_preserved_vc").strip().lower()
        if eff_route == "editing":
            eff_task = "s2s"
        elif eff_route in VEVO2_VC_ROUTES:
            eff_task = "vc"
        else:
            raise ValueError(
                f"Unsupported Vevo2 VC/editing route: {route!r} "
                "(expected 'style_preserved_vc', 'style_converted_vc', or 'editing')."
            )
        clean_target_text = (target_text or "").strip()
        if eff_route in ("style_converted_vc", "editing") and not clean_target_text:
            raise ValueError(f"Vevo2 {eff_route} 路由需要填写目标文本 (target_text)。")
        if eff_route == "style_preserved_vc" and target_voice is None:
            raise ValueError("Vevo2 style_preserved_vc 路由需要提供目标音色参考音频 (target_voice)。")

        with self._infer_lock:
            self.reset_task_cancel()
            self._set_task_state(
                active=True,
                task_type="vc",
                model_id="vevo2",
                step=1,
                total_steps=2,
                percent=22,
                stage="1/2 · 加载 Vevo2 F16 语音转换模型…",
            )
            try:
                model_id = self._ensure_addon_loaded("vevo2", task_override=eff_task)
                opts: Dict[str, Any] = {
                    "route": eff_route,
                    "source_audio": str(Path(source_audio).resolve()),
                    "source_shift_steps": max(-24, min(24, int(source_shift_steps or 0))),
                    "num_inference_steps": max(1, min(64, int(num_inference_steps or 32))),
                }
                if target_voice is not None:
                    opts["target_voice"] = str(Path(target_voice).resolve())
                if prosody_ref is not None:
                    opts["prosody_ref"] = str(Path(prosody_ref).resolve())
                if style_ref is not None:
                    opts["style_ref"] = str(Path(style_ref).resolve())
                if clean_target_text:
                    opts["target_text"] = clean_target_text
                if (style_ref_text or "").strip():
                    opts["style_ref_text"] = style_ref_text.strip()
                if use_prosody_code is not None:
                    opts["use_prosody_code"] = bool(use_prosody_code)
                if use_pitch_shift is not None:
                    opts["use_pitch_shift"] = bool(use_pitch_shift)
                if seed is not None:
                    opts["seed"] = max(0, int(seed))
                self._set_task_state(
                    active=True,
                    task_type="vc",
                    model_id="vevo2",
                    step=2,
                    total_steps=2,
                    percent=65,
                    stage="2/2 · Vevo2 正在执行语音风格编辑与换声…" if eff_route == "editing" else "2/2 · Vevo2 正在执行风格化语音转换…",
                )
                payload = {
                    "model": model_id,
                    "request": {
                        "options": opts,
                    },
                }
                res = self._run_task_cancellable(payload, timeout=timeout)
                return self._extract_wav_bytes(res, "Vevo2 VC")
            finally:
                self._clear_task_state()
                self._finish_task_cancel()

    def _reset_seed_vc_if_route_changed(self, target_route: str) -> None:
        """Unload cached SeedVC session if switching routes (seed_vc/session.cpp locks route per prepared session)."""
        if (
            self._loaded_model_id == ADDON_MAP["seed_vc"]["server_model_id"]
            and self._loaded_seed_vc_route
            and self._loaded_seed_vc_route != target_route
        ):
            if self.is_running() and not self._static_server_mode:
                try:
                    self._loopback_request(
                        "/v1/models/unload",
                        payload={"id": self._loaded_model_id},
                        method="POST",
                        timeout=10,
                    )
                except Exception:
                    pass
            self._loaded_model_sig = ""
            self._loaded_seed_vc_route = ""

    def run_seed_vc_svc(
        self,
        source_audio_path: Path,
        target_voice_path: Path,
        pitch_shift: int = 0,
        semitone_shift: Optional[int] = None,
        auto_f0_adjust: bool = False,
        num_inference_steps: int = 30,
        guidance_scale: float = 0.7,
        seed: Optional[int] = None,
        timeout: int = 420,
    ) -> bytes:
        """Run SeedVC F16 singing voice conversion via route='v1_svc' (44.1 kHz BigVGAN WAV)."""
        eff_shift = int(semitone_shift if semitone_shift is not None else pitch_shift)
        with self._infer_lock:
            self.reset_task_cancel()
            self._set_task_state(
                active=True,
                task_type="cover",
                model_id="seed_vc",
                step=1,
                total_steps=2,
                percent=22,
                stage="1/2 · 加载 SeedVC F16 (44.1kHz BigVGAN)…",
            )
            try:
                self._reset_seed_vc_if_route_changed("v1_svc")
                model_id = self._ensure_addon_loaded("seed_vc")
                self._loaded_seed_vc_route = "v1_svc"
                opts: Dict[str, Any] = {
                    "route": "v1_svc",
                    "f0_condition": True,
                    "auto_f0_adjust": bool(auto_f0_adjust),
                    "semitone_shift": max(-24, min(24, eff_shift)),
                    "num_inference_steps": max(1, min(64, int(num_inference_steps or 30))),
                    "inference_guidance_scale": round(float(guidance_scale), 3),
                }
                if seed is not None:
                    opts["seed"] = max(0, int(seed))
                self._set_task_state(
                    active=True,
                    task_type="cover",
                    model_id="seed_vc",
                    step=2,
                    total_steps=2,
                    percent=65,
                    stage="2/2 · SeedVC 正在执行 44.1kHz 高保真歌声转换…",
                )
                payload = {
                    "model": model_id,
                    "request": {
                        "audio": str(Path(source_audio_path).resolve()),
                        "voice_ref": str(Path(target_voice_path).resolve()),
                        "options": opts,
                    },
                }
                res = self._run_task_cancellable(payload, timeout=timeout)
                return self._extract_wav_bytes(res, "SeedVC")
            finally:
                self._clear_task_state()
                self._finish_task_cancel()

    def run_seed_vc_vc(
        self,
        source_audio: Path,
        target_voice: Optional[Path] = None,
        route: str = "v2_vc",
        voice_anonymization: bool = False,
        intelligibility_guidance_scale: float = 0.7,
        similarity_guidance_scale: float = 0.7,
        inference_guidance_scale: float = 0.7,
        duration_scale: float = 1.0,
        f0_condition: Optional[bool] = None,
        auto_f0_adjust: bool = False,
        semitone_shift: int = 0,
        steps: int = 25,
        seed: Optional[int] = None,
        timeout: int = 300,
    ) -> bytes:
        """Run SeedVC F16 speech voice conversion (`task="vc"`: `v2_vc`, `v1_whisper_bigvgan_vc`, `v1_xlsr_hift_vc`).

        Allows ``target_voice=None`` when ``voice_anonymization=True`` on ``v2_vc``; in that mode,
        ``source_audio`` is passed as placeholder ``voice_ref`` to satisfy C++ ``require_target_audio()``
        while ``v2_cfm.cpp`` zeroes both prompt and speaker style conditioning under ``random_voice=true``.
        """
        eff_route = (route or "v2_vc").strip().lower()
        if eff_route not in SEED_VC_VC_ROUTES:
            raise ValueError(
                f"Unsupported SeedVC VC route: {route!r} "
                f"(expected one of {', '.join(sorted(SEED_VC_VC_ROUTES))})."
            )
        dur_scale = float(duration_scale)
        if not math.isfinite(dur_scale) or dur_scale <= 0.0:
            raise ValueError(f"SeedVC duration_scale must be finite and > 0, got {duration_scale!r}.")
        if target_voice is None and not (eff_route == "v2_vc" and bool(voice_anonymization)):
            raise ValueError(
                "SeedVC 语音转换需要提供目标音色参考音频 (target_voice)，仅 v2_vc 匿名变声模式可省略。"
            )
        resolved_source = str(Path(source_audio).resolve())
        resolved_voice_ref = str(Path(target_voice if target_voice is not None else source_audio).resolve())

        with self._infer_lock:
            self.reset_task_cancel()
            self._set_task_state(
                active=True,
                task_type="vc",
                model_id="seed_vc",
                step=1,
                total_steps=2,
                percent=22,
                stage=f"1/2 · 加载 SeedVC ({eff_route}) 语音转换模型…",
            )
            try:
                self._reset_seed_vc_if_route_changed(eff_route)
                model_id = self._ensure_addon_loaded("seed_vc", task_override="vc")
                self._loaded_seed_vc_route = eff_route
                opts: Dict[str, Any] = {
                    "route": eff_route,
                    "num_inference_steps": max(1, min(64, int(steps or 25))),
                    "duration_scale": round(dur_scale, 4),
                }
                if eff_route == "v2_vc":
                    opts["voice_anonymization"] = bool(voice_anonymization)
                    opts["intelligibility_guidance_scale"] = round(float(intelligibility_guidance_scale), 3)
                    opts["similarity_guidance_scale"] = round(float(similarity_guidance_scale), 3)
                else:
                    opts["inference_guidance_scale"] = round(float(inference_guidance_scale), 3)
                    if f0_condition is not None:
                        opts["f0_condition"] = bool(f0_condition)
                    opts["auto_f0_adjust"] = bool(auto_f0_adjust)
                    opts["semitone_shift"] = max(-24, min(24, int(semitone_shift or 0)))
                if seed is not None:
                    opts["seed"] = max(0, int(seed))
                self._set_task_state(
                    active=True,
                    task_type="vc",
                    model_id="seed_vc",
                    step=2,
                    total_steps=2,
                    percent=65,
                    stage="2/2 · SeedVC 正在执行语音匿名化…" if (eff_route == "v2_vc" and voice_anonymization) else "2/2 · SeedVC 正在执行语音音色转换…",
                )
                payload = {
                    "model": model_id,
                    "request": {
                        "audio": resolved_source,
                        "voice_ref": resolved_voice_ref,
                        "options": opts,
                    },
                }
                res = self._run_task_cancellable(payload, timeout=timeout)
                return self._extract_wav_bytes(res, "SeedVC VC")
            finally:
                self._clear_task_state()
                self._finish_task_cancel()

    def transcribe_midi_muscriptor(
        self,
        audio_path: Path,
        instruments: str = "",
        max_tokens: int = 2000,
        model_id: str = "muscriptor_large",
        num_beams: int = 1,
        do_sample: bool = False,
        prelude_forcing: bool = True,
        timeout: int = 300,
    ) -> Dict[str, Any]:
        """Transcribe polyphonic multi-instrument or piano audio into MIDI + note JSON via MuScriptor F32."""
        req_mid = (model_id or "muscriptor_large").strip()
        if req_mid == "auto":
            eff_addon = "muscriptor_large" if self.is_installed("muscriptor_large") else (
                "muscriptor_medium" if self.is_installed("muscriptor_medium") else "muscriptor_large"
            )
        elif req_mid in MUSCRIPTOR_MODEL_IDS:
            eff_addon = req_mid
        else:
            raise ValueError(f"Unsupported MuScriptor model_id: {model_id!r} (expected one of {MUSCRIPTOR_MODEL_IDS})")

        with self._infer_lock:
            self.reset_task_cancel()
            self._set_task_state(
                active=True,
                task_type="score",
                model_id=eff_addon,
                step=1,
                total_steps=2,
                percent=22,
                stage=f"1/2 · 加载 {ADDON_MAP[eff_addon]['label_zh']}…",
            )
            try:
                srv_model_id = self._ensure_addon_loaded(eff_addon)
                opts: Dict[str, Any] = {
                    "output_format": "midi",
                    "max_tokens": max(64, min(8192, int(max_tokens or 2000))),
                    "num_beams": max(1, min(8, int(num_beams or 1))),
                    "do_sample": bool(do_sample),
                    "prelude_forcing": bool(prelude_forcing),
                }
                clean_inst = (instruments or "").strip()
                if clean_inst:
                    opts["instruments"] = clean_inst
                self._set_task_state(
                    active=True,
                    task_type="score",
                    model_id=eff_addon,
                    step=2,
                    total_steps=2,
                    percent=65,
                    stage="2/2 · 正在转录多乐器复调 MIDI 音符…",
                )
                payload = {
                    "model": srv_model_id,
                    "request": {
                        "audio": str(Path(audio_path).resolve()),
                        "options": opts,
                    },
                }
                res = self._run_task_cancellable(payload, timeout=timeout)
                midi_bytes = self._extract_midi_artifact(res)
                if not midi_bytes:
                    raise RuntimeError(f"MuScriptor 未返回有效的 MIDI 产物：{str(res)[:240]}")
                return {
                    "midi_bytes": midi_bytes,
                    "notes_json": str(res.get("text") or ""),
                    "model_id": eff_addon,
                }
            finally:
                self._clear_task_state()
                self._finish_task_cancel()

    def run_qwen3_asr(
        self,
        source_wav: Path,
        language: str = "zh-CN",
        return_timestamps: bool = True,
        model_id: str = "auto",
        timeout: int = 180,
        lora_path: Optional[str] = None,
        lora_scale: float = 1.0,
    ) -> dict:
        lora_opts = self._lora_session_options("qwen3_asr", lora_path, lora_scale)
        with self._infer_lock:
            eff_addon = self.resolve_effective_asr_model(model_id)
            if lora_opts:
                srv_model_id = self._ensure_addon_loaded(eff_addon, session_options_override=lora_opts)
            else:
                srv_model_id = self._ensure_addon_loaded(eff_addon)
            lang_code = _map_qwen3_lang(language)
            payload: Dict[str, Any] = {
                "model": srv_model_id,
                "audio": str(source_wav.resolve()),
                "options": {
                    "return_timestamps": bool(return_timestamps),
                    "audio_chunk_mode": "fixed",
                    "preserve_punctuation": True,
                    "trim_chunk_overlap": True,
                    "clamp_timestamps_to_audio": True,
                },
            }
            if lang_code:
                payload["language"] = lang_code
            _, res = self._loopback_request(
                "/v1/audio/transcriptions/details",
                payload=payload,
                method="POST",
                timeout=timeout,
            )
            return res

    def run_qwen3_forced_align_clips(
        self,
        clips: List[Tuple[Path, str]],
        language: str = "zh-CN",
        timeout: int = 60,
    ) -> List[Optional[dict]]:
        """Align short audio clips (<= ~26s each) directly against known text via Qwen3-ForcedAligner."""
        if not clips:
            return []
        lang_code = _map_qwen3_lang(language) or "zh"
        if lang_code not in QWEN3_FORCED_ALIGNER_SUPPORTED_LANGS:
            return [None for _ in clips]
        results: List[Optional[dict]] = []
        with self._infer_lock:
            srv_model_id = self._ensure_qwen3_aligner_loaded()
            for clip_wav, text in clips:
                clean_text = (text or "").strip()
                if not clean_text or not clip_wav.is_file():
                    results.append(None)
                    continue
                try:
                    _, res = self._loopback_multipart(
                        "/v1/audio/alignments",
                        fields={
                            "model": srv_model_id,
                            "language": lang_code,
                            "text": clean_text,
                        },
                        file_field="file",
                        file_name=clip_wav.name,
                        file_bytes=clip_wav.read_bytes(),
                        content_type="audio/wav",
                        timeout=timeout,
                    )
                    results.append(res)
                except Exception as exc:
                    logger.warning("Qwen3-ForcedAligner clip failed (%s): %s", clip_wav.name, exc)
                    results.append(None)
        return results

    @staticmethod
    def _extract_midi_artifact(res: dict) -> bytes:
        """Extract raw .mid bytes from an audio.cpp /v1/tasks/run artifacts list."""
        artifacts = res.get("artifacts")
        if not isinstance(artifacts, list):
            return b""
        for entry in artifacts:
            if not isinstance(entry, dict):
                continue
            kind = str(entry.get("kind") or "").lower()
            payload = entry.get("payload")
            if "midi" in kind and isinstance(payload, str) and payload.strip():
                try:
                    raw = base64.b64decode(payload, validate=False)
                except (binascii.Error, ValueError):
                    continue
                if raw:
                    return raw
        return b""

    @staticmethod
    def _extract_abc_artifact(res: dict) -> Tuple[str, str, Dict[str, Any]]:
        """Extract an ABC notation score artifact from an audio.cpp /v1/tasks/run response."""
        artifacts = res.get("artifacts")
        if not isinstance(artifacts, list):
            return "", "", {}
        fallback: Tuple[str, str, Dict[str, Any]] = ("", "", {})
        for entry in artifacts:
            if not isinstance(entry, dict):
                continue
            kind = str(entry.get("kind") or "").lower()
            aid = str(entry.get("id") or "")
            meta = entry.get("meta") if isinstance(entry.get("meta"), dict) else {}
            raw_text = ""
            if isinstance(entry.get("text"), str) and entry["text"].strip():
                raw_text = entry["text"]
            elif isinstance(entry.get("payload"), str) and entry["payload"].strip():
                try:
                    raw_text = base64.b64decode(entry["payload"]).decode("utf-8", errors="ignore")
                except (binascii.Error, ValueError):
                    raw_text = ""
            raw_text = raw_text.strip()
            if not raw_text:
                continue
            if "abc" in kind or ("X:" in raw_text and "K:" in raw_text):
                return raw_text, aid, meta
            if not fallback[0] and ("score" in kind or "midi" in kind):
                fallback = (raw_text, aid, meta)
        return fallback

    @staticmethod
    def _extract_semantic_artifact(res: dict) -> str:
        """Extract YuE2 semantic codec JSON array artifact from an audio.cpp /v1/tasks/run response."""
        artifacts = res.get("artifacts")
        if not isinstance(artifacts, list):
            return ""
        for entry in artifacts:
            if not isinstance(entry, dict):
                continue
            aid = str(entry.get("id") or "").strip().lower()
            meta = entry.get("meta") if isinstance(entry.get("meta"), dict) else {}
            fmt = str(meta.get("format") or "").strip().lower()
            if aid != "semantic" and fmt != "yue2-semantic-codec":
                continue
            if isinstance(entry.get("text"), str) and entry["text"].strip():
                return entry["text"].strip()
            payload = entry.get("payload")
            if isinstance(payload, str) and payload.strip():
                try:
                    decoded = base64.b64decode(payload).decode("utf-8", errors="ignore").strip()
                except (binascii.Error, ValueError):
                    decoded = ""
                if decoded:
                    return decoded
        return ""

    @staticmethod
    def _extract_wav_bytes(res: dict, label: str) -> bytes:
        b64 = res.get("audio") or ""
        if not b64:
            outputs = res.get("named_audio_outputs") or []
            if outputs and isinstance(outputs, list):
                b64 = outputs[0].get("audio") or ""
        if not b64:
            raise RuntimeError(f"{label} returned no audio payload: {str(res)[:200]}")
        try:
            wav = base64.b64decode(b64)
        except (binascii.Error, ValueError) as exc:
            raise RuntimeError(f"{label} returned invalid base64 audio.") from exc
        if len(wav) < 44 or not wav.startswith(b"RIFF"):
            raise RuntimeError(f"{label} returned malformed WAV output.")
        return wav

    def is_busy(self) -> bool:
        return self._infer_lock.locked()

    def unload(self, fast: bool = False, force: bool = False) -> dict:
        acquired = self._infer_lock.acquire(timeout=0.2 if fast else 1.5)
        if not acquired and not force:
            return {"running": True, "skipped_busy": True, "loaded_model_id": self._loaded_model_id}
        try:
            self.shutdown(fast=fast or not acquired)
        finally:
            if acquired:
                self._infer_lock.release()
        if fast:
            return {"running": False, "loaded_model_id": "", "memory_mb": 0}
        return self.get_status(force=True)

    def shutdown(self, fast: bool = False) -> None:
        http_timeout = 0.5 if fast else 2.0
        wait_sec = 1.0 if fast else 3.0
        with self._lock:
            if self.is_running():
                try:
                    self._loopback_request(
                        "/v1/tasks/unload_all_models", payload={}, method="POST", timeout=http_timeout
                    )
                except Exception:
                    pass
            proc = self._proc
            self._proc = None
            self._loaded_model_id = ""
            self._loaded_model_sig = ""
            self._loaded_model_params = {}
            self._loaded_model_session_opts = set()
            self._loaded_seed_vc_route = ""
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
                            capture_output=True, check=False, timeout=4, **_subprocess_kwargs(),
                        )
                    else:
                        os.kill(pid, signal.SIGTERM)
                except OSError:
                    pass
            if not IS_WINDOWS and self._find_managed_pids():
                deadline = time.monotonic() + wait_sec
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
