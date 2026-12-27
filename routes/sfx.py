"""Sonora sfx API routes (extracted from server.py).

All mutable server globals, managers, paths, and helpers are accessed via
`import server as _s` at call time so `unittest.mock.patch.object(server, ...)`
continues to intercept cleanly.
"""

from fastapi import APIRouter
from fastapi import HTTPException
from pathlib import Path
from pydantic import BaseModel
from pydantic import Field
from typing import Any
from typing import Dict
from typing import List
from typing import Literal
from typing import Optional
from typing import Tuple
import array
import inspect
import io
import json
import math
import os
import random
import re
import shutil
import tempfile
import time
import uuid
import wave

import server as _s

router = APIRouter()

class BackingMixReq(BaseModel):
    source_url: str = Field(min_length=1, max_length=512)
    backing_url: str = Field(min_length=1, max_length=512)
    source_db: float = Field(default=-3, ge=-48, le=6)
    backing_db: float = Field(default=-6, ge=-48, le=6)


@router.post("/api/sfx/mix")
def api_sfx_mix(req: BackingMixReq):
    source = _s.resolve_local_audio(req.source_url)
    backing = _s.resolve_local_audio(req.backing_url)
    if source.parent != _s.SONGS_DIR.resolve() or backing.parent != _s.SFX_DIR.resolve():
        raise HTTPException(400, "请选择录音和对应的伴奏轨")
    if not source.is_file() or not backing.is_file():
        raise HTTPException(404, "录音或伴奏文件已移除")
    duration = _s.probe_duration(source)
    if not 0 < duration <= 380 or abs(duration - _s.probe_duration(backing)) > 0.04:
        raise HTTPException(400, "录音与伴奏时长不匹配")
    uid = f"sfx_{uuid.uuid4().hex}"
    output = _s.SFX_DIR / f"{uid}.wav"
    filters = (f"[0:a]volume={req.source_db}dB[a];[1:a]volume={req.backing_db}dB[b];"
               "[a][b]amix=inputs=2:duration=first:normalize=0,"
               "alimiter=limit=0.95:level=0:latency=1")
    try:
        _s.run_ffmpeg(["ffmpeg", "-nostdin", "-i", str(source), "-i", str(backing),
                    "-filter_complex", filters, "-ar", "48000", "-ac", "2",
                    "-c:a", "pcm_s16le", str(output)], err_prefix="混音失败")
    except Exception:
        output.unlink(missing_ok=True)
        raise
    return {"id": uid, "audio_url": f"/workspace_audio/sfx/{output.name}", "duration": _s.probe_duration(output)}


_REVERB_PRESETS: Dict[str, str] = {
    "room": "aecho=0.8:0.75:28|54:0.28|0.16",
    "hall": "aecho=0.8:0.85:65|130|210:0.42|0.28|0.16",
    "garage": "aecho=0.85:0.88:42|95|168:0.50|0.34|0.22",
    "outdoor": "aecho=0.85:0.7:110|240:0.26|0.12",
}


class SfxPostprocessReq(BaseModel):
    audio_url: str = Field(min_length=1, max_length=512)
    trim_start_sec: Optional[float] = Field(default=None, ge=0.0, le=380.0)
    trim_end_sec: Optional[float] = Field(default=None, gt=0.0, le=380.0)
    fade_in_sec: float = Field(default=0.0, ge=0.0, le=30.0)
    fade_out_sec: float = Field(default=0.0, ge=0.0, le=30.0)
    seamless_loop: bool = False
    loop_crossfade_ms: int = Field(default=200, ge=50, le=1000)
    gain_db: float = Field(default=0.0, ge=-24.0, le=18.0)
    highpass_hz: Optional[float] = Field(default=None, ge=20.0, le=2000.0)
    lowpass_hz: Optional[float] = Field(default=None, ge=200.0, le=20000.0)
    reverb_preset: Literal["none", "room", "hall", "garage", "outdoor"] = "none"
    stereo_width: Optional[float] = Field(default=None, ge=0.0, le=2.0)
    normalize: bool = True


@router.post("/api/sfx/postprocess")
def api_sfx_postprocess(req: SfxPostprocessReq):
    src = _s.resolve_local_audio(req.audio_url)
    if not src.is_file():
        raise HTTPException(404, "源音频文件已移除或不存在")
    src_dur = _s.probe_duration(src)
    if not (0.0 < src_dur <= 380.0):
        raise HTTPException(400, "源音频时长无效（需在 0–380 秒内）")

    start = float(req.trim_start_sec) if req.trim_start_sec is not None else 0.0
    end = min(float(req.trim_end_sec), src_dur) if req.trim_end_sec is not None else src_dur
    eff_dur = end - start
    if eff_dur < 0.2:
        raise HTTPException(400, "裁剪后的音频时长至少需要 0.2 秒")

    filters: List[str] = []
    ops: List[str] = []
    if start > 0.005 or end < src_dur - 0.005:
        filters.append(f"atrim=start={start:.3f}:end={end:.3f},asetpts=PTS-STARTPTS")
        ops.append(f"trim {start:.2f}s-{end:.2f}s")
    if req.highpass_hz is not None:
        filters.append(f"highpass=f={float(req.highpass_hz):.1f}")
        ops.append(f"highpass {int(round(req.highpass_hz))}Hz")
    if req.lowpass_hz is not None:
        filters.append(f"lowpass=f={float(req.lowpass_hz):.1f}")
        ops.append(f"lowpass {int(round(req.lowpass_hz))}Hz")
    if req.reverb_preset != "none":
        preset_filter = _REVERB_PRESETS.get(req.reverb_preset)
        if preset_filter:
            filters.append(preset_filter)
            ops.append(f"reverb:{req.reverb_preset}")
    if req.stereo_width is not None and abs(float(req.stereo_width) - 1.0) > 0.02:
        filters.append(f"stereotools=mlev=1:slev={float(req.stereo_width):.2f}")
        ops.append(f"width {float(req.stereo_width):.2f}")
    if abs(float(req.gain_db)) > 0.05:
        filters.append(f"volume={float(req.gain_db):.2f}dB")
        ops.append(f"gain {float(req.gain_db):+.1f}dB")
    if req.fade_in_sec > 0.01:
        fd_in = min(float(req.fade_in_sec), eff_dur * 0.45)
        filters.append(f"afade=t=in:st=0:d={fd_in:.3f}")
        ops.append(f"fade_in {fd_in:.2f}s")
    if req.fade_out_sec > 0.01:
        fd_out = min(float(req.fade_out_sec), eff_dur * 0.45)
        filters.append(f"afade=t=out:st={max(0.0, eff_dur - fd_out):.3f}:d={fd_out:.3f}")
        ops.append(f"fade_out {fd_out:.2f}s")
    filters.append("alimiter=limit=0.95:level=false")

    _s.SFX_DIR.mkdir(parents=True, exist_ok=True)
    uid = f"sfx_{uuid.uuid4().hex}"
    output = _s.SFX_DIR / f"{uid}.wav"
    try:
        _s.run_ffmpeg(
            [
                "ffmpeg", "-nostdin", "-y", "-i", str(src),
                "-af", ",".join(filters),
                "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le",
                str(output),
            ],
            err_prefix="音效精修失败",
        )
        did_loop = False
        if req.seamless_loop and output.is_file():
            did_loop = bool(_s._apply_loop_crossfade_wav(output, fade_ms=int(req.loop_crossfade_ms)))
            if did_loop:
                ops.append(f"loop {int(req.loop_crossfade_ms)}ms")
        if req.normalize and output.is_file():
            _s.normalize_sfx_wav(output)
            ops.append("normalize")
    except Exception:
        output.unlink(missing_ok=True)
        raise

    return {
        "ok": True,
        "id": uid,
        "audio_url": f"/workspace_audio/sfx/{output.name}",
        "duration": round(_s.probe_duration(output), 3),
        "loop_crossfade": did_loop,
        "operations": ops,
    }


class SfxDuckMixReq(BaseModel):
    voice_url: str = Field(min_length=1, max_length=512)
    bgm_url: str = Field(min_length=1, max_length=512)
    voice_db: float = Field(default=0.0, ge=-24.0, le=12.0)
    bgm_db: float = Field(default=-8.0, ge=-36.0, le=6.0)
    duck_amount: float = Field(default=0.65, ge=0.0, le=1.0)
    intro_pad_sec: float = Field(default=0.6, ge=0.0, le=10.0)
    outro_pad_sec: float = Field(default=2.0, ge=0.0, le=15.0)
    bgm_fade_in_sec: float = Field(default=0.8, ge=0.0, le=10.0)
    bgm_fade_out_sec: float = Field(default=2.0, ge=0.0, le=12.0)


@router.post("/api/sfx/duck-mix")
def api_sfx_duck_mix(req: SfxDuckMixReq):
    voice = _s.resolve_local_audio(req.voice_url)
    bgm = _s.resolve_local_audio(req.bgm_url)
    if not voice.is_file() or not bgm.is_file():
        raise HTTPException(404, "配音或背景配乐文件已移除或不存在")
    voice_dur = _s.probe_duration(voice)
    bgm_dur = _s.probe_duration(bgm)
    if not (0.0 < voice_dur <= 380.0) or not (0.0 < bgm_dur <= 380.0):
        raise HTTPException(400, "配音或配乐时长无效（需在 0–380 秒内）")

    intro = float(req.intro_pad_sec)
    outro = float(req.outro_pad_sec)
    total_dur = min(380.0, voice_dur + intro + outro)
    delay_ms = int(round(intro * 1000.0))

    bgm_chain = [
        "aformat=sample_rates=48000:channel_layouts=stereo",
        f"atrim=0:{total_dur:.3f}",
        "asetpts=PTS-STARTPTS",
        f"volume={float(req.bgm_db):.2f}dB",
    ]
    if req.bgm_fade_in_sec > 0.01:
        fi = min(float(req.bgm_fade_in_sec), total_dur * 0.45)
        bgm_chain.append(f"afade=t=in:st=0:d={fi:.3f}")
    if req.bgm_fade_out_sec > 0.01:
        fo = min(float(req.bgm_fade_out_sec), total_dur * 0.45)
        bgm_chain.append(f"afade=t=out:st={max(0.0, total_dur - fo):.3f}:d={fo:.3f}")

    duck_val = max(0.0, min(1.0, float(req.duck_amount)))
    if duck_val > 0.05:
        ratio = 2.0 + 8.0 * duck_val
        duck_stage = f"[b_pre][v_sc]sidechaincompress=threshold=0.025:ratio={ratio:.2f}:attack=25:release=360:makeup=1[b_duck]"
    else:
        duck_stage = "[b_pre]anull[b_duck]"

    voice_stage = (
        f"[0:a]aformat=sample_rates=48000:channel_layouts=stereo,"
        f"volume={float(req.voice_db):.2f}dB,"
        f"adelay={delay_ms}|{delay_ms},"
        f"apad=whole_dur={total_dur:.3f},"
        f"asplit=2[v_mix][v_sc]"
    )
    bgm_stage = f"[1:a]{','.join(bgm_chain)}[b_pre]"
    mix_stage = "[v_mix][b_duck]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95:level=false"
    filter_complex = ";".join([voice_stage, bgm_stage, duck_stage, mix_stage])

    _s.SFX_DIR.mkdir(parents=True, exist_ok=True)
    uid = f"sfx_{uuid.uuid4().hex}"
    output = _s.SFX_DIR / f"{uid}.wav"
    try:
        _s.run_ffmpeg(
            [
                "ffmpeg", "-nostdin", "-y",
                "-i", str(voice),
                "-stream_loop", "-1", "-i", str(bgm),
                "-filter_complex", filter_complex,
                "-t", f"{total_dur:.3f}",
                "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le",
                str(output),
            ],
            err_prefix="自动闪避混音失败",
        )
    except Exception:
        output.unlink(missing_ok=True)
        raise

    return {
        "ok": True,
        "id": uid,
        "audio_url": f"/workspace_audio/sfx/{output.name}",
        "duration": round(_s.probe_duration(output), 3),
        "voice_duration": round(voice_dur, 3),
        "duck_amount": duck_val,
    }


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


@router.post("/api/sfx/roll")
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
            wav = _s.addon_manager.generate_magenta("magenta_rt2", {"options": options, "text": req.style.strip()}, req.job)
        except RuntimeError as exc:
            raise HTTPException(499 if "TASK_CANCELLED" in str(exc) else 503, str(exc)) from exc
    uid = f"sfx_{uuid.uuid4().hex}"
    _s.SFX_DIR.mkdir(parents=True, exist_ok=True)
    path = _s.SFX_DIR / f"{uid}.wav"
    path.write_bytes(wav)
    duration = _s.probe_duration(path)
    if not duration:
        path.unlink(missing_ok=True)
        raise HTTPException(502, "RT2 未返回有效音频")
    # Peak-safe 4x-oversampled true-peak normalization (Rule 12: <= -1.0 dBTP).
    roll_gain = _s.normalize_sfx_wav(path)
    return {"id": uid, "audio_url": f"/workspace_audio/sfx/{path.name}", "duration": duration,
            "seed": req.seed, "sample_rate": 48000, "normalized": roll_gain is not None}


@router.post("/api/sfx/accompany/{job}/cancel")
def api_sfx_cancel_accompaniment(job: str):
    return {"cancelled": _s.addon_manager.cancel_accompaniment(job)}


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
            acc_fn = _s.addon_manager.generate_accompaniment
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
                wav = _s.addon_manager.generate_magenta("magenta_rt3", rt3_req, req.job)
        else:
            wav = _s.addon_manager.generate_accompaniment(padded, req.role, req.style, seed, req.job)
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


@router.post("/api/sfx/accompany")
def api_sfx_accompany(req: AccompanimentReq):
    source = _s.resolve_local_audio(req.source_url)
    if not source.is_file():
        raise HTTPException(404, "请重新导入录音")
    duration = _s.probe_duration(source)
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
    _s.SFX_DIR.mkdir(parents=True, exist_ok=True)
    path = _s.SFX_DIR / f"{uid}.wav"
    path.write_bytes(wav)
    actual = _s.probe_duration(path)
    if not actual:
        path.unlink(missing_ok=True)
        raise HTTPException(502, "Magenta RT3 未返回有效音频")
    # Peak-safe 4x-oversampled true-peak normalization (Rule 12: <= -1.0 dBTP).
    acc_gain = _s.normalize_sfx_wav(path)
    return {
        "ok": True, "id": uid, "audio_url": f"/workspace_audio/sfx/{path.name}",
        "duration": actual, "sample_rate": 48000, "seed": seed, "model_id": "magenta_rt3",
        "prompt": req.style.strip() or req.role, "track_type": "music",
        "normalized": acc_gain is not None, "loop_crossfade": False, "elapsed_sec": time.monotonic() - started,
    }


class SfxGenerateReq(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=1200)
    negative_prompt: Optional[str] = Field(default=None, max_length=600)
    duration: float = Field(default=8.0, ge=-1.0, le=380.0)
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
        return bool(_s.local_llm_manager.is_installed())
    if provider == "openai_compat":
        return bool(str(cfg.get("base_url") or "").strip())
    if provider == "openai":
        return bool(os.environ.get("OPENAI_API_KEY", "").strip() or str(cfg.get("api_key") or "").strip())
    return bool(_s._resolve_gemini_llm_key(cfg.get("api_key")) or _s.local_llm_manager.is_installed())


def _extract_prompt_duration_sec(prompt: str) -> Optional[float]:
    """Parse explicit duration hints like '3秒', '12.5s', '15 sec', '2分钟', '1.5 min'."""
    text = (prompt or "").strip()
    if not text:
        return None
    m_min = re.search(
        r"(?<!\d)(\d{1,2}(?:\.\d{1,2})?)\s*(?:分钟|分半?|mins?|minutes?)(?![a-zA-Z])",
        text,
        re.IGNORECASE,
    )
    if m_min:
        try:
            val = float(m_min.group(1)) * 60.0
            if "半" in m_min.group(0):
                val += 30.0
            if math.isfinite(val) and val > 0:
                return val
        except ValueError:
            pass
    m_sec = re.search(
        r"(?<!\d)(\d{1,3}(?:\.\d{1,2})?)\s*(?:秒钟|秒|secs?|seconds?|s)(?![a-zA-Z])",
        text,
        re.IGNORECASE,
    )
    if m_sec:
        try:
            val = float(m_sec.group(1))
            if math.isfinite(val) and val > 0:
                return val
        except ValueError:
            pass
    return None


def _estimate_auto_sfx_duration(
    prompt: str,
    track_type: str,
    max_duration: float,
    llm_hint: Optional[float] = None,
) -> Tuple[float, str]:
    """Resolve an automatic target duration (seconds, source_tag) for Stable Audio 3."""
    cap = max(1.0, float(max_duration or 120.0))
    explicit = _extract_prompt_duration_sec(prompt)
    if explicit is not None:
        return round(max(1.0, min(cap, explicit)), 2), "prompt"

    if llm_hint is not None:
        try:
            hv = float(llm_hint)
            if math.isfinite(hv) and hv > 0:
                llm_cap = min(cap, 60.0 if track_type == "sfx" else 90.0)
                return round(max(1.0, min(llm_cap, hv)), 2), "llm"
        except (TypeError, ValueError):
            pass

    low = (prompt or "").lower()
    if track_type == "instrument":
        if any(k in low for k in ("one-shot", "oneshot", "pluck", "hit", "stab", "单音", "拨弦一下")):
            return min(cap, 4.0), "heuristic"
        return min(cap, 12.0), "heuristic"
    if track_type == "music":
        if any(k in low for k in ("jingle", "stinger", "intro", "logo", "片头", "开场", "转场", "短片")):
            return min(cap, 20.0), "heuristic"
        if any(k in low for k in ("documentary", "podcast", "overture", "underscore", "纪录片", "播客", "序曲", "铺底", "长")):
            return min(cap, 45.0), "heuristic"
        return min(cap, 30.0), "heuristic"

    # SFX acoustic heuristics (short transient vs transition vs sustained ambience).
    if any(k in low for k in ("click", "beep", "ding", "doorbell", "knock", "shutter", "snap", "button", "tap", "drop", "按键", "点击", "快门", "门铃", "敲门", "关门", "开关", "嘀", "叮", "落针", "一声", "一下")):
        return min(cap, 3.0), "heuristic"
    if any(k in low for k in ("whoosh", "riser", "sweep", "swoosh", "transition", "impact", "boom", "thunder", "siren", "car pass", "转场", "掠过", "呼啸", "雷声", "警笛", "撞击", "爆炸", "轰鸣")):
        return min(cap, 5.0), "heuristic"
    if any(k in low for k in ("rain", "forest", "ocean", "sea", "wave", "wind", "ambience", "ambient", "cafe", "crowd", "night", "fire", "crackle", "雨", "森林", "海浪", "风声", "环境音", "咖啡馆", "人群", "夜晚", "篝火", "庭院", "持续", "循环")):
        return min(cap, 15.0), "heuristic"
    if any(k in low for k in ("footstep", "steps", "typing", "engine", "train", "脚步", "打字", "引擎", "火车", "水流", "溪流")):
        return min(cap, 8.0), "heuristic"
    return min(cap, 6.0), "heuristic"


def _translate_and_plan_sfx_prompt(
    raw_prompt: str,
    auto_translate: Optional[bool],
    llm_cfg: Optional[dict],
    track_type: str = "sfx",
    estimate_duration: bool = False,
) -> Tuple[str, bool, str, Optional[float]]:
    """Translate CJK audio prompts to English and optionally estimate recommended duration in one LLM call."""
    cleaned = raw_prompt.strip()
    has_cjk = bool(re.search(r"[\u4e00-\u9fff]", cleaned))
    need_translate = has_cjk and auto_translate is not False
    if not need_translate and not estimate_duration:
        return cleaned, False, "", None

    explicit_true = auto_translate is True
    cfg = llm_cfg or {}
    provider = str(cfg.get("provider") or "gemini").strip()
    has_key = bool(_s._resolve_gemini_llm_key(cfg.get("api_key")))
    has_local_llm = _s.local_llm_manager.is_installed()
    if not _sfx_llm_is_available(cfg):
        if need_translate and explicit_true:
            if provider == "local_llm" and not has_local_llm:
                return cleaned, False, "尚未下载内置离线 Qwen3.5-4B，已直接使用中文原文生成", None
            if provider == "gemini" and not has_key and not has_local_llm:
                return cleaned, False, "未配置翻译模型，已直接使用中文原文生成", None
        return cleaned, False, "", None

    role_hint = {
        "music": "background music / BGM prompt engineer for Stable Audio 3. Describe genre, instrumentation, tempo/BPM, mood, and mix.",
        "instrument": "solo instrument loop prompt engineer for Stable Audio 3. Describe instrument timbre, playing technique, BPM, key/feel, and clean dry/room tone.",
    }.get(
        track_type,
        "Foley and sound design prompt engineer for Stable Audio 3. Specify material, action, space/reverb, and texture without unwanted music or speech.",
    )
    if estimate_duration:
        sys_prompt = (
            f"You are an expert {role_hint} "
            "Translate the description into a concise English prompt (10-30 words; if already English, keep/refine it lightly) "
            "and recommend an ideal duration in seconds (recommended_duration_sec): transient one-shot SFX 2-4s, transitions 4-6s, "
            "continuous ambience 12-20s, solo instrument loops 8-16s, BGM underscore 20-45s. "
            'Return ONLY JSON matching {"english_prompt": "...", "recommended_duration_sec": 8}.'
        )
    else:
        sys_prompt = (
            f"You are an expert {role_hint} "
            "Translate the user's description into a concise, vivid English prompt (10-30 words). "
            'Return ONLY JSON matching {"english_prompt": "..."}.'
        )
    try:
        out = _s.call_llm_json(cleaned, sys_prompt, cfg, json_schema=_s.SFX_PROMPT_SCHEMA)
        en = str(out.get("english_prompt") or "").strip()
        raw_dur = out.get("recommended_duration_sec")
        dur_hint: Optional[float] = None
        if isinstance(raw_dur, (int, float)) and not isinstance(raw_dur, bool):
            if math.isfinite(float(raw_dur)) and float(raw_dur) > 0:
                dur_hint = float(raw_dur)
        if en and need_translate:
            return en, True, "", dur_hint
        return cleaned, False, "", dur_hint
    except Exception as exc:
        return (
            cleaned,
            False,
            f"自动译为英文失败，已使用原文生成（{str(exc)[:80]}）" if need_translate else "",
            None,
        )


def _translate_sfx_prompt_if_needed(
    raw_prompt: str,
    auto_translate: Optional[bool],
    llm_cfg: Optional[dict],
    track_type: str = "sfx",
) -> Tuple[str, bool, str]:
    """Translate CJK audio prompts into English when auto_translate is True or None (auto when LLM ready)."""
    en, translated, note, _ = _translate_and_plan_sfx_prompt(
        raw_prompt, auto_translate, llm_cfg, track_type=track_type, estimate_duration=False
    )
    return en, translated, note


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
        if _s._addon_installed(aid):
            try:
                for p in _s.addon_manager.addon_file_paths(aid):
                    if p.is_file() and p.stat().st_size > 0:
                        candidates.append(p)
            except Exception:
                pass
    # 2. Check sfx_manager GGUF paths (active model first, then remaining catalog keys).
    active_mid = ""
    try:
        active_mid = str(_s.sfx_manager.get_active_model_id() or "")
    except Exception:
        active_mid = ""
    for mk in [active_mid, "medium", "small-music", "small-sfx"]:
        if not mk:
            continue
        try:
            p = _s.sfx_manager.gguf_model_path(mk)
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
        _s.run_ffmpeg(
            ["ffmpeg", "-y", "-i", str(src_path), "-ar", str(sr), "-ac", str(ch), "-c:a", "pcm_s16le", str(src_44k)],
            err_prefix="Failed to prepare source PCM for inpaint crossfade",
        )
        _s.run_ffmpeg(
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
        _s.logger.warning("Stable Audio 3 inpaint boundary crossfade skipped: %s", exc)
        return False
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


@router.get("/api/local/sfx/status")
def api_sfx_status():
    return {"ok": True, **_s.sfx_manager.get_status()}


@router.post("/api/local/sfx/select")
def api_sfx_select(req: SfxModelReq):
    try:
        st = _s.sfx_manager.select_model(req.model_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True, **st}


@router.post("/api/local/sfx/install")
def api_sfx_install(req: Optional[SfxInstallReq] = None):
    target_mid = req.model_id if req is not None else None
    try:
        _s.sfx_manager.start_install(model_id=target_mid)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"ok": True, **_s.sfx_manager.get_status(force=True)}


@router.post("/api/local/sfx/cancel")
def api_sfx_cancel():
    addon_cancelled = False
    mlx_cancelled = False
    was_busy = False
    task = _s.addon_manager.get_task_status()
    if task.get("active") and task.get("task_type") == "sfx":
        was_busy = True
        res = _s.addon_manager.cancel_active_task()
        addon_cancelled = bool(res.get("cancelled", True)) if isinstance(res, dict) else True
    try:
        if _s.sfx_manager.is_busy():
            was_busy = True
            _s.sfx_manager.unload(fast=True, force=True)
            mlx_cancelled = True
    except Exception:
        pass
    try:
        if getattr(_s.sfx_manager, "is_installing", lambda: False)():
            was_busy = True
            inst_res = _s.sfx_manager.cancel_install()
            if isinstance(inst_res, dict) and inst_res.get("cancelled"):
                mlx_cancelled = True
    except Exception:
        pass
    return {
        "ok": True,
        "cancelled": bool(addon_cancelled or mlx_cancelled),
        "was_busy": bool(was_busy),
    }


@router.delete("/api/local/sfx/legacy-mlx")
def api_sfx_cleanup_legacy_mlx():
    res = _s.sfx_manager.cleanup_legacy_mlx()
    return {**res, "sfx": _s.sfx_manager.get_status(force=True)}


@router.delete("/api/local/sfx/model/{model_id}")
def api_sfx_delete_model(model_id: str):
    try:
        st = _s.sfx_manager.delete_model(model_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"删除模型缓存失败: {exc}") from exc
    return {"ok": True, **st}


@router.post("/api/sfx/generate")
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
        src_audio_path = _s.resolve_local_audio(src_audio_url)
        if audio_kind == "inpaint_audio":
            mask_start_str, mask_end_str, mask_spans = _validate_inpaint_mask_bounds(
                req.inpaint_mask_start_sec, req.inpaint_mask_end_sec
            )

    is_auto_duration = float(req.duration) <= 0.0
    effective_prompt, translated, translation_note, llm_dur_hint = _translate_and_plan_sfx_prompt(
        req.prompt,
        req.auto_translate,
        req.llm,
        track_type=req.track_type,
        estimate_duration=is_auto_duration,
    )
    active_mid = str(_s.sfx_manager.get_active_model_id() or "medium")
    max_dur = 380.0 if "medium" in active_mid.lower() else 120.0
    auto_duration_source = ""
    if is_auto_duration:
        if audio_kind == "inpaint_audio" and src_audio_path is not None and src_audio_path.is_file():
            src_dur = _s.probe_duration(src_audio_path) or 8.0
            span_end = max((ev for _, ev in mask_spans), default=0.0)
            target_duration = round(max(1.0, min(max_dur, max(src_dur, span_end))), 2)
            auto_duration_source = "source_audio"
        else:
            target_duration, auto_duration_source = _estimate_auto_sfx_duration(
                req.prompt, req.track_type, max_dur, llm_hint=llm_dur_hint
            )
    else:
        target_duration = round(max(1.0, min(max_dur, float(req.duration))), 2)

    uid = uuid.uuid4().hex[:8]
    fname = f"sfx_{uid}.wav"
    _s.SFX_DIR.mkdir(parents=True, exist_ok=True)
    out_wav = _s.SFX_DIR / fname
    used_backend = "mlx"

    if is_audio_conditioned:
        assert src_audio_path is not None
        gguf_path = _s._resolve_stable_audio_gguf_path()
        from sfx_worker import format_track_prompt

        eff_track_prompt = format_track_prompt(effective_prompt, req.track_type)
        t0 = time.monotonic()
        _s._touch_heavy_activity("addons")
        try:
            with _s.addon_manager.task_cancel_scope("sfx"):
                wav_bytes, sr = _s._call_with_supported_kwargs(
                    _s.addon_manager.generate_stable_audio_gguf,
                    gguf_path=gguf_path,
                    prompt=eff_track_prompt,
                    duration_sec=target_duration,
                    negative_prompt=(req.negative_prompt or "").strip(),
                    steps=req.steps,
                    cfg_scale=req.cfg_scale,
                    seed=req.seed,
                    audio_path=src_audio_path,
                    audio_input_kind=audio_kind,
                    init_noise_level=req.init_noise_level,
                    inpaint_mask_start_sec=mask_start_str if audio_kind == "inpaint_audio" else None,
                    inpaint_mask_end_sec=mask_end_str if audio_kind == "inpaint_audio" else None,
                    timeout=480 if target_duration > 60.0 else 240,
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
            _s._touch_heavy_activity("addons")

        out_wav.write_bytes(wav_bytes)
        used_backend = "audiocpp_gguf"
        unmasked_crossfaded = False
        if audio_kind == "inpaint_audio" and req.crossfade_unmasked and mask_spans:
            unmasked_crossfaded = _crossfade_inpaint_unmasked_pcm(src_audio_path, out_wav, mask_spans)
        res = {
            "ok": True,
            "sample_rate": int(sr or 44100),
            "duration": _s.probe_duration(out_wav) or target_duration,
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
            res = _s.sfx_manager.generate(
                prompt=effective_prompt,
                out_path=out_wav,
                duration=target_duration,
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
        sfx_gain_db = _s.normalize_sfx_wav(out_wav) or 0.0
    did_normalize = bool(res.get("normalized") or (req.normalize and sfx_gain_db != 0.0))
    did_crossfade = False
    if req.loop_crossfade and out_wav.is_file():
        did_crossfade = _s._apply_loop_crossfade_wav(out_wav, fade_ms=200)
    dur = _s.probe_duration(out_wav) or float(res.get("duration") or target_duration)
    out_payload: Dict[str, Any] = {
        "ok": True,
        "id": f"sfx_{uid}",
        "audio_url": f"/workspace_audio/sfx/{fname}",
        "duration": round(dur, 3),
        "auto_duration": is_auto_duration,
        "auto_duration_source": auto_duration_source,
        "resolved_duration": round(target_duration, 2),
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


__all__ = [
    "AccompanimentReq",
    "BackingMixReq",
    "SfxDuckMixReq",
    "SfxPostprocessReq",
    "RollNote",
    "RollReq",
    "SfxAccompanyReq",
    "SfxGenerateReq",
    "SfxInstallReq",
    "SfxModelReq",
    "SfxRollReq",
    "_crossfade_inpaint_unmasked_pcm",
    "_estimate_auto_sfx_duration",
    "_extract_prompt_duration_sec",
    "_render_accompaniment",
    "_resolve_stable_audio_gguf_path",
    "_roll_frames",
    "_sfx_llm_is_available",
    "_translate_and_plan_sfx_prompt",
    "_translate_sfx_prompt_if_needed",
    "_validate_inpaint_mask_bounds",
    "api_sfx_accompany",
    "api_sfx_cancel",
    "api_sfx_cancel_accompaniment",
    "api_sfx_cleanup_legacy_mlx",
    "api_sfx_delete_model",
    "api_sfx_duck_mix",
    "api_sfx_generate",
    "api_sfx_install",
    "api_sfx_mix",
    "api_sfx_postprocess",
    "api_sfx_roll",
    "api_sfx_select",
    "api_sfx_status",
]
