#!/usr/bin/env python3
"""Build and install Sonora.app into /Applications on macOS."""

import os
import plistlib
import shutil
import subprocess
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw

PROJECT_DIR = Path(__file__).resolve().parent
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
    """Render a 1024x1024 studio icon and compile it into AppIcon.icns."""
    size = 1024
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Outer obsidian squircle
    pad = 44
    draw.rounded_rectangle(
        [pad, pad, size - pad, size - pad],
        radius=210,
        fill=(18, 22, 31, 255),
        outline=(51, 60, 80, 255),
        width=10,
    )

    # Inner amber tungsten badge
    badge_pad = 156
    draw.ellipse(
        [badge_pad, badge_pad, size - badge_pad, size - badge_pad],
        fill=(245, 166, 35, 255),
        outline=(255, 190, 77, 255),
        width=12,
    )

    # Condenser microphone silhouette (dark obsidian)
    dark = (14, 17, 24, 255)
    cx = size // 2
    # Mic capsule
    draw.rounded_rectangle([cx - 68, 290, cx + 68, 535], radius=68, fill=dark)
    # Mic cradle arc
    draw.arc([cx - 125, 385, cx + 125, 615], start=0, end=180, fill=dark, width=26)
    # Mic stand stem & base
    draw.rectangle([cx - 13, 605, cx + 13, 705], fill=dark)
    draw.rounded_rectangle([cx - 86, 695, cx + 86, 725], radius=14, fill=dark)

    # Emerald waveform accents
    emerald = (16, 217, 152, 255)
    for dx, half_h in ((-188, 56), (-154, 92), (154, 92), (188, 56)):
        draw.rounded_rectangle(
            [cx + dx - 10, 470 - half_h, cx + dx + 10, 470 + half_h],
            radius=10,
            fill=emerald,
        )

    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        base_png = tmp_dir / "icon_1024.png"
        iconset_dir = tmp_dir / "AppIcon.iconset"
        iconset_dir.mkdir(parents=True, exist_ok=True)
        img.save(base_png, "PNG")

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
        for px, fname in sizes:
            subprocess.run(
                ["sips", "-z", str(px), str(px), str(base_png), "--out", str(iconset_dir / fname)],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )

        subprocess.run(
            ["iconutil", "-c", "icns", str(iconset_dir), "-o", str(icns_path)],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )


def build_app() -> None:
    swift_src = PROJECT_DIR / "macos_app" / "Main.swift"
    with tempfile.TemporaryDirectory() as stage_tmp:
        staged_app = Path(stage_tmp) / APP_NAME
        contents = staged_app / "Contents"
        macos_dir = contents / "MacOS"
        res_dir = contents / "Resources"
        macos_dir.mkdir(parents=True, exist_ok=True)
        res_dir.mkdir(parents=True, exist_ok=True)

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
                str(swift_src),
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

        if DEST_APP.exists():
            shutil.rmtree(DEST_APP)
        shutil.copytree(staged_app, DEST_APP, symlinks=True)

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
