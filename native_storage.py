"""One location for the Native CLI, recipe planner and downloader."""

import errno
import os
import shutil
import tempfile
from pathlib import Path

from model_download import ModelJob, check, verify

MARKER = ".native-models-path"


def location(root):
    if not (root / MARKER).is_file():
        return root / "models"
    try:
        path = Path((root / MARKER).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return root / "models"
    if not path.is_absolute():
        raise ValueError("原生模型目录配置无效")
    return path


def entries():
    from ace_native import inventory

    seen = set()
    for component, files in inventory().items():
        if component.startswith("_"):
            continue
        for name, size, digest in files:
            if name not in seen:
                seen.add(name)
                yield component, name, size, digest


def summary(root):
    base = location(root)
    groups = {}
    for component, name, size, _ in entries():
        path = base / name
        try:
            if path.is_file() and path.stat().st_size == size:
                groups[component] = groups.get(component, 0) + size
        except FileNotFoundError:
            continue
    return dict(
        path=str(base),
        components=groups,
        bytes=sum(groups.values()),
        offline=(root / MARKER).exists() and not base.is_dir(),
    )


class StorageJob(ModelJob):
    def __init__(self, root, target, copy):
        super().__init__(root, None)
        self.destination = target
        self.copy = copy

    def _run_files(self):
        source = location(self.root).resolve()
        target = self.destination.resolve(strict=True)
        if (
            not target.is_dir()
            or target == self.root.resolve()
            or target == Path(target.anchor)
        ):
            raise ValueError("请选择独立的模型文件夹")
        if target != source and (source in target.parents or target in source.parents):
            raise ValueError("新旧模型目录不能相互嵌套")
        if self.copy and not source.is_dir():
            raise ValueError("原模型目录不可用")
        todo = []
        for _, name, size, digest in entries():
            src, dst = source / name, target / name
            if dst.resolve() != dst or (self.copy and src.resolve() != src):
                raise ValueError(f"模型路径包含符号链接 {name}")
            if dst.exists():
                todo.append((dst, dst, size, digest))
            elif self.copy and src.is_file():
                todo.append((src, dst, size, digest))
        if not todo and any(target.iterdir()):
            raise ValueError("未识别到原生模型，请选择模型根目录或空文件夹")
        total = sum(row[2] for row in todo)
        if shutil.disk_usage(target).free < sum(
            size for src, dst, size, _ in todo if src != dst
        ):
            raise ValueError("目标磁盘空间不足")
        done = 0
        for src, dst, size, digest in todo:
            check(self.cancel)
            self.progress = dict(stage="checking", done=done, total=total)
            if src == dst:
                if not dst.is_file() or not verify(dst, size, digest, self.cancel):
                    raise ValueError(f"目标文件校验失败，已保留原目录 {dst.name}")
            else:
                dst.parent.mkdir(parents=True, exist_ok=True)
                with tempfile.NamedTemporaryFile(dir=dst.parent, delete=False) as tmp:
                    tmp_path = Path(tmp.name)
                try:
                    with tmp_path.open("wb") as out, src.open("rb") as stream:
                        while block := stream.read(4 << 20):
                            check(self.cancel)
                            out.write(block)
                            self.progress = dict(
                                stage="copying", done=done + out.tell(), total=total
                            )
                        out.flush()
                        os.fsync(out.fileno())
                    if not verify(tmp_path, size, digest, self.cancel):
                        raise ValueError(f"模型校验失败 {src.name}")
                    try:
                        os.link(tmp_path, dst)
                    except OSError as exc:
                        if exc.errno not in (
                            errno.ENOTSUP,
                            errno.EOPNOTSUPP,
                            errno.EXDEV,
                            errno.EPERM,
                            errno.EACCES,
                            errno.ENOSYS,
                            errno.EMLINK,
                        ):
                            raise
                        if dst.exists():
                            raise FileExistsError(f"目标文件已存在：{dst.name}") from exc
                        os.replace(tmp_path, dst)
                finally:
                    tmp_path.unlink(missing_ok=True)
            done += size
        check(self.cancel)
        with tempfile.NamedTemporaryFile(
            dir=self.root, mode="w", encoding="utf-8", delete=False
        ) as tmp:
            tmp.write(str(target))
            tmp.flush()
            os.fsync(tmp.fileno())
        os.replace(tmp.name, self.root / MARKER)
        self.progress = dict(stage="complete", done=done, total=total)
