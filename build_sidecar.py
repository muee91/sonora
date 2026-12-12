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
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import List, Optional

PROJECT_DIR = Path(__file__).resolve().parent
BINARIES_DIR = PROJECT_DIR / "src-tauri" / "binaries"
RESOURCES_DIR = PROJECT_DIR / "src-tauri" / "resources"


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


def stage_ffmpeg_resources() -> None:
    ff_path, fp_path = resolve_ffmpeg_pair()
    if ff_path is None:
        raise RuntimeError("Could not locate ffmpeg binary for --bundle-ffmpeg.")
    RESOURCES_DIR.mkdir(parents=True, exist_ok=True)
    is_win = sys.platform == "win32"
    dst_ff = RESOURCES_DIR / ("ffmpeg.exe" if is_win else "ffmpeg")
    shutil.copy2(ff_path.resolve(), dst_ff)
    if not is_win:
        dst_ff.chmod(0o755)
    print(f"Staged ffmpeg resource: {dst_ff}")
    if fp_path is not None:
        dst_fp = RESOURCES_DIR / ("ffprobe.exe" if is_win else "ffprobe")
        shutil.copy2(fp_path.resolve(), dst_fp)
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


def build_sidecar(target_triple: str, bundle_ffmpeg: bool = False) -> Path:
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

    hidden_imports = [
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
        "faster_whisper",
        "ctranslate2",
        "tokenizers",
        "huggingface_hub",
        "numpy",
        "breeze_engine",
        "sfx_engine",
        "email.mime.multipart",
        "email.mime.text",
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
        for mod in hidden_imports:
            cmd += ["--hidden-import", mod]
        for pkg in ("faster_whisper", "ctranslate2", "tokenizers", "uvicorn"):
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
        stage_ffmpeg_resources()

    return final_path


def main() -> None:
    parser = argparse.ArgumentParser(description="Build Sonora PyInstaller sidecar for Tauri 2")
    parser.add_argument("--target", default="", help="Override Rust target triple (e.g. x86_64-pc-windows-msvc)")
    parser.add_argument(
        "--bundle-ffmpeg",
        action="store_true",
        help="Also copy ffmpeg/ffprobe into src-tauri/resources/ for bundling",
    )
    args = parser.parse_args()
    triple = detect_target_triple(args.target)
    build_sidecar(triple, bundle_ffmpeg=args.bundle_ffmpeg)


if __name__ == "__main__":
    main()
