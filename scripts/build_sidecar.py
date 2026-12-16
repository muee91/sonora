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
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import List, Optional, Sequence, Tuple

PROJECT_DIR = Path(__file__).resolve().parent.parent
BINARIES_DIR = PROJECT_DIR / "src-tauri" / "binaries"
RESOURCES_DIR = PROJECT_DIR / "src-tauri" / "resources"

MACOS_SYSTEM_DYLIB_PREFIXES: Tuple[str, ...] = (
    "/usr/lib/",
    "/System/Library/",
)
MACOS_RELATIVE_DYLIB_PREFIXES: Tuple[str, ...] = (
    "@executable_path/",
    "@loader_path/",
    "@rpath/",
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
    "breeze_engine",
    "download_mirrors",
    "local_llm_engine",
    "paths_config",
    "remote_control",
    "sfx_engine",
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
    ff_path: Optional[Path] = Path(ff_env) if ff_env and Path(ff_env).is_file() else None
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
    if fp_path is None:
        which_fp = shutil.which(fp_name) or shutil.which("ffprobe")
        if which_fp:
            fp_path = Path(which_fp)
    return ff_path, fp_path


def _extract_otool_dep_path(line: str) -> str:
    stripped = line.strip()
    if stripped.endswith(")") and " (" in stripped:
        return stripped.rsplit(" (", 1)[0].strip()
    return stripped


def _is_allowed_macos_dylib(dep_path: str) -> bool:
    if dep_path.startswith(MACOS_RELATIVE_DYLIB_PREFIXES):
        return True
    if dep_path.startswith("/"):
        normalized = posixpath.normpath(dep_path)
        return normalized.startswith(MACOS_SYSTEM_DYLIB_PREFIXES)
    return False


def verify_macos_static_binary(
    bin_path: Path,
    *,
    allow_dynamic_ffmpeg: bool = False,
) -> List[str]:
    """Verify a macOS binary links only system/bundle-relative dylibs via `otool -L`.

    Returns the list of disallowed non-system dynamic library paths (empty when valid
    or when skipped on non-macOS platforms). Fails closed with RuntimeError unless
    `allow_dynamic_ffmpeg=True`, in which case a prominent [WARNING] is emitted.
    """
    if sys.platform != "darwin":
        return []

    def _fail_or_warn_tool_error(reason: str) -> List[str]:
        if allow_dynamic_ffmpeg:
            print(
                f"[WARNING] Bypassing macOS otool -L verification failure for '{bin_path}' "
                f"because --allow-dynamic-ffmpeg is enabled: {reason}",
                file=sys.stderr,
            )
            return []
        raise RuntimeError(
            f"Failed to verify macOS binary '{bin_path}' with `otool -L`: {reason}. "
            "Ensure a valid static macOS Mach-O FFmpeg binary is provided (e.g. via SONORA_FFMPEG_BIN)."
        )

    try:
        proc = subprocess.run(
            ["otool", "-L", str(bin_path)],
            capture_output=True,
            text=True,
            check=False,
            timeout=15,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        return _fail_or_warn_tool_error(str(exc))

    if proc.returncode != 0:
        detail = (proc.stderr or proc.stdout or f"exit code {proc.returncode}").strip()
        return _fail_or_warn_tool_error(f"exit code {proc.returncode}: {detail}")

    self_names = {bin_path.name}
    self_paths = {str(bin_path)}
    try:
        resolved = bin_path.resolve()
        self_paths.add(str(resolved))
        self_names.add(resolved.name)
    except OSError:
        pass

    saw_header = False
    saw_any_dep = False
    disallowed: List[str] = []

    for raw_line in proc.stdout.splitlines():
        if not raw_line.strip():
            continue
        if not raw_line[0].isspace():
            if raw_line.rstrip().endswith(":"):
                saw_header = True
                continue
            return _fail_or_warn_tool_error(f"unexpected otool output: {raw_line.strip()}")

        dep = _extract_otool_dep_path(raw_line)
        if not dep:
            continue
        saw_any_dep = True
        if dep in self_paths or posixpath.basename(dep) in self_names:
            continue
        if not _is_allowed_macos_dylib(dep) and dep not in disallowed:
            disallowed.append(dep)

    if not saw_header and not saw_any_dep:
        return _fail_or_warn_tool_error("otool -L produced empty output")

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
        ("sfx_worker.py", "."),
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
        for src_rel, dst_rel in data_items:
            src_abs = PROJECT_DIR / src_rel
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
