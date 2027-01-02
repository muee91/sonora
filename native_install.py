"""Install the signed-app resource under the same lock as Native model downloads."""

import hashlib
import json
import shutil
from contextlib import ExitStack
from pathlib import Path
import subprocess
import sys
import tempfile
import os

from ace_native import FlashPrecisionRecipe, NativeRecipe, StepRecipe, YueRecipe, environment, write_flash_precision
from model_download import ModelJob, check
from native_storage import location, MARKER

ARCHIVE = "ace-native.tar.gz"
RUNTIME = Path("Library/Application Support/acemusic/runtime")


def resource():
    if getattr(sys, "frozen", False):
        return Path(sys.executable).parent.parent / "Resources/resources" / ARCHIVE
    return Path(__file__).parent / "src-tauri/resources" / ARCHIVE


class RuntimeOnly(NativeRecipe):
    def components(self):
        return ()


class FlashRecipe(NativeRecipe):
    def components(self):
        return ("flash",)


VERSION_FILE = ".sonora-native-version"


PARTS = (RUNTIME, "examples.json", "LICENSE-ACE-Music", "flash", VERSION_FILE)


def recover_stage(stage, root):
    # Under the download lock, reverse a process death between renames.
    if stage.is_symlink():
        raise ValueError("不能恢复符号链接目录")
    backup = stage / "previous"
    if (stage / ".publishing").exists():
        for name in reversed(PARTS):
            target = root / name
            source = stage / name
            old = backup / target.name
            if not source.exists() and target.exists():
                target.rename(source)
            if old.exists():
                old.rename(target)
    if stage.exists():
        shutil.rmtree(stage)


def publish(stage, root):
    backup = stage / "previous"
    backup.mkdir()
    with ExitStack() as rollback:
        marker = stage / ".publishing"
        marker.touch()
        for name in PARTS:
            target = root / name
            source = stage / name
            target.parent.mkdir(parents=True, exist_ok=True)
            if target.is_symlink():
                raise ValueError("不能替换符号链接")
            if target.exists():
                old = backup / target.name
                target.rename(old)
                rollback.callback(old.rename, target)
            source.rename(target)
            rollback.callback(target.rename, source)
        marker.unlink()
        rollback.pop_all()


def version(root):
    try:
        return (root / VERSION_FILE).read_text().strip()
    except (OSError, UnicodeError):
        return ""


def maintenance_state(root):
    # A stopped sidecar loses its in-memory job. The persisted intent makes
    # a retry explicit and leaves the last working runtime usable.
    try:
        mode = (root / ".native-pending").read_text()
    except (OSError, UnicodeError):
        return None
    if mode in ("repair", "install"):
        return dict(
            stage="paused", paused=True, repair=mode == "repair", done=0, total=0
        )
    try:
        data = json.loads(mode)
        if isinstance(data, dict) and data.get("kind") in (
            "runtime",
            "flash",
            "flash_precision",
            "step",
            "yue2",
        ):
            return dict(
                stage="paused",
                paused=True,
                done=0,
                total=0,
                repair=bool(data.get("repair")),
                kind=data["kind"],
                recipe=data.get("recipe"),
            )
    except ValueError:
        pass
    return None


class NativeInstall(ModelJob):
    def __init__(self, root, adapter, revision="", repair=False, recipe=None):
        super().__init__(root, recipe if recipe is not None else FlashRecipe())
        self.adapter = adapter
        self.revision = revision
        self.repair = repair
        self.kind = {
            StepRecipe: "step",
            YueRecipe: "yue2",
            FlashRecipe: "flash",
            FlashPrecisionRecipe: "flash_precision",
            RuntimeOnly: "runtime",
        }[type(self.recipe)]

    def _run_files(self):
        stage = self.root / ".sonora-runtime-stage"
        recover_stage(stage, self.root)
        pending = self.root / ".native-pending"
        with tempfile.NamedTemporaryFile(
            dir=self.root, delete=False, mode="w"
        ) as intent:
            json.dump(
                dict(
                    kind=self.kind, recipe=self.recipe.model_dump(), repair=self.repair
                ),
                intent,
            )
            intent.flush()
            os.fsync(intent.fileno())
        os.replace(intent.name, pending)
        needs_runtime = self.repair or not (self.root / "flash").is_file()
        needed = self.recipe.inspect(self.root)["remaining"]
        base = location(self.root)
        if self.kind != "runtime":
            if (self.root / MARKER).exists() and not base.is_dir():
                raise ValueError("请连接原生模型磁盘或重新选择目录")
            base.mkdir(parents=True, exist_ok=True)
            reserve = 1024**3 if needs_runtime and base.stat().st_dev == self.root.stat().st_dev else 0
            if shutil.disk_usage(base).free < needed + reserve:
                raise ValueError("模型磁盘空间不足")
        if needs_runtime and shutil.disk_usage(self.root).free < 1024**3:
            raise ValueError("运行时磁盘空间不足")
        if needs_runtime:
            self._runtime(stage)
        check(self.cancel)
        super()._run_files()
        pending.unlink(missing_ok=True)
        if isinstance(self.recipe, FlashPrecisionRecipe):
            write_flash_precision(self.root, self.recipe.flash_bits)
        self.progress = dict(self.progress, stage="complete")

    def _runtime(self, stage):
        archive = resource()
        if getattr(sys, "frozen", False):
            digest = Path(__file__).with_name("ace-native.sha256").read_text().strip()
            with archive.open("rb") as stream:
                if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
                    raise ValueError("原生引擎资源校验失败，请重新安装 Sonora")
        check(self.cancel)
        self.progress = dict(self.progress, stage="extracting")
        stage.mkdir()
        try:
            subprocess.run(["/usr/bin/tar", "-xzf", archive], cwd=stage, check=True)
            check(self.cancel)
            adapter = self.adapter(stage, True)
            if not adapter:
                raise ValueError("原生运行时不匹配")
            python, _ = adapter
            cfg = python.parent.parent / "pyvenv.cfg"
            cfg.write_text(
                cfg.read_text().replace("@PYTHON_BIN@", str(python.resolve().parent))
            )
            subprocess.run(
                [python, "-I", "-c", "import acemusic, mlx.core"],
                env=environment(stage),
                cwd=stage,
                check=True,
                timeout=90,
            )
            check(self.cancel)
            self.progress = dict(self.progress, stage="publishing")
            target = (
                self.root.resolve()
                / RUNTIME
                / python.resolve().relative_to((stage / RUNTIME).resolve())
            )
            cfg.write_text(
                cfg.read_text().replace(
                    str(python.resolve().parent), str(target.parent)
                )
            )
            (stage / VERSION_FILE).write_text(self.revision)
            publish(stage, self.root)
        finally:
            recover_stage(stage, self.root)
