"""Hard verification checks for Sonora Agent output.

Taste cannot be automated, but many failed generations are objectively detectable:
silent/empty audio, severe clipping, duration drift, missing vocal lines, long silent
tails, or mismatched alignment fallbacks. The Agent must run these checks before it
claims a take is ready; the final A/B remains the user's decision.
"""

from __future__ import annotations

import array
import math
import sys
import wave
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple


DURATION_MIN_RATIO = 0.72
DURATION_MAX_RATIO = 1.45
HARD_DURATION_MIN_RATIO = 0.5
HARD_DURATION_MAX_RATIO = 2.0
TAIL_GAP_LIMIT_SEC = 25.0
TAIL_SILENCE_LIMIT_SEC = 8.0


def _check(cid: str, label: str, status: str, detail: str, **extra: Any) -> Dict[str, Any]:
    out = {"id": cid, "label": label, "status": status, "detail": detail}
    out.update(extra)
    return out


def _decode_pcm_samples(raw: bytes, sample_width: int) -> Iterable[int]:
    """Yield signed integer samples from little-endian PCM bytes."""
    if sample_width == 1:
        for b in raw:
            yield b - 128
        return
    if sample_width == 2:
        arr = array.array("h")
        arr.frombytes(raw[: len(raw) - (len(raw) % 2)])
        if sys.byteorder == "big":
            arr.byteswap()
        yield from arr
        return
    if sample_width == 3:
        mv = memoryview(raw)
        limit = len(mv) - (len(mv) % 3)
        for i in range(0, limit, 3):
            v = mv[i] | (mv[i + 1] << 8) | (mv[i + 2] << 16)
            if v & 0x800000:
                v -= 0x1000000
            yield v
        return
    if sample_width == 4:
        arr = array.array("i")
        arr.frombytes(raw[: len(raw) - (len(raw) % 4)])
        if sys.byteorder == "big":
            arr.byteswap()
        yield from arr
        return
    raise ValueError(f"unsupported sample width: {sample_width}")


def inspect_wav_file(path: str | Path) -> Dict[str, Any]:
    """Return objective audio metrics for a PCM WAV file."""
    p = Path(path)
    result: Dict[str, Any] = {
        "ok": False,
        "path": str(p),
        "size_bytes": 0,
        "duration_sec": 0.0,
        "sample_rate": 0,
        "channels": 0,
        "sample_width": 0,
        "peak": 0.0,
        "peak_dbfs": None,
        "rms_dbfs": None,
        "clipping_ratio": 0.0,
        "silence_ratio": 1.0,
        "tail_silence_sec": 0.0,
        "error": "",
    }
    try:
        result["size_bytes"] = p.stat().st_size if p.is_file() else 0
        if not p.is_file():
            result["error"] = "audio file does not exist"
            return result
        if result["size_bytes"] == 0:
            result["error"] = "audio file is empty"
            return result
        with wave.open(str(p), "rb") as wf:
            channels = wf.getnchannels()
            sample_width = wf.getsampwidth()
            sample_rate = wf.getframerate()
            nframes = wf.getnframes()
            if channels <= 0 or sample_rate <= 0 or nframes <= 0:
                result["error"] = "invalid wav header"
                return result
            max_int = float(1 << (sample_width * 8 - 1))
            duration = nframes / float(sample_rate)
            chunk_frames = max(1, sample_rate)  # ~1 second windows for tail/silence tracking
            total_samples = 0
            peak_abs = 0
            clipped = 0
            sum_sq = 0.0
            silent_samples = 0
            window_energy: List[Tuple[float, float]] = []
            read_frames = 0
            while read_frames < nframes:
                want = min(chunk_frames, nframes - read_frames)
                raw = wf.readframes(want)
                if not raw:
                    break
                frames_read = len(raw) // max(1, channels * sample_width)
                read_frames += frames_read
                if frames_read <= 0:
                    break
                chunk_peak = 0
                chunk_sq = 0.0
                chunk_n = 0
                for sample in _decode_pcm_samples(raw, sample_width):
                    a = abs(sample)
                    if a > chunk_peak:
                        chunk_peak = a
                    if a > peak_abs:
                        peak_abs = a
                    # Treat >= 99.5% full scale as clipping.
                    if a >= max_int * 0.995:
                        clipped += 1
                    chunk_sq += sample * sample
                    chunk_n += 1
                    if a < max_int * 0.002:
                        silent_samples += 1
                    total_samples += 1
                if chunk_n:
                    sum_sq += chunk_sq
                    window_energy.append((chunk_peak / max_int, math.sqrt(chunk_sq / chunk_n) / max_int))
            if total_samples <= 0:
                result["error"] = "wav has no decodable samples"
                return result
            peak = peak_abs / max_int
            rms = math.sqrt(sum_sq / total_samples) / max_int
            tail_sec = 0.0
            for idx in range(len(window_energy) - 1, -1, -1):
                # Last chunk may be partial; conservative threshold covers both.
                if window_energy[idx][1] >= 0.002:
                    break
                tail_sec += 1.0
            result.update(
                {
                    "ok": True,
                    "duration_sec": round(duration, 3),
                    "sample_rate": sample_rate,
                    "channels": channels,
                    "sample_width": sample_width,
                    "peak": round(peak, 5),
                    "peak_dbfs": round(20 * math.log10(max(peak, 1e-9)), 2),
                    "rms_dbfs": round(20 * math.log10(max(rms, 1e-9)), 2),
                    "clipping_ratio": round(clipped / total_samples, 6),
                    "silence_ratio": round(silent_samples / total_samples, 4),
                    "tail_silence_sec": round(min(duration, tail_sec), 2),
                }
            )
            return result
    except (OSError, EOFError, wave.Error, ValueError) as exc:
        result["error"] = str(exc)
        return result


def _extract_lines(lyrics: str) -> List[str]:
    out = []
    for raw in (lyrics or "").splitlines():
        line = raw.strip()
        if not line or (line.startswith("[") and line.endswith("]")):
            continue
        out.append(line)
    return out


def check_alignment(
    alignment: Optional[Dict[str, Any]],
    *,
    instrumental: bool = False,
    duration: float = 0.0,
    requested_duration: Optional[float] = None,
) -> Tuple[List[Dict[str, Any]], List[str], List[str]]:
    """Validate lyric alignment / duration drift and return (checks, issues, suggestions)."""
    checks: List[Dict[str, Any]] = []
    issues: List[str] = []
    suggestions: List[str] = []
    if instrumental:
        checks.append(_check("vocal_lines", "歌词完整度", "skip", "纯音乐，跳过歌词对齐检查"))
    elif not isinstance(alignment, dict):
        checks.append(_check("vocal_lines", "歌词完整度", "warn", "没有歌词对齐结果，无法判断是否漏唱"))
        issues.append("未提供歌词对齐结果")
        suggestions.append("运行 evaluate_song 对生成音频做 ASR 对齐检查")
    else:
        mode = str(alignment.get("mode") or "estimated")
        timings = alignment.get("timings")
        timings_list = timings if isinstance(timings, list) else []
        total = alignment.get("total_lines")
        matched = alignment.get("matched_lines")
        if not isinstance(total, int) and timings_list:
            total = len(timings_list)
        if not isinstance(total, int):
            total = 0
        fallback = str(alignment.get("fallback_reason") or "")
        if mode == "asr":
            if isinstance(matched, int) and total > 0:
                ratio = matched / total
                if matched < total:
                    tail_unmatched = 0
                    for t in reversed(timings_list):
                        if isinstance(t, dict) and t.get("matched", True) is False:
                            tail_unmatched += 1
                        else:
                            break
                    status = "fail" if ratio < 0.5 else "warn"
                    detail = f"ASR 对齐匹配 {matched}/{total} 句"
                    if tail_unmatched:
                        detail += f"（尾段 {tail_unmatched} 句未匹配）"
                    checks.append(_check("vocal_lines", "歌词完整度", status, detail, matched=matched, total=total, ratio=round(ratio, 3)))
                    issues.append(detail)
                    suggestions.append("重新生成或局部重绘漏唱段落，再跑一次 evaluate_song")
                else:
                    checks.append(_check("vocal_lines", "歌词完整度", "pass", f"ASR 对齐匹配 {matched}/{total} 句", matched=matched, total=total))
            else:
                checks.append(_check("vocal_lines", "歌词完整度", "pass", "ASR 对齐模式可用（未返回漏句统计）"))
        elif fallback == "low_match":
            checks.append(
                _check(
                    "vocal_lines",
                    "歌词完整度",
                    "warn",
                    f"ASR 匹配率过低，仅匹配 {matched if isinstance(matched, int) else 0}/{total} 句，结果已退回估算",
                )
            )
            issues.append("歌词对齐匹配率过低，可能漏唱或识别偏差")
            suggestions.append("确认歌词语言与音频一致；必要时重生成或人工试听后改词重修")
        else:
            reason = {
                "no_asr_installed": "未安装本地 Qwen3-ASR",
                "engine_busy": "本地识别引擎忙",
                "no_vocals": "未检测到人声",
            }.get(fallback, fallback or "估算模式")
            checks.append(_check("vocal_lines", "歌词完整度", "warn", f"歌词时间轴为估算结果（{reason}），不能确认是否漏唱"))
            issues.append("未完成 ASR 精确对齐")
            suggestions.append("安装/稍后重试 Qwen3-ASR 对齐，或人工试听核对")

        if timings_list and duration > 0:
            end_times = [
                float(t.get("end", t.get("start", 0.0)))
                for t in timings_list
                if isinstance(t, dict) and isinstance(t.get("end", t.get("start")), (int, float))
            ]
            if end_times:
                tail_gap = duration - max(end_times)
                if tail_gap >= TAIL_GAP_LIMIT_SEC:
                    checks.append(
                        _check("tail_gap", "尾段空窗", "warn", f"最后一句后人声空窗约 {round(tail_gap)}s", tail_gap_sec=round(tail_gap, 2))
                    )
                    issues.append(f"尾段约 {round(tail_gap)}s 无人声")
                    suggestions.append("可裁剪尾奏或使用 extend/repaint 补救")

    return checks, issues, suggestions


def verify_generation(
    result: Optional[Dict[str, Any]] = None,
    *,
    audio_path: Optional[str | Path] = None,
    requested_duration: Optional[float] = None,
    alignment: Optional[Dict[str, Any]] = None,
    instrumental: bool = False,
    lyrics: str = "",
    target_bpm: Optional[int] = None,
) -> Dict[str, Any]:
    """Evaluate one generated take with hard checks and return a structured verdict."""
    result = result if isinstance(result, dict) else {}
    checks: List[Dict[str, Any]] = []
    issues: List[str] = []
    suggestions: List[str] = []
    metrics: Dict[str, Any] = {}

    audio_url = str(result.get("audio_url") or result.get("url") or "").strip()
    if audio_url:
        checks.append(_check("audio_url", "音频产物", "pass", audio_url))
    elif audio_path:
        checks.append(_check("audio_url", "音频产物", "pass", str(audio_path)))
    else:
        checks.append(_check("audio_url", "音频产物", "fail", "结果缺少 audio_url"))
        issues.append("生成结果没有音频地址")

    duration = 0.0
    for key in ("duration", "duration_sec"):
        try:
            v = float(result.get(key) or 0.0)
            if v > duration:
                duration = v
        except (TypeError, ValueError):
            pass

    if audio_path is not None:
        wav = inspect_wav_file(audio_path)
        metrics["wav"] = wav
        if not wav.get("ok"):
            checks.append(_check("audio_file", "音频文件", "fail", f"无法读取 WAV：{wav.get('error') or '未知错误'}"))
            issues.append("音频文件损坏或不存在")
        else:
            wav_dur = float(wav.get("duration_sec") or 0.0)
            if wav_dur > 0:
                duration = wav_dur
            checks.append(_check("audio_file", "音频文件", "pass", f"可读，{round(wav_dur, 2)}s"))
            if wav_dur <= 0.2:
                checks.append(_check("duration_positive", "有效时长", "fail", "音频时长过短"))
                issues.append("音频时长过短")
            else:
                checks.append(_check("duration_positive", "有效时长", "pass", f"{round(wav_dur, 2)}s"))
            peak_dbfs = wav.get("peak_dbfs")
            if isinstance(peak_dbfs, (int, float)) and peak_dbfs < -42.0:
                checks.append(_check("level", "响度", "fail", f"峰值仅 {peak_dbfs} dBFS，接近静音"))
                issues.append("音频几乎静音")
                suggestions.append("检查生成引擎、参考音频或重试生成")
            elif isinstance(wav.get("rms_dbfs"), (int, float)) and wav["rms_dbfs"] < -45.0:
                checks.append(_check("level", "响度", "fail", f"RMS 仅 {wav['rms_dbfs']} dBFS"))
                issues.append("整体响度过低")
            elif isinstance(peak_dbfs, (int, float)):
                checks.append(_check("level", "响度", "pass", f"峰值 {peak_dbfs} dBFS / RMS {wav.get('rms_dbfs')} dBFS"))
            clip = float(wav.get("clipping_ratio") or 0.0)
            if clip > 0.02:
                checks.append(_check("clipping", "削波", "fail", f"削波样本占比 {clip:.2%}"))
                issues.append("音频严重削波")
                suggestions.append("降低增益重新导出或重新母带")
            elif clip > 0.002:
                checks.append(_check("clipping", "削波", "warn", f"削波样本占比 {clip:.2%}"))
                issues.append("音频存在轻微削波")
            else:
                checks.append(_check("clipping", "削波", "pass", f"削波样本占比 {clip:.2%}"))
            tail_silence = float(wav.get("tail_silence_sec") or 0.0)
            if duration > 0 and tail_silence >= TAIL_SILENCE_LIMIT_SEC and tail_silence / duration >= 0.25:
                checks.append(_check("tail_silence", "尾部静音", "warn", f"尾部静音约 {tail_silence}s"))
                issues.append(f"尾部静音约 {round(tail_silence)}s")
            elif duration > 0:
                checks.append(_check("tail_silence", "尾部静音", "pass", f"尾部静音约 {tail_silence}s"))
    else:
        if duration > 0.2:
            checks.append(_check("duration_positive", "有效时长", "pass", f"{round(duration, 2)}s"))
        else:
            checks.append(_check("duration_positive", "有效时长", "fail", "未提供音频文件且结果无有效时长"))
            issues.append("无法确认音频时长")

    if requested_duration and requested_duration >= 30 and duration > 0:
        ratio = duration / float(requested_duration)
        metrics["duration_ratio"] = round(ratio, 3)
        if ratio < HARD_DURATION_MIN_RATIO or ratio > HARD_DURATION_MAX_RATIO:
            checks.append(
                _check("duration_fit", "时长贴合", "fail", f"目标 {round(requested_duration)}s，实际 {round(duration)}s（比例 {ratio:.2f}）")
            )
            issues.append("时长严重偏离目标")
            suggestions.append("检查引擎时长限制或重新生成")
        elif ratio < DURATION_MIN_RATIO or ratio > DURATION_MAX_RATIO:
            checks.append(
                _check("duration_fit", "时长贴合", "warn", f"目标 {round(requested_duration)}s，实际 {round(duration)}s（比例 {ratio:.2f}）")
            )
            issues.append("时长与目标偏差较大")
        else:
            checks.append(
                _check("duration_fit", "时长贴合", "pass", f"目标 {round(requested_duration)}s，实际 {round(duration)}s（比例 {ratio:.2f}）")
            )

    align_checks, align_issues, align_suggestions = check_alignment(
        alignment,
        instrumental=instrumental,
        duration=duration,
        requested_duration=requested_duration,
    )
    checks.extend(align_checks)
    issues.extend(align_issues)
    suggestions.extend(align_suggestions)

    if target_bpm and isinstance(result.get("bpm"), (int, float)):
        try:
            if abs(float(result["bpm"]) - float(target_bpm)) > 2.0:
                checks.append(_check("bpm_fit", "BPM", "warn", f"目标 {target_bpm}，实际 {result['bpm']}"))
                issues.append("BPM 与目标偏差超过 2")
        except (TypeError, ValueError):
            pass

    failures = [c for c in checks if c["status"] == "fail"]
    warnings = [c for c in checks if c["status"] == "warn"]
    passed = len(failures) == 0
    total_weighted = 0.0
    earned = 0.0
    weight_map = {"pass": 1.0, "skip": 1.0, "warn": 0.65, "fail": 0.0}
    for c in checks:
        w = 1.0
        total_weighted += w
        earned += w * weight_map.get(c["status"], 0.5)
    score = round((earned / total_weighted) * 100) if total_weighted else 100

    return {
        "passed": passed,
        "score": score,
        "checks": checks,
        "issues": list(dict.fromkeys(issues)),
        "suggestions": list(dict.fromkeys(suggestions)),
        "failures": len(failures),
        "warnings": len(warnings),
        "metrics": metrics,
        "audio_url": audio_url,
        "duration": round(duration, 3),
        "lyrics_lines": len(_extract_lines(lyrics)),
    }


def compare_takes(take_a: Dict[str, Any], take_b: Dict[str, Any]) -> Dict[str, Any]:
    """Compare two takes using verification metrics (A/B decision support)."""
    a = take_a if isinstance(take_a, dict) else {}
    b = take_b if isinstance(take_b, dict) else {}
    rows: List[Dict[str, Any]] = []

    def metric(source: Dict[str, Any], path: Tuple[str, ...]) -> Any:
        cur: Any = source
        for key in path:
            if not isinstance(cur, dict):
                return None
            cur = cur.get(key)
        return cur

    def add_row(label: str, path: Tuple[str, ...], unit: str = "", lower_is_better: Optional[bool] = None):
        va = metric(a, path)
        vb = metric(b, path)
        winner = None
        if isinstance(va, (int, float)) and isinstance(vb, (int, float)) and va != vb:
            if lower_is_better is None:
                winner = "A" if va > vb else "B"
            else:
                winner = ("A" if va > vb else "B") if lower_is_better else ("A" if va < vb else "B")
        rows.append({"metric": label, "a": va, "b": vb, "unit": unit, "winner": winner})

    add_row("验收分", ("score",))
    add_row("时长(s)", ("duration",), "s")
    add_row("削波占比", ("metrics", "wav", "clipping_ratio"), lower_is_better=True)
    add_row("峰值(dBFS)", ("metrics", "wav", "peak_dbfs",), "dBFS", lower_is_better=None)
    add_row("RMS(dBFS)", ("metrics", "wav", "rms_dbfs",), "dBFS")
    add_row("尾部静音(s)", ("metrics", "wav", "tail_silence_sec"), "s", lower_is_better=True)
    add_row("告警数", ("warnings",), lower_is_better=True)
    add_row("失败项", ("failures",), lower_is_better=True)

    winner = "tie"
    if a.get("passed") is not None and b.get("passed") is not None:
        if a.get("passed") and not b.get("passed"):
            winner = "A"
        elif b.get("passed") and not a.get("passed"):
            winner = "B"
    if winner == "tie":
        sa, sb = a.get("score"), b.get("score")
        if isinstance(sa, (int, float)) and isinstance(sb, (int, float)) and sa != sb:
            winner = "A" if sa > sb else "B"
    return {
        "winner": winner,
        "rows": rows,
        "note": "自动对比只判断硬指标；音色与情绪仍需人工 A/B 试听决定。",
    }

def _finalize_board_verification(
    checks: List[Dict[str, Any]],
    issues: List[str],
    suggestions: List[str],
    metrics: Dict[str, Any],
    audio_url: str,
    duration: float,
) -> Dict[str, Any]:
    failures = [c for c in checks if c["status"] == "fail"]
    warnings = [c for c in checks if c["status"] == "warn"]
    weight_map = {"pass": 1.0, "skip": 1.0, "warn": 0.65, "fail": 0.0}
    total = float(len(checks))
    earned = sum(weight_map.get(c["status"], 0.5) for c in checks)
    return {
        "passed": len(failures) == 0,
        "score": round((earned / total) * 100) if total else 100,
        "checks": checks,
        "issues": list(dict.fromkeys(issues)),
        "suggestions": list(dict.fromkeys(suggestions)),
        "failures": len(failures),
        "warnings": len(warnings),
        "metrics": metrics,
        "audio_url": audio_url,
        "duration": round(duration, 3),
    }


def _wav_hard_checks(
    audio_path: Optional[str | Path],
    audio_url: str,
    checks: List[Dict[str, Any]],
    issues: List[str],
    suggestions: List[str],
    metrics: Dict[str, Any],
) -> float:
    duration = 0.0
    if audio_url:
        checks.append(_check("audio_url", "音频产物", "pass", audio_url))
    elif audio_path:
        checks.append(_check("audio_url", "音频产物", "pass", str(audio_path)))
    else:
        checks.append(_check("audio_url", "音频产物", "fail", "结果缺少 audio_url"))
        issues.append("结果没有音频地址")
    if audio_path is not None:
        wav = inspect_wav_file(audio_path)
        metrics["wav"] = wav
        if not wav.get("ok"):
            checks.append(_check("audio_file", "音频文件", "fail", f"无法读取 WAV：{wav.get('error') or '未知错误'}"))
            issues.append("音频文件损坏或不存在")
        else:
            duration = float(wav.get("duration_sec") or 0.0)
            checks.append(_check("audio_file", "音频文件", "pass", f"可读，{round(duration, 2)}s"))
            if duration <= 0.2:
                checks.append(_check("duration_positive", "有效时长", "fail", "音频时长过短"))
                issues.append("音频时长过短")
            else:
                checks.append(_check("duration_positive", "有效时长", "pass", f"{round(duration, 2)}s"))
            peak_dbfs = wav.get("peak_dbfs")
            if isinstance(peak_dbfs, (int, float)) and peak_dbfs < -42.0:
                checks.append(_check("level", "响度", "fail", f"峰值仅 {peak_dbfs} dBFS，接近静音"))
                issues.append("音频几乎静音")
                suggestions.append("检查生成引擎、参考音频或重试生成")
            elif isinstance(wav.get("rms_dbfs"), (int, float)) and wav["rms_dbfs"] < -45.0:
                checks.append(_check("level", "响度", "fail", f"RMS 仅 {wav['rms_dbfs']} dBFS"))
                issues.append("整体响度过低")
            elif isinstance(peak_dbfs, (int, float)):
                checks.append(_check("level", "响度", "pass", f"峰值 {peak_dbfs} dBFS / RMS {wav.get('rms_dbfs')} dBFS"))
            clip = float(wav.get("clipping_ratio") or 0.0)
            if clip > 0.02:
                checks.append(_check("clipping", "削波", "fail", f"削波样本占比 {clip:.2%}"))
                issues.append("音频严重削波")
                suggestions.append("降低增益重新导出或重新母带")
            elif clip > 0.002:
                checks.append(_check("clipping", "削波", "warn", f"削波样本占比 {clip:.2%}"))
                issues.append("音频存在轻微削波")
            else:
                checks.append(_check("clipping", "削波", "pass", f"削波样本占比 {clip:.2%}"))
            silent = float(wav.get("silence_ratio") or 0.0)
            if silent >= 0.85:
                checks.append(_check("silence", "静音占比", "fail", f"静音占比 {silent:.0%}"))
                issues.append("音频大部分为静音")
            elif silent >= 0.6:
                checks.append(_check("silence", "静音占比", "warn", f"静音占比 {silent:.0%}"))
                issues.append("静音占比较高")
            else:
                checks.append(_check("silence", "静音占比", "pass", f"静音占比 {silent:.0%}"))
    return duration


def verify_voice(
    result: Optional[Dict[str, Any]] = None,
    *,
    audio_path: Optional[str | Path] = None,
    expected_text: str = "",
    requested_duration: Optional[float] = None,
) -> Dict[str, Any]:
    """Objective checks for a TTS / voice-conversion output."""
    result = result if isinstance(result, dict) else {}
    checks: List[Dict[str, Any]] = []
    issues: List[str] = []
    suggestions: List[str] = []
    metrics: Dict[str, Any] = {}
    audio_url = str(result.get("audio_url") or result.get("audio") or result.get("url") or "").strip()
    duration = _wav_hard_checks(audio_path, audio_url, checks, issues, suggestions, metrics)
    try:
        reported = float(result.get("duration") or result.get("duration_sec") or 0.0)
    except (TypeError, ValueError):
        reported = 0.0
    if duration <= 0 and reported > 0:
        duration = reported
        if duration <= 0.2:
            checks.append(_check("duration_positive", "有效时长", "fail", "音频时长过短"))
            issues.append("音频时长过短")
        else:
            checks.append(_check("duration_positive", "有效时长", "pass", f"{round(duration, 2)}s"))
    elif not audio_path and reported <= 0 and audio_url:
        checks.append(_check("audio_file", "音频文件", "warn", "未取得本地 WAV，无法检查响度与削波"))
        issues.append("仅确认有输出地址，未做文件级检查")

    text = str(expected_text or "").strip()
    if text and duration > 0:
        chars = len([c for c in text if not c.isspace() and c not in "，。！？、；：“”‘’（）()[]{}<>《》,.!?;:'\"-_/\\"])
        if chars >= 8:
            min_expected = max(0.4, chars / 8.5)
            max_expected = max(2.0, chars / 1.2)
            if duration < min_expected * 0.55 or duration > max_expected * 1.8:
                checks.append(_check("text_duration", "文本时长匹配", "warn", f"{chars} 字约 {round(duration, 1)}s，可能漏读、截断或语速异常"))
                issues.append("时长与文本长度不匹配")
                suggestions.append("核对文本是否被截断或语速设置是否合理")
            else:
                checks.append(_check("text_duration", "文本时长匹配", "pass", f"{chars} 字 / {round(duration, 1)}s"))

    if requested_duration and requested_duration >= 1 and duration > 0:
        ratio = duration / float(requested_duration)
        metrics["duration_ratio"] = round(ratio, 3)
        if ratio < 0.5 or ratio > 2.0:
            checks.append(_check("duration_fit", "时长贴合", "fail", f"目标 {round(requested_duration, 1)}s，实际 {round(duration, 1)}s"))
            issues.append("时长严重偏离目标")
        elif ratio < 0.72 or ratio > 1.45:
            checks.append(_check("duration_fit", "时长贴合", "warn", f"目标 {round(requested_duration, 1)}s，实际 {round(duration, 1)}s"))
            issues.append("时长与目标有偏差")
        else:
            checks.append(_check("duration_fit", "时长贴合", "pass", f"目标 {round(requested_duration, 1)}s，实际 {round(duration, 1)}s"))

    out = _finalize_board_verification(checks, issues, suggestions, metrics, audio_url, duration)
    out["kind"] = "voice"
    out["text_chars"] = len(text)
    return out


def verify_sfx(
    result: Optional[Dict[str, Any]] = None,
    *,
    audio_path: Optional[str | Path] = None,
    requested_duration: Optional[float] = None,
    loop: bool = False,
) -> Dict[str, Any]:
    """Objective checks for a generated sound effect / score cue."""
    result = result if isinstance(result, dict) else {}
    checks: List[Dict[str, Any]] = []
    issues: List[str] = []
    suggestions: List[str] = []
    metrics: Dict[str, Any] = {}
    audio_url = str(result.get("audio_url") or result.get("url") or "").strip()
    duration = _wav_hard_checks(audio_path, audio_url, checks, issues, suggestions, metrics)
    try:
        reported = float(result.get("duration") or result.get("duration_sec") or 0.0)
    except (TypeError, ValueError):
        reported = 0.0
    if duration <= 0 and reported > 0:
        duration = reported
        if duration <= 0.2:
            checks.append(_check("duration_positive", "有效时长", "fail", "音频时长过短"))
            issues.append("音频时长过短")
        else:
            checks.append(_check("duration_positive", "有效时长", "pass", f"{round(duration, 2)}s"))
    elif not audio_path and reported <= 0 and audio_url:
        checks.append(_check("audio_file", "音频文件", "warn", "未取得本地 WAV，无法检查响度与削波"))
        issues.append("仅确认有输出地址，未做文件级检查")

    if requested_duration and requested_duration >= 1 and duration > 0:
        ratio = duration / float(requested_duration)
        metrics["duration_ratio"] = round(ratio, 3)
        if ratio < 0.5 or ratio > 1.8:
            checks.append(_check("duration_fit", "时长贴合", "fail", f"目标 {round(requested_duration, 1)}s，实际 {round(duration, 1)}s"))
            issues.append("时长严重偏离目标")
            suggestions.append("检查时长参数或重新生成")
        elif ratio < 0.72 or ratio > 1.45:
            checks.append(_check("duration_fit", "时长贴合", "warn", f"目标 {round(requested_duration, 1)}s，实际 {round(duration, 1)}s"))
            issues.append("时长与目标有偏差")
        else:
            checks.append(_check("duration_fit", "时长贴合", "pass", f"目标 {round(requested_duration, 1)}s，实际 {round(duration, 1)}s"))

    wav = metrics.get("wav") if isinstance(metrics.get("wav"), dict) else None
    if wav and wav.get("ok"):
        tail = float(wav.get("tail_silence_sec") or 0.0)
        if duration > 0 and tail >= 3.0 and tail / duration >= 0.35:
            checks.append(_check("tail_silence", "尾部静音", "warn", f"尾部静音约 {round(tail, 1)}s"))
            issues.append("尾部静音偏长")
        elif loop:
            checks.append(_check("loop_note", "循环提示", "skip", "已做文件级检查；循环接缝仍需试听确认"))

    out = _finalize_board_verification(checks, issues, suggestions, metrics, audio_url, duration)
    out["kind"] = "sfx"
    out["loop"] = bool(loop)
    return out
