#!/usr/bin/env python3
"""Generate all macOS, Windows, Tauri, and Web icon binaries from the Sonora brand master PNG."""

import subprocess
import tempfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
MASTER_ART = ROOT / "assets" / "brand" / "sonora-icon-master.png"
MASTER_ICON = ROOT / "assets" / "brand" / "sonora-app-icon-1024.png"
TAURI_ICONS = ROOT / "src-tauri" / "icons"
FRONTEND_ICON = ROOT / "frontend" / "src" / "assets" / "sonora-icon-256.png"


def _resize_rgba(src_im: Image.Image, size: int) -> Image.Image:
    return src_im.resize((size, size), Image.Resampling.LANCZOS).convert("RGBA")


def build_icns(master_png: Path, icns_out: Path) -> None:
    """Compile a full 10-slot macOS .icns archive from a 1024x1024 RGBA PNG."""
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        iconset_dir = tmp_dir / "AppIcon.iconset"
        iconset_dir.mkdir(parents=True, exist_ok=True)
        slots = [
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
        with Image.open(master_png) as src:
            src_rgba = src.convert("RGBA")
            for px, name in slots:
                _resize_rgba(src_rgba, px).save(iconset_dir / name, "PNG")
        icns_out.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(
            ["iconutil", "-c", "icns", str(iconset_dir), "-o", str(icns_out)],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )


def main() -> None:
    if not MASTER_ICON.is_file():
        raise FileNotFoundError(f"Missing brand master icon: {MASTER_ICON}")

    TAURI_ICONS.mkdir(parents=True, exist_ok=True)
    FRONTEND_ICON.parent.mkdir(parents=True, exist_ok=True)

    with Image.open(MASTER_ICON) as src:
        base = src.convert("RGBA")
        _resize_rgba(base, 32).save(TAURI_ICONS / "32x32.png", "PNG")
        _resize_rgba(base, 128).save(TAURI_ICONS / "128x128.png", "PNG")
        _resize_rgba(base, 256).save(TAURI_ICONS / "128x128@2x.png", "PNG")
        _resize_rgba(base, 512).save(TAURI_ICONS / "icon.png", "PNG")

        ico_sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
        _resize_rgba(base, 256).save(TAURI_ICONS / "icon.ico", format="ICO", sizes=ico_sizes)

    # Full-bleed UI tile for CSS rounded-xl / squircle clipping without transparent Dock gutters
    ui_source = MASTER_ART if MASTER_ART.is_file() else MASTER_ICON
    with Image.open(ui_source) as ui_src:
        # Tightly frame the emblem inside a 256x256 square for 36px-44px UI badges
        w, h = ui_src.size
        crop_pad = int(round(w * 0.06))
        cropped = ui_src.crop((crop_pad, crop_pad, w - crop_pad, h - crop_pad))
        _resize_rgba(cropped, 256).save(FRONTEND_ICON, "PNG")

    build_icns(MASTER_ICON, TAURI_ICONS / "icon.icns")
    print(f"Generated Tauri + Web icons from {MASTER_ICON.name}")


if __name__ == "__main__":
    main()
