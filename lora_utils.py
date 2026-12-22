"""Lightweight, zero-dependency LoRA validator for ACE-Step 1.5 adapters.

Parses `.safetensors` headers directly with stdlib `struct` + `json` (no PyTorch or
`safetensors` package required). Rejects non-LoRA adapters, DoRA/modules_to_save,
empty/non-floating tensors, out-of-range scales, and mismatched base models.
"""

from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path
import re
import struct
from typing import Any, Dict, Optional, Tuple

_STD_FILENAMES = ("adapter_model.safetensors", "pytorch_lora_weights.safetensors")
_ALLOWED_DTYPES = frozenset({"BF16", "F16", "F32"})
_MAX_HEADER_BYTES = 64 * 1024 * 1024


def resolve_lora_path(raw_path: str) -> Path:
    """Resolve a local `.safetensors` LoRA file or single-adapter directory."""
    txt = str(raw_path or "").strip()
    if not txt:
        raise ValueError("请填写本地 LoRA 文件或目录路径。")
    path = Path(txt).expanduser().resolve(strict=True)
    if path.is_dir():
        candidates = sorted(path.glob("*.safetensors"))
        standard = [p for p in candidates if p.name in _STD_FILENAMES]
        picked = standard or candidates
        if len(picked) != 1:
            raise ValueError("目录中应只包含一个 LoRA `.safetensors` 文件。")
        path = picked[0]
    if path.suffix.lower() != ".safetensors" or not path.is_file():
        raise ValueError("LoRA 必须是本地 `.safetensors` 文件或包含该文件的适配器目录。")
    return path


def _read_safetensors_header(path: Path) -> Dict[str, Any]:
    with path.open("rb") as fh:
        raw_len = fh.read(8)
        if len(raw_len) != 8:
            raise ValueError("LoRA 文件损坏或过短，无法读取 safetensors 头部。")
        (header_len,) = struct.unpack("<Q", raw_len)
        if header_len <= 0 or header_len > _MAX_HEADER_BYTES:
            raise ValueError("LoRA safetensors 头部长度异常。")
        header_bytes = fh.read(header_len)
        if len(header_bytes) != header_len:
            raise ValueError("LoRA safetensors 头部被截断。")
    try:
        header = json.loads(header_bytes.decode("utf-8"))
    except Exception as exc:
        raise ValueError(f"LoRA safetensors 头部 JSON 无效：{exc}") from exc
    if not isinstance(header, dict):
        raise ValueError("LoRA safetensors 头部格式错误。")
    return header


def _compute_lora_identity(path: Path) -> Tuple[str, Dict[str, Any]]:
    cfg_path = path.with_name("adapter_config.json")
    raw_cfg = cfg_path.read_bytes() if path.name == _STD_FILENAMES[0] and cfg_path.is_file() else b""
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while True:
            chunk = fh.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
    # Include adapter_config.json because alpha changes affect output with identical weights.
    if raw_cfg:
        h.update(raw_cfg)
    cfg: Dict[str, Any] = {}
    if raw_cfg:
        try:
            loaded = json.loads(raw_cfg.decode("utf-8"))
            if isinstance(loaded, dict):
                cfg = loaded
        except Exception as exc:
            raise ValueError(f"adapter_config.json 解析失败：{exc}") from exc
    return h.hexdigest(), cfg


def validate_ace_music_lm_lora(
    raw_path: str,
    scale: float = 1.0,
    models_root: Optional[Path] = None,
) -> Dict[str, Any]:
    """Validate a HoppouAI-format ACE Music Flash LM LoRA for audio.cpp GGUF."""
    try:
        eff_scale = float(scale)
    except Exception as exc:
        raise ValueError("LoRA 强度必须是数字。") from exc
    if not math.isfinite(eff_scale) or not (0.0 < eff_scale <= 2.0):
        raise ValueError("LoRA 强度必须大于 0 且不超过 2.0。")

    txt = str(raw_path or "").strip()
    if not txt:
        raise ValueError("请填写本地 ACE Music Flash LM LoRA 文件或目录路径。")
    path = Path(txt).expanduser()
    if not path.is_absolute() and models_root is not None:
        path = Path(models_root) / path
    try:
        path = path.resolve(strict=True)
    except FileNotFoundError as exc:
        raise ValueError(f"找不到指定的 LoRA 路径：{raw_path}") from exc
    if path.is_dir():
        picked = path / "hoppouai-flash-lm-lora.safetensors"
        if not picked.is_file():
            candidates = sorted(path.glob("*.safetensors"))
            if len(candidates) != 1:
                raise ValueError(
                    "HoppouAI Flash LM LoRA 目录中应包含 hoppouai-flash-lm-lora.safetensors。"
                )
            picked = candidates[0]
        path = picked
    if path.suffix.lower() != ".safetensors" or not path.is_file() or path.stat().st_size < 9:
        raise ValueError("LoRA 必须是本地 .safetensors 文件或包含该文件的适配器目录。")

    try:
        header = _read_safetensors_header(path)
    except (OSError, ValueError) as exc:
        raise ValueError(f"LoRA 文件无效：{exc}") from exc
    metadata = header.get("__metadata__") if isinstance(header.get("__metadata__"), dict) else {}
    tensor_keys = [key for key in header if key != "__metadata__"]
    if not tensor_keys:
        raise ValueError("LoRA 文件不包含任何权重张量。")
    for key in tensor_keys:
        info = header.get(key)
        if not isinstance(info, dict):
            raise ValueError(f"LoRA 张量元数据无效：{key}")
        dtype = str(info.get("dtype") or "").upper()
        shape = info.get("shape")
        if dtype not in _ALLOWED_DTYPES or not isinstance(shape, list) or not shape or any(
            not isinstance(dim, int) or dim <= 0 for dim in shape
        ):
            raise ValueError(f"LoRA 张量 {key} 必须为非空浮点矩阵（BF16/F16/F32）。")
    target = str(metadata.get("target", "")).lower()
    if target == "dit":
        raise ValueError("Flash 需要 LM LoRA，不能使用标记为 dit 的适配器。")
    base = str(metadata.get("base_model", "")).lower()
    if "acestep-v15" in base or "yue2" in base:
        raise ValueError("该 LoRA 不是 ACE Music V1 Flash 适配器，不能用于 Flash GGUF。")
    return {
        "path": str(path),
        "name": path.parent.name
        if path.name == "hoppouai-flash-lm-lora.safetensors"
        else path.stem,
        "scale": round(eff_scale, 3),
        "tensor_count": len(tensor_keys),
        "base_model": base,
    }


def validate_ace_step_lora(
    raw_path: str,
    scale: float = 1.0,
    target_dit: Optional[str] = None,
) -> Dict[str, Any]:
    """Validate an ACE-Step 1.5 LoRA adapter file/directory and return normalized metadata."""
    try:
        eff_scale = float(scale)
    except Exception as exc:
        raise ValueError("LoRA 强度必须是数字。") from exc
    if not math.isfinite(eff_scale) or not (0.0 < eff_scale <= 2.0):
        raise ValueError("LoRA 强度必须大于 0 且不超过 2.0。")

    try:
        path = resolve_lora_path(raw_path)
    except FileNotFoundError as exc:
        raise ValueError(f"找不到指定的 LoRA 路径：{raw_path}") from exc

    digest, config = _compute_lora_identity(path)
    peft_type = str(config.get("peft_type") or "LORA").upper()
    if peft_type != "LORA" or any(
        config.get(k) for k in ("use_dora", "alpha_pattern", "fan_in_fan_out", "modules_to_save")
    ):
        raise ValueError("仅支持标准线性 LoRA 适配器（不支持 DoRA / alpha_pattern / modules_to_save）。")

    header = _read_safetensors_header(path)
    metadata = header.get("__metadata__") if isinstance(header.get("__metadata__"), dict) else {}
    tensor_keys = [k for k in header.keys() if k != "__metadata__"]
    if not tensor_keys:
        raise ValueError("LoRA 文件不包含任何权重张量。")

    for key in tensor_keys:
        info = header.get(key)
        if not isinstance(info, dict):
            raise ValueError(f"LoRA 张量元数据无效：{key}")
        dtype = str(info.get("dtype") or "").upper()
        shape = info.get("shape")
        if dtype not in _ALLOWED_DTYPES or not isinstance(shape, list) or not shape or any(
            not isinstance(dim, int) or dim <= 0 for dim in shape
        ):
            raise ValueError(f"LoRA 张量 {key} 必须为非空浮点矩阵（BF16/F16/F32）。")

    base_model = str(config.get("base_model_name_or_path") or metadata.get("base_model") or "").strip().lower()
    if base_model:
        if "yue2" in base_model or "v1-flash" in base_model:
            raise ValueError(f"该 LoRA 适用于 {base_model}，不能用于 ACE-Step 1.5。")
        if target_dit:
            dit_low = target_dit.strip().lower()
            expected_match = re.search(r"acestep-v15-((?:xl-)?(?:turbo|sft|base))", dit_low)
            actual_match = re.search(r"acestep-v15-((?:xl-)?(?:turbo|sft|base))", base_model)
            if expected_match and actual_match and expected_match.group(1) != actual_match.group(1):
                raise ValueError(
                    f"该 LoRA 对应 {actual_match.group(1)}，与当前选择的 DiT（{expected_match.group(1)}）不匹配。"
                )

    name = path.parent.name if path.name in _STD_FILENAMES else path.stem
    return {
        "path": str(path),
        "name": name,
        "scale": round(eff_scale, 3),
        "sha256": digest,
        "tensor_count": len(tensor_keys),
        "base_model": base_model,
    }
