"""Plan reversible removal from the pinned Native catalog, never from a directory scan."""

import errno
import hashlib
import json
import tempfile
import time
import os
from ace_native import NativeRecipe
from pathlib import Path
from contextlib import ExitStack
from native_storage import entries, location
from model_download import ModelJob, verify, check

DIT = ("turbo", "sft", "xl-turbo", "xl-sft")
AUX = ("shared", "official-vae", "scragvae", "0.6B", "4B")


def plans(root):
    base = location(root).resolve()
    files = {}
    totals = {}
    cutoff = time.time() - 7 * 86400
    for component, name, size, digest in entries():
        totals[component] = totals.get(component, 0) + 1
        path = base / name
        part = path.with_name(f"{path.name}.{digest}.part")
        try:
            if part.resolve() == part and part.is_file():
                stat = part.stat()
                if stat.st_mtime < cutoff:
                    files.setdefault("partials", []).append(
                        (
                            str(part.relative_to(base)),
                            stat.st_size,
                            None,
                            stat.st_ino,
                            stat.st_mtime_ns,
                        )
                    )
        except OSError:
            pass
        try:
            if path.resolve() != path or not path.is_file():
                continue
            stat = path.stat()
        except OSError:
            continue
        if stat.st_size == size:
            files.setdefault(component, []).append(
                (name, size, digest, stat.st_ino, stat.st_mtime_ns)
            )
    variants = [k for k in DIT if k in files]
    groups = {
        "Flash": ["flash"],
        "Flash 8-bit": ["flash-lm-8bit"],
        "Flash BF16": ["flash-lm-bf16"],
        "YuE2": ["yue2", "yue2-vae"],
    }
    groups["Stale downloads"] = ["partials"]
    alternatives = {}
    for pair in (("4B", "0.6B"), ("official-vae", "scragvae")):
        for key, other in (pair, pair[::-1]):
            if key in files and other in files and len(files[other]) == totals[other]:
                label = "Step " + key
                groups[label] = [key]
                alternatives[label] = files[other]
    for variant in variants:
        groups["Step " + variant] = [variant]
    if variants:
        groups["Step 1.5"] = [*variants, *AUX]
    else:
        groups["Step unused"] = list(AUX)
    result = []
    for label, components in groups.items():
        rows = [row for key in components for row in files.get(key, ())]
        if not rows:
            continue
        retained = (
            [key for key in AUX if key in files and key not in components]
            if label.startswith("Step")
            else []
        )
        fingerprint = hashlib.sha256(
            json.dumps(
                [str(base), label, rows, retained, alternatives.get(label)]
            ).encode()
        ).hexdigest()
        result.append(
            dict(
                label=label,
                bytes=sum(row[1] for row in rows),
                count=len(rows),
                retained=retained,
                token=fingerprint,
                rows=rows,
                keep=alternatives.get(label, []),
            )
        )
    return result


def choices(root):
    return [
        {k: v for k, v in item.items() if k not in ("rows", "keep")}
        for item in plans(root)
    ]


class RemovalJob(ModelJob):
    def __init__(self, root, token, trash):
        super().__init__(root, None)
        self.token = token
        self.trash = trash

    def _run_files(self):
        plan = next((x for x in plans(self.root) if x["token"] == self.token), None)
        if not plan:
            raise ValueError("目录已变化，请刷新后重试")
        base = location(self.root).resolve()
        if (
            not self.trash.is_dir()
            or self.trash.is_symlink()
            or base.stat().st_dev != self.trash.stat().st_dev
        ):
            raise ValueError("无法安全移至同盘废纸篓，未卸载")
        done = 0
        for name, size, digest, *_ in plan["keep"]:
            if not verify(base / name, size, digest, self.cancel):
                raise ValueError("替代组件损坏，请先修复")
        for name, size, digest, *_ in plan["rows"]:
            self.progress = dict(stage="checking", done=done, total=plan["bytes"])
            if digest and not verify(base / name, size, digest, self.cancel):
                raise ValueError(f"文件内容与清单不符，已保留 {name}")
            done += size
        check(self.cancel)
        if plan not in plans(self.root):
            raise ValueError("校验期间目录已变化")
        dest = Path(tempfile.mkdtemp(prefix="Sonora-Native-", dir=self.trash))
        journal = self.root / (dest.name + ".pending")
        with journal.open("x") as stream:
            json.dump(dict(base=str(base), files=[r[0] for r in plan["rows"]]), stream)
            stream.flush()
            os.fsync(stream.fileno())
        with ExitStack() as rollback:

            def cleanup_journal():
                if not any((dest / row[0]).exists() for row in plan["rows"]):
                    journal.unlink(missing_ok=True)

            rollback.callback(cleanup_journal)
            for name, *_ in plan["rows"]:
                check(self.cancel)
                target = dest / name
                target.parent.mkdir(parents=True, exist_ok=True)
                (base / name).rename(target)
                rollback.callback(target.rename, base / name)
            check(self.cancel)
            journal.unlink()
            rollback.pop_all()
        self.progress = dict(stage="removed", done=done, total=done)


class ComponentRecipe(NativeRecipe):
    component: str

    def components(self):
        return (self.component,)


def repairs(root):
    base = location(root).resolve()
    found = {}
    for key, name, size, _ in entries():
        path = base / name
        item = found.setdefault(key, dict(component=key, bytes=0, present=False))
        item["bytes"] += size
        if path.is_file() and path.resolve() == path:
            item["present"] = True
    return [v for v in found.values() if v["present"]]


class RepairJob(ModelJob):
    def _run_files(self):
        base = location(self.root).resolve()
        for name, _, sha in self.recipe.files():
            path = base / name
            part = path.with_name(f"{path.name}.{sha}.part")
            if path.resolve() != path or part.resolve() != part:
                raise ValueError("模型目录中存在链接，已停止修复")
        super()._run_files()


def recover_moves(root, trash):
    """Offer explicit rollback only for known files missing after a partial move."""
    base = location(root).resolve()
    if not trash.is_dir() or trash.is_symlink():
        return []
    known = {name: (size, digest) for _, name, size, digest in entries()}
    result = []
    trash = trash.resolve()
    for journal in root.resolve().glob("Sonora-Native-*.pending"):
        try:
            if (
                journal.resolve() != journal.absolute()
                or journal.stat().st_size > 1000000
            ):
                continue
            data = json.loads(journal.read_text())
            if data["base"] != str(base):
                continue
            rows = []
            for name in data["files"]:
                if name not in known:
                    continue
                src = trash / journal.stem / name
                dst = base / name
                if (
                    src.resolve() == src
                    and src.is_file()
                    and dst.resolve() == dst
                    and not dst.exists()
                ):
                    rows.append((name, *known[name]))
            if rows:
                token = hashlib.sha256(
                    json.dumps([str(journal), str(base), rows]).encode()
                ).hexdigest()
                result.append((token, journal, rows))
        except (ValueError, TypeError, OSError, KeyError, RuntimeError):
            continue
    return result


class RestoreJob(RemovalJob):
    def _run_files(self):
        base = location(self.root).resolve()
        for token, journal, rows in recover_moves(self.root, self.trash):
            if token != self.token:
                continue
            total = sum(size for _, size, _ in rows)
            done = 0
            for name, size, digest in rows:
                src = self.trash.resolve() / journal.stem / name
                dst = base / name
                self.progress = dict(stage="checking", done=done, total=total)
                if not verify(src, size, digest, self.cancel):
                    raise ValueError("废纸篓文件校验失败")
                check(self.cancel)
                dst.parent.mkdir(parents=True, exist_ok=True)
                if dst.resolve() != dst:
                    raise ValueError("路径已变化")
                try:
                    os.link(src, dst)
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
                        raise ValueError(f"目标文件已存在：{dst.name}") from exc
                    with tempfile.NamedTemporaryFile(dir=dst.parent, delete=False) as tmp:
                        tmp_path = Path(tmp.name)
                    try:
                        with src.open("rb") as inp, tmp_path.open("wb") as out:
                            while block := inp.read(4 << 20):
                                check(self.cancel)
                                out.write(block)
                            out.flush()
                            os.fsync(out.fileno())
                        if not verify(tmp_path, size, digest, self.cancel):
                            raise ValueError("废纸篓文件校验失败")
                        os.replace(tmp_path, dst)
                    finally:
                        tmp_path.unlink(missing_ok=True)
                src.unlink()
                done += size
            journal.unlink()
            self.progress = dict(stage="restored", done=total, total=total)
            return
        raise ValueError("恢复清单已变化")
