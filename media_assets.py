"""Workspace-local media archive. Only audio blobs are statically served."""
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import uuid
import tempfile
import threading
import time
import song_projects
from urllib.parse import unquote, urlsplit
from typing import Literal

from fastapi import APIRouter, HTTPException, Request, Response, UploadFile
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

PREFIX = "/workspace_audio/assets/"
EXTENSIONS = {".wav", ".mp3", ".flac", ".m4a", ".aac", ".ogg", ".opus", ".aiff", ".aif", ".webm"}
MAX_SIZE = 1024**3


class Timing(BaseModel):
    index: int
    start: float = Field(allow_inf_nan=False)
    end: float = Field(allow_inf_nan=False)
    matched: bool | None = None


class Track(BaseModel):
    favorite: bool = Field(default=False, exclude=True)
    lyricTimings: list[Timing] | None = None
    source: Literal["song", "sfx", "quick", "cover", "vc"]
    id: str = Field(min_length=1, max_length=512)
    url: str = Field(max_length=4096)
    title: str = Field(max_length=100000)
    subtitle: str = Field(default="", max_length=100000)
    duration: float = Field(ge=0, allow_inf_nan=False)
    lyrics: str | None = None
    artist: str | None = None
    album: str | None = None
    year: str | None = None
    genre: str | None = None
    comment: str | None = None
    coverUrl: str | None = None
    language: str | None = None
    abcScore: str | None = None

    @property
    def key(self):
        ident = self.id.removeprefix("sfx-track-") if self.source == "sfx" else self.id
        return f"{self.source}:{ident}"


class Edit(BaseModel):
    tracks: list[Track] = Field(min_length=1, max_length=1000)
    favorite: bool | None = None
    title: str | None = Field(default=None, max_length=160)
    tags: list[str] | None = Field(default=None, max_length=32)
    tagMode: Literal["replace", "add", "remove"] = "replace"


class StorageAction(BaseModel):
    keys: list[str] = Field(min_length=1, max_length=1000)
    action: Literal["trash", "recover", "purge"]
    deletedAt: int | None = None


class Archive:
    def __init__(self, workspace: Path, resolve, project_root=None, workspace_refs=None):
        self.project_root = project_root or workspace
        self.workspace_refs = workspace_refs
        self.folder = workspace / "assets"
        self.catalog = workspace / "media-assets.json"
        self.resolve = resolve
        self.lock = threading.RLock()

    def read(self):
        if not self.catalog.exists():
            return {}
        try:
            rows = json.loads(self.catalog.read_text(encoding="utf-8"))
            if not isinstance(rows, dict):
                raise ValueError
            for key, row in rows.items():
                if ("deletedAt" in row and (type(row["deletedAt"]) is not int or row["deletedAt"] <= 0)):
                    raise ValueError
                if (not isinstance(row["favorite"], bool) or type(row["size"]) is not int
                        or not 0 < row["size"] <= MAX_SIZE or not isinstance(row["tags"], list)
                        or len(row["tags"]) > 32 or not all(isinstance(t, str) and 0 < len(t) <= 32 for t in row["tags"])
                        or not isinstance(row["file"], str) or Path(row["file"]).suffix not in EXTENSIONS):
                    raise ValueError
                if not re.fullmatch(r"[a-f0-9]{64}\.[a-z0-9]+", row["file"]) or Track(**row["track"]).key != key:
                    raise ValueError
            return rows
        except (ValueError, KeyError, TypeError, OSError) as exc:
            raise HTTPException(500, "素材索引读取失败，已保留原文件") from exc

    def write(self, rows):
        with tempfile.NamedTemporaryFile(dir=self.catalog.parent, delete=False) as tmp:
            path = Path(tmp.name)
        try:
            with path.open("w", encoding="utf-8") as out:
                json.dump(rows, out, ensure_ascii=False)
                out.flush()
                os.fsync(out.fileno())
            os.replace(path, self.catalog)
        finally:
            path.unlink(missing_ok=True)

    def store(self, stream, suffix, expected=None):
        if suffix not in EXTENSIONS:
            raise HTTPException(400, "不支持的音频格式")
        self.folder.mkdir(parents=True, exist_ok=True)
        digest = hashlib.sha256()
        with tempfile.NamedTemporaryFile(dir=self.folder.parent, delete=False) as tmp:
            path = Path(tmp.name)
        try:
            with path.open("wb") as out:
                while chunk := stream.read(1024 * 1024):
                    if out.tell() + len(chunk) > MAX_SIZE:
                        raise HTTPException(413, "单个素材不能超过 1 GB")
                    digest.update(chunk)
                    out.write(chunk)
                size = out.tell()
                if not size:
                    raise HTTPException(400, "音频文件为空")
                out.flush()
                os.fsync(out.fileno())
            name = digest.hexdigest() + suffix
            if expected and expected != name:
                raise HTTPException(409, "文件内容与原素材不一致，请选择原文件")
            target = self.folder / name
            created = not target.exists()
            if expected or created or target.stat().st_size != size or target.is_symlink() or not self.matches(target, name):
                os.replace(path, target)
            return name, size, created
        finally:
            path.unlink(missing_ok=True)

    @staticmethod
    def matches(target, name):
        digest = hashlib.sha256()
        with target.open("rb") as stream:
            while chunk := stream.read(1024 * 1024):
                digest.update(chunk)
        return name.startswith(digest.hexdigest())

    def catalog_version(self):
        try:
            info = self.catalog.stat()
        except FileNotFoundError:
            return None
        except OSError as exc:
            raise HTTPException(500, "素材索引读取失败，已保留原文件") from exc
        return (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)

    def blob_sizes(self, names):
        sizes = {}
        for name in names:
            try:
                info = (self.folder / name).lstat()
                sizes[name] = info.st_size if stat.S_ISREG(info.st_mode) else 0
            except OSError:
                sizes[name] = 0
        return sizes

    def snapshot(self, rows, sizes=None):
        if sizes is None:
            sizes = self.blob_sizes({row["file"] for row in rows.values()})
        result = []
        for row in rows.values():
            file = self.folder / row["file"]
            size = sizes[row["file"]]
            present = size == row["size"]
            result.append({**row["track"], "url": PREFIX + file.name if present else "",
                           "tags": row["tags"], "favorite": row["favorite"], "archived": True,
                           "missing": not present, "deletedAt": row.get("deletedAt"),
                           "blob": file.name, "bytes": size})
        return result

    def edit(self, edit: Edit):
        if edit.title is not None and (len(edit.tracks) != 1 or not edit.title.strip()):
            raise HTTPException(400, "请为单个素材输入名称")
        tags = list(dict.fromkeys(t.strip() for t in edit.tags or [] if t.strip()))
        if any(len(t) > 32 for t in tags):
            raise HTTPException(400, "单个标签最多 32 字")
        with self.lock:
            rows = self.read()
            created = set()
            existing = {r["file"] for r in rows.values()}
            try:
                for track in edit.tracks:
                    if track.key not in rows:
                        if edit.title is None and not edit.favorite and not (tags and edit.tagMode != "remove"):
                            continue
                        src = self.resolve(track.url)
                        with src.open("rb") as stream:
                            name, size, fresh = self.store(stream, src.suffix.lower())
                        if fresh and name not in existing:
                            created.add(name)
                        rows[track.key] = dict(file=name, size=size, tags=[], favorite=track.favorite,
                                               track=track.model_dump(exclude_none=True))
                    row = rows[track.key]
                    if row.get("deletedAt"):
                        raise HTTPException(409, "请先从回收站还原素材")
                    if edit.favorite is not None:
                        row["favorite"] = edit.favorite
                    if edit.title is not None:
                        row["track"]["title"] = edit.title.strip()
                    if edit.tags is not None:
                        if edit.tagMode == "replace":
                            row["tags"] = tags
                        elif edit.tagMode == "add":
                            row["tags"] = list(dict.fromkeys(row["tags"] + tags))
                        else:
                            row["tags"] = [t for t in row["tags"] if t not in tags]
                        if len(row["tags"]) > 32:
                            raise HTTPException(400, "每个素材最多 32 个标签")
                self.write(rows)
            except Exception:
                for name in created:
                    (self.folder / name).unlink(missing_ok=True)
                raise
            return self.snapshot(rows)

    def references(self, rows):
        files, ids = song_projects.media_references(self.project_root)
        paths = set()
        if self.workspace_refs:
            paths, _, errors = self.workspace_refs()
            if errors:
                raise HTTPException(409, "工作台状态无法读取，已暂停清理")
        protected = set()
        for key, row in rows.items():
            track = row["track"]
            path = unquote(urlsplit(track["url"]).path)
            if (key.startswith("song:") and track["id"] in ids
                    or "/workspace_audio/songs/" in path and Path(path).name in files
                    or (self.folder / row["file"]).resolve() in paths):
                protected.add(key)
        return protected

    def manage(self, operation):
        with self.lock, song_projects.lock:
            rows = self.read()
            keys = set(operation.keys)
            if not keys <= rows.keys():
                raise HTTPException(409, "素材已变更，请刷新")
            trash = operation.action == "trash"
            if any(bool(rows[k].get("deletedAt")) == trash for k in keys):
                raise HTTPException(409, "素材状态已变更，请刷新")
            if operation.action != "recover" and keys & self.references(rows):
                raise HTTPException(409, "素材仍被工程、草稿或工作台引用")
            if operation.action == "purge":
                if len(keys) != 1 or rows[operation.keys[0]]["deletedAt"] != operation.deletedAt:
                    raise HTTPException(409, "请重新确认删除")
                key = operation.keys[0]
                removed = rows.pop(key)
                name = removed["file"]
                target = self.folder / name
                if target.is_symlink() or self.folder.is_symlink():
                    raise HTTPException(409, "素材路径异常，已暂停清理")
                last_copy = not any(row["file"] == name for row in rows.values())
                if last_copy and target.exists() and (not target.is_file() or not self.matches(target, name)):
                    raise HTTPException(409, "存档内容已变化，请先还原并检查文件")
                self.write(rows)
                if last_copy:
                    try:
                        target.unlink(missing_ok=True)
                    except OSError:
                        rows[key] = removed
                        self.write(rows)
                        raise
            else:
                stamp = time.time_ns() // 1000000
                for key in keys:
                    if trash:
                        rows[key]["deletedAt"] = stamp
                    else:
                        del rows[key]["deletedAt"]
                self.write(rows)
            return self.snapshot(rows)

    def restore(self, key, upload=None):
        with self.lock:
            rows = self.read()
            if key not in rows:
                raise HTTPException(404, "未找到已存档素材")
            row = rows[key]
            name = row["file"]
            if upload is not None:
                self.store(upload, Path(name).suffix, name)
            else:
                with self.resolve(row["track"]["url"]).open("rb") as stream:
                    self.store(stream, Path(name).suffix, name)
            return self.snapshot(rows)


def router(workspace, resolve, project_root=None, workspace_refs=None, prepare_song=None):
    api = APIRouter(prefix="/api/media-assets")
    archive = Archive(workspace, resolve, project_root, workspace_refs)

    def persist(operation, *args):
        try:
            return operation(*args)
        except OSError as exc:
            raise HTTPException(500, "无法保存素材，请检查磁盘空间和目录权限") from exc

    # Retain only file metadata, never the full lyrics or serialized response.
    # An external deletion or restore can change availability without a catalog edit.
    previous = None

    @api.get("")
    def listing(request: Request):
        nonlocal previous
        with archive.lock:
            version = archive.catalog_version()
            if previous is not None:
                last_version, sizes, etag = previous
                if (version == last_version and request.headers.get("if-none-match") == etag
                        and archive.blob_sizes(sizes) == sizes):
                    return Response(status_code=304, headers={"ETag": etag, "Cache-Control": "no-store"})
            rows = archive.read()
            sizes = archive.blob_sizes({row["file"] for row in rows.values()})
            result = archive.snapshot(rows, sizes)
            # An unconditional read in another window must not invalidate peers.
            etag = (previous[2] if previous and previous[:2] == (version, sizes)
                    else f'W/"{uuid.uuid4().hex}"')
            previous = (version, sizes, etag)
        return JSONResponse(result, headers={"ETag": etag, "Cache-Control": "no-store"})

    @api.post("")
    def update(edit: Edit):
        return persist(archive.edit, edit)

    @api.get("/references")
    def references():
        with archive.lock, song_projects.lock:
            return sorted(archive.references(archive.read()))

    @api.post("/storage")
    def manage(operation: StorageAction):
        return persist(archive.manage, operation)

    @api.post("/attach")
    def attach(key: str):
        with archive.lock:
            row = archive.read().get(key)
            if not row or row.get("deletedAt") or not prepare_song:
                raise HTTPException(404, "未找到可附加素材")
            path = archive.folder / row["file"]
            if path.is_symlink() or not path.is_file() or not archive.matches(path, path.name):
                raise HTTPException(409, "素材缺失或损坏，请先恢复")
            return persist(prepare_song, path, row["track"]["title"])

    @api.post("/restore")
    def restore(key: str, file: UploadFile | None = None):
        return persist(archive.restore, key, file.file if file else None)

    return api
