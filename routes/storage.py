"""Sonora storage API routes (extracted from server.py).

All mutable server globals, managers, paths, and helpers are accessed via
`import server as _s` at call time so `unittest.mock.patch.object(server, ...)`
continues to intercept cleanly.
"""

from fastapi import APIRouter
from fastapi import HTTPException
from pathlib import Path
from paths_config import TRANSIENT_SKIP_NAMES
from paths_config import calc_dir_usage
from paths_config import copy_directory_verified
from paths_config import disk_free_bytes
from paths_config import ensure_non_overlapping
from paths_config import pick_directory_dialog
from paths_config import save_paths_config
from paths_config import validate_directory_target
from pydantic import BaseModel
from pydantic import Field
from typing import Any
from typing import Dict
from typing import List
from typing import Literal
from typing import Optional
from typing import Tuple
import flash_native
import json
import shutil
import song_projects
import time
import uuid

import server as _s

router = APIRouter()

@router.get("/api/system/profile")
def api_system_profile():
    return _s._detect_system_profile()


def _workspace_state_files() -> List[Path]:
    """State files that may reference workspace audio: runtime STUDIO_STATE_FILE + legacy WORK_DIR copy."""
    out: List[Path] = []
    seen: set[Path] = set()
    for cand in (_s.STUDIO_STATE_FILE, _s.WORK_DIR / "studio_state.json"):
        try:
            resolved = cand.resolve()
        except OSError:
            continue
        if resolved in seen or not cand.is_file():
            continue
        seen.add(resolved)
        out.append(cand)
    return out


def _collect_referenced_workspace_paths_with_status(
    extra_urls: Optional[List[str]] = None,
    *, include_projects: bool = True,
) -> Tuple[set[Path], List[Path], List[str]]:
    from urllib.parse import unquote

    work_root = _s.WORK_DIR.resolve()
    refs: set[Path] = set()

    def _add_candidate(val: str) -> None:
        if "workspace_audio/" not in val:
            return
        clean = val.split("?", 1)[0].split("#", 1)[0]
        idx = clean.find("workspace_audio/")
        rel = unquote(clean[idx + len("workspace_audio/") :]).lstrip("/")
        if not rel:
            return
        try:
            resolved = (work_root / rel).resolve()
            if resolved.is_relative_to(work_root):
                refs.add(resolved)
        except Exception:
            pass

    def _walk(node: Any) -> None:
        if isinstance(node, str):
            _add_candidate(node)
        elif isinstance(node, dict):
            for v in node.values():
                _walk(v)
        elif isinstance(node, list):
            for v in node:
                _walk(v)

    state_files = _s._workspace_state_files()
    errors: List[str] = []
    for state_file in state_files:
        try:
            parsed = json.loads(state_file.read_text(encoding="utf-8"))
            if not isinstance(parsed, (dict, list)):
                raise ValueError("状态文件顶层不是对象")
            _walk(parsed)
        except Exception as exc:
            errors.append(f"{state_file}: {exc}")

    if extra_urls:
        for u in extra_urls:
            if isinstance(u, str):
                _add_candidate(u)

    if include_projects:
        try:
            with song_projects.lock:
                files, _ = song_projects.media_references(_s.DATA_DIR)
            refs.update((_s.SONGS_DIR / name).resolve() for name in files)
        except HTTPException as exc:
            errors.append(str(exc.detail))
    return refs, state_files, errors


def _collect_referenced_workspace_paths(extra_urls: Optional[List[str]] = None) -> set[Path]:
    refs, _, _ = _collect_referenced_workspace_paths_with_status(extra_urls=extra_urls)
    return refs


def _scan_workspace_storage(
    extra_urls: Optional[List[str]] = None,
    min_age_sec: int = 600,
    referenced: Optional[set[Path]] = None,
) -> Dict[str, Any]:
    work_root = _s.WORK_DIR.resolve()
    exports_root = _s.EXPORTS_DIR.resolve()
    stem_cache_root = (_s.SONGS_DIR / ".stem_cache").resolve()
    if referenced is None:
        referenced = _collect_referenced_workspace_paths(extra_urls=extra_urls)
    now = time.time()

    scan_dirs = (
        ("takes", _s.TAKES_DIR, work_root),
        ("voices", _s.VOICES_DIR, work_root),
        ("exports", _s.EXPORTS_DIR, exports_root),
        ("adr", _s.ADR_DIR, work_root),
        ("sfx", _s.SFX_DIR, work_root),
        ("songs", _s.SONGS_DIR, work_root),
        ("covers", _s.COVERS_DIR, work_root),
        ("vc", _s.VC_DIR, work_root),
    )

    total_audio_bytes = 0
    ref_count = 0
    ref_bytes = 0
    recent_count = 0
    recent_bytes = 0
    orphan_count = 0
    orphan_bytes = 0
    orphan_paths: List[Path] = []
    breakdown: List[Dict[str, Any]] = []

    for label, folder, root_guard in scan_dirs:
        dir_orphan_count = 0
        dir_orphan_bytes = 0
        if folder.is_dir():
            for p in folder.rglob("*"):
                if p.is_symlink() or not p.is_file():
                    continue
                if p.suffix.lower() not in _s._SAFE_CLEANUP_EXTS:
                    continue
                try:
                    st = p.stat()
                    resolved = p.resolve()
                except OSError:
                    continue
                if not resolved.is_relative_to(root_guard):
                    continue
                if label == "songs" and resolved.is_relative_to(stem_cache_root):
                    continue
                sz = st.st_size
                total_audio_bytes += sz
                if resolved in referenced:
                    ref_count += 1
                    ref_bytes += sz
                elif (now - st.st_mtime) < min_age_sec:
                    recent_count += 1
                    recent_bytes += sz
                else:
                    orphan_count += 1
                    orphan_bytes += sz
                    dir_orphan_count += 1
                    dir_orphan_bytes += sz
                    orphan_paths.append(resolved)
        if dir_orphan_count > 0:
            breakdown.append(
                {
                    "folder": label,
                    "orphan_count": dir_orphan_count,
                    "orphan_mb": round(dir_orphan_bytes / (1024 ** 2), 2),
                }
            )

    models_bytes = 0
    models_dir = _s.MODELS_DIR
    if models_dir.is_dir():
        try:
            for p in models_dir.rglob("*"):
                if not p.is_symlink() and p.is_file():
                    try:
                        models_bytes += p.stat().st_size
                    except OSError:
                        pass
        except OSError:
            pass

    disk_free_gb = round((disk_free_bytes(_s.WORK_DIR) or 0) / (1024 ** 3), 2)
    models_free_gb = round((disk_free_bytes(_s.MODELS_DIR) or 0) / (1024 ** 3), 2)

    return {
        "ok": True,
        "total_audio_mb": round(total_audio_bytes / (1024 ** 2), 2),
        "referenced_count": ref_count,
        "referenced_mb": round(ref_bytes / (1024 ** 2), 2),
        "recent_protected_count": recent_count,
        "recent_protected_mb": round(recent_bytes / (1024 ** 2), 2),
        "orphan_count": orphan_count,
        "orphan_mb": round(orphan_bytes / (1024 ** 2), 2),
        "models_gb": round(models_bytes / (1024 ** 3), 2),
        "disk_free_gb": disk_free_gb,
        "models_free_gb": models_free_gb,
        "breakdown": breakdown,
        "_orphan_paths": orphan_paths,
    }


@router.get("/api/storage/stats")
def api_storage_stats():
    res = _scan_workspace_storage(min_age_sec=600)
    res.pop("_orphan_paths", None)
    return res


class StorageCleanupRequest(BaseModel):
    keep_urls: List[str] = Field(default_factory=list)
    min_age_sec: int = Field(default=600, ge=0, le=86400)


@router.post("/api/storage/cleanup")
def api_storage_cleanup(req: StorageCleanupRequest):
    work_root = _s.WORK_DIR.resolve()
    exports_root = _s.EXPORTS_DIR.resolve()
    # Fail closed: never delete workspace audio unless the persisted studio state could be read
    # and parsed, otherwise in-use projects would be misclassified as orphans.
    referenced, state_files, state_errors = _collect_referenced_workspace_paths_with_status(extra_urls=req.keep_urls)
    if state_errors:
        raise HTTPException(
            status_code=409,
            detail="状态文件（studio_state.json）无法解析，已取消清理以避免误删在用作品。请修复或恢复状态文件后重试。",
        )
    if not state_files:
        raise HTTPException(
            status_code=409,
            detail="尚未找到已保存的工作台状态（studio_state.json），已取消清理以避免误删作品。请先打开一次工作台并生成一条记录后再试。",
        )
    scan = _scan_workspace_storage(extra_urls=req.keep_urls, min_age_sec=req.min_age_sec, referenced=referenced)
    targets: List[Path] = scan.pop("_orphan_paths", [])
    deleted_count = 0
    failed_count = 0
    freed_bytes = 0
    trash_root = _s.WORKSPACE_TRASH_DIR.resolve()
    trash_batch = trash_root / time.strftime("%Y%m%d-%H%M%S")
    trash_batch_used = False

    # Purge trash batches that outlived the retention window (only soft-deleted leftovers).
    if trash_root.is_dir():
        cutoff = time.time() - _s.WORKSPACE_TRASH_RETENTION_SEC
        try:
            for batch in trash_root.iterdir():
                try:
                    if batch.is_dir() and not batch.is_symlink() and batch.stat().st_mtime < cutoff:
                        shutil.rmtree(batch, ignore_errors=True)
                except OSError:
                    continue
        except OSError:
            pass

    for p in targets:
        try:
            in_work = p.is_relative_to(work_root)
            in_exports = p.is_relative_to(exports_root)
            if p.is_symlink() or not p.is_file() or (not in_work and not in_exports):
                continue
            sz = p.stat().st_size
            rel = p.relative_to(work_root) if in_work else Path("exports_tmp") / p.relative_to(exports_root)
            dest = trash_batch / rel
            if dest.exists():
                dest = dest.with_name(f"{dest.stem}.{uuid.uuid4().hex[:6]}{dest.suffix}")
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(p), str(dest))
            trash_batch_used = True
            deleted_count += 1
            freed_bytes += sz
        except OSError:
            failed_count += 1

    if _s.ADR_DIR.is_dir():
        for sub in sorted(_s.ADR_DIR.rglob("*"), reverse=True):
            if sub.is_dir() and not sub.is_symlink():
                try:
                    sub.rmdir()
                except OSError:
                    pass

    fresh = _scan_workspace_storage(extra_urls=req.keep_urls, min_age_sec=req.min_age_sec, referenced=referenced)
    fresh.pop("_orphan_paths", None)
    return {
        "ok": True,
        "deleted_count": deleted_count,
        "failed_count": failed_count,
        "freed_mb": round(freed_bytes / (1024 ** 2), 2),
        "trashed_count": deleted_count,
        "trash_dir": str(trash_batch) if trash_batch_used else "",
        "trash_retention_days": round(_s.WORKSPACE_TRASH_RETENTION_SEC / 86400, 1),
        "stats": fresh,
    }


def _build_storage_paths_payload() -> Dict[str, Any]:
    resolved = _s.resolve_storage_paths(config_dir=_s.DATA_DIR, is_frozen=_s.IS_FROZEN)
    saved_models = resolved["models_dir"]
    saved_workspace = resolved["workspace_dir"]
    saved_export = resolved["export_dir"]
    _, models_bytes = calc_dir_usage(_s.MODELS_DIR, skip_names=TRANSIENT_SKIP_NAMES)
    _, ws_bytes = calc_dir_usage(_s.WORK_DIR, skip_names=TRANSIENT_SKIP_NAMES)
    restart_required = (saved_models.resolve() != _s.MODELS_DIR.resolve()) or (
        saved_workspace.resolve() != _s.WORK_DIR.resolve()
    )
    return {
        "ok": True,
        "config_file": str(_s.PATHS_CONFIG_FILE),
        "models_dir": str(saved_models),
        "workspace_dir": str(saved_workspace),
        "export_dir": str(saved_export),
        "active_models_dir": str(_s.MODELS_DIR),
        "active_workspace_dir": str(_s.WORK_DIR),
        "default_models_dir": str(resolved["default_models_dir"]),
        "default_workspace_dir": str(resolved["default_workspace_dir"]),
        "default_export_dir": str(resolved["default_export_dir"]),
        "models_source": resolved["models_source"],
        "workspace_source": resolved["workspace_source"],
        "export_source": resolved["export_source"],
        "auto_save_to_export_dir": bool(_s.AUTO_SAVE_EXPORT),
        "models_gb": round(models_bytes / (1024 ** 3), 2),
        "workspace_mb": round(ws_bytes / (1024 ** 2), 1),
        "models_free_gb": round((disk_free_bytes(saved_models) or 0) / (1024 ** 3), 1),
        "workspace_free_gb": round((disk_free_bytes(saved_workspace) or 0) / (1024 ** 3), 1),
        "export_free_gb": round((disk_free_bytes(saved_export) or 0) / (1024 ** 3), 1),
        "restart_required": restart_required,
        "is_frozen": _s.IS_FROZEN,
    }


@router.get("/api/storage/paths")
def api_storage_paths_get():
    return _build_storage_paths_payload()


class StoragePathsUpdateReq(BaseModel):
    models_dir: Optional[str] = None
    workspace_dir: Optional[str] = None
    export_dir: Optional[str] = None
    auto_save_to_export_dir: Optional[bool] = None
    migrate: bool = True


@router.post("/api/storage/paths")
def api_storage_paths_update(req: StoragePathsUpdateReq):
    pass
    resolved = _s.resolve_storage_paths(config_dir=_s.DATA_DIR, is_frozen=_s.IS_FROZEN)
    saved = dict(resolved["saved"])

    next_models = resolved["models_dir"]
    next_workspace = resolved["workspace_dir"]
    next_export = resolved["export_dir"]

    changing_models = False
    changing_workspace = False

    try:
        if req.models_dir is not None:
            cand = validate_directory_target(req.models_dir, label="模型目录", create=False)
            if cand != resolved["models_dir"]:
                if resolved["models_source"] == "env":
                    raise ValueError("模型目录当前由环境变量 SONORA_MODELS_DIR 锁定。")
                next_models = cand
                changing_models = True

        if req.workspace_dir is not None:
            cand = validate_directory_target(req.workspace_dir, label="作品目录", create=False)
            if cand != resolved["workspace_dir"]:
                if resolved["workspace_source"] == "env":
                    raise ValueError("作品目录当前由环境变量 SONORA_WORKSPACE_DIR 锁定。")
                next_workspace = cand
                changing_workspace = True

        if req.export_dir is not None:
            cand = validate_directory_target(req.export_dir, label="导出目录", create=False)
            if cand != resolved["export_dir"] and resolved["export_source"] == "env":
                raise ValueError("导出目录当前由环境变量 SONORA_EXPORT_DIR 锁定。")
            next_export = cand

        ensure_non_overlapping(next_models, next_workspace, "模型目录", "作品目录")
        if req.models_dir is not None and changing_models:
            validate_directory_target(str(next_models), label="模型目录", create=True)
        if req.workspace_dir is not None and changing_workspace:
            validate_directory_target(str(next_workspace), label="作品目录", create=True)
        if req.export_dir is not None and next_export != resolved["export_dir"]:
            validate_directory_target(str(next_export), label="导出目录", create=True)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    migrated: Dict[str, Any] = {}
    if req.migrate and (changing_models or changing_workspace):
        if not _s._STORAGE_MIGRATION_LOCK.acquire(blocking=False):
            raise HTTPException(
                status_code=409,
                detail="正在执行存储目录迁移，请等待当前迁移完成后再试。",
            )
        try:
            busy_engines = _s._collect_busy_engines()
            if busy_engines:
                raise HTTPException(
                    status_code=409,
                    detail=f"当前有任务正在运行（{' / '.join(busy_engines)}），请等待完成或取消后再迁移目录。",
                )
            created_targets: List[Path] = []
            try:
                if changing_models:
                    if flash_native.worker.running():
                        try:
                            flash_native.worker.release()
                        except HTTPException as exc:
                            raise HTTPException(status_code=409, detail=f"无法释放 ACE 原生引擎：{exc.detail}") from exc
                    for mgr in (_s.breeze_manager, _s.addon_manager, _s.sfx_manager, _s.local_llm_manager):
                        try:
                            mgr.unload()
                        except Exception as exc:
                            _s.logger.warning("Unload before storage migration failed for %s: %s", type(mgr).__name__, exc)
                    models_target_was_new = (not next_models.exists()) or (next_models.is_dir() and not any(next_models.iterdir()))
                    try:
                        cnt, nbytes = copy_directory_verified(_s.MODELS_DIR, next_models, label="模型目录")
                        if models_target_was_new and cnt > 0:
                            created_targets.append(next_models)
                        migrated["models"] = {"files": cnt, "gb": round(nbytes / (1024 ** 3), 2), "backup_dir": str(_s.MODELS_DIR)}
                    except (ValueError, RuntimeError, OSError) as exc:
                        raise HTTPException(status_code=400, detail=str(exc)) from exc
                if changing_workspace:
                    ws_target_was_new = (not next_workspace.exists()) or (next_workspace.is_dir() and not any(next_workspace.iterdir()))
                    try:
                        cnt, nbytes = copy_directory_verified(_s.WORK_DIR, next_workspace, label="作品目录")
                        if ws_target_was_new and cnt > 0:
                            created_targets.append(next_workspace)
                        migrated["workspace"] = {"files": cnt, "mb": round(nbytes / (1024 ** 2), 1), "backup_dir": str(_s.WORK_DIR)}
                    except (ValueError, RuntimeError, OSError) as exc:
                        raise HTTPException(status_code=400, detail=str(exc)) from exc
            except HTTPException:
                # Roll back copies we created in this request so a failed two-directory migration
                # does not leave tens of GB of unmanaged partial data behind.
                for created in created_targets:
                    try:
                        shutil.rmtree(created, ignore_errors=True)
                    except Exception:
                        pass
                raise
        finally:
            _s._STORAGE_MIGRATION_LOCK.release()

    if req.models_dir is not None and resolved["models_source"] != "env":
        if next_models == resolved["default_models_dir"]:
            saved.pop("models_dir", None)
        else:
            saved["models_dir"] = str(next_models)
    if req.workspace_dir is not None and resolved["workspace_source"] != "env":
        if next_workspace == resolved["default_workspace_dir"]:
            saved.pop("workspace_dir", None)
        else:
            saved["workspace_dir"] = str(next_workspace)
    if req.export_dir is not None and resolved["export_source"] != "env":
        if next_export == resolved["default_export_dir"]:
            saved.pop("export_dir", None)
        else:
            saved["export_dir"] = str(next_export)
        _s.USER_EXPORT_DIR = next_export
    if req.auto_save_to_export_dir is not None:
        saved["auto_save_to_export_dir"] = bool(req.auto_save_to_export_dir)
        _s.AUTO_SAVE_EXPORT = bool(req.auto_save_to_export_dir)

    save_paths_config(_s.PATHS_CONFIG_FILE, saved)
    out = _build_storage_paths_payload()
    out["migrated"] = migrated
    return out


class StorageFolderReq(BaseModel):
    target: Literal["models", "workspace", "exports"] = "workspace"


@router.post("/api/storage/open-folder")
def api_storage_open_folder(req: StorageFolderReq):
    resolved = _s.resolve_storage_paths(config_dir=_s.DATA_DIR, is_frozen=_s.IS_FROZEN)
    mapping = {
        "models": resolved["models_dir"],
        "workspace": resolved["workspace_dir"],
        "exports": resolved["export_dir"],
    }
    target_path = mapping[req.target]
    try:
        _s.open_directory_in_os(target_path)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"打开目录失败：{exc}") from exc
    return {"ok": True, "path": str(target_path)}


class RevealFileReq(BaseModel):
    path: str = Field(..., min_length=1, max_length=2048)


@router.post("/api/storage/reveal-file")
def api_storage_reveal_file(req: RevealFileReq):
    raw = req.path.strip()
    if not raw or "\x00" in raw:
        raise HTTPException(status_code=400, detail="无效的文件路径。")
    target: Optional[Path] = None
    if raw.startswith(("/workspace_audio/", "/api/")):
        target = _s.resolve_local_audio(raw).resolve()
    else:
        cand = Path(raw).expanduser()
        if not cand.exists() and raw.startswith("/"):
            try:
                target = _s.resolve_local_audio(raw).resolve()
            except HTTPException:
                target = cand.resolve()
        else:
            target = cand.resolve()
    resolved = _s.resolve_storage_paths(config_dir=_s.DATA_DIR, is_frozen=_s.IS_FROZEN)
    allowed_roots = [
        p.resolve()
        for p in (
            resolved["export_dir"],
            resolved["workspace_dir"],
            _s.WORK_DIR,
            _s.USER_EXPORT_DIR,
            _s.RUNTIME_DIR,
        )
    ]
    if not any(target == root or target.is_relative_to(root) for root in allowed_roots):
        raise HTTPException(status_code=403, detail="出于安全限制，仅允许定位导出目录或作品目录内的文件。")
    try:
        if target.is_file():
            _s.reveal_file_in_os(target)
            return {"ok": True, "path": str(target), "revealed": True}
        parent = target if target.is_dir() else target.parent
        if parent.is_dir() and any(parent == root or parent.is_relative_to(root) for root in allowed_roots):
            _s.open_directory_in_os(parent)
            return {"ok": True, "path": str(parent), "revealed": False}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"打开目录失败：{exc}") from exc
    raise HTTPException(status_code=404, detail="目标文件或所在目录不存在。")


@router.post("/api/storage/pick-folder")
def api_storage_pick_folder(req: StorageFolderReq):
    prompts = {
        "models": "选择 Sonora 模型存储目录",
        "workspace": "选择 Sonora 作品与缓存目录",
        "exports": "选择 Sonora 默认导出目录",
    }
    try:
        picked = pick_directory_dialog(prompts[req.target])
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True, "cancelled": picked is None, "path": picked or ""}


__all__ = [
    "RevealFileReq",
    "StorageCleanupRequest",
    "StorageFolderReq",
    "StoragePathsUpdateReq",
    "_build_storage_paths_payload",
    "_collect_referenced_workspace_paths",
    "_collect_referenced_workspace_paths_with_status",
    "_scan_workspace_storage",
    "_workspace_state_files",
    "api_storage_cleanup",
    "api_storage_open_folder",
    "api_storage_paths_get",
    "api_storage_paths_update",
    "api_storage_pick_folder",
    "api_storage_reveal_file",
    "api_storage_stats",
    "api_system_profile",
]
