"""Portable Sonora song snapshots. Never extract paths supplied by archives."""

import json
import logging
import os
import re
import shutil
import tempfile
import threading
import time
import uuid
import wave
import zipfile
from pathlib import Path
from fastapi import APIRouter, HTTPException, UploadFile
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask

logger = logging.getLogger("sonora.song_projects")

lock = threading.Lock()
MAX_JSON = 3_000_000
MAX_AUDIO = 256 * 1024**2
_STREAM_CHUNK = 256 * 1024
ROLES = ("source", "attached")
FIELDS = set(
    "composerMode simpleIdea instrumental stylePrompt lyrics language durationSec bpm keyscale timesignature negativePrompt seed sourceSongId sourceOrigLyrics coverStrength editFade repaintStart repaintEnd repaintMode repaintStrength extendGoal extendManualOffset extendDraftPending route".split()
)
OPTIONAL_FIELDS = {"project", "media", "producer"}
# Bounded shape of the Simple-mode Producer conversation/draft stack. Older snapshots omit it.
PRODUCER_PLAN_STR = {
    "idea": 8000,
    "title": 300,
    "stylePrompt": 4000,
    "lyrics": 20000,
    "keyscale": 64,
    "timesignature": 16,
    "language": 16,
    "lastInstruction": 4000,
    "note": 1000,
    "engine": 200,
}
PRODUCER_INSPIRATION = {
    "story": 2000,
    "keywords": 1500,
    "mustInclude": 1500,
    "avoid": 1500,
    "rhyme": 300,
    "referenceLyrics": 6000,
}


def _valid_producer_plan(plan):
    if not isinstance(plan, dict):
        return False
    if set(plan) - (set(PRODUCER_PLAN_STR) | {"bpm", "durationSec", "applyMeta"}):
        return False
    for key, limit in PRODUCER_PLAN_STR.items():
        if key in plan and (not isinstance(plan[key], str) or len(plan[key]) > limit):
            return False
    if "bpm" in plan and plan["bpm"] is not None and (
        type(plan["bpm"]) not in (int, float) or not 30 <= plan["bpm"] <= 300
    ):
        return False
    if "durationSec" in plan and plan["durationSec"] is not None and (
        type(plan["durationSec"]) not in (int, float) or not -1 <= plan["durationSec"] <= 900
    ):
        return False
    if "applyMeta" in plan and plan["applyMeta"] is not None and type(plan["applyMeta"]) is not bool:
        return False
    return True


def _valid_producer(value):
    if not isinstance(value, dict) or set(value) - {"messages", "active", "history", "inspiration"}:
        return False
    messages = value.get("messages", [])
    if not isinstance(messages, list) or len(messages) > 60:
        return False
    for message in messages:
        if (
            not isinstance(message, dict)
            or set(message) - {"id", "role", "text", "plan", "instructionLabel"}
            or message.get("role") not in ("user", "assistant")
            or not isinstance(message.get("text", ""), str)
            or len(message.get("text", "")) > 60000
            or not isinstance(message.get("id", ""), str)
            or len(message.get("id", "")) > 80
            or not isinstance(message.get("instructionLabel", ""), str)
            or len(message.get("instructionLabel", "")) > 200
            or ("plan" in message and message["plan"] is not None and not _valid_producer_plan(message["plan"]))
        ):
            return False
    active = value.get("active")
    if active is not None and not _valid_producer_plan(active):
        return False
    history = value.get("history", [])
    if not isinstance(history, list) or len(history) > 12:
        return False
    if any(not _valid_producer_plan(plan) for plan in history):
        return False
    inspiration = value.get("inspiration")
    if inspiration is not None:
        if not isinstance(inspiration, dict) or set(inspiration) - set(PRODUCER_INSPIRATION):
            return False
        for key, limit in PRODUCER_INSPIRATION.items():
            if key in inspiration and (
                not isinstance(inspiration[key], str) or len(inspiration[key]) > limit
            ):
                return False
    return True


def validate(version):
    if (
        not isinstance(version, dict)
        or set(version) - {"name"} != {"time", "data"}
        or ("name" in version and (not isinstance(version["name"], str)
            or not version["name"].strip() or len(version["name"]) > 80))
        or type(version["time"]) is not int
        or not 0 < version["time"] < 8640000000000000
    ):
        raise ValueError
    data = version["data"]
    if not isinstance(data, dict) or set(data) - OPTIONAL_FIELDS != FIELDS:
        raise ValueError
    if "producer" in data and not _valid_producer(data["producer"]):
        raise ValueError
    flags = {"instrumental", "extendDraftPending"}
    ranges = {
        "durationSec": (-1, 900),
        "repaintStart": (0, 86400),
        "repaintEnd": (0, 86400),
        "repaintStrength": (0, 1),
        "coverStrength": (0, 1),
        "extendManualOffset": (-600, 600),
    }
    for k in FIELDS - flags - ranges.keys():
        if not isinstance(data[k], str) or len(data[k]) > 100000:
            raise ValueError
    for k in flags:
        if type(data[k]) is not bool:
            raise ValueError
    for k, (lo, hi) in ranges.items():
        if type(data[k]) not in (int, float) or not lo <= data[k] <= hi:
            raise ValueError
    for key, allowed in dict(
        composerMode="simple custom",
        language="zh yue en ja ko auto",
        route="text2music cover repaint extend",
        repaintMode="balanced conservative aggressive",
        extendGoal="auto section full outro",
        editFade="auto 20 80 200",
    ).items():
        if data[key] not in allowed.split():
            raise ValueError
    if "project" in data:
        p = data["project"]
        if (
            not isinstance(p, dict)
            or set(p)
            != set("score abc yueScore yueMode attachedId roll rollEngine".split())
            or any(type(x) not in (str, bool) for x in p.values())
        ):
            raise ValueError
        if (
            type(p["abc"]) is not bool
            or p["yueMode"] not in ("full", "melody", "off")
            or p["rollEngine"] not in ("flash", "yue")
            or any(
                not isinstance(p[k], str) or len(p[k]) > 200000
                for k in p.keys() - {"abc"}
            )
        ):
            raise ValueError
    media = data.get("media", {})
    if not isinstance(media, dict) or set(media) - set(ROLES):
        raise ValueError
    for asset in media.values():
        if (
            not isinstance(asset, dict)
            or set(asset) != {"name", "file", "duration"}
            or not isinstance(asset["name"], str)
            or not isinstance(asset["file"], str)
            or not re.fullmatch(r"[a-zA-Z0-9_.-]+\.wav", asset["file"])
            or type(asset["duration"]) not in (int, float)
            or not 0 <= asset["duration"] <= 86400
        ):
            raise ValueError
    raw = json.dumps(version, ensure_ascii=False, allow_nan=False).encode()
    if len(raw) > MAX_JSON:
        raise ValueError
    return raw


def publish(folder, version, *, rename=False):
    raw = validate(version)
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / f"{version['time']}.json"
    with tempfile.NamedTemporaryFile(dir=folder, delete=False) as stream:
        tmp = Path(stream.name)
        try:
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
        except Exception:
            tmp.unlink(missing_ok=True)
            raise
    try:
        if not rename and target.exists() and target.read_bytes() != raw:
            raise HTTPException(409, "快照时间冲突，请重新保存")
        os.replace(tmp, target)
    finally:
        tmp.unlink(missing_ok=True)


def assets(version, songs):
    for role, asset in version["data"].get("media", {}).items():
        path = songs / asset["file"]
        if path.is_symlink() or not path.is_file():
            raise HTTPException(404, "关联音源缺失，请重新关联后保存")
        yield role, path


def _read_zip_limited(archive: zipfile.ZipFile, entry: zipfile.ZipInfo, max_bytes: int) -> bytes:
    """Read a ZIP member enforcing an actual streaming decompressed-byte cap (anti-zip-bomb)."""
    if entry.file_size > max_bytes:
        raise ValueError("ZIP entry exceeds declared size cap")
    chunks: list[bytes] = []
    total = 0
    with archive.open(entry) as source:
        while True:
            step = min(_STREAM_CHUNK, max_bytes - total + 1)
            chunk = source.read(step)
            if not chunk:
                break
            total += len(chunk)
            if total > max_bytes:
                raise ValueError("ZIP entry exceeds decompressed size cap")
            chunks.append(chunk)
    return b"".join(chunks)


def _copy_zip_limited(archive: zipfile.ZipFile, entry: zipfile.ZipInfo, dest: Path, max_bytes: int) -> int:
    """Stream a ZIP member to disk enforcing an actual decompressed-byte cap (anti-zip-bomb)."""
    if entry.file_size > max_bytes:
        raise ValueError("ZIP entry exceeds declared size cap")
    total = 0
    with archive.open(entry) as source, dest.open("xb") as out:
        while True:
            step = min(_STREAM_CHUNK, max_bytes - total + 1)
            chunk = source.read(step)
            if not chunk:
                break
            total += len(chunk)
            if total > max_bytes:
                raise ValueError("ZIP entry exceeds decompressed size cap")
            out.write(chunk)
    return total


def unpack(stream, songs):
    created = []
    try:
        with zipfile.ZipFile(stream) as archive:
            items = archive.infolist()
            if (
                len(items) > 3
                or len(set(archive.namelist())) != len(items)
            ):
                raise ValueError
            json_entry = archive.getinfo("song.json")
            version = json.loads(_read_zip_limited(archive, json_entry, MAX_JSON))
            validate(version)
            media = version["data"].get("media", {})
            if set(archive.namelist()) != {
                "song.json",
                *(role + ".wav" for role in media),
            }:
                raise ValueError
            songs.mkdir(parents=True, exist_ok=True)
            for role, asset in media.items():
                entry = archive.getinfo(role + ".wav")
                path = songs / ("project_" + uuid.uuid4().hex + ".wav")
                created.append(path)
                _copy_zip_limited(archive, entry, path, MAX_AUDIO)
                with wave.open(str(path)) as wav:
                    count = wav.getnframes()
                    if (
                        not count
                        or wav.getnchannels() > 2
                        or not 8000 <= wav.getframerate() <= 192000
                    ):
                        raise ValueError
                    wav.setpos(count - 1)
                    if (
                        len(wav.readframes(1))
                        != wav.getnchannels() * wav.getsampwidth()
                    ):
                        raise ValueError
                    asset.update(file=path.name, duration=count / wav.getframerate())
            version["data"]["sourceSongId"] = ""
            if "project" in version["data"]:
                version["data"]["project"]["attachedId"] = ""
            return version
    except Exception as exc:
        for path in created:
            path.unlink(missing_ok=True)
        raise HTTPException(422, "工程格式无效或音源不完整") from exc


def router(root, songs):
    routes = APIRouter(prefix="/api/music/projects")
    folder = root / "song-projects"

    recovery = folder / "drafts.json"

    @routes.get("/drafts")
    def drafts():
        with lock:
            if not recovery.exists():
                return []
            try:
                return json.loads(recovery.read_bytes())
            except ValueError as exc:
                raise HTTPException(422, "草稿损坏") from exc

    @routes.post("/drafts")
    def backup(versions: list[dict]):
        if len(versions) > 5:
            raise HTTPException(422, "草稿数量超限")
        with lock:
            try:
                raw = b"[" + b",".join(validate(v) for v in versions) + b"]"
            except ValueError as exc:
                raise HTTPException(422, "无效草稿") from exc
            folder.mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory(dir=folder) as temp:
                staged = Path(temp) / "drafts.json"
                staged.write_bytes(raw)
                os.replace(staged, recovery)
        return {"ok": True}

    @routes.get("")
    def index():
        result = []
        with lock:
            for path in sorted(folder.glob("*.json"), reverse=True):
                if not path.stem.isdigit() or path.is_symlink():
                    continue
                try:
                    v = json.loads(path.read_bytes())
                    validate(v)
                    result.append(v)
                except (ValueError, TypeError, OSError) as exc:
                    # Skip one corrupt snapshot cleanly instead of breaking all other projects.
                    logger.warning("Skipping corrupt song project snapshot %s: %s", path.name, exc)
                    continue
        return {"projects": result}

    @routes.post("")
    def save(version: dict):
        with lock:
            try:
                validate(version)
                if (
                    sum(p.stem.isdigit() for p in folder.glob("*.json")) >= 10
                    and not (folder / f"{version.get('time')}.json").exists()
                ):
                    raise HTTPException(409, "工程快照已满")
                publish(folder, version)
            except ValueError as exc:
                raise HTTPException(422, "无效的工程快照") from exc
        return {"ok": True}

    @routes.post("/manage/{stamp}")
    def manage(stamp: int, request: dict):
        name = request.get("name")
        operation = request.get("action")
        if operation not in ("rename", "copy") or not isinstance(name, str) or not 0 < len(name.strip()) <= 80:
            raise HTTPException(422, "请输入 1 到 80 字的工程名称")
        with lock:
            path = folder / f"{stamp}.json"
            if not path.is_file() or path.is_symlink():
                raise HTTPException(404, "工程已移除，请刷新")
            try:
                version = json.loads(path.read_bytes())
                validate(version)
                if version["time"] != stamp:
                    raise ValueError
            except (ValueError, TypeError, OSError) as exc:
                raise HTTPException(409, "工程读取失败，已保留原文件") from exc
            if operation == "copy":
                if sum(p.stem.isdigit() for p in folder.glob("*.json")) >= 10:
                    raise HTTPException(409, "工程快照已满")
                version["time"] = time.time_ns() // 1000000
                while (folder / f"{version['time']}.json").exists():
                    version["time"] += 1
            version["name"] = name.strip()
            publish(folder, version, rename=operation == "rename")
            return version

    @routes.post("/discard/{stamp}")
    def discard(stamp: int):
        with lock:
            path = folder / f"{stamp}.json"
            path.unlink(missing_ok=True)
        return {"ok": True}

    @routes.post("/export")
    def export(version: dict):
        try:
            raw = validate(version)
        except ValueError as exc:
            raise HTTPException(422, "无效的工程快照") from exc
        temp = Path(tempfile.mkdtemp())
        try:
            target = temp / "song.sonora"
            with zipfile.ZipFile(target, "w") as archive:
                archive.writestr("song.json", raw)
                for role, path in assets(version, songs):
                    if path.stat().st_size > MAX_AUDIO:
                        raise HTTPException(413, "音源超出工程包限制")
                    archive.write(path, role + ".wav")
            return FileResponse(
                target,
                filename=target.name,
                background=BackgroundTask(shutil.rmtree, temp, True),
            )
        except Exception:
            shutil.rmtree(temp, ignore_errors=True)
            raise

    @routes.post("/import")
    def load(file: UploadFile):
        with lock:
            if sum(p.stem.isdigit() for p in folder.glob("*.json")) >= 10:
                raise HTTPException(409, "工程快照已满")
            version = unpack(file.file, songs)
            version["time"] = time.time_ns() // 1000000
            try:
                publish(folder, version)
            except Exception:
                for asset in version["data"].get("media", {}).values():
                    (songs / asset["file"]).unlink(missing_ok=True)
                raise
            return version

    return routes


def media_references(root):
    """Call with lock held so snapshots and draft backups cannot change mid-check."""
    files, ids = set(), set()
    folder = root / "song-projects"
    for path in folder.iterdir() if folder.exists() else ():
        if path.suffix != ".json" or not (path.stem.isdigit() or path.name == "drafts.json"):
            continue
        if path.is_symlink():
            if path.name == "drafts.json":
                raise HTTPException(409, "工程或草稿无法读取，已暂停清理")
            logger.warning("Skipping symlinked song project file %s during media reference scan", path.name)
            continue
        try:
            content = json.loads(path.read_bytes())
            versions = content if path.name == "drafts.json" else [content]
            if not isinstance(versions, list):
                raise ValueError("drafts payload must be a list")
            for version in versions:
                validate(version)
                data = version["data"]
                ids.update((data["sourceSongId"], data.get("project", {}).get("attachedId")))
                files.update(item["file"] for item in data.get("media", {}).values())
        except (OSError, TypeError, KeyError, ValueError, OverflowError) as exc:
            # Fail-closed on corrupt drafts.json (protecting in-flight unsaved work from cleanup),
            # while skipping individual corrupt <stamp>.json snapshots so one bad file can't brick all cleanup.
            if path.name == "drafts.json":
                raise HTTPException(409, "工程或草稿无法读取，已暂停清理") from exc
            logger.warning("Skipping corrupt song project file %s during media reference scan: %s", path.name, exc)
            continue
    return files, ids - {None, ""}
