"""Verify downloaded ACE native components by content. CLI usage is read-only."""

import argparse
import hashlib
import json
from pathlib import Path


def digest(path, size, git):
    h = hashlib.sha1(usedforsecurity=False) if git else hashlib.sha256()
    if git:
        h.update(f"blob {size}\0".encode())
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(4 * 1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def match_files(roots, rows):
    wanted = {}
    for name, size, expected in rows:
        wanted.setdefault(size, {}).setdefault(expected, []).append(name)
    found = {}
    for root in roots:
        for path in root.rglob("*") if root.is_dir() else [root]:
            if (
                path.is_symlink()
                or not path.is_file()
                or path.suffix.lower()
                in {".part", ".crdownload", ".aria2", ".download"}
            ):
                continue
            size = path.stat().st_size
            candidates = wanted.get(size)
            if not candidates:
                continue
            for length in {len(key) for key in candidates}:
                key = digest(path, size, length == 40)
                for name in candidates.pop(key, []):
                    found[name] = str(path)
    return found, [name for name, _, _ in rows if name not in found]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("roots", nargs="+", type=Path)
    parser.add_argument("--lm", choices=["4B", "0.6B"], default="4B")
    parser.add_argument(
        "--dit", choices=["turbo", "sft", "xl-turbo", "xl-sft"], default="xl-sft"
    )
    parser.add_argument("--vae", choices=["official", "scragvae"], default="official")
    parser.add_argument("--model", choices=["step15", "yue2"], default="step15")
    args = parser.parse_args()
    inventory = json.loads(Path(__file__).with_name("native_models.json").read_text())
    components = (
        ("yue2", "yue2-vae")
        if args.model == "yue2"
        else (
            args.lm,
            args.dit,
            "shared",
            "official-vae" if args.vae == "official" else args.vae,
        )
    )
    rows = [row for key in components for row in inventory[key]]
    found, missing = match_files(args.roots, rows)
    print(
        json.dumps(
            dict(verified=found, missing_or_invalid=missing),
            indent=2,
            ensure_ascii=False,
        )
    )
    raise SystemExit(int(bool(missing)))
