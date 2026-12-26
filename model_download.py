"""Bounded HTTP range downloads. Only a contiguous prefix is persisted."""

import errno
import hashlib
import http.client
import os
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit
from contextlib import ExitStack
from collections import deque
from concurrent.futures import ThreadPoolExecutor

from download_mirrors import resolve_download_urls

BLOCK = 16 * 1024**2
WIDTH = 4
# Other concurrent files can still stream without reserving segment buffers.
_RANGE_SLOT = threading.BoundedSemaphore(1)
IO_SIZE = 256 * 1024


class Paused(Exception):
    pass


class BadRange(Exception):
    pass


def check(cancel):
    if cancel.is_set():
        raise Paused()


def request(url, span=None):
    headers = {"User-Agent": "Sonora/2.0", "Accept-Encoding": "identity"}
    if span:
        headers["Range"] = span
    return urllib.request.urlopen(
        urllib.request.Request(url, headers=headers), timeout=30
    )


def read_blocks(response, cancel):
    while True:
        check(cancel)
        data = response.read(IO_SIZE)
        if not data:
            return
        yield data


class RangeConnections:
    """One HTTP/1.1 connection per worker, scoped to a single file."""

    def __init__(self):
        self.local = threading.local()
        self.connections = []
        self.direct = False

    def configure(self, response):
        # Keep proxy routing in urllib. Never cache signed URLs across jobs.
        if not hasattr(response, "geturl"):
            return
        dest = urlsplit(response.geturl())
        if dest.scheme not in ("http", "https") or not dest.hostname or dest.username:
            return
        if urllib.request.getproxies().get(dest.scheme):
            return
        self.dest = dest
        self.direct = True

    def open(self, url, span):
        if not self.direct:
            return request(url, span)
        dest = self.dest
        conn = getattr(self.local, "conn", None)
        if conn is None:
            cls = (
                http.client.HTTPSConnection
                if dest.scheme == "https"
                else http.client.HTTPConnection
            )
            conn = self.local.conn = cls(dest.hostname, dest.port, timeout=30)
            self.connections.append(conn)
        path = (dest.path or "/") + ("?" + dest.query if dest.query else "")
        try:
            conn.request(
                "GET",
                path,
                headers={
                    "Range": span,
                    "Accept-Encoding": "identity",
                    "User-Agent": "Sonora/2.0",
                },
            )
            response = conn.getresponse()
            if response.status == 206:
                return response
            response.close()
        except (OSError, http.client.HTTPException):
            pass
        # A redirect may sign each Range separately, or a socket may be stale.
        conn.close()
        self.direct = False
        return request(url, span)

    def close(self):
        for conn in self.connections:
            conn.close()


def segment(url, start, end, size, cancel, connections, probe=False):
    check(cancel)
    opener = request if probe else connections.open
    with opener(url, f"bytes={start}-{end - 1}") as res:
        if (
            res.status != 206
            or res.headers.get("Content-Range") != f"bytes {start}-{end - 1}/{size}"
        ):
            raise BadRange()
        if probe:
            connections.configure(res)
        buf = bytearray()
        for chunk in read_blocks(res, cancel):
            if len(buf) + len(chunk) > end - start:
                raise BadRange()
            buf.extend(chunk)
        if len(buf) != end - start:
            raise OSError("分片不完整")
        return buf


def parallel(url, offset, size, cancel, write):
    # Probe the first real chunk before issuing speculative requests.
    end = min(offset + BLOCK, size)
    connections = RangeConnections()
    write(segment(url, offset, end, size, cancel, connections, probe=True))
    pending = deque()
    width = min(2, WIDTH)
    with ExitStack() as stack:
        pool = stack.enter_context(
            ThreadPoolExecutor(max_workers=WIDTH, thread_name_prefix="model-range")
        )
        # Registered after the pool so LIFO unwind closes sockets first, unblocking workers
        # immediately on Pause/Cancel instead of waiting 30s in pool.shutdown(wait=True).
        stack.callback(connections.close)
        try:
            while end < size or pending:
                while end < size and len(pending) < width:
                    check(cancel)
                    start, end = end, min(end + BLOCK, size)
                    pending.append(
                        pool.submit(segment, url, start, end, size, cancel, connections)
                    )
                write(pending.popleft().result())
                width = min(WIDTH, width + 1)
        finally:
            for future in pending:
                future.cancel()


def transfer(url, part, size, cancel, multi, progress, restart=False):
    offset = part.stat().st_size if part.exists() else 0
    if offset == size:
        return
    if offset > size:
        part.unlink()
        offset = 0
    with part.open("ab") as out:

        def write(chunk):
            check(cancel)
            if out.tell() + len(chunk) > size:
                raise OSError("响应超出模型文件大小")
            out.write(chunk)
            progress(out.tell())

        if multi and size - offset >= 2 * BLOCK and _RANGE_SLOT.acquire(False):
            try:
                parallel(url, offset, size, cancel, write)
            finally:
                _RANGE_SLOT.release()
        else:
            span = f"bytes={offset}-" if offset and not restart else None
            with request(url, span) as res:
                if res.status == 200:
                    cl = res.headers.get("Content-Length")
                    # Require an exact Content-Length match whenever size is known so a
                    # chunked captive-portal/proxy error page (Content-Length: None) never
                    # truncates a multi-GB .part resume file to 0 bytes.
                    if size > 0:
                        if cl != str(size):
                            raise OSError("文件大小与清单不符")
                    elif cl not in (None, str(size)):
                        raise OSError("文件大小与清单不符")
                    if offset:
                        out.seek(0)
                        out.truncate()
                elif (
                    not span
                    or res.status != 206
                    or res.headers.get("Content-Range")
                    != f"bytes {offset}-{size - 1}/{size}"
                ):
                    raise BadRange()
                for chunk in read_blocks(res, cancel):
                    write(chunk)
        if out.tell() != size:
            raise OSError("文件尚未下载完整")


def verify(path, size, expected, cancel):
    if path.stat().st_size != size:
        return False
    if len(expected) == 40:
        h = hashlib.sha1(f"blob {size}\0".encode(), usedforsecurity=False)
    else:
        h = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in read_blocks(stream, cancel):
            h.update(chunk)
    return h.hexdigest() == expected


def _friendly_os_error(exc: OSError, context: str = "") -> str:
    prefix = f"{context}：" if context else ""
    code = getattr(exc, "errno", None)
    if code == errno.ENOSPC:
        return f"{prefix}磁盘空间不足，请清理空间后重试"
    if code in (errno.EACCES, errno.EPERM):
        return f"{prefix}没有写入权限，请检查目标目录权限"
    if code == errno.EROFS:
        return f"{prefix}目标磁盘为只读文件系统，无法写入"
    if code == errno.ENAMETOOLONG:
        return f"{prefix}文件路径过长，请更换更短的目录路径"
    if code == errno.ENOENT:
        return f"{prefix}找不到目标目录，请确认磁盘已连接"
    if code in (errno.ENOTSUP, errno.EOPNOTSUPP):
        return f"{prefix}当前文件系统不支持该操作，请更换目标磁盘"
    if code == errno.EXDEV:
        return f"{prefix}跨磁盘操作受限，请重试或更换目标目录"
    if code == errno.EIO:
        return f"{prefix}磁盘读写失败，请检查磁盘连接与健康状态"
    if isinstance(exc, urllib.error.HTTPError):
        return f"{prefix}下载服务返回异常（HTTP {exc.code}），请稍后重试"
    if isinstance(exc, (TimeoutError, urllib.error.URLError)):
        return f"{prefix}网络连接中断或超时，请检查网络后重试"
    return f"{prefix}{exc}"


def download(url, target, part, size, expected, cancel, progress=lambda n: None):
    target.parent.mkdir(parents=True, exist_ok=True)
    if part.is_symlink() or target.is_symlink():
        raise ValueError("模型路径不能是符号链接")
    urls = resolve_download_urls(url) or [url]
    # Walk every mirror candidate in order (so official huggingface.co at urls[2] is always
    # reachable after ModelScope + HF-Mirror), and retry a single-url list up to 4 rounds.
    passes = max(1, (4 + len(urls) - 1) // len(urls))
    last_exc: Exception | None = None
    attempt = 0
    for round_idx in range(passes):
        for url_idx, candidate in enumerate(urls):
            is_last_mirror = round_idx == passes - 1 and url_idx == len(urls) - 1
            # Reset range/resume posture on every mirror switch so a prior mirror's
            # BadRange fallback never forces the next mirror to omit Range and wipe .part.
            multi = True
            restart = False
            while True:
                check(cancel)
                try:
                    transfer(candidate, part, size, cancel, multi, progress, restart)
                    if not verify(part, size, expected, cancel):
                        part.unlink()
                        raise OSError("文件校验失败")
                    check(cancel)
                    os.replace(part, target)
                    return size
                except (BadRange, OSError, http.client.HTTPException) as exc:
                    last_exc = exc
                    invalid_range = isinstance(exc, BadRange) or (
                        isinstance(exc, urllib.error.HTTPError) and exc.code == 416
                    )
                    if isinstance(exc, urllib.error.HTTPError):
                        exc.close()
                    # Try a single open-ended range first, keeping the prefix; if this origin
                    # ignores Range completely, retry it once without Range before switching
                    # mirrors (transfer() refuses to truncate .part unless Content-Length == size).
                    if invalid_range and not restart:
                        if not multi:
                            restart = True
                        multi = False
                        continue
                    attempt += 1
                    if is_last_mirror:
                        if isinstance(exc, OSError):
                            raise RuntimeError(
                                _friendly_os_error(exc, f"{target.name} 下载失败")
                            ) from exc
                        raise RuntimeError(f"{target.name} 下载失败，请重试") from exc
                    cancel.wait(2 ** min(attempt - 1, 3))
                    break
    assert last_exc is not None
    raise RuntimeError(f"{target.name} 下载失败，请重试") from last_exc


def metered(part, size, report):
    """Report contiguous bytes and recent MiB/s, resetting on restart."""
    samples = deque([(time.monotonic(), part.stat().st_size if part.is_file() else 0)])

    def progress(n):
        now = time.monotonic()
        if n < samples[-1][1]:
            samples.clear()
        if samples and n < size and now - samples[-1][0] < 0.15:
            return
        samples.append((now, n))
        while len(samples) > 2 and now - samples[0][0] > 8:
            samples.popleft()
        elapsed = now - samples[0][0]
        speed = (n - samples[0][1]) / elapsed / 2**20 if elapsed >= 0.15 else 0
        report(n, size, round(speed, 1))

    return progress


class ModelJob(threading.Thread):
    def __init__(self, root, recipe):
        super().__init__(daemon=True, name="sonora-model")
        self.root = root
        self.recipe = recipe
        self.cancel = threading.Event()
        self.error = ""
        self.speed = 0.0
        self.progress = {"stage": "preparing", "done": 0, "total": 0}

    def run(self):
        try:
            with ExitStack() as stack:
                if os.name == "posix":
                    import fcntl

                    lock = stack.enter_context(
                        (self.root / ".step-download.lock").open("a")
                    )
                    try:
                        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    except BlockingIOError:
                        self.error = "另一进程正在下载原生模型组件，请稍后重试"
                        return
                self._run_files()
        except Paused:
            return
        except OSError as exc:
            self.error = _friendly_os_error(exc)
        except Exception as exc:
            self.error = str(exc)

    def _run_files(self):
        from native_storage import location
        base = location(self.root)
        files = list(self.recipe.sources())
        total = sum(row[1] for row in files)
        completed = 0
        for name, size, sha, url in files:
            self.speed = 0.0
            self.progress = dict(stage="checking", file=name, done=completed, total=total)
            check(self.cancel)
            target = base / name
            if target.is_file() and verify(target, size, sha, self.cancel):
                completed += size
                continue
            part = target.with_name(f"{target.name}.{sha}.part")
            samples = deque(
                [(time.monotonic(), part.stat().st_size if part.exists() else 0)]
            )

            def progress(n):
                self.progress = dict(stage="downloading", file=name, done=completed+n, total=total)
                now = time.monotonic()
                samples.append((now, n))
                while len(samples) > 2 and now - samples[0][0] > 8:
                    samples.popleft()
                elapsed = now - samples[0][0]
                if elapsed > 0.25:
                    self.speed = max(0, (n - samples[0][1]) / elapsed)

            download(url, target, part, size, sha, self.cancel, progress)
            completed += size
        self.progress = dict(stage="verified", done=completed, total=total)
