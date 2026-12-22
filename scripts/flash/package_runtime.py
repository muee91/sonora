"""Build the macOS ARM64 Native resource in a clean HOME, without weights."""

import gzip
import tarfile
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

REVISION = "9ceb015365da1b90dbeaab9e64f8e75ca6db1e83"
RESOURCE = Path(__file__).resolve().parents[2] / "src-tauri/resources/ace-native.tar.gz"


def package(source, home):
    runtime = home / "Library/Application Support/acemusic/runtime"
    for src, name in (
        ("target/release/acemusic", "flash"),
        ("LICENSE", "LICENSE-ACE-Music"),
        ("acemusic/data/examples.json", "examples.json"),
    ):
        shutil.copy2(source / src, home / name)
    # uv creates absolute links to managed CPython. Never ship a link outside the runtime.
    for path in runtime.rglob("*"):
        if path.is_symlink():
            target = path.resolve()
            target.relative_to(runtime.resolve())
            if path.readlink().is_absolute():
                path.unlink()
                path.symlink_to(os.path.relpath(target, path.parent.resolve()))
    (cfg,) = runtime.glob("*/venv/pyvenv.cfg")
    cfg.write_text("home = @PYTHON_BIN@\n" + cfg.read_text().split("\n", 1)[1])
    RESOURCE.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=RESOURCE.parent) as tmp:
        archive = Path(tmp) / RESOURCE.name
        write_archive(home, archive, runtime.relative_to(home))
        archive.replace(RESOURCE)


def write_archive(home, archive, runtime):
    """Stable order, metadata and gzip header for identical runtime inputs."""

    def normalize(entry):
        if "__pycache__" in Path(entry.name).parts or entry.name.endswith(
            (".pyc", ".lock.tmp")
        ):
            return None
        entry.mtime = entry.uid = entry.gid = 0
        entry.uname = entry.gname = ""
        return entry

    with (
        archive.open("wb") as stream,
        gzip.GzipFile(
            filename="", mode="wb", fileobj=stream, mtime=0, compresslevel=6
        ) as compressed,
        tarfile.open(fileobj=compressed, mode="w|") as tar,
    ):
        for name in ("flash", "LICENSE-ACE-Music", "examples.json", runtime):
            tar.add(home / name, arcname=str(name), filter=normalize)


def main(source):
    if (
        subprocess.check_output(
            ["git", "rev-parse", "HEAD"], cwd=source, text=True
        ).strip()
        != REVISION
    ):
        raise RuntimeError("Unexpected ACE revision")
    subprocess.run(["cargo", "build", "--release", "--locked"], cwd=source, check=True)
    with tempfile.TemporaryDirectory() as tmp:
        home = Path(tmp).resolve()
        subprocess.run(
            [source / "target/release/acemusic", "setup", "--models", home / "models"],
            env={
                **{
                    k: v
                    for k, v in os.environ.items()
                    if not k.startswith(("ACEMUSIC_", "XDG_", "PYTHON", "VIRTUAL_ENV"))
                },
                "HOME": str(home),
            },
            check=True,
        )
        package(source, home)


if __name__ == "__main__":
    main(Path(sys.argv[1]).resolve())
