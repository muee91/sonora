"""Sonora-owned Flash worker. Never discover or attach to an external desktop app."""

from song_dispatch import songs
from native_audio import preview, repair, soften_abrupt_tail, validate_wav
from native_lifecycle import RemovalJob, choices, RepairJob, RestoreJob, ComponentRecipe, repairs, recover_moves
from native_storage import StorageJob, location, summary
from native_install import FlashRecipe, RuntimeOnly
from native_install import NativeInstall, resource, version, maintenance_state
from ace_native import (
    FlashPrecisionRecipe,
    StepRecipe,
    YueRecipe,
    environment,
    flash_parallelism,
    read_flash_precision,
    step_payload,
    write_flash_precision,
    yue_payload,
)
import hashlib
import http.client
import json
import logging
import math
import io
import sys
import os
from pathlib import Path
import re
import secrets
import shlex
import shutil
import subprocess
import threading
import time
import uuid

from fastapi import APIRouter, HTTPException, Response, Query
from typing import Literal
from pydantic import BaseModel, Field, field_validator, model_validator

PORT = 23861
ROOT = Path.home() / ".local/share/sonora/flash"


def write_edit_wav(source, out):
    """Keep retained samples at their original level; 4x soft-clip only if peak exceeds 1.0."""
    import wave
    import numpy as np

    if source.is_symlink() or source.parent.is_symlink() or not source.is_file():
        raise HTTPException(422, "找不到编辑后的音频")
    frames, remainder = divmod(source.stat().st_size, 8)
    if remainder or not frames:
        raise HTTPException(422, "音频帧不完整")
    # Copy-on-write preserves the source and handles gaps spanning block boundaries.
    audio = np.memmap(source, dtype="<f4", mode="c", shape=(frames, 2))
    repair(audio)
    max_peak = max(
        (float(np.max(np.abs(audio[o : o + 48000]))) for o in range(0, frames, 48000)),
        default=0.0,
    )
    with wave.open(str(out) if isinstance(out, os.PathLike) else out, "wb") as wav:
        wav.setparams((2, 3, 48000, 0, "NONE", "not compressed"))
        if max_peak <= 1.0:
            for offset in range(0, frames, 48000):
                values = audio[offset : offset + 48000].reshape(-1)
                pcm = np.clip(np.rint(values * 8388608.0), -8388608, 8388607).astype("<i4")
                wav.writeframesraw(pcm.view("u1").reshape(-1, 4)[:, :3].tobytes())
        else:
            from audio_mastering import _CONTEXT, oversampled_soft_clip

            block = 48000 * 4
            for offset in range(0, frames, block):
                end = min(frames, offset + block)
                left = max(0, offset - _CONTEXT)
                right = min(frames, end + _CONTEXT)
                seg = np.array(audio[left:right], dtype=np.float32, copy=True)
                processed = oversampled_soft_clip(seg, threshold_db=-0.1, knee_db=-2.0)
                chunk = processed[offset - left : end - left].reshape(-1)
                pcm = np.clip(np.rint(chunk * 8388608.0), -8388608, 8388607).astype("<i4")
                wav.writeframesraw(pcm.view("u1").reshape(-1, 4)[:, :3].tobytes())


def write_soft_clipped_wav(source, out, threshold: float = 0.98):
    """Export native float32 audio to 24-bit PCM with zero-aliasing linear headroom scaling.

    Never applies 1x un-oversampled nonlinear clipping before the downstream 4x oversampled
    true-peak mastering chain (`normalize_wav_loudness`), eliminating 18 kHz aliasing spurs.
    """
    import wave
    import numpy as np

    if source.is_symlink() or source.parent.is_symlink() or not source.is_file():
        raise HTTPException(422, "找不到生成的音频")
    frames, remainder = divmod(source.stat().st_size, 8)
    if remainder or not frames:
        raise HTTPException(422, "音频帧不完整")
    audio = np.memmap(source, dtype="<f4", mode="c", shape=(frames, 2))
    repair(audio)
    max_peak = max(
        (float(np.max(np.abs(audio[o : o + 48000]))) for o in range(0, frames, 48000)),
        default=0.0,
    )
    scale = (float(threshold) / max_peak) if (max_peak > threshold and threshold > 0) else 1.0
    with wave.open(str(out) if isinstance(out, os.PathLike) else out, "wb") as wav:
        wav.setparams((2, 3, 48000, 0, "NONE", "not compressed"))
        for offset in range(0, frames, 48000):
            values = np.array(audio[offset : offset + 48000].reshape(-1), dtype=np.float32, copy=True)
            if scale != 1.0:
                values *= np.float32(scale)
            pcm = np.clip(np.rint(values * 8388608.0), -8388608, 8388607).astype("<i4")
            wav.writeframesraw(pcm.view("u1").reshape(-1, 4)[:, :3].tobytes())


class StepEdit(BaseModel):
    local_decode: bool | None = None
    fade_ms: int | None = Field(default=None, ge=10, le=500)
    kind: Literal["repaint", "extend"]
    start: float = Field(ge=0, lt=600)
    end: float | None = Field(default=None, gt=0, le=600)


# Only hook the audited ACE 0.5.0 Python ABI. Unknown builds use stock inference.
RUNTIME_ID = "831675c87c4302bca99fd6c05af5a2c73c8701e4fc0b34af0465206091a41cd9"
RUNTIME_FILES = {
    "engine.py": "d65bd1913ff2aec945215f5e5476e46a990e9e3d42829d998a62977cc126a96e",
    "flash.py": "835119772961a0193ecdf7fe07ae51aaafa31327a2df9517f2192c1e1407b6bf",
    "pipeline.py": "dd55bbf805581f02f6d0126b8bb310fdfa3bc695f5819b453c10f9ad8f76a8d2",
    "song_model.py": "52a1fc3fce335b477f2242fd4a9d8e0356ff65515f3635c49c1ea88cd506316c",
    "timeline.py": "a5efb6ac41a9eea04c1e043eb371315f2f3ca1a6bfdfdc593fe4dc70ec7715e1",
    "backend/step15/pipeline.py": "83a804060155b17c49fa519b74103ea8bc95a78e10073a3f25a3223ff7ad1400",
    "backend/step15/streaming.py": "d0e0dcfb11e8b3ed59dd132d73f20018c78077cfaa3dfb4e8571dca9d0df6a0b",
    "backend/step15/mlx.py": "fa59e8636f15cdcf73d24beb96a1839a98dfc8778d81996634c1147c7398ae3a",
    "backend/step15/cover.py": "1f8b6b592c083960aa9fee8ec14181f410511016ed42d2e16568d346657b1d22",
    "backend/step15/lm.py": "bc2741941ce4d62b8cfab85cb53a812894710e6817768766659e274652d3f3ea",
}


def native_adapter(root, step):
    runtime = root / "Library/Application Support/acemusic/runtime" / RUNTIME_ID
    python = runtime / "venv/bin/python"
    script = Path(__file__).resolve().parent / "scripts/flash" / (
        "step_edit.py" if step else "flash_warmup.py"
    )
    try:
        if not (python.is_file() and os.access(python, os.X_OK) and script.is_file()
                and (runtime / "ready").read_text().strip() == RUNTIME_ID):
            return None
        packages = list((runtime / "venv/lib").glob("python*/site-packages/acemusic"))
        if len(packages) != 1:
            return None
        for name, digest in RUNTIME_FILES.items():
            if not step and name.startswith("backend/"):
                continue
            if hashlib.sha256((packages[0] / name).read_bytes()).hexdigest() != digest:
                return None
    except (OSError, UnicodeError):
        return None
    return python, script


def configure_executor(root, env, step):
    adapter = native_adapter(root, step)
    if not adapter:
        return False
    python, script = adapter
    launcher = root / ("step-executor" if step else "flash-executor")
    temp = root / ("." + uuid.uuid4().hex)
    py = shlex.quote(str(python))
    temp.write_text(f"""#!/bin/sh
if [ "$1" = "-m" ] && [ "$2" = "acemusic.engine" ]; then
    shift 2
    exec {py} -I {shlex.quote(str(script))} "$@"
fi
exec {py} -I "$@"
""")
    temp.chmod(0o700)
    temp.replace(launcher)
    env["ACEMUSIC_PYTHON"] = str(launcher)
    return True


class Launch(BaseModel):
    step: StepRecipe | None = None
    yue2: bool = False
    bits: Literal[4, 8, 16] | None = None
    loop_depth: Literal[1, 2, 3] = 2
    lora: str = ""
    scale: float = Field(default=1, gt=0, le=2)
    dit_lora: str = ""
    dit_lora_scale: float = Field(default=1, gt=0, le=2)

    @model_validator(mode="after")
    def _validate_loop_depth(self):
        if (self.step or self.yue2) and self.loop_depth != 2:
            raise ValueError("loop_depth 仅支持 ACE Music Flash")
        if (self.step or self.yue2) and self.bits is not None:
            raise ValueError("bits 仅支持 ACE Music Flash")
        if (self.step or self.yue2) and self.dit_lora.strip():
            raise ValueError("dit_lora 仅支持 ACE Music Flash")
        return self


_LORA_MODEL_MARKERS = (
    ("yue2", "yue2"),
    ("acestep-v15", "step"),
    ("v1-flash", "flash"),
)


def adapter_file(value: str, kind: str = "flash", dit: str | None = None) -> Path:
    if kind not in {"flash", "flash_dit", "step", "yue2"}:
        raise HTTPException(400, "未知的原生引擎 LoRA 类型")
    path = Path(value.strip()).expanduser()
    if not path.is_absolute():
        raise HTTPException(400, "请选择本地 LoRA 文件或 PEFT 目录")
    if path.is_dir():
        files = list(path.glob("*.safetensors"))
        preferred = [
            f
            for f in files
            if f.name
            in ("adapter_model.safetensors", "pytorch_lora_weights.safetensors")
        ]
        candidates = preferred or files
        if len(candidates) != 1:
            raise HTTPException(400, "请选择唯一的 LoRA 权重文件")
        path = candidates[0]
    if path.suffix != ".safetensors" or not path.is_file() or path.stat().st_size < 9:
        raise HTTPException(400, "找不到有效的 LoRA 权重文件")
    label = {
        "flash": "Flash 语言模型",
        "flash_dit": "Flash 音频 DiT",
        "step": "ACE-Step",
        "yue2": "YuE2",
    }[kind]
    # Read only the bounded header. The runtime checks tensor shapes and layer compatibility.
    try:
        with path.open("rb") as stream:
            length = int.from_bytes(stream.read(8), "little")
            if not 2 <= length <= min(8 * 1024 * 1024, path.stat().st_size - 9):
                raise ValueError
            header = json.loads(stream.read(length))
        if not isinstance(header, dict):
            raise ValueError
        metadata = header.pop("__metadata__", {})
        if not isinstance(metadata, dict):
            metadata = {}
        config: dict = {}
        cfg_path = path.with_name("adapter_config.json")
        if path.name == "adapter_model.safetensors" and cfg_path.is_file():
            config = json.loads(cfg_path.read_text(encoding="utf-8"))
            if not isinstance(config, dict):
                raise ValueError
        if str(config.get("peft_type") or "LORA").upper() != "LORA" or any(
            config.get(k)
            for k in ("use_dora", "alpha_pattern", "fan_in_fan_out", "modules_to_save")
        ):
            raise ValueError
        tensor_keys = [key for key in header if key != "__metadata__"]
        if not tensor_keys:
            raise ValueError
        for key in tensor_keys:
            info = header.get(key)
            if not isinstance(info, dict):
                raise ValueError
            dtype = str(info.get("dtype") or "").upper()
            shape = info.get("shape")
            if (
                dtype not in {"BF16", "F16", "F32"}
                or not isinstance(shape, list)
                or not shape
                or any(not isinstance(dim, int) or dim <= 0 for dim in shape)
            ):
                raise ValueError
        target = str(metadata.get("target", "")).lower()
        base = str(
            config.get("base_model_name_or_path") or metadata.get("base_model", "")
        ).lower()
        if kind == "flash" and target == "dit":
            raise ValueError
        if kind == "flash_dit" and target == "lm":
            raise ValueError
        expected_family = "flash" if kind == "flash_dit" else kind
        for marker, expected in _LORA_MODEL_MARKERS:
            if marker in base and expected != expected_family:
                raise ValueError
        if kind == "step" and dit and base:
            variant = re.search(r"acestep-v15-((?:xl-)?(?:turbo|sft))", base)
            if variant and variant.group(1) != str(dit).strip().lower():
                raise ValueError
    except (ValueError, TypeError, AttributeError, OSError, json.JSONDecodeError) as exc:
        raise HTTPException(400, f"请选择适用于 {label} 的 LoRA 权重") from exc
    return path


def session_entry(path: Path, running: bool):
    if not re.fullmatch("[a-f0-9]{32}", path.name) or path.is_symlink():
        return None
    try:
        meta = json.loads((path / "session.json").read_text())
        if meta["id"] != path.name or meta.get("options", {}).get("upload"):
            return None
        opts = meta["options"]
        status = (
            meta["status"] if running else meta.get("saved_status") or meta["status"]
        )
        checkpoint = meta.get("checkpoint") or ""
        paused = bool(
            status == "paused"
            and re.fullmatch(r"compute-[a-f0-9]+\.npz", checkpoint)
            and (path / checkpoint).is_file()
        )
        size = sum(
            f.stat().st_size
            for f in path.rglob("*")
            if not f.is_symlink() and f.is_file()
        )
        return dict(
            id=path.name,
            yue2=opts.get("model") == "yue2",
            step=dict(
                lm=opts.get("step_lm"),
                dit=opts.get("step_dit"),
                vae=opts.get("step_vae", "official"),
            )
            if opts.get("model") == "ace-step-1.5"
            else None,
            title=opts.get("caption", "")[:100],
            status=status,
            updated=meta.get("updated", 0),
            size=size,
            music=bool(opts.get("music")),
            score=bool(opts.get("abc")),
            paused=paused,
            adapter=opts.get("lora") or None,
            samples=meta.get("samples" if running else "saved_samples", 0),
        )
    except (ValueError, TypeError, OSError, KeyError, AttributeError):
        return None


def yue_score(folder):
    """Recover the generated ABC only from this completed YuE2 session."""
    import numpy as np
    import zipfile

    try:
        if folder.resolve() != folder:
            return ""
        meta = json.loads((folder / "session.json").read_text())
        name = meta.get("checkpoint") or ""
        if (
            meta["id"] != folder.name
            or meta["status"] != "complete"
            or not re.fullmatch(r"compute-[a-f0-9]{32}\.npz", name)
        ):
            return ""
        file = folder / name
        if file.is_symlink():
            return ""
        with np.load(file, allow_pickle=False) as saved:
            header = json.loads(saved["metadata"].item())
        if header["id"] != folder.name or header["options"]["model"] != "yue2":
            return ""
        state = header["state"]
        abc = state.get("abc")
        if (
            isinstance(abc, str)
            and len(abc) <= 32000
            and not state.get("abc_truncated")
        ):
            return abc.strip()
    except (
        OSError,
        ValueError,
        KeyError,
        TypeError,
        AttributeError,
        EOFError,
        zipfile.BadZipFile,
    ):
        pass
    return ""


def wav_digest(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


class ReferenceUpload(io.BufferedReader):
    """Bind cache lookup to the bytes actually sent, even if the WAV is replaced."""

    def __init__(self, raw):
        super().__init__(raw)
        self.digest = hashlib.sha256()

    def read(self, size=-1):
        block = super().read(size)
        self.digest.update(block)
        return block


def attach_codes(root, path, upload, digest):
    match = re.fullmatch(r"flash_([a-f0-9]{32})\.wav", path.name)
    if not match:
        return
    versions = root / "outputs/versions"
    source = versions / match[1]
    target = versions / upload
    try:
        if source.resolve() != source or target.resolve() != target or target == source:
            return
        if (source / "sonora.sha256").read_text() == digest:
            with (target / "sonora-source").open("x") as marker:
                marker.write(match[1])
    except (OSError, UnicodeError):
        pass  # Optional cache. Imported and older songs still use audio encoding.


def trash_session(root: Path, session: str, trash: Path):
    validate(session)
    versions = root / "outputs" / "versions"
    path = versions / session
    entry = session_entry(path, False)
    if (
        versions.is_symlink()
        or versions.parent.is_symlink()
        or not entry
        or entry["status"] not in ("complete", "failed", "stopped")
    ):
        raise HTTPException(409, "只能清理已结束的本地会话")
    try:
        path.rename(trash / f"Sonora-Flash-{session}-{uuid.uuid4().hex}")
    except OSError as exc:
        raise HTTPException(409, "无法移至废纸篓，原会话已保留") from exc
    return {"ok": True}


def runtime_present(root):
    return (root / "flash").is_file() and not (root / ".sonora-runtime-stage/.publishing").exists()


class Flash:
    def __init__(self, root=ROOT):
        self.root = root
        self.process = None
        self.lock = threading.RLock()
        self.options = None
        self.memory = None
        self.sessions = set()
        self.references = {}
        self.editable = False
        self.job = None
        self.fallback = None
        self.storage_job = None
        self.last_finished_at = 0.0
        self._saved_cache: dict[tuple[str, str], tuple[int, int, tuple[int, int] | None, dict]] = {}
        self._save_locks: dict[tuple[str, str], threading.Lock] = {}
        self._save_locks_guard = threading.Lock()
        self._autosave_jobs: dict[str, tuple[Path, object, object, object, object]] = {}
        self._autosave_stop = threading.Event()
        self._autosave_thread: threading.Thread | None = None
        self.autosave_interval: float = 2.0

    def invalidate_saved(self, sid: str):
        with self.lock:
            stale = [key for key in self._saved_cache if key[0] == sid]
            for key in stale:
                self._saved_cache.pop(key, None)

    def _get_save_lock(self, key: tuple[str, str]) -> threading.Lock:
        with self._save_locks_guard:
            lock = self._save_locks.get(key)
            if lock is None:
                if len(self._save_locks) > 128:
                    for k, candidate in list(self._save_locks.items()):
                        if not candidate.locked():
                            self._save_locks.pop(k, None)
                lock = threading.Lock()
                self._save_locks[key] = lock
            return lock

    def watch_sessions(self, sids, folder, probe, normalize, touch, on_saved=None):
        with self.lock:
            for sid in sids:
                if isinstance(sid, str) and re.fullmatch("[a-f0-9]{32}", sid):
                    self._autosave_jobs[sid] = (folder, probe, normalize, touch, on_saved)
            if self._autosave_jobs and (
                self._autosave_thread is None or not self._autosave_thread.is_alive()
            ):
                self._autosave_stop.clear()
                self._autosave_thread = threading.Thread(
                    target=self._autosave_loop,
                    name="sonora-flash-autosave",
                    daemon=True,
                )
                self._autosave_thread.start()

    def _autosave_loop(self):
        while not self._autosave_stop.wait(self.autosave_interval):
            with self.lock:
                if not self._autosave_jobs:
                    return
                if not self.running():
                    self._autosave_jobs.clear()
                    return
                items = list(self._autosave_jobs.items())
            for sid, (folder, probe, normalize, touch, on_saved) in items:
                if self._autosave_stop.is_set():
                    return
                try:
                    info = self.request("sessions/" + sid)
                except HTTPException as exc:
                    if exc.status_code == 409 and "Flash 未启动" in str(exc.detail):
                        with self.lock:
                            self._autosave_jobs.pop(sid, None)
                    continue
                except Exception:
                    continue
                status = info.get("status") if isinstance(info, dict) else None
                if status in ("queued", "running", "generating", "planning"):
                    if touch is not None:
                        try:
                            touch("flash")
                        except Exception:
                            pass
                    continue
                if status in ("complete", "stopped"):
                    if touch is not None:
                        try:
                            touch("flash")
                        except Exception:
                            pass
                    opts = info.get("options") if isinstance(info.get("options"), dict) else {}
                    if opts.get("music", True):
                        try:
                            saved = self.save(sid, folder, probe, normalize=normalize)
                            logging.info("Auto-saved completed Flash session %s in background", sid)
                            if on_saved is not None and isinstance(saved, dict):
                                try:
                                    on_saved(saved)
                                except Exception as cb_exc:
                                    logging.warning("Background auto-save callback failed for %s: %s", sid, cb_exc)
                        except Exception as exc:
                            logging.warning("Background auto-save failed for %s: %s", sid, exc)
                    with self.lock:
                        self.finish(sid)
                        self._autosave_jobs.pop(sid, None)
                elif status == "failed":
                    with self.lock:
                        self.finish(sid)
                        self._autosave_jobs.pop(sid, None)

    def installation(self):
        storage = self.storage_job
        moving = bool(storage and storage.is_alive())
        job = self.job
        active = job is not None and job.is_alive()
        initial = isinstance(job, NativeInstall) and job.kind in ("runtime", "flash")
        pending = maintenance_state(self.root) if not active else None
        step_pending = pending and pending.get("kind") == "step"
        fp = job and isinstance(job.recipe, FlashPrecisionRecipe)
        fp_pending = pending and pending.get("kind") == "flash_precision"
        yue = job and isinstance(job.recipe, YueRecipe)
        revision = version(self.root)
        return {
            "installing": active or moving,
            "storageTask": dict(storage.progress, active=moving, error=storage.error,
                                cancelled=storage.cancel.is_set()) if storage else None,
            "nativeTask": dict(job.progress, repair=job.repair, kind=job.kind,
                paused=job.cancel.is_set() and job.progress["stage"] != "complete") if initial else pending if pending and pending.get("kind","flash") in ("runtime","flash") else None,
            "updateAvailable": bool(revision and revision != RUNTIME_ID),
            "canMaintain": resource().is_file(),
            "download": job.recipe.model_dump() if active and not yue and not initial and not fp else None,
            "flashPrecisionTask": dict(
                job.progress,
                bits=job.recipe.flash_bits,
                paused=job.cancel.is_set() and job.progress["stage"] != "complete",
                error=job.error,
                active=active,
            )
            if fp
            else dict(
                stage="paused",
                done=0,
                total=0,
                bits=(pending.get("recipe") or {}).get("flash_bits"),
                paused=True,
                error="",
                active=False,
            )
            if fp_pending
            else None,
            "yuePaused": bool(pending and pending.get("kind") == "yue2"),
            "yueDownloading": bool(active and yue),
            "yueError": job.error if yue else "",
            "speed": job.speed if active else 0,
            "stepTask": {
                "recipe": job.recipe.model_dump(),
                "error": job.error,
                "paused": job.cancel.is_set(),
            }
            if job and not yue and not initial and not fp
            else dict(recipe=pending["recipe"], paused=True, error="") if step_pending else None,
            "error": job.error if initial else "",
        }

    def install(self, repair: bool = False, runtime_only: bool = False):
        return self.install_recipe(RuntimeOnly() if runtime_only else FlashRecipe(), repair)

    def install_recipe(self, recipe, repair=False):
        with self.lock:
            if self.running() or self.installation()["installing"]:
                raise HTTPException(409, "引擎正在运行或安装")
            if sys.platform != "darwin":
                raise HTTPException(400, "当前仅支持 macOS 原生安装")
            if not repair and runtime_present(self.root) and recipe.inspect(self.root)["ready"] and not maintenance_state(self.root):
                return dict(installed=True, **recipe.inspect(self.root))
            if (repair or not (self.root / "flash").is_file()) and not resource().is_file():
                raise HTTPException(409, "缺少 Native 安装资源，请检查安装包")
            self.root.mkdir(exist_ok=True, parents=True)
            self.job = NativeInstall(self.root, native_adapter, RUNTIME_ID, repair, recipe)
            self.job.start()
            return {"installing": True}

    def running(self):
        return self.process is not None and self.process.poll() is None

    def request(self, path, output=None, *, post=False, body=None, audio=None):
        if not self.running():
            raise HTTPException(409, "Flash 未启动")
        conn = http.client.HTTPConnection(
            "127.0.0.1", PORT, timeout=60 if output or post else 15
        )
        try:
            conn.request(
                "POST" if post else "GET",
                "/api/" + path,
                body=audio
                if audio is not None
                else (json.dumps(body or {}).encode() if post else None),
                headers={
                    "Content-Length": str(os.fstat(audio.fileno()).st_size),
                    "X-Filename": "reference.wav",
                }
                if audio is not None
                else {},
            )
            response = conn.getresponse()
            if response.status in (400, 409, 422):
                raise HTTPException(
                    response.status, json.loads(response.read()).get("error", "Flash")
                )
            if response.status not in (200, 201, 202):
                raise HTTPException(502, "Flash 未返回可用数据")
            if output is not None:
                shutil.copyfileobj(response, output)
                return
            return json.loads(response.read())
        except (OSError, http.client.HTTPException, ValueError) as exc:
            raise HTTPException(503, "Flash 服务暂不可用") from exc
        finally:
            conn.close()

    def remove_reference(self, key):
        try:
            self.request(
                "library", post=True, body={"action": "delete_song", "id": key}
            )
        except HTTPException:
            logging.getLogger(__name__).warning(
                "Could not remove temporary Step reference %s", key
            )

    def finish(self, sid):
        if sid in self.sessions:
            self.last_finished_at = time.monotonic()
        self.sessions.discard(sid)
        key = self.references.pop(sid, None)
        if key and key not in self.references.values():
            self.remove_reference(key)

    def create_cover(self, payload, path, duration):
        if not math.isfinite(duration) or duration <= 0 or duration > 600:
            raise HTTPException(422, "请选择不超过 10 分钟的有效原曲")
        edit = payload.get("edit")
        if edit:
            if not self.editable:
                raise HTTPException(409, "当前 Step 运行时不支持原生编辑，请更新运行时")
            start = edit["start"]
            if edit["kind"] == "repaint":
                if not start < (edit.get("end") or 0) <= duration:
                    raise HTTPException(422, "重绘选区超出原曲")
            elif (
                edit.get("end") is not None
                or not 0 < start <= duration
                or payload.get("duration", 0) <= start
            ):
                raise HTTPException(422, "续写起点必须在原曲内且早于目标时长")
        elif payload.get("duration", 0) > max(10, math.ceil(duration)):
            raise HTTPException(422, "改编时长不能超过原曲")
        if not 0 < path.stat().st_size < 300_000_000:
            raise HTTPException(422, "请使用小于 300 MB 的非空音频")
        with ReferenceUpload(path.open("rb", buffering=0)) as stream:
            key = self.request("library/upload", post=True, audio=stream)["id"]
        validate(key)
        if self.editable:
            attach_codes(self.root, path, key, stream.digest.hexdigest())
        try:
            data = self.request(
                "sessions", post=True, body=dict(payload, reference_id=key)
            )
        except HTTPException:
            self.remove_reference(key)
            raise
        for sid in data.get("batch") or [data["id"]]:
            self.references[sid] = key
        return data

    def check(self):
        output = self.request("service/config").get("out")
        if not output or Path(output).resolve() != (self.root / "outputs").resolve():
            raise HTTPException(409, "Flash 端口冲突")

    def start(self, options: Launch):
        with self.lock:
            previous = self.options if self.running() else None
            try:
                result = self._launch(options)
                if previous and previous != options:
                    self.fallback = previous
                return result
            except Exception:
                if previous and previous != options and not self.running():
                    try:
                        self._launch(previous)
                    except Exception:
                        logging.exception("Could not restore previous Native engine")
                raise

    def _launch(self, options: Launch):
        with self.lock:
            if self.installation()["installing"]:
                raise HTTPException(409, "正在维护原生引擎")
            exe = self.root / "flash"
            if not runtime_present(self.root):
                raise HTTPException(
                    409,
                    "请在引擎与设置中安装 ACE 原生引擎",
                )
            if options.yue2 and options.step:
                raise HTTPException(422, "只能选择一个原生引擎")
            recipe = YueRecipe(model="yue2") if options.yue2 else options.step
            kind = "yue2" if options.yue2 else ("step" if options.step else "flash")
            path = None
            dit_path = None
            if recipe:
                if options.lora.strip():
                    path = adapter_file(
                        options.lora,
                        kind=kind,
                        dit=str(options.step.dit) if options.step else None,
                    )
                if not self.running() or self.options != options:
                    if not recipe.inspect(self.root)["ready"]:
                        raise HTTPException(409, "请先下载所选模型组件")
            else:
                if options.lora.strip():
                    path = adapter_file(options.lora, kind="flash")
                if options.dit_lora.strip():
                    dit_path = adapter_file(options.dit_lora, kind="flash_dit")
            effective_bits = None
            if not recipe:
                if not FlashRecipe().inspect(self.root)["ready"]:
                    raise HTTPException(409, "请先安装 Flash 模型")
                effective_bits = (
                    options.bits
                    if options.bits is not None
                    else read_flash_precision(self.root)
                )
                if (
                    effective_bits in (8, 16)
                    and not FlashPrecisionRecipe(flash_bits=effective_bits).inspect(self.root)["ready"]
                ):
                    label = "BF16" if effective_bits == 16 else "8-bit"
                    raise HTTPException(409, f"请先下载 Flash {label} 权重")
                options = options.model_copy(update={"bits": effective_bits})
            if self.process is not None and not self.running():
                self.close()
            if self.running():
                self.check()
                if self.options != options:
                    self.release()
                elif self.request("info").get("readiness") in ("failed", "error"):
                    self.release()
                else:
                    return {"port": PORT}
            args = [
                str(exe),
                "serve",
                "--port",
                str(PORT),
                "--models",
                str(location(self.root)),
                "--out",
                str(self.root / "outputs"),
            ]
            if path is not None:
                args += ["--lora", str(path), "--lora-scale", str(options.scale)]
            if dit_path is not None:
                args += ["--dit-lora", str(dit_path), "--dit-lora-scale", str(options.dit_lora_scale)]
            args += (
                recipe.flags()
                if recipe
                else [
                    "--model",
                    "flash",
                    "--bits",
                    str(effective_bits),
                    "--loop-depth",
                    str(options.loop_depth),
                ]
            )
            env = environment(self.root)
            adapted = not options.yue2 and configure_executor(self.root, env, bool(options.step))
            self.editable = bool(options.step and adapted)
            with (self.root / "worker.log").open("wb") as log:
                self.process = subprocess.Popen(
                    args, cwd=self.root, env=env, stdout=log, stderr=subprocess.STDOUT
                )
            self.memory = None
            self.options = options
            for _ in range(150):
                time.sleep(0.2)
                if not self.running():
                    break
                try:
                    self.check()
                    return {"port": PORT}
                except HTTPException as exc:
                    if exc.status_code == 409:
                        break
            self.close()
            raise HTTPException(
                503, f"启动失败，请检查端口 {PORT} 和 {self.root}/worker.log"
            )

    def poll_engine(self):
        with self.lock:
            state = self.request("info") if self.running() else {}
            if state.get("readiness") == "ready":
                self.fallback = None
            if (self.fallback and not self.sessions and not state.get("busy")
                    and (not self.running() or state.get("readiness") in ("error", "failed"))):
                previous = self.fallback
                self.close()
                self._launch(previous)
                # The failed request must not submit work to the restored engine.
                return {"readiness": "failed"}
            if self.process is not None and not self.running():
                self.close()
            return state

    def close(self, fast: bool = False):
        with self.lock:
            if self.running():
                self.process.terminate()
                try:
                    self.process.wait(timeout=1.2 if fast else 6)
                except subprocess.TimeoutExpired:
                    self.process.kill()
                    self.process.wait()
            self.process = None
            self.fallback = None
            self.options = None
            self.memory = None
            self.editable = False
            self.last_finished_at = 0.0
            self.references.clear()
            self.sessions.clear()
            self._autosave_stop.set()
            self._autosave_jobs.clear()

    def _safe_session_dir(self, session: str):
        validate(session)
        versions = self.root / "outputs" / "versions"
        session_dir = versions / session
        if (
            versions.is_symlink()
            or versions.parent.is_symlink()
            or session_dir.is_symlink()
            or not session_dir.is_dir()
        ):
            return None
        try:
            if session_dir.resolve().parent != versions.resolve():
                return None
        except OSError:
            return None
        return session_dir

    def _read_disk_abc(self, session_dir: Path) -> str:
        path = session_dir / "events.jsonl"
        if path.is_symlink() or not path.is_file():
            return ""
        score = ""
        try:
            with path.open(encoding="utf-8") as events:
                for line in events:
                    try:
                        event = json.loads(line)
                    except ValueError:
                        continue
                    if isinstance(event, dict) and event.get("event") == "abc":
                        score = event.get("text", "")
        except OSError:
            return ""
        return score

    def _load_terminal_session_from_disk(self, session: str) -> dict:
        session_dir = self._safe_session_dir(session)
        if session_dir is None:
            raise HTTPException(409, "Flash 未启动")
        meta_path = session_dir / "session.json"
        if meta_path.is_symlink() or not meta_path.is_file():
            raise HTTPException(409, "Flash 未启动")
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise HTTPException(409, "Flash 未启动") from exc
        if not isinstance(meta, dict) or meta.get("id") != session:
            raise HTTPException(409, "Flash 未启动")
        opts = meta.get("options") if isinstance(meta.get("options"), dict) else {}
        if opts.get("upload"):
            raise HTTPException(409, "Flash 未启动")
        status = meta.get("saved_status") or meta.get("status")
        if status not in ("complete", "stopped"):
            raise HTTPException(409, "Flash 未启动")
        audio_path = session_dir / "audio.f32"
        try:
            if audio_path.is_symlink() or not audio_path.is_file() or audio_path.stat().st_size <= 0:
                raise HTTPException(409, "Flash 未启动")
        except OSError as exc:
            raise HTTPException(409, "Flash 未启动") from exc
        title = str(opts.get("caption") or "")[:100]
        song_path = session_dir / "song.json"
        if not song_path.is_symlink() and song_path.is_file():
            try:
                song_meta = json.loads(song_path.read_text(encoding="utf-8"))
                if isinstance(song_meta, dict) and isinstance(song_meta.get("title"), str) and song_meta["title"].strip():
                    title = song_meta["title"].strip()
            except (OSError, ValueError):
                pass
        return {"status": status, "options": opts, "song": {"title": title}}

    def _read_terminal_events_from_disk(self, session: str, since: int) -> dict:
        session_dir = self._safe_session_dir(session)
        if session_dir is None:
            raise HTTPException(409, "Flash 未启动")
        meta_path = session_dir / "session.json"
        if meta_path.is_symlink() or not meta_path.is_file():
            raise HTTPException(409, "Flash 未启动")
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise HTTPException(409, "Flash 未启动") from exc
        if not isinstance(meta, dict) or meta.get("id") != session:
            raise HTTPException(409, "Flash 未启动")
        status = meta.get("saved_status") or meta.get("status")
        if status not in ("complete", "stopped", "failed"):
            raise HTTPException(409, "Flash 未启动")
        events_list = []
        events_path = session_dir / "events.jsonl"
        if not events_path.is_symlink() and events_path.is_file():
            try:
                with events_path.open(encoding="utf-8") as stream:
                    for line in stream:
                        try:
                            ev = json.loads(line)
                        except ValueError:
                            continue
                        if isinstance(ev, dict) and type(ev.get("seq")) is int and ev["seq"] > since:
                            events_list.append(ev)
                            if len(events_list) >= 256:
                                break
            except OSError:
                pass
        return {"status": status, "events": events_list}

    def read_events(self, session, since):
        # The runtime can accept a session before creating its event file.
        for delay in (0.05, 0.1, 0.2, 0.4, 0):
            try:
                return self.request(f"sessions/{session}/events?since={since}&progress=1")
            except HTTPException as exc:
                if exc.status_code == 409 and "Flash 未启动" in str(exc.detail):
                    return self._read_terminal_events_from_disk(session, since)
                if (not delay or since or session not in self.sessions or exc.status_code != 400
                        or "No such file or directory" not in str(exc.detail)):
                    raise
                time.sleep(delay)

    def observe_memory(self, session, events):
        with self.lock:
            if session not in self.sessions:
                return
            for event in events:
                stats = event.get("mlx_memory_mib")
                if isinstance(stats, dict) and all(
                    type(stats.get(k)) is int and stats[k] >= 0
                    for k in ("active", "cache", "peak")
                ):
                    self.memory = {k: stats[k] for k in ("active", "cache", "peak")}

    def collect_finished(self):
        # A client may stop polling while the engine drains a cancelled batch.
        for sid in tuple(self.sessions):
            if self.request("sessions/" + sid)["status"] in (
                "failed",
                "complete",
                "stopped",
            ):
                self.finish(sid)

    def require_idle(self, *, grace_sec: float = 0.0):
        with self.lock:
            if self.running():
                self.check()
                info = self.request("info")
                self.collect_finished()
                if (
                    self.sessions
                    or info.get("busy")
                    or info.get("running")
                    or info.get("queued")
                    or info.get("readiness") in ("loading", "warming")
                ):
                    raise HTTPException(409, "请先停止生成或等待完成")
                if (
                    grace_sec > 0
                    and self.last_finished_at > 0
                    and (time.monotonic() - self.last_finished_at) < grace_sec
                ):
                    raise HTTPException(409, "刚完成生成，暂保留引擎")

    def release(self, *, idle_grace_sec: float = 0.0):
        with self.lock:
            self.require_idle(grace_sec=idle_grace_sec)
            self.close()
            return {"ok": True}

    def save(self, session, folder, probe, normalize=None):
        if not re.fullmatch("[a-f0-9]{32}", session):
            raise HTTPException(400, "无效的歌曲编号")
        folder_key = str(folder.resolve())
        key = (session, folder_key)
        dest = folder / f"flash_{session}.wav"
        session_dir = self.root / "outputs/versions" / session
        session_meta = session_dir / "session.json"

        def _read_meta_sig() -> tuple[int, int] | None:
            try:
                if session_meta.is_file() and not session_meta.is_symlink():
                    mst = session_meta.stat()
                    return (mst.st_size, mst.st_mtime_ns)
            except OSError:
                pass
            return None

        # Serialize duplicate saves for the same (session, folder) without holding self.lock across
        # 5-20s of PCM export, tail fade, two-pass FFmpeg mastering, and SHA-256 digesting — keeping
        # /events, /status, /pause, and /stop responsive while batch takes stream in parallel.
        with self._get_save_lock(key):
            meta_sig = _read_meta_sig()
            with self.lock:
                cached = self._saved_cache.get(key)
                if cached is not None:
                    if dest.is_file() and not dest.is_symlink() and cached[2] == meta_sig:
                        try:
                            st = dest.stat()
                            if (st.st_size, st.st_mtime_ns) == (cached[0], cached[1]):
                                return dict(cached[3])
                        except OSError:
                            pass
                    self._saved_cache.pop(key, None)
                route = "sessions/" + session
                online = True
                try:
                    self.check()
                    data = self.request(route)
                except HTTPException as exc:
                    if exc.status_code != 409 or "Flash 未启动" not in str(exc.detail):
                        raise
                    online = False
                    data = self._load_terminal_session_from_disk(session)
            if data["status"] not in ("complete", "stopped"):
                raise HTTPException(409, "请选择已完成或已停止的歌曲")
            opts = data["options"]
            score = opts.get("score") or ""
            if (
                opts.get("model") == "yue2"
                and not score
                and opts.get("yue2_cot") != "off"
            ):
                score = yue_score(session_dir)
            if opts.get("abc"):
                if online and data["status"] == "complete":
                    try:
                        score = (
                            self.request(route + "/score", post=True).get("abc") or score
                        )
                    except Exception:
                        pass  # A missing score must not discard playable audio.
                if not score:
                    # Stopped sessions and failed/offline /score calls still have emitted ABC tokens in events.jsonl.
                    score = self._read_disk_abc(session_dir)
            folder.mkdir(parents=True, exist_ok=True)
            tmp = folder / f".{uuid.uuid4().hex}.wav"
            norm_ok = True
            try:
                raw_f32 = session_dir / "audio.f32"
                with tmp.open("xb") as out:
                    if opts.get("edit"):
                        write_edit_wav(raw_f32, out)
                    elif raw_f32.is_file() and not raw_f32.is_symlink():
                        write_soft_clipped_wav(raw_f32, out)
                    elif not online:
                        write_soft_clipped_wav(raw_f32, out)
                    else:
                        self.request(route + "/wav", out)
                validate_wav(tmp)
                edit_kind = opts.get("edit", {}).get("kind") if isinstance(opts.get("edit"), dict) else None
                is_extend = edit_kind == "extend"
                if not opts.get("edit") or is_extend:
                    try:
                        if soften_abrupt_tail(tmp):
                            logging.info("Applied smooth tail fade-out to abrupt ending in %s", session)
                    except Exception:
                        logging.warning("Skipped abrupt-tail fade for %s", session)
                if edit_kind != "repaint" and normalize is not None:
                    norm_ok = False
                    try:
                        norm_res = normalize(tmp)
                        # normalize_wav_loudness returns float gain on success and False on FFmpeg failure;
                        # test hooks returning None (side-effect callbacks) remain treated as success.
                        norm_ok = norm_res is not False
                        if not norm_ok:
                            logging.warning("Loudness normalization failed for %s; skipping _saved_cache", session)
                    except Exception:
                        logging.warning("Skipped loudness normalization for %s", session)
                duration = probe(tmp)
                if not duration or duration <= 0:
                    raise HTTPException(422, "没有可保存的音频")
                cache = (
                    norm_ok
                    and opts.get("model") == "ace-step-1.5"
                    and data["status"] == "complete"
                )
                digest = wav_digest(tmp) if cache else None
                tmp.replace(dest)
                if digest:
                    marker = session_dir / "sonora.sha256"
                    try:
                        if marker.resolve() == marker:
                            marker.write_text(digest)
                    except OSError:
                        logging.warning("Could not cache Step export digest")
            finally:
                tmp.unlink(missing_ok=True)
            result = dict(
                id="flash-" + session,
                title=data["song"]["title"],
                audioUrl="/workspace_audio/songs/" + dest.name,
                stylePrompt=opts.get("caption", ""),
                lyrics=opts.get("lyrics", ""),
                seed=opts.get("seed"),
                duration=duration,
                modelId="yue2_native"
                if opts.get("model") == "yue2"
                else "step_native"
                if opts.get("model") == "ace-step-1.5"
                else "flash_native",
                route=opts.get("edit", {}).get("kind")
                or ("cover" if opts.get("reference_id") else "text2music"),
                yue2Mode=opts.get("yue2_cot"),
                stepLm=opts.get("step_lm"),
                stepDit=opts.get("step_dit"),
                stepVae=opts.get("step_vae", "official")
                if opts.get("step_lm")
                else None,
                instrumental=not opts.get("lyrics"),
                language=opts.get("language") or "auto",
                bpm=opts.get("bpm"),
                keyscale=opts.get("keyscale"),
                timesignature=(
                    str(opts["timesignature"]) if opts.get("timesignature") else None
                ),
                abcScore=score,
            )
            # Never pin an unnormalized WAV in _saved_cache: a retry once FFmpeg recovers must re-master.
            if norm_ok:
                try:
                    st = dest.stat()
                    with self.lock:
                        self._saved_cache[key] = (
                            st.st_size,
                            st.st_mtime_ns,
                            meta_sig,
                            dict(result),
                        )
                        if len(self._saved_cache) > 64:
                            oldest_key = next(iter(self._saved_cache))
                            self._saved_cache.pop(oldest_key, None)
                except OSError:
                    pass
            return result

worker = Flash()


_PROMPT_LINE_MARKS = "\ufeff\u200b\u200c\u200d\u200e\u200f\u061c\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069"


def _effective_prompt_lyrics(lyrics: str) -> str:
    """Mirror the official LM contract: normalize lines and map instrumental lyrics to [Instrumental]."""
    text = str(lyrics or "").lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    lines = [line.strip() for line in text.splitlines()]
    meaningful = False
    for line in lines:
        stripped = line.strip().strip(_PROMPT_LINE_MARKS).strip()
        if not stripped:
            continue
        if re.fullmatch(r"\[\s*\*\s*\]", stripped):
            continue
        if re.fullmatch(r"(?:\[\d{1,2}:\d{2}\]\s*)*(?:\[[^]]+\]\s*)+", stripped):
            continue
        meaningful = True
        break
    return "\n".join(lines) if meaningful else "[Instrumental]"


class Composition(BaseModel):
    yue2_cot: Literal["full", "melody", "off"] | None = None
    edit: StepEdit | None = None
    source_song_url: str | None = Field(default=None, min_length=1, max_length=1024)
    step: StepRecipe | None = None
    yue2: bool = False
    caption: str = Field(min_length=1, max_length=4096)
    lyrics: str = Field(default="", max_length=16000)
    language: str | None = Field(default=None, max_length=10)
    duration: float | None = Field(default=None, gt=0, le=600)
    max_duration: float | None = Field(default=None, ge=0.08, le=600)
    seed: int | None = Field(default=None, ge=0)
    bpm: int | None = Field(default=None, ge=40, le=240)
    keyscale: str | None = Field(default=None, max_length=32)
    timesignature: int | None = Field(default=None, ge=2, le=12)
    score: str | None = Field(default=None, max_length=32000)
    abc: bool = False
    streaming: bool = True
    music: bool = True
    plan_caption: str | None = Field(default=None, max_length=2048)
    plan_caption_prompt: bool | None = None
    cfg_scale: float | None = Field(default=None, ge=1, le=20)
    redo: Literal[12, 16, 32] | None = None
    score_batch: Literal[4, 8] | None = None
    score_semitones: int | None = Field(default=None, ge=-12, le=12)
    score_octaves: int | None = Field(default=None, ge=-2, le=2)
    sampling: dict[str, dict[str, float | int]] | None = None
    steps: int = Field(default=24, ge=1, le=100)
    sampler: Literal["euler", "euler50", "euler16", "ab3", "midpoint"] = "midpoint"
    batch: int = Field(default=1, ge=1, le=4)
    concurrency: int = Field(default=1, ge=1, le=4)
    retake: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")
    abc_prefix: str | None = Field(default=None, min_length=1, max_length=32000)
    seconds: float | None = Field(default=None, gt=0, le=600)

    @field_validator("sampling")
    @classmethod
    def _validate_sampling(cls, value):
        if value is None:
            return value
        ranges = {
            "temperature": (0.05, 2.0),
            "top_k": (1, 1000),
            "top_p": (0.01, 1.0),
            "penalty": (1.0, 2.0),
            "window": (0, 100),
        }
        cleaned: dict[str, dict[str, float | int]] = {}
        for stage, params in value.items():
            if stage not in ("plan", "abc", "music"):
                raise ValueError("采样参数仅支持 plan、abc 和 music 阶段")
            if not isinstance(params, dict):
                raise ValueError("sampling 各阶段参数必须是对象")
            stage_clean: dict[str, float | int] = {}
            for name, raw in params.items():
                if name not in ranges:
                    raise ValueError(f"未知的采样参数：{name}")
                if isinstance(raw, bool) or not isinstance(raw, (int, float)):
                    raise ValueError(f"采样参数 {name} 必须是数字")
                low, high = ranges[name]
                numeric = float(raw)
                if not math.isfinite(numeric) or not low <= numeric <= high:
                    raise ValueError(f"采样参数 {name} 必须在 {low} 到 {high} 之间")
                if name in ("top_k", "window"):
                    if not numeric.is_integer():
                        raise ValueError(f"采样参数 {name} 必须是整数")
                    stage_clean[name] = int(numeric)
                else:
                    stage_clean[name] = numeric
            cleaned[stage] = stage_clean
        return cleaned

    @model_validator(mode="after")
    def _validate_prompt_budget(self):
        plan_caption = " ".join((self.plan_caption or "").split())
        if len(plan_caption) > 2048:
            raise ValueError("编曲提示词（plan_caption）不能超过 2048 字符")
        if plan_caption:
            if plan_caption.casefold() in {"n/a", "none", "null"}:
                raise ValueError("编曲提示词（plan_caption）必须是有效描述，不能填写 N/A 或空占位符")
            if re.search(r"</?think>|<\|[^|]*\|>", plan_caption):
                raise ValueError("编曲提示词（plan_caption）不能包含 </think> 等模型标记")
        if self.plan_caption_prompt is True and not plan_caption:
            raise ValueError("启用严格编曲提示时必须填写 plan_caption")
        if not self.step and not self.yue2 and not self.retake:
            # Official validate_options: caption + raw lyrics must fit 4096 characters.
            if len(self.caption.strip()) + len(self.lyrics.strip()) > 4096:
                raise ValueError("曲风描述与歌词合计不能超过 4096 字符")
            if self.plan_caption_prompt is True:
                # Official strict prepare_user_prompt: headings add 21 characters.
                effective = _effective_prompt_lyrics(self.lyrics)
                if 21 + len(plan_caption) + len(effective) > 4096:
                    raise ValueError("编曲提示词、歌词及固定标题合计不能超过 4096 字符")
        if (self.score_semitones is not None or self.score_octaves is not None) and not (self.score or "").strip():
            raise ValueError("使用乐谱移调（半音/八度）前必须提供参考乐谱")
        return self


class RepairRequest(BaseModel):
    component: str = Field(max_length=64)
    path: str


class RemovalRequest(BaseModel):
    token: str = Field(pattern=r"^[a-f0-9]{64}$")


class StorageRequest(BaseModel):
    path: str
    copy_models: bool = False


class FlashPrecisionRequest(BaseModel):
    bits: Literal[4, 8, 16]


def router(folder, probe, activate, touch, resolve_audio=None, models_dir=None, transcribe_score=None, normalize=None, on_saved=None):
    routes = APIRouter(prefix="/api/music/flash")

    @routes.post("/release")
    def release_engine():
        return worker.release()

    routes.post("/install")(worker.install)

    @routes.get("/models/storage")
    def storage():
        return dict(summary(worker.root), removals=choices(worker.root), repairs=repairs(worker.root),
                    restores=[dict(token=t, count=len(rows)) for t, _, rows in recover_moves(worker.root, Path.home()/".Trash")],
                    unified=str(models_dir / "ace-native") if models_dir else None)

    def require_idle():
        if worker.running() or worker.sessions or worker.installation()["installing"] or maintenance_state(worker.root):
            raise HTTPException(409, "请先释放引擎并完成当前任务")
        if any(row and row["paused"] for row in (
            session_entry(path, False) for path in (worker.root / "outputs/versions").glob("*")
        )):
            raise HTTPException(409, "有暂停的原生任务，请先处理会话")

    def start_storage(job):
        worker.job = None
        worker.storage_job = job
        job.start()
        return {"installing": True}

    @routes.post("/models/restore")
    def restore_models(request: RemovalRequest):
        with worker.lock:
            require_idle()
            return start_storage(RestoreJob(worker.root, request.token, Path.home()/".Trash"))

    @routes.post("/models/repair")
    def repair_models(request: RepairRequest):
        with worker.lock:
            require_idle()
            if request.path != str(location(worker.root)) or not any(
                item["component"] == request.component for item in repairs(worker.root)
            ):
                raise HTTPException(409, "组件已变化，请刷新后重试")
            return start_storage(RepairJob(worker.root, ComponentRecipe(component=request.component)))

    @routes.post("/models/trash")
    def remove_models(request: RemovalRequest):
        with worker.lock:
            require_idle()
            if not any(item["token"] == request.token for item in choices(worker.root)):
                raise HTTPException(409, "模型目录已变化，请刷新后重试")
            return start_storage(RemovalJob(worker.root,request.token,Path.home()/".Trash"))

    @routes.post("/models/storage")
    def change_storage(request: StorageRequest):
        with worker.lock:
            if worker.running() or worker.installation()["installing"] or (maintenance_state(worker.root) and location(worker.root).is_dir()):
                raise HTTPException(409, "请先释放引擎并完成当前安装")
            target = Path(request.path)
            if models_dir and target == models_dir / "ace-native":
                target.mkdir(parents=True, exist_ok=True)
            if not target.is_absolute() or not target.is_dir():
                raise HTTPException(422, "请选择现有的绝对路径")
            worker.root.mkdir(parents=True,exist_ok=True)
            worker.job = None
            worker.storage_job = StorageJob(worker.root,target,request.copy_models)
            worker.storage_job.start()
            return {"installing": True}

    @routes.post("/models/pause")
    @routes.post("/step/pause")
    def pause_download():
        with worker.lock:
            if worker.storage_job and worker.storage_job.is_alive():
                worker.storage_job.cancel.set()
            elif worker.job and worker.job.is_alive():
                worker.job.cancel.set()
            return {"ok": True}

    @routes.post("/step/plan")
    def plan(recipe: StepRecipe):
        plan = recipe.inspect(worker.root)
        return dict(plan, ready=plan["ready"] and runtime_present(worker.root))

    @routes.post("/models/install")
    @routes.post("/step/install")
    def install_step(recipe: FlashPrecisionRecipe | YueRecipe | StepRecipe):
        if isinstance(recipe, FlashPrecisionRecipe) and not FlashRecipe().inspect(worker.root)["ready"]:
            raise HTTPException(409, "请先安装基础 Flash 模型")
        return worker.install_recipe(recipe)

    @routes.post("/precision")
    def set_flash_precision(request: FlashPrecisionRequest):
        with worker.lock:
            if worker.sessions:
                raise HTTPException(409, "请等待当前歌曲生成完成后再切换精度")
            if worker.installation()["installing"]:
                raise HTTPException(409, "正在下载或维护原生引擎，请稍后")
            bits = request.bits
            if bits == 4:
                ready = FlashRecipe().inspect(worker.root)["ready"]
            else:
                ready = FlashPrecisionRecipe(flash_bits=bits).inspect(worker.root)["ready"]
            if not ready:
                label = "BF16" if bits == 16 else f"{bits}-bit"
                raise HTTPException(409, f"请先下载 Flash {label} 权重")
            write_flash_precision(worker.root, bits)
            released = False
            if (
                worker.running()
                and worker.options
                and not worker.options.step
                and not worker.options.yue2
                and worker.options.bits != bits
            ):
                worker.release()
                released = True
            return {"ok": True, "bits": bits, "released": released}

    @routes.get("/library")
    def library():
        with worker.lock:
            running = worker.running()
            versions = worker.root / "outputs" / "versions"
            entries = [
                row
                for path in versions.glob("*")
                if (row := session_entry(path, running))
            ]
            for row in entries:
                row["attached"] = running and row["id"] in worker.sessions and row["status"] in (
                    "running", "queued", "created"
                )
            adapters = []
            for path in (worker.root / "loras").glob("*"):
                slot = "lora"
                try:
                    file = adapter_file(str(path), kind="flash")
                except HTTPException:
                    try:
                        file = adapter_file(str(path), kind="flash_dit")
                        slot = "dit_lora"
                    except (HTTPException, OSError):
                        continue
                except OSError:
                    continue
                try:
                    adapters.append(
                        dict(path=str(file), name=path.stem, size=file.stat().st_size, slot=slot)
                    )
                except OSError:
                    continue
            return dict(
                running=running,
                adapters=adapters,
                entries=sorted(entries, key=lambda row: row["updated"], reverse=True),
            )

    @routes.post("/adapter")
    def adapter(options: Launch):
        if not options.step and not options.yue2 and options.dit_lora.strip() and not options.lora.strip():
            file = adapter_file(options.dit_lora, kind="flash_dit")
        else:
            kind = "yue2" if options.yue2 else ("step" if options.step else "flash")
            file = adapter_file(
                options.lora,
                kind=kind,
                dit=str(options.step.dit) if options.step else None,
            )
        return dict(
            path=str(file),
            size=file.stat().st_size,
            name=(
                file.parent.name
                if file.name == "adapter_model.safetensors"
                else file.stem
            ),
        )

    @routes.post("/library/{session}/trash")
    def trash(session: str):
        with worker.lock:
            if worker.running() or worker.sessions:
                raise HTTPException(409, "请先释放 Flash 引擎")
            return trash_session(worker.root, session, Path.home() / ".Trash")

    @routes.get("/examples")
    def examples():
        path = worker.root / "examples.json"
        return json.loads(path.read_text(encoding="utf8")) if path.exists() else []

    @routes.get("/readiness")
    def readiness():
        # Warm-up polling only needs the active worker, never the disk catalog.
        if touch is not None:
            touch("flash")
        with worker.lock:
            state = worker.poll_engine()
            running = worker.running()
            options = worker.options if running else None
            return dict(running=running, readiness=state.get("readiness", "off"),
                        yue2=bool(options and options.yue2), step=options.step if options else None)

    @routes.get("/status")
    def status():
        state = worker.poll_engine()
        installed = runtime_present(worker.root)
        if not installed and sys.platform != "darwin":
            return {"installed": False, "backend": "unsupported"}
        if worker.sessions and not state.get("busy"):
            with worker.lock:
                if worker.running() and worker.sessions:
                    worker.check()
                    worker.collect_finished()
        flash_plan = FlashRecipe().inspect(worker.root)
        flash_prec_8 = FlashPrecisionRecipe(flash_bits=8).inspect(worker.root)
        flash_prec_16 = FlashPrecisionRecipe(flash_bits=16).inspect(worker.root)
        yue_plan = YueRecipe(model="yue2").inspect(worker.root)
        step_ready = None
        if installed and (location(worker.root) / "step15").is_dir():
            candidates = (StepRecipe(lm=lm, dit=dit, vae=vae)
                          for lm in ("4B","0.6B") for dit in ("xl-sft","turbo","sft","xl-turbo")
                          for vae in ("official","scragvae"))
            step_ready = next((r for r in candidates if r.inspect(worker.root)["ready"]), None)
        running_flash = worker.running() and worker.options and not worker.options.step and not worker.options.yue2
        return dict(
            **worker.installation(),
            installed=installed and flash_plan["ready"],
            runtimeInstalled=installed,
            flashPlan=flash_plan,
            flashPrecision=read_flash_precision(worker.root),
            runningFlashBits=worker.options.bits if running_flash else None,
            flashPrecisionPlans={
                "4": dict(flash_plan, ready=installed and flash_plan["ready"]),
                "8": dict(flash_prec_8, ready=installed and flash_plan["ready"] and flash_prec_8["ready"]),
                "16": dict(flash_prec_16, ready=installed and flash_plan["ready"] and flash_prec_16["ready"]),
            },
            anyModelReady=installed and (flash_plan["ready"] or yue_plan["ready"] or step_ready is not None),
            stepReady=step_ready,
            modelsPath=str(location(worker.root)),
            yuePlan=dict(yue_plan, ready=installed and yue_plan["ready"]),
            yue2=bool(worker.running() and worker.options and worker.options.yue2),
            flashParallelism=flash_parallelism(),
            mlxMemory=worker.memory if worker.running() else None,
            stepEditing=native_adapter(worker.root, True) is not None,
            step=worker.options.step if worker.running() and worker.options else None,
            running=worker.running(),
            readiness=state.get("readiness", "off"),
            busy=bool(worker.sessions or state.get("busy")),
            backend=state.get("lm_backend")
            or ("mlx" if sys.platform == "darwin" else "native"),
        )

    @routes.post("/start")
    def start(options: Launch):
        with songs.admission():
            activate("flash")
            return worker.start(options)

    @routes.get("/sessions/{session}/original-score")
    def original_score(session: str):
        # Read the emitted text verbatim, even while the model is unloaded.
        session_dir = worker._safe_session_dir(session)
        if session_dir is None:
            return {"abc": ""}
        return {"abc": worker._read_disk_abc(session_dir)}

    @routes.post("/sessions")
    def create(song: Composition):
        if int(song.seconds is not None) + int(song.abc_prefix is not None) != int(
            bool(song.retake)
        ):
            raise HTTPException(422, "重做时必须指定且仅指定一个起点")
        if song.yue2 and song.step or song.yue2_cot and not song.yue2:
            raise HTTPException(422, "原生模型参数冲突")
        yue = yue_payload(song) if song.yue2 else None
        if song.edit and not song.source_song_url:
            raise HTTPException(422, "请先选择原曲")
        if song.edit and not song.step:
            raise HTTPException(422, "局部编辑需要 ACE-Step")
        touch("flash")
        # Admit before any heavy prep (SheetSage2 transcription for Flash cover) so a busy
        # render rejects 409 immediately instead of co-loading 2.7 GB of weights. The lease
        # lets SheetSage2's before-start hook evict the idle Flash worker from this thread;
        # worker.lock is only taken for the final session submission.
        with songs.lease():
            return _create_admitted(song, yue)

    def _create_admitted(song: Composition, yue):
        source = None
        if song.source_song_url:
            if song.yue2 or not resolve_audio:
                raise HTTPException(422, "原曲改编需要 ACE-Step 或 ACE Music Flash")
            source = resolve_audio(song.source_song_url).resolve()
            if source.parent != folder.resolve() or source.suffix.lower() not in {
                ".wav",
                ".mp3",
                ".flac",
                ".m4a",
                ".ogg",
            }:
                raise HTTPException(403, "请选择歌曲工坊内的音频")
            if not song.step and not (song.score or "").strip():
                # Official Flash cover: transcribe the uploaded audio to an ABC score first.
                # Loading SheetSage2 can evict the idle Flash worker; restore it afterward if needed.
                if transcribe_score is None:
                    raise HTTPException(409, "尚未接入 SheetSage2 扒谱服务，无法将音频转为 Flash 翻唱乐谱")
                # Never co-load SheetSage2 next to active Native sessions: reject busy now.
                worker.require_idle()
                prior_opts = worker.options if worker.running() else None
                try:
                    result = transcribe_score(source)
                except HTTPException:
                    raise
                except Exception as exc:
                    raise HTTPException(503, f"SheetSage2 扒谱失败：{exc}") from exc
                if prior_opts is not None and not worker.running():
                    activate("flash")
                    worker.start(prior_opts)
                    for _ in range(120):
                        st = worker.poll_engine()
                        readiness = st.get("readiness")
                        if readiness == "ready":
                            break
                        if not worker.running() or readiness in ("failed", "error"):
                            raise HTTPException(503, "Flash 引擎重启失败，请重试")
                        time.sleep(0.5)
                    else:
                        raise HTTPException(503, "Flash 引擎重启超时，请重试")
                abc = str((result or {}).get("abc") or "").strip()
                if not abc:
                    raise HTTPException(422, "SheetSage2 未返回有效的 ABC 乐谱")
                if len(abc) > 32000:
                    raise HTTPException(422, "SheetSage2 生成的 ABC 乐谱超过 32000 字符")
                update = {"score": abc}
                if song.duration is None:
                    try:
                        duration = float(probe(source))
                    except Exception:
                        duration = 0.0
                    if not math.isfinite(duration) or duration <= 0:
                        raise HTTPException(422, "无法读取原曲时长")
                    if duration > 600:
                        raise HTTPException(422, "原曲不能超过 10 分钟")
                    update["duration"] = (
                        float(min(600, max(10, math.ceil(duration))))
                        if song.step
                        else round(duration, 2)
                    )
                song = song.model_copy(update=update)
            elif song.duration is None:
                try:
                    duration = float(probe(source))
                except Exception:
                    duration = 0.0
                if not math.isfinite(duration) or duration <= 0:
                    raise HTTPException(422, "无法读取原曲时长")
                if duration > 600:
                    raise HTTPException(422, "原曲不能超过 10 分钟")
                song = song.model_copy(
                    update={
                        "duration": (
                            float(min(600, max(10, math.ceil(duration))))
                            if song.step
                            else round(duration, 2)
                        )
                    }
                )
        touch("flash")
        with worker.lock:
            worker.check()
            if song.yue2 != bool(
                worker.options and worker.options.yue2
            ) or song.step != (worker.options.step if worker.options else None):
                raise HTTPException(409, "引擎已切换，请重新生成")
            if yue is not None:
                data = worker.request("sessions", post=True, body=yue)
            elif song.step:
                payload = step_payload(song)
                if source:
                    data = worker.create_cover(payload, source, probe(source))
                else:
                    data = worker.request("sessions", post=True, body=payload)
            elif song.retake:
                data = worker.request(
                    f"sessions/{song.retake}/retake",
                    post=True,
                    # The pinned runtime requires seed on retakes even when the UI uses auto.
                    body={
                        **(
                            {"abc_prefix": song.abc_prefix, "music": True}
                            if song.abc_prefix
                            else {"seconds": song.seconds}
                        ),
                        "seed": (
                            song.seed
                            if song.seed is not None
                            else secrets.randbelow(2**31)
                        ),
                    },
                )
            else:
                data = worker.request(
                    "sessions",
                    post=True,
                    body=song.model_copy(update={
                        "concurrency": min(song.batch, song.concurrency, flash_parallelism())
                    }).model_dump(
                        exclude_none=True,
                        exclude={
                            "yue2",
                            "yue2_cot",
                            "step",
                            "edit",
                            "retake",
                            "seconds",
                            "abc_prefix",
                            "source_song_url",
                        },
                    ),
                )
            ids = data.get("batch") or [data["id"]]
            for sid in ids:
                worker.invalidate_saved(sid)
            worker.sessions.update(ids)
            if song.music and worker.running():
                worker.watch_sessions(ids, folder, probe, normalize, touch, on_saved=on_saved)
            return data

    @routes.get("/sessions/{session}/events")
    def events(
        session: str,
        since: int = Query(0, ge=0),
        wait: float = Query(0.0, ge=0.0, le=15.0),
    ):
        validate(session)
        touch("flash")
        data = worker.read_events(session, since)
        if (
            wait > 0
            and not data.get("events")
            and data.get("status") not in ("failed", "complete", "stopped")
        ):
            deadline = time.monotonic() + wait
            while time.monotonic() < deadline:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    break
                time.sleep(min(0.25, remaining))
                data = worker.read_events(session, since)
                if data.get("events") or data.get("status") in (
                    "failed",
                    "complete",
                    "stopped",
                ):
                    break
        worker.observe_memory(session, data.get("events", []))
        if data["status"] in ("failed", "complete", "stopped"):
            with worker.lock:
                worker.finish(session)
        return data

    @routes.get("/sessions/{session}/pcm")
    def pcm(session: str, start: int = Query(ge=0), end: int = Query(gt=0)):
        validate(session)
        if not 0 < end - start <= 1536000:
            raise HTTPException(422, "无效的音频区间")
        buf = io.BytesIO()
        worker.request(
            f"sessions/{session}/pcm?start={start}&end={end}&mix=preview", buf
        )
        return Response(
            preview(buf.getvalue(), start, end),
            media_type="application/octet-stream",
            headers={"Cache-Control": "no-store"},
        )

    @routes.post("/sessions/{session}/{action}")
    def control(session: str, action: Literal["pause", "resume", "stop"]):
        validate(session)
        touch("flash")
        with songs.admission(), worker.lock:
            worker.check()
            data = worker.request(f"sessions/{session}/{action}", post=True)
            if action == "resume":
                worker.invalidate_saved(session)
                worker.sessions.add(session)
                if worker.running():
                    worker.watch_sessions([session], folder, probe, normalize, touch, on_saved=on_saved)
        if data.get("status") in ("failed", "complete", "stopped"):
            with worker.lock:
                worker.finish(session)
        return data

    @routes.post("/save/{session}")
    def save(session: str):
        return worker.save(session, folder, probe, normalize=normalize)

    return routes


def validate(session):
    if not re.fullmatch("[a-f0-9]{32}", session):
        raise HTTPException(400, "无效的歌曲编号")
