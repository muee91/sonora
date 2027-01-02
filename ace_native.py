"""Model recipes for Sonora's shared ACE process. Keep upstream CLI details here."""

import json
import os
import subprocess
import sys
from pathlib import Path
from functools import lru_cache
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict


@lru_cache(maxsize=1)
def physical_gib():
    if sys.platform == "darwin":
        try:
            return int(subprocess.check_output(
                ["/usr/sbin/sysctl", "-n", "hw.memsize"], timeout=2
            )) // 2**30
        except (OSError, ValueError, subprocess.SubprocessError):
            pass
    return 0


def mlx_budget(gib):
    # Per allocator. Leave upstream quantization and staging decisions intact.
    if not gib or gib >= 32:
        return 2048, 2048
    if gib >= 24:
        return 1536, 1024
    return 768, 512


def flash_parallelism():
    gib = physical_gib()
    return 4 if not gib or gib >= 32 else 2 if gib >= 24 else 1


def environment(root):
    env = {
        k: v
        for k, v in os.environ.items()
        if not k.startswith(("ACEMUSIC_", "XDG_", "PYTHON"))
    }
    env.pop("VIRTUAL_ENV", None)
    env["HOME"] = str(root)
    audio, lm = mlx_budget(physical_gib())
    env["ACEMUSIC_MLX_CACHE_LIMIT_MB"] = str(audio)
    env["ACEMUSIC_MLX_LM_CACHE_LIMIT_MB"] = str(lm)
    return env


class NativeRecipe(BaseModel):
    model_config = ConfigDict(extra="forbid")

    def sources(self):
        for component in self.components():
            prefix, repository, revision = inventory()["_sources"][component]
            for name, size, digest in inventory()[component]:
                remote = Path(name).relative_to(prefix).as_posix()
                yield (
                    name,
                    size,
                    digest,
                    f"https://huggingface.co/{repository}/resolve/{revision}/{remote}",
                )

    def files(self):
        for component in self.components():
            yield from inventory()[component]

    def inspect(self, root):
        # v0.3.2 reports downloaded=false for every dry-run, even complete models.
        # Sonora verifies the digest before publishing the final file.
        from native_storage import location
        base = location(root)
        remaining = partial = 0
        ready = True
        for name, size, digest in self.files():
            path = base / name
            if file_size(path) == size:
                continue
            ready = False
            part = path.with_name(f"{path.name}.{digest}.part")
            saved = file_size(part)
            if saved > size:
                saved = 0
            remaining += size - saved
            partial += saved
        return dict(ready=ready, remaining=remaining, partial=partial)


class FlashPrecisionRecipe(NativeRecipe):
    flash_bits: Literal[8, 16]

    def components(self):
        return ("flash-lm-8bit",) if self.flash_bits == 8 else ("flash-lm-bf16",)


FLASH_PRECISION_FILE = ".flash-precision"


def read_flash_precision(root: Path) -> Literal[4, 8, 16]:
    """Return persisted Flash MLX LM / text-encoder precision, falling back safely to 4-bit."""
    try:
        raw = (Path(root) / FLASH_PRECISION_FILE).read_text(encoding="utf-8").strip()
    except (OSError, UnicodeError):
        return 4
    if raw == "8" and FlashPrecisionRecipe(flash_bits=8).inspect(root)["ready"]:
        return 8
    if raw == "16" and FlashPrecisionRecipe(flash_bits=16).inspect(root)["ready"]:
        return 16
    return 4


def write_flash_precision(root: Path, bits: int) -> Literal[4, 8, 16]:
    """Atomically persist Flash precision choice (4, 8, or 16)."""
    if bits not in (4, 8, 16):
        raise ValueError("Flash 精度仅支持 4、8 或 16（BF16）")
    target_dir = Path(root)
    target_dir.mkdir(parents=True, exist_ok=True)
    target = target_dir / FLASH_PRECISION_FILE
    tmp = target.with_name(f".{FLASH_PRECISION_FILE}.{os.getpid()}.tmp")
    tmp.write_text(str(bits), encoding="utf-8")
    os.replace(tmp, target)
    return bits  # type: ignore[return-value]


class YueRecipe(NativeRecipe):
    model: Literal["yue2"]

    def components(self):
        return ("yue2", "yue2-vae")

    def flags(self):
        return ["--model", self.model]


class StepRecipe(NativeRecipe):
    vae: Literal["official", "scragvae"] = "official"
    lm: Literal["4B", "0.6B"] = "4B"
    dit: Literal["turbo", "sft", "xl-turbo", "xl-sft"] = "xl-sft"

    def flags(self):
        return [
            "--model",
            "ace-step-1.5",
            "--step-lm",
            self.lm,
            "--step-dit",
            self.dit,
            "--step-vae",
            self.vae,
        ]

    def components(self):
        return (
            "shared",
            "official-vae" if self.vae == "official" else self.vae,
            self.lm,
            self.dit,
        )


@lru_cache(maxsize=1)
def inventory():
    # Path, bytes and object ID from acemusic/data/addons.json at the install.sh revision.
    path = Path(__file__).parent / "scripts/flash/native_models.json"
    return json.loads(path.read_text())


def file_size(path):
    try:
        return path.stat().st_size if path.is_file() else 0
    except FileNotFoundError:
        return 0


def _has_flash_only_controls(song) -> bool:
    return any(
        value is not None
        for value in (
            song.plan_caption_prompt,
            song.cfg_scale,
            song.redo,
            song.score_batch,
            song.score_semitones,
            song.score_octaves,
            song.sampling,
        )
    )


def step_payload(song):
    if song.duration is not None and (
        song.duration < 10 or not song.duration.is_integer()
    ):
        raise HTTPException(422, "ACE-Step 需选择自动时长或 10–600 整秒")
    if song.max_duration is not None and (
        song.max_duration < 10
        or song.max_duration > 600
        or not float(song.max_duration).is_integer()
    ):
        raise HTTPException(422, "ACE-Step max_duration 需为 10–600 整秒")
    if song.retake or song.abc or song.score or song.plan_caption or not song.music:
        raise HTTPException(422, "乐谱、编曲预览和分段重做仅适用于 Flash")
    if _has_flash_only_controls(song):
        raise HTTPException(422, "DiT 采样、cfg、批量重做和参考乐谱移调仅适用于 Flash")
    return song.model_dump(
        exclude_none=True,
        include={
            "edit",
            "caption",
            "lyrics",
            "language",
            "duration",
            "max_duration",
            "seed",
            "bpm",
            "keyscale",
            "timesignature",
            "streaming",
            "batch",
        },
    )


def yue_payload(song):
    if song.duration is not None and (
        not song.duration.is_integer() or song.duration > 360
    ):
        raise HTTPException(422, "YuE2 需选择自动时长或 1–360 整秒")
    if song.max_duration is not None and (
        song.max_duration < 1
        or song.max_duration > 360
        or not float(song.max_duration).is_integer()
    ):
        raise HTTPException(422, "YuE2 max_duration 需为 1–360 整秒")
    if (
        song.edit
        or song.source_song_url
        or song.retake
        or song.abc
        or song.plan_caption
        or not song.music
    ):
        raise HTTPException(422, "YuE2 支持歌词和参考乐谱，不能使用音频编辑或独立谱曲")
    if _has_flash_only_controls(song):
        raise HTTPException(422, "Flash 采样、cfg 和参考乐谱移调仅适用于 Flash")
    score = (song.score or "").strip()
    mode = song.yue2_cot or ("melody" if score else "full")
    if mode == "off" and score:
        raise HTTPException(422, "无谱模式不能附加参考乐谱")
    payload = song.model_dump(
        exclude_none=True,
        include={"caption", "lyrics", "duration", "max_duration", "seed", "batch", "language"},
    )
    tags = [song.caption]
    if song.bpm:
        tags.append(f"{song.bpm} BPM")
    if song.keyscale:
        tags.append(song.keyscale)
    if song.timesignature:
        tags.append(f"{song.timesignature}/4")
    caption = ", ".join(tags)
    if (
        not song.caption.strip()
        or len(caption.strip()) + len(song.lyrics.strip()) > 4096
    ):
        raise HTTPException(
            422, "请填写风格描述，描述、编曲参数和歌词合计不能超过 4096 字符"
        )
    payload.update(caption=caption, yue2_cot=mode)
    if score:
        payload["score"] = score
    return payload
