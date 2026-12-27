"""Sonora adr API routes (extracted from server.py).

All mutable server globals, managers, paths, and helpers are accessed via
`import server as _s` at call time so `unittest.mock.patch.object(server, ...)`
continues to intercept cleanly.
"""

from fastapi import APIRouter
from fastapi import File
from fastapi import Form
from fastapi import HTTPException
from fastapi import UploadFile
from pathlib import Path
from pydantic import BaseModel
from typing import Any
from typing import Dict
from typing import List
from typing import Literal
from typing import Optional
import math
import random
import re
import shutil
import time
import uuid
import wave

import server as _s
from server import AdrPatchReq

router = APIRouter()

@router.post("/api/adr/import")
def api_adr_import(
    file: Optional[UploadFile] = File(None),
    demo_path: Optional[str] = Form(None),
    language: str = Form("zh-CN"),
    asr_engine: str = Form("auto"),
):
    sid = uuid.uuid4().hex[:8]
    _s.ADR_DIR.mkdir(parents=True, exist_ok=True)
    src_48k = _s.ADR_DIR / f"adr_src_{sid}.wav"
    raw_tmp: Optional[Path] = None
    try:
        if demo_path:
            raw_p = _s.resolve_local_audio(demo_path)
            _s.convert_to_48k_stereo(raw_p, src_48k)
        elif file is not None:
            raw_tmp = _s.ADR_DIR / f"adr_raw_{sid}.bin"
            _s._stream_upload_to_file(file, raw_tmp, max_bytes=_s.MAX_UPLOAD_VIDEO_BYTES)
            _s.convert_to_48k_stereo(raw_tmp, src_48k)
        else:
            raise HTTPException(status_code=400, detail="Provide an audio file or demo_path.")
    finally:
        if raw_tmp is not None:
            raw_tmp.unlink(missing_ok=True)

    try:
        raw_segs, engine_used, asr_warning = _s.transcribe_audio_with_warning(src_48k, language, asr_engine)
    except Exception:
        src_48k.unlink(missing_ok=True)
        raise

    segments = []
    for i, s in enumerate(raw_segs):
        txt = s["text"].strip()
        if txt:
            segments.append({
                "id": f"line_{i}",
                "index": len(segments),
                "start": round(float(s["start"]), 3),
                "end": round(float(s["end"]), 3),
                "text": txt,
                "orig_text": txt,
                "patched": False,
                "words": list(s.get("words") or []),
            })

    return {
        "ok": True,
        "session_id": sid,
        "engine_used": engine_used,
        "asr_warning": asr_warning,
        "audio_url": f"/workspace_audio/adr/{src_48k.name}",
        "duration": _s.probe_duration(src_48k),
        "segments": segments,
    }


def _fmt_ass_ts(sec: float) -> str:
    total_cs = max(0, int(round(max(0.0, float(sec)) * 100.0)))
    cs = total_cs % 100
    total_s = total_cs // 100
    s = total_s % 60
    m = (total_s // 60) % 60
    h = total_s // 3600
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"


def _escape_ass_text(text: str) -> str:
    return (text or "").replace("\\", "\\\\").replace("{", "\\{").replace("}", "\\}").replace("\n", "\\N")


class AdrExportSubtitlesReq(BaseModel):
    segments: List[dict]
    format: Literal["srt", "ass"] = "srt"
    source_name: str = ""


@router.post("/api/adr/export-subtitles")
def api_adr_export_subtitles(req: AdrExportSubtitlesReq):
    """Export ADR segments as standard .srt or word-level karaoke .ass (consuming Qwen3-ForcedAligner words[])."""
    raw_src = Path((req.source_name or "").strip()).stem if (req.source_name or "").strip() else ""
    sub_stem = _s._safe_export_stem(raw_src, f"sonora_adr_{int(time.time())}")
    if req.format == "srt":
        blocks: List[str] = []
        idx = 1
        for seg in req.segments:
            txt = str(seg.get("text") or "").strip()
            if not txt:
                continue
            s = _s._parse_finite_nonneg_float(seg.get("start"), 0.0, "Segment start")
            e = max(s + 0.05, _s._parse_finite_nonneg_float(seg.get("end"), s + 1.0, "Segment end"))
            blocks.append(f"{idx}\n{_s.fmt_srt_ts(s)} --> {_s.fmt_srt_ts(e)}\n{txt}")
            idx += 1
        return {
            "ok": True,
            "format": "srt",
            "filename": f"{sub_stem}.srt",
            "content": "\n\n".join(blocks),
        }

    header = [
        "[Script Info]",
        "Title: Sonora ADR Karaoke Subtitles",
        "ScriptType: v4.00+",
        "PlayResX: 1920",
        "PlayResY: 1080",
        "ScaledBorderAndShadow: yes",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        "Style: Default,PingFang SC,56,&H0018B3F5,&H00FFFFFF,&H0012151C,&H80000000,1,0,0,0,100,100,0,0,1,2.5,1,2,40,40,48,1",
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]
    events: List[str] = []
    for seg in req.segments:
        txt = str(seg.get("text") or "").strip()
        if not txt:
            continue
        s = _s._parse_finite_nonneg_float(seg.get("start"), 0.0, "Segment start")
        e = max(s + 0.05, _s._parse_finite_nonneg_float(seg.get("end"), s + 1.0, "Segment end"))
        words = seg.get("words") if isinstance(seg.get("words"), list) else []
        if words:
            parts: List[str] = []
            prev_end = s
            for w in words:
                if not isinstance(w, dict):
                    continue
                w_txt = str(w.get("text") or w.get("word") or "").strip()
                if not w_txt:
                    continue
                ws = max(prev_end, _s._parse_finite_nonneg_float(w.get("start"), prev_end, "Word start"))
                we = max(ws + 0.02, _s._parse_finite_nonneg_float(w.get("end"), ws + 0.1, "Word end"))
                gap_cs = int(round(max(0.0, ws - prev_end) * 100.0))
                if gap_cs >= 5:
                    parts.append(f"{{\\k{gap_cs}}}")
                dur_cs = max(2, int(round((we - ws) * 100.0)))
                parts.append(f"{{\\kf{dur_cs}}}{_escape_ass_text(w_txt)}")
                prev_end = we
            line_text = "".join(parts) if parts else _escape_ass_text(txt)
        else:
            line_text = _escape_ass_text(txt)
        events.append(f"Dialogue: 0,{_fmt_ass_ts(s)},{_fmt_ass_ts(e)},Default,,0,0,0,,{line_text}")

    return {
        "ok": True,
        "format": "ass",
        "filename": f"{sub_stem}.ass",
        "content": "\n".join(header + events),
    }


def compute_adr_timestamps(
    segs: List[dict],
    target_index: int,
    new_text: str,
    new_line_dur: float,
    has_before: bool,
    has_after: bool,
    cf: float,
    orig_start_override: Optional[float] = None,
    orig_end_override: Optional[float] = None,
) -> List[dict]:
    """Compute exact stitched timestamps after an ADR patch with crossfade overlap."""
    out = [dict(s) for s in segs]
    seg = out[target_index]
    orig_start = float(orig_start_override) if orig_start_override is not None else float(seg["start"])
    orig_end = float(orig_end_override) if orig_end_override is not None else float(seg["end"])

    actual_start = round(max(0.0, orig_start - (cf if has_before else 0.0)), 3) if has_before else 0.0
    actual_end = round(actual_start + new_line_dur, 3)
    after_new_start = actual_end - (cf if has_after else 0.0)
    dt = after_new_start - orig_end

    seg["text"] = new_text
    seg["start"] = actual_start
    seg["end"] = actual_end
    seg["patched"] = True

    for j in range(target_index + 1, len(out)):
        out[j]["start"] = round(max(0.0, float(out[j]["start"]) + dt), 3)
        out[j]["end"] = round(max(0.0, float(out[j]["end"]) + dt), 3)
    return out


def _safe_seg_dur(seg: Dict[str, Any]) -> float:
    try:
        return float(seg["end"]) - float(seg["start"])
    except (KeyError, TypeError, ValueError):
        return float("inf")


@router.post("/api/adr/patch")
def api_adr_patch(req: AdrPatchReq):
    src_path = _s.resolve_local_audio(req.audio_url)
    if req.target_index < 0 or req.target_index >= len(req.segments):
        raise HTTPException(status_code=400, detail="Invalid target_index.")

    segs = [s.model_dump() for s in req.segments]
    seg = segs[req.target_index]
    total_dur = _s.probe_duration(src_path)
    try:
        seg_start = float(seg["start"])
        seg_end = float(seg["end"])
    except (KeyError, TypeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail="Target segment is missing valid numeric start/end.") from exc
    if not (math.isfinite(seg_start) and math.isfinite(seg_end)) or seg_start < 0 or seg_end <= seg_start:
        raise HTTPException(status_code=400, detail="Invalid segment time range (start must be < end and >= 0).")
    if total_dur > 0:
        if seg_start >= total_dur:
            raise HTTPException(status_code=400, detail="Segment start exceeds audio duration.")
        seg_end = min(seg_end, total_dur)
    if not (req.new_text or "").strip():
        raise HTTPException(status_code=400, detail="Replacement text must not be empty.")

    pid = uuid.uuid4().hex[:8]
    raw_line = _s.ADR_DIR / f"raw_line_{pid}.wav"
    ref_24k = _s.ADR_DIR / f"ref_{pid}.wav"
    line_48k = _s.ADR_DIR / f"line48_{pid}.wav"
    before_p = _s.ADR_DIR / f"before_{pid}.wav"
    after_p = _s.ADR_DIR / f"after_{pid}.wav"
    stitched = _s.ADR_DIR / f"adr_patched_{pid}.wav"

    eff_seed: Optional[int] = None
    try:
        if req.engine == "breeze_local":
            candidates = [
                s for i, s in enumerate(segs)
                if i != req.target_index
                and not s.get("patched")
                and (s.get("orig_text") or s.get("text") or "").strip()
            ]
            # Prefer longest unpatched segment <= BREEZE_MAX_REF_SEC so audio and transcript match 1:1
            within_cap = [s for s in candidates if _safe_seg_dur(s) <= _s.BREEZE_MAX_REF_SEC]
            if within_cap:
                best = max(within_cap, key=lambda x: float(x["end"]) - float(x["start"]))
                ref_start = max(0.0, float(best["start"]))
                ref_end = min(total_dur, float(best["end"])) if total_dur > 0 else float(best["end"])
                ref_text = (best.get("orig_text") or best.get("text") or "").strip()
            elif candidates:
                best = min(candidates, key=lambda x: float(x["end"]) - float(x["start"]))
                ref_start = max(0.0, float(best["start"]))
                ref_end = min(float(best["end"]), ref_start + _s.BREEZE_MAX_REF_SEC)
                if total_dur > 0:
                    ref_end = min(ref_end, total_dur)
                # Audio was truncated below segment end; let ASR re-align transcript if truncated
                ref_text = "" if ref_end < float(best["end"]) - 0.3 else (best.get("orig_text") or best.get("text") or "").strip()
            else:
                ref_start = seg_start
                ref_end = min(seg_end, seg_start + _s.BREEZE_MAX_REF_SEC)
                ref_text = "" if ref_end < seg_end - 0.3 else (seg.get("orig_text") or "").strip()

            if ref_end <= ref_start + 0.05:
                ref_start, ref_end = 0.0, min(_s.BREEZE_MAX_REF_SEC, total_dur)
                ref_text = ""

            _s.run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(src_path), "-ss", f"{ref_start:.3f}", "-to", f"{ref_end:.3f}", "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", str(ref_24k)],
                err_prefix="Failed to slice Breeze reference audio",
            )
            eff_seed = req.seed if req.seed is not None else random.SystemRandom().randint(1, 2147483647)
            raw_local_model = req.model if ("model" in req.model_fields_set and req.model) else "breeze-tts-2"
            eff_local_model = _s.validate_speech_model(raw_local_model, allowed=_s.LOCAL_SPEECH_MODELS, context="ADR local patching")
            wav_bytes = _s._dispatch_local_speech_wav(
                eff_local_model,
                text=req.new_text,
                style=req.style,
                ref_audio=f"/workspace_audio/adr/{ref_24k.name}",
                ref_text=ref_text,
                language="zh-CN" if re.search(r"[\u4e00-\u9fff]", req.new_text) else "en-US",
                guidance_scale=req.guidance_scale,
                seed=eff_seed,
                polyphone_fixes=req.polyphone_fixes,
                speed=req.speed,
                emotion_text=req.emotion_text,
                emotion_audio_url=req.emotion_audio_url,
                emotion_vector=req.emotion_vector,
                emotion_alpha=req.emotion_alpha,
                duration_scale=req.duration_scale,
                ultimate_clone=req.ultimate_clone,
                prefer_bf16=req.prefer_bf16,
            )
            raw_line.write_bytes(wav_bytes)
        else:
            eff_model = _s.validate_speech_model(req.model, allowed=_s.get_gemini_tts_models(), context="ADR gemini_api patching")
            if not (req.voice_id or "").strip():
                raise HTTPException(status_code=400, detail="Gemini API patching requires a selected voice_id.")
            _s.validate_engine_voice(eff_model, req.voice_id)
            wav_bytes = _s.gemini_tts_call(_s.get_gemini_key(), eff_model, req.new_text, req.style, req.voice_id)
            raw_line.write_bytes(_s._apply_wav_speed(wav_bytes, req.speed))

        orig_lufs = _s.measure_wav_lufs(src_path)
        target_lufs = max(-28.0, min(-10.0, round(orig_lufs, 1))) if orig_lufs is not None else _s.SPEECH_TARGET_LUFS
        _s.run_ffmpeg(
            ["ffmpeg", "-y", "-i", str(raw_line), "-ar", "48000", "-ac", "2", "-af", f"highpass=f=80,loudnorm=I={target_lufs:.1f}:TP=-1.5:LRA=11", "-c:a", "pcm_s16le", str(line_48k)],
            err_prefix="ADR line normalization failed",
        )
        if req.tight_rhythm:
            _s._tighten_speech_pauses_wav(line_48k)
        new_line_dur = _s.probe_duration(line_48k)

        # Refine cut boundaries onto quietest silence-valley zero-crossings to prevent trailing syllable echoes
        eff_start = seg_start
        eff_end = seg_end
        if seg_start > 0.08:
            prev_end = None
            if req.target_index > 0:
                try:
                    prev_end = float(segs[req.target_index - 1]["end"])
                except (KeyError, TypeError, ValueError):
                    prev_end = None
            s_lo = (
                max(0.0, prev_end + (seg_start - prev_end) * 0.35)
                if (prev_end is not None and prev_end < seg_start - 0.02)
                else max(0.0, seg_start - 0.16)
            )
            s_hi = min(seg_end - 0.05, seg_start + 0.02)
            eff_start = max(0.0, min(_s._find_silence_valley_cut(src_path, s_lo, s_hi, seg_start), seg_end - 0.05))

        if (total_dur - seg_end) > 0.08:
            next_start = None
            if req.target_index + 1 < len(segs):
                try:
                    next_start = float(segs[req.target_index + 1]["start"])
                except (KeyError, TypeError, ValueError):
                    next_start = None
            e_lo = max(eff_start + 0.05, seg_end - 0.02)
            e_hi = (
                min(total_dur, seg_end + min(0.32, (next_start - seg_end) * 0.72))
                if (next_start is not None and next_start > seg_end + 0.02)
                else min(total_dur, seg_end + 0.25)
            )
            eff_end = max(eff_start + 0.05, min(_s._find_silence_valley_cut(src_path, e_lo, e_hi, seg_end), total_dur))

        has_before = eff_start > 0.08
        has_after = (total_dur - eff_end) > 0.08
        parts: List[Path] = []
        if has_before:
            _s.run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(src_path), "-ss", "0", "-to", f"{eff_start:.3f}", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(before_p)],
                err_prefix="Failed to slice pre-patch audio",
            )
            parts.append(before_p)
        parts.append(line_48k)
        if has_after:
            _s.run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(src_path), "-ss", f"{eff_end:.3f}", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(after_p)],
                err_prefix="Failed to slice post-patch audio",
            )
            parts.append(after_p)

        min_part_dur = min(_s.probe_duration(p) for p in parts)
        cf = 0.035 if (len(parts) > 1 and min_part_dur >= 0.12) else 0.0

        if len(parts) == 1:
            shutil.copyfile(parts[0], stitched)
        elif cf == 0.0:
            inputs = []
            streams = []
            for idx_p, p in enumerate(parts):
                inputs += ["-i", str(p)]
                streams.append(f"[{idx_p}:a]")
            _s.run_ffmpeg(
                ["ffmpeg", "-y", *inputs, "-filter_complex", f"{''.join(streams)}concat=n={len(parts)}:v=0:a=1[out]", "-map", "[out]", "-c:a", "pcm_s16le", str(stitched)],
                err_prefix="ADR concat failed",
            )
        elif len(parts) == 2:
            _s.run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(parts[0]), "-i", str(parts[1]), "-filter_complex", f"[0:a][1:a]acrossfade=d={cf:.3f}:c1=tri:c2=tri[out]", "-map", "[out]", "-c:a", "pcm_s16le", str(stitched)],
                err_prefix="ADR crossfade failed",
            )
        else:
            _s.run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(parts[0]), "-i", str(parts[1]), "-i", str(parts[2]), "-filter_complex", f"[0:a][1:a]acrossfade=d={cf:.3f}:c1=tri:c2=tri[m];[m][2:a]acrossfade=d={cf:.3f}:c1=tri:c2=tri[out]", "-map", "[out]", "-c:a", "pcm_s16le", str(stitched)],
                err_prefix="ADR 3-way crossfade failed",
            )

        updated_segs = compute_adr_timestamps(
            segs,
            req.target_index,
            req.new_text,
            new_line_dur,
            has_before,
            has_after,
            cf,
            orig_start_override=eff_start,
            orig_end_override=eff_end,
        )
        return {
            "ok": True,
            "stitched_url": f"/workspace_audio/adr/{stitched.name}",
            "duration": _s.probe_duration(stitched),
            "segments": updated_segs,
            "seed": eff_seed,
            "cut_window": [round(eff_start, 3), round(eff_end, 3)],
        }
    finally:
        for p in (ref_24k, raw_line, line_48k, before_p, after_p):
            p.unlink(missing_ok=True)


class AdrCutReq(BaseModel):
    audio_url: str
    segments: List[Dict[str, Any]]
    cut_start: float
    cut_end: float


def _join_adr_words(words: List[Dict[str, Any]]) -> str:
    parts: List[str] = []
    for w in words:
        t = str(w.get("text") or "").strip()
        if not t:
            continue
        if (
            parts
            and re.match(r"^[A-Za-z0-9]", t)
            and re.search(r"[A-Za-z0-9]$", parts[-1])
        ):
            parts.append(" " + t)
        else:
            parts.append(t)
    return "".join(parts).strip()


class AdrTrimSilencesReq(BaseModel):
    audio_url: str
    max_gap_sec: float = 0.65
    keep_gap_sec: float = 0.25
    threshold_db: float = -38.0


@router.post("/api/adr/trim-silences")
def api_adr_trim_silences(req: AdrTrimSilencesReq):
    """Trim long silent gaps (> max_gap_sec) down to keep_gap_sec using ffmpeg silenceremove."""
    src_path = _s.resolve_local_audio(req.audio_url)
    max_gap = max(0.2, min(5.0, float(req.max_gap_sec or 0.65)))
    keep_gap = max(0.05, min(max_gap, float(req.keep_gap_sec or 0.25)))
    thresh = max(-60.0, min(-15.0, float(req.threshold_db or -38.0)))
    out_name = f"adr_trim_{uuid.uuid4().hex[:8]}.wav"
    out_path = _s.ADR_DIR / out_name
    # Preserve source channel layout (stereo ADR sessions must not be downmixed to mono).
    src_channels = 2
    try:
        with wave.open(str(src_path), "rb") as wf:
            ch = wf.getnchannels()
            if ch in (1, 2):
                src_channels = ch
    except Exception:
        src_channels = 2
    # silenceremove: keep up to keep_gap of silence when silence exceeds max_gap
    af = (
        f"silenceremove=stop_periods=-1:stop_duration={keep_gap:.2f}"
        f":stop_threshold={thresh:.1f}dB:detection=peak"
    )
    _s.run_ffmpeg(
        ["ffmpeg", "-y", "-i", str(src_path), "-af", af, "-ar", "48000", "-ac", str(src_channels), "-c:a", "pcm_s16le", str(out_path)],
        err_prefix="ADR trim silences failed",
    )
    orig_dur = _s.probe_duration(src_path)
    new_dur = _s.probe_duration(out_path)
    trimmed_sec = round(max(0.0, orig_dur - new_dur), 2)
    return {
        "ok": True,
        "audio_url": f"/workspace_audio/adr/{out_name}",
        "duration": new_dur,
        "trimmed_sec": trimmed_sec,
        "channels": src_channels,
        "timestamps_invalidated": trimmed_sec > 0.0,
        "segments": [] if trimmed_sec > 0.0 else None,
        "warning": (
            "已裁切中间气口/静音，原有台词时间轴已失效；如需继续按句修音或导出字幕，请重新识别时间轴。"
            if trimmed_sec > 0.0
            else ""
        ),
    }


@router.post("/api/adr/cut")
def api_adr_cut(req: AdrCutReq):
    src_path = _s.resolve_local_audio(req.audio_url)
    total_dur = _s.probe_duration(src_path)
    try:
        cut_start = float(req.cut_start)
        cut_end = float(req.cut_end)
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail="Invalid cut_start or cut_end.") from exc
    if not (math.isfinite(cut_start) and math.isfinite(cut_end)) or cut_start < 0:
        raise HTTPException(status_code=400, detail="cut_start and cut_end must be finite and >= 0.")
    if total_dur > 0:
        cut_end = min(cut_end, total_dur)
    if cut_end - cut_start < 0.04:
        raise HTTPException(status_code=400, detail="Cut range must be at least 0.04s.")

    eff_start = cut_start
    eff_end = cut_end
    if cut_start > 0.04:
        s_lo = max(0.0, cut_start - 0.025)
        s_hi = min(cut_end - 0.03, cut_start + 0.025)
        if s_hi > s_lo:
            eff_start = max(0.0, min(_s._find_silence_valley_cut(src_path, s_lo, s_hi, cut_start), cut_end - 0.03))
    if total_dur <= 0 or (total_dur - cut_end) > 0.04:
        e_lo = max(eff_start + 0.03, cut_end - 0.025)
        e_hi = min(total_dur, cut_end + 0.025) if total_dur > 0 else cut_end + 0.025
        if e_hi > e_lo:
            eff_end = max(eff_start + 0.03, _s._find_silence_valley_cut(src_path, e_lo, e_hi, cut_end))
            if total_dur > 0:
                eff_end = min(eff_end, total_dur)

    has_before = eff_start > 0.04
    has_after = total_dur > 0 and (total_dur - eff_end) > 0.04
    if not has_before and not has_after:
        raise HTTPException(status_code=400, detail="不能删除整段录音 / Cannot delete the entire recording.")

    pid = uuid.uuid4().hex[:8]
    before_p = _s.ADR_DIR / f"cut_before_{pid}.wav"
    after_p = _s.ADR_DIR / f"cut_after_{pid}.wav"
    stitched = _s.ADR_DIR / f"adr_cut_{pid}.wav"

    try:
        parts: List[Path] = []
        if has_before:
            _s.run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(src_path), "-ss", "0", "-to", f"{eff_start:.3f}", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(before_p)],
                err_prefix="Failed to slice pre-cut audio",
            )
            parts.append(before_p)
        if has_after:
            _s.run_ffmpeg(
                ["ffmpeg", "-y", "-i", str(src_path), "-ss", f"{eff_end:.3f}", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(after_p)],
                err_prefix="Failed to slice post-cut audio",
            )
            parts.append(after_p)

        cf = 0.0
        if len(parts) == 1:
            shutil.copyfile(parts[0], stitched)
        else:
            min_part_dur = min(_s.probe_duration(p) for p in parts)
            if min_part_dur >= 0.08:
                cf = 0.025
                _s.run_ffmpeg(
                    ["ffmpeg", "-y", "-i", str(parts[0]), "-i", str(parts[1]), "-filter_complex", f"[0:a][1:a]acrossfade=d={cf:.3f}:c1=tri:c2=tri[out]", "-map", "[out]", "-c:a", "pcm_s16le", str(stitched)],
                    err_prefix="ADR cut crossfade failed",
                )
            else:
                _s.run_ffmpeg(
                    ["ffmpeg", "-y", "-i", str(parts[0]), "-i", str(parts[1]), "-filter_complex", "[0:a][1:a]concat=n=2:v=0:a=1[out]", "-map", "[out]", "-c:a", "pcm_s16le", str(stitched)],
                    err_prefix="ADR cut concat failed",
                )

        removed = (eff_end - eff_start) + (cf if (has_before and has_after) else 0.0)
        updated_segs: List[Dict[str, Any]] = []
        for raw_seg in req.segments:
            seg = dict(raw_seg)
            try:
                s_start = float(seg["start"])
                s_end = float(seg["end"])
            except (KeyError, TypeError, ValueError):
                continue

            if s_start >= eff_start - 0.02 and s_end <= eff_end + 0.02:
                continue

            raw_words = seg.get("words")
            if isinstance(raw_words, list) and len(raw_words) > 0:
                new_words: List[Dict[str, Any]] = []
                removed_any_word = False
                for rw in raw_words:
                    try:
                        ws = float(rw["start"])
                        we = float(rw["end"])
                    except (KeyError, TypeError, ValueError):
                        continue
                    wmid = 0.5 * (ws + we)
                    if (ws >= eff_start - 0.01 and we <= eff_end + 0.01) or (eff_start <= wmid <= eff_end):
                        removed_any_word = True
                        continue
                    nw = dict(rw)
                    if ws >= eff_end:
                        nw["start"] = round(max(0.0, ws - removed), 3)
                        nw["end"] = round(max(nw["start"] + 0.02, we - removed), 3)
                    elif we > eff_start:
                        nw["start"] = round(max(0.0, ws), 3)
                        nw["end"] = round(max(nw["start"] + 0.02, eff_start if we <= eff_end else we - removed), 3)
                    new_words.append(nw)

                if not new_words:
                    continue
                seg["words"] = new_words
                if removed_any_word:
                    rebuilt = _join_adr_words(new_words)
                    if rebuilt:
                        seg["text"] = rebuilt
                        seg["orig_text"] = rebuilt

            if s_start >= eff_end:
                new_s = max(0.0, s_start - removed)
                new_e = max(new_s + 0.02, s_end - removed)
            elif s_end > eff_start:
                new_s = max(0.0, s_start)
                if s_end <= eff_end:
                    new_e = max(new_s + 0.02, eff_start)
                else:
                    new_e = max(new_s + 0.02, s_end - removed)
            else:
                new_s = max(0.0, s_start)
                new_e = max(new_s + 0.02, s_end)

            seg["start"] = round(new_s, 3)
            seg["end"] = round(new_e, 3)
            seg["index"] = len(updated_segs)
            updated_segs.append(seg)

        return {
            "ok": True,
            "stitched_url": f"/workspace_audio/adr/{stitched.name}",
            "duration": _s.probe_duration(stitched),
            "segments": updated_segs,
            "cut_window": [round(eff_start, 3), round(eff_end, 3)],
        }
    finally:
        for p in (before_p, after_p):
            p.unlink(missing_ok=True)


__all__ = [
    "AdrCutReq",
    "AdrExportSubtitlesReq",
    "AdrTrimSilencesReq",
    "_escape_ass_text",
    "_fmt_ass_ts",
    "_join_adr_words",
    "_safe_seg_dur",
    "api_adr_cut",
    "api_adr_export_subtitles",
    "api_adr_import",
    "api_adr_patch",
    "api_adr_trim_silences",
    "compute_adr_timestamps",
]
