"""Standalone Stable Audio SFX HTTP worker (MLX on Apple Silicon, PyTorch/Diffusers on Windows/Linux).

Launched inside the isolated `models/sfx/.venv` Python environment so the main
Sonora FastAPI server stays lightweight and dependency-free.
"""

from __future__ import annotations

import argparse
import base64
import gc
import importlib.util
import io
import math
import os
import platform
import random
import re
import secrets
import threading
import time
from pathlib import Path
from typing import Literal, Optional, Tuple

import numpy as np
try:
    import soundfile as sf
except ImportError:  # pragma: no cover - installed inside isolated SFX venv
    sf = None
import uvicorn
from fastapi import FastAPI, HTTPException, Request, Response
from pydantic import BaseModel, Field

DEFAULT_MODEL_ID = "mlx-community/stable-audio-3-medium"
TRACK_TYPE_PREFIXES = {
    "sfx": "TrackType: SFX",
    "music": "TrackType: Music",
    "instrument": "TrackType: Instrument",
}

app = FastAPI(title="Sonora Stable Audio SFX Worker")

_LOCK = threading.Lock()
_MODEL = None
_BACKEND = ""
_TORCH_DEVICE = "cpu"
_MODEL_ID = DEFAULT_MODEL_ID
_ALLOWED_OUT_DIR: Optional[Path] = None
_WORKER_TOKEN: str = os.environ.get("SONORA_SFX_WORKER_TOKEN", "").strip()
_SAMPLE_RATE = 44100
_MAX_DURATION = 380
_LAST_PEAK_MEM_GB = 0.0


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
    return hostpart == "testserver" and (client_host or "").strip().lower() == "testclient"


@app.middleware("http")
async def _local_worker_guard(request: Request, call_next):
    """Reject DNS-rebinding Host headers and unauthorized browser/local requests."""
    client_host = getattr(getattr(request, "client", None), "host", "") or ""
    if not _host_header_is_local(request.headers.get("host", ""), client_host):
        return Response(
            content='{"detail":"Forbidden: non-local Host header."}',
            status_code=403,
            media_type="application/json",
        )
    if _WORKER_TOKEN:
        supplied = (request.headers.get("x-sonora-worker-token") or "").strip()
        if not supplied or not secrets.compare_digest(supplied, _WORKER_TOKEN):
            return Response(
                content='{"detail":"Forbidden: missing or invalid worker token."}',
                status_code=403,
                media_type="application/json",
            )
    return await call_next(request)


def _detect_backend() -> str:
    if platform.system() == "Darwin" and platform.machine() == "arm64":
        if importlib.util.find_spec("mlx_audio") is not None:
            return "mlx"
    if importlib.util.find_spec("diffusers") is not None and importlib.util.find_spec("torch") is not None:
        return "torch"
    if importlib.util.find_spec("mlx_audio") is not None:
        return "mlx"
    raise RuntimeError("Neither mlx_audio nor torch+diffusers is installed in SFX worker environment.")


def _ensure_model_loaded():
    global _MODEL, _BACKEND, _TORCH_DEVICE, _SAMPLE_RATE, _MAX_DURATION
    if _MODEL is not None:
        return _MODEL
    backend = _detect_backend()
    _BACKEND = backend
    if backend == "mlx":
        import mlx.core as mx
        from mlx_audio.music import load_model

        model = load_model(_MODEL_ID)
        _MODEL = model
        _SAMPLE_RATE = int(getattr(model, "sample_rate", 44100) or 44100)
        default_cap = 380 if "medium" in (_MODEL_ID or "").lower() else 120
        _MAX_DURATION = int(getattr(model, "max_duration", default_cap) or default_cap)
        mx.clear_cache()
        return _MODEL

    import torch
    from diffusers import StableAudioPipeline

    if torch.cuda.is_available():
        _TORCH_DEVICE = "cuda"
        dtype = torch.float16
    elif hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
        _TORCH_DEVICE = "mps"
        dtype = torch.float16
    else:
        _TORCH_DEVICE = "cpu"
        dtype = torch.float32

    pipe = StableAudioPipeline.from_pretrained(_MODEL_ID, torch_dtype=dtype)
    pipe = pipe.to(_TORCH_DEVICE)
    _MODEL = pipe
    _SAMPLE_RATE = int(getattr(getattr(pipe, "vae", None), "sampling_rate", 44100) or 44100)
    _MAX_DURATION = 11 if "open-small" in (_MODEL_ID or "").lower() else 47
    return _MODEL


def format_track_prompt(prompt: str, track_type: str = "sfx") -> str:
    """Prepend Stable Audio 3 TrackType prefix unless prompt already specifies TrackType:."""
    cleaned = (prompt or "").strip()
    if not cleaned:
        return ""
    if re.match(r"^\s*tracktype\s*:", cleaned, flags=re.IGNORECASE):
        return cleaned
    key = (track_type or "sfx").strip().lower()
    prefix = TRACK_TYPE_PREFIXES.get(key, TRACK_TYPE_PREFIXES["sfx"])
    return f"{prefix}, {cleaned}"


def normalize_audio_peak(wav_np: np.ndarray, normalize: bool = True) -> Tuple[np.ndarray, bool, float]:
    """Gentle linear peak normalization to -1.5 dBFS (capped at +18 dB) with clean clipping guard."""
    arr = np.asarray(wav_np, dtype=np.float32)
    peak = float(np.max(np.abs(arr))) if arr.size else 0.0
    if normalize and peak > 1e-4:
        target_peak = 10.0 ** (-1.5 / 20.0)
        max_gain = 10.0 ** (18.0 / 20.0)
        gain = min(target_peak / peak, max_gain)
        out = np.clip(arr * gain, -0.98, 0.98).astype(np.float32, copy=False)
        final_peak = float(np.max(np.abs(out))) if out.size else 0.0
        peak_db = round(20.0 * math.log10(max(final_peak, 1e-6)), 2)
        return out, True, peak_db
    out = np.clip(arr, -0.98, 0.98).astype(np.float32, copy=False)
    peak_db = round(20.0 * math.log10(max(peak, 1e-6)), 2) if peak > 0.0 else -120.0
    return out, False, peak_db


class GenerateReq(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=1200)
    negative_prompt: Optional[str] = Field(default=None, max_length=600)
    duration: float = Field(default=5.0, ge=0.5, le=380.0)
    steps: int = Field(default=8, ge=1, le=64)
    cfg_scale: float = Field(default=1.0, ge=1.0, le=15.0)
    seed: Optional[int] = Field(default=None, ge=0, le=2147483647)
    track_type: Literal["sfx", "music", "instrument"] = "sfx"
    normalize: bool = True
    out_path: Optional[str] = None


@app.get("/health")
def health():
    return {
        "ok": True,
        "model_loaded": _MODEL is not None,
        "backend": _BACKEND or ("mlx" if (platform.system() == "Darwin" and platform.machine() == "arm64") else "torch"),
        "model_id": _MODEL_ID,
        "sample_rate": _SAMPLE_RATE,
        "max_duration": _MAX_DURATION,
        "peak_memory_gb": round(_LAST_PEAK_MEM_GB, 2),
        "pid": os.getpid(),
    }


@app.post("/load")
def load():
    with _LOCK:
        t0 = time.perf_counter()
        try:
            _ensure_model_loaded()
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"Failed to load SFX model: {e}") from e
        return {
            "ok": True,
            "model_loaded": True,
            "model_id": _MODEL_ID,
            "sample_rate": _SAMPLE_RATE,
            "max_duration": _MAX_DURATION,
            "load_sec": round(time.perf_counter() - t0, 2),
        }


@app.post("/unload")
def unload():
    global _MODEL, _LAST_PEAK_MEM_GB
    with _LOCK:
        _MODEL = None
        _LAST_PEAK_MEM_GB = 0.0
        gc.collect()
        if _BACKEND == "mlx":
            try:
                import mlx.core as mx

                mx.clear_cache()
            except Exception:
                pass
        elif _BACKEND == "torch":
            try:
                import torch

                if torch.cuda.is_available():
                    torch.cuda.empty_cache()
            except Exception:
                pass
    return {"ok": True, "model_loaded": False}


@app.post("/generate")
def generate(req: GenerateReq):
    global _LAST_PEAK_MEM_GB
    prompt = req.prompt.strip()
    if not prompt:
        raise HTTPException(status_code=400, detail="Prompt must not be empty.")

    validated_out_path: Optional[Path] = None
    if req.out_path:
        out_p = Path(req.out_path).resolve()
        if _ALLOWED_OUT_DIR is not None:
            allowed_root = _ALLOWED_OUT_DIR.resolve()
            try:
                out_p.relative_to(allowed_root)
            except ValueError as exc:
                raise HTTPException(
                    status_code=403,
                    detail="out_path must reside inside the allowed SFX output directory.",
                ) from exc
        validated_out_path = out_p

    with _LOCK:
        try:
            model = _ensure_model_loaded()
            max_dur = float(getattr(model, "max_duration", _MAX_DURATION) or _MAX_DURATION)
            dur = max(0.5, min(float(req.duration), max_dur))
            used_seed = int(req.seed) if req.seed is not None else random.randint(1, 2147483647)
            neg = (req.negative_prompt or "").strip() or None
            cfg = float(req.cfg_scale)
            track_type = req.track_type
            effective_prompt = format_track_prompt(prompt, track_type)
            # When user gives a negative prompt with cfg=1.0, bump slightly so negative steering applies cleanly
            if neg and cfg <= 1.0:
                cfg = 3.0

            t0 = time.perf_counter()
            if _BACKEND == "mlx":
                import mlx.core as mx

                result = next(
                    model.generate(
                        effective_prompt,
                        duration=dur,
                        steps=int(req.steps),
                        seed=used_seed,
                        cfg_scale=cfg,
                        negative_prompt=neg,
                    )
                )
                elapsed = time.perf_counter() - t0
                wav_np = np.asarray(result.audio, dtype=np.float32)
                sr = int(result.sample_rate or _SAMPLE_RATE)
                _LAST_PEAK_MEM_GB = float(getattr(result, "peak_memory_usage", 0.0) or 0.0)
                mx.clear_cache()
            else:
                import torch

                generator = torch.Generator(device=_TORCH_DEVICE).manual_seed(used_seed)
                out = model(
                    effective_prompt,
                    negative_prompt=neg,
                    num_inference_steps=int(req.steps),
                    audio_end_in_s=dur,
                    guidance_scale=cfg,
                    generator=generator,
                )
                elapsed = time.perf_counter() - t0
                audio_t = out.audios[0].detach().to(torch.float32).cpu().numpy()
                wav_np = np.asarray(audio_t, dtype=np.float32)
                sr = _SAMPLE_RATE
                if torch.cuda.is_available():
                    _LAST_PEAK_MEM_GB = float(torch.cuda.max_memory_allocated() / (1024 ** 3))
                    torch.cuda.empty_cache()

            # Ensure shape is (samples,) or (samples, channels)
            if wav_np.ndim == 2 and wav_np.shape[0] <= 2 and wav_np.shape[1] > 2:
                wav_np = wav_np.T
            wav_np, did_normalize, peak_db = normalize_audio_peak(wav_np, normalize=bool(req.normalize))
            actual_dur = float(wav_np.shape[0]) / float(sr) if wav_np.shape[0] else dur

            if sf is None:
                raise RuntimeError("soundfile is required inside the SFX worker environment.")
            if validated_out_path is not None:
                validated_out_path.parent.mkdir(parents=True, exist_ok=True)
                sf.write(str(validated_out_path), wav_np, sr, subtype="PCM_16")
                return {
                    "ok": True,
                    "out_path": str(validated_out_path),
                    "sample_rate": sr,
                    "duration": round(actual_dur, 3),
                    "elapsed_sec": round(elapsed, 2),
                    "seed": used_seed,
                    "cfg_scale": cfg,
                    "steps": int(req.steps),
                    "effective_prompt": effective_prompt,
                    "track_type": track_type,
                    "normalized": did_normalize,
                    "peak_db": peak_db,
                    "peak_memory_gb": round(_LAST_PEAK_MEM_GB, 2),
                }

            buf = io.BytesIO()
            sf.write(buf, wav_np, sr, format="WAV", subtype="PCM_16")
            return {
                "ok": True,
                "audio_b64": base64.b64encode(buf.getvalue()).decode("ascii"),
                "sample_rate": sr,
                "duration": round(actual_dur, 3),
                "elapsed_sec": round(elapsed, 2),
                "seed": used_seed,
                "cfg_scale": cfg,
                "steps": int(req.steps),
                "effective_prompt": effective_prompt,
                "track_type": track_type,
                "normalized": did_normalize,
                "peak_db": peak_db,
                "peak_memory_gb": round(_LAST_PEAK_MEM_GB, 2),
            }
        except HTTPException:
            raise
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"SFX generation failed: {e}") from e


def main():
    global _MODEL_ID, _ALLOWED_OUT_DIR
    parser = argparse.ArgumentParser(description="Stable Audio 3 Small SFX MLX Worker")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=17869)
    parser.add_argument("--model", default=DEFAULT_MODEL_ID)
    parser.add_argument("--allowed-out-dir", default="")
    args = parser.parse_args()
    _MODEL_ID = args.model
    _ALLOWED_OUT_DIR = Path(args.allowed_out_dir).resolve() if args.allowed_out_dir else None
    uvicorn.run(app, host=args.host, port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
