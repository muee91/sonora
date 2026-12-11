"""Standalone MLX Stable Audio 3 Small SFX HTTP worker.

Launched inside the isolated `models/sfx/.venv` Python environment so the main
Sonora FastAPI server stays lightweight and dependency-free.
"""

from __future__ import annotations

import argparse
import base64
import gc
import io
import os
import random
import threading
import time
from pathlib import Path
from typing import Optional

import numpy as np
import soundfile as sf
import uvicorn
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

DEFAULT_MODEL_ID = "mlx-community/stable-audio-3-small-sfx"

app = FastAPI(title="Stable Audio 3 Small SFX MLX Worker")

_LOCK = threading.Lock()
_MODEL = None
_MODEL_ID = DEFAULT_MODEL_ID
_ALLOWED_OUT_DIR: Optional[Path] = None
_SAMPLE_RATE = 44100
_MAX_DURATION = 120
_LAST_PEAK_MEM_GB = 0.0


def _ensure_model_loaded():
    global _MODEL, _SAMPLE_RATE, _MAX_DURATION
    if _MODEL is not None:
        return _MODEL
    import mlx.core as mx
    from mlx_audio.music import load_model

    model = load_model(_MODEL_ID)
    _MODEL = model
    _SAMPLE_RATE = int(getattr(model, "sample_rate", 44100) or 44100)
    _MAX_DURATION = int(getattr(model, "max_duration", 120) or 120)
    mx.clear_cache()
    return _MODEL


class GenerateReq(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=1200)
    negative_prompt: Optional[str] = Field(default=None, max_length=600)
    duration: float = Field(default=5.0, ge=0.5, le=120.0)
    steps: int = Field(default=8, ge=1, le=64)
    cfg_scale: float = Field(default=1.0, ge=1.0, le=15.0)
    seed: Optional[int] = Field(default=None, ge=0, le=2147483647)
    out_path: Optional[str] = None


@app.get("/health")
def health():
    return {
        "ok": True,
        "model_loaded": _MODEL is not None,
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
        try:
            import mlx.core as mx

            mx.clear_cache()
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
            import mlx.core as mx

            model = _ensure_model_loaded()
            max_dur = float(getattr(model, "max_duration", _MAX_DURATION) or 120)
            dur = max(0.5, min(float(req.duration), max_dur))
            used_seed = int(req.seed) if req.seed is not None else random.randint(1, 2147483647)
            neg = (req.negative_prompt or "").strip() or None
            cfg = float(req.cfg_scale)
            # When user gives a negative prompt with cfg=1.0, bump slightly so negative steering applies cleanly
            if neg and cfg <= 1.0:
                cfg = 3.0

            t0 = time.perf_counter()
            result = next(
                model.generate(
                    prompt,
                    duration=dur,
                    steps=int(req.steps),
                    seed=used_seed,
                    cfg_scale=cfg,
                    negative_prompt=neg,
                )
            )
            elapsed = time.perf_counter() - t0
            wav_np = np.asarray(result.audio, dtype=np.float32)
            # Ensure shape is (samples,) or (samples, channels)
            if wav_np.ndim == 2 and wav_np.shape[0] <= 2 and wav_np.shape[1] > 2:
                wav_np = wav_np.T
            sr = int(result.sample_rate or _SAMPLE_RATE)
            actual_dur = float(wav_np.shape[0]) / float(sr) if wav_np.shape[0] else dur
            _LAST_PEAK_MEM_GB = float(getattr(result, "peak_memory_usage", 0.0) or 0.0)

            mx.clear_cache()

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
