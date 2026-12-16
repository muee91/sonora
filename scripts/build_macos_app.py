#!/usr/bin/env python3
"""Build and install Sonora.app into /Applications on macOS."""

import os
import plistlib
import shutil
import subprocess
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw

PROJECT_DIR = Path(__file__).resolve().parent.parent
APP_NAME = "Sonora.app"
DEST_APP = Path("/Applications") / APP_NAME
BUNDLE_ID = "com.local.sonora"


def read_app_version() -> str:
    version_file = PROJECT_DIR / "VERSION"
    try:
        if version_file.is_file():
            val = version_file.read_text(encoding="utf-8").strip()
            if val:
                return val
    except OSError:
        pass
    return "1.0.0"
LSREGISTER = (
    "/System/Library/Frameworks/CoreServices.framework/"
    "Frameworks/LaunchServices.framework/Support/lsregister"
)


def render_app_icon(icns_path: Path) -> None:
    """Install/compile AppIcon.icns directly from the canonical Sonora brand icon asset."""
    prebuilt_icns = PROJECT_DIR / "src-tauri" / "icons" / "icon.icns"
    brand_png = PROJECT_DIR / "assets" / "brand" / "sonora-app-icon-1024.png"

    if brand_png.is_file():
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            iconset_dir = tmp_dir / "AppIcon.iconset"
            iconset_dir.mkdir(parents=True, exist_ok=True)
            sizes = [
                (16, "icon_16x16.png"),
                (32, "icon_16x16@2x.png"),
                (32, "icon_32x32.png"),
                (64, "icon_32x32@2x.png"),
                (128, "icon_128x128.png"),
                (256, "icon_128x128@2x.png"),
                (256, "icon_256x256.png"),
                (512, "icon_256x256@2x.png"),
                (512, "icon_512x512.png"),
                (1024, "icon_512x512@2x.png"),
            ]
            with Image.open(brand_png) as src:
                base = src.convert("RGBA")
                for px, fname in sizes:
                    base.resize((px, px), Image.Resampling.LANCZOS).save(iconset_dir / fname, "PNG")
            subprocess.run(
                ["iconutil", "-c", "icns", str(iconset_dir), "-o", str(icns_path)],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        return

    if prebuilt_icns.is_file():
        shutil.copy2(prebuilt_icns, icns_path)
        return

    # Minimal vector fallback if brand asset is absent
    size = 1024
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    pad = 58
    draw.rounded_rectangle([pad, pad, size - pad, size - pad], radius=218, fill=(11, 13, 20, 255))
    with tempfile.TemporaryDirectory() as tmp:
        iconset_dir = Path(tmp) / "AppIcon.iconset"
        iconset_dir.mkdir(parents=True, exist_ok=True)
        for px, fname in [(512, "icon_512x512.png"), (1024, "icon_512x512@2x.png")]:
            img.resize((px, px), Image.Resampling.LANCZOS).save(iconset_dir / fname, "PNG")
        subprocess.run(["iconutil", "-c", "icns", str(iconset_dir), "-o", str(icns_path)], check=True)


def build_app() -> None:
    swift_src = PROJECT_DIR / "scripts" / "macos_shell" / "Main.swift"
    policy_src = PROJECT_DIR / "scripts" / "macos_shell" / "ShellBackendPolicy.swift"
    with tempfile.TemporaryDirectory() as stage_tmp:
        staged_app = Path(stage_tmp) / APP_NAME
        contents = staged_app / "Contents"
        macos_dir = contents / "MacOS"
        res_dir = contents / "Resources"
        macos_dir.mkdir(parents=True, exist_ok=True)
        res_dir.mkdir(parents=True, exist_ok=True)
        # swiftc only allows top-level application code in a file named main.swift when
        # compiling multiple sources, so stage Main.swift under that name alongside the policy.
        swift_stage = Path(stage_tmp) / "swift"
        swift_stage.mkdir(parents=True, exist_ok=True)
        shutil.copy2(swift_src, swift_stage / "main.swift")
        shutil.copy2(policy_src, swift_stage / "ShellBackendPolicy.swift")

        launcher_path = macos_dir / "Sonora"
        subprocess.run(
            [
                "swiftc",
                "-swift-version",
                "5",
                "-O",
                "-framework",
                "Cocoa",
                "-framework",
                "WebKit",
                str(swift_stage / "main.swift"),
                str(swift_stage / "ShellBackendPolicy.swift"),
                "-o",
                str(launcher_path),
            ],
            check=True,
        )
        os.chmod(launcher_path, 0o755)

        render_app_icon(res_dir / "AppIcon.icns")

        app_version = read_app_version()
        plist_data = {
            "CFBundleName": "Sonora",
            "CFBundleDisplayName": "Sonora",
            "CFBundleIdentifier": BUNDLE_ID,
            "CFBundleVersion": app_version,
            "CFBundleShortVersionString": app_version,
            "CFBundlePackageType": "APPL",
            "CFBundleExecutable": "Sonora",
            "CFBundleIconFile": "AppIcon",
            "LSMinimumSystemVersion": "13.0",
            "NSHighResolutionCapable": True,
            "SonoraProjectDir": str(PROJECT_DIR),
            "NSMicrophoneUsageDescription": "Sonora 需要访问麦克风以录制参考干声与授权声明录音。",
            "NSAppTransportSecurity": {"NSAllowsLocalNetworking": True},
        }
        with open(contents / "Info.plist", "wb") as f:
            plistlib.dump(plist_data, f)

        subprocess.run(
            ["codesign", "--force", "--deep", "--sign", "-", str(staged_app)],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

        # Atomic swap via sibling .new / .bak directories so a copy failure never deletes DEST_APP.
        new_app = DEST_APP.with_name(f".{APP_NAME}.new.{os.getpid()}")
        bak_app = DEST_APP.with_name(f".{APP_NAME}.bak.{os.getpid()}")
        for stale in (new_app, bak_app):
            if stale.exists():
                shutil.rmtree(stale)
        shutil.copytree(staged_app, new_app, symlinks=True)
        moved_old = False
        try:
            if DEST_APP.exists():
                os.replace(DEST_APP, bak_app)
                moved_old = True
            os.replace(new_app, DEST_APP)
        except Exception:
            if new_app.exists():
                shutil.rmtree(new_app, ignore_errors=True)
            if moved_old and bak_app.exists() and not DEST_APP.exists():
                os.replace(bak_app, DEST_APP)
            raise
        if moved_old and bak_app.exists():
            shutil.rmtree(bak_app, ignore_errors=True)

    if Path(LSREGISTER).exists():
        subprocess.run(
            [LSREGISTER, "-f", str(DEST_APP)],
            check=False,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

    print(f"Built and installed: {DEST_APP}")


if __name__ == "__main__":
    build_app()
