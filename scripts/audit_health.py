"""Sonora read-only health & cross-layer invariant auditor.

Usage:
  python3 scripts/audit_health.py               # Full audit (static + runtime logs + audio metrics)
  python3 scripts/audit_health.py --static-only # Fast deterministic invariants for CI
  python3 scripts/audit_health.py --json        # Structured JSON output
"""

from __future__ import annotations

import argparse
import dataclasses
import datetime as dt
import json
import math
import re
import shutil
import sqlite3
import struct
import subprocess
import sys
import wave
from pathlib import Path
from typing import Any


@dataclasses.dataclass(frozen=True)
class CheckResult:
    category: str
    name: str
    status: str  # "PASS" | "WARN" | "FAIL" | "SKIP"
    detail: str


def _read_text(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def check_static_invariants(repo_root: Path) -> list[CheckResult]:
    results: list[CheckResult] = []

    server_py = repo_root / "server.py"
    flash_py = repo_root / "flash_native.py"
    dock_tsx = repo_root / "frontend" / "src" / "components" / "beui" / "FloatingAudioDock.tsx"
    storage_ts = repo_root / "frontend" / "src" / "lib" / "storage.ts"
    recovery_ts = repo_root / "frontend" / "src" / "components" / "music" / "songSessionRecovery.ts"
    use_flash_ts = repo_root / "frontend" / "src" / "components" / "music" / "useFlash.ts"
    gemini_md = repo_root / "GEMINI.md"

    # 1. Unified loudness constants and native normalization hook
    if server_py.is_file():
        src = _read_text(server_py)
        m_song = re.search(r"^SONG_TARGET_LUFS\s*=\s*([-\d.]+)", src, re.M)
        m_speech = re.search(r"^SPEECH_TARGET_LUFS\s*=\s*([-\d.]+)", src, re.M)
        song_val = float(m_song.group(1)) if m_song else None
        speech_val = float(m_speech.group(1)) if m_speech else None
        has_router_norm = bool(re.search(r"flash_native\.router\([^)]*normalize\s*=", src, re.S))
        legacy_defaults = []
        for fn in ("_finalize_speech_wav", "normalize_wav_loudness", "normalize_sfx_wav"):
            m_fn = re.search(rf"def {fn}\([^)]*\)", src, re.S)
            if m_fn and "target_lufs: float = -16.0" in m_fn.group(0):
                legacy_defaults.append(fn)

        issues = []
        if song_val is None or not (-12.5 <= song_val <= -8.5):
            issues.append(f"SONG_TARGET_LUFS={song_val}")
        if speech_val is None or not (-15.5 <= speech_val <= -12.0):
            issues.append(f"SPEECH_TARGET_LUFS={speech_val}")
        if not has_router_norm:
            issues.append("flash_native.router missing normalize= hook")
        if legacy_defaults:
            issues.append(f"legacy -16.0 default in {','.join(legacy_defaults)}")

        if issues:
            results.append(CheckResult("static", "loudness_constants", "FAIL", "; ".join(issues)))
        else:
            results.append(
                CheckResult(
                    "static",
                    "loudness_constants",
                    "PASS",
                    f"song={song_val} LUFS, speech={speech_val} LUFS, native normalize hook wired",
                )
            )
    else:
        results.append(CheckResult("static", "loudness_constants", "FAIL", "server.py missing"))

    # 2. Volume slider linear unity mapping (no leftover 62% boost cap)
    if dock_tsx.is_file() and storage_ts.is_file():
        dock_src = _read_text(dock_tsx)
        storage_src = _read_text(storage_ts)
        issues = []
        if "VOL_UNITY_PCT" in dock_src:
            issues.append("FloatingAudioDock.tsx still contains VOL_UNITY_PCT cap")
        if "Math.min(1, n)" not in storage_src and "Math.min(1, Math.max(0" not in storage_src:
            issues.append("storage.ts missing 0..1 playbackVolume clamp")
        if issues:
            results.append(CheckResult("static", "volume_slider_unity_mapping", "FAIL", "; ".join(issues)))
        else:
            results.append(CheckResult("static", "volume_slider_unity_mapping", "PASS", "0..1 unity aligned in storage and dock slider"))
    else:
        results.append(CheckResult("static", "volume_slider_unity_mapping", "FAIL", "FloatingAudioDock.tsx or storage.ts missing"))

    # 3. Idle reaper grace + offline terminal recovery + transient retry window
    issues = []
    if server_py.is_file():
        s_src = _read_text(server_py)
        if "idle_grace_sec=" not in s_src:
            issues.append("server.py missing idle_grace_sec= in manager.release()")
        if '_touch_heavy_activity("flash")' not in s_src:
            issues.append('server.py missing _touch_heavy_activity("flash") refresh on busy 409')
    else:
        issues.append("server.py missing")

    if flash_py.is_file():
        f_src = _read_text(flash_py)
        if "def _load_terminal_session_from_disk(" not in f_src:
            issues.append("flash_native.py missing _load_terminal_session_from_disk")
        if "def _read_terminal_events_from_disk(" not in f_src:
            issues.append("flash_native.py missing _read_terminal_events_from_disk")
    else:
        issues.append("flash_native.py missing")

    if recovery_ts.is_file():
        r_src = _read_text(recovery_ts)
        if "/save/" not in r_src:
            issues.append("songSessionRecovery.ts missing direct /save/ offline recovery")
    else:
        issues.append("songSessionRecovery.ts missing")

    if use_flash_ts.is_file():
        u_src = _read_text(use_flash_ts)
        m_retry = re.search(r"attempt\s*>=\s*(\d+)", u_src)
        if not m_retry or int(m_retry.group(1)) < 6:
            issues.append(f"useFlash.ts readNativeEvents retry cap < 6 ({m_retry.group(1) if m_retry else 'missing'})")
    else:
        issues.append("useFlash.ts missing")

    if issues:
        results.append(CheckResult("static", "idle_reaper_and_offline_recovery", "FAIL", "; ".join(issues)))
    else:
        results.append(CheckResult("static", "idle_reaper_and_offline_recovery", "PASS", "grace period, offline disk fallback, and 6+ retries intact"))

    # 4. Lean GEMINI.md rulebook check (optional local file — gitignored in clean CI checkouts)
    if gemini_md.is_file():
        line_count = len(_read_text(gemini_md).splitlines())
        if line_count <= 120:
            results.append(CheckResult("static", "gemini_rules_lean", "PASS", f"{line_count} lines (<= 120)"))
        else:
            results.append(CheckResult("static", "gemini_rules_lean", "WARN", f"{line_count} lines (> 120, consider pruning)"))
    else:
        results.append(CheckResult("static", "gemini_rules_lean", "SKIP", "GEMINI.md not present (local-only file)"))

    # 5. FFmpeg alimiter must always disable auto-level (level=false or level=0)
    lim_issues = []
    scan_paths = [repo_root / "server.py", repo_root / "audiocpp_addons.py"]
    routes_dir = repo_root / "routes"
    if routes_dir.is_dir():
        scan_paths.extend(sorted(routes_dir.glob("*.py")))
    for p in scan_paths:
        if not p.is_file():
            continue
        rel = p.relative_to(repo_root).as_posix()
        for lineno, line in enumerate(_read_text(p).splitlines(), 1):
            if "alimiter=" in line and "level=false" not in line and "level=0" not in line:
                lim_issues.append(f"{rel}:{lineno}")
    if lim_issues:
        results.append(CheckResult("static", "alimiter_level_false", "FAIL", f"alimiter missing level=false: {', '.join(lim_issues[:5])}"))
    else:
        results.append(CheckResult("static", "alimiter_level_false", "PASS", "all FFmpeg alimiter filters disable auto-level"))

    # 6. Agent LLM prompt must place command before board_context (never truncate command)
    agent_rt = repo_root / "agent_runtime.py"
    if agent_rt.is_file():
        art_src = _read_text(agent_rt)
        m_decide = (
            re.search(r"user_payload\s*=\s*\{(.*?)\n        \}", art_src, re.S)
            or re.search(r"user_prompt = (?:json\.dumps|self\._budget_planner_payload)\((.*?)\n        \)", art_src, re.S)
        )
        if m_decide:
            body = m_decide.group(1)
            cmd_pos = body.find('"command":')
            board_pos = body.find('"board_context":')
            if cmd_pos >= 0 and board_pos >= 0 and cmd_pos < board_pos:
                results.append(CheckResult("static", "agent_prompt_command_first", "PASS", "command serialized before board_context"))
            else:
                results.append(CheckResult("static", "agent_prompt_command_first", "FAIL", "command must appear before board_context in _llm_decide"))
        else:
            results.append(CheckResult("static", "agent_prompt_command_first", "SKIP", "user_prompt block not found"))

    # 7. Un-shimmed light-mode contrast hazards in key UI components
    contrast_issues = []
    for rel in (
        "frontend/src/components/music/SongTuningDrawer.tsx",
        "frontend/src/components/agent/AgentChat.tsx",
        "frontend/src/components/agent/AgentRunCard.tsx",
    ):
        p = repo_root / rel
        if not p.is_file():
            continue
        txt = _read_text(p)
        if "bg-[#14171f]" in txt:
            contrast_issues.append(f"{rel}: bg-[#14171f]")
        if "text-red-300" in txt:
            contrast_issues.append(f"{rel}: text-red-300")
    if contrast_issues:
        results.append(CheckResult("static", "light_mode_contrast_tokens", "FAIL", "; ".join(contrast_issues)))
    else:
        results.append(CheckResult("static", "light_mode_contrast_tokens", "PASS", "no un-shimmed bg-[#14171f] or text-red-300"))

    # 8. UI geometry & legacy dark-hex modal guards
    ui_issues = []
    select_tsx = repo_root / "frontend/src/components/motion/select.tsx"
    if select_tsx.is_file() and 'rounded = "pill"' in _read_text(select_tsx):
        ui_issues.append("select.tsx defaults rounded='pill'")
    legacy_hexes = ("bg-[#11141c]", "bg-[#0b0d12]", "bg-[#12151e]")
    for rel in (
        "frontend/src/components/beui/NewProjectModal.tsx",
        "frontend/src/components/beui/ReplicateModal.tsx",
        "frontend/src/components/beui/CommandPalette.tsx",
        "frontend/src/components/beui/ExportModal.tsx",
        "frontend/src/views/SfxView.tsx",
        "frontend/src/views/QuickStudioView.tsx",
    ):
        p = repo_root / rel
        if not p.is_file():
            continue
        text = _read_text(p)
        for hx in legacy_hexes:
            if hx in text:
                ui_issues.append(f"{rel}:{hx}")
    if ui_issues:
        results.append(CheckResult("static", "ui_geometry_and_tokens", "FAIL", "; ".join(ui_issues[:6])))
    else:
        results.append(CheckResult("static", "ui_geometry_and_tokens", "PASS", "Select defaults md; modals/cards use semantic tokens"))

    # 9. Song DSP anti-aliasing & stage-2 anti-ringing true-peak limiter guard
    dsp_issues = []
    if flash_py.is_file():
        f_txt = _read_text(flash_py)
        m_wsc = re.search(r"def write_soft_clipped_wav\(.*?(?=\n(?:class |def |\Z))", f_txt, re.S)
        if not m_wsc or "np.tanh" in m_wsc.group(0):
            dsp_issues.append("flash_native.py write_soft_clipped_wav must not use 1x np.tanh")
    else:
        dsp_issues.append("flash_native.py missing")
    if server_py.is_file():
        s_txt = _read_text(server_py)
        m_norm = re.search(r"def normalize_wav_loudness\(.*?(?=\n(?:class |def |\Z))", s_txt, re.S)
        if not m_norm or m_norm.group(0).count("alimiter=") < 3:
            dsp_issues.append("server.py normalize_wav_loudness missing stage-2 post-downsample alimiter")
        if "SONG_DEESS_FILTER" in s_txt or re.search(r"normalize_wav_loudness\([^)]*deess\s*=\s*True", s_txt):
            dsp_issues.append("server.py must not apply SONG_DEESS_FILTER or deess=True on song mastering")
    else:
        dsp_issues.append("server.py missing")
    if dsp_issues:
        results.append(CheckResult("static", "song_dsp_anti_aliasing_and_true_peak", "FAIL", "; ".join(dsp_issues)))
    else:
        results.append(CheckResult("static", "song_dsp_anti_aliasing_and_true_peak", "PASS", "zero 1x tanh export; zero song-bus shelf de-esser; 2-stage oversampled true-peak limiter"))

    return results


def _read_task_journal_sqlite(db_path: Path) -> list[dict[str, Any]]:
    try:
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=2.0)
        try:
            row = conn.execute("SELECT value FROM ItemTable WHERE key = ?", ("sonora.tasks.v1",)).fetchone()
        finally:
            conn.close()
    except sqlite3.Error:
        return []
    if not row:
        return []
    raw = row[0]
    text = raw.decode("utf-16-le", errors="replace") if isinstance(raw, bytes) else str(raw)
    try:
        data = json.loads(text)
    except ValueError:
        return []
    return [item for item in data if isinstance(item, dict)] if isinstance(data, list) else []


def check_runtime_forensics() -> list[CheckResult]:
    results: list[CheckResult] = []
    home = Path.home()

    # 1. WebKit task journal repeated failure detector
    webkit_root = home / "Library/WebKit/com.local.sonora/WebsiteData/Default"
    dbs = list(webkit_root.rglob("LocalStorage/localstorage.sqlite3")) if webkit_root.is_dir() else []
    if not dbs:
        results.append(CheckResult("runtime", "webkit_task_journal", "SKIP", "no Sonora WebKit localStorage found"))
    else:
        counts: dict[str, tuple[int, int]] = {}  # detail -> (count, latest_ms)
        for db in dbs:
            for item in _read_task_journal_sqlite(db):
                if item.get("status") != "failed":
                    continue
                detail = str(item.get("detail") or "unknown").strip() or "unknown"
                ts = int(item.get("time") or 0) if isinstance(item.get("time"), (int, float)) else 0
                prev_cnt, prev_ts = counts.get(detail, (0, 0))
                counts[detail] = (prev_cnt + 1, max(prev_ts, ts))
        repeated = sorted(((d, c, t) for d, (c, t) in counts.items() if c >= 2), key=lambda x: (-x[1], -x[2]))
        if repeated:
            summary = "; ".join(
                f"{d} x{c} (latest {dt.datetime.fromtimestamp(t / 1000).strftime('%m-%d %H:%M') if t > 0 else '?'})"
                for d, c, t in repeated[:5]
            )
            results.append(CheckResult("runtime", "webkit_task_journal", "WARN", summary))
        else:
            results.append(CheckResult("runtime", "webkit_task_journal", "PASS", "no repeated task failures in journal"))

    # 2. Unrecovered completed native sessions
    versions_dir = home / ".local/share/sonora/flash/outputs/versions"
    songs_dir = home / "Music/Sonora/Projects/songs"
    if not versions_dir.is_dir():
        results.append(CheckResult("runtime", "unrecovered_completed_sessions", "SKIP", "no native versions dir found"))
    else:
        unrecovered: list[str] = []
        for sdir in sorted(versions_dir.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True):
            if not sdir.is_dir() or not re.fullmatch(r"[a-f0-9]{32}", sdir.name):
                continue
            meta_path = sdir / "session.json"
            audio_path = sdir / "audio.f32"
            if not meta_path.is_file() or not audio_path.is_file() or audio_path.stat().st_size <= 0:
                continue
            try:
                meta = json.loads(meta_path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            status = meta.get("saved_status") or meta.get("status")
            samples = meta.get("saved_samples") or meta.get("samples") or 0
            if status == "complete" and samples > 0 and not (songs_dir / f"flash_{sdir.name}.wav").is_file():
                unrecovered.append(sdir.name[:8])
        if unrecovered:
            results.append(
                CheckResult(
                    "runtime",
                    "unrecovered_completed_sessions",
                    "WARN",
                    f"{len(unrecovered)} complete session(s) not exported: {', '.join(unrecovered[:6])}",
                )
            )
        else:
            results.append(CheckResult("runtime", "unrecovered_completed_sessions", "PASS", "all completed sessions exported"))

    # 3. Recent crash reports (7 days)
    diag_dir = home / "Library/Logs/DiagnosticReports"
    if not diag_dir.is_dir():
        results.append(CheckResult("runtime", "recent_crash_reports", "SKIP", "no DiagnosticReports dir"))
    else:
        cutoff = dt.datetime.now().timestamp() - 7 * 86400
        hits = []
        for p in diag_dir.iterdir():
            if not p.is_file():
                continue
            if re.search(r"sonora|acemusic", p.name, re.I):
                try:
                    if p.stat().st_mtime >= cutoff:
                        hits.append(p.name)
                except OSError:
                    continue
        if hits:
            results.append(CheckResult("runtime", "recent_crash_reports", "WARN", f"{len(hits)} recent crash report(s): {', '.join(hits[:3])}"))
        else:
            results.append(CheckResult("runtime", "recent_crash_reports", "PASS", "no Sonora/ACE crash reports in last 7 days"))

    return results


def measure_tail_rms(wav_path: Path, tail_ms: int = 50) -> float | None:
    """Measure normalized RMS energy of the last tail_ms milliseconds using stdlib only."""
    try:
        with wave.open(str(wav_path), "rb") as wav:
            ch = wav.getnchannels()
            sw = wav.getsampwidth()
            sr = wav.getframerate()
            total = wav.getnframes()
            if ch <= 0 or sw not in (2, 3, 4) or sr <= 0 or total <= 0:
                return None
            n = min(total, max(1, int(sr * tail_ms / 1000)))
            wav.setpos(total - n)
            raw = wav.readframes(n)
    except (wave.Error, EOFError, OSError):
        return None

    count = len(raw) // sw
    if count <= 0:
        return None
    scale = float(1 << (8 * sw - 1))
    sq_sum = 0.0
    if sw == 2:
        for (val,) in struct.iter_unpack("<h", raw[: count * 2]):
            v = val / scale
            sq_sum += v * v
    elif sw == 3:
        for i in range(0, count * 3, 3):
            b0, b1, b2 = raw[i], raw[i + 1], raw[i + 2]
            val = b0 | (b1 << 8) | (b2 << 16)
            if val & 0x800000:
                val -= 0x1000000
            v = val / scale
            sq_sum += v * v
    else:
        for (val,) in struct.iter_unpack("<i", raw[: count * 4]):
            v = val / scale
            sq_sum += v * v
    return math.sqrt(sq_sum / count)


def _probe_ebur128(ffmpeg_bin: str, wav_path: Path) -> tuple[float | None, float | None]:
    try:
        res = subprocess.run(
            [ffmpeg_bin, "-hide_banner", "-i", str(wav_path), "-af", "ebur128=peak=true", "-f", "null", "-"],
            capture_output=True,
            text=True,
            timeout=60,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None, None
    if res.returncode != 0:
        return None, None
    err = res.stderr or ""
    mi = re.search(r"Integrated loudness:\s*.*?I:\s*([-\d.]+)\s*LUFS", err, re.S)
    mt = re.search(r"True peak:\s*.*?Peak:\s*([-\d.]+)\s*dBFS", err, re.S)
    lufs = float(mi.group(1)) if mi else None
    peak = float(mt.group(1)) if mt else None
    return (lufs if lufs is not None and math.isfinite(lufs) else None, peak if peak is not None and math.isfinite(peak) else None)


def check_audio_artifacts(samples: int = 5) -> list[CheckResult]:
    results: list[CheckResult] = []
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        return [CheckResult("audio", "ffmpeg_available", "SKIP", "ffmpeg not found on PATH")]

    home = Path.home()
    songs_dir = home / "Music/Sonora/Projects/songs"
    takes_dir = home / "Music/Sonora/Projects/takes"
    sfx_dir = home / "Music/Sonora/Projects/sfx"

    if songs_dir.is_dir():
        stem_prefixes = (
            "song_bass_",
            "song_drums_",
            "song_guitar_",
            "song_inst_",
            "song_other_",
            "song_piano_",
            "song_vocals_",
        )
        songs = sorted(
            (p for p in songs_dir.glob("*.wav") if not p.name.startswith(stem_prefixes)),
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )[: max(1, samples)]
        for s in songs:
            lufs, peak = _probe_ebur128(ffmpeg_bin, s)
            tail = measure_tail_rms(s)
            issues = []
            if lufs is not None and (lufs < -12.5 or lufs > -7.5):
                issues.append(f"LUFS={lufs:.1f} (target -9.5)")
            if peak is not None and peak > -0.2:
                issues.append(f"TP={peak:.1f}dBTP (> -0.2)")
            if tail is not None and tail >= 0.025:
                issues.append(f"abrupt_tail_rms={tail:.4f} (>= 0.025)")
            detail = f"LUFS={lufs if lufs is not None else '?'} TP={peak if peak is not None else '?'} tail={f'{tail:.4f}' if tail is not None else '?'}"
            if issues:
                detail += " | " + ", ".join(issues)
                results.append(CheckResult("audio", f"song:{s.name}", "WARN", detail))
            else:
                results.append(CheckResult("audio", f"song:{s.name}", "PASS", detail))
    else:
        results.append(CheckResult("audio", "songs_dir", "SKIP", "songs directory not found"))

    if takes_dir.is_dir():
        takes = sorted(takes_dir.glob("*.wav"), key=lambda p: p.stat().st_mtime, reverse=True)[: min(3, max(1, samples))]
        for t in takes:
            lufs, peak = _probe_ebur128(ffmpeg_bin, t)
            issues = []
            if lufs is not None and (lufs < -16.5 or lufs > -11.0):
                issues.append(f"LUFS={lufs:.1f} (target -14.0)")
            if peak is not None and peak > -0.3:
                issues.append(f"TP={peak:.1f}dBTP (> -0.3)")
            detail = f"LUFS={lufs if lufs is not None else '?'} TP={peak if peak is not None else '?'}"
            if issues:
                detail += " | " + ", ".join(issues)
                results.append(CheckResult("audio", f"take:{t.name}", "WARN", detail))
            else:
                results.append(CheckResult("audio", f"take:{t.name}", "PASS", detail))

    if sfx_dir.is_dir():
        sfx_files = sorted(sfx_dir.glob("*.wav"), key=lambda p: p.stat().st_mtime, reverse=True)[: max(1, samples)]
        for fx in sfx_files:
            lufs, peak = _probe_ebur128(ffmpeg_bin, fx)
            issues = []
            if peak is not None and peak > -0.5:
                issues.append(f"TP={peak:.1f}dBTP (> -0.5)")
            detail = f"LUFS={lufs if lufs is not None else '?'} TP={peak if peak is not None else '?'}"
            if issues:
                detail += " | " + ", ".join(issues)
                results.append(CheckResult("audio", f"sfx:{fx.name}", "WARN", detail))
            else:
                results.append(CheckResult("audio", f"sfx:{fx.name}", "PASS", detail))

    return results


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Sonora read-only health & invariant auditor")
    parser.add_argument("--static-only", action="store_true", help="Run only deterministic static invariants (for CI)")
    parser.add_argument("--samples", type=int, default=5, help="Max recent songs to inspect")
    parser.add_argument("--json", action="store_true", dest="as_json", help="Emit JSON output")
    parser.add_argument("--repo-root", type=Path, default=Path(__file__).resolve().parent.parent, help="Override repo root")
    args = parser.parse_args(argv)

    checks: list[CheckResult] = []
    checks.extend(check_static_invariants(args.repo_root))
    if not args.static_only:
        checks.extend(check_runtime_forensics())
        checks.extend(check_audio_artifacts(samples=args.samples))

    fails = sum(1 for c in checks if c.status == "FAIL")
    warns = sum(1 for c in checks if c.status == "WARN")
    passes = sum(1 for c in checks if c.status == "PASS")
    skips = sum(1 for c in checks if c.status == "SKIP")

    if args.as_json:
        print(
            json.dumps(
                {
                    "summary": {"pass": passes, "warn": warns, "fail": fails, "skip": skips},
                    "checks": [dataclasses.asdict(c) for c in checks],
                },
                ensure_ascii=False,
                indent=2,
            )
        )
    else:
        for c in checks:
            print(f"[{c.status:<4}] {c.category}:{c.name} — {c.detail}")
        print(f"\nSummary: {passes} pass, {warns} warn, {fails} fail, {skips} skip")

    return 1 if fails > 0 else 0


if __name__ == "__main__":
    sys.exit(main())
