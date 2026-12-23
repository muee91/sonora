#!/usr/bin/env python3
"""Build the bundled Sonora Python backend sidecar executable for Tauri 2.

Produces:
  src-tauri/binaries/sonora-backend-<rust-target-triple>[.exe]

Optionally (with --bundle-ffmpeg):
  src-tauri/resources/ffmpeg[.exe]  (+ ffprobe[.exe] when available)
"""

from __future__ import annotations

import argparse
import os
import platform
import posixpath
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

PROJECT_DIR = Path(__file__).resolve().parent.parent
BINARIES_DIR = PROJECT_DIR / "src-tauri" / "binaries"
RESOURCES_DIR = PROJECT_DIR / "src-tauri" / "resources"

MACOS_SYSTEM_DYLIB_PREFIXES: Tuple[str, ...] = (
    "/usr/lib/",
    "/System/Library/",
)

HIDDEN_IMPORTS: Tuple[str, ...] = (
    "uvicorn",
    "uvicorn.logging",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.loops.asyncio",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.http.h11_impl",
    "uvicorn.protocols.http.httptools_impl",
    "uvicorn.protocols.websockets",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.lifespan",
    "uvicorn.lifespan.on",
    "uvicorn.lifespan.off",
    "fastapi",
    "starlette",
    "starlette.background",
    "starlette.staticfiles",
    "pydantic",
    "multipart",
    "python_multipart",
    "huggingface_hub",
    "numpy",
    "audiocpp_addons",
    "audio_mastering",
    "flash_native",
    "ace_native",
    "model_download",
    "song_dispatch",
    "lora_utils",
    "native_audio",
    "native_install",
    "native_lifecycle",
    "native_storage",
    "breeze_engine",
    "download_mirrors",
    "local_llm_engine",
    "paths_config",
    "sfx_engine",
    "sfx_worker",
    "sonora",
    "sonora.config",
    "sonora.contracts",
    "sonora.contracts.schemas",
    "sonora.media",
    "sonora.media.dsp",
    "sonora.media.cas",
    "sonora.events",
    "sonora.events.bus",
    "sonora.projects",
    "sonora.projects.store",
    "sonora.projects.bundle",
    "sonora.engines",
    "sonora.engines.hardware",
    "sonora.engines.registry",
    "sonora.engines.scheduler",
    "sonora.engines.runtime",
    "sonora.engines.dispatcher",
    "sonora.pipeline",
    "sonora.pipeline.dag",
    "sonora.agent",
    "sonora.agent.auditor",
    "sonora.agent.producer",
    "sonora.api",
    "sonora.api.router",
    "sonora.api.runtime",
    "email.mime.multipart",
    "email.mime.text",
)


def detect_target_triple(explicit: Optional[str] = None) -> str:
    if explicit and explicit.strip():
        return explicit.strip()
    rustc = shutil.which("rustc")
    if rustc:
        try:
            out = subprocess.check_output([rustc, "-vV"], text=True, timeout=5)
            for line in out.splitlines():
                if line.startswith("host:"):
                    return line.split(":", 1)[1].strip()
        except Exception:
            pass
    sys_name = platform.system().lower()
    mach = platform.machine().lower()
    if sys_name == "darwin":
        return "aarch64-apple-darwin" if mach in ("arm64", "aarch64") else "x86_64-apple-darwin"
    if sys_name == "windows":
        return "aarch64-pc-windows-msvc" if mach in ("arm64", "aarch64") else "x86_64-pc-windows-msvc"
    return "aarch64-unknown-linux-gnu" if mach in ("arm64", "aarch64") else "x86_64-unknown-linux-gnu"


def resolve_ffmpeg_pair() -> tuple[Optional[Path], Optional[Path]]:
    is_win = sys.platform == "win32"
    ff_name = "ffmpeg.exe" if is_win else "ffmpeg"
    fp_name = "ffprobe.exe" if is_win else "ffprobe"
    ff_env = os.environ.get("SONORA_FFMPEG_BIN", "").strip()
    explicit_ff = bool(ff_env and Path(ff_env).is_file())
    ff_path: Optional[Path] = Path(ff_env) if explicit_ff else None
    if ff_path is None:
        which_ff = shutil.which(ff_name) or shutil.which("ffmpeg")
        if which_ff:
            ff_path = Path(which_ff)
        elif sys.platform == "darwin":
            for cand in (Path("/opt/homebrew/bin/ffmpeg"), Path("/usr/local/bin/ffmpeg")):
                if cand.is_file():
                    ff_path = cand
                    break
    fp_path: Optional[Path] = None
    if ff_path is not None:
        sib = ff_path.resolve().parent / fp_name
        if sib.is_file():
            fp_path = sib
    if fp_path is None and not explicit_ff:
        which_fp = shutil.which(fp_name) or shutil.which("ffprobe")
        if which_fp:
            fp_path = Path(which_fp)
    if explicit_ff and fp_path is None:
        print(
            f"[WARNING] SONORA_FFMPEG_BIN is set to '{ff_path}', and no sibling '{fp_name}' "
            "was found; skipping PATH ffprobe fallback to avoid bundling a dynamic binary.",
            file=sys.stderr,
        )
    return ff_path, fp_path


def _extract_otool_dep_path(line: str) -> str:
    stripped = line.strip()
    if stripped.endswith(")") and " (" in stripped:
        return stripped.rsplit(" (", 1)[0].strip()
    return stripped


def _has_parent_traversal(path_str: str) -> bool:
    return ".." in path_str.replace("\\", "/").split("/")


def _is_macos_system_dylib(dep_path: str) -> bool:
    if not dep_path.startswith("/") or _has_parent_traversal(dep_path):
        return False
    normalized = posixpath.normpath(dep_path)
    return normalized.startswith(MACOS_SYSTEM_DYLIB_PREFIXES)


def _is_valid_bundled_file(candidate_path: Path, allowed_bundle_dir: Optional[Path]) -> bool:
    if allowed_bundle_dir is None:
        return False
    try:
        bundle_root = allowed_bundle_dir.resolve()
        resolved = candidate_path.resolve()
    except OSError:
        return False
    return resolved.is_relative_to(bundle_root) and resolved.is_file()


def _parse_otool_id_dylib(stdout: str) -> Dict[str, str]:
    saw_header = False
    current_header: Optional[str] = None
    slice_ids: Dict[str, str] = {}

    for raw_line in stdout.splitlines():
        stripped = raw_line.strip()
        if not stripped:
            continue
        if "is not an object file" in stripped:
            raise ValueError(f"unexpected otool -D output: {stripped}")
        if not raw_line[0].isspace() and raw_line.rstrip().endswith(":"):
            saw_header = True
            current_header = raw_line.rstrip()
            continue
        if current_header is None:
            raise ValueError(f"unexpected otool -D output: {stripped}")
        if current_header in slice_ids:
            raise ValueError(f"multiple install names reported by otool -D for {current_header}")
        slice_ids[current_header] = stripped

    if not saw_header:
        raise ValueError("otool -D produced empty output")
    return slice_ids


def _parse_otool_rpaths(stdout: str) -> Tuple[Dict[str, List[str]], List[str]]:
    saw_content = False
    current_header: Optional[str] = None
    slice_rpaths: Dict[str, List[str]] = {}
    all_rpaths: List[str] = []
    in_rpath_cmd = False
    saw_rpath_value = False

    def _close_rpath_block() -> None:
        nonlocal in_rpath_cmd, saw_rpath_value
        if in_rpath_cmd and not saw_rpath_value:
            raise ValueError("malformed LC_RPATH load command missing path entry")
        in_rpath_cmd = False
        saw_rpath_value = False

    for raw_line in stdout.splitlines():
        stripped = raw_line.strip()
        if not stripped:
            continue
        saw_content = True
        if not raw_line[0].isspace():
            if "is not an object file" in stripped:
                raise ValueError(f"unexpected otool -l output: {stripped}")
            _close_rpath_block()
            if raw_line.rstrip().endswith(":"):
                current_header = raw_line.rstrip()
                slice_rpaths.setdefault(current_header, [])
            continue

        if stripped.startswith("Load command"):
            _close_rpath_block()
            continue
        if stripped.startswith("cmd "):
            _close_rpath_block()
            cmd_name = stripped.split(None, 1)[1].strip()
            if cmd_name == "LC_RPATH":
                in_rpath_cmd = True
                saw_rpath_value = False
        elif in_rpath_cmd and stripped.startswith("path "):
            raw_val = stripped[len("path ") :].strip()
            rpath_val = _extract_otool_dep_path(raw_val)
            if not rpath_val:
                raise ValueError("empty LC_RPATH path entry")
            saw_rpath_value = True
            if current_header is not None:
                bucket = slice_rpaths.setdefault(current_header, [])
                if rpath_val not in bucket:
                    bucket.append(rpath_val)
            if rpath_val not in all_rpaths:
                all_rpaths.append(rpath_val)

    _close_rpath_block()
    if not saw_content:
        raise ValueError("otool -l produced empty output")
    return slice_rpaths, all_rpaths


def _validate_loader_or_exec_dep(
    dep: str,
    *,
    bin_dir: Path,
    allowed_bundle_dir: Optional[Path],
) -> Optional[str]:
    for prefix in ("@loader_path/", "@executable_path/"):
        if dep.startswith(prefix):
            suffix = dep[len(prefix) :]
            break
    else:
        return "invalid relative install name"

    if not suffix or suffix.startswith("/") or _has_parent_traversal(suffix):
        return "disallowed path traversal or empty relative suffix"

    expanded = Path(posixpath.normpath(posixpath.join(str(bin_dir), suffix)))
    if not _is_valid_bundled_file(expanded, allowed_bundle_dir):
        if allowed_bundle_dir is None:
            return "relative dylib not permitted without allowed_bundle_dir"
        return f"resolved path '{expanded}' is missing or outside allowed_bundle_dir '{allowed_bundle_dir}'"
    return None


def _validate_rpath_dep(
    dep: str,
    *,
    rpaths: Sequence[str],
    bin_dir: Path,
    allowed_bundle_dir: Optional[Path],
) -> Optional[str]:
    suffix = dep[len("@rpath/") :]
    if not suffix or suffix.startswith("/") or _has_parent_traversal(suffix):
        return "disallowed path traversal or empty @rpath suffix"
    if not rpaths:
        return "no LC_RPATH entries available to resolve @rpath dependency"

    for rpath_raw in rpaths:
        rpath = rpath_raw.rstrip("/") if rpath_raw != "/" else "/"
        if not rpath:
            return f"empty LC_RPATH entry '{rpath_raw}'"

        if rpath in ("@loader_path", "@executable_path") or rpath.startswith(
            ("@loader_path/", "@executable_path/")
        ):
            rpath_sub = rpath.split("/", 1)[1] if "/" in rpath else ""
            if rpath_sub and (rpath_sub.startswith("/") or _has_parent_traversal(rpath_sub)):
                return f"LC_RPATH '{rpath_raw}' contains disallowed '..' traversal"
            parts = [str(bin_dir)]
            if rpath_sub:
                parts.append(rpath_sub)
            parts.append(suffix)
            expanded = Path(posixpath.normpath(posixpath.join(*parts)))
            if not _is_valid_bundled_file(expanded, allowed_bundle_dir):
                if allowed_bundle_dir is None:
                    return f"LC_RPATH '{rpath_raw}' resolves to '{expanded}' without allowed_bundle_dir"
                return (
                    f"LC_RPATH '{rpath_raw}' resolves to '{expanded}' which is missing or outside "
                    f"allowed_bundle_dir '{allowed_bundle_dir}'"
                )
        elif rpath.startswith("/"):
            if _has_parent_traversal(rpath):
                return f"LC_RPATH '{rpath_raw}' contains disallowed '..' traversal"
            expanded_str = posixpath.normpath(posixpath.join(rpath, suffix))
            if _is_macos_system_dylib(expanded_str):
                continue
            if _is_valid_bundled_file(Path(expanded_str), allowed_bundle_dir):
                continue
            return f"LC_RPATH '{rpath_raw}' resolves outside system/bundle paths to '{expanded_str}'"
        else:
            return f"unsupported or non-absolute LC_RPATH '{rpath_raw}'"

    return None


def verify_macos_static_binary(
    bin_path: Path,
    *,
    allow_dynamic_ffmpeg: bool = False,
    allowed_bundle_dir: Optional[Path] = None,
) -> List[str]:
    """Verify a macOS binary links only system (or strictly validated bundled) dylibs.

    Inspects `otool -L`, `otool -D` (exact LC_ID_DYLIB), and `otool -l` (LC_RPATH when
    `@rpath/` dependencies are present). Returns the list of disallowed dependency entries
    (empty when valid or when skipped on non-macOS platforms). Fails closed with
    RuntimeError unless `allow_dynamic_ffmpeg=True`, in which case a prominent [WARNING]
    is emitted.
    """
    if sys.platform != "darwin":
        return []

    def _fail_or_warn_tool_error(tool_label: str, reason: str) -> List[str]:
        if allow_dynamic_ffmpeg:
            print(
                f"[WARNING] Bypassing macOS {tool_label} verification failure for '{bin_path}' "
                f"because --allow-dynamic-ffmpeg is enabled: {reason}",
                file=sys.stderr,
            )
            return []
        raise RuntimeError(
            f"Failed to verify macOS binary '{bin_path}' with `{tool_label}`: {reason}. "
            "Ensure a valid static macOS Mach-O FFmpeg binary is provided (e.g. via SONORA_FFMPEG_BIN)."
        )

    def _run_otool(flag: str) -> Tuple[Optional[str], Optional[str]]:
        cmd = ["otool", flag, str(bin_path)]
        try:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                check=False,
                timeout=15,
            )
        except (OSError, subprocess.SubprocessError) as exc:
            return None, str(exc)
        if proc.returncode != 0:
            detail = (proc.stderr or proc.stdout or f"exit code {proc.returncode}").strip()
            return None, f"exit code {proc.returncode}: {detail}"
        return proc.stdout, None

    otool_l_out, err = _run_otool("-L")
    if err is not None or otool_l_out is None:
        return _fail_or_warn_tool_error("otool -L", err or "unknown error")

    otool_d_out, err = _run_otool("-D")
    if err is not None or otool_d_out is None:
        return _fail_or_warn_tool_error("otool -D", err or "unknown error")

    try:
        slice_ids = _parse_otool_id_dylib(otool_d_out)
    except ValueError as exc:
        return _fail_or_warn_tool_error("otool -D", str(exc))

    saw_header = False
    saw_any_dep = False
    current_header: Optional[str] = None
    slice_dep_idx = 0
    dep_entries: List[Tuple[Optional[str], str]] = []

    for raw_line in otool_l_out.splitlines():
        if not raw_line.strip():
            continue
        if not raw_line[0].isspace():
            if raw_line.rstrip().endswith(":"):
                saw_header = True
                current_header = raw_line.rstrip()
                slice_dep_idx = 0
                continue
            return _fail_or_warn_tool_error("otool -L", f"unexpected otool output: {raw_line.strip()}")

        dep = _extract_otool_dep_path(raw_line)
        if not dep:
            continue
        saw_any_dep = True
        self_id = slice_ids.get(current_header) if current_header is not None else None
        is_exact_self_id = slice_dep_idx == 0 and self_id is not None and dep == self_id
        slice_dep_idx += 1
        if is_exact_self_id:
            continue
        dep_entries.append((current_header, dep))

    if not saw_header and not saw_any_dep:
        return _fail_or_warn_tool_error("otool -L", "otool -L produced empty output")

    try:
        bin_dir = bin_path.resolve().parent
    except OSError:
        bin_dir = bin_path.parent

    rpaths_loaded = False
    slice_rpaths: Dict[str, List[str]] = {}
    all_rpaths: List[str] = []
    disallowed: List[str] = []

    def _record_disallowed(entry: str) -> None:
        if entry not in disallowed:
            disallowed.append(entry)

    for header, dep in dep_entries:
        if dep.startswith("/"):
            if not _is_macos_system_dylib(dep):
                _record_disallowed(dep)
            continue

        if dep.startswith(("@loader_path/", "@executable_path/")):
            reason = _validate_loader_or_exec_dep(
                dep,
                bin_dir=bin_dir,
                allowed_bundle_dir=allowed_bundle_dir,
            )
            if reason is not None:
                _record_disallowed(f"{dep} ({reason})")
            continue

        if dep.startswith("@rpath/"):
            suffix = dep[len("@rpath/") :]
            if not suffix or suffix.startswith("/") or _has_parent_traversal(suffix):
                _record_disallowed(f"{dep} (disallowed path traversal or empty @rpath suffix)")
                continue

            if not rpaths_loaded:
                otool_load_out, load_err = _run_otool("-l")
                if load_err is not None or otool_load_out is None:
                    return _fail_or_warn_tool_error("otool -l", load_err or "unknown error")
                try:
                    slice_rpaths, all_rpaths = _parse_otool_rpaths(otool_load_out)
                except ValueError as exc:
                    return _fail_or_warn_tool_error("otool -l", str(exc))
                rpaths_loaded = True

            effective_rpaths = (
                slice_rpaths[header]
                if header is not None and header in slice_rpaths
                else all_rpaths
            )
            reason = _validate_rpath_dep(
                dep,
                rpaths=effective_rpaths,
                bin_dir=bin_dir,
                allowed_bundle_dir=allowed_bundle_dir,
            )
            if reason is not None:
                _record_disallowed(f"{dep} ({reason})")
            continue

        _record_disallowed(dep)

    if disallowed:
        if allow_dynamic_ffmpeg:
            print(
                f"[WARNING] Allowing non-static macOS binary '{bin_path}' because "
                f"--allow-dynamic-ffmpeg is enabled (local debugging only; will fail on other Macs). "
                f"Non-system dynamic libraries: {', '.join(disallowed)}",
                file=sys.stderr,
            )
            return disallowed
        libs_formatted = "\n".join(f"  - {lib}" for lib in disallowed)
        raise RuntimeError(
            f"Refusing to bundle non-static macOS binary '{bin_path}': "
            f"found non-system dynamic library dependencies:\n{libs_formatted}\n"
            "Use a statically linked FFmpeg build, or set SONORA_FFMPEG_BIN to a downloaded "
            "static macOS FFmpeg binary. For local development debugging only, pass "
            "--allow-dynamic-ffmpeg."
        )

    return []


def stage_legal_resources() -> None:
    RESOURCES_DIR.mkdir(parents=True, exist_ok=True)
    for src_rel, dst_name in (
        ("LICENSE", "LICENSE"),
        ("THIRD_PARTY_NOTICES.md", "THIRD_PARTY_NOTICES.md"),
        ("LICENSES/GPL-3.0.txt", "GPL-3.0.txt"),
    ):
        src = PROJECT_DIR / src_rel
        if src.is_file():
            dst = RESOURCES_DIR / dst_name
            shutil.copy2(src, dst)
            print(f"Staged legal resource: {dst}")


def stage_ffmpeg_resources(allow_dynamic_ffmpeg: bool = False) -> None:
    ff_path, fp_path = resolve_ffmpeg_pair()
    if ff_path is None:
        raise RuntimeError("Could not locate ffmpeg binary for --bundle-ffmpeg.")
    ff_resolved = ff_path.resolve()
    verify_macos_static_binary(ff_resolved, allow_dynamic_ffmpeg=allow_dynamic_ffmpeg)
    fp_resolved: Optional[Path] = None
    if fp_path is not None:
        fp_resolved = fp_path.resolve()
        verify_macos_static_binary(fp_resolved, allow_dynamic_ffmpeg=allow_dynamic_ffmpeg)

    RESOURCES_DIR.mkdir(parents=True, exist_ok=True)
    is_win = sys.platform == "win32"
    dst_ff = RESOURCES_DIR / ("ffmpeg.exe" if is_win else "ffmpeg")
    shutil.copy2(ff_resolved, dst_ff)
    if not is_win:
        dst_ff.chmod(0o755)
    print(f"Staged ffmpeg resource: {dst_ff}")
    if fp_resolved is not None:
        dst_fp = RESOURCES_DIR / ("ffprobe.exe" if is_win else "ffprobe")
        shutil.copy2(fp_resolved, dst_fp)
        if not is_win:
            dst_fp.chmod(0o755)
        print(f"Staged ffprobe resource: {dst_fp}")


def ensure_frontend_dist() -> Path:
    frontend_dir = PROJECT_DIR / "frontend"
    dist_dir = frontend_dir / "dist"
    index_html = dist_dir / "index.html"
    if index_html.is_file():
        return dist_dir

    pkg_json = frontend_dir / "package.json"
    npm_bin = shutil.which("npm")
    if pkg_json.is_file() and npm_bin:
        print("frontend/dist/index.html missing; building React frontend via npm...")
        if not (frontend_dir / "node_modules").is_dir():
            install_cmd = [npm_bin, "ci"] if (frontend_dir / "package-lock.json").is_file() else [npm_bin, "install"]
            subprocess.run(install_cmd, cwd=str(frontend_dir), check=True)
        subprocess.run([npm_bin, "run", "build"], cwd=str(frontend_dir), check=True)

    if not index_html.is_file():
        raise RuntimeError(
            "Frontend build not found at frontend/dist/index.html. "
            "Run 'cd frontend && npm install && npm run build' before building the sidecar."
        )
    return dist_dir


def build_sidecar(
    target_triple: str,
    bundle_ffmpeg: bool = False,
    allow_dynamic_ffmpeg: bool = False,
) -> Path:
    ensure_frontend_dist()
    BINARIES_DIR.mkdir(parents=True, exist_ok=True)
    is_win = "windows" in target_triple or sys.platform == "win32"
    exe_ext = ".exe" if is_win else ""
    out_name = f"sonora-backend-{target_triple}"
    final_path = BINARIES_DIR / f"{out_name}{exe_ext}"

    sep = ";" if sys.platform == "win32" else ":"
    data_items = [
        (str(Path("frontend") / "dist"), "frontend/dist"),
        ("VERSION", "."),
        ("sonora/engines/song_registry.json", "sonora/engines"),
        ("sfx_worker.py", "."),
        ("scripts/flash/step_edit.py", "scripts/flash"),
        ("scripts/flash/flash_warmup.py", "scripts/flash"),
        ("scripts/flash/native_models.json", "scripts/flash"),
        ("demo_audio", "demo_audio"),
    ]

    with tempfile.TemporaryDirectory(prefix="sonora_pyi_") as tmp:
        tmp_dir = Path(tmp)
        work_dir = tmp_dir / "build"
        dist_dir = tmp_dir / "dist"
        spec_dir = tmp_dir / "spec"

        cmd: List[str] = [
            sys.executable,
            "-m",
            "PyInstaller",
            "--onefile",
            "--noconfirm",
            "--clean",
            "--name",
            out_name,
            "--distpath",
            str(dist_dir),
            "--workpath",
            str(work_dir),
            "--specpath",
            str(spec_dir),
            "--paths",
            str(PROJECT_DIR),
        ]
        if target_triple == "aarch64-apple-darwin":
            import hashlib

            archive = PROJECT_DIR / "src-tauri/resources/ace-native.tar.gz"
            if not archive.is_file():
                subprocess.run(["/bin/bash", "scripts/flash/install.sh"], cwd=PROJECT_DIR, check=True)
            digest = tmp_dir / "ace-native.sha256"
            with archive.open("rb") as stream:
                digest.write_text(hashlib.file_digest(stream, "sha256").hexdigest())
            cmd += ["--add-data", f"{digest}{sep}."]
        for src_rel, dst_rel in data_items:
            src_abs = PROJECT_DIR / src_rel
            if dst_rel == "frontend/dist":
                # Vite replaces hashed assets on rebuild. Freeze PyInstaller's inputs.
                src_abs = shutil.copytree(src_abs, tmp_dir / "frontend-snapshot")
                html = (src_abs / "index.html").read_text(encoding="utf-8")
                for asset in re.findall(r'(?:src|href)="(?:\./|/)?(assets/[^"]+)"', html):
                    if not (src_abs / asset).is_file():
                        raise RuntimeError(f"Incomplete frontend build: {asset}")
            if src_abs.exists():
                cmd += ["--add-data", f"{src_abs}{sep}{dst_rel}"]
        for mod in HIDDEN_IMPORTS:
            cmd += ["--hidden-import", mod]
        for pkg in ("uvicorn",):
            cmd += ["--collect-all", pkg]

        cmd.append(str(PROJECT_DIR / "server.py"))

        print(f"Building Sonora sidecar for {target_triple}...")
        subprocess.run(cmd, cwd=str(PROJECT_DIR), check=True)

        built_bin = dist_dir / f"{out_name}{exe_ext}"
        if not built_bin.is_file():
            raise RuntimeError(f"Expected sidecar binary was not created: {built_bin}")
        shutil.copy2(built_bin, final_path)
        if not is_win:
            final_path.chmod(0o755)

    size_mb = round(final_path.stat().st_size / (1024 * 1024), 1)
    print(f"Built sidecar: {final_path} ({size_mb} MB)")

    stage_legal_resources()
    if bundle_ffmpeg:
        stage_ffmpeg_resources(allow_dynamic_ffmpeg=allow_dynamic_ffmpeg)

    return final_path


def parse_args(argv: Optional[Sequence[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Build Sonora PyInstaller sidecar for Tauri 2")
    parser.add_argument("--target", default="", help="Override Rust target triple (e.g. x86_64-pc-windows-msvc)")
    parser.add_argument(
        "--bundle-ffmpeg",
        action="store_true",
        help="Also copy ffmpeg/ffprobe into src-tauri/resources/ for bundling",
    )
    parser.add_argument(
        "--allow-dynamic-ffmpeg",
        action="store_true",
        default=False,
        help=(
            "macOS local debugging only: allow bundling FFmpeg/FFprobe binaries linked against "
            "non-system dylibs (e.g. Homebrew). Never enable in CI or release builds."
        ),
    )
    return parser.parse_args(argv)


def main(argv: Optional[Sequence[str]] = None) -> None:
    args = parse_args(argv)
    triple = detect_target_triple(args.target)
    build_sidecar(
        triple,
        bundle_ffmpeg=args.bundle_ffmpeg,
        allow_dynamic_ffmpeg=args.allow_dynamic_ffmpeg,
    )


if __name__ == "__main__":
    main()
